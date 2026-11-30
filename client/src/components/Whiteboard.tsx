import {
  handlePositions,
  moveStrokes,
  OPPOSITE,
  rectFrom,
  rectsIntersect,
  rotateStrokes,
  scaleStrokes,
  strokeBounds,
  strokeHit,
  translateTo,
  unionBounds,
  type Handle,
  type Rect,
} from '@shared/geometry';
import { computeFill, fillRings, FILL_SCALE, pointInFill } from '@shared/fill';
import { BOARD_HEIGHT, BOARD_HOME, BOARD_WIDTH, type Point, type Stroke, type Tool } from '@shared/types';
import { centerOn, clampView, fitView, minZoomFor, zoomAt, type View } from '@shared/viewport';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useBoardClipboard } from './BoardClipboard';

type Mode = 'select' | 'hand' | Tool | 'eraser';

interface Props {
  title: string;
  strokes: Stroke[];
  myId: string;
  /** Collaborative board: enables unerasable ink, permission checks, and the contributors list. */
  collaborative?: boolean;
  isAdmin?: boolean;
  onAdd: (strokes: Stroke[]) => void;
  onErase: (strokeIds: string[]) => void;
  /** Strokes that were moved / resized / rotated (same ids, new points). */
  onUpdate: (strokes: Stroke[]) => void;
  onUndo: () => void;
  onClearMine: () => void;
  /** Muted strokes are hidden and can't be selected or erased. */
  isHidden?: (s: Stroke) => boolean;
  onToggleHideAuthor?: (authorId: string, authorName: string) => void;
  onAuthorClick?: (authorId: string) => void;
  /** Post a picture of the board (or the selection) to the room's chat. */
  onShare?: (strokes: Stroke[], caption: string) => void;
  /** Where to remember this board's pan/zoom (e.g. "building-8:shared"). */
  viewKey?: string;
}

/** Tools, with their keyboard shortcut (the same letters Figma, Excalidraw and Photoshop use). */
const MODES: { mode: Mode; label: string; title: string; key: string; alt?: string }[] = [
  { mode: 'hand', label: '✋ Pan', key: 'H', title: 'Drag to move around the board. Anytime: scroll or two fingers to pan; Ctrl+scroll, pinch or + / − to zoom; hold Space to pan.' },
  { mode: 'select', label: '⬚ Select', key: 'V', title: 'Click or drag a box to select. Ctrl+C / Ctrl+V to copy and paste, Delete to erase.' },
  { mode: 'pen', label: '✏️ Pen', key: 'P', alt: 'B', title: 'Pen' },
  { mode: 'line', label: '／ Line', key: 'L', title: 'Line' },
  { mode: 'rect', label: '▭ Rect', key: 'R', title: 'Rectangle' },
  { mode: 'ellipse', label: '◯ Ellipse', key: 'O', title: 'Ellipse' },
  { mode: 'fill', label: '🪣 Fill', key: 'F', alt: 'G', title: 'Paint bucket: tap inside a closed shape to fill it (tap a fill again to recolor it)' },
  { mode: 'eraser', label: '🧽 Eraser', key: 'E', title: 'Erase whole strokes you drag over' },
];
const MODE_BY_KEY = new Map(MODES.flatMap((m) => [[m.key.toLowerCase(), m.mode] as const, ...(m.alt ? [[m.alt.toLowerCase(), m.mode] as const] : [])]));

/** Everything the keyboard can do on a board (shown with the ? key). */
const SHORTCUTS: [string, string][] = [
  ...MODES.map((m): [string, string] => [m.alt ? `${m.key} / ${m.alt}` : m.key, m.label]),
  ['[  ]', 'Thinner / thicker'],
  ['Space + drag', 'Pan'],
  ['+  −  0', 'Zoom in / out / show all drawings'],
  ['Ctrl+Z', 'Undo'],
  ['Ctrl+C  Ctrl+V', 'Copy / paste'],
  ['Ctrl+A', 'Select all'],
  ['Delete', 'Erase the selection'],
  ['Arrows', 'Nudge the selection (Shift: further)'],
  ['Esc', 'Deselect / close this list'],
];

const newId = () => crypto.randomUUID();

/** Which board keyboard shortcuts go to: the one you last pointed at. */
let activeBoard: symbol | null = null;

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke) {
  const pts = s.points;
  if (pts.length === 0) return;
  if (s.tool === 'fill') {
    ctx.save();
    ctx.fillStyle = s.color;
    ctx.beginPath();
    for (const ring of fillRings(s)) {
      ctx.moveTo(ring[0].x, ring[0].y);
      for (const p of ring) ctx.lineTo(p.x, p.y);
      ctx.closePath();
    }
    ctx.fill('evenodd'); // holes stay empty
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = s.width;
  ctx.strokeStyle = s.color;
  ctx.beginPath();
  const a = pts[0];
  const b = pts[pts.length - 1];
  switch (s.tool) {
    case 'pen':
      ctx.moveTo(a.x, a.y);
      for (const p of pts) ctx.lineTo(p.x, p.y);
      if (pts.length === 1) ctx.lineTo(a.x + 0.1, a.y);
      break;
    case 'line':
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      break;
    case 'rect':
      ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      break;
    case 'ellipse':
      ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
      break;
    default:
      // Old pixel-eraser strokes from earlier versions: ignore.
      break;
  }
  ctx.stroke();
  ctx.restore();
}

/** Dashed outline; k = board units per screen pixel, so it looks the same at any zoom. */
function dashedRect(ctx: CanvasRenderingContext2D, r: Rect, color: string, k = 1) {
  ctx.save();
  ctx.setLineDash([6 * k, 4 * k]);
  ctx.lineWidth = 1.5 * k;
  ctx.strokeStyle = color;
  ctx.strokeRect(r.x - 3 * k, r.y - 3 * k, r.w + 6 * k, r.h + 6 * k);
  ctx.restore();
}

/** Fills go underneath ink, so filling a shape never covers its outline or anything drawn inside it. */
export const paintOrder = (strokes: Stroke[]) => [...strokes.filter((s) => s.tool === 'fill'), ...strokes.filter((s) => s.tool !== 'fill')];

/**
 * Paint-bucket "walls": every line on the board drawn onto a small hidden canvas. Lines are drawn
 * a little thicker than they look so hairline gaps from fast drawing don't leak.
 */
function wallsMask(strokes: Stroke[], area: { x: number; y: number; w: number; h: number }): { walls: Uint8Array; w: number; h: number } {
  const w = Math.max(1, Math.round(area.w * FILL_SCALE));
  const h = Math.max(1, Math.round(area.h * FILL_SCALE));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.scale(FILL_SCALE, FILL_SCALE);
  ctx.translate(-area.x, -area.y);
  for (const s of strokes) if (s.tool !== 'fill') drawStroke(ctx, { ...s, width: s.width + 2 });
  const data = ctx.getImageData(0, 0, w, h).data;
  const walls = new Uint8Array(w * h);
  for (let i = 0; i < walls.length; i++) walls[i] = data[i * 4 + 3] > 40 ? 1 : 0;
  return { walls, w, h };
}

/**
 * Paint bucket on the big board: check a window around the tap first and only grow it when the paint
 * reaches its side, so small shapes fill instantly.
 */
function fillAt(strokes: Stroke[], tap: Point, shared: boolean): ReturnType<typeof computeFill> {
  let half = { w: 500, h: 320 };
  for (let i = 0; i < 6; i++) {
    const x0 = Math.max(0, Math.floor(tap.x - half.w));
    const y0 = Math.max(0, Math.floor(tap.y - half.h));
    const x1 = Math.min(BOARD_WIDTH, Math.ceil(tap.x + half.w));
    const y1 = Math.min(BOARD_HEIGHT, Math.ceil(tap.y + half.h));
    const { walls, w, h } = wallsMask(strokes, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    const edges = { left: x0 === 0, top: y0 === 0, right: x1 === BOARD_WIDTH, bottom: y1 === BOARD_HEIGHT };
    const result = computeFill(walls, w, h, { x: tap.x - x0, y: tap.y - y0 }, FILL_SCALE, shared, edges);
    if ('grow' in result) {
      half = { w: half.w * 2, h: half.h * 2 };
      continue;
    }
    if ('error' in result) return result;
    return { ...result, points: result.points.map((p) => ({ x: Math.round((p.x + x0) * 10) / 10, y: Math.round((p.y + y0) * 10) / 10 })) };
  }
  return { error: 'That area is too big to fill' };
}

const MIN_HIT_PX = 6;

/** Selection box with 4 resize corners and a rotate knob. `k` = board units per screen pixel. */
function drawHandles(ctx: CanvasRenderingContext2D, box: Rect, k: number) {
  const hp = handlePositions(box, 26 * k);
  ctx.save();
  ctx.strokeStyle = '#2471a3';
  ctx.lineWidth = 1.5 * k;
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  ctx.beginPath();
  ctx.moveTo(box.x + box.w / 2, box.y);
  ctx.lineTo(hp.rotate.x, hp.rotate.y);
  ctx.stroke();
  ctx.fillStyle = 'white';
  const size = 9 * k;
  for (const h of ['nw', 'ne', 'sw', 'se'] as const) {
    ctx.fillRect(hp[h].x - size / 2, hp[h].y - size / 2, size, size);
    ctx.strokeRect(hp[h].x - size / 2, hp[h].y - size / 2, size, size);
  }
  ctx.beginPath();
  ctx.arc(hp.rotate.x, hp.rotate.y, 6 * k, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

export default function Whiteboard(props: Props) {
  const { title, strokes, myId, collaborative, isAdmin, onAdd, onErase, onUpdate, onUndo, onClearMine, isHidden } = props;
  const boardKey = useRef(Symbol(title)).current;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  // ---- camera ----
  const viewStore = props.viewKey ? `broncoconnect:view:${props.viewKey}` : null;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setViewState] = useState<View | null>(null);
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const setView = (next: View | ((v: View) => View)) =>
    setViewState((prev) => {
      if (!prev) return prev;
      const v = typeof next === 'function' ? next(prev) : next;
      return clampView(v, sizeRef.current.w, sizeRef.current.h, BOARD_WIDTH, BOARD_HEIGHT);
    });
  /** Active touch/mouse pointers (for two-finger pan & pinch), in canvas CSS pixels. */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ mid: { x: number; y: number }; dist: number; view: View } | null>(null);
  const panning = useRef<{ x: number; y: number; view: View } | null>(null);
  const spaceHeld = useRef(false);
  const pendingFill = useRef<{ p: Point; cx: number; cy: number } | null>(null);
  const draft = useRef<Stroke | null>(null);
  const marqueeStart = useRef<Point | null>(null);
  const lastPointer = useRef<Point | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [erasing, setErasing] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<Mode>('pen');
  const [color, setColor] = useState('#1E4D2B');
  const [width, setWidth] = useState(4);
  const [showKeys, setShowKeys] = useState(false);
  const [locked, setLocked] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState('');
  const [fillNote, setFillNote] = useState<string | null>(null);
  // Move / resize / rotate in progress: the transformed copies are drawn instead of the originals.
  const transform = useRef<{ kind: 'move' | 'scale' | 'rotate'; handle?: Handle; start: Point; box: Rect; originals: Stroke[] } | null>(null);
  const [preview, setPreview] = useState<Stroke[] | null>(null);
  const clipboard = useBoardClipboard();

  const visible = useMemo(() => strokes.filter((s) => !isHidden?.(s)), [strokes, isHidden]);
  const canErase = (s: Stroke) => !collaborative || s.authorId === myId || !s.locked || !!isAdmin;

  // Drop selections of strokes that disappeared (erased, muted, undone).
  useEffect(() => {
    const ids = new Set(visible.map((s) => s.id));
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visible]);

  const selectedStrokes = visible.filter((s) => selected.has(s.id));
  const canTransform = selectedStrokes.length > 0 && selectedStrokes.every(canErase);

  /** Board units per CSS pixel at the current zoom. */
  const unitsPerPx = () => 1 / (viewRef.current?.zoom ?? 0.5);

  // The canvas fills its box at the screen's real resolution.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setSize({ w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // First view: the remembered one, else the original 1600×1000 area. Re-clamped when the box resizes.
  useEffect(() => {
    if (!size.w || !size.h) return;
    setViewState((prev) => {
      let v = prev;
      if (!v && viewStore) {
        try {
          const saved = JSON.parse(localStorage.getItem(viewStore) ?? 'null');
          if (saved && [saved.x, saved.y, saved.zoom].every(Number.isFinite)) v = saved;
        } catch {
          /* ignore */
        }
      }
      return clampView(v ?? fitView(BOARD_HOME, size.w, size.h), size.w, size.h, BOARD_WIDTH, BOARD_HEIGHT);
    });
  }, [size.w, size.h, viewStore]);

  // Remember where you were looking (a moment after you stop moving).
  useEffect(() => {
    if (!view || !viewStore) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(viewStore, JSON.stringify(view));
      } catch {
        /* ignore */
      }
    }, 400);
    return () => clearTimeout(t);
  }, [view, viewStore]);

  const zoomBy = (factor: number, at?: { x: number; y: number }) =>
    setView((v) => zoomAt(v, factor, at?.x ?? sizeRef.current.w / 2, at?.y ?? sizeRef.current.h / 2, minZoomFor(sizeRef.current.w, sizeRef.current.h, BOARD_WIDTH, BOARD_HEIGHT)));
  const fitTo = (box: { x: number; y: number; w: number; h: number } | null) => {
    if (box && size.w) setView(fitView(box, size.w, size.h));
  };
  const fitDrawings = () => fitTo(unionBounds(visible.map(strokeBounds)) ?? BOARD_HOME);

  const authors = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of strokes) if (s.authorId !== myId) m.set(s.authorId, s.authorName ?? 'Someone');
    return [...m.entries()];
  }, [strokes, myId]);

  const redraw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const v = viewRef.current;
    if (!canvas || !ctx || !v || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
    }
    // Off-board area, then the board, then a light dot grid so panning is visible.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#e9ece9';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const k = dpr * v.zoom;
    ctx.setTransform(k, 0, 0, k, -v.x * k, -v.y * k);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    const step = v.zoom >= 0.6 ? 50 : v.zoom >= 0.25 ? 100 : 250;
    if (v.zoom * step >= 14) {
      ctx.fillStyle = '#d8ddd8';
      const r = 1.2 / v.zoom;
      const x0 = Math.max(0, Math.floor(v.x / step) * step);
      const y0 = Math.max(0, Math.floor(v.y / step) * step);
      const x1 = Math.min(BOARD_WIDTH, v.x + size.w / v.zoom);
      const y1 = Math.min(BOARD_HEIGHT, v.y + size.h / v.zoom);
      for (let gx = x0; gx <= x1; gx += step) for (let gy = y0; gy <= y1; gy += step) ctx.fillRect(gx - r, gy - r, r * 2, r * 2);
    }
    ctx.strokeStyle = '#c9d1c9';
    ctx.lineWidth = 1 / v.zoom;
    ctx.strokeRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    const previewById = new Map((preview ?? []).map((s) => [s.id, s]));
    for (const s of paintOrder(visible)) if (!erasing.has(s.id)) drawStroke(ctx, previewById.get(s.id) ?? s);
    if (draft.current) drawStroke(ctx, draft.current);
    const shown = selectedStrokes.map((s) => previewById.get(s.id) ?? s);
    for (const s of shown) dashedRect(ctx, strokeBounds(s), '#2471a388', unitsPerPx());
    const box = unionBounds(shown.map(strokeBounds));
    if (box && mode === 'select' && canTransform) drawHandles(ctx, box, unitsPerPx());
    if (marquee) dashedRect(ctx, marquee, '#888', unitsPerPx());
  };
  useEffect(() => {
    redraw();
  });

  /** Pointer position in canvas CSS pixels. */
  const local = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const toBoard = (e: { clientX: number; clientY: number }): Point => {
    const v = viewRef.current ?? { x: 0, y: 0, zoom: 1 };
    const l = local(e);
    return { x: Math.round((v.x + l.x / v.zoom) * 10) / 10, y: Math.round((v.y + l.y / v.zoom) * 10) / 10 };
  };

  // The minimap: the whole board, your drawings, and the part you're looking at.
  useEffect(() => {
    const c = miniRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !view || !size.w) return;
    const s = c.width / BOARD_WIDTH;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(s, 0, 0, s, 0, 0);
    for (const st of paintOrder(visible)) drawStroke(ctx, { ...st, width: Math.max(st.width, 12) });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = '#2471a3';
    ctx.lineWidth = 2;
    ctx.fillStyle = '#2471a322';
    const r = [view.x * s, view.y * s, (size.w / view.zoom) * s, (size.h / view.zoom) * s] as const;
    ctx.fillRect(...r);
    ctx.strokeRect(...r);
  }, [visible, view, size]);

  const onMiniPointer = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.type === 'pointermove' && e.buttons === 0) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const bx = ((e.clientX - rect.left) / rect.width) * BOARD_WIDTH;
    const by = ((e.clientY - rect.top) / rect.height) * BOARD_HEIGHT;
    setView((v) => centerOn(v, bx, by, sizeRef.current.w, sizeRef.current.h));
  };

  // Wheel: scroll pans; Ctrl/⌘ + scroll (and trackpad pinch, which arrives as Ctrl + wheel) zooms.
  // Attached natively because React's wheel listener is passive and can't stop the page scrolling.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      if (e.ctrlKey || e.metaKey) {
        zoomBy(Math.exp(-e.deltaY * unit * 0.0025), local(e));
      } else {
        const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
        const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit;
        setView((v) => ({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom }));
      }
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- actions (buttons + keyboard) ----
  const copy = () => {
    if (selectedStrokes.length) clipboard.copy(selectedStrokes);
  };
  const paste = () => {
    if (clipboard.strokes.length === 0) return;
    const fresh = clipboard.strokes.map((s) => ({
      ...s,
      id: newId(),
      authorId: myId,
      authorName: undefined,
      locked: collaborative && locked ? true : undefined,
    }));
    const at = lastPointer.current ?? { x: 40, y: 40 };
    const placed = translateTo(fresh, at);
    onAdd(placed);
    setSelected(new Set(placed.map((s) => s.id)));
    setMode('select');
  };
  const deleteSelected = () => {
    const ids = selectedStrokes.filter(canErase).map((s) => s.id);
    if (ids.length) onErase(ids);
    setSelected(new Set());
  };
  const selectAll = () => {
    setSelected(new Set(visible.map((s) => s.id)));
    setMode('select');
  };

  const nudge = (dx: number, dy: number) => {
    if (canTransform) onUpdate(moveStrokes(selectedStrokes, dx, dy));
  };

  const pickMode = (m: Mode) => {
    setMode(m);
    setFillNote(null);
    if (m !== 'select') setSelected(new Set());
  };
  const actionList = () => ({
    copy,
    paste,
    deleteSelected,
    selectAll,
    onUndo,
    nudge,
    clear: () => (showKeys ? setShowKeys(false) : setSelected(new Set())),
    zoom: (f: number) => zoomBy(f),
    fit: fitDrawings,
    pickMode,
    thicker: (d: number) => setWidth((w) => Math.min(20, Math.max(1, w + d))),
    toggleKeys: () => setShowKeys((v) => !v),
  });
  const actions = useRef(actionList());
  actions.current = actionList();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeBoard !== boardKey || isTyping(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const a = actions.current;
      if (mod && key === 'c') a.copy();
      else if (mod && key === 'v') a.paste();
      else if (mod && key === 'a') a.selectAll();
      else if (mod && key === 'z') a.onUndo();
      else if (key === 'delete' || key === 'backspace') a.deleteSelected();
      else if (key === 'escape') a.clear();
      else if (!mod && (key === '+' || key === '=')) a.zoom(1.25);
      else if (!mod && (key === '-' || key === '_')) a.zoom(0.8);
      else if (!mod && key === '0') a.fit();
      else if (!mod && !e.altKey && MODE_BY_KEY.has(key)) a.pickMode(MODE_BY_KEY.get(key)!);
      else if (!mod && key === '[') a.thicker(-1);
      else if (!mod && key === ']') a.thicker(1);
      else if (!mod && (key === '?' || (e.shiftKey && key === '/'))) a.toggleKeys();
      else if (key === ' ' && !e.repeat) {
        spaceHeld.current = true;
        if (canvasRef.current) canvasRef.current.style.cursor = 'grab';
      }
      else if (key.startsWith('arrow')) {
        const step = e.shiftKey ? 25 : 5;
        a.nudge(key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0, key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0);
      }
      else return;
      e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        spaceHeld.current = false;
        if (canvasRef.current) canvasRef.current.style.cursor = '';
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [boardKey]);

  // ---- move / resize / rotate ----
  const ROTATE_OFFSET_PX = 26;
  const HANDLE_HIT_PX = 12;

  /** What dragging from point p would do to the current selection, if anything. */
  const transformTargetAt = (p: Point): { kind: 'move' | 'scale' | 'rotate'; handle?: Handle; box: Rect } | null => {
    if (!canTransform) return null;
    const box = unionBounds(selectedStrokes.map(strokeBounds));
    if (!box) return null;
    const k = unitsPerPx();
    const hp = handlePositions(box, ROTATE_OFFSET_PX * k);
    const near = (q: Point) => Math.hypot(p.x - q.x, p.y - q.y) <= HANDLE_HIT_PX * k;
    if (near(hp.rotate)) return { kind: 'rotate', handle: 'rotate', box };
    for (const h of ['nw', 'ne', 'sw', 'se'] as const) if (near(hp[h])) return { kind: 'scale', handle: h, box };
    const pad = 6 * k;
    if (p.x >= box.x - pad && p.x <= box.x + box.w + pad && p.y >= box.y - pad && p.y <= box.y + box.h + pad) return { kind: 'move', box };
    return null;
  };

  const applyTransform = (
    tr: { kind: 'move' | 'scale' | 'rotate'; handle?: Handle; start: Point; box: Rect; originals: Stroke[] },
    p: Point,
    shift: boolean,
  ): Stroke[] => {
    const { box, start, originals } = tr;
    if (tr.kind === 'move') return moveStrokes(originals, p.x - start.x, p.y - start.y);
    if (tr.kind === 'rotate') {
      const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      let angle = Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(start.y - c.y, start.x - c.x);
      if (shift) angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12); // 15° steps
      return rotateStrokes(originals, c, angle);
    }
    const hp = handlePositions(box, 0);
    const handle = tr.handle as keyof typeof OPPOSITE;
    const anchor = hp[OPPOSITE[handle]];
    const corner = hp[handle];
    const safe = (v: number) => (Math.abs(v) < 0.05 ? (v < 0 ? -0.05 : 0.05) : v);
    let sx = box.w < 1 ? 1 : safe((p.x - anchor.x) / (corner.x - anchor.x));
    let sy = box.h < 1 ? 1 : safe((p.y - anchor.y) / (corner.y - anchor.y));
    if (shift) sx = sy = Math.abs(sx) > Math.abs(sy) ? sx : sy; // keep proportions
    return scaleStrokes(originals, anchor, sx, sy);
  };

  // ---- pointer handling ----
  // Ink is picked before fills (fills sit underneath it).
  const topmostAt = (p: Point) => [...paintOrder(visible)].reverse().find((s) => strokeHit(s, p, MIN_HIT_PX * unitsPerPx()));

  const paintBucket = (p: Point) => {
    if (p.x < 0 || p.y < 0 || p.x > BOARD_WIDTH || p.y > BOARD_HEIGHT) return setFillNote('Tap inside the board');
    const result = fillAt(visible, p, !!collaborative);
    if ('grow' in result) return;
    if ('error' in result) {
      setFillNote(result.error);
      return;
    }
    setFillNote(null);
    const fill: Stroke = {
      id: newId(),
      authorId: myId,
      tool: 'fill',
      color,
      width: 1,
      points: result.points,
      ...(result.rings.length ? { rings: result.rings } : {}),
      ...(collaborative && locked ? { locked: true } : {}),
    };
    // Tapping an existing fill of the same area recolors it (replaces it) instead of stacking another on top.
    const old = [...visible].reverse().find((s) => s.tool === 'fill' && pointInFill(s, p));
    if (old && canErase(old)) {
      const a = strokeBounds(old);
      const b = strokeBounds(fill);
      const same = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 12;
      if (same && old.color === color) return;
      if (same) onErase([old.id]);
    }
    onAdd([fill]);
  };

  const collectErase = (p: Point) => {
    const radius = MIN_HIT_PX * unitsPerPx() + width;
    const hits = visible.filter((s) => !erasing.has(s.id) && canErase(s) && strokeHit(s, p, radius));
    if (hits.length) setErasing((prev) => new Set([...prev, ...hits.map((s) => s.id)]));
  };

  /** Drop whatever the first finger started when a second finger turns it into a pinch/pan. */
  const cancelInProgress = () => {
    draft.current = null;
    transform.current = null;
    setPreview(null);
    marqueeStart.current = null;
    setMarquee(null);
    setErasing(new Set());
    pendingFill.current = null;
  };

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    activeBoard = boardKey;
    // Clicking the board takes keyboard focus away from text boxes (e.g. the chat box you just typed in),
    // so the tool shortcuts work instead of typing letters into chat.
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* not a capturable pointer (synthetic, or already gone): fine without capture */
    }
    const l = local(e);
    pointers.current.set(e.pointerId, l);
    if (pointers.current.size === 2) {
      // Two fingers: pan + pinch zoom.
      cancelInProgress();
      panning.current = null;
      const [a, b] = [...pointers.current.values()];
      if (viewRef.current) gesture.current = { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, view: viewRef.current };
      redraw();
      return;
    }
    if (pointers.current.size > 2 || gesture.current) return;
    if ((mode === 'hand' || e.button === 1 || spaceHeld.current) && viewRef.current) {
      panning.current = { x: l.x, y: l.y, view: viewRef.current };
      e.currentTarget.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const p = toBoard(e);
    lastPointer.current = p;

    if (mode === 'select') {
      const t = transformTargetAt(p);
      if (t) {
        transform.current = { ...t, start: p, originals: selectedStrokes };
        return;
      }
      const hit = topmostAt(p);
      if (hit) {
        setSelected((prev) => {
          if (e.shiftKey) {
            const next = new Set(prev);
            if (next.has(hit.id)) next.delete(hit.id);
            else next.add(hit.id);
            return next;
          }
          return prev.has(hit.id) ? prev : new Set([hit.id]);
        });
      } else {
        if (!e.shiftKey) setSelected(new Set());
        marqueeStart.current = p;
        setMarquee(rectFrom(p, p));
      }
      return;
    }
    if (mode === 'eraser') {
      setErasing(new Set());
      collectErase(p);
      return;
    }
    if (mode === 'fill') {
      // Filled on release, so a pinch that starts here doesn't paint.
      setSelected(new Set());
      pendingFill.current = { p, cx: l.x, cy: l.y };
      return;
    }
    if (mode === 'hand') return; // (panning was handled above)
    setSelected(new Set());
    draft.current = {
      id: newId(),
      authorId: myId,
      tool: mode,
      color,
      width,
      points: mode === 'pen' ? [p] : [p, p],
      ...(collaborative && locked ? { locked: true } : {}),
    };
    redraw();
  };

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const l = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, l);
    const g = gesture.current;
    if (g) {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const factor = (Math.hypot(a.x - b.x, a.y - b.y) || 1) / g.dist;
      const zoomed = zoomAt(g.view, factor, g.mid.x, g.mid.y, minZoomFor(size.w, size.h, BOARD_WIDTH, BOARD_HEIGHT));
      setView({ ...zoomed, x: zoomed.x - (mid.x - g.mid.x) / zoomed.zoom, y: zoomed.y - (mid.y - g.mid.y) / zoomed.zoom });
      return;
    }
    const pan = panning.current;
    if (pan) {
      setView({ ...pan.view, x: pan.view.x - (l.x - pan.x) / pan.view.zoom, y: pan.view.y - (l.y - pan.y) / pan.view.zoom });
      return;
    }
    if (pendingFill.current && Math.hypot(l.x - pendingFill.current.cx, l.y - pendingFill.current.cy) > 10) pendingFill.current = null;
    const p = toBoard(e);
    lastPointer.current = p;
    if (e.buttons === 0) {
      // Hover feedback for selection handles.
      if (mode === 'select') {
        const t = transformTargetAt(p);
        e.currentTarget.style.cursor = !t
          ? ''
          : t.kind === 'rotate'
            ? 'grab'
            : t.kind === 'move'
              ? 'move'
              : t.handle === 'nw' || t.handle === 'se'
                ? 'nwse-resize'
                : 'nesw-resize';
      }
      return;
    }
    const tr = transform.current;
    if (tr) {
      setPreview(applyTransform(tr, p, e.shiftKey));
      return;
    }
    if (mode === 'select' && marqueeStart.current) {
      setMarquee(rectFrom(marqueeStart.current, p));
      return;
    }
    if (mode === 'eraser') {
      collectErase(p);
      return;
    }
    const d = draft.current;
    if (!d) return;
    if (d.tool === 'pen') {
      const last = d.points[d.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 2) return;
      d.points.push(p);
    } else {
      d.points[1] = p;
    }
    redraw();
  };

  const onPointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
    if (gesture.current) {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    if (panning.current) {
      panning.current = null;
      e.currentTarget.style.cursor = spaceHeld.current ? 'grab' : '';
      return;
    }
    if (pendingFill.current) {
      const { p } = pendingFill.current;
      pendingFill.current = null;
      if (e.type === 'pointerup') paintBucket(p);
      return;
    }
    if (transform.current) {
      const changed = preview;
      transform.current = null;
      setPreview(null);
      if (changed) onUpdate(changed);
      return;
    }
    if (mode === 'select' && marqueeStart.current && marquee) {
      const box = marquee;
      const hits = visible.filter((s) => rectsIntersect(strokeBounds(s), box)).map((s) => s.id);
      setSelected((prev) => new Set([...(e.shiftKey ? prev : []), ...hits]));
      marqueeStart.current = null;
      setMarquee(null);
      return;
    }
    if (mode === 'eraser') {
      if (erasing.size) onErase([...erasing]);
      setErasing(new Set());
      return;
    }
    const d = draft.current;
    draft.current = null;
    if (d) onAdd([d]);
  };

  const groupBox = unionBounds(selectedStrokes.map(strokeBounds));

  return (
    <section className={`whiteboard mode-${mode}`} onPointerEnter={() => (activeBoard = boardKey)}>
      <header>
        <h3>{title}</h3>
        <div className="toolbar" role="toolbar" aria-label={`${title} tools`}>
          {MODES.map((t) => (
            <button
              key={t.mode}
              title={`${t.title} (${t.key}${t.alt ? ` or ${t.alt}` : ''})`}
              aria-keyshortcuts={[t.key, t.alt].filter(Boolean).join(' ')}
              className={mode === t.mode ? 'active' : ''}
              onClick={() => pickMode(t.mode)}
            >
              {t.label}
              <kbd className="tool-key">{t.key}</kbd>
            </button>
          ))}
          <label title="Color">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </label>
          <label title="Thickness">
            <input type="range" min={1} max={20} value={width} onChange={(e) => setWidth(Number(e.target.value))} title="Thickness ([ and ])" />
          </label>
          {collaborative && (
            <label className={`lock-toggle ${locked ? 'on' : ''}`} title="Other people can't erase unerasable ink. They can only hide it by muting you.">
              <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} /> 🔒 Unerasable ink
            </label>
          )}
          <span className="divider" />
          <button onClick={copy} disabled={selectedStrokes.length === 0} title="Ctrl+C">
            Copy{selectedStrokes.length ? ` (${selectedStrokes.length})` : ''}
          </button>
          <button onClick={paste} disabled={clipboard.strokes.length === 0} title="Ctrl+V: pastes where your cursor is">
            Paste
          </button>
          <button onClick={deleteSelected} disabled={!selectedStrokes.some(canErase)} title="Delete">
            Delete
          </button>
          <button onClick={onUndo} title="Ctrl+Z">
            Undo
          </button>
          <button onClick={onClearMine}>Clear mine</button>
          {props.onShare && (
            <button onClick={() => setSharing((v) => !v)} disabled={visible.length === 0} aria-expanded={sharing} title="Post a picture of this board (or just what's selected) in chat">
              💬 Share
            </button>
          )}
        </div>
        {sharing && props.onShare && (
          <form
            className="share-box"
            onSubmit={(e) => {
              e.preventDefault();
              props.onShare!(selectedStrokes.length ? selectedStrokes : visible, shareNote.trim());
              setSharing(false);
              setShareNote('');
            }}
          >
            <input value={shareNote} onChange={(e) => setShareNote(e.target.value)} maxLength={300} placeholder="Add a note (optional)" aria-label="Note to send with the drawing" autoFocus />
            <button className="primary" type="submit">
              Send {selectedStrokes.length ? `${selectedStrokes.length} selected` : 'whole board'} to chat
            </button>
          </form>
        )}
      </header>
      <div
        className="canvas-wrap"
        ref={wrapRef}
        // Middle button inside the board pans the board. Stop the browser's own middle-click "autoscroll"
        // (Windows) from scrolling the page at the same time, and Linux middle-click paste.
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onContextMenu={(e) => e.preventDefault()}
        />
        <canvas
          ref={miniRef}
          className="board-minimap"
          width={160}
          height={100}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            onMiniPointer(e);
          }}
          onPointerMove={onMiniPointer}
          aria-label="Board overview: tap to jump there"
        />
        <div className="zoom-controls" role="group" aria-label="Zoom">
          <button onClick={() => zoomBy(0.8)} aria-label="Zoom out" title="Zoom out (−)">
            −
          </button>
          <button
            className="zoom-level"
            onClick={() => view && setView(zoomAt(view, 1 / view.zoom, size.w / 2, size.h / 2, 0))}
            title="Back to 100%"
          >
            {Math.round((view?.zoom ?? 1) * 100)}%
          </button>
          <button onClick={() => zoomBy(1.25)} aria-label="Zoom in" title="Zoom in (+)">
            +
          </button>
          <button onClick={fitDrawings} title="Show all drawings (0)">
            ⤢
          </button>
          <button onClick={() => fitTo({ x: 0, y: 0, w: BOARD_WIDTH, h: BOARD_HEIGHT })} title="Whole board">
            🗺
          </button>
          <button className="keys-button" onClick={() => setShowKeys((v) => !v)} title="Keyboard shortcuts (?)" aria-expanded={showKeys}>
            ⌨
          </button>
        </div>
        {showKeys && (
          <div className="shortcut-sheet" role="dialog" aria-label="Keyboard shortcuts">
            <div className="row">
              <strong>Keyboard shortcuts</strong>
              <button className="link" onClick={() => setShowKeys(false)} aria-label="Close">
                ✕
              </button>
            </div>
            <dl>
              {SHORTCUTS.map(([k, what]) => (
                <div key={k}>
                  <dt>
                    <kbd>{/Mac|iPhone|iPad/.test(navigator.userAgent) ? k.replace(/Ctrl\+/g, '⌘') : k}</kbd>
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
            <small className="hint">They work on the board your mouse was last over, and never while you’re typing.</small>
          </div>
        )}
      </div>
      <p className="board-hint">
        {mode === 'select'
          ? groupBox
            ? canTransform
              ? `${selectedStrokes.length} selected · drag to move · corners resize (Shift keeps shape) · ◯ rotates · Ctrl+C/V · Delete`
              : `${selectedStrokes.length} selected · some is someone's unerasable ink, so it can be copied but not moved`
            : 'Click a drawing or drag a box to select. Shift adds to the selection. Ctrl+A selects all.'
          : mode === 'hand'
            ? 'Drag to move around. Scroll or two fingers pan; Ctrl+scroll or pinch zooms.'
          : mode === 'fill'
            ? fillNote ?? `Tap inside a closed shape to fill it.${collaborative ? ' Fills that would spill over the whole shared board are blocked.' : ''}${collaborative && locked ? ' 🔒 Unerasable.' : ''}`
            : collaborative && locked
              ? '🔒 New ink is unerasable by others.'
              : ''}
      </p>
      {collaborative && authors.length > 0 && (
        <details className="mute-list">
          <summary>People drawing here ({authors.length})</summary>
          {authors.map(([id, name]) => {
            const hidden = strokes.some((s) => s.authorId === id && isHidden?.(s));
            return (
              <div key={id} className="row">
                <button className="link" onClick={() => props.onAuthorClick?.(id)}>
                  {name}
                </button>
                <label>
                  <input type="checkbox" checked={hidden} onChange={() => props.onToggleHideAuthor?.(id, name)} /> Hide
                  their drawings here
                </label>
              </div>
            );
          })}
        </details>
      )}
    </section>
  );
}

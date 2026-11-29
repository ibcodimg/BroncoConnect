import { MAX_FUNCTIONS, normalizeExpr, splitPastedFunctions, tryParseExpr } from '@shared/graph';

export const GRAPH_COLORS = ['#1E4D2B', '#c0392b', '#2471a3', '#b9770e', '#7d3c98', '#117a65'];

/** Draw y = f(x) curves on a canvas, x and y from -range to +range (y scaled to keep squares square). */
export function drawGraph(canvas: HTMLCanvasElement, fns: (((x: number) => number) | null)[], range: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const scale = W / (2 * range); // px per unit, same on both axes
  const toPx = (x: number, y: number) => [W / 2 + x * scale, H / 2 - y * scale];
  ctx.clearRect(0, 0, W, H);

  const step = range > 25 ? 5 : 1;
  ctx.strokeStyle = '#e8e8e8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = -Math.ceil(range / step) * step; i <= range; i += step) {
    const [gx] = toPx(i, 0);
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
  }
  const yRange = H / 2 / scale;
  for (let i = -Math.ceil(yRange / step) * step; i <= yRange; i += step) {
    const [, gy] = toPx(0, i);
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
  }
  ctx.stroke();
  ctx.strokeStyle = '#555';
  const [ox, oy] = toPx(0, 0);
  ctx.beginPath();
  ctx.moveTo(ox, 0);
  ctx.lineTo(ox, H);
  ctx.moveTo(0, oy);
  ctx.lineTo(W, oy);
  ctx.stroke();

  fns.forEach((fn, i) => {
    if (!fn) return;
    ctx.strokeStyle = GRAPH_COLORS[i % GRAPH_COLORS.length];
    ctx.lineWidth = Math.max(2, W / 300);
    ctx.beginPath();
    let prevY: number | null = null;
    for (let px = 0; px <= W; px++) {
      const x = (px - W / 2) / scale;
      const y = fn(x);
      const [, py] = toPx(x, y);
      // Break the line where the function is undefined or jumps off-screen (asymptotes like tan x, 1/x).
      if (!Number.isFinite(y) || (prevY !== null && Math.abs(py - prevY) > H)) {
        prevY = Number.isFinite(y) ? py : null;
        if (Number.isFinite(y)) ctx.moveTo(px, py);
        continue;
      }
      if (prevY === null) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
      prevY = py;
    }
    ctx.stroke();
  });
}

export const compileAll = (exprs: string[]) => exprs.map((e) => (e.trim() ? tryParseExpr(e) : { fn: null, error: null }));

/** Add functions to a list without duplicates, keeping at most MAX_FUNCTIONS (oldest dropped first). */
export function mergeFunctions(existing: string[], incoming: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of [...existing, ...incoming]) {
    const n = normalizeExpr(e);
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out.slice(-MAX_FUNCTIONS);
}

export { splitPastedFunctions };

/** Copy text, falling back to the old selection trick where the async clipboard API isn't allowed. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

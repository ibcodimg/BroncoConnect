/**
 * Whiteboard camera. `x`/`y` is the board point at the canvas's top-left corner and `zoom` is CSS
 * pixels per board unit (1 = 100%).
 */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MAX_ZOOM = 8;

/** Smallest zoom: the whole board fits in half the canvas. */
export const minZoomFor = (w: number, h: number, boardW: number, boardH: number) => Math.min(w / boardW, h / boardH) * 0.5;

/** A view that shows `box` (plus a margin) centered in a w×h canvas. */
export function fitView(box: Box, w: number, h: number, margin = 0.06): View {
  const bw = Math.max(box.w, 50);
  const bh = Math.max(box.h, 50);
  const zoom = Math.min(w / bw, h / bh) * (1 - 2 * margin);
  return { zoom, x: box.x + bw / 2 - w / 2 / zoom, y: box.y + bh / 2 - h / 2 / zoom };
}

/** Zoom by `factor` keeping the board point under canvas point (px, py) where it is. */
export function zoomAt(v: View, factor: number, px: number, py: number, minZoom: number, maxZoom = MAX_ZOOM): View {
  const zoom = Math.min(maxZoom, Math.max(minZoom, v.zoom * factor));
  const bx = v.x + px / v.zoom;
  const by = v.y + py / v.zoom;
  return { zoom, x: bx - px / zoom, y: by - py / zoom };
}

/** Keep the zoom in range and at least a quarter of the canvas over the board. */
export function clampView(v: View, w: number, h: number, boardW: number, boardH: number): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(minZoomFor(w, h, boardW, boardH), v.zoom));
  const vw = w / zoom;
  const vh = h / zoom;
  const clamp = (val: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, val));
  return { zoom, x: clamp(v.x, -vw * 0.75, boardW - vw * 0.25), y: clamp(v.y, -vh * 0.75, boardH - vh * 0.25) };
}

/** Pan so the board point (bx, by) is in the middle of the canvas. */
export const centerOn = (v: View, bx: number, by: number, w: number, h: number): View => ({ ...v, x: bx - w / 2 / v.zoom, y: by - h / 2 / v.zoom });

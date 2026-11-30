import type { Point, Stroke } from './types';

/**
 * Paint bucket. The board is vector ink, so a fill is computed like this:
 *   1. the client draws all ink onto a small hidden canvas (FILL_SCALE of the board) → a "walls" mask
 *   2. floodRegion: grow from the tapped pixel through everything that isn't wall
 *   3. traceContours: marching squares turns the region's edges into closed rings (outer edge + holes)
 *   4. simplify the rings and scale back to board units
 * The result is stored as a stroke with tool 'fill': all rings' points in one list, plus `rings`
 * (where each ring after the first starts). It's drawn with the even-odd rule, underneath ink.
 */

export const FILL_SCALE = 0.5;
export const FILL_MAX_POINTS = 4000;
export const FILL_MAX_RINGS = 250;
/** On the shared board a single fill may cover at most this many square board units (~1600×1250). */
export const SHARED_FILL_MAX_AREA = 2_000_000;

/** `grow`: the paint reached the edge of the area that was checked, so check a bigger one. */
export type FillResult = { points: Point[]; rings: number[] } | { error: string } | { grow: true };

/** Which sides of the checked area are the real edges of the board. */
export type Edges = { left: boolean; top: boolean; right: boolean; bottom: boolean };
const ALL_EDGES: Edges = { left: true, top: true, right: true, bottom: true };

/** Split a fill stroke's points into its rings. */
export function fillRings(s: Pick<Stroke, 'points' | 'rings'>): Point[][] {
  const starts = [0, ...(s.rings ?? []), s.points.length];
  const out: Point[][] = [];
  for (let i = 0; i < starts.length - 1; i++) if (starts[i + 1] - starts[i] >= 3) out.push(s.points.slice(starts[i], starts[i + 1]));
  return out;
}

/** Join rings back into one point list + ring start indices. */
export function joinRings(rings: Point[][]): { points: Point[]; rings: number[] } {
  const points: Point[] = [];
  const starts: number[] = [];
  rings.forEach((r, i) => {
    if (i > 0) starts.push(points.length);
    points.push(...r);
  });
  return { points, rings: starts };
}

/** Even-odd point-in-polygon over all rings (so holes count as outside). */
export function pointInFill(s: Pick<Stroke, 'points' | 'rings'>, p: Point): boolean {
  let inside = false;
  for (const ring of fillRings(s)) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

/**
 * Flood fill (4-connected, scanline) from (sx, sy) through cells where walls == 0.
 * Returns the region mask, its area in cells, and whether it reaches the edge of the board.
 */
export function floodRegion(walls: Uint8Array, w: number, h: number, sx: number, sy: number) {
  const region = new Uint8Array(w * h);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h || walls[sy * w + sx])
    return { region, area: 0, touchesEdge: false, edges: { left: false, top: false, right: false, bottom: false } };
  const stack = [sx, sy];
  let area = 0;
  let touchesEdge = false;
  const edges = { left: false, top: false, right: false, bottom: false };
  const open = (x: number, y: number) => !walls[y * w + x] && !region[y * w + x];
  while (stack.length) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    if (!open(x, y)) continue;
    while (x > 0 && open(x - 1, y)) x--;
    let up = false;
    let down = false;
    for (; x < w && open(x, y); x++) {
      region[y * w + x] = 1;
      area++;
      if (x === 0) edges.left = true;
      if (x === w - 1) edges.right = true;
      if (y === 0) edges.top = true;
      if (y === h - 1) edges.bottom = true;
      if (y > 0) {
        const o = open(x, y - 1);
        if (o && !up) stack.push(x, y - 1);
        up = o;
      }
      if (y < h - 1) {
        const o = open(x, y + 1);
        if (o && !down) stack.push(x, y + 1);
        down = o;
      }
    }
  }
  touchesEdge = edges.left || edges.right || edges.top || edges.bottom;
  return { region, area, touchesEdge, edges };
}

/** Grow a mask by one cell in all 8 directions, so the fill tucks under the edge of the ink. */
export function dilate(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(mask);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h) out[ny * w + nx] = 1;
        }
    }
  return out;
}

/**
 * Marching squares: closed rings along the boundary of the mask, in cell units (cell centers at
 * integer + 0.5). The grid is padded by one empty cell so every ring closes.
 */
export function traceContours(mask: Uint8Array, w: number, h: number): Point[][] {
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0);
  // Edge midpoints are keyed by doubled coordinates so they're exact integers.
  const key = (x2: number, y2: number) => x2 * 100003 + y2;
  const next = new Map<number, number>(); // directed segment start → end (keys)
  const coord = new Map<number, Point>();
  const add = (ax2: number, ay2: number, bx2: number, by2: number) => {
    const a = key(ax2, ay2);
    const b = key(bx2, by2);
    next.set(a, b);
    coord.set(a, { x: ax2 / 2, y: ay2 / 2 });
    coord.set(b, { x: bx2 / 2, y: by2 / 2 });
  };
  for (let y = -1; y < h; y++)
    for (let x = -1; x < w; x++) {
      // Corners of this cell are the centers of 4 mask cells.
      const tl = at(x, y);
      const tr = at(x + 1, y);
      const br = at(x + 1, y + 1);
      const bl = at(x, y + 1);
      const c = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (c === 0 || c === 15) continue;
      // Midpoints of the cell's edges, doubled. (Corner (x,y) sits at x + 0.5.)
      const X = 2 * x + 1;
      const Y = 2 * y + 1;
      const top = [X + 1, Y] as const;
      const right = [X + 2, Y + 1] as const;
      const bottom = [X + 1, Y + 2] as const;
      const left = [X, Y + 1] as const;
      // Segments are directed with the region on their left, so rings come out consistently.
      const seg = (a: readonly [number, number], b: readonly [number, number]) => add(a[0], a[1], b[0], b[1]);
      switch (c) {
        case 1: seg(bottom, left); break;
        case 2: seg(right, bottom); break;
        case 3: seg(right, left); break;
        case 4: seg(top, right); break;
        case 5: seg(top, left); seg(bottom, right); break; // saddle: keep the two corners apart
        case 6: seg(top, bottom); break;
        case 7: seg(top, left); break;
        case 8: seg(left, top); break;
        case 9: seg(bottom, top); break;
        case 10: seg(left, bottom); seg(right, top); break; // saddle
        case 11: seg(right, top); break;
        case 12: seg(left, right); break;
        case 13: seg(bottom, right); break;
        case 14: seg(left, bottom); break;
      }
    }
  const rings: Point[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ring: Point[] = [];
    let k: number | undefined = start;
    while (k !== undefined && !seen.has(k)) {
      seen.add(k);
      ring.push(coord.get(k)!);
      k = next.get(k);
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

/** Ramer–Douglas–Peucker on a closed ring. */
export function simplifyRing(ring: Point[], eps: number): Point[] {
  if (ring.length < 8) return ring;
  // Split the ring at its two farthest-apart points (approximately) and simplify both halves.
  let far = 0;
  for (let i = 1; i < ring.length; i++) if (dist2(ring[0], ring[i]) > dist2(ring[0], ring[far])) far = i;
  const a = rdp(ring.slice(0, far + 1), eps);
  const b = rdp([...ring.slice(far), ring[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function rdp(pts: Point[], eps: number): Point[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = pts[i];
    const b = pts[j];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let best = -1;
    let bestD = eps;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((b.x - a.x) * (a.y - pts[k].y) - (a.x - pts[k].x) * (b.y - a.y)) / len;
      if (d > bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

const ringArea = (r: Point[]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y);
  return Math.abs(a / 2);
};

/**
 * The whole paint-bucket computation, from a walls mask (cells covered by ink) and the tapped point
 * in board units (relative to the checked area). `shared` applies the shared-board limits (no leaking
 * fills, size cap). `boardEdges` says which sides of the checked area are the board's real edges:
 * reaching any other side means the area is bigger than what was checked → { grow: true }.
 */
export function computeFill(
  walls: Uint8Array,
  w: number,
  h: number,
  tap: Point,
  scale: number,
  shared: boolean,
  boardEdges: Edges = ALL_EDGES,
): FillResult {
  const sx = Math.floor(tap.x * scale);
  const sy = Math.floor(tap.y * scale);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return { error: 'Tap inside the board' };
  if (walls[sy * w + sx]) return { error: 'Tap inside an empty area, not on a line' };
  const { region, area, edges } = floodRegion(walls, w, h, sx, sy);
  const sides = ['left', 'top', 'right', 'bottom'] as const;
  if (sides.some((s) => edges[s] && !boardEdges[s])) return { grow: true };
  const touchesEdge = sides.some((s) => edges[s]);
  if (shared && touchesEdge) return { error: "That area isn't closed, so the paint would spill over the whole board. Close the shape first." };
  if (shared && area / (scale * scale) > SHARED_FILL_MAX_AREA) return { error: 'That area is too big to fill on the shared board' };

  const rings = traceContours(dilate(region, w, h), w, h)
    .filter((r) => ringArea(r) >= 2) // specks
    .sort((a, b) => ringArea(b) - ringArea(a))
    .slice(0, FILL_MAX_RINGS);
  for (let eps = 0.6; eps <= 4; eps *= 2) {
    const simple = rings.map((r) => simplifyRing(r, eps)).filter((r) => r.length >= 3);
    const total = simple.reduce((n, r) => n + r.length, 0);
    if (total <= FILL_MAX_POINTS && simple.length > 0) {
      return joinRings(simple.map((r) => r.map((p) => ({ x: Math.round((p.x / scale) * 10) / 10, y: Math.round((p.y / scale) * 10) / 10 }))));
    }
  }
  return { error: 'That area is too detailed to fill' };
}

/** Server-side check of a fill stroke's ring structure. */
export function validRings(points: number, rings: unknown): boolean {
  if (rings === undefined) return true;
  if (!Array.isArray(rings) || rings.length >= FILL_MAX_RINGS) return false;
  let prev = 0;
  for (const r of rings) {
    if (!Number.isInteger(r) || r < prev + 3 || r > points - 3) return false;
    prev = r;
  }
  return true;
}

import { fillRings, joinRings } from './fill';
import { SHARED_DRAWING_MAX_POINTS, SHARED_DRAWING_MAX_STROKES, type Point, type Stroke } from './types';

/**
 * Shrink a set of strokes so it fits in a chat message: at most SHARED_DRAWING_MAX_STROKES strokes
 * (the most recent ones) and SHARED_DRAWING_MAX_POINTS points in total, thinning long pen strokes
 * evenly. Shapes (line/rect/ellipse) only ever need their two points. Returns [] for nothing to share.
 */
export function shrinkDrawing(strokes: Stroke[]): Stroke[] {
  const kept = strokes.filter((s) => s.points.length > 0).slice(-SHARED_DRAWING_MAX_STROKES);
  const shapes = (s: Stroke) => (s.tool === 'pen' || s.tool === 'fill' ? s.points : [s.points[0], s.points[s.points.length - 1]]);
  const thin = (pts: Point[], step: number) => (step > 1 && pts.length > 2 ? pts.filter((_, i) => i % step === 0 || i === pts.length - 1) : pts);
  const round = (p: Point) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
  const total = kept.reduce((n, s) => n + shapes(s).length, 0);
  const step = Math.max(1, Math.ceil(total / SHARED_DRAWING_MAX_POINTS));
  return kept.map((s) => {
    const base = { id: s.id, authorId: s.authorId, tool: s.tool, color: s.color, width: s.width };
    if (s.tool === 'fill') {
      // Thin each ring separately (keeping at least a triangle) so the ring structure stays valid.
      const rings = fillRings(s).map((r) => {
        const t = thin(r, step);
        return t.length >= 3 ? t : r.slice(0, 3);
      });
      const joined = joinRings(rings.map((r) => r.map(round)));
      return { ...base, points: joined.points, ...(joined.rings.length ? { rings: joined.rings } : {}) };
    }
    return { ...base, points: thin(shapes(s), step).map(round) };
  });
}

export const drawingPointCount = (strokes: Stroke[]) => strokes.reduce((n, s) => n + s.points.length, 0);

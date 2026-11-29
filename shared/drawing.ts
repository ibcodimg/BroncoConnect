import { SHARED_DRAWING_MAX_POINTS, SHARED_DRAWING_MAX_STROKES, type Stroke } from './types';

/**
 * Shrink a set of strokes so it fits in a chat message: at most SHARED_DRAWING_MAX_STROKES strokes
 * (the most recent ones) and SHARED_DRAWING_MAX_POINTS points in total, thinning long pen strokes
 * evenly. Shapes (line/rect/ellipse) only ever need their two points. Returns [] for nothing to share.
 */
export function shrinkDrawing(strokes: Stroke[]): Stroke[] {
  const kept = strokes.filter((s) => s.points.length > 0).slice(-SHARED_DRAWING_MAX_STROKES);
  const shapes = (s: Stroke) => (s.tool === 'pen' ? s.points : [s.points[0], s.points[s.points.length - 1]]);
  const total = kept.reduce((n, s) => n + shapes(s).length, 0);
  const step = Math.max(1, Math.ceil(total / SHARED_DRAWING_MAX_POINTS));
  return kept.map((s) => {
    const pts = shapes(s);
    const thinned = step > 1 && pts.length > 2 ? pts.filter((_, i) => i % step === 0 || i === pts.length - 1) : pts;
    return {
      id: s.id,
      authorId: s.authorId,
      tool: s.tool,
      color: s.color,
      width: s.width,
      points: thinned.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })),
    };
  });
}

export const drawingPointCount = (strokes: Stroke[]) => strokes.reduce((n, s) => n + s.points.length, 0);

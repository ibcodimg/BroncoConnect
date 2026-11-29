import { formatFunctionSet, tryParseExpr } from '@shared/graph';
import { useEffect, useRef, useState } from 'react';
import { GRAPH_COLORS, copyText, drawGraph } from '../lib/graph';

/** A graph shared in chat: small preview, the functions, and buttons to take them into your own calculator. */
export default function GraphCard({ exprs, onAdd }: { exprs: string[]; onAdd?: (exprs: string[]) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (canvas.current) drawGraph(canvas.current, exprs.map((e) => tryParseExpr(e).fn), 10);
  }, [exprs]);

  return (
    <div className="graph-card">
      <canvas ref={canvas} width={320} height={160} aria-label={`Graph of ${exprs.map((e) => `y = ${e}`).join(', ')}`} />
      <ul>
        {exprs.map((e, i) => (
          <li key={i}>
            <span className="swatch" style={{ background: GRAPH_COLORS[i % GRAPH_COLORS.length] }} />y = {e}
          </li>
        ))}
      </ul>
      <div className="row">
        {onAdd && (
          <button
            className="small"
            onClick={() => {
              onAdd(exprs);
              setDone('Added');
            }}
          >
            ➕ Add to my calculator
          </button>
        )}
        <button className="small" onClick={async () => setDone((await copyText(formatFunctionSet(exprs))) ? 'Copied' : 'Couldn’t copy')}>
          📋 Copy
        </button>
        {done && <small className="hint">{done} ✓</small>}
      </div>
    </div>
  );
}

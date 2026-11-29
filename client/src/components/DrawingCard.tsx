import type { Stroke } from '@shared/types';
import { useState } from 'react';
import StrokePreview from './StrokePreview';

/** A whiteboard drawing shared in chat, with a button to copy it onto your own personal board. */
export default function DrawingCard({ strokes, onCopy }: { strokes: Stroke[]; onCopy?: (strokes: Stroke[]) => void }) {
  const [done, setDone] = useState(false);
  return (
    <div className="chat-drawing">
      <StrokePreview strokes={strokes} width={480} height={300} />
      {onCopy && (
        <div className="row">
          <button
            className="small"
            onClick={() => {
              onCopy(strokes);
              setDone(true);
            }}
          >
            ➕ Copy to my board
          </button>
          {done && <small className="hint">Added to your personal board ✓</small>}
        </div>
      )}
    </div>
  );
}

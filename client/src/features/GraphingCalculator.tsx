import { MAX_FUNCTIONS, formatFunctionSet, normalizeExpr } from '@shared/graph';
import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { GRAPH_COLORS, compileAll, copyText, drawGraph, splitPastedFunctions } from '../lib/graph';

interface Props {
  exprs: string[];
  onChange: (exprs: string[]) => void;
  /** Send these functions to the room's chat, with an optional caption. */
  onShare?: (exprs: string[], caption: string) => void;
}

/** y = f(x) grapher, available in every chatroom. Functions can be copied, pasted and shared to chat. */
export default function GraphingCalculator({ exprs, onChange, onShare }: Props) {
  const [range, setRange] = useState(10);
  const [status, setStatus] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [caption, setCaption] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const rows = exprs.length ? exprs : [''];
  const compiled = useMemo(() => compileAll(rows), [rows]);
  const valid = rows.filter((_, i) => compiled[i].fn);

  useEffect(() => {
    if (canvas.current) drawGraph(canvas.current, compiled.map((c) => c.fn), range);
  }, [compiled, range]);

  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), 3500);
    return () => clearTimeout(t);
  }, [status]);

  const setRow = (i: number, v: string) => onChange(rows.map((p, j) => (j === i ? v : p)));
  const removeRow = (i: number) => onChange(rows.filter((_, j) => j !== i));

  // Pasting several functions into one box (e.g. copied from chat) fills in one row each.
  const onPasteRow = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/[\n;]/.test(text.trim())) return; // a single function pastes normally
    e.preventDefault();
    const incoming = splitPastedFunctions(text);
    const next = [...rows.slice(0, i), ...incoming, ...rows.slice(i + 1)].filter((r, j, all) => r.trim() || all.length === 1);
    onChange(next.slice(0, MAX_FUNCTIONS));
    setStatus(`Pasted ${incoming.length} function${incoming.length === 1 ? '' : 's'}`);
  };

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const incoming = splitPastedFunctions(text);
      if (!incoming.length) return setStatus('Nothing to paste — copy some functions first');
      const kept = rows.filter((r) => r.trim());
      onChange([...kept, ...incoming].slice(-MAX_FUNCTIONS));
      setStatus(`Pasted ${incoming.length} function${incoming.length === 1 ? '' : 's'}`);
    } catch {
      setStatus('Your browser blocked pasting here — long-press a function box and choose Paste instead');
    }
  };

  const copy = async () => {
    if (!valid.length) return setStatus('Nothing to copy yet');
    setStatus((await copyText(formatFunctionSet(valid))) ? `Copied ${valid.length} function${valid.length === 1 ? '' : 's'} — paste them in chat or another calculator` : 'Couldn’t copy');
  };

  const share = () => {
    if (!valid.length || !onShare) return;
    onShare(valid, caption);
    setSharing(false);
    setCaption('');
    setStatus('Shared to chat');
  };

  return (
    <section className="feature grapher">
      {rows.map((e, i) => (
        <div key={i} className="expr-row">
          <span className="expr-label" style={{ color: GRAPH_COLORS[i % GRAPH_COLORS.length] }}>
            y =
          </span>
          <input
            value={e}
            onChange={(ev) => setRow(i, ev.target.value)}
            onBlur={() => compiled[i]?.fn && e !== normalizeExpr(e) && setRow(i, normalizeExpr(e))}
            onPaste={(ev) => onPasteRow(i, ev)}
            placeholder={i === 0 ? 'e.g. sin(x) or x^2 - 3' : ''}
            aria-label={`Function ${i + 1}`}
            // Phone keyboards: no auto-capital "Sin(X)", no autocorrect turning "cos" into "Cosine".
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
          />
          {(rows.length > 1 || e) && (
            <button className="link expr-remove" onClick={() => (rows.length > 1 ? removeRow(i) : setRow(0, ''))} aria-label={`Remove function ${i + 1}`}>
              ✕
            </button>
          )}
          {compiled[i]?.error && <small className="error">{compiled[i].error}</small>}
        </div>
      ))}
      <div className="row grapher-actions">
        {rows.length < MAX_FUNCTIONS && <button onClick={() => onChange([...rows, ''])}>+ Add</button>}
        {onShare && (
          <button onClick={() => setSharing((v) => !v)} disabled={!valid.length} aria-expanded={sharing}>
            💬 Share to chat
          </button>
        )}
        <button onClick={copy} disabled={!valid.length}>
          📋 Copy
        </button>
        <button onClick={paste}>📥 Paste</button>
      </div>
      {sharing && (
        <form
          className="share-box"
          onSubmit={(e) => {
            e.preventDefault();
            share();
          }}
        >
          <input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={300} placeholder="Add a note (optional)" aria-label="Note to send with the graph" autoFocus />
          <button className="primary" type="submit">
            Send {valid.length} function{valid.length === 1 ? '' : 's'}
          </button>
        </form>
      )}
      {status && (
        <p className="status" role="status">
          {status}
        </p>
      )}
      <label className="zoom">
        Zoom ±{range}
        <input type="range" min={2} max={50} value={range} onChange={(e) => setRange(Number(e.target.value))} />
      </label>
      <canvas ref={canvas} width={600} height={400} />
    </section>
  );
}

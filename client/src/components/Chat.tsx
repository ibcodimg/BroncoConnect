import { graphMessage, parseFunctionSet, splitGraphMessage } from '@shared/graph';
import { completeMention, mentionQuery, mentions as textMentions, splitMentions } from '@shared/mentions';
import { ADMIN_PIN_DURATIONS, PIN_DURATIONS, type AutoModWarning, type ChatMessage, type PinnedMessage, type Stroke } from '@shared/types';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { endsIn } from '../lib/live';
import { useMutes } from '../lib/mutes';
import DrawingCard from './DrawingCard';
import GraphCard from './GraphCard';
import { EditBox, EditedTag, Versions, useOpenHistory } from './MessageEditing';
import ReportMessageDialog, { type ReportableMessage } from './ReportMessageDialog';
import { UserName } from './UserCard';

export interface OutgoingMessage {
  text: string;
  replyTo?: string;
  mentions?: string[];
}

type Person = { publicId: string; displayName: string };

interface Props {
  roomId: string;
  messages: ChatMessage[];
  myId: string;
  isAdmin?: boolean;
  /** People who can be @mentioned (who's in the room); recent message authors are added automatically. */
  people?: Person[];
  onSend: (message: OutgoingMessage) => void;
  /** Delete a message (your own, or any if admin). */
  onDelete: (messageId: string) => void;
  /** Edit your own message. */
  onEdit: (messageId: string, text: string) => void;
  /** Put shared functions into this room's calculator. */
  onAddGraph?: (exprs: string[]) => void;
  /** Copy a drawing shared in chat onto your personal board. */
  onCopyDrawing?: (strokes: Stroke[]) => void;
  pins?: PinnedMessage[];
  /** Auto-moderation blocked your last message. */
  warning?: AutoModWarning | null;
  onDismissWarning?: () => void;
  onPin?: (messageId: string, minutes: number) => void;
  onUnpin?: (messageId: string) => void;
}

const pinLength = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${m / 60} h` : m < 10080 ? `${m / 1440} day` : '1 week');

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** One-line summary of a message (reply quotes, pins, reports). */
const preview = (m: ChatMessage) => {
  const graph = m.text ? splitGraphMessage(m.text) : null;
  const text = graph ? `${graph.caption} 📈 graph`.trim() : m.text.trim();
  return [text, m.drawing?.length ? '🖼 Drawing' : ''].filter(Boolean).join(' ').slice(0, 140);
};

export default function Chat({ roomId, messages, myId, isAdmin, people = [], onSend, onDelete, onEdit, onAddGraph, onCopyDrawing, pins = [], onPin, onUnpin, warning, onDismissWarning }: Props) {
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const history = useOpenHistory();
  /** Functions pasted into the message box, waiting to be sent as a graph. */
  const [pendingGraph, setPendingGraph] = useState<string[] | null>(null);
  const [reporting, setReporting] = useState<ReportableMessage | null>(null);
  const [pinning, setPinning] = useState<string | null>(null);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [suggest, setSuggest] = useState<{ start: number; caret: number; options: Person[]; index: number } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const handledHash = useRef('');
  const { isMuted } = useMutes();

  const shown = messages.filter((m) => !isMuted(m.author.publicId, 'text', roomId));

  // Pins count down; ones that ended disappear without waiting for the server.
  useEffect(() => {
    if (!pins.length) return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [pins.length]);
  const livePins = pins.filter((p) => Date.parse(p.expiresAt) > now && !isMuted(p.message.author.publicId, 'text', roomId));
  const pinOf = (id: string) => livePins.find((p) => p.message.id === id);
  const canUnpin = (p: PinnedMessage) => !!isAdmin || p.pinnedBy.publicId === myId || p.message.author.publicId === myId;
  const hiddenCount = messages.length - shown.length;

  // Everyone you could @mention here: people in the room plus recent authors (not yourself).
  const candidates = useMemo(() => {
    const byId = new Map<string, Person>();
    for (const p of people) byId.set(p.publicId, p);
    for (const m of messages) if (!byId.has(m.author.publicId)) byId.set(m.author.publicId, m.author);
    byId.delete(myId);
    return [...byId.values()];
  }, [people, messages, myId]);

  // Keep the newest message in view. (Block body on purpose: an effect must not return a value —
  // newer browsers make scroll methods return a Promise, which React would treat as a cleanup and crash.)
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  const jumpTo = (id: string) => {
    const el = list.current?.querySelector<HTMLElement>(`#msg-${CSS.escape(id)}`);
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
    return true;
  };

  // Arriving from a mention notification (/room/x#msg-id): scroll to that message once it's loaded.
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith('#msg-') || handledHash.current === hash) return;
    if (jumpTo(hash.slice(5))) handledHash.current = hash;
  }, [shown.length]);

  // If the message being edited disappears (deleted elsewhere), let go of it.
  useEffect(() => {
    if (editing && !messages.some((m) => m.id === editing)) setEditing(null);
  }, [messages, editing]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    const body = pendingGraph ? graphMessage(pendingGraph, t) : t; // what they typed becomes the graph's caption
    if (!body) return;
    const mentioned = candidates.filter((p) => textMentions(body, p.displayName)).map((p) => p.publicId);
    onSend({ text: body, ...(replyingTo ? { replyTo: replyingTo.id } : {}), ...(mentioned.length ? { mentions: mentioned } : {}) });
    setPendingGraph(null);
    setReplyingTo(null);
    setSuggest(null);
    setText('');
  };

  // ---- @mention autocomplete ----
  const updateSuggest = (value: string, caret: number) => {
    const q = mentionQuery(value, caret);
    if (!q) return setSuggest(null);
    const needle = q.query.toLowerCase();
    const options = candidates
      .filter((p) => p.displayName.toLowerCase().includes(needle))
      .sort((a, b) => Number(!a.displayName.toLowerCase().startsWith(needle)) - Number(!b.displayName.toLowerCase().startsWith(needle)))
      .slice(0, 6);
    setSuggest(options.length ? { start: q.start, caret, options, index: 0 } : null);
  };
  const pick = (p: Person) => {
    if (!suggest) return;
    const next = completeMention(text, suggest.caret, suggest.start, p.displayName);
    setText(next.text);
    setSuggest(null);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (suggest) setSuggest(null);
      else if (replyingTo) setReplyingTo(null);
      return;
    }
    if (!suggest) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setSuggest({ ...suggest, index: (suggest.index + d + suggest.options.length) % suggest.options.length });
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      pick(suggest.options[suggest.index]);
    }
  };

  const startReply = (m: ChatMessage) => {
    setReplyingTo(m);
    setSelected(null);
    input.current?.focus();
  };

  return (
    <section className="chat">
      {livePins.length > 0 && (
        <div className={`pin-bar ${pinsOpen ? 'open' : ''}`}>
          {(pinsOpen ? livePins : livePins.slice(0, 1)).map((p) => (
            <div key={p.message.id} className="pin-item">
              <button className="pin-text" onClick={() => jumpTo(p.message.id)} title="Show this message in the chat">
                📌 <strong>{p.message.author.displayName}:</strong> {preview(p.message)}
              </button>
              <small className="hint pin-meta">
                {pinsOpen && <>pinned by {p.pinnedBy.publicId === myId ? 'you' : p.pinnedBy.displayName} · </>}
                {endsIn(p.expiresAt, now)}
              </small>
              {pinsOpen && canUnpin(p) && onUnpin && (
                <button className="link small-link" onClick={() => onUnpin(p.message.id)}>
                  Unpin
                </button>
              )}
            </div>
          ))}
          <button className="link pin-toggle" onClick={() => setPinsOpen((v) => !v)} aria-expanded={pinsOpen}>
            {pinsOpen ? 'Less ▴' : livePins.length > 1 ? `+${livePins.length - 1} more ▾` : 'Details ▾'}
          </button>
        </div>
      )}
      <ol ref={list} className="messages" aria-live="polite">
        {shown.length === 0 && <li className="empty">No messages yet. Say hi 👋</li>}
        {shown.map((m) => {
          const mine = m.author.publicId === myId;
          const forMe = !mine && (m.mentions?.some((p) => p.publicId === myId) || m.replyTo?.authorId === myId);
          const isEditing = editing === m.id;
          const pin = pinOf(m.id);
          return (
            <li
              key={m.id}
              id={`msg-${m.id}`}
              className={`${mine ? 'mine' : ''} ${forMe ? 'for-me' : ''} ${selected === m.id ? 'selected' : ''}`}
              onClick={(e) => {
                const t = e.target as HTMLElement;
                if (isEditing || t.closest('button, textarea, canvas, .versions, .graph-card, .chat-drawing')) return; // controls handle themselves
                setSelected((s) => (s === m.id ? null : m.id));
              }}
              title={isEditing ? undefined : 'Click for options'}
            >
              <UserName className="author" publicId={m.author.publicId} name={m.author.displayName} roomId={roomId} />
              <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
              <EditedTag editedAt={m.editedAt} />
              {pin && (
                <span className="pinned-tag" title={`Pinned by ${pin.pinnedBy.displayName} · ${endsIn(pin.expiresAt, now)}`}>
                  📌
                </span>
              )}

              {m.replyTo && (
                <button
                  className="reply-quote"
                  onClick={() => jumpTo(m.replyTo!.id)}
                  title={messages.some((x) => x.id === m.replyTo!.id) ? 'Show the original' : 'The original is no longer in recent messages'}
                >
                  ↩ <strong>{m.replyTo.authorName}</strong> {m.replyTo.text}
                </button>
              )}

              {isEditing ? (
                <EditBox
                  initial={m.text}
                  onSave={(t) => {
                    onEdit(m.id, t);
                    setEditing(null);
                  }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <MessageBody message={m} myId={myId} roomId={roomId} onAddGraph={onAddGraph} onCopyDrawing={onCopyDrawing} />
              )}

              {history.isOpen(m.id) && <Versions edits={m.edits} />}

              {selected === m.id && pinning === m.id && onPin && (
                <div className="pin-choices">
                  <span className="hint">Pin for</span>
                  {[...PIN_DURATIONS, ...(isAdmin ? ADMIN_PIN_DURATIONS : [])].map((min) => (
                    <button
                      key={min}
                      className="small"
                      onClick={() => {
                        onPin(m.id, min);
                        setPinning(null);
                        setSelected(null);
                      }}
                    >
                      {pinLength(min)}
                    </button>
                  ))}
                  <small className="hint">· one pin per person, 3 per room</small>
                </div>
              )}

              {selected === m.id && !isEditing && (
                <div className="msg-actions">
                  <button className="link" onClick={() => startReply(m)}>
                    ↩ Reply
                  </button>
                  {onPin && (!pin || pin.pinnedBy.publicId === myId || isAdmin) && (
                    <button className="link" onClick={() => setPinning((v) => (v === m.id ? null : m.id))} aria-expanded={pinning === m.id}>
                      📌 {pin ? 'Change pin' : 'Pin'}
                    </button>
                  )}
                  {pin && onUnpin && canUnpin(pin) && (
                    <button
                      className="link"
                      onClick={() => {
                        onUnpin(m.id);
                        setSelected(null);
                      }}
                    >
                      Unpin
                    </button>
                  )}
                  {mine && (
                    <button
                      className="link"
                      onClick={() => {
                        setEditing(m.id);
                        setSelected(null);
                      }}
                    >
                      ✏️ Edit
                    </button>
                  )}
                  {(mine || isAdmin) && (
                    <button
                      className="link danger-link"
                      onClick={() => {
                        if (window.confirm(mine ? 'Delete your message?' : `Delete ${m.author.displayName}'s message? (admin)`)) onDelete(m.id);
                        setSelected(null);
                      }}
                    >
                      🗑 Delete{!mine ? ' (admin)' : ''}
                    </button>
                  )}
                  {m.edits && m.edits.length > 0 && (
                    <button className="link" onClick={() => history.toggle(m.id)}>
                      🕘 {history.isOpen(m.id) ? 'Hide' : 'View'} unedited version{m.edits.length > 1 ? 's' : ''}
                    </button>
                  )}
                  {!mine && (
                    <button
                      className="link"
                      onClick={() => {
                        setReporting({ kind: 'chat', id: m.id, authorName: m.author.displayName, text: preview(m), roomId });
                        setSelected(null);
                      }}
                    >
                      ⚑ Report message
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {reporting && <ReportMessageDialog message={reporting} onClose={() => setReporting(null)} />}
      {hiddenCount > 0 && <p className="hidden-note">{hiddenCount} message{hiddenCount === 1 ? '' : 's'} from muted people hidden</p>}
      {warning && (
        <div className={`automod-warning ${warning.timeoutMinutes ? 'timeout' : ''}`} role="alert">
          <span>⚠️ {warning.message}</span>
          {onDismissWarning && (
            <button className="link" onClick={onDismissWarning} aria-label="Dismiss">
              ✕
            </button>
          )}
        </div>
      )}
      {replyingTo && (
        <div className="compose-note">
          ↩ Replying to <strong>{replyingTo.author.displayName}</strong>
          <span className="hint compose-snippet"> {preview(replyingTo)}</span>
          <button className="link" onClick={() => setReplyingTo(null)} aria-label="Cancel reply">
            ✕
          </button>
        </div>
      )}
      {pendingGraph && (
        <div className="compose-note">
          📈 {pendingGraph.length} function{pendingGraph.length === 1 ? '' : 's'} ready to send
          <span className="hint"> — add a note or just press Send</span>
          <button className="link" onClick={() => setPendingGraph(null)} aria-label="Remove the pasted graph">
            ✕
          </button>
        </div>
      )}
      <form onSubmit={submit} className="compose">
        {suggest && (
          <ul className="mention-suggest" role="listbox" aria-label="Mention someone">
            {suggest.options.map((p, i) => (
              <li key={p.publicId} role="option" aria-selected={i === suggest.index}>
                <button
                  type="button"
                  className={i === suggest.index ? 'active' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault(); // keep focus in the input
                    pick(p);
                  }}
                >
                  @{p.displayName}
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={input}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            updateSuggest(e.target.value, e.target.selectionStart ?? e.target.value.length);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setTimeout(() => setSuggest(null), 150)}
          onPaste={(e) => {
            // The message box is one line, which would mash several pasted functions together. Keep them as a graph.
            const pasted = e.clipboardData.getData('text');
            const fns = /[\n;]/.test(pasted.trim()) ? parseFunctionSet(pasted) : null;
            if (fns) {
              e.preventDefault();
              setPendingGraph(fns);
            }
          }}
          maxLength={1000}
          placeholder={pendingGraph ? 'Add a note (optional)…' : replyingTo ? 'Write a reply…' : 'Message this building… (@ to mention)'}
          aria-label="Message"
          autoComplete="off"
        />
        <button className="primary" type="submit">
          Send
        </button>
      </form>
    </section>
  );
}

/** Text with @mentions as links; plus any shared graph or drawing. */
function MessageBody({
  message: m,
  myId,
  roomId,
  onAddGraph,
  onCopyDrawing,
}: {
  message: ChatMessage;
  myId: string;
  roomId: string;
  onAddGraph?: (exprs: string[]) => void;
  onCopyDrawing?: (strokes: Stroke[]) => void;
}) {
  const graph = m.text ? splitGraphMessage(m.text) : null;
  const caption = graph ? graph.caption : m.text;
  return (
    <>
      {caption && (
        <p>
          {splitMentions(caption, m.mentions ?? []).map((part, i) =>
            'text' in part ? (
              <span key={i}>{part.text}</span>
            ) : (
              <UserName
                key={i}
                className={`mention ${part.mention.publicId === myId ? 'me' : ''}`}
                publicId={part.mention.publicId}
                name={`@${part.mention.displayName}`}
                roomId={roomId}
              />
            ),
          )}
        </p>
      )}
      {graph && <GraphCard exprs={graph.exprs} onAdd={onAddGraph} />}
      {m.drawing && m.drawing.length > 0 && <DrawingCard strokes={m.drawing} onCopy={onCopyDrawing} />}
    </>
  );
}

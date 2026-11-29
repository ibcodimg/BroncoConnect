import { graphMessage, parseFunctionSet, splitGraphMessage } from '@shared/graph';
import type { ChatMessage } from '@shared/types';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutes } from '../lib/mutes';
import GraphCard from './GraphCard';
import { EditBox, EditedTag, Versions, useOpenHistory } from './MessageEditing';
import ReportMessageDialog, { type ReportableMessage } from './ReportMessageDialog';
import { UserName } from './UserCard';

interface Props {
  roomId: string;
  messages: ChatMessage[];
  myId: string;
  isAdmin?: boolean;
  onSend: (text: string) => void;
  /** Delete a message (your own, or any if admin). */
  onDelete: (messageId: string) => void;
  /** Edit your own message. */
  onEdit: (messageId: string, text: string) => void;
  /** Put shared functions into this room's calculator. */
  onAddGraph?: (exprs: string[]) => void;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export default function Chat({ roomId, messages, myId, isAdmin, onSend, onDelete, onEdit, onAddGraph }: Props) {
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const history = useOpenHistory();
  /** Functions pasted into the message box, waiting to be sent as a graph. */
  const [pendingGraph, setPendingGraph] = useState<string[] | null>(null);
  const [reporting, setReporting] = useState<ReportableMessage | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const { isMuted } = useMutes();

  const shown = messages.filter((m) => !isMuted(m.author.publicId, 'text', roomId));
  const hiddenCount = messages.length - shown.length;

  // Keep the newest message in view. (Block body on purpose: an effect must not return a value —
  // newer browsers make scroll methods return a Promise, which React would treat as a cleanup and crash.)
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  // If the message being edited disappears (deleted elsewhere), stop editing.
  useEffect(() => {
    if (editing && !messages.some((m) => m.id === editing)) setEditing(null);
  }, [messages, editing]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (pendingGraph) {
      onSend(graphMessage(pendingGraph, t)); // what they typed becomes the graph's caption
      setPendingGraph(null);
    } else if (t) {
      onSend(t);
    } else {
      return;
    }
    setText('');
  };

  return (
    <section className="chat">
      <ol ref={list} className="messages" aria-live="polite">
        {shown.length === 0 && <li className="empty">No messages yet. Say hi 👋</li>}
        {shown.map((m) => {
          const mine = m.author.publicId === myId;
          const isEditing = editing === m.id;
          return (
            <li
              key={m.id}
              className={`${mine ? 'mine' : ''} ${selected === m.id ? 'selected' : ''}`}
              onClick={(e) => {
                const t = e.target as HTMLElement;
                if (isEditing || t.closest('button, textarea, canvas, .versions, .graph-card')) return; // controls handle themselves
                setSelected((s) => (s === m.id ? null : m.id));
              }}
              title={isEditing ? undefined : 'Click for options'}
            >
              <UserName className="author" publicId={m.author.publicId} name={m.author.displayName} roomId={roomId} />
              <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
              <EditedTag editedAt={m.editedAt} />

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
                <MessageText text={m.text} onAddGraph={onAddGraph} />
              )}

              {history.isOpen(m.id) && <Versions edits={m.edits} />}

              {selected === m.id && !isEditing && (
                <div className="msg-actions">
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
                        setReporting({ kind: 'chat', id: m.id, authorName: m.author.displayName, text: m.text, roomId });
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
      {pendingGraph && (
        <div className="pending-graph">
          📈 {pendingGraph.length} function{pendingGraph.length === 1 ? '' : 's'} ready to send
          <span className="hint"> — add a note or just press Send</span>
          <button className="link" onClick={() => setPendingGraph(null)} aria-label="Remove the pasted graph">
            ✕
          </button>
        </div>
      )}
      <form onSubmit={submit}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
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
          placeholder={pendingGraph ? 'Add a note (optional)…' : 'Message this building…'}
          aria-label="Message"
        />
        <button className="primary" type="submit">
          Send
        </button>
      </form>
    </section>
  );
}

/** Message text, with any shared functions shown as a graph card. */
function MessageText({ text, onAddGraph }: { text: string; onAddGraph?: (exprs: string[]) => void }) {
  const graph = splitGraphMessage(text);
  if (!graph) return <p>{text}</p>;
  return (
    <>
      {graph.caption && <p>{graph.caption}</p>}
      <GraphCard exprs={graph.exprs} onAdd={onAddGraph} />
    </>
  );
}

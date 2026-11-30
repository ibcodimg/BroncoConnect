import { BUILDINGS, findRoom } from '@shared/buildings';
import { ALERT_COOLDOWN_MINUTES, ALERT_DURATIONS, ALERT_MAX_LENGTH, type CampusAlert } from '@shared/types';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { ago, endsIn, useLive } from '../lib/live';
import { useSession } from '../lib/session';
import Portal from './Portal';
import ReportMessageDialog, { type ReportableMessage } from './ReportMessageDialog';
import { UserName } from './UserCard';

const buildingLabel = (id?: string) => {
  const b = id ? findRoom(id) : undefined;
  return b ? (b.number ? `Bldg ${b.number} · ${b.name}` : b.name) : null;
};

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <Portal>
      <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="modal sheet" role="dialog" aria-modal="true" aria-label={title}>
          <button className="close" onClick={onClose} aria-label="Close">
            ×
          </button>
          <h2>{title}</h2>
          {children}
        </div>
      </div>
    </Portal>
  );
}

function PostAlert() {
  const { upsertAlert } = useLive();
  const [text, setText] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const [minutes, setMinutes] = useState<number>(60);
  const [state, setState] = useState<'idle' | 'sending'>('idle');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('sending');
    setError(null);
    try {
      upsertAlert(await api.postAlert({ text: text.trim(), buildingId: buildingId || undefined, minutes }));
      setText('');
      setBuildingId('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setState('idle');
    }
  };

  return (
    <form className="post-alert" onSubmit={submit}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={ALERT_MAX_LENGTH}
        rows={2}
        placeholder="What's happening? e.g. Free pizza in Building 163!"
        aria-label="Alert text"
      />
      <div className="row">
        <select value={buildingId} onChange={(e) => setBuildingId(e.target.value)} aria-label="Building (optional)">
          <option value="">📍 Where? (optional)</option>
          {BUILDINGS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.number ? `${b.number} · ${b.name}` : b.name}
            </option>
          ))}
        </select>
        <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="How long it stays up">
          {ALERT_DURATIONS.map((m) => (
            <option key={m} value={m}>
              ⏱ {m < 60 ? `${m} min` : `${m / 60} hour${m > 60 ? 's' : ''}`}
            </option>
          ))}
        </select>
        <button className="primary" type="submit" disabled={!text.trim() || state === 'sending'}>
          {state === 'sending' ? 'Posting…' : '📣 Alert campus'}
        </button>
      </div>
      <small className="hint">
        Everyone online sees it. {text.length}/{ALERT_MAX_LENGTH} · one alert every {ALERT_COOLDOWN_MINUTES} minutes
      </small>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function AlertItem({ alert, focused, onReport }: { alert: CampusAlert; focused: boolean; onReport: (m: ReportableMessage) => void }) {
  const { me } = useSession();
  const { upsertAlert, removeAlert } = useLive();
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLLIElement>(null);
  const mine = alert.author.publicId === me?.publicId;
  const place = buildingLabel(alert.buildingId);

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [focused]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      upsertAlert(await api.replyToAlert(alert.id, reply.trim()));
      setReply('');
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const remove = async (replyId?: string) => {
    if (!window.confirm(replyId ? 'Delete this reply?' : 'Take this alert down for everyone?')) return;
    try {
      if (replyId) await api.deleteAlertReply(alert.id, replyId);
      else {
        await api.deleteAlert(alert.id);
        removeAlert(alert.id);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <li ref={ref} className={`alert-item ${focused ? 'focused' : ''}`}>
      <p className="alert-text">{alert.text}</p>
      <p className="alert-meta">
        <UserName publicId={alert.author.publicId} name={alert.author.displayName} /> · {ago(alert.createdAt)}
        {place && alert.buildingId && (
          <>
            {' '}
            · <Link to={`/room/${alert.buildingId}`}>📍 {place}</Link>
          </>
        )}{' '}
        · <span className="hint">{endsIn(alert.expiresAt)}</span>
      </p>
      <div className="row alert-actions">
        {(mine || me?.isAdmin) && (
          <button className="link danger-link" onClick={() => remove()}>
            🗑 {mine ? 'Take down' : 'Remove (admin)'}
          </button>
        )}
        {!mine && (
          <button className="link" onClick={() => onReport({ kind: 'alert', id: alert.id, authorName: alert.author.displayName, text: alert.text })}>
            ⚑ Report
          </button>
        )}
      </div>
      {alert.replies.length > 0 && (
        <ul className="alert-replies">
          {alert.replies.map((r) => (
            <li key={r.id}>
              <UserName publicId={r.author.publicId} name={r.author.displayName} /> <span>{r.text}</span>{' '}
              <small className="hint">{ago(r.createdAt)}</small>
              {(r.author.publicId === me?.publicId || me?.isAdmin) && (
                <button className="link small-link" onClick={() => remove(r.id)} aria-label="Delete reply">
                  🗑
                </button>
              )}
              {r.author.publicId !== me?.publicId && (
                <button
                  className="link small-link"
                  onClick={() => onReport({ kind: 'alert', id: alert.id, replyId: r.id, authorName: r.author.displayName, text: r.text })}
                  aria-label="Report reply"
                >
                  ⚑
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="alert-reply" onSubmit={send}>
        <input value={reply} onChange={(e) => setReply(e.target.value)} maxLength={300} placeholder="Reply… (still there? how many left?)" aria-label="Reply to alert" />
        <button type="submit" disabled={!reply.trim()}>
          Reply
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </li>
  );
}

function AlertsSheet() {
  const { alerts, openPanel, focusAlertId } = useLive();
  const [reporting, setReporting] = useState<ReportableMessage | null>(null);
  return (
    <Sheet title="📣 Campus alerts" onClose={() => openPanel(null)}>
      <PostAlert />
      {alerts.length === 0 ? (
        <p className="hint">No alerts right now. Free food, a meetup, a parking warning? Let campus know.</p>
      ) : (
        <ul className="alert-list">
          {alerts.map((a) => (
            <AlertItem key={a.id} alert={a} focused={a.id === focusAlertId} onReport={setReporting} />
          ))}
        </ul>
      )}
      {reporting && <ReportMessageDialog message={reporting} onClose={() => setReporting(null)} />}
    </Sheet>
  );
}

function MentionsSheet() {
  const { mentions, openPanel, markMentionsSeen } = useLive();
  useEffect(() => markMentionsSeen(), [markMentionsSeen]);
  return (
    <Sheet title="🔔 Mentions & replies" onClose={() => openPanel(null)}>
      {mentions.length === 0 ? (
        <p className="hint">When someone @mentions you or replies to your message in a chatroom, it shows up here.</p>
      ) : (
        <ul className="mention-list">
          {mentions.map((m) => (
            <li key={m.messageId}>
              <Link to={`/room/${m.roomId}#msg-${m.messageId}`} onClick={() => openPanel(null)}>
                <strong>{m.from.displayName}</strong> in {findRoom(m.roomId)?.name ?? m.roomId} <small className="hint">· {ago(m.createdAt)}</small>
                <span className="mention-text">{m.text}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function Toasts() {
  const { toasts, dismissToast, openPanel } = useLive();
  const navigate = useNavigate();
  if (!toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <div className="toast-body">
            <strong>{t.title}</strong>
            <span>{t.text}</span>
          </div>
          <button
            className="primary"
            onClick={() => {
              dismissToast(t.id);
              if (t.to) navigate(t.to);
              else if (t.kind === 'suggestion') openPanel('suggestions');
              else openPanel('alerts', t.alertId);
            }}
          >
            {t.kind === 'mention' ? 'Open' : 'View'}
          </button>
          <button className="toast-close" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

/** 📣 and 🔔 buttons, always visible in the header (also on phones, outside the ☰ menu). */
export function LiveButtons() {
  const { alerts, unseenMentions, openPanel } = useLive();
  return (
    <div className="live-buttons">
      <button onClick={() => openPanel('alerts')} title="Campus alerts: free food, meetups, parking warnings" aria-label={`Campus alerts (${alerts.length})`}>
        📣<span className="live-label"> Alerts</span>
        {alerts.length > 0 && <span className="badge">{alerts.length}</span>}
      </button>
      <button onClick={() => openPanel('mentions')} title="Mentions & replies" aria-label={`Mentions and replies (${unseenMentions} new)`}>
        🔔{unseenMentions > 0 && <span className="badge">{unseenMentions}</span>}
      </button>
    </div>
  );
}

/** Panels and toasts, rendered once at the top of the app. */
export default function LivePanels() {
  const { panel } = useLive();
  return (
    <>
      {panel === 'alerts' && <AlertsSheet />}
      {panel === 'mentions' && <MentionsSheet />}
      <Toasts />
    </>
  );
}

import { ALL_ROOMS, findRoom, roomTag } from '@shared/buildings';
import {
  AUDIT_TYPES,
  SUGGESTION_REPLY_MAX,
  SUGGESTION_STATUS_LABELS,
  SUGGESTION_STATUSES,
  type AdminStats,
  type AutoModEventView,
  type AutoModTerms,
  type AuditType,
  type AuditView,
  type BanView,
  type ReportView,
  type RoomMessageCount,
  type SuggestionStatus,
  type SuggestionView,
} from '@shared/types';
import StrokePreview from '../components/StrokePreview';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { UserName } from '../components/UserCard';
import { api, type AdminUser } from '../lib/api';
import { useSession } from '../lib/session';
import { useLive } from '../lib/live';
import { socket } from '../lib/socket';
import { maskTerm } from '@shared/moderation';

type Tab = 'overview' | 'audit' | 'reports' | 'automod' | 'suggestions' | 'chatrooms' | 'users' | 'bans';

const TAB_LABELS: Record<Tab, string> = {
  overview: 'Overview',
  audit: 'Audit log',
  reports: 'Reports',
  automod: '🛡 Auto-mod',
  suggestions: 'Suggestions',
  chatrooms: 'Chatrooms',
  users: 'Users',
  bans: 'Active bans',
};

const DURATIONS: { label: string; hours: number | null }[] = [
  { label: '1 hour', hours: 1 },
  { label: '24 hours', hours: 24 },
  { label: '7 days', hours: 24 * 7 },
  { label: '30 days', hours: 24 * 30 },
  { label: 'Permanent', hours: null },
];

const fmt = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function AdminPage() {
  const { me } = useSession();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => {
    const t = params.get('tab');
    return t && t in TAB_LABELS ? (t as Tab) : params.get('user') ? 'users' : 'overview';
  });
  const { autoModNew } = useLive();
  useEffect(() => {
    const t = params.get('tab');
    if (t && t in TAB_LABELS) setTab(t as Tab);
  }, [params]);

  if (!me) return <p className="page">Connecting…</p>;
  if (!me.isAdmin) return <ClaimAdmin />;

  return (
    <div className="page admin">
      <h1>🛡 Admin</h1>
      <div className="segmented">
        {(Object.keys(TAB_LABELS) as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {TAB_LABELS[t]}
            {t === 'automod' && autoModNew > 0 && <span className="badge">{autoModNew}</span>}
          </button>
        ))}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'audit' && <AuditLog />}
      {tab === 'reports' && <Reports />}
      {tab === 'suggestions' && <Suggestions />}
      {tab === 'automod' && <AutoMod />}
      {tab === 'chatrooms' && <Chatrooms />}
      {tab === 'users' && <Users initialQuery={params.get('user') ?? ''} />}
      {tab === 'bans' && <Bans />}
    </div>
  );
}

function ClaimAdmin() {
  const { refresh } = useSession();
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.admin.claim(token);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <form className="page" onSubmit={submit}>
      <h1>Admin sign-in</h1>
      <p className="hint">Enter the ADMIN_TOKEN set on the server. This browser will stay an admin afterwards.</p>
      <div className="row">
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Admin token" aria-label="Admin token" />
        <button className="primary" type="submit" disabled={!token}>
          Become admin
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function BanForm({ publicId, name, lastIp, onDone }: { publicId: string; name: string; lastIp?: string; onDone: () => void }) {
  const [kind, setKind] = useState<'user' | 'ip'>('user');
  const [hours, setHours] = useState<number | null>(24);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.admin.ban({ publicId, kind, hours, reason: reason.trim() || undefined });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <form className="ban-form" onSubmit={submit}>
      <strong>Ban {name}</strong>
      <div className="row">
        <select value={kind} onChange={(e) => setKind(e.target.value as 'user' | 'ip')} aria-label="Ban type">
          <option value="user">This user</option>
          <option value="ip" disabled={!lastIp}>
            Their IP{lastIp ? ` (${lastIp})` : ' (unknown)'}
          </option>
        </select>
        <select value={String(hours)} onChange={(e) => setHours(e.target.value === 'null' ? null : Number(e.target.value))} aria-label="Duration">
          {DURATIONS.map((d) => (
            <option key={d.label} value={String(d.hours)}>
              {d.label}
            </option>
          ))}
        </select>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (shown to them)" maxLength={300} />
        <button className="danger" type="submit">
          Ban
        </button>
      </div>
      {kind === 'ip' && (
        <p className="warning">
          ⚠ IP bans block everyone on that network. Campus Wi-Fi can share one IP across many students, so prefer user bans
          unless someone keeps making new identities.
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function Reports() {
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const [reports, setReports] = useState<ReportView[] | null>(null);
  const [banning, setBanning] = useState<string | null>(null);

  const load = useCallback(() => {
    api.admin.reports(status).then(setReports).catch(() => setReports([]));
  }, [status]);
  useEffect(load, [load]);

  const act = async (id: string, action: 'resolve' | 'reopen') => {
    await api.admin.setReport(id, action);
    load();
  };

  return (
    <section>
      <div className="row">
        <label>
          <input type="radio" checked={status === 'open'} onChange={() => setStatus('open')} /> Open
        </label>
        <label>
          <input type="radio" checked={status === 'resolved'} onChange={() => setStatus('resolved')} /> Resolved
        </label>
      </div>
      {reports?.length === 0 && <p className="hint">No {status} reports.</p>}
      <ul className="report-list">
        {reports?.map((r) => (
          <li key={r.id}>
            <p>
              {r.target ? (
                <>
                  <strong>
                    <UserName publicId={r.target.publicId} name={r.target.displayName} roomId={r.roomId} />
                  </strong>{' '}
                  reported for <strong>{r.reason.replace(/-/g, ' ')}</strong>
                </>
              ) : (
                <strong>🐞 Problem report</strong>
              )}{' '}
              by{' '}
              <UserName publicId={r.reporter.publicId} name={r.reporter.displayName} />
              {r.roomId && <> in {findRoom(r.roomId)?.name ?? r.roomId}</>} · {fmt(r.createdAt)}
              {r.target?.banned && <span className="tag">banned</span>}
            </p>
            {r.details && <blockquote>{r.details}</blockquote>}
            {r.surrounding.length > 0 && (
              <div className="report-context">
                <p className="meta">
                  {r.messageKind === 'dm'
                    ? '🔒 Reported private message (with surrounding messages from that conversation)'
                    : r.messageKind === 'alert'
                      ? '📣 Reported campus alert (with its replies)'
                      : '💬 Reported chat message in context'}
                </p>
                <ol>
                  {r.surrounding.map((l, i) => (
                    <li key={i} className={l.reported ? 'reported' : ''}>
                      <time>{fmt(l.createdAt)}</time> <strong>{l.authorName}:</strong> {l.text}
                      {l.edits && l.edits.length > 0 && (
                        <span className="earlier-versions">
                          {' '}
                          <em>(edited — earlier: {l.edits.map((t) => `“${t}”`).join(' → ')})</em>
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {r.drawings.length > 0 && (
              <details>
                <summary>Their recent drawings ({r.drawings.reduce((n, d) => n + d.strokes.length, 0)} strokes)</summary>
                <div className="drawing-previews">
                  {r.drawings.map((d) => (
                    <figure key={d.roomId}>
                      <StrokePreview strokes={d.strokes} />
                      <figcaption>{findRoom(d.roomId)?.name ?? d.roomId}</figcaption>
                    </figure>
                  ))}
                </div>
              </details>
            )}
            {r.context.length > 0 && (
              <details>
                <summary>Their recent messages ({r.context.length})</summary>
                <ul className="context">
                  {r.context.map((c, i) => (
                    <li key={i}>
                      <time>{fmt(c.createdAt)}</time> {c.text}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="row">
              {r.status === 'open' ? (
                <button onClick={() => act(r.id, 'resolve')}>Mark resolved</button>
              ) : (
                <button onClick={() => act(r.id, 'reopen')}>Reopen</button>
              )}
              {r.target && !r.target.banned && <button onClick={() => setBanning(banning === r.id ? null : r.id)}>Ban…</button>}
            </div>
            {banning === r.id && r.target && (
              <BanForm
                publicId={r.target.publicId}
                name={r.target.displayName}
                lastIp={r.target.lastIp}
                onDone={() => {
                  setBanning(null);
                  load();
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Overview() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  useEffect(() => {
    api.admin.stats().then(setStats).catch(() => {});
  }, []);
  if (!stats) return <p>Loading…</p>;
  const tiles: [string, number, string?][] = [
    ['Users', stats.users, `${stats.usersWithName} picked a username`],
    ['Online now', stats.onlineNow],
    ['Active today', stats.activeToday],
    ['Active this week', stats.activeThisWeek],
    ['Chat messages', stats.chatMessages],
    ['Private messages', stats.directMessages, 'count only — contents are private'],
    ['Friendships', stats.friendships],
    ['Open reports', stats.openReports],
    ['New suggestions', stats.openSuggestions],
    ['Blocked messages to review', stats.autoModNew],
    ['Active bans', stats.activeBans],
  ];
  return (
    <section>
      <div className="stat-grid">
        {tiles.map(([label, n, sub]) => (
          <div key={label} className="stat">
            <strong>{n}</strong>
            <span>{label}</span>
            {sub && <small>{sub}</small>}
          </div>
        ))}
      </div>
      {stats.topRooms.length > 0 && (
        <>
          <h3>Busiest chatrooms</h3>
          <ol>
            {stats.topRooms.map((r) => (
              <li key={r.roomId}>
                {findRoom(r.roomId)?.name ?? r.roomId}: {r.count} messages
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

const AUDIT_LABELS: Record<AuditType, string> = {
  'chat-message': '💬 Message sent',
  'chat-edited': '✏️ Message edited',
  'suggestion-replied': '💡 Suggestion reply',
  'automod-blocked': '🛡 Auto-mod blocked',
  'suggestion-status': '💡 Suggestion status',
  'announcement-posted': '📢 Announcement posted',
  'announcement-edited': '📢 Announcement edited',
  'announcement-deleted': '📢 Announcement deleted',
  'alert-posted': '📣 Alert posted',
  'alert-reply': '💬 Alert reply',
  'alert-deleted': '🗑 Alert removed',
  'chat-deleted': '🗑 Message deleted',
  'chat-purged': '🧹 Chatroom purged',
  'chat-pinned': '📌 Message pinned',
  'chat-unpinned': '📌 Message unpinned',
  report: '⚑ Report sent',
  'report-resolved': '✅ Report resolved',
  suggestion: '💡 Suggestion',
  'friend-request': '➕ Friend request',
  'friend-accept': '🤝 Friend accepted',
  'friend-remove': '➖ Friend removed',
  'name-change': '✏️ Name change',
  ban: '⛔ Ban',
  unban: '♻️ Unban',
};

function AuditLog() {
  const [types, setTypes] = useState<Set<AuditType>>(new Set());
  const [user, setUser] = useState('');
  const [roomId, setRoomId] = useState('');
  const [q, setQ] = useState('');
  const [events, setEvents] = useState<AuditView[] | null>(null);
  const [more, setMore] = useState(false);

  const filters = { types: [...types], user: user.trim(), roomId, q: q.trim() };
  const key = JSON.stringify(filters);

  useEffect(() => {
    const t = setTimeout(() => {
      api.admin
        .audit(filters)
        .then((e) => {
          setEvents(e);
          setMore(e.length === 100);
        })
        .catch(() => setEvents([]));
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const loadMore = async () => {
    if (!events?.length) return;
    const next = await api.admin.audit({ ...filters, before: events[events.length - 1].createdAt });
    setEvents([...events, ...next]);
    setMore(next.length === 100);
  };

  const toggle = (t: AuditType) =>
    setTypes((prev) => {
      const n = new Set(prev);
      if (n.has(t)) n.delete(t);
      else n.add(t);
      return n;
    });

  return (
    <section>
      <p className="hint">Everything people do in public, newest first, kept for 90 days. Private messages are never logged.</p>
      <div className="audit-filters">
        <div className="chips">
          {AUDIT_TYPES.map((t) => (
            <button key={t} className={types.has(t) ? 'active' : ''} onClick={() => toggle(t)} aria-pressed={types.has(t)}>
              {AUDIT_LABELS[t]}
            </button>
          ))}
          {types.size > 0 && (
            <button className="link" onClick={() => setTypes(new Set())}>
              show all types
            </button>
          )}
        </div>
        <div className="row">
          <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="Username" aria-label="Filter by username" />
          <select value={roomId} onChange={(e) => setRoomId(e.target.value)} aria-label="Filter by chatroom">
            <option value="">All chatrooms</option>
            {ALL_ROOMS.map((r) => (
              <option key={r.id} value={r.id}>
                {roomTag(r)} · {r.name}
              </option>
            ))}
          </select>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Text contains…" aria-label="Filter by text" />
        </div>
      </div>
      {events?.length === 0 && <p className="hint">Nothing matches.</p>}
      <table className="users-table audit-table">
        <thead>
          <tr>
            <th>When</th>
            <th>What</th>
            <th>Who</th>
            <th>Where</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {events?.map((e) => (
            <tr key={e.id}>
              <td className="nowrap">{fmt(e.createdAt)}</td>
              <td className="nowrap">{AUDIT_LABELS[e.type]}</td>
              <td>
                {e.actor && <UserName publicId={e.actor.publicId} name={e.actor.displayName || 'someone'} />}
                {e.target && (
                  <>
                    {' → '}
                    <UserName publicId={e.target.publicId} name={e.target.displayName || 'someone'} />
                  </>
                )}
              </td>
              <td>{e.roomId ? (findRoom(e.roomId)?.name ?? e.roomId) : ''}</td>
              <td className="prewrap">{e.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {more && <button onClick={loadMore}>Load older</button>}
    </section>
  );
}

function SuggestionItem({ s, onChanged }: { s: SuggestionView; onChanged: () => void }) {
  const [reply, setReply] = useState('');
  const [status, setStatus] = useState<SuggestionStatus>(s.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (change: { text?: string; status?: SuggestionStatus }) => {
    setBusy(true);
    setError(null);
    try {
      await api.admin.updateSuggestion(s.id, change);
      setReply('');
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="admin-suggestion">
      <p>
        💡 <UserName publicId={s.author.publicId} name={s.author.displayName} /> · {fmt(s.createdAt)}{' '}
        <span className={`chip status-${s.status}`}>{SUGGESTION_STATUS_LABELS[s.status]}</span>
      </p>
      <blockquote className="prewrap">{s.text}</blockquote>
      {s.replies.map((r) => (
        <div key={r.id} className="suggestion-reply">
          <small>
            🛡 <strong>{r.authorName}</strong> · {fmt(r.createdAt)}
            <button
              className="link small-link"
              onClick={async () => {
                if (!window.confirm('Delete this reply?')) return;
                await api.admin.deleteSuggestionReply(s.id, r.id);
                onChanged();
              }}
            >
              🗑
            </button>
          </small>
          <p className="prewrap">{r.text}</p>
        </div>
      ))}
      <form
        className="suggestion-reply-form"
        onSubmit={(e) => {
          e.preventDefault();
          send({ ...(reply.trim() ? { text: reply.trim() } : {}), ...(status !== s.status ? { status } : {}) });
        }}
      >
        <textarea
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          rows={2}
          maxLength={SUGGESTION_REPLY_MAX}
          placeholder="Reply to them (they get a notification)…"
          aria-label="Reply"
        />
        <div className="row">
          <label>
            Status{' '}
            <select value={status} onChange={(e) => setStatus(e.target.value as SuggestionStatus)}>
              {SUGGESTION_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {SUGGESTION_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" type="submit" disabled={busy || (!reply.trim() && status === s.status)}>
            {reply.trim() && status !== s.status ? 'Reply & update status' : reply.trim() ? 'Send reply' : 'Update status'}
          </button>
        </div>
      </form>
      {error && <p className="error">{error}</p>}
    </li>
  );
}

function Suggestions() {
  const [status, setStatus] = useState<SuggestionStatus | 'all'>('open');
  const [data, setData] = useState<{ items: SuggestionView[]; counts: Partial<Record<SuggestionStatus, number>> } | null>(null);
  const load = useCallback(() => {
    api.admin.suggestions(status).then(setData).catch(() => setData({ items: [], counts: {} }));
  }, [status]);
  useEffect(load, [load]);
  const total = data ? Object.values(data.counts).reduce((a, b) => a + (b ?? 0), 0) : 0;

  return (
    <section>
      <p className="hint">Replies and status changes notify the person who sent the suggestion.</p>
      <div className="segmented" role="tablist">
        {[...SUGGESTION_STATUSES, 'all' as const].map((st) => (
          <button key={st} role="tab" aria-selected={status === st} className={status === st ? 'active' : ''} onClick={() => setStatus(st)}>
            {st === 'all' ? 'All' : SUGGESTION_STATUS_LABELS[st]} ({st === 'all' ? total : data?.counts[st] ?? 0})
          </button>
        ))}
      </div>
      {data?.items.length === 0 && <p className="hint">Nothing here.</p>}
      <ul className="report-list">
        {data?.items.map((s) => (
          <SuggestionItem key={`${s.id}-${s.status}-${s.replies.length}`} s={s} onChanged={load} />
        ))}
      </ul>
    </section>
  );
}

const WHERE_LABELS: Record<AutoModEventView['where'], string> = {
  chat: '💬 Chat message',
  edit: '✏️ Message edit',
  alert: '📣 Campus alert',
  'alert-reply': '📣 Alert reply',
};

/** The message with its blocked words masked ("s•••"), unless revealed. */
function maskedText(text: string, terms: string[]) {
  if (!terms.length) return text;
  const re = new RegExp(terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|'), 'giu');
  return text.replace(re, (m) => maskTerm(m));
}

function AutoModEvent({ e, onChanged }: { e: AutoModEventView; onChanged: () => void }) {
  const [reveal, setReveal] = useState(false);
  const [hours, setHours] = useState<number | null>(24);
  const [note, setNote] = useState<string | null>(null);
  const recent = Date.now() - Date.parse(e.createdAt) < 15 * 60_000;
  return (
    <li className={`automod-event ${e.reviewed ? 'reviewed' : ''}`}>
      <p className="automod-meta">
        <UserName publicId={e.user.publicId} name={e.user.displayName} /> · {fmt(e.createdAt)} · {WHERE_LABELS[e.where]}
        {e.roomId && <> in {findRoom(e.roomId)?.name ?? e.roomId}</>}
        <span className="chip">strike {e.strikes} this hour</span>
        {e.timedOut && <span className="chip status-in-progress">⏱ timed out 10 min</span>}
        {e.reviewed && <span className="chip status-resolved">✓ reviewed</span>}
      </p>
      <blockquote className="prewrap">{reveal ? e.text : maskedText(e.text, e.terms)}</blockquote>
      <div className="row automod-actions">
        <button className="link" onClick={() => setReveal((v) => !v)}>
          {reveal ? 'Hide words' : 'Show original'}
        </button>
        {!e.reviewed && (
          <button
            onClick={async () => {
              await api.admin.reviewAutomod(e.id);
              onChanged();
            }}
          >
            ✓ Mark reviewed
          </button>
        )}
        {e.timedOut && recent && (
          <button
            onClick={async () => {
              await api.admin.clearTimeout(e.user.publicId);
              setNote('Timeout lifted.');
            }}
          >
            Lift timeout
          </button>
        )}
        <span className="ban-inline">
          <select value={hours ?? ''} onChange={(ev) => setHours(ev.target.value === '' ? null : Number(ev.target.value))} aria-label="Ban length">
            {DURATIONS.map((d) => (
              <option key={d.label} value={d.hours ?? ''}>
                {d.label}
              </option>
            ))}
          </select>
          <button
            className="danger"
            onClick={async () => {
              if (!window.confirm(`Ban ${e.user.displayName}?`)) return;
              try {
                await api.admin.ban({ publicId: e.user.publicId, kind: 'user', hours, reason: 'Auto-mod: inappropriate language' });
                await api.admin.reviewAutomod(e.id);
                setNote('Banned.');
                onChanged();
              } catch (err) {
                setNote((err as Error).message);
              }
            }}
          >
            Ban
          </button>
        </span>
        {note && <small className="hint">{note}</small>}
      </div>
    </li>
  );
}

function AutoModTermsEditor() {
  const [terms, setTerms] = useState<AutoModTerms | null>(null);
  const [word, setWord] = useState('');
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.admin.automodTerms().then(setTerms).catch((err) => setError((err as Error).message));
  }, []);
  useEffect(load, [load]);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.admin.addAutomodTerm(word);
      setWord('');
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  if (!terms) return null;
  return (
    <details className="automod-terms">
      <summary>Blocked words ({terms.builtIn.filter((t) => !t.exempt).length} built-in, {terms.extra.length} added)</summary>
      <p className="hint">
        Whole words only, any capitalization; nothing clever, so there are no false positives. Private messages aren’t checked.
      </p>
      <form className="row" onSubmit={add}>
        <input value={word} onChange={(e) => setWord(e.target.value)} maxLength={60} placeholder="Add a word or short phrase to block" aria-label="Word to block" />
        <button className="primary" type="submit" disabled={!word.trim()}>
          Block it
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {terms.extra.length > 0 && (
        <p className="term-chips">
          Added:{' '}
          {terms.extra.map((t) => (
            <span key={t.id} className="chip" title={`Added by ${t.addedBy}`}>
              {t.term}
              <button
                className="link"
                onClick={async () => {
                  await api.admin.deleteAutomodTerm(t.id);
                  load();
                }}
                aria-label={`Stop blocking ${t.term}`}
              >
                ×
              </button>
            </span>
          ))}
        </p>
      )}
      <p className="term-chips">
        Built-in (tap one to stop or resume blocking it):{' '}
        {terms.builtIn.map((t) => (
          <button
            key={t.index}
            className={`chip ${t.exempt ? 'exempt' : ''}`}
            title={t.exempt ? 'Not blocked (exempted). Tap to block again.' : 'Blocked. Tap to exempt.'}
            onClick={async () => {
              await api.admin.exemptBuiltIn(t.index, !t.exempt);
              load();
            }}
          >
            {t.masked}
          </button>
        ))}
      </p>
    </details>
  );
}

function AutoMod() {
  const { setAutoModNew } = useLive();
  const [filter, setFilter] = useState<'new' | 'all'>('new');
  const [data, setData] = useState<{ items: AutoModEventView[]; newCount: number } | null>(null);
  const load = useCallback(() => {
    api.admin
      .automod(filter)
      .then((d) => {
        setData(d);
        setAutoModNew(d.newCount);
      })
      .catch(() => setData({ items: [], newCount: 0 }));
  }, [filter, setAutoModNew]);
  useEffect(load, [load]);
  // New blocks show up here live.
  useEffect(() => {
    const onNew = () => load();
    socket.on('automod:new', onNew);
    return () => {
      socket.off('automod:new', onNew);
    };
  }, [load]);

  return (
    <section>
      <p className="hint">
        Messages with overtly inappropriate words are never posted. The sender is warned, and 3 in an hour gets them a 10-minute timeout
        from chat and alerts. Every block is listed here.
      </p>
      <div className="row">
        <div className="segmented">
          <button className={filter === 'new' ? 'active' : ''} onClick={() => setFilter('new')}>
            To review ({data?.newCount ?? 0})
          </button>
          <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
            All (90 days)
          </button>
        </div>
        {!!data?.newCount && (
          <button
            onClick={async () => {
              await api.admin.reviewAutomod('all');
              load();
            }}
          >
            ✓ Mark all reviewed
          </button>
        )}
      </div>
      {data?.items.length === 0 && <p className="hint">{filter === 'new' ? 'Nothing to review. 🎉' : 'No blocked messages in the last 90 days.'}</p>}
      <ul className="report-list">
        {data?.items.map((e) => (
          <AutoModEvent key={`${e.id}-${e.reviewed}`} e={e} onChanged={load} />
        ))}
      </ul>
      <AutoModTermsEditor />
    </section>
  );
}

function Chatrooms() {
  const [counts, setCounts] = useState<RoomMessageCount[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    api.admin.rooms().then(setCounts).catch(() => setCounts([]));
  }, []);
  useEffect(load, [load]);

  const purge = async (roomId: string, label: string) => {
    if (!window.confirm(`Delete every message in ${label}? This can't be undone.`)) return;
    const { deleted } = await api.admin.purge(roomId);
    setNotice(`Deleted ${deleted} message${deleted === 1 ? '' : 's'} from ${label}.`);
    load();
  };

  const total = counts?.reduce((n, c) => n + c.count, 0) ?? 0;
  const order = new Map(ALL_ROOMS.map((r, i) => [r.id, i]));

  return (
    <section>
      <p className="hint">Purging deletes chat messages for everyone (whiteboards are untouched). You can also delete a single message: click it in a chatroom and choose 🗑 Delete.</p>
      {notice && <p className="ok">{notice}</p>}
      <div className="row">
        <strong>{total} messages in {counts?.length ?? 0} chatrooms</strong>
        <button className="danger" disabled={!total} onClick={() => purge('all', 'ALL chatrooms')}>
          Purge all chatrooms
        </button>
      </div>
      <table className="users-table">
        <thead>
          <tr>
            <th>Chatroom</th>
            <th>Messages</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {[...(counts ?? [])]
            .sort((a, b) => (order.get(a.roomId) ?? 999) - (order.get(b.roomId) ?? 999))
            .map((c) => {
              const room = findRoom(c.roomId);
              const label = room ? `${roomTag(room)} · ${room.name}` : c.roomId;
              return (
                <tr key={c.roomId}>
                  <td>{label}</td>
                  <td>{c.count}</td>
                  <td>
                    <button onClick={() => purge(c.roomId, room?.name ?? c.roomId)}>Purge</button>
                  </td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </section>
  );
}

function Users({ initialQuery }: { initialQuery: string }) {
  const [q, setQ] = useState(initialQuery);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [banning, setBanning] = useState<string | null>(initialQuery || null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      api.admin.users(q.trim()).then(setUsers).catch(() => setUsers([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <section>
      <input type="search" className="big-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search username…" />
      {done && <p className="ok">{done}</p>}
      <table className="users-table">
        <thead>
          <tr>
            <th>User</th>
            <th>Last IP</th>
            <th>Last seen</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.publicId}>
              <td>
                <UserName publicId={u.publicId} name={u.displayName} /> {u.isAdmin && <span className="tag">admin</span>}
                {banning === u.publicId && (
                  <BanForm
                    publicId={u.publicId}
                    name={u.displayName}
                    lastIp={u.lastIp}
                    onDone={() => {
                      setBanning(null);
                      setDone(`Banned ${u.displayName}.`);
                    }}
                  />
                )}
              </td>
              <td>{u.lastIp ?? '—'}</td>
              <td>{fmt(u.lastSeenAt)}</td>
              <td>{!u.isAdmin && <button onClick={() => setBanning(banning === u.publicId ? null : u.publicId)}>Ban…</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Bans() {
  const [bans, setBans] = useState<BanView[] | null>(null);
  const load = useCallback(() => {
    api.admin.bans().then(setBans).catch(() => setBans([]));
  }, []);
  useEffect(load, [load]);

  return (
    <section>
      {bans?.length === 0 && <p className="hint">No active bans.</p>}
      <ul className="report-list">
        {bans?.map((b) => (
          <li key={b.id}>
            <p>
              {b.kind === 'user' ? (
                <>
                  User <UserName publicId={b.value} name={b.displayName ?? b.value} />
                </>
              ) : (
                <>IP {b.value}</>
              )}{' '}
              · {b.until ? `until ${fmt(b.until)}` : 'permanent'} · banned {fmt(b.createdAt)}
            </p>
            {b.reason && <blockquote>{b.reason}</blockquote>}
            <button
              onClick={async () => {
                await api.admin.unban(b.id);
                load();
              }}
            >
              Lift ban
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

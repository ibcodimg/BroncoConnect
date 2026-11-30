import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  type Announcement,
  type AnnouncementCategory,
} from '@shared/types';
import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { useSession } from '../lib/session';
import { socket } from '../lib/socket';

const CATEGORY: Record<AnnouncementCategory, string> = { app: '🛠 App update', campus: '🏫 Campus' };
type Filter = 'all' | AnnouncementCategory;

const longDate = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/** Links in plain text become clickable (http/https only). */
function linkify(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"])/g).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer">
        {part}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/** Plain text → headings ("## "), bullet lists ("- ") and paragraphs. No HTML is ever interpreted. */
export function AnnouncementBody({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (bullets.length) {
      blocks.push(
        <ul key={blocks.length}>
          {bullets.map((b, i) => (
            <li key={i}>{linkify(b)}</li>
          ))}
        </ul>,
      );
      bullets = [];
    }
    if (para.length) {
      blocks.push(<p key={blocks.length}>{linkify(para.join(' '))}</p>);
      para = [];
    }
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) flush();
    else if (line.startsWith('## ')) {
      flush();
      blocks.push(<h3 key={blocks.length}>{line.slice(3)}</h3>);
    } else if (/^[-•*] /.test(line)) {
      if (para.length) flush();
      bullets.push(line.slice(2));
    } else {
      if (bullets.length) flush();
      para.push(line);
    }
  }
  flush();
  return <div className="announcement-body">{blocks}</div>;
}

function Composer({ initial, onDone, onCancel }: { initial?: Announcement; onDone: (a: Announcement) => void; onCancel?: () => void }) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [category, setCategory] = useState<AnnouncementCategory>(initial?.category ?? 'app');
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = { title: title.trim(), body: body.trim(), category };
      const saved = initial ? await api.editAnnouncement(initial.id, input) : await api.postAnnouncement(input);
      onDone(saved);
      if (!initial) {
        setTitle('');
        setBody('');
        setPreview(false);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="announcement-composer" onSubmit={submit}>
      {!initial && <h2>📢 New announcement</h2>}
      <div className="row">
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={ANNOUNCEMENT_TITLE_MAX} placeholder="Title" aria-label="Title" />
        <select value={category} onChange={(e) => setCategory(e.target.value as AnnouncementCategory)} aria-label="Category">
          <option value="app">{CATEGORY.app}</option>
          <option value="campus">{CATEGORY.campus}</option>
        </select>
      </div>
      {preview ? (
        <div className="announcement-preview">
          <AnnouncementBody text={body || '(nothing yet)'} />
        </div>
      ) : (
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={ANNOUNCEMENT_BODY_MAX}
          rows={8}
          placeholder={'Write the announcement.\n\n## A heading\n- a bullet point\n- another one'}
          aria-label="Announcement text"
        />
      )}
      <div className="row">
        <small className="hint">“## ” makes a heading, “- ” a bullet point. Links work.</small>
        <button type="button" className="link" onClick={() => setPreview((v) => !v)}>
          {preview ? '✏️ Edit' : '👁 Preview'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="primary" type="submit" disabled={busy || !title.trim() || !body.trim()}>
          {busy ? 'Saving…' : initial ? 'Save changes' : 'Post to everyone'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

export default function AnnouncementsPage() {
  const { me } = useSession();
  const { markAnnouncementsSeen } = useLive();
  const [list, setList] = useState<Announcement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<string | null>(null);
  const isAdmin = !!me?.isAdmin;

  useEffect(() => {
    api
      .announcements()
      .then(setList)
      .catch((err) => setError((err as Error).message));
  }, []);

  // Opening the page counts as reading what's there (and anything that arrives while it's open).
  useEffect(() => {
    if (list) markAnnouncementsSeen();
  }, [list, markAnnouncementsSeen]);

  useEffect(() => {
    const upsert = (a: Announcement) =>
      setList((prev) => (prev ? (prev.some((x) => x.id === a.id) ? prev.map((x) => (x.id === a.id ? a : x)) : [a, ...prev]) : prev));
    const removed = ({ id }: { id: string }) => setList((prev) => prev?.filter((x) => x.id !== id) ?? prev);
    socket.on('announcement:new', upsert);
    socket.on('announcement:updated', upsert);
    socket.on('announcement:removed', removed);
    return () => {
      socket.off('announcement:new', upsert);
      socket.off('announcement:updated', upsert);
      socket.off('announcement:removed', removed);
    };
  }, []);

  const replace = (a: Announcement) => setList((prev) => (prev ? (prev.some((x) => x.id === a.id) ? prev.map((x) => (x.id === a.id ? a : x)) : [a, ...prev]) : [a]));
  const remove = async (a: Announcement) => {
    if (!window.confirm(`Delete “${a.title}” for everyone?`)) return;
    try {
      await api.deleteAnnouncement(a.id);
      setList((prev) => prev?.filter((x) => x.id !== a.id) ?? prev);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const shown = (list ?? []).filter((a) => filter === 'all' || a.category === filter);

  return (
    <div className="page announcements-page">
      <h1>📢 Website Announcements</h1>
      <p className="hint">BroncoConnect updates and Cal Poly Pomona news. Only admins can post here.</p>
      {isAdmin && <Composer onDone={replace} />}
      <div className="segmented" role="tablist" aria-label="Show">
        {(['all', 'app', 'campus'] as Filter[]).map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : CATEGORY[f]}
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {!list && !error && <p className="hint">Loading…</p>}
      {list && shown.length === 0 && <p className="hint">Nothing here yet.</p>}
      <div className="announcement-list">
        {shown.map((a) =>
          editing === a.id ? (
            <article key={a.id} className="announcement">
              <Composer
                initial={a}
                onDone={(saved) => {
                  replace(saved);
                  setEditing(null);
                }}
                onCancel={() => setEditing(null)}
              />
            </article>
          ) : (
            <article key={a.id} className="announcement">
              <p className="announcement-meta">
                <span className={`chip cat-${a.category}`}>{CATEGORY[a.category]}</span>
                <time dateTime={a.createdAt}>{longDate(a.createdAt)}</time>
                {a.editedAt && <span className="hint"> · edited</span>}
              </p>
              <h2>{a.title}</h2>
              <AnnouncementBody text={a.body} />
              <p className="announcement-author">
                — {a.author.displayName}
                <span className="role">{a.author.role === 'dev' ? '🤖 developer assistant' : '🛡 admin'}</span>
              </p>
              {isAdmin && (
                <div className="row announcement-actions">
                  <button className="link" onClick={() => setEditing(a.id)}>
                    ✏️ Edit
                  </button>
                  <button className="link danger-link" onClick={() => remove(a)}>
                    🗑 Delete
                  </button>
                </div>
              )}
            </article>
          ),
        )}
      </div>
    </div>
  );
}

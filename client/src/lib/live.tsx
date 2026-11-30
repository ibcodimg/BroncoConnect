import { SUGGESTION_STATUS_LABELS, type AutoModEventView, type Announcement, type CampusAlert, type MentionNotice, type MySuggestion } from '@shared/types';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { useMutes } from './mutes';
import { useSession } from './session';
import { socket } from './socket';

/**
 * Live, app-wide things that aren't tied to one page: campus alerts, @mentions/replies to you,
 * and the little pop-up toasts for them.
 */

export interface Toast {
  id: string;
  kind: 'alert' | 'mention' | 'announcement' | 'suggestion' | 'automod';
  title: string;
  text: string;
  /** Where "Open" goes (mentions). */
  to?: string;
  alertId?: string;
}

type Panel = 'alerts' | 'mentions' | 'suggestions' | null;

interface Live {
  alerts: CampusAlert[];
  mentions: MentionNotice[];
  unseenMentions: number;
  markMentionsSeen: () => void;
  toasts: Toast[];
  dismissToast: (id: string) => void;
  panel: Panel;
  /** Open a panel; for alerts, optionally scroll to one. */
  openPanel: (panel: Panel, alertId?: string) => void;
  focusAlertId: string | null;
  /** Merge a server response (after posting/replying) without waiting for the broadcast. */
  upsertAlert: (a: CampusAlert) => void;
  removeAlert: (id: string) => void;
  /** Announcements posted since you last opened the Announcements page. */
  unseenAnnouncements: number;
  markAnnouncementsSeen: () => void;
  /** Your suggestions, and how many got an admin reply or status change you haven't looked at. */
  mySuggestions: MySuggestion[];
  unseenSuggestions: number;
  markSuggestionsSeen: () => void;
  refreshMySuggestions: () => void;
  /** Admins: blocked messages nobody has reviewed yet. */
  autoModNew: number;
  setAutoModNew: (n: number) => void;
}

const LiveContext = createContext<Live>({
  alerts: [],
  mentions: [],
  unseenMentions: 0,
  markMentionsSeen: () => {},
  toasts: [],
  dismissToast: () => {},
  panel: null,
  openPanel: () => {},
  focusAlertId: null,
  upsertAlert: () => {},
  removeAlert: () => {},
  unseenAnnouncements: 0,
  markAnnouncementsSeen: () => {},
  mySuggestions: [],
  unseenSuggestions: 0,
  markSuggestionsSeen: () => {},
  refreshMySuggestions: () => {},
  autoModNew: 0,
  setAutoModNew: () => {},
});

const SEEN_KEY = 'broncoconnect:mentionsSeenAt';
const readSeen = () => {
  try {
    return localStorage.getItem(SEEN_KEY) ?? '';
  } catch {
    return '';
  }
};

const ANN_SEEN_KEY = 'broncoconnect:announcementsSeenAt';
const readAnnSeen = () => {
  try {
    return localStorage.getItem(ANN_SEEN_KEY) ?? '';
  } catch {
    return '';
  }
};

const SUG_SEEN_KEY = 'broncoconnect:suggestionsSeenAt';
const readSugSeen = () => {
  try {
    return localStorage.getItem(SUG_SEEN_KEY) ?? '';
  } catch {
    return '';
  }
};

const TOAST_MS = { alert: 20_000, mention: 10_000, announcement: 15_000, suggestion: 15_000, automod: 12_000 };

export function LiveProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const myId = me?.publicId;
  const { isMuted } = useMutes();
  const [alerts, setAlerts] = useState<CampusAlert[]>([]);
  const [mentions, setMentions] = useState<MentionNotice[]>([]);
  const [seenAt, setSeenAt] = useState(readSeen);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [focusAlertId, setFocusAlertId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [announcementTimes, setAnnouncementTimes] = useState<string[]>([]);
  const [annSeenAt, setAnnSeenAt] = useState(readAnnSeen);
  const [mySuggestions, setMySuggestions] = useState<MySuggestion[]>([]);
  const [autoModNew, setAutoModNew] = useState(0);
  const isAdmin = !!me?.isAdmin;
  useEffect(() => {
    if (isAdmin) api.admin.automod('new').then((r) => setAutoModNew(r.newCount)).catch(() => {});
  }, [isAdmin]);
  const [sugSeenAt, setSugSeenAt] = useState(readSugSeen);
  const mySuggestionsRef = useRef(mySuggestions);
  mySuggestionsRef.current = mySuggestions;
  const refreshMySuggestions = useCallback(() => {
    api.mySuggestions().then(setMySuggestions).catch(() => {});
  }, []);

  // Expired alerts drop off on their own.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!myId) return;
    api.alerts().then(setAlerts).catch(() => {});
    api.mentions().then(setMentions).catch(() => {});
    refreshMySuggestions();
    api
      .announcements()
      .then((list) => setAnnouncementTimes(list.map((a) => a.createdAt)))
      .catch(() => {});
  }, [myId, refreshMySuggestions]);

  const pushToast = useCallback((t: Toast) => {
    setToasts((prev) => [t, ...prev.filter((x) => x.id !== t.id)].slice(0, 3));
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== t.id)), TOAST_MS[t.kind]);
  }, []);

  const upsertAlert = useCallback(
    (a: CampusAlert) => setAlerts((prev) => (prev.some((x) => x.id === a.id) ? prev.map((x) => (x.id === a.id ? a : x)) : [a, ...prev])),
    [],
  );
  const removeAlert = useCallback((id: string) => setAlerts((prev) => prev.filter((x) => x.id !== id)), []);

  useEffect(() => {
    const onNew = (a: CampusAlert) => {
      upsertAlert(a);
      if (a.author.publicId !== myId && !isMuted(a.author.publicId, 'text', 'alerts')) {
        pushToast({ id: `alert-${a.id}`, kind: 'alert', title: `📣 ${a.author.displayName}`, text: a.text, alertId: a.id });
      }
    };
    const onRemoved = ({ id }: { id: string }) => removeAlert(id);
    const onMention = (n: MentionNotice) => {
      if (isMuted(n.from.publicId, 'text', n.roomId)) return;
      setMentions((prev) => [n, ...prev.filter((x) => x.messageId !== n.messageId)].slice(0, 30));
      const here = window.location.pathname === `/room/${n.roomId}`;
      if (!here) pushToast({ id: `mention-${n.messageId}`, kind: 'mention', title: `@ ${n.from.displayName} mentioned you`, text: n.text, to: `/room/${n.roomId}#msg-${n.messageId}` });
    };
    const onAnnouncement = (a: Announcement) => {
      setAnnouncementTimes((prev) => [a.createdAt, ...prev]);
      if (window.location.pathname !== '/announcements')
        pushToast({ id: `ann-${a.id}`, kind: 'announcement', title: '📢 New announcement', text: a.title, to: '/announcements' });
    };
    const onSuggestion = (s: MySuggestion) => {
      const before = mySuggestionsRef.current.find((x) => x.id === s.id);
      setMySuggestions((prev) => (prev.some((x) => x.id === s.id) ? prev.map((x) => (x.id === s.id ? s : x)) : [s, ...prev]));
      const reply = s.replies.length > (before?.replies.length ?? 0) ? s.replies[s.replies.length - 1] : null;
      if (!reply && before?.status === s.status) return; // e.g. a reply was removed
      pushToast({
        id: `sug-${s.id}-${s.updatedByAdminAt ?? ''}`,
        kind: 'suggestion',
        title: reply ? `💡 ${reply.authorName} (admin) replied to your suggestion` : '💡 Your suggestion was updated',
        text: reply ? reply.text : `Status: ${SUGGESTION_STATUS_LABELS[s.status]}`,
      });
    };
    const onAutoMod = (e: AutoModEventView) => {
      setAutoModNew((n) => n + 1);
      pushToast({
        id: `automod-${e.id}`,
        kind: 'automod',
        title: `🛡 Auto-mod blocked a message from ${e.user.displayName}`,
        text: e.timedOut ? 'They were timed out for 10 minutes (3 in an hour).' : `Strike ${e.strikes} in the last hour.`,
        to: '/admin?tab=automod',
      });
    };
    socket.on('automod:new', onAutoMod);
    socket.on('suggestion:updated', onSuggestion);
    socket.on('announcement:new', onAnnouncement);
    socket.on('alert:new', onNew);
    socket.on('alert:updated', upsertAlert);
    socket.on('alert:removed', onRemoved);
    socket.on('mention:new', onMention);
    return () => {
      socket.off('automod:new', onAutoMod);
      socket.off('suggestion:updated', onSuggestion);
      socket.off('announcement:new', onAnnouncement);
      socket.off('alert:new', onNew);
      socket.off('alert:updated', upsertAlert);
      socket.off('alert:removed', onRemoved);
      socket.off('mention:new', onMention);
    };
  }, [myId, isMuted, pushToast, upsertAlert, removeAlert]);

  const markMentionsSeen = useCallback(() => {
    const at = new Date().toISOString();
    setSeenAt(at);
    try {
      localStorage.setItem(SEEN_KEY, at);
    } catch {
      /* ignore */
    }
  }, []);

  const markAnnouncementsSeen = useCallback(() => {
    const at = new Date().toISOString();
    setAnnSeenAt(at);
    try {
      localStorage.setItem(ANN_SEEN_KEY, at);
    } catch {
      /* ignore */
    }
  }, []);

  const markSuggestionsSeen = useCallback(() => {
    const at = new Date().toISOString();
    setSugSeenAt(at);
    try {
      localStorage.setItem(SUG_SEEN_KEY, at);
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo<Live>(() => {
    const active = alerts.filter((a) => Date.parse(a.expiresAt) > now && !isMuted(a.author.publicId, 'text', 'alerts'));
    return {
      alerts: active,
      mentions,
      unseenMentions: mentions.filter((m) => m.createdAt > seenAt).length,
      markMentionsSeen,
      toasts,
      dismissToast: (id) => setToasts((prev) => prev.filter((t) => t.id !== id)),
      panel,
      openPanel: (p, alertId) => {
        setPanel(p);
        setFocusAlertId(alertId ?? null);
      },
      focusAlertId,
      upsertAlert,
      removeAlert,
      unseenAnnouncements: announcementTimes.filter((t) => t > annSeenAt).length,
      markAnnouncementsSeen,
      mySuggestions,
      unseenSuggestions: mySuggestions.filter((s) => s.updatedByAdminAt && s.updatedByAdminAt > sugSeenAt).length,
      markSuggestionsSeen,
      refreshMySuggestions,
      autoModNew,
      setAutoModNew,
    };
  }, [alerts, now, isMuted, mentions, seenAt, markMentionsSeen, toasts, panel, focusAlertId, upsertAlert, removeAlert, announcementTimes, annSeenAt, markAnnouncementsSeen, mySuggestions, sugSeenAt, markSuggestionsSeen, refreshMySuggestions, autoModNew]);

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export const useLive = () => useContext(LiveContext);

/** "just now", "5m", "2h" */
export function ago(iso: string, now = Date.now()) {
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  return `${Math.round(m / 60)}h ago`;
}

export function endsIn(iso: string, now = Date.now()) {
  const m = Math.max(0, Math.round((Date.parse(iso) - now) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m}m left`;
}

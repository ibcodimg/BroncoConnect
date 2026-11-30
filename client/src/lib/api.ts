import type {
  AdminStats,
  AuditView,
  BanNotice,
  BanView,
  Announcement,
  AutoModEventView,
  AutoModTerms,
  AnnouncementCategory,
  BuildingSummary,
  CampusAlert,
  Conversation,
  DirectMessage,
  FriendsList,
  Match,
  MentionNotice,
  MySuggestion,
  SuggestionStatus,
  PublicProfile,
  PublicUser,
  ReportReason,
  ReportView,
  RoomMessageCount,
  SuggestionView,
  TagStats,
  TutoringResults,
  UserProfile,
} from '@shared/types';
import { getAnonId } from './identity';

/** Fired when the server says this browser/IP is banned; the session shows the ban screen. */
export const BANNED_EVENT = 'broncoconnect:banned';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Anon-Id': getAnonId(), ...init?.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && body?.error === 'banned') {
      window.dispatchEvent(new CustomEvent<BanNotice>(BANNED_EVENT, { detail: body.ban }));
    }
    throw new ApiError(res.status, body?.error ?? res.statusText);
  }
  return body as T;
}

const json = (method: string, data?: unknown): RequestInit => ({ method, body: data === undefined ? undefined : JSON.stringify(data) });

export type MyProfile = UserProfile & { publicId: string };
export interface MapFixes {
  links: Record<string, string>;
  outlines: { id: string; roomId: string; coordinates: [number, number][] }[];
}
export type AdminUser = PublicUser & { lastIp?: string; isAdmin: boolean; lastSeenAt: string };

export const api = {
  buildings: () => request<BuildingSummary[]>('/buildings'),
  building: (id: string) => request<BuildingSummary>(`/buildings/${encodeURIComponent(id)}`),

  myProfile: () => request<MyProfile>(`/users/${getAnonId()}`),
  saveProfile: (profile: UserProfile) => request<MyProfile>(`/users/${getAnonId()}`, json('PUT', profile)),
  matches: () => request<Match[]>(`/users/${getAnonId()}/matches`),

  tagStats: () => request<TagStats>('/tags/stats'),
  tutoring: () => request<TutoringResults>('/tutoring'),

  searchPeople: (q: string) => request<(PublicUser & { online: boolean })[]>(`/people/search?q=${encodeURIComponent(q)}`),
  person: (publicId: string) => request<PublicProfile>(`/people/${encodeURIComponent(publicId)}`),

  friends: () => request<FriendsList>('/friends'),
  addFriend: (publicId: string) => request<{ ok: true }>(`/friends/${encodeURIComponent(publicId)}`, json('POST')),
  removeFriend: (publicId: string) => request<{ ok: true }>(`/friends/${encodeURIComponent(publicId)}`, json('DELETE')),

  conversations: () => request<Conversation[]>('/dms'),
  thread: (publicId: string) => request<DirectMessage[]>(`/dms/${encodeURIComponent(publicId)}`),

  mapLinks: () => request<MapFixes>('/map-links'),
  /** Admin: save a hand-drawn outline ([lng, lat] corners). */
  addOutline: (roomId: string, coordinates: [number, number][]) =>
    request<{ id: string }>('/map-links/outlines', json('POST', { roomId, coordinates })),
  removeOutline: (id: string) => request<{ ok: true }>(`/map-links/outlines/${id}`, json('DELETE')),
  /** Admin: roomId = a room id, 'none' (not a chatroom), or null (back to automatic matching). */
  setMapLink: (featureId: string, roomId: string | null) => request<{ ok: true }>('/map-links', json('PUT', { featureId, roomId })),

  /** targetId omitted = general report (bug / problem). */
  report: (r: {
    targetId?: string;
    reason: ReportReason;
    details?: string;
    roomId?: string;
    message?: { kind: 'chat' | 'dm' | 'alert'; id: string; replyId?: string };
  }) => request<{ ok: true }>('/reports', json('POST', r)),

  mentions: () => request<MentionNotice[]>('/mentions'),
  announcements: () => request<Announcement[]>('/announcements'),
  postAnnouncement: (a: { title: string; body: string; category: AnnouncementCategory }) => request<Announcement>('/announcements', json('POST', a)),
  editAnnouncement: (id: string, a: { title: string; body: string; category: AnnouncementCategory }) =>
    request<Announcement>(`/announcements/${id}`, json('PATCH', a)),
  deleteAnnouncement: (id: string) => request<{ ok: true }>(`/announcements/${id}`, json('DELETE')),
  alerts: () => request<CampusAlert[]>('/alerts'),
  postAlert: (a: { text: string; buildingId?: string; minutes: number }) => request<CampusAlert>('/alerts', json('POST', a)),
  replyToAlert: (id: string, text: string) => request<CampusAlert>(`/alerts/${id}/replies`, json('POST', { text })),
  deleteAlert: (id: string) => request<{ ok: true }>(`/alerts/${id}`, json('DELETE')),
  deleteAlertReply: (id: string, replyId: string) => request<{ ok: true }>(`/alerts/${id}/replies/${replyId}`, json('DELETE')),
  suggest: (text: string) => request<{ ok: true }>('/suggestions', json('POST', { text })),
  mySuggestions: () => request<MySuggestion[]>('/suggestions/mine'),

  admin: {
    claim: (token: string) => request<{ ok: true }>('/admin/claim', json('POST', { token })),
    reports: (status: 'open' | 'resolved') => request<ReportView[]>(`/admin/reports?status=${status}`),
    setReport: (id: string, action: 'resolve' | 'reopen') => request<{ ok: true }>(`/admin/reports/${id}/${action}`, json('POST')),
    users: (q: string) => request<AdminUser[]>(`/admin/users?q=${encodeURIComponent(q)}`),
    bans: () => request<BanView[]>('/admin/bans'),
    ban: (b: { publicId: string; kind: 'user' | 'ip'; hours: number | null; reason?: string }) =>
      request<{ ok: true }>('/admin/bans', json('POST', b)),
    unban: (id: string) => request<{ ok: true }>(`/admin/bans/${id}`, json('DELETE')),
    suggestions: (status: SuggestionStatus | 'all') =>
      request<{ items: SuggestionView[]; counts: Partial<Record<SuggestionStatus, number>> }>(`/admin/suggestions?status=${status}`),
    updateSuggestion: (id: string, change: { text?: string; status?: SuggestionStatus }) =>
      request<MySuggestion>(`/admin/suggestions/${id}`, json('POST', change)),
    automod: (filter: 'new' | 'all') => request<{ items: AutoModEventView[]; newCount: number }>(`/admin/automod?filter=${filter}`),
    reviewAutomod: (id: string | 'all') => request<{ ok: true }>(`/admin/automod/${id}/review`, json('POST')),
    clearTimeout: (publicId: string) => request<{ ok: true }>(`/admin/automod/timeout/${publicId}/clear`, json('POST')),
    automodTerms: () => request<AutoModTerms>('/admin/automod/terms'),
    addAutomodTerm: (term: string) => request<{ ok: true }>('/admin/automod/terms', json('POST', { term })),
    exemptBuiltIn: (builtInIndex: number, exempt: boolean) => request<{ ok: true }>('/admin/automod/terms', json('POST', { builtInIndex, exempt })),
    deleteAutomodTerm: (id: string) => request<{ ok: true }>(`/admin/automod/terms/${id}`, json('DELETE')),
    deleteSuggestionReply: (id: string, replyId: string) => request<MySuggestion>(`/admin/suggestions/${id}/replies/${replyId}`, json('DELETE')),
    rooms: () => request<RoomMessageCount[]>('/admin/rooms'),
    stats: () => request<AdminStats>('/admin/stats'),
    audit: (f: { types?: string[]; user?: string; roomId?: string; q?: string; before?: string }) => {
      const p = new URLSearchParams();
      if (f.types?.length) p.set('types', f.types.join(','));
      if (f.user) p.set('user', f.user);
      if (f.roomId) p.set('roomId', f.roomId);
      if (f.q) p.set('q', f.q);
      if (f.before) p.set('before', f.before);
      return request<AuditView[]>(`/admin/audit?${p}`);
    },
    purge: (roomId: string) => request<{ ok: true; deleted: number }>(`/admin/rooms/${encodeURIComponent(roomId)}/messages`, json('DELETE')),
  },
};

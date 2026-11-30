// Types shared by the client and the server.

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];

/**
 * tutoring = looking for a tutor · tutor-others = willing to tutor one-sided (nothing in return)
 * tutor4tutor = open to trading help
 */
export const LOOKING_FOR = ['friends', 'tutoring', 'tutor-others', 'tutor4tutor', 'study-group'] as const;
export type LookingFor = (typeof LOOKING_FOR)[number];

export type CampusStatus = 'commuter' | 'resident';

/** One recurring block of time on campus, e.g. Mon 10:00–11:15 in Building 8. */
export interface ScheduleBlock {
  day: Day;
  /** 24h "HH:MM" */
  start: string;
  /** 24h "HH:MM" */
  end: string;
  buildingId: string;
  /** Optional label, e.g. "CS 3310" */
  label?: string;
}

/** A course you've taken or want help in. Professor is optional ("same professor" matches rank higher). */
export interface CourseEntry {
  course: string;
  professor?: string;
}

/** Everything is optional — BroncoConnect never requires identifying info. */
export interface UserProfile {
  displayName?: string;
  majors: string[];
  status?: CampusStatus;
  schedule: ScheduleBlock[];
  lookingFor: LookingFor[];
  strongSubjects: string[];
  needHelpSubjects: string[];
  coursesTaken: CourseEntry[];
  coursesNeedHelp: CourseEntry[];
  /** Personal interests (friend-making only; not used by Tutor4Tutor). */
  interests: string[];
}

/** What other users can see about you. Never includes your private anonId. */
export interface PublicUser {
  publicId: string;
  displayName: string;
  majors: string[];
  status?: CampusStatus;
  lookingFor: LookingFor[];
}

/** You, as the server describes you after `session:hello`. */
export interface Me extends PublicUser {
  /** False until you've picked a username (displayName falls back to "Bronco #abcd"). */
  hasDisplayName: boolean;
  isAdmin: boolean;
}

/** What you see when you click someone's name. */
export interface PublicProfile extends PublicUser {
  online: boolean;
  strongSubjects: string[];
  needHelpSubjects: string[];
  coursesTaken: CourseEntry[];
  coursesNeedHelp: CourseEntry[];
  interests: string[];
  /** Your relationship to them. */
  friendStatus: FriendStatus;
  isMe: boolean;
}

export type FriendStatus = 'none' | 'friends' | 'outgoing' | 'incoming';

export interface FriendsList {
  friends: (PublicUser & { online: boolean })[];
  incoming: PublicUser[];
  outgoing: PublicUser[];
}

export interface DirectMessage {
  id: string;
  from: string; // publicId
  to: string; // publicId
  text: string;
  createdAt: string;
  read: boolean;
  /** Set when the sender edited it. */
  editedAt?: string;
  /** Earlier versions, oldest first. Both people in the conversation can see them. */
  edits?: { text: string; editedAt: string }[];
}

export interface Conversation {
  other: PublicUser & { online: boolean };
  last: DirectMessage;
  unread: number;
}

export const REPORT_REASONS = ['harassment', 'spam', 'inappropriate-drawing', 'inappropriate-message', 'bug', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** A message line saved with a report (the reported one is flagged). */
export interface ReportContextLine {
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
  reported?: boolean;
  /** Earlier versions of this message at report time, oldest first. */
  edits?: string[];
}

export interface ReportView {
  id: string;
  reason: ReportReason;
  /** When a specific message was reported: where it was. */
  messageKind?: 'chat' | 'dm' | 'alert';
  /** The reported message with up to 5 messages before and after it (snapshot at report time). */
  surrounding: ReportContextLine[];
  /** The reported person's recent drawings at report time, grouped by room. */
  drawings: { roomId: string; strokes: Stroke[] }[];
  details?: string;
  roomId?: string;
  status: 'open' | 'resolved';
  createdAt: string;
  reporter: PublicUser;
  /** Missing for general reports (bugs / problems not about a person). */
  target?: PublicUser & { lastIp?: string; banned: boolean };
  /** Target's recent messages in that room when the report was made. */
  context: { text: string; createdAt: string }[];
}

export const AUDIT_TYPES = [
  'chat-message',
  'chat-edited',
  'chat-deleted',
  'chat-purged',
  'chat-pinned',
  'chat-unpinned',
  'announcement-posted',
  'announcement-edited',
  'announcement-deleted',
  'alert-posted',
  'alert-reply',
  'alert-deleted',
  'report',
  'report-resolved',
  'suggestion',
  'suggestion-replied',
  'automod-blocked',
  'suggestion-status',
  'friend-request',
  'friend-accept',
  'friend-remove',
  'name-change',
  'ban',
  'unban',
] as const;
export type AuditType = (typeof AUDIT_TYPES)[number];

/** Admin audit log entry. Private messages are never logged. */
export interface AuditView {
  id: string;
  type: AuditType;
  createdAt: string;
  actor?: { publicId: string; displayName: string };
  target?: { publicId: string; displayName: string };
  roomId?: string;
  /** Short description or the chat text (trimmed). */
  detail?: string;
}

export interface AdminStats {
  users: number;
  usersWithName: number;
  activeToday: number;
  activeThisWeek: number;
  onlineNow: number;
  chatMessages: number;
  /** Count only — admins can't read private messages. */
  directMessages: number;
  friendships: number;
  openReports: number;
  openSuggestions: number;
  autoModNew: number;
  activeBans: number;
  topRooms: { roomId: string; count: number }[];
}

export const SUGGESTION_STATUSES = ['open', 'planned', 'in-progress', 'resolved', 'declined'] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];
export const SUGGESTION_STATUS_LABELS: Record<SuggestionStatus, string> = {
  open: '🆕 New',
  planned: '🗓 Planned',
  'in-progress': '🔧 In progress',
  resolved: '✅ Resolved',
  declined: '🚫 Won’t do',
};
export const SUGGESTION_REPLY_MAX = 1000;

export interface SuggestionReply {
  id: string;
  /** The admin who replied. */
  authorName: string;
  text: string;
  createdAt: string;
}

/** A suggestion as its author sees it (no author info). */
export interface MySuggestion {
  id: string;
  text: string;
  status: SuggestionStatus;
  createdAt: string;
  replies: SuggestionReply[];
  /** When an admin last replied or changed the status. */
  updatedByAdminAt?: string;
}

export interface SuggestionView extends MySuggestion {
  author: PublicUser;
}

export interface RoomMessageCount {
  roomId: string;
  count: number;
}

export interface BanView {
  id: string;
  kind: 'user' | 'ip';
  /** publicId for user bans, IP for IP bans */
  value: string;
  displayName?: string;
  reason?: string;
  /** null = permanent */
  until: string | null;
  createdAt: string;
}

export interface BanNotice {
  reason?: string;
  until: string | null;
}

/** Client-side mute: hide someone's drawings or messages in one building or everywhere. */
export interface MuteRule {
  publicId: string;
  displayName: string;
  kind: 'draw' | 'text';
  /** roomId, or 'all' for every building */
  scope: string;
}

/** How many OTHER people use each tag: [label, count], most popular first. */
export interface TagStats {
  majors: [string, number][];
  subjects: [string, number][];
  courses: [string, number][];
  interests: [string, number][];
}

export interface TutoringMatch extends PublicUser {
  online: boolean;
  /** Subjects/courses they can help you with. */
  theyCanTeach: string[];
  /** Subjects/courses you can help them with. */
  youCanTeach: string[];
  /** Courses where you both list the same professor. */
  sameProfessor: string[];
  /** Times you're both in the same building. */
  overlaps: ScheduleBlock[];
}

export interface TutoringResults {
  /** Tutor4Tutor: you each help the other. */
  trades: TutoringMatch[];
  /** One-sided: they volunteer to tutor what you need. */
  canHelpYou: TutoringMatch[];
  /** One-sided: you volunteer, they need what you know. */
  youCanHelp: TutoringMatch[];
}

export interface Match extends PublicUser {
  overlaps: ScheduleBlock[];
}

export type BuildingFeature = 'graphing-calculator';

export interface Building {
  /** Room id used everywhere, e.g. "building-8" or "campus" */
  id: string;
  /** Number shown on campus signs, e.g. "8" */
  number: string;
  name: string;
  features?: BuildingFeature[];
}

export interface BuildingSummary extends Building {
  /** People currently connected to this building's chatroom */
  onlineCount: number;
  /** People whose saved schedule says they're in this building right now */
  onCampusNow: number;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  author: { publicId: string; displayName: string };
  text: string;
  createdAt: string;
  /** Set when the author edited the message. */
  editedAt?: string;
  /** Earlier versions, oldest first (anyone can view them). */
  edits?: { text: string; editedAt: string }[];
  /** The message this one replies to (a snapshot, so it still shows if the original is deleted). */
  replyTo?: ReplyRef;
  /** People @mentioned in the text (checked by the server). */
  mentions?: { publicId: string; displayName: string }[];
  /** A whiteboard drawing shared into chat. */
  drawing?: Stroke[];
}

// ---- Auto-moderation ----

export type AutoModWhere = 'chat' | 'edit' | 'alert' | 'alert-reply';

/** Sent to someone whose message was blocked. */
export interface AutoModWarning {
  message: string;
  /** Blocked messages in the last hour, including this one. */
  strikes: number;
  /** Set when they're timed out from posting. */
  timeoutMinutes?: number;
}

/** One blocked message, for the admin Auto-mod tab. */
export interface AutoModEventView {
  id: string;
  user: { publicId: string; displayName: string };
  where: AutoModWhere;
  roomId?: string;
  text: string;
  terms: string[];
  strikes: number;
  timedOut: boolean;
  reviewed: boolean;
  createdAt: string;
}

export interface AutoModTerms {
  /** The built-in list, masked ("s•••"); exempt one by its index. */
  builtIn: { index: number; masked: string; exempt: boolean }[];
  extra: { id: string; term: string; addedBy: string }[];
}

// ---- Announcements (posted by admins, and by Claude through the code's seed list) ----

export const ANNOUNCEMENT_CATEGORIES = ['app', 'campus'] as const;
export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];
export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 6000;

export interface Announcement {
  id: string;
  title: string;
  /** Plain text. Lines starting with "## " are headings, "- " are bullet points. */
  body: string;
  category: AnnouncementCategory;
  author: { displayName: string; role: 'admin' | 'dev' };
  createdAt: string;
  editedAt?: string;
}

// ---- Pinned chat messages ----

/** Minutes a pin can last. Everyone gets the first list; admins also get the second. */
export const PIN_DURATIONS = [15, 60, 180] as const;
export const ADMIN_PIN_DURATIONS = [1440, 10080] as const;
export const MAX_PINS_PER_ROOM = 3;

export interface PinnedMessage {
  roomId: string;
  message: ChatMessage;
  pinnedBy: { publicId: string; displayName: string };
  pinnedAt: string;
  expiresAt: string;
}

export interface ReplyRef {
  id: string;
  authorId: string;
  authorName: string;
  /** First ~140 characters of the original. */
  text: string;
}

/** Someone @mentioned you in a chatroom. */
export interface MentionNotice {
  messageId: string;
  roomId: string;
  from: { publicId: string; displayName: string };
  text: string;
  createdAt: string;
}

/** Limits for whiteboard drawings shared into chat. */
export const SHARED_DRAWING_MAX_STROKES = 300;
export const SHARED_DRAWING_MAX_POINTS = 6000;

// ---- Campus alerts: short campus-wide posts everyone online sees ("free pizza in 163!") ----

export const ALERT_COOLDOWN_MINUTES = 5;
export const ALERT_DURATIONS = [30, 60, 180] as const; // minutes an alert stays up
export const ALERT_MAX_LENGTH = 200;

export interface AlertReply {
  id: string;
  author: { publicId: string; displayName: string };
  text: string;
  createdAt: string;
}

export interface CampusAlert {
  id: string;
  author: { publicId: string; displayName: string };
  text: string;
  /** Optional building it's about (a room id). */
  buildingId?: string;
  createdAt: string;
  expiresAt: string;
  replies: AlertReply[];
}

export interface Point {
  x: number;
  y: number;
}

/** Tools that create strokes. (Select and eraser are board modes, not stroke types.) */
/** 'fill' is the paint bucket: a filled area (see shared/fill.ts). */
export type Tool = 'pen' | 'line' | 'rect' | 'ellipse' | 'fill';

export interface Stroke {
  id: string;
  authorId: string;
  authorName?: string;
  tool: Tool;
  color: string;
  width: number;
  /** Pen: every point. Shapes: [start, end]. Logical board coords (BOARD_WIDTH × BOARD_HEIGHT). */
  points: Point[];
  /** "Unerasable" ink on the collaborative board: only the author (or an admin) can erase it. */
  locked?: boolean;
  /** Fills only: where each ring after the first starts in `points` (outer edge + holes). */
  rings?: number[];
}

/** Whiteboards are 4000×2500 board units; people pan and zoom around them. */
export const BOARD_WIDTH = 4000;
export const BOARD_HEIGHT = 2500;
/** The original 1600×1000 board, where older drawings live: what a board shows first. */
export const BOARD_HOME = { x: 0, y: 0, w: 1600, h: 1000 } as const;

export interface RoomPresence {
  roomId: string;
  count: number;
  users: Pick<PublicUser, 'publicId' | 'displayName'>[];
}

// ---- Socket.io event contracts ----

export interface ClientToServerEvents {
  'session:hello': (payload: { anonId: string }, ack: (me: Me) => void) => void;
  'room:join': (payload: { roomId: string }) => void;
  'room:leave': (payload: { roomId: string }) => void;
  /** replyTo: a message id in the same room. mentions: publicIds whose @name appears in the text. */
  'chat:send': (payload: { roomId: string; text: string; replyTo?: string; mentions?: string[]; drawing?: Stroke[] }) => void;
  /** Pin a message to the top of the room for a while (see PIN_DURATIONS). */
  'chat:pin': (payload: { roomId: string; messageId: string; minutes: number }) => void;
  /** Unpin: whoever pinned it, the message's author, or an admin. */
  'chat:unpin': (payload: { roomId: string; messageId: string }) => void;
  /** Delete a message: your own, or any message if you're an admin. */
  'chat:delete': (payload: { roomId: string; messageId: string }) => void;
  /** Edit your own message. The previous text is kept as an earlier version. */
  'chat:edit': (payload: { roomId: string; messageId: string; text: string }) => void;
  'board:stroke': (payload: { roomId: string; stroke: Stroke }) => void;
  'board:undo': (payload: { roomId: string }) => void;
  'board:clear-mine': (payload: { roomId: string }) => void;
  /** Erase or delete strokes. Server only removes ones you're allowed to (yours, unlocked, or any if admin). */
  'board:erase': (payload: { roomId: string; strokeIds: string[] }) => void;
  /** Move/resize/rotate: new points (and tool) for existing strokes. Same permissions as erasing. */
  'board:update': (payload: { roomId: string; strokes: Stroke[] }) => void;
  'dm:send': (payload: { to: string; text: string }, ack: (msg: DirectMessage | { error: string }) => void) => void;
  /** Edit or delete a private message you sent. */
  'dm:edit': (payload: { id: string; text: string }) => void;
  'dm:delete': (payload: { id: string }) => void;
}

export interface ServerToClientEvents {
  'room:presence': (presence: RoomPresence) => void;
  'chat:history': (payload: { roomId: string; messages: ChatMessage[] }) => void;
  'chat:message': (message: ChatMessage) => void;
  /** The room's current pins (sent on join and whenever they change). */
  'chat:pins': (payload: { roomId: string; pins: PinnedMessage[] }) => void;
  'mention:new': (notice: MentionNotice) => void;
  'alert:new': (alert: CampusAlert) => void;
  'alert:updated': (alert: CampusAlert) => void;
  'alert:removed': (payload: { id: string }) => void;
  'announcement:new': (a: Announcement) => void;
  /** Your message was blocked by auto-moderation. */
  'automod:warning': (w: AutoModWarning) => void;
  /** Admins only: auto-moderation blocked a message. */
  'automod:new': (e: AutoModEventView) => void;
  /** An admin replied to, or changed the status of, one of your suggestions. */
  'suggestion:updated': (s: MySuggestion) => void;
  'announcement:updated': (a: Announcement) => void;
  'announcement:removed': (payload: { id: string }) => void;
  'chat:removed': (payload: { roomId: string; messageId: string }) => void;
  'chat:edited': (message: ChatMessage) => void;
  /** An admin purged a room's messages ('all' = every room). */
  'chat:cleared': (payload: { roomId: string }) => void;
  'board:history': (payload: { roomId: string; strokes: Stroke[] }) => void;
  'board:stroke': (payload: { roomId: string; stroke: Stroke }) => void;
  'board:removed': (payload: { roomId: string; strokeIds: string[] }) => void;
  'board:updated': (payload: { roomId: string; strokes: Stroke[] }) => void;
  'error:message': (message: string) => void;
  'dm:message': (message: DirectMessage) => void;
  'dm:edited': (message: DirectMessage) => void;
  'dm:removed': (payload: { id: string; from: string; to: string }) => void;
  'friend:update': () => void;
  banned: (notice: BanNotice) => void;
}

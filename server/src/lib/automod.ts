import {
  AUTOMOD_STRIKE_WINDOW_MIN,
  AUTOMOD_STRIKES_FOR_TIMEOUT,
  AUTOMOD_TIMEOUT_MIN,
  buildMatcher,
  maskTerm,
  type Matcher,
} from '../../../shared/moderation';
import type { AutoModEventView, AutoModWarning, AutoModWhere } from '../../../shared/types';
import { ModerationEvent } from '../models/ModerationEvent';
import { ModerationTerm } from '../models/ModerationTerm';
import { User } from '../models/User';
import { audit } from './audit';
import { emitToUser } from './realtime';

/**
 * Auto-moderation: blocks chat messages, edits, campus alerts and alert replies that contain an
 * overtly inappropriate word (see shared/moderation.ts). Blocked text is never posted. The sender
 * is warned; 3 blocked messages within an hour → a 10-minute timeout. Admins get a live notice and
 * the event in their Auto-mod tab. Private messages are not checked (admins can't see those).
 */

let matcher: Matcher = buildMatcher();
let loadedAt = 0;

export async function refreshMatcher() {
  const rows = await ModerationTerm.find().lean();
  matcher = buildMatcher(
    rows.filter((r) => r.kind === 'block').map((r) => r.term),
    rows.filter((r) => r.kind === 'allow').map((r) => r.term),
  );
  loadedAt = Date.now();
}

async function currentMatcher() {
  if (Date.now() - loadedAt > 60_000) await refreshMatcher().catch((err) => console.error('automod refresh', err));
  return matcher;
}

type Who = { publicId: string; displayName: string };

export function toEventView(e: {
  _id: unknown;
  userId: string;
  userName: string;
  where: string;
  roomId?: string | null;
  text: string;
  terms?: string[] | null;
  strikes?: number | null;
  timedOut?: boolean | null;
  reviewed?: boolean | null;
  createdAt?: Date;
}): AutoModEventView {
  return {
    id: String(e._id),
    user: { publicId: e.userId, displayName: e.userName },
    where: e.where as AutoModWhere,
    ...(e.roomId ? { roomId: e.roomId } : {}),
    text: e.text,
    terms: e.terms ?? [],
    strikes: e.strikes ?? 1,
    timedOut: !!e.timedOut,
    reviewed: !!e.reviewed,
    createdAt: (e.createdAt ?? new Date()).toISOString(),
  };
}

/** Minutes left on someone's timeout, or 0. */
export async function timeoutLeft(publicId: string): Promise<number> {
  const u = await User.findOne({ publicId }, { chatTimeoutUntil: 1 }).lean();
  const ms = (u?.chatTimeoutUntil?.getTime() ?? 0) - Date.now();
  return ms > 0 ? Math.ceil(ms / 60_000) : 0;
}

export const timeoutWarning = (minutes: number): AutoModWarning => ({
  message: `You're timed out from posting for ${minutes} more minute${minutes === 1 ? '' : 's'} after several blocked messages.`,
  strikes: AUTOMOD_STRIKES_FOR_TIMEOUT,
  timeoutMinutes: minutes,
});

/**
 * Check a message. Returns null if it's fine; otherwise records the event, notifies admins,
 * maybe times the person out, and returns the warning to show them.
 */
export async function moderate(text: string, ctx: { who: Who; where: AutoModWhere; roomId?: string; ip?: string }): Promise<AutoModWarning | null> {
  const terms = (await currentMatcher()).find(text);
  if (!terms.length) return null;

  const since = new Date(Date.now() - AUTOMOD_STRIKE_WINDOW_MIN * 60_000);
  const strikes = (await ModerationEvent.countDocuments({ userId: ctx.who.publicId, createdAt: { $gt: since } })) + 1;
  const timedOut = strikes >= AUTOMOD_STRIKES_FOR_TIMEOUT;
  if (timedOut) {
    await User.updateOne({ publicId: ctx.who.publicId }, { $set: { chatTimeoutUntil: new Date(Date.now() + AUTOMOD_TIMEOUT_MIN * 60_000) } });
  }
  const doc = await ModerationEvent.create({
    userId: ctx.who.publicId,
    userName: ctx.who.displayName,
    ip: ctx.ip,
    where: ctx.where,
    roomId: ctx.roomId,
    text: text.slice(0, 2000),
    terms,
    strikes,
    timedOut,
  });

  // Tell the admins who are online.
  const view = toEventView(doc.toObject());
  const admins = await User.find({ isAdmin: true }, { publicId: 1 }).lean();
  for (const a of admins) emitToUser(a.publicId, 'automod:new', view);
  audit('automod-blocked', {
    actor: ctx.who,
    roomId: ctx.roomId,
    detail: `${ctx.where}: blocked for ${terms.map(maskTerm).join(', ')}${timedOut ? ` · ${AUTOMOD_TIMEOUT_MIN}-min timeout` : ''}`,
  });

  const left = AUTOMOD_STRIKES_FOR_TIMEOUT - strikes;
  return {
    message: timedOut
      ? `Your message wasn't posted: it contains language that isn't allowed on BroncoConnect. That's ${strikes} in the last hour, so you're timed out from posting for ${AUTOMOD_TIMEOUT_MIN} minutes. Admins have been notified.`
      : `Your message wasn't posted: it contains language that isn't allowed on BroncoConnect (warning ${strikes} of ${AUTOMOD_STRIKES_FOR_TIMEOUT - 1}). ${
          left === 1 ? 'One more' : `${left} more`
        } within an hour means a ${AUTOMOD_TIMEOUT_MIN}-minute timeout. Admins can see blocked messages.`,
    strikes,
    ...(timedOut ? { timeoutMinutes: AUTOMOD_TIMEOUT_MIN } : {}),
  };
}

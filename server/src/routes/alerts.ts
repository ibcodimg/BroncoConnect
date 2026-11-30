import { Router } from 'express';
import { findRoom } from '../../../shared/buildings';
import { ALERT_COOLDOWN_MINUTES, ALERT_DURATIONS, ALERT_MAX_LENGTH, type CampusAlert } from '../../../shared/types';
import { audit } from '../lib/audit';
import { currentUser, requestIp, requireUser } from '../lib/auth';
import { moderate, timeoutLeft, timeoutWarning } from '../lib/automod';
import { emitToRoom } from '../lib/realtime';
import { Alert } from '../models/Alert';
import { displayNameOf } from '../models/User';

export const alertsRouter = Router();
alertsRouter.use(requireUser);

const OBJECT_ID = /^[a-f0-9]{24}$/;
const MAX_REPLIES = 50;
const REPLY_MAX_LENGTH = 300;
const REPLY_GAP_MS = 3000;
const lastReplyAt = new Map<string, number>(); // publicId → time of their last reply (any alert)

type AlertDoc = {
  _id: unknown;
  authorId: string;
  authorName: string;
  text: string;
  buildingId?: string | null;
  createdAt?: Date;
  expiresAt: Date;
  replies?: { _id?: unknown; authorId?: string | null; authorName?: string | null; text?: string | null; createdAt?: Date | null }[] | null;
};

export function toAlert(a: AlertDoc): CampusAlert {
  return {
    id: String(a._id),
    author: { publicId: a.authorId, displayName: a.authorName },
    text: a.text,
    ...(a.buildingId ? { buildingId: a.buildingId } : {}),
    createdAt: (a.createdAt ?? new Date()).toISOString(),
    expiresAt: a.expiresAt.toISOString(),
    replies: (a.replies ?? []).map((r) => ({
      id: String(r._id),
      author: { publicId: r.authorId ?? '', displayName: r.authorName ?? '' },
      text: r.text ?? '',
      createdAt: (r.createdAt ?? new Date()).toISOString(),
    })),
  };
}

const actorOf = (res: Parameters<typeof currentUser>[0]) => {
  const u = currentUser(res);
  return { publicId: u.publicId, displayName: displayNameOf(u), isAdmin: !!u.isAdmin };
};

/** Alerts that haven't expired yet, newest first. */
alertsRouter.get('/', async (_req, res, next) => {
  try {
    const alerts = await Alert.find({ expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).limit(30).lean();
    res.json(alerts.map(toAlert));
  } catch (err) {
    next(err);
  }
});

/** Post an alert. One per person (and per network) every ALERT_COOLDOWN_MINUTES. */
alertsRouter.post('/', async (req, res, next) => {
  try {
    const me = actorOf(res);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().replace(/\s+/g, ' ') : '';
    if (!text) return res.status(400).json({ error: 'Write what’s happening first' });
    if (text.length > ALERT_MAX_LENGTH) return res.status(400).json({ error: `Keep alerts under ${ALERT_MAX_LENGTH} characters` });
    const building = typeof req.body?.buildingId === 'string' ? findRoom(req.body.buildingId) : undefined;
    const minutes = ALERT_DURATIONS.includes(req.body?.minutes) ? (req.body.minutes as number) : 60;

    const ip = requestIp(req);
    const timedOut = await timeoutLeft(me.publicId);
    if (timedOut) return res.status(403).json({ error: timeoutWarning(timedOut).message });
    const warning = await moderate(text, { who: me, where: 'alert', roomId: building?.id, ip });
    if (warning) return res.status(422).json({ error: warning.message, automod: warning });

    const since = new Date(Date.now() - ALERT_COOLDOWN_MINUTES * 60_000);
    const recent = await Alert.findOne({ createdAt: { $gt: since }, $or: [{ authorId: me.publicId }, { authorIp: ip }] })
      .sort({ createdAt: -1 })
      .lean();
    if (recent && !me.isAdmin) {
      const wait = Math.ceil(((recent.createdAt?.getTime() ?? Date.now()) + ALERT_COOLDOWN_MINUTES * 60_000 - Date.now()) / 60_000);
      return res.status(429).json({ error: `You can post another alert in ${Math.max(1, wait)} min.`, retryInMinutes: Math.max(1, wait) });
    }
    // Campus-wide flood guard.
    if (!me.isAdmin && (await Alert.countDocuments({ createdAt: { $gt: since } })) >= 20) {
      return res.status(429).json({ error: 'Lots of alerts right now. Try again in a few minutes.' });
    }

    const doc = await Alert.create({
      authorId: me.publicId,
      authorName: me.displayName,
      authorIp: ip,
      text,
      buildingId: building && building.id !== 'campus' ? building.id : undefined,
      expiresAt: new Date(Date.now() + minutes * 60_000),
    });
    const alert = toAlert(doc.toObject());
    emitToRoom('all', 'alert:new', alert);
    audit('alert-posted', { actor: me, roomId: alert.buildingId, detail: `${text} (${minutes} min)` });
    res.json(alert);
  } catch (err) {
    next(err);
  }
});

alertsRouter.post('/:id/replies', async (req, res, next) => {
  try {
    const me = actorOf(res);
    if (!OBJECT_ID.test(req.params.id)) return res.status(404).json({ error: 'Not found' });
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, REPLY_MAX_LENGTH) : '';
    if (!text) return res.status(400).json({ error: 'Write a reply first' });
    const now = Date.now();
    if (now - (lastReplyAt.get(me.publicId) ?? 0) < REPLY_GAP_MS) return res.status(429).json({ error: 'Slow down a little.' });

    const alert = await Alert.findOne({ _id: req.params.id, expiresAt: { $gt: new Date() } });
    if (!alert) return res.status(404).json({ error: 'That alert has ended' });
    const timedOut = await timeoutLeft(me.publicId);
    if (timedOut) return res.status(403).json({ error: timeoutWarning(timedOut).message });
    const warning = await moderate(text, { who: me, where: 'alert-reply', roomId: alert.buildingId ?? undefined, ip: requestIp(req) });
    if (warning) return res.status(422).json({ error: warning.message, automod: warning });
    if (alert.replies.length >= MAX_REPLIES) return res.status(400).json({ error: 'This alert has too many replies' });
    lastReplyAt.set(me.publicId, now);
    alert.replies.push({ authorId: me.publicId, authorName: me.displayName, text });
    await alert.save();
    const view = toAlert(alert.toObject());
    emitToRoom('all', 'alert:updated', view);
    audit('alert-reply', { actor: me, roomId: alert.buildingId ?? undefined, detail: `on “${alert.text}”: ${text}` });
    res.json(view);
  } catch (err) {
    next(err);
  }
});

/** The author can take their alert down; admins can remove any. */
alertsRouter.delete('/:id', async (req, res, next) => {
  try {
    const me = actorOf(res);
    if (!OBJECT_ID.test(req.params.id)) return res.status(404).json({ error: 'Not found' });
    const alert = await Alert.findOneAndDelete({ _id: req.params.id, ...(me.isAdmin ? {} : { authorId: me.publicId }) }).lean();
    if (!alert) return res.status(404).json({ error: 'Not found' });
    emitToRoom('all', 'alert:removed', { id: String(alert._id) });
    const self = alert.authorId === me.publicId;
    audit('alert-deleted', {
      actor: me,
      target: self ? undefined : { publicId: alert.authorId, displayName: alert.authorName },
      detail: `${self ? 'took down own alert' : 'removed by admin'}: ${alert.text}`,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

alertsRouter.delete('/:id/replies/:replyId', async (req, res, next) => {
  try {
    const me = actorOf(res);
    if (!OBJECT_ID.test(req.params.id) || !OBJECT_ID.test(req.params.replyId)) return res.status(404).json({ error: 'Not found' });
    const alert = await Alert.findById(req.params.id);
    const reply = alert?.replies.id(req.params.replyId);
    if (!alert || !reply || (!me.isAdmin && reply.authorId !== me.publicId)) return res.status(404).json({ error: 'Not found' });
    const self = reply.authorId === me.publicId;
    const removedText = reply.text;
    reply.deleteOne();
    await alert.save();
    emitToRoom('all', 'alert:updated', toAlert(alert.toObject()));
    audit('alert-deleted', {
      actor: me,
      target: self ? undefined : { publicId: reply.authorId ?? '', displayName: reply.authorName ?? '' },
      detail: `${self ? 'deleted own reply' : 'reply removed by admin'}: ${removedText}`,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

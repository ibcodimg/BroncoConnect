import { Router } from 'express';
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_TITLE_MAX,
  type Announcement as AnnouncementView,
  type AnnouncementCategory,
} from '../../../shared/types';
import { audit } from '../lib/audit';
import { currentUser, requireAdmin, requireUser } from '../lib/auth';
import { emitToRoom } from '../lib/realtime';
import { Announcement } from '../models/Announcement';
import { displayNameOf } from '../models/User';

export const announcementsRouter = Router();
announcementsRouter.use(requireUser);

const OBJECT_ID = /^[a-f0-9]{24}$/;

type Doc = {
  _id: unknown;
  title: string;
  body: string;
  category?: string | null;
  authorName: string;
  authorRole?: string | null;
  createdAt?: Date;
  editedAt?: Date | null;
};

const toView = (a: Doc): AnnouncementView => ({
  id: String(a._id),
  title: a.title,
  body: a.body,
  category: (a.category === 'campus' ? 'campus' : 'app') as AnnouncementCategory,
  author: { displayName: a.authorName, role: a.authorRole === 'dev' ? 'dev' : 'admin' },
  createdAt: (a.createdAt ?? new Date()).toISOString(),
  ...(a.editedAt ? { editedAt: a.editedAt.toISOString() } : {}),
});

/** Title, body and category from a request, or an error message. */
function readInput(body: unknown): { title: string; body: string; category: AnnouncementCategory } | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const title = typeof b.title === 'string' ? b.title.trim().replace(/\s+/g, ' ') : '';
  const text = typeof b.body === 'string' ? b.body.replace(/\r\n/g, '\n').trim() : '';
  if (!title) return 'Give it a title';
  if (title.length > ANNOUNCEMENT_TITLE_MAX) return `Keep the title under ${ANNOUNCEMENT_TITLE_MAX} characters`;
  if (!text) return 'Write something first';
  if (text.length > ANNOUNCEMENT_BODY_MAX) return `Keep it under ${ANNOUNCEMENT_BODY_MAX} characters`;
  const category = ANNOUNCEMENT_CATEGORIES.includes(b.category as AnnouncementCategory) ? (b.category as AnnouncementCategory) : 'app';
  return { title, body: text, category };
}

/** Everyone: newest first. */
announcementsRouter.get('/', async (_req, res, next) => {
  try {
    const list = await Announcement.find({ hidden: { $ne: true } }).sort({ createdAt: -1 }).limit(100).lean();
    res.json(list.map(toView));
  } catch (err) {
    next(err);
  }
});

announcementsRouter.post('/', requireAdmin, async (req, res, next) => {
  try {
    const input = readInput(req.body);
    if (typeof input === 'string') return res.status(400).json({ error: input });
    const me = currentUser(res);
    const doc = await Announcement.create({ ...input, authorId: me.publicId, authorName: displayNameOf(me), authorRole: 'admin' });
    const view = toView(doc.toObject());
    emitToRoom('all', 'announcement:new', view);
    audit('announcement-posted', { actor: { publicId: me.publicId, displayName: displayNameOf(me) }, detail: input.title });
    res.json(view);
  } catch (err) {
    next(err);
  }
});

announcementsRouter.patch('/:id', requireAdmin, async (req, res, next) => {
  try {
    if (!OBJECT_ID.test(req.params.id)) return res.status(404).json({ error: 'Not found' });
    const input = readInput(req.body);
    if (typeof input === 'string') return res.status(400).json({ error: input });
    const doc = await Announcement.findOneAndUpdate(
      { _id: req.params.id, hidden: { $ne: true } },
      { $set: { ...input, editedAt: new Date() } },
      { new: true },
    ).lean();
    if (!doc) return res.status(404).json({ error: 'Not found' });
    const view = toView(doc);
    emitToRoom('all', 'announcement:updated', view);
    const me = currentUser(res);
    audit('announcement-edited', { actor: { publicId: me.publicId, displayName: displayNameOf(me) }, detail: input.title });
    res.json(view);
  } catch (err) {
    next(err);
  }
});

announcementsRouter.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    if (!OBJECT_ID.test(req.params.id)) return res.status(404).json({ error: 'Not found' });
    const doc = await Announcement.findOneAndUpdate({ _id: req.params.id }, { $set: { hidden: true } }).lean();
    if (!doc) return res.status(404).json({ error: 'Not found' });
    emitToRoom('all', 'announcement:removed', { id: req.params.id });
    const me = currentUser(res);
    audit('announcement-deleted', { actor: { publicId: me.publicId, displayName: displayNameOf(me) }, detail: doc.title });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

import { Router } from 'express';
import type { MentionNotice } from '../../../shared/types';
import { currentUser, requireUser } from '../lib/auth';
import { Message } from '../models/Message';

export const mentionsRouter = Router();
mentionsRouter.use(requireUser);

/** Recent chat messages that @mention you or reply to you (newest first). */
mentionsRouter.get('/', async (_req, res, next) => {
  try {
    const me = currentUser(res).publicId;
    const docs = await Message.find({
      authorId: { $ne: me },
      $or: [{ 'mentions.publicId': me }, { 'replyTo.authorId': me }],
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    const out: MentionNotice[] = docs.map((m) => ({
      messageId: String(m._id),
      roomId: m.roomId,
      from: { publicId: m.authorId, displayName: m.authorName },
      text: (m.text?.trim() || (m.drawing?.length ? '🖼 Drawing' : '')).slice(0, 140),
      createdAt: (m.createdAt ?? new Date()).toISOString(),
    }));
    res.json(out);
  } catch (err) {
    next(err);
  }
});

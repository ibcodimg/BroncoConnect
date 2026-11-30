import { Router } from 'express';
import { currentUser, requireUser } from '../lib/auth';
import { audit } from '../lib/audit';
import { Suggestion, toMySuggestion } from '../models/Suggestion';
import { displayNameOf } from '../models/User';

export const suggestionsRouter = Router();
suggestionsRouter.use(requireUser);

/** Your own suggestions, with admin replies and statuses (newest first). */
suggestionsRouter.get('/mine', async (_req, res, next) => {
  try {
    const list = await Suggestion.find({ authorId: currentUser(res).publicId }).sort({ createdAt: -1 }).limit(50).lean();
    res.json(list.map(toMySuggestion));
  } catch (err) {
    next(err);
  }
});

suggestionsRouter.post('/', async (req, res, next) => {
  try {
    const me = currentUser(res).publicId;
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
    if (!text) return res.status(400).json({ error: 'Write a suggestion first' });
    const hourAgo = new Date(Date.now() - 3600_000);
    if ((await Suggestion.countDocuments({ authorId: me, createdAt: { $gt: hourAgo } })) >= 10) {
      return res.status(429).json({ error: 'Thanks! That’s a lot of suggestions. Try again in a bit.' });
    }
    await Suggestion.create({ authorId: me, text });
    audit('suggestion', { actor: { publicId: me, displayName: displayNameOf(currentUser(res)) }, detail: text });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

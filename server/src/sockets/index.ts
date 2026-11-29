import type { Server, Socket } from 'socket.io';
import { findRoom } from '../../../shared/buildings';
import { mentions as textMentions } from '../../../shared/mentions';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  SHARED_DRAWING_MAX_POINTS,
  SHARED_DRAWING_MAX_STROKES,
  type ChatMessage,
  type ReplyRef,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type Stroke,
} from '../../../shared/types';
import { ANON_ID, ipFrom, loadUser } from '../lib/auth';
import { audit } from '../lib/audit';
import { banNotice } from '../lib/bans';
import { presence } from '../lib/presence';
import { emitToUser, markOffline, markOnline } from '../lib/realtime';
import { DirectMessage } from '../models/DirectMessage';
import { Message } from '../models/Message';
import { StrokeModel } from '../models/Stroke';
import { User, displayNameOf, majorsOf } from '../models/User';
import { toDM } from '../routes/dms';

export interface SocketData {
  me?: { publicId: string; displayName: string; isAdmin: boolean };
  ip: string;
  rooms: Set<string>;
  lastChatAt: number;
  lastDmAt: number;
  strokeTimes: number[];
}

type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type S = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const CHAT_HISTORY = 50;
const BOARD_HISTORY = 2000;
const TOOLS = new Set(['pen', 'line', 'rect', 'ellipse']);

function toChat(doc: {
  _id: unknown;
  roomId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt?: Date;
  editedAt?: Date | null;
  edits?: { text?: string | null; editedAt?: Date | null }[] | null;
  replyTo?: { id?: string | null; authorId?: string | null; authorName?: string | null; text?: string | null } | null;
  mentions?: { publicId?: string | null; displayName?: string | null }[] | null;
  drawing?: { id?: string | null; authorId?: string | null; tool?: string | null; color?: string | null; width?: number | null; points: { x?: number | null; y?: number | null }[] }[] | null;
}): ChatMessage {
  return {
    id: String(doc._id),
    roomId: doc.roomId,
    author: { publicId: doc.authorId, displayName: doc.authorName },
    text: doc.text ?? '',
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    ...(doc.replyTo?.id
      ? { replyTo: { id: doc.replyTo.id, authorId: doc.replyTo.authorId ?? '', authorName: doc.replyTo.authorName ?? '', text: doc.replyTo.text ?? '' } }
      : {}),
    ...(doc.mentions?.length
      ? { mentions: doc.mentions.map((m) => ({ publicId: m.publicId ?? '', displayName: m.displayName ?? '' })) }
      : {}),
    ...(doc.drawing?.length
      ? {
          drawing: doc.drawing.map((d) => ({
            id: d.id ?? '',
            authorId: d.authorId ?? '',
            tool: (d.tool ?? 'pen') as Stroke['tool'],
            color: d.color ?? '#000',
            width: d.width ?? 2,
            points: d.points.map((p) => ({ x: p.x ?? 0, y: p.y ?? 0 })),
          })),
        }
      : {}),
    ...(doc.editedAt
      ? {
          editedAt: doc.editedAt.toISOString(),
          edits: (doc.edits ?? []).map((e) => ({ text: e.text ?? '', editedAt: (e.editedAt ?? doc.createdAt ?? new Date()).toISOString() })),
        }
      : {}),
  };
}

const MESSAGE_ID = /^[a-f0-9]{24}$/;
const MAX_VERSIONS = 20;

/** Snippet used in reply quotes and notifications. */
const snippet = (m: { text?: string | null; drawing?: unknown[] | null }) => (m.text?.trim() || (m.drawing?.length ? '🖼 Drawing' : '')).slice(0, 140);

/** A drawing shared into chat: valid strokes, within the size limits. Returns null if it isn't. */
function cleanDrawing(drawing: unknown, authorId: string): Stroke[] | null {
  if (!Array.isArray(drawing) || drawing.length === 0 || drawing.length > SHARED_DRAWING_MAX_STROKES) return null;
  if (!drawing.every((s) => validStroke(s as Stroke))) return null;
  const strokes = drawing as Stroke[];
  if (strokes.reduce((n, s) => n + s.points.length, 0) > SHARED_DRAWING_MAX_POINTS + strokes.length) return null;
  return strokes.map((s, i) => ({
    id: `${i}`,
    authorId,
    tool: s.tool,
    color: s.color,
    width: s.width,
    points: s.points.map(({ x, y }) => ({ x, y })),
  }));
}

function validStroke(s: Stroke): boolean {
  return (
    !!s &&
    typeof s.id === 'string' &&
    s.id.length <= 64 &&
    TOOLS.has(s.tool) &&
    typeof s.color === 'string' &&
    s.color.length <= 20 &&
    typeof s.width === 'number' &&
    s.width >= 1 &&
    s.width <= 60 &&
    Array.isArray(s.points) &&
    s.points.length >= 1 &&
    s.points.length <= 5000 &&
    s.points.every(
      (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y) && Math.abs(p.x) <= BOARD_WIDTH * 2 && Math.abs(p.y) <= BOARD_HEIGHT * 2,
    )
  );
}

export function registerSockets(io: IO) {
  const broadcastPresence = (roomId: string) => io.to(roomId).emit('room:presence', presence.snapshot(roomId));

  io.on('connection', (socket: S) => {
    socket.data.ip = ipFrom(socket.handshake.headers['x-forwarded-for'], socket.handshake.address);
    socket.data.rooms = new Set();
    socket.data.lastChatAt = 0;
    socket.data.lastDmAt = 0;
    socket.data.strokeTimes = [];

    const requireMe = () => {
      if (!socket.data.me) socket.emit('error:message', 'Say hello first.');
      return socket.data.me;
    };
    const inRoom = (roomId: string) => socket.data.rooms.has(roomId);

    socket.on('session:hello', async ({ anonId }, ack) => {
      try {
        if (typeof anonId !== 'string' || !ANON_ID.test(anonId)) return;
        const { user, ban } = await loadUser(anonId, socket.data.ip);
        if (ban) {
          socket.emit('banned', banNotice(ban));
          socket.disconnect(true);
          return;
        }
        if (socket.data.me) markOffline(socket.data.me.publicId, socket.id);
        socket.data.me = { publicId: user.publicId, displayName: displayNameOf(user), isAdmin: !!user.isAdmin };
        markOnline(user.publicId, socket.id);
        ack?.({
          publicId: user.publicId,
          displayName: displayNameOf(user),
          majors: majorsOf(user),
          status: (user.status as 'commuter' | 'resident' | undefined) ?? undefined,
          lookingFor: user.lookingFor as never,
          hasDisplayName: !!user.displayName?.trim(),
          isAdmin: !!user.isAdmin,
        });
      } catch (err) {
        console.error('session:hello', err);
      }
    });

    socket.on('room:join', async ({ roomId }) => {
      const me = requireMe();
      if (!me || !findRoom(roomId) || inRoom(roomId)) return;
      socket.join(roomId);
      socket.data.rooms.add(roomId);
      presence.join(roomId, socket.id, me);
      broadcastPresence(roomId);

      try {
        const [messages, strokes] = await Promise.all([
          Message.find({ roomId }).sort({ createdAt: -1 }).limit(CHAT_HISTORY).lean(),
          StrokeModel.find({ roomId, tool: { $ne: 'eraser' } }).sort({ createdAt: -1 }).limit(BOARD_HISTORY).lean(),
        ]);
        socket.emit('chat:history', { roomId, messages: messages.reverse().map(toChat) });
        socket.emit('board:history', {
          roomId,
          strokes: strokes.reverse().map((s) => ({
            id: s.strokeId,
            authorId: s.authorId,
            authorName: s.authorName ?? undefined,
            tool: s.tool as Stroke['tool'],
            color: s.color,
            width: s.width,
            points: s.points.map((p) => ({ x: p.x ?? 0, y: p.y ?? 0 })),
            ...(s.locked ? { locked: true } : {}),
          })),
        });
      } catch (err) {
        console.error('room:join history', err);
      }
    });

    socket.on('room:leave', ({ roomId }) => {
      if (!inRoom(roomId)) return;
      socket.leave(roomId);
      socket.data.rooms.delete(roomId);
      presence.leave(roomId, socket.id);
      broadcastPresence(roomId);
    });

    socket.on('chat:send', async ({ roomId, text, replyTo, mentions, drawing }) => {
      const me = requireMe();
      if (!me || !inRoom(roomId) || typeof text !== 'string') return;
      const clean = text.trim().slice(0, 1000);
      const strokes = drawing === undefined ? null : cleanDrawing(drawing, me.publicId);
      if (drawing !== undefined && !strokes) return socket.emit('error:message', 'That drawing is too big to share. Select part of it first.');
      if (!clean && !strokes) return;
      const now = Date.now();
      if (now - socket.data.lastChatAt < 400) return socket.emit('error:message', 'Slow down a little.');
      socket.data.lastChatAt = now;

      try {
        // Reply: snapshot the original so the quote survives edits and deletes.
        let reply: ReplyRef | undefined;
        if (typeof replyTo === 'string' && MESSAGE_ID.test(replyTo)) {
          const orig = await Message.findOne({ _id: replyTo, roomId }).lean();
          if (orig) reply = { id: String(orig._id), authorId: orig.authorId, authorName: orig.authorName, text: snippet(orig) };
        }

        // Mentions: only people whose @name really is in the text, at most 10, never yourself.
        const ids = Array.isArray(mentions) ? [...new Set(mentions.filter((m): m is string => typeof m === 'string'))].slice(0, 10) : [];
        const people = ids.length && clean ? await User.find({ publicId: { $in: ids } }).lean() : [];
        const mentioned = people
          .map((u) => ({ publicId: u.publicId, displayName: displayNameOf(u) }))
          .filter((u) => u.publicId !== me.publicId && textMentions(clean, u.displayName));

        const doc = await Message.create({
          roomId,
          authorId: me.publicId,
          authorName: me.displayName,
          text: clean,
          ...(reply ? { replyTo: reply } : {}),
          ...(mentioned.length ? { mentions: mentioned } : {}),
          ...(strokes ? { drawing: strokes } : {}),
        });
        const msg = toChat(doc.toObject());
        io.to(roomId).emit('chat:message', msg);

        // Notify everyone mentioned, plus the person being replied to.
        const notify = new Set(mentioned.map((u) => u.publicId));
        if (reply && reply.authorId !== me.publicId) notify.add(reply.authorId);
        for (const publicId of notify) {
          emitToUser(publicId, 'mention:new', {
            messageId: msg.id,
            roomId,
            from: msg.author,
            text: snippet(doc),
            createdAt: msg.createdAt,
          });
        }
        audit('chat-message', {
          actor: me,
          roomId,
          detail: `${reply ? `↩ ${reply.authorName}: ` : ''}${strokes ? `[drawing, ${strokes.length} strokes] ` : ''}${clean}`,
        });
      } catch (err) {
        console.error('chat:send', err);
      }
    });

    /** Authors can delete their own messages; admins can delete any. */
    socket.on('chat:delete', async ({ roomId, messageId }) => {
      const me = requireMe();
      if (!me || typeof messageId !== 'string' || !MESSAGE_ID.test(messageId)) return;
      const msg = await Message.findOneAndDelete({ _id: messageId, roomId, ...(me.isAdmin ? {} : { authorId: me.publicId }) }).lean();
      if (!msg) return;
      io.to(roomId).emit('chat:removed', { roomId, messageId });
      const self = msg.authorId === me.publicId;
      const what = msg.text || (msg.drawing?.length ? '[drawing]' : '');
      audit('chat-deleted', {
        actor: me,
        target: self ? undefined : { publicId: msg.authorId, displayName: msg.authorName },
        roomId,
        detail: `${self ? 'deleted own message' : 'deleted by admin'}: ${what}`,
      });
    });

    /** Authors can edit their own messages. Every earlier version is kept and visible to everyone. */
    socket.on('chat:edit', async ({ roomId, messageId, text }) => {
      const me = requireMe();
      if (!me || typeof messageId !== 'string' || !MESSAGE_ID.test(messageId) || typeof text !== 'string') return;
      const clean = text.trim().slice(0, 1000);
      const now = Date.now();
      if (now - socket.data.lastChatAt < 400) return socket.emit('error:message', 'Slow down a little.');
      socket.data.lastChatAt = now;

      const msg = await Message.findOne({ _id: messageId, roomId, authorId: me.publicId });
      // A drawing's caption may be cleared; ordinary messages can't be edited to nothing.
      if (!msg || msg.text === clean || (!clean && !msg.drawing?.length)) return;
      if ((msg.edits?.length ?? 0) >= MAX_VERSIONS) return socket.emit('error:message', 'This message has been edited too many times.');
      const previous = msg.text;
      msg.edits.push({ text: previous, editedAt: msg.editedAt ?? msg.createdAt });
      msg.text = clean;
      msg.editedAt = new Date();
      // Keep only mentions that are still in the text.
      if (msg.mentions?.length)
        msg.set(
          'mentions',
          msg.mentions.filter((m) => textMentions(clean, m.displayName ?? '')).map((m) => ({ publicId: m.publicId, displayName: m.displayName })),
        );
      await msg.save();
      io.to(roomId).emit('chat:edited', toChat(msg.toObject()));
      audit('chat-edited', { actor: me, roomId, detail: `“${previous}” → “${clean}”` });
    });

    socket.on('board:stroke', async ({ roomId, stroke }) => {
      const me = requireMe();
      if (!me || !inRoom(roomId) || !validStroke(stroke)) return;
      // At most 60 strokes per 5 seconds per connection (pasting sends several at once).
      const now = Date.now();
      socket.data.strokeTimes = socket.data.strokeTimes.filter((t) => now - t < 5000);
      if (socket.data.strokeTimes.length >= 60) return;
      socket.data.strokeTimes.push(now);

      // The server decides who the author is — clients can't draw "as" someone else.
      const saved: Stroke = {
        id: stroke.id,
        authorId: me.publicId,
        authorName: me.displayName,
        tool: stroke.tool,
        color: stroke.color,
        width: stroke.width,
        points: stroke.points.map(({ x, y }) => ({ x, y })),
        ...(stroke.locked === true ? { locked: true } : {}),
      };
      socket.to(roomId).emit('board:stroke', { roomId, stroke: saved });
      try {
        await StrokeModel.create({
          roomId,
          strokeId: saved.id,
          authorId: saved.authorId,
          authorName: saved.authorName,
          tool: saved.tool,
          color: saved.color,
          width: saved.width,
          points: saved.points,
          locked: !!saved.locked,
        });
      } catch (err) {
        console.error('board:stroke', err);
      }
    });

    /** Erase strokes: yours, anyone's unlocked ink, or (admins) anything. Locked ink of others is refused. */
    socket.on('board:erase', async ({ roomId, strokeIds }) => {
      const me = requireMe();
      if (!me || !inRoom(roomId) || !Array.isArray(strokeIds)) return;
      const ids = strokeIds.filter((id) => typeof id === 'string').slice(0, 500);
      if (ids.length === 0) return;
      const filter = me.isAdmin
        ? { roomId, strokeId: { $in: ids } }
        : { roomId, strokeId: { $in: ids }, $or: [{ authorId: me.publicId }, { locked: { $ne: true } }] };
      const allowed = await StrokeModel.find(filter, { strokeId: 1 }).lean();
      if (allowed.length === 0) return;
      const allowedIds = allowed.map((s) => s.strokeId);
      await StrokeModel.deleteMany({ roomId, strokeId: { $in: allowedIds } });
      io.to(roomId).emit('board:removed', { roomId, strokeIds: allowedIds });
      if (allowedIds.length < ids.length) socket.emit('error:message', "Some ink is unerasable — only its author can erase it.");
    });

    socket.on('board:update', async ({ roomId, strokes }) => {
      const me = requireMe();
      if (!me || !inRoom(roomId) || !Array.isArray(strokes)) return;
      const incoming = strokes.slice(0, 500).filter(validStroke);
      if (incoming.length === 0) return;
      const filter = me.isAdmin
        ? { roomId, strokeId: { $in: incoming.map((s) => s.id) } }
        : { roomId, strokeId: { $in: incoming.map((s) => s.id) }, $or: [{ authorId: me.publicId }, { locked: { $ne: true } }] };
      const existing = new Map((await StrokeModel.find(filter).lean()).map((s) => [s.strokeId, s]));
      const updated: Stroke[] = [];
      for (const s of incoming) {
        const old = existing.get(s.id);
        if (!old) continue;
        const points = s.points.map(({ x, y }) => ({ x, y }));
        await StrokeModel.updateOne({ _id: old._id }, { $set: { points, tool: s.tool } });
        // Author, color, width and lock stay as they were: only the shape changes.
        updated.push({
          id: old.strokeId,
          authorId: old.authorId,
          authorName: old.authorName ?? undefined,
          tool: s.tool,
          color: old.color,
          width: old.width,
          points,
          ...(old.locked ? { locked: true } : {}),
        });
      }
      if (updated.length) socket.to(roomId).emit('board:updated', { roomId, strokes: updated });
      if (updated.length < incoming.length) socket.emit('error:message', "Some ink is unerasable — only its author can move it.");
    });

    socket.on('board:undo', async ({ roomId }) => {
      const me = requireMe();
      if (!me || !inRoom(roomId)) return;
      const last = await StrokeModel.findOneAndDelete({ roomId, authorId: me.publicId }, { sort: { createdAt: -1 } });
      if (last) io.to(roomId).emit('board:removed', { roomId, strokeIds: [last.strokeId] });
    });

    socket.on('board:clear-mine', async ({ roomId }) => {
      const me = requireMe();
      if (!me || !inRoom(roomId)) return;
      const mine = await StrokeModel.find({ roomId, authorId: me.publicId }, { strokeId: 1 }).lean();
      if (mine.length === 0) return;
      await StrokeModel.deleteMany({ roomId, authorId: me.publicId });
      io.to(roomId).emit('board:removed', { roomId, strokeIds: mine.map((s) => s.strokeId) });
    });

    socket.on('dm:send', async ({ to, text }, ack) => {
      const me = requireMe();
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!me) return reply({ error: 'Not connected' });
      if (typeof to !== 'string' || to === me.publicId || typeof text !== 'string') return reply({ error: 'Bad message' });
      const clean = text.trim().slice(0, 1000);
      if (!clean) return reply({ error: 'Empty message' });
      const now = Date.now();
      if (now - socket.data.lastDmAt < 400) return reply({ error: 'Slow down a little.' });
      socket.data.lastDmAt = now;
      try {
        if (!(await User.exists({ publicId: to }))) return reply({ error: 'User not found' });
        const dm = toDM(await DirectMessage.create({ from: me.publicId, to, text: clean }));
        emitToUser(to, 'dm:message', dm);
        // Your other tabs see it too.
        for (const id of io.sockets.sockets.keys()) {
          const other = io.sockets.sockets.get(id);
          if (other && other.id !== socket.id && other.data.me?.publicId === me.publicId) other.emit('dm:message', dm);
        }
        reply(dm);
      } catch (err) {
        console.error('dm:send', err);
        reply({ error: 'Could not send' });
      }
    });

    /** Private-message edits and deletes. Only the sender can do either, and neither is ever written to the audit log. */
    const toBoth = <E extends 'dm:edited' | 'dm:removed'>(from: string, to: string, event: E, ...args: Parameters<ServerToClientEvents[E]>) => {
      emitToUser(from, event, ...args); // all of the sender's tabs, including this one
      emitToUser(to, event, ...args);
    };

    socket.on('dm:edit', async ({ id, text }) => {
      const me = requireMe();
      if (!me || typeof id !== 'string' || !MESSAGE_ID.test(id) || typeof text !== 'string') return;
      const clean = text.trim().slice(0, 1000);
      if (!clean) return;
      const now = Date.now();
      if (now - socket.data.lastDmAt < 400) return socket.emit('error:message', 'Slow down a little.');
      socket.data.lastDmAt = now;
      try {
        const dm = await DirectMessage.findOne({ _id: id, from: me.publicId });
        if (!dm || dm.text === clean) return;
        if ((dm.edits?.length ?? 0) >= MAX_VERSIONS) return socket.emit('error:message', 'This message has been edited too many times.');
        dm.edits.push({ text: dm.text, editedAt: dm.editedAt ?? dm.createdAt });
        dm.text = clean;
        dm.editedAt = new Date();
        await dm.save();
        toBoth(dm.from, dm.to, 'dm:edited', toDM(dm.toObject()));
      } catch (err) {
        console.error('dm:edit', err);
      }
    });

    socket.on('dm:delete', async ({ id }) => {
      const me = requireMe();
      if (!me || typeof id !== 'string' || !MESSAGE_ID.test(id)) return;
      try {
        const dm = await DirectMessage.findOneAndDelete({ _id: id, from: me.publicId }).lean();
        if (dm) toBoth(dm.from, dm.to, 'dm:removed', { id, from: dm.from, to: dm.to });
      } catch (err) {
        console.error('dm:delete', err);
      }
    });

    socket.on('disconnect', () => {
      if (socket.data.me) markOffline(socket.data.me.publicId, socket.id);
      for (const roomId of socket.data.rooms) {
        presence.leave(roomId, socket.id);
        broadcastPresence(roomId);
      }
    });
  });
}

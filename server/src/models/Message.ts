import { Schema, model } from 'mongoose';

const pointSchema = new Schema({ x: Number, y: Number }, { _id: false });

const messageSchema = new Schema(
  {
    roomId: { type: String, required: true, index: true },
    authorId: { type: String, required: true }, // publicId
    authorName: { type: String, required: true },
    /** Can be empty when the message is a shared drawing. */
    text: { type: String, default: '', maxlength: 1000 },
    editedAt: { type: Date },
    /** Earlier versions (oldest first), so anyone can see what was changed. */
    edits: { type: [{ text: String, editedAt: Date, _id: false }], default: [] },
    /** Snapshot of the message this replies to. */
    replyTo: {
      type: new Schema({ id: String, authorId: String, authorName: String, text: String }, { _id: false }),
      default: undefined,
    },
    /** People @mentioned (verified: their name really appears in the text). */
    mentions: { type: [{ publicId: String, displayName: String, _id: false }], default: undefined },
    /** A whiteboard drawing shared into chat (size-capped on the way in). */
    drawing: {
      type: [{ id: String, authorId: String, tool: String, color: String, width: Number, points: [pointSchema], rings: { type: [Number], default: undefined }, _id: false }],
      default: undefined,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

messageSchema.index({ roomId: 1, createdAt: -1 });
// "Mentions & replies to me" lookups.
messageSchema.index({ 'mentions.publicId': 1, createdAt: -1 }, { sparse: true });
messageSchema.index({ 'replyTo.authorId': 1, createdAt: -1 }, { sparse: true });

export const Message = model('Message', messageSchema);

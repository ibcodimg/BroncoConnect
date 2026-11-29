import { Schema, model } from 'mongoose';

/** A chat message pinned to the top of its room until expiresAt (MongoDB deletes it after that). */
const pinSchema = new Schema(
  {
    roomId: { type: String, required: true },
    messageId: { type: String, required: true },
    pinnedById: { type: String, required: true }, // publicId
    pinnedByName: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

pinSchema.index({ roomId: 1, messageId: 1 }, { unique: true });
pinSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Pin = model('Pin', pinSchema);

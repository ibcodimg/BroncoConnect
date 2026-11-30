import { Schema, model } from 'mongoose';

/** A message auto-moderation blocked. Kept 90 days. */
const moderationEventSchema = new Schema(
  {
    userId: { type: String, required: true }, // publicId
    userName: { type: String, required: true },
    ip: { type: String },
    where: { type: String, enum: ['chat', 'edit', 'alert', 'alert-reply'], required: true },
    roomId: { type: String },
    text: { type: String, required: true, maxlength: 2000 },
    terms: { type: [String], default: [] },
    strikes: { type: Number, default: 1 },
    timedOut: { type: Boolean, default: false },
    reviewed: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

moderationEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
moderationEventSchema.index({ userId: 1, createdAt: -1 });
moderationEventSchema.index({ reviewed: 1, createdAt: -1 });

export const ModerationEvent = model('ModerationEvent', moderationEventSchema);

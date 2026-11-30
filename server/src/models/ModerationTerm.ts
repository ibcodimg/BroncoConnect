import { Schema, model } from 'mongoose';

/**
 * Admin changes to the auto-moderation list: extra words to block ('block'), or built-in words
 * to stop blocking ('allow', stored as the normalized term).
 */
const moderationTermSchema = new Schema(
  {
    term: { type: String, required: true, maxlength: 60 },
    kind: { type: String, enum: ['block', 'allow'], required: true },
    addedBy: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

moderationTermSchema.index({ term: 1, kind: 1 }, { unique: true });

export const ModerationTerm = model('ModerationTerm', moderationTermSchema);

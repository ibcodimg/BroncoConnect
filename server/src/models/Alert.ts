import { Schema, model } from 'mongoose';

/** Campus-wide alerts ("free pizza in 163!"). MongoDB deletes each one automatically once it expires. */
const alertSchema = new Schema(
  {
    authorId: { type: String, required: true }, // publicId
    authorName: { type: String, required: true },
    /** Never sent to clients; only used for the per-IP cooldown. */
    authorIp: { type: String },
    text: { type: String, required: true, maxlength: 200 },
    buildingId: { type: String },
    expiresAt: { type: Date, required: true },
    replies: {
      type: [
        new Schema(
          { authorId: String, authorName: String, text: { type: String, maxlength: 300 }, createdAt: { type: Date, default: Date.now } },
          { _id: true },
        ),
      ],
      default: [],
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

alertSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
alertSchema.index({ authorId: 1, createdAt: -1 });
alertSchema.index({ authorIp: 1, createdAt: -1 });

export const Alert = model('Alert', alertSchema);

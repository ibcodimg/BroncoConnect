import { Schema, model } from 'mongoose';

/** Feature ideas / feedback from users. Admins reply and set a status; the author is notified. */
const suggestionSchema = new Schema(
  {
    authorId: { type: String, required: true }, // publicId
    text: { type: String, required: true, maxlength: 2000 },
    // 'done' is the old name for 'resolved' (renamed on startup).
    status: { type: String, enum: ['open', 'planned', 'in-progress', 'resolved', 'declined', 'done'], default: 'open' },
    replies: {
      type: [new Schema({ authorId: String, authorName: String, text: { type: String, maxlength: 1000 }, createdAt: { type: Date, default: Date.now } })],
      default: [],
    },
    /** Last time an admin replied or changed the status (drives the author's "new update" badge). */
    updatedByAdminAt: { type: Date },
  },
  { timestamps: true },
);

suggestionSchema.index({ status: 1, createdAt: -1 });
suggestionSchema.index({ authorId: 1, createdAt: -1 });

export const Suggestion = model('Suggestion', suggestionSchema);

type Doc = {
  _id: unknown;
  text: string;
  status?: string | null;
  createdAt?: Date;
  updatedByAdminAt?: Date | null;
  replies?: { _id?: unknown; authorName?: string | null; text?: string | null; createdAt?: Date | null }[] | null;
};

const STATUSES = ['open', 'planned', 'in-progress', 'resolved', 'declined'] as const;

/** Shape shared by the author's and the admin's views. */
export function toMySuggestion(s: Doc) {
  const status = (s.status === 'done' ? 'resolved' : STATUSES.find((x) => x === s.status) ?? 'open') as (typeof STATUSES)[number];
  return {
    id: String(s._id),
    text: s.text,
    status,
    createdAt: (s.createdAt ?? new Date()).toISOString(),
    replies: (s.replies ?? []).map((r) => ({
      id: String(r._id),
      authorName: r.authorName ?? 'Admin',
      text: r.text ?? '',
      createdAt: (r.createdAt ?? new Date()).toISOString(),
    })),
    ...(s.updatedByAdminAt ? { updatedByAdminAt: s.updatedByAdminAt.toISOString() } : {}),
  };
}

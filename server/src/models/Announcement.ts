import { Schema, model } from 'mongoose';

const announcementSchema = new Schema(
  {
    /** Set on announcements that come from the code (server/src/seed/announcements.ts), so they're added once. */
    key: { type: String, unique: true, sparse: true },
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 6000 },
    category: { type: String, enum: ['app', 'campus'], default: 'app' },
    authorId: { type: String }, // publicId of the admin (none for code-posted ones)
    authorName: { type: String, required: true },
    authorRole: { type: String, enum: ['admin', 'dev'], default: 'admin' },
    /** Deleting hides instead of removing, so a code-posted announcement isn't re-added on restart. */
    hidden: { type: Boolean, default: false },
    editedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

announcementSchema.index({ hidden: 1, createdAt: -1 });

export const Announcement = model('Announcement', announcementSchema);

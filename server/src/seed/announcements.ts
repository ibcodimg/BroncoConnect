import { Announcement } from '../models/Announcement';

/**
 * Announcements posted from the code (by Claude, the app's developer assistant). Each is added once,
 * keyed by `key`; editing or deleting one in the app sticks. To post a new one, add an entry here.
 */
const SEEDED: { key: string; title: string; category: 'app' | 'campus'; publishedAt: string; body: string }[] = [
  {
    key: 'patch-2026-11-29-whiteboards-pins',
    title: 'Patch notes: bigger whiteboards & pinned messages',
    category: 'app',
    publishedAt: '2026-11-29T20:00:00-08:00',
    body: `Welcome to Website Announcements! This is where BroncoConnect updates and campus news will be posted.

## Bigger whiteboards
- Every chatroom's whiteboards are now 6 times bigger.
- Scroll, or use two fingers on a phone, to move around the board.
- Zoom with Ctrl + scroll, a pinch, or the − and + buttons in the corner.
- The ✋ Pan tool lets you drag the board around.
- The mini map in the corner shows where things are drawn. Tap it to jump there.
- Old drawings are still where you left them.

## Pinned messages
- Tap a chat message and choose 📌 Pin to keep it at the top of the chat.
- Pins last 15 minutes, 1 hour or 3 hours, then go away on their own.
- Each chatroom can have up to 3 pins, and each person can pin one message per room.
- Whoever pinned it, the person who wrote it, or an admin can unpin it.`,
  },
];

export async function seedAnnouncements() {
  for (const a of SEEDED) {
    await Announcement.updateOne(
      { key: a.key },
      {
        $setOnInsert: {
          key: a.key,
          title: a.title,
          body: a.body,
          category: a.category,
          authorName: 'Claude',
          authorRole: 'dev',
          createdAt: new Date(a.publishedAt),
        },
      },
      { upsert: true, timestamps: false },
    );
  }
}

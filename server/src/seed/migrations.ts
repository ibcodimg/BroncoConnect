import { Suggestion } from '../models/Suggestion';

/** Small data fixes that run on startup. Each must be safe to run every time. */
export async function runMigrations() {
  // Suggestions: the old "done" status is now "resolved".
  await Suggestion.updateMany({ status: 'done' }, { $set: { status: 'resolved' } });
}

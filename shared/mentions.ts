/**
 * @mentions. Display names can contain spaces ("admin guy"), so a mention is "@" + the exact
 * display name, followed by the end of the text, a space or punctuation. Matching ignores case.
 */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentionRe = (name: string, flags = 'i') => new RegExp(`(^|[^\\w@])@${escape(name)}(?=$|[\\s.,!?;:)\\]'"’])`, flags);

/** Does this text @mention this display name? */
export function mentions(text: string, displayName: string): boolean {
  return !!displayName && mentionRe(displayName).test(text);
}

/** The "@partial" being typed just before the cursor, if any (for autocomplete). */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)@([^@\n]{0,30})$/.exec(before);
  if (!m) return null;
  return { start: before.length - m[2].length - 1, query: m[2] };
}

/** Replace the "@partial" at `start` with the full "@Name ". Returns the new text and cursor position. */
export function completeMention(text: string, caret: number, start: number, name: string): { text: string; caret: number } {
  const insert = `@${name} `;
  return { text: text.slice(0, start) + insert + text.slice(caret), caret: start + insert.length };
}

export type TextPart = { text: string } | { mention: { publicId: string; displayName: string } };

/** Split message text so each @mention of a listed person can be shown as a link. */
export function splitMentions(text: string, people: { publicId: string; displayName: string }[]): TextPart[] {
  if (!people.length) return [{ text }];
  // Longest names first, so "@Sam Lee" wins over "@Sam".
  const sorted = [...people].sort((a, b) => b.displayName.length - a.displayName.length);
  const re = new RegExp(`@(${sorted.map((p) => escape(p.displayName)).join('|')})(?=$|[\\s.,!?;:)\\]'"’])`, 'gi');
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > 0 && /[\w@]/.test(text[at - 1])) continue; // part of an email or word
    const person = sorted.find((p) => p.displayName.toLowerCase() === m[1].toLowerCase());
    if (!person) continue;
    if (at > last) parts.push({ text: text.slice(last, at) });
    parts.push({ mention: person });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

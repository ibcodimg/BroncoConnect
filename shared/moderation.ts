import { DEFAULT_BLOCKED_TERMS_B64 } from './moderationTerms';

/**
 * Auto-moderation: block messages containing overtly inappropriate words.
 *
 * Deliberately simple, to avoid false positives: a term matches only as a whole word (or whole
 * phrase), ignoring capital letters. No leetspeak, no spaced-out letters, no partial words, so
 * "Scunthorpe", "classic" or "cocktail" never trip it.
 */

const decode = (b64: string): string[] => {
  const text = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('utf8');
  return JSON.parse(text) as string[];
};

export const DEFAULT_BLOCKED_TERMS: readonly string[] = decode(DEFAULT_BLOCKED_TERMS_B64);

/** Lowercase, unify look-alike Unicode forms (e.g. full-width letters), single spaces. Nothing more. */
export const normalizeForModeration = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface Matcher {
  /** Blocked terms found in the text (empty = fine). */
  find: (text: string) => string[];
  terms: string[];
}

/** Build a matcher from the built-in list plus admin additions, minus admin exemptions. */
export function buildMatcher(extra: string[] = [], allowed: string[] = []): Matcher {
  const allow = new Set(allowed.map(normalizeForModeration));
  const terms = [...new Set([...DEFAULT_BLOCKED_TERMS, ...extra].map(normalizeForModeration))].filter((t) => t && !allow.has(t));
  if (!terms.length) return { find: () => [], terms };
  // Longest first so a phrase wins over a word inside it. Letters/digits may not touch either end.
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${terms.sort((a, b) => b.length - a.length).map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  return {
    terms,
    find: (text) => [...new Set([...normalizeForModeration(text).matchAll(re)].map((m) => m[1]))],
  };
}

/** How the matched words are shown to admins: first letter, then dots ("s•••"). */
export const maskTerm = (t: string) => t.replace(/(\p{L})(\p{L}*)/gu, (_, a: string, b: string) => a + '•'.repeat(b.length));

/** Strikes within this window lead to a short chat timeout. */
export const AUTOMOD_STRIKE_WINDOW_MIN = 60;
export const AUTOMOD_STRIKES_FOR_TIMEOUT = 3;
export const AUTOMOD_TIMEOUT_MIN = 10;

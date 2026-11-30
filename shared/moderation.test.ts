import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_BLOCKED_TERMS, buildMatcher, maskTerm } from './moderation';

const m = buildMatcher();
const t = (i: number) => DEFAULT_BLOCKED_TERMS[i];

test('blocks listed words as whole words, any capitalization', () => {
  const word = t(0);
  assert.deepEqual(m.find(`you ${word}`), [word]);
  assert.deepEqual(m.find(word.toUpperCase() + '!!'), [word]);
  assert.deepEqual(m.find(`"${word}"`), [word]);
  assert.deepEqual(m.find(`kill  YOURSELF`), ['kill yourself'], 'phrases, extra spaces');
});

test('no false positives: innocent words and word parts pass', () => {
  for (const ok of [
    'Scunthorpe United', 'a classic assassin', 'cocktail party', 'cum laude', 'chink in the armor', 'the dyke held',
    'my cat is a pussy cat', 'flame retardant', 'skyscraper', 'spicy food', 'gookie', 'Hitler was defeated in 1945',
    'kill your darlings', 'hello world', 'Fuck this exam lol',
  ]) assert.deepEqual(m.find(ok), [], ok);
});

test('no bypass hunting: spaced or leet versions are not matched (by design)', () => {
  const word = t(0);
  assert.deepEqual(m.find(word.split('').join(' ')), []);
  assert.deepEqual(m.find(word.replace(/i/g, '1')), []);
});

test('admins can add words and exempt built-in ones', () => {
  const custom = buildMatcher(['Badword'], [t(0)]);
  assert.deepEqual(custom.find('this is a BADWORD'), ['badword']);
  assert.deepEqual(custom.find(t(0)), []);
});

test('masking for the admin log', () => {
  assert.equal(maskTerm('badword'), 'b••••••');
  assert.equal(maskTerm('kill yourself'), 'k••• y•••••••');
});

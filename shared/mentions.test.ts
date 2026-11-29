import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shrinkDrawing } from './drawing';
import { completeMention, mentionQuery, mentions, splitMentions } from './mentions';
import { SHARED_DRAWING_MAX_POINTS, type Stroke } from './types';

test('@mentions match the whole display name, ignoring case', () => {
  assert.ok(mentions('hey @Sam can you help', 'Sam'));
  assert.ok(mentions('@sam!', 'Sam'));
  assert.ok(mentions('thanks @admin guy.', 'admin guy'));
  assert.ok(!mentions('hey @Samantha', 'Sam'));
  assert.ok(!mentions('email me at bill@Sam', 'Sam'));
  assert.ok(!mentions('hey Sam', 'Sam'));
  assert.ok(!mentions('hi @a.b', 'a+b'), 'names are matched literally, not as patterns');
});

test('autocomplete finds the @word being typed and completes it', () => {
  assert.deepEqual(mentionQuery('hi @Sa', 6), { start: 3, query: 'Sa' });
  assert.deepEqual(mentionQuery('@', 1), { start: 0, query: '' });
  assert.equal(mentionQuery('bill@sa', 7), null);
  assert.equal(mentionQuery('hi Sa', 5), null);
  assert.deepEqual(completeMention('hi @Sa', 6, 3, 'Sam Lee'), { text: 'hi @Sam Lee ', caret: 12 });
});

test('message text splits around mentions, longest name first', () => {
  const people = [
    { publicId: 'a', displayName: 'Sam' },
    { publicId: 'b', displayName: 'Sam Lee' },
  ];
  assert.deepEqual(splitMentions('yo @Sam Lee and @sam', people), [
    { text: 'yo ' },
    { mention: people[1] },
    { text: ' and ' },
    { mention: people[0] },
  ]);
  assert.deepEqual(splitMentions('no mentions', people), [{ text: 'no mentions' }]);
});

test('shared drawings are capped in size', () => {
  const pen = (n: number): Stroke => ({ id: String(n), authorId: 'a', tool: 'pen', color: '#000', width: 3, points: Array.from({ length: 5000 }, (_, i) => ({ x: i / 3, y: n })) });
  const out = shrinkDrawing([pen(1), pen(2), pen(3)]);
  const total = out.reduce((n, s) => n + s.points.length, 0);
  assert.ok(total <= SHARED_DRAWING_MAX_POINTS + 3, `${total} points`);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0].points.at(-1), { x: 1666.3, y: 1 }, 'keeps each stroke’s last point');
  const rect: Stroke = { id: 'r', authorId: 'a', tool: 'rect', color: '#f00', width: 2, points: [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }] };
  assert.deepEqual(shrinkDrawing([rect])[0].points, [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
  assert.deepEqual(shrinkDrawing([]), []);
});

test('shared drawings keep a fill’s rings valid when thinned', async () => {
  const { validRings } = await import('./fill');
  const ring = (cx: number, n: number) => Array.from({ length: n }, (_, i) => ({ x: cx + 50 * Math.cos((i / n) * 6.283), y: 50 * Math.sin((i / n) * 6.283) }));
  const fill: Stroke = { id: 'f', authorId: 'a', tool: 'fill', color: '#0f0', width: 1, points: [...ring(0, 3000), ...ring(500, 3000)], rings: [3000] };
  const pen: Stroke = { id: 'p', authorId: 'a', tool: 'pen', color: '#000', width: 2, points: ring(900, 4000) };
  const [f] = shrinkDrawing([fill, pen]);
  assert.ok(f.rings && f.rings.length === 1);
  assert.ok(validRings(f.points.length, f.rings));
});

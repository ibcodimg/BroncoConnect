import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeFill, fillRings, floodRegion, pointInFill, traceContours, validRings } from './fill';

/** Build a mask from a picture: '#' = 1. */
const grid = (rows: string[]) => {
  const h = rows.length;
  const w = rows[0].length;
  const m = new Uint8Array(w * h);
  rows.forEach((r, y) => [...r].forEach((c, x) => (m[y * w + x] = c === '#' ? 1 : 0)));
  return { m, w, h };
};

const closed = (rings: { x: number; y: number }[][]) => rings.every((r) => r.length >= 4);
const area = (r: { x: number; y: number }[]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y);
  return Math.abs(a / 2);
};

test('a solid square gives one ring with about the right area', () => {
  const { m, w, h } = grid(['.....', '.###.', '.###.', '.###.', '.....']);
  const rings = traceContours(m, w, h);
  assert.equal(rings.length, 1);
  assert.ok(closed(rings));
  assert.ok(Math.abs(area(rings[0]) - 9) <= 2, `area ${area(rings[0])}`);
});

test('a donut gives an outer ring and a hole', () => {
  const { m, w, h } = grid(['.......', '.#####.', '.#...#.', '.#...#.', '.#...#.', '.#####.', '.......']);
  const rings = traceContours(m, w, h);
  assert.equal(rings.length, 2);
  const s = { points: rings.flat(), rings: [rings[0].length] };
  assert.ok(pointInFill(s, { x: 1.5, y: 1.5 }), 'on the donut');
  assert.ok(!pointInFill(s, { x: 3.5, y: 3.5 }), 'in the hole');
  assert.ok(!pointInFill(s, { x: 0.2, y: 0.2 }), 'outside');
});

test('separate blobs and saddle points (diagonal touches) all close', () => {
  const { m, w, h } = grid(['#.#.', '.#.#', '#.#.', '....']);
  const rings = traceContours(m, w, h);
  assert.ok(rings.length >= 1 && closed(rings));
  const total = rings.reduce((n, r) => n + area(r), 0);
  assert.ok(Math.abs(total - 6) <= 3, `total ${total}`);
});

test('flood fill stays inside walls and notices leaks', () => {
  const box = grid(['.......', '.#####.', '.#...#.', '.#...#.', '.#####.', '.......']);
  const inside = floodRegion(box.m, box.w, box.h, 3, 2);
  assert.equal(inside.area, 6);
  assert.equal(inside.touchesEdge, false);
  const outside = floodRegion(box.m, box.w, box.h, 0, 0);
  assert.equal(outside.touchesEdge, true);
  const leaky = grid(['.......', '.##.##.', '.#...#.', '.#...#.', '.#####.', '.......']);
  assert.equal(floodRegion(leaky.m, leaky.w, leaky.h, 3, 2).touchesEdge, true);
});

test('computeFill: shared board refuses leaks; works inside a closed shape', () => {
  // 40×30 board at scale 1 with a rectangle outline from (5,5) to (25,20).
  const w = 40;
  const h = 30;
  const walls = new Uint8Array(w * h);
  for (let x = 5; x <= 25; x++) walls[5 * w + x] = walls[20 * w + x] = 1;
  for (let y = 5; y <= 20; y++) walls[y * w + 5] = walls[y * w + 25] = 1;
  const ok = computeFill(walls, w, h, { x: 10, y: 10 }, 1, true);
  assert.ok('points' in ok, JSON.stringify(ok));
  if ('points' in ok) {
    assert.ok(pointInFill(ok, { x: 15, y: 12 }));
    assert.ok(!pointInFill(ok, { x: 30, y: 25 }));
    assert.ok(validRings(ok.points.length, ok.rings));
    assert.equal(fillRings(ok).length, 1);
  }
  assert.match((computeFill(walls, w, h, { x: 35, y: 25 }, 1, true) as { error: string }).error, /isn't closed/);
  assert.ok('points' in computeFill(walls, w, h, { x: 35, y: 25 }, 1, false), 'personal board may fill the background');
  assert.match((computeFill(walls, w, h, { x: 5, y: 10 }, 1, true) as { error: string }).error, /not on a line/);
});

test('ring indexes are checked', () => {
  assert.ok(validRings(10, undefined));
  assert.ok(validRings(10, [4]));
  assert.ok(!validRings(10, [1]));
  assert.ok(!validRings(10, [9]));
  assert.ok(!validRings(10, [5, 4]));
  assert.ok(!validRings(10, 'x'));
});

test('computeFill asks for a bigger area when the paint reaches a side that isn’t the board edge', () => {
  const w = 20;
  const h = 20;
  const walls = new Uint8Array(w * h);
  const edges = { left: true, top: true, right: false, bottom: true };
  assert.deepEqual(computeFill(walls, w, h, { x: 5, y: 5 }, 1, false, edges), { grow: true });
});

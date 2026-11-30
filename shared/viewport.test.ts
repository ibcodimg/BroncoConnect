import assert from 'node:assert/strict';
import { test } from 'node:test';
import { centerOn, clampView, fitView, minZoomFor, zoomAt } from './viewport';

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

test('zooming keeps the point under the cursor in place', () => {
  const v = { x: 100, y: 50, zoom: 0.5 };
  const z = zoomAt(v, 2, 300, 200, 0.1);
  close(z.zoom, 1);
  close(v.x + 300 / v.zoom, z.x + 300 / z.zoom);
  close(v.y + 200 / v.zoom, z.y + 200 / z.zoom);
  assert.equal(zoomAt(v, 100, 0, 0, 0.1).zoom, 8, 'max zoom');
  assert.equal(zoomAt(v, 0.001, 0, 0, 0.1).zoom, 0.1, 'min zoom');
});

test('fit shows the whole box, centered', () => {
  const v = fitView({ x: 0, y: 0, w: 1600, h: 1000 }, 800, 400);
  assert.ok(v.zoom * 1600 <= 800 && v.zoom * 1000 <= 400);
  close(v.x + 400 / v.zoom, 800); // center x of the box
  close(v.y + 200 / v.zoom, 500);
});

test('the view can’t wander off the board', () => {
  const c = clampView({ x: 99999, y: -99999, zoom: 1 }, 800, 500, 4000, 2500);
  assert.ok(c.x <= 4000 - 800 * 0.25 && c.y >= -500 * 0.75);
  assert.equal(clampView({ x: 0, y: 0, zoom: 0.0001 }, 800, 500, 4000, 2500).zoom, minZoomFor(800, 500, 4000, 2500));
  const m = centerOn({ x: 0, y: 0, zoom: 2 }, 1000, 1000, 800, 600);
  close(m.x + 400 / 2, 1000);
});

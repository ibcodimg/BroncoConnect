import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatFunctionSet, graphMessage, splitGraphMessage, normalizeExpr, parseExpr, parseFunctionSet, splitPastedFunctions, tryParseExpr } from './graph.ts';

const at = (expr: string, x: number) => parseExpr(expr)(x);
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test('phone-keyboard input is cleaned up', () => {
  assert.equal(normalizeExpr('Sin(X)'), 'sin(x)');
  assert.equal(normalizeExpr('Y = X^2'), 'x^2');
  assert.equal(normalizeExpr('f(x) = 2X + 1'), '2x + 1');
  assert.equal(normalizeExpr('x² − 2·x ÷ 4'), 'x^2 - 2*x / 4');
  assert.equal(normalizeExpr('|x| + |x−1|'), 'abs(x) + abs(x-1)');
  assert.equal(normalizeExpr('π·x**2'), 'pi*x^2');
  assert.equal(normalizeExpr('√(x)'), 'sqrt(x)');
});

test('capitalized input from autocapitalize still graphs', () => {
  close(at('Sin(X)', Math.PI / 2), 1);
  close(at('X^2', 3), 9);
});

test('arithmetic and precedence', () => {
  close(at('1 + 2*3', 0), 7);
  close(at('2^3^2', 0), 512);
  close(at('-x^2', 3), -9);
  close(at('2^-1', 0), 0.5);
  close(at('(x+1)(x-1)', 3), 8);
  close(at('2x', 4), 8);
  close(at('2x^2', 3), 18);
  close(at('3sin(x)', Math.PI / 2), 3);
  close(at('x sin(x)', Math.PI / 2), Math.PI / 2);
  close(at('2pi', 0), 2 * Math.PI);
  close(at('1e3', 0), 1000);
  close(at('2e', 0), 2 * Math.E);
});

test('functions and constants', () => {
  close(at('log(100)', 0), 2);
  close(at('ln(e)', 0), 1);
  close(at('max(x, 2, 5)', 9), 9);
  close(at('mod(-1, 3)', 0), 2);
  close(at('abs(x)', -4), 4);
});

test('bad input gives a readable error instead of running', () => {
  assert.match(tryParseExpr('sin x').error ?? '', /parentheses/);
  assert.match(tryParseExpr('xsin(x)').error ?? '', /Unknown name "xsin"/);
  assert.match(tryParseExpr('(x+1').error ?? '', /closing/);
  assert.match(tryParseExpr('x+1)').error ?? '', /extra/);
  assert.match(tryParseExpr('alert(1)').error ?? '', /Unknown name "alert"/);
  for (const name of ['constructor', 'tostring', '__proto__', 'hasownproperty']) assert.match(tryParseExpr(name).error ?? '', /Unknown name|understands/);
  assert.match(tryParseExpr('constructor(1)').error ?? '', /Unknown name/);
  assert.match(tryParseExpr('('.repeat(60) + 'x' + ')'.repeat(60)).error ?? '', /nested/);
  assert.match(tryParseExpr('x; y').error ?? '', /understands/);
  assert.match(tryParseExpr('max(x)(').error ?? '', /.+/);
  assert.match(tryParseExpr('sin(x, 2)').error ?? '', /takes 1 input/);
  assert.match(tryParseExpr('('.repeat(100) + 'x' + ')'.repeat(100)).error ?? '', /nested|characters/);
  assert.equal(tryParseExpr('').fn, null);
});

test('undefined points become NaN, not errors', () => {
  assert.ok(Number.isNaN(at('1/x', 0)));
  assert.ok(Number.isNaN(at('sqrt(x)', -1)));
});

test('function sets travel as text between calculator and chat', () => {
  const text = formatFunctionSet(['Sin(X)', '', 'x^2 / 10']);
  assert.equal(text, 'y = sin(x)\ny = x^2 / 10');
  assert.deepEqual(parseFunctionSet(text), ['sin(x)', 'x^2 / 10']);
  assert.deepEqual(parseFunctionSet('Y = X^2'), ['x^2']);
  assert.deepEqual(parseFunctionSet('y = x; y = 2x'), ['x', '2x']);
  assert.equal(parseFunctionSet('hey whats up'), null);
  assert.equal(parseFunctionSet('y = mc^2 lol'), null);
  assert.equal(parseFunctionSet('y = x\nand also this'), null);
  assert.equal(parseFunctionSet(Array(7).fill('y = x').join('\n')), null);
  assert.deepEqual(splitPastedFunctions('sin(x)\ny = X^2\n\n'), ['sin(x)', 'x^2']);
});

test('chat messages can carry a graph with a caption', () => {
  assert.deepEqual(splitGraphMessage('y = x^2'), { caption: '', exprs: ['x^2'] });
  assert.deepEqual(splitGraphMessage(graphMessage(['x', 'Sin(X)'], 'why do these cross twice?')), {
    caption: 'why do these cross twice?',
    exprs: ['x', 'sin(x)'],
  });
  assert.equal(splitGraphMessage('just chatting'), null);
  assert.equal(splitGraphMessage('look\ny = mc^2'), null);
  assert.equal(splitGraphMessage('y = x^2 is a parabola right?'), null);
});

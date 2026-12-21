import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate, validateSketch } from '../src/pages/calculos.js';

test('calculations preserve the existing formulas and units', () => {
  assert.deepEqual(calculate('area', { length: '4.5', width: '3.2' }), {
    inputs: { length: 4.5, width: 3.2 }, result: { area: 14.4, perimeter: 15.4, unit: 'm²' },
  });
  const concrete = calculate('concrete', { length: 5, width: 0.2, height: 0.4 }).result;
  assert.ok(Math.abs(concrete.volume - 0.4) < 1e-10);
  assert.equal(concrete.unit, 'm³');
  assert.ok(Math.abs(calculate('floor', { area: 14.4, loss: 10 }).result.area - 15.84) < 1e-10);
  assert.deepEqual(calculate('paint', { walls: 38, openings: 5.6 }).result, { area: 32.4, unit: 'm²' });
});

test('blank, negative, nonfinite and oversized dimensions cannot be saved', () => {
  for (const length of ['', null, undefined, -1, 0, Infinity, NaN, 'not-a-number', 1000001]) {
    assert.throws(() => calculate('area', { length, width: 3 }));
  }
  assert.throws(() => calculate('concrete', { length: 5, width: 0.2, height: 0 }));
  assert.throws(() => calculate('other', {}));
});

test('zero loss/openings and inclusive limits agree with database rules', () => {
  assert.equal(calculate('floor', { area: 100, loss: 0 }).result.area, 100);
  assert.equal(calculate('floor', { area: 100, loss: 100 }).result.area, 200);
  assert.throws(() => calculate('floor', { area: 100, loss: 100.01 }));
  assert.equal(calculate('paint', { walls: 38, openings: 0 }).result.area, 38);
  assert.equal(calculate('paint', { walls: 38, openings: 38 }).result.area, 0);
  assert.throws(() => calculate('paint', { walls: 38, openings: 38.01 }));
  assert.equal(calculate('area', { length: 1000000, width: 1 }).result.area, 1000000);
});

const validSketch = () => ({
  width: 100, height: 100, rooms: [{ label: 'Sala', x: 0, y: 0, width: 100, height: 100 }],
  openings: [{ label: 'Porta', x1: 40, y1: 100, x2: 50, y2: 100 }]
});

test('structured sketch accepts bounded coordinates and plain labels', () => {
  const sketch = validSketch(); assert.equal(validateSketch(sketch), sketch);
});

test('structured sketch rejects malformed, oversized or out-of-bounds geometry', () => {
  for (const sketch of [null, {}, { ...validSketch(), width: 200 }, { ...validSketch(), rooms: [] },
    { ...validSketch(), rooms: Array(13).fill(validSketch().rooms[0]) },
    { ...validSketch(), rooms: [{ ...validSketch().rooms[0], x: 10 }] },
    { ...validSketch(), rooms: [{ ...validSketch().rooms[0], width: 0 }] },
    { ...validSketch(), rooms: [{ ...validSketch().rooms[0], label: 'x'.repeat(101) }] },
    { ...validSketch(), openings: [{ label: 'Porta', x1: -1, y1: 0, x2: 10, y2: 0 }] },
    { ...validSketch(), openings: [{ label: 'Porta', x1: 0, y1: 0, x2: Infinity, y2: 0 }] },
    { ...validSketch(), openings: Array(25).fill(validSketch().openings[0]) }]) {
    assert.throws(() => validateSketch(sketch));
  }
});

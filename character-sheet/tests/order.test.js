import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../lib/trackers.js';
import * as C from '../lib/companions.js';

const base = () => ({ trackers: [{ key: 'a', category: null }, { key: 'b', category: 'x' }, { key: 'c', category: null }, { key: 'd', category: 'x' }], trackerCats: [{ id: 'x', name: 'X' }, { id: 'y', name: 'Y' }] });
test('place a tracker before/after another, taking its category', () => {
  const c = base();
  let r = T.placeTracker(c, 'a', 'd', true).character;
  assert.deepEqual(r.trackers.map((t) => t.key + (t.category || '-')), ['bx', 'c-', 'dx', 'ax']);
  assert.equal(c.trackers[0].category, null, 'original unchanged');
  r = T.placeTracker(c, 'd', 'b', false).character;
  assert.deepEqual(r.trackers.map((t) => t.key), ['a', 'd', 'b', 'c']);
});
test('drop a tracker on an empty category', () => {
  const r = T.placeTracker(base(), 'c', null, false, 'y').character;
  assert.equal(r.trackers.find((t) => t.key === 'c').category, 'y');
});
test('categories reorder', () => {
  assert.deepEqual(T.moveCategory(base(), 'x', 1).character.trackerCats.map((k) => k.id), ['y', 'x']);
  assert.deepEqual(T.moveCategory(base(), 'x', -1).character.trackerCats.map((k) => k.id), ['x', 'y']);
  assert.deepEqual(T.placeCategory(base(), 'y', 'x', false).character.trackerCats.map((k) => k.id), ['y', 'x']);
});
test('companions reorder', () => {
  const c = { companions: [{ id: '1' }, { id: '2' }, { id: '3' }] };
  assert.deepEqual(C.moveCompanion(c, '1', 1).character.companions.map((x) => x.id), ['2', '1', '3']);
  assert.deepEqual(C.moveCompanion(c, '3', -1).character.companions.map((x) => x.id), ['1', '3', '2']);
  assert.deepEqual(C.placeCompanion(c, '3', '1', false).character.companions.map((x) => x.id), ['3', '1', '2']);
  assert.equal(C.moveCompanion(c, '1', -1).character, c);
});

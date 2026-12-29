import test from 'node:test';
import assert from 'node:assert/strict';
import { createIndex, parseQuery } from '../lib/search.js';

const docs = [
  { id: 1, kind: 'spell', name: 'Fire Bolt', text: 'You hurl a mote of fire. Ranged spell attack.' },
  { id: 2, kind: 'spell', name: 'Fireball', text: 'A bright streak flashes. Each creature in a 20-foot-radius Sphere makes a Dexterity saving throw.' },
  { id: 3, kind: 'feature', name: 'Bardic Inspiration', text: 'As a Bonus Action, you can inspire another creature.' },
  { id: 4, kind: 'item', name: 'Scimitar +1', text: 'You have a +1 bonus to attack and damage rolls made with this magic weapon.' },
];
const ix = createIndex(docs);

test('search: word starts, AND, names first, phrases, wildcards, kinds', () => {
  assert.deepEqual(ix.search('fire').map((d) => d.id), [1, 2]);
  assert.deepEqual(ix.search('fir bolt').map((d) => d.id), [1]);
  assert.deepEqual(ix.search('"bonus action"').map((d) => d.id), [3]);
  assert.deepEqual(ix.search('creature').map((d) => d.id).sort(), [2, 3]);
  assert.deepEqual(ix.search('f?reball').map((d) => d.id), [2]);
  assert.deepEqual(ix.search('fire', { kinds: ['feature'] }), []);
  assert.deepEqual(ix.search('scim').map((d) => d.id), [4]);
  assert.deepEqual(parseQuery('"bonus action" fire*').wild, ['fire*']);
});

test('search: did you mean', () => {
  assert.equal(ix.search('firebal').length, 1, 'prefix still finds Fireball');
  assert.equal(ix.suggest('inspiraton'), 'inspiration');
  assert.equal(ix.suggest('fire'), null);
});

test('the index built a slice at a time finds exactly what one built at once does, and a search part-way finishes it first', () => {
  const words = ['fire', 'bolt', 'frost', 'heal', 'shield', 'bonus', 'action', 'paralyzed', 'regains', 'hit', 'points', 'teleport', 'flame', 'ward'];
  const mk = () => Array.from({ length: 400 }, (_, i) => ({ id: 'd' + i, kind: i % 3 ? 'rules' : 'spell', sub: i % 3 ? 'spell' : '', name: `${words[i % words.length]} ${words[(i * 7) % words.length]} ${i}`,
    text: Array.from({ length: 30 }, (_, k) => words[(i * 3 + k * 5) % words.length]).join(' ') + (i % 11 ? '' : ' the target is paralyzed') }));
  const qs = ['f', 'fire', 'fire bolt', 'heal', 'control', '"bonus action"', 'fl*', 'f?ost', 'points', 'shields', 'frsot'];
  const whole = createIndex(mk()); whole.step();
  const sliced = createIndex(mk());
  let n = 0; while (!sliced.step(0)) n++;
  assert.ok(n > 3, 'it took several slices');
  const early = createIndex(mk()); early.step(0);   // only the first few docs in
  for (const q of qs) {
    const a = whole.search(q).map((d) => d.id);
    assert.deepEqual(sliced.search(q).map((d) => d.id), a, q);
    assert.deepEqual(early.search(q).map((d) => d.id), a, q + ' (searched before the build finished)');
    assert.equal(sliced.suggest(q), whole.suggest(q), q + ' suggestion');
  }
  assert.ok(whole.search('control').length > 0, 'concept words still find things');
});

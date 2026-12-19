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

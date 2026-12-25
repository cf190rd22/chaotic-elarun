import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spellArea } from '../lib/actions.js';

test('spell areas: read as the database reads them', () => {
  assert.deepEqual(spellArea('Each creature in a 20-foot-radius Sphere centered on that point'), { shape: 'Sphere', size: '20-ft radius', label: '20-ft radius Sphere', short: '20 ft radius' });
  assert.equal(spellArea('Each creature in a 15-foot Cone makes').label, '15-ft Cone');
  // Range Self with a reach in its text: Detect Magic.
  assert.equal(spellArea('For the duration, you sense the presence of magical effects within 30 feet of yourself.', { Range: 'Self' }).short, '30 ft');
  assert.equal(spellArea('You touch a creature within 30 feet of you.', { Range: 'Touch' }), null);
  assert.equal(spellArea('The webs fill a 20-foot Cube there').label, '20-ft Cube');
  assert.equal(spellArea('spirits flit around you in a 15-foot Emanation').label, '15-ft Emanation');
  assert.equal(spellArea('a 5-foot-radius, 40-foot-high Cylinder').label, '40-ft high Cylinder');   // as the database shows it
  assert.equal(spellArea('', { Range: 'Self (30-foot cone)' }).label, '30-ft Cone');               // the Range field first
  assert.equal(spellArea('You touch a creature.'), null);
});

import { createLibrary } from '../lib/library.js';
import { createIndex } from '../lib/search.js';
test('2024 first: the 2014 SRD copy comes after the 2024 one, in the library and in search', () => {
  const lib = createLibrary({ entries: [
    { id: 'a', type: 'spell', name: 'Fireball', source: 'SRD 5.1 (CC-BY-4.0)', text: 'old', fields: {} },
    { id: 'b', type: 'spell', name: 'Fireball', source: "Player's Handbook", text: 'new', fields: {} },
  ] });
  assert.equal(lib.find('spell', 'Fireball').id, 'b');
  assert.deepEqual(lib.all('spell').map((e) => e.id), ['b', 'a']);
  const ix = createIndex([{ name: 'Fireball', text: 'x', kind: 'rules', legacy: true, id: 'a' }, { name: 'Fireball Wand', text: 'x', kind: 'rules', id: 'c' }]);
  assert.deepEqual(ix.search('fireball').map((d) => d.id), ['c', 'a']);
});

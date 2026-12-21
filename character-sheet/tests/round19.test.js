import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spellArea } from '../lib/actions.js';

test('spell areas: read as the database reads them', () => {
  assert.deepEqual(spellArea('Each creature in a 20-foot-radius Sphere centered on that point'), { shape: 'Sphere', size: '20-ft radius', label: '20-ft radius Sphere', short: '20 ft radius' });
  assert.equal(spellArea('Each creature in a 15-foot Cone makes').label, '15-ft Cone');
  assert.equal(spellArea('The webs fill a 20-foot Cube there').label, '20-ft Cube');
  assert.equal(spellArea('spirits flit around you in a 15-foot Emanation').label, '15-ft Emanation');
  assert.equal(spellArea('a 5-foot-radius, 40-foot-high Cylinder').label, '40-ft high Cylinder');   // as the database shows it
  assert.equal(spellArea('', { Range: 'Self (30-foot cone)' }).label, '30-ft Cone');               // the Range field first
  assert.equal(spellArea('You touch a creature.'), null);
});

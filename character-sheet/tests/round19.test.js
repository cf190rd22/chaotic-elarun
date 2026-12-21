import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spellArea } from '../lib/actions.js';

test('spell areas: the 2024 shapes and sizes, read from the text', () => {
  assert.deepEqual(spellArea('Each creature in a 20-foot-radius Sphere centered on that point'), { shape: 'Sphere', size: 20, short: '20 ft', label: 'Sphere · 20 ft radius' });
  assert.equal(spellArea('A stroke of lightning forming a 100-foot-long, 5-foot-wide Line blasts out').short, '100×5 ft');
  assert.equal(spellArea('You launch a sunbeam in a 5-foot-wide, 60-foot-long Line').label, 'Line · 60 ft long, 5 ft wide');
  assert.equal(spellArea('A Line of strong wind 60 feet long and 10 feet wide blasts from you').size, 60);
  assert.equal(spellArea('sleet falls in a 40-foot-tall, 20-foot-radius Cylinder centered').label, 'Cylinder · 20 ft radius, 40 ft high');
  assert.equal(spellArea('It takes the shape of a Cylinder that is 10 feet tall with a 60-foot radius').size, 60);
  assert.equal(spellArea('Each creature in a 15-foot Cone makes').shape, 'Cone');
  assert.equal(spellArea('spirits flit around you in a 15-foot Emanation').shape, 'Emanation');
  assert.equal(spellArea('The webs fill a 20-foot Cube there').label, 'Cube · 20 ft each side');
  assert.equal(spellArea('a Cube up to 100 feet on a side').short, '≤100 ft');
  assert.equal(spellArea('You touch a creature.'), null);
});

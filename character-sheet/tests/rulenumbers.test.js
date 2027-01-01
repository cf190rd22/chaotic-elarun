import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import { ruleNumbers } from '../lib/defences.js';

const lib = createLibrary({ entries: [
  { id: 'm', type: 'class', name: 'Monk', sections: [{ items: [{ name: 'Unarmored Movement', level: 2, text: 'Your speed increases by 10 feet while you aren’t wearing armor or wielding a Shield. This bonus increases when you reach certain Monk levels, as shown on the Monk Features table.' }] }] },
  { id: 'b', type: 'class', name: 'Barbarian', sections: [{ items: [{ name: 'Fast Movement', level: 5, text: 'Your speed increases by 10 feet while you aren’t wearing Heavy armor.' }] }] },
  { id: 's', type: 'subclass', name: 'Draconic Sorcery', fields: { Class: 'Sorcerer' }, sections: [{ items: [{ name: 'Draconic Resilience', level: 3, text: 'Your Hit Point maximum increases by 3, and it increases by 1 whenever you gain another Sorcerer level.' }] }] },
  { id: 'so', type: 'class', name: 'Sorcerer', sections: [] },
  { id: 'g', type: 'species', name: 'Goliath', text: 'As a Goliath, you have these special traits.\nLarge Form. Starting at character level 5, you can change your size to Large as a Bonus Action if you’re in a big enough space. This transformation lasts for 10 minutes or until you end it (no action required). For that duration, you have Advantage on Strength checks, and your Speed increases by 10 feet.\nPowerful Build. You have Advantage on any ability check you make to end the Grappled condition. You also count as one size larger when determining your carrying capacity.' },
  { id: 'f', type: 'feat', name: 'Athlete', text: 'Climb Speed. You gain a Climb Speed equal to your Speed.' },
] });
const lv = (cls, n) => Array.from({ length: n }, () => ({ cls }));

test('speed from class features, by armour and by the class table', () => {
  assert.deepEqual(ruleNumbers({ levels: lv('Monk', 6) }, lib, {}, { Monk: { 'Unarmored Movement': '+15 ft.' } }).speed, [{ n: 15, why: 'Monk: Unarmored Movement' }]);
  assert.deepEqual(ruleNumbers({ levels: lv('Monk', 6) }, lib, { armorCategory: 'Light' }).speed, [], 'in armour: none');
  assert.deepEqual(ruleNumbers({ levels: lv('Barbarian', 5) }, lib, { armorCategory: 'Medium' }).speed, [{ n: 10, why: 'Barbarian: Fast Movement' }]);
  assert.deepEqual(ruleNumbers({ levels: lv('Barbarian', 5) }, lib, { armorCategory: 'Heavy' }).speed, []);
});
test('Hit Point maximum that grows with level; a feature you use changes nothing; carrying capacity; other speeds', () => {
  assert.deepEqual(ruleNumbers({ levels: lv('Sorcerer', 10), subclasses: { Sorcerer: 'Draconic Sorcery' } }, lib).hp, [{ n: 10, why: 'Draconic Sorcery: Draconic Resilience' }]);
  const g = ruleNumbers({ levels: [], species: 'Goliath' }, lib);
  assert.deepEqual(g.speed, [], 'Large Form is used, not always on');
  assert.equal(g.sizeUp, 1);
  assert.deepEqual(ruleNumbers({ levels: [], feats: [{ name: 'Athlete' }] }, lib).speeds, { Climb: { mult: 1, why: 'Feat: Athlete' } });
});

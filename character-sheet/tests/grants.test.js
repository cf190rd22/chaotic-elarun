import test from 'node:test';
import assert from 'node:assert/strict';
import { grantsFromText, featureGrants, withGrants } from '../lib/grants.js';
import { weaponProficient } from '../lib/equipment.js';

const W = ['Scimitar', 'Longsword'];
test('College of Swords: medium armor and the scimitar, from the subclass text', () => {
  const g = grantsFromText('When you join the College of Swords at 3rd level, you gain proficiency with medium armor and the scimitar.', { weaponNames: W });
  assert.deepEqual(g.armor, ['Medium armor']); assert.deepEqual(g.weapons, ['Scimitar']);
});
test('Skald, Assassin, Warrior of Mercy', () => {
  assert.deepEqual(grantsFromText('You gain proficiency with Martial weapons and training with Medium armor and Shields.').armor, ['Medium armor', 'Shields']);
  assert.deepEqual(grantsFromText('You gain a Disguise Kit and a Poisoner’s Kit, and you have proficiency with them.').tools, ['Disguise Kit', 'Poisoner’s Kit']);
  const m = grantsFromText('You gain proficiency in the Insight and Medicine skills and proficiency with the Herbalism Kit.');
  assert.deepEqual(m.skills, ['Insight', 'Medicine']); assert.deepEqual(m.tools, ['Herbalism Kit']);
});
test('choices, options and conditions give nothing', () => {
  for (const t of ['You have proficiency in the Insight, Perception, or Survival skill.', 'You gain proficiency with two martial weapons of your choice.',
    'While you wear this mask, you have proficiency with Martial weapons and training with Shields.',
    'You have dedicated yourself to one of the following sacred roles of your choice. Warden. Trained for battle, you gain proficiency with Martial weapons and training with Heavy armor.',
    'Beauty\tYou have proficiency in the Persuasion skill.']) {
    const g = grantsFromText(t, { weaponNames: W });
    assert.equal(g.armor.length + g.weapons.length + g.tools.length + g.skills.length, 0, t);
  }
});
test('a later level is not given early', () => {
  assert.equal(featureGrants([{ name: 'X', text: 'At 6th level, you gain proficiency with Martial weapons.', level: 3 }]).weapons.length, 0);
});
test('withGrants adds without removing or lowering expertise', () => {
  const p = withGrants({ weapons: ['Simple weapons'], skills: { Insight: 2 } }, { armor: ['Medium armor'], weapons: ['Scimitar'], tools: [], skills: ['Insight', 'Medicine'] });
  assert.deepEqual(p.weapons, ['Simple weapons', 'Scimitar']); assert.equal(p.skills.Insight, 2); assert.equal(p.skills.Medicine, 1);
});
test('weapon proficiency: melee/ranged and "don’t have the X or Y property"', () => {
  const S = { name: 'Scimitar', category: 'Martial', ranged: false, properties: ['Finesse', 'Light'] };
  const G = { name: 'Greatsword', category: 'Martial', ranged: false, properties: ['Heavy', 'Two-Handed'] };
  const L = { name: 'Longbow', category: 'Martial', ranged: true, properties: ['Heavy', 'Two-Handed'] };
  const blade = ['Melee Martial weapons that don’t have the Two-Handed or Heavy property'];
  assert.equal(weaponProficient(blade, S), true); assert.equal(weaponProficient(blade, G), false); assert.equal(weaponProficient(blade, L), false);
  assert.equal(weaponProficient(['Martial Ranged weapons'], S), false); assert.equal(weaponProficient(['Martial Ranged weapons'], L), true);
  assert.equal(weaponProficient(['Scimitar'], S), true);
});

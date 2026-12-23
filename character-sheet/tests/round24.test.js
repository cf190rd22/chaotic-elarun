import test from 'node:test';
import assert from 'node:assert/strict';
import { spellEffect } from '../lib/actions.js';

const shatter = { name: 'Shatter', fields: { Level: '2', Range: '60 feet' }, text: 'Each creature in a 10-foot-radius Sphere makes a Constitution saving throw, taking 3d8 Thunder damage on a failed save.' };

test('a spell with no numbers of your own keeps its own damage', () => {
  assert.deepEqual(spellEffect(shatter, 9, 4).effects.map((e) => [e.dice, e.type]), [['3d8', 'Thunder']]);
});

test("your own dice, type and an extra die replace and add to the spell's", () => {
  const e = { ...shatter, own: { dice: '4d8', type: 'Force', xDice: '1d6', xType: 'Psychic' } };
  assert.deepEqual(spellEffect(e, 9, 4).effects.map((x) => [x.dice, x.type]), [['4d8', 'Force'], ['1d6', 'Psychic']]);
});

test('only a type of your own changes the type, not the dice', () => {
  const e = { ...shatter, own: { type: 'Cold' } };
  assert.deepEqual(spellEffect(e, 9, 4).effects.map((x) => [x.dice, x.type]), [['3d8', 'Cold']]);
});

test('healing is left alone by damage of your own', () => {
  const cure = { name: 'Cure Wounds', fields: { Level: '1' }, text: 'A creature you touch regains a number of Hit Points equal to 2d8 plus your spellcasting ability modifier.', own: { dice: '1d6', type: 'Radiant' } };
  assert.deepEqual(spellEffect(cure, 9, 4).effects.map((x) => [x.dice, x.type]), [['2d8+4', 'heal'], ['1d6', 'Radiant']]);
});

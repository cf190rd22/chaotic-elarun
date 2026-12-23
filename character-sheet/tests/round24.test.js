import test from 'node:test';
import assert from 'node:assert/strict';
import { spellEffect, spellHit, ownNumbers, suggestOwnNumbers } from '../lib/actions.js';
import { bonusOf, isBonusFormula } from '../lib/formula.js';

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

const cast = { attack: 10, dc: 18 }, vars = { PROF: 4, WIS: 2, CHA: 5, LVL: 9 };
test('spell attack or save: read from the text unless you set it; additions are made of your own numbers', () => {
  assert.deepEqual(spellHit(shatter, cast, vars), { save: 'CON', dc: 18 });
  assert.deepEqual(spellHit({ ...shatter, own: { dcAdj: '+WIS' } }, cast, vars), { save: 'CON', dc: 20 });
  assert.deepEqual(spellHit({ ...shatter, own: { save: 'DEX' } }, cast, vars), { save: 'DEX', dc: 18 });
  assert.deepEqual(spellHit({ ...shatter, own: { hit: 'attack', hitAdj: '-PROF' } }, cast, vars), { attack: 6 });
  assert.equal(spellHit({ ...shatter, own: { hit: 'none' } }, cast), null);
});

test('additions: +DEX, +PROF, CHA+PROF read; plain numbers refused', () => {
  const v = { DEX: 3, PROF: 4, CHA: 5 };
  assert.equal(bonusOf('+DEX', v), 3); assert.equal(bonusOf('-PROF', v), -4); assert.equal(bonusOf('CHA+PROF', v), 9); assert.equal(bonusOf('', v), 0);
  assert.equal(isBonusFormula('+PROF', v), true); assert.equal(isBonusFormula('', v), true);
  assert.equal(isBonusFormula('2', v), false); assert.equal(isBonusFormula('+2', v), false); assert.equal(isBonusFormula('+FOO', v), false);
});

const breath = 'Each creature in that area must make a Dexterity saving throw (DC 8 plus your Constitution modifier and Proficiency Bonus). On a failed save, a creature takes 1d10 damage of the type determined by your Draconic Ancestry. You exhale in a 15-foot Cone or a 30-foot Line.';
test('a feature: Fill in from its text reads its save, DC, dice and area', () => {
  assert.deepEqual(suggestOwnNumbers(breath), { hit: 'save', save: 'DEX', dc: '8+CON+PROF', dice: '1d10', range: '15 ft cone' });
});
test("a feature's numbers are worked out from the character's own", () => {
  const v = { CON: 2, CHA: 4, DEX: 3, PROF: 4, LVL: 9, SPELLDC: 16, SPELLATK: 8 };
  assert.deepEqual(ownNumbers({ hit: 'save', save: 'DEX', dc: '8+CON+PROF', dice: '2d10', type: 'Fire', range: '15 ft cone' }, v),
    { range: '15 ft cone', hit: { save: 'DEX', dc: 14 }, effects: [{ dice: '2d10', type: 'Fire' }] });
  assert.deepEqual(ownNumbers({ hit: 'attack', atk: 'DEX+PROF', dice: '1d6', dmgAdd: '+CHA', type: 'Psychic' }, v),
    { hit: { attack: 7 }, effects: [{ dice: '1d6+4', type: 'Psychic' }] });
  assert.deepEqual(ownNumbers({ hit: 'save', save: 'WIS' }, v), { hit: { save: 'WIS', dc: 16 } });
});

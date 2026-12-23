import test from 'node:test';
import assert from 'node:assert/strict';
import { spellEffect, spellHit, ownNumbers, suggestOwnNumbers, featureNumbers, featureDie, dieNames } from '../lib/actions.js';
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

const breathFull = breath + ' This damage increases by 1d10 when you reach character levels 5 (2d10), 11 (3d10), and 17 (4d10).';
const red = [{ group: 'Draconic Ancestry', name: 'Red', text: 'Damage Type: Fire' }];
test('Breath Weapon fills itself in: DC from CON and PB, dice by character level, type from the ancestry you chose', () => {
  const at = (level, pb) => featureNumbers(breathFull, { level, chosen: red, vars: { CON: 2, PROF: pb } });
  assert.deepEqual(at(1, 2).hit, { save: 'DEX', dc: 12 });
  assert.equal(at(1, 2).effects[0].dice, '1d10'); assert.equal(at(5, 3).effects[0].dice, '2d10'); assert.equal(at(11, 4).effects[0].dice, '3d10'); assert.equal(at(17, 6).effects[0].dice, '4d10');
  assert.equal(at(9, 4).effects[0].type, 'Fire'); assert.equal(at(9, 4).range, '15 ft cone / 30 ft line');
  assert.equal(featureNumbers(breathFull, { level: 9, chosen: [], vars: {} }).effects[0].type, 'damage');
});
test('features left alone: damage added to a hit, damage you take, a number per something', () => {
  assert.equal(featureNumbers('Once per turn when you hit, you deal an extra 1d8 Radiant damage.', {}), null);
  assert.equal(featureNumbers('Each creature must make a Strength saving throw. On a failed save, the creature takes 1d8 Force damage per Pressure Point.', {}), null);
  assert.equal(featureNumbers('You take 2d12 Necrotic damage.', {}), null);
});
test('a feature: two damage types, and damage equal to dice plus your modifier or class level', () => {
  const two = featureNumbers('Each creature in the Sphere must make a Charisma saving throw. On a failed save, a creature takes 4d10 Necrotic damage, 4d10 Radiant damage, and has the Blinded condition.', {});
  assert.deepEqual(two.effects.map((e) => [e.dice, e.type]), [['4d10', 'Necrotic'], ['4d10', 'Radiant']]);
  const stomp = featureNumbers('Each creature must make a Dexterity saving throw (DC 8 plus your Strength modifier and Proficiency Bonus). On a failed save, a creature takes Bludgeoning damage equal to 3d6 plus your Strength modifier, and it has the Prone condition.', { vars: { STR: 4, PROF: 3 } });
  assert.deepEqual([stomp.hit.dc, stomp.effects[0].dice, stomp.effects[0].type], [15, '3d6+4', 'Bludgeoning']);
});

test('dice that grow: a class table column at your class level', () => {
  const rogue = { headers: ['Level', 'Proficiency Bonus', 'Class Features', 'Sneak Attack'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '', `${Math.ceil((i + 1) / 2)}d6`]) };
  assert.equal(featureDie({ name: 'Sneak Attack', text: 'deal an extra 1d6 damage' }, [rogue], 1), '1d6');
  assert.equal(featureDie({ name: 'Sneak Attack', text: '' }, [rogue], 9), '5d6');
  const bard = { headers: ['Level', 'Proficiency Bonus', 'Class Features', 'Bardic Die'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '', i + 1 >= 15 ? 'd12' : i + 1 >= 10 ? 'd10' : i + 1 >= 5 ? 'd8' : 'd6']) };
  assert.equal(featureDie({ name: 'Bardic Inspiration', text: '' }, [bard], 9), '1d8');
});
test('dice that grow: read from the text', () => {
  assert.equal(featureDie({ name: 'Arcane Shot', text: 'Your Arcane Shot Die is a d6. The die becomes a d8 at level 10, a d10 at level 15, and a d12 at level 18.' }, [], 15), '1d10');
  assert.equal(featureDie({ name: 'Divine Spark', text: 'roll 1d8 and add your Wisdom modifier. You roll an additional d8 when you reach Cleric levels 7 (2d8), 13 (3d8), and 18 (4d8).' }, [], 13), '3d8');
  assert.equal(featureDie({ name: 'Tailor', text: 'You have a d6. Your die increases at higher level. At 7th level it, becomes a d8; at 11th level it becomes a d10.' }, [], 1), '1d6');
  assert.equal(featureDie({ name: 'Plain', text: 'You gain a bonus.' }, [], 5), null);
  assert.deepEqual(dieNames('roll a Bardic Inspiration die and add it'), ['bardic inspiration']);
});

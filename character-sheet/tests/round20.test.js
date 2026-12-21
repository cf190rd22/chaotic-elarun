import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestMode } from '../lib/modetext.js';
import { modeAdjust, modeRefValue, isModeRef, modeNotes, setMode } from '../lib/actions.js';
import { rulesEffects } from '../lib/engine.js';

const pick = (s) => ({ eff: s.effects.map((e) => `${e.stat}=${e.value}`), adv: s.adv.map((a) => `${a.target}:${a.x}`) });

test('mode suggestions: Innate Sorcery, Bladesong, Rage, Reckless Attack, Blur (2024 wording)', () => {
  let s = suggestMode('As a Bonus Action, you can unleash that magic for 1 minute, during which you gain the following benefits:\nThe spell save DC of your Sorcerer spells increases by 1.\nYou have Advantage on the attack rolls of Sorcerer spells you cast.');
  assert.deepEqual(pick(s), { eff: ['saveDc:Sorcerer=1'], adv: ['spellAttack:adv'] });   // Sorcerer spells only
  assert.equal(s.adv[0].only, 'Sorcerer spells');
  assert.equal(s.lasts, '1 minute');
  s = suggestMode('Agility. You gain a bonus to your AC equal to your Intelligence modifier (minimum of +1), and your Speed increases by 10 feet. In addition, you have Advantage on Dexterity (Acrobatics) checks.\nFocus. When you make a Constitution saving throw to maintain Concentration, you can add your Intelligence modifier to the total.');
  assert.deepEqual(pick(s), { eff: ['ac=INT min 1', 'speed=10', 'conc=INT'], adv: ['skill:Acrobatics:adv'] });
  s = suggestMode('Damage Resistance. You have Resistance to Bludgeoning, Piercing, and Slashing damage.\nRage Damage. When you make an attack using Strength, you gain a bonus to the damage, as shown in the Rage Damage column of the Barbarian Features table.\nStrength Advantage. You have Advantage on Strength checks and Strength saving throws.\nNo Concentration or Spells. You can’t maintain Concentration, and you can’t cast spells.', { columns: { Barbarian: { 'Rage Damage': '+3' } } });
  assert.deepEqual(pick(s), { eff: ['damage=3'], adv: ['check:STR:adv', 'save:STR:adv'] });
  assert.deepEqual(s.resist, ['Bludgeoning', 'Piercing', 'Slashing']);
  assert.ok(s.notes.includes("Can't cast spells"));
  s = suggestMode('Doing so gives you Advantage on attack rolls using Strength until the start of your next turn, but attack rolls against you have Advantage during that time.');
  assert.deepEqual(pick(s).adv.sort(), ['against:adv', 'attack:adv']);
  assert.equal(s.duration, 'turn');
  assert.deepEqual(pick(suggestMode('Any creature has Disadvantage on attack rolls against you.')).adv, ['against:dis']);
  assert.deepEqual(pick(suggestMode('A shimmering field surrounds a creature, granting it a +2 bonus to AC for the duration.')).eff, ['ac=2']);
  // Allies' benefits are not yours.
  assert.deepEqual(pick(suggestMode('While your Rage is active, your allies have Advantage on attack rolls against any enemy of yours.')).adv, []);
});

test('mode values from the sheet: ability modifiers and PB', () => {
  assert.ok(isModeRef('INT') && isModeRef('-PB') && isModeRef('INT min 1') && !isModeRef('1d8') && !isModeRef('2'));
  assert.equal(modeRefValue('INT', { mods: { INT: 4 } }), 4);
  assert.equal(modeRefValue('INT min 1', { mods: { INT: -1 } }), 1);
  assert.equal(modeRefValue('-PB', { pb: 3 }), -3);
  let c = { play: { activeModes: ['k'] } };
  c = setMode(c, 'k', { label: 'Bladesong', effects: [{ stat: 'ac', value: 'INT min 1' }, { stat: 'conc', value: 'INT' }], resist: ['Fire'], notes: 'Lasts 1 minute' }).character;
  c.play.activeModes = ['k'];
  assert.deepEqual(modeAdjust(c, { mods: { INT: 3 }, pb: 2 }), { ac: 3, conc: 3 });
  assert.deepEqual(modeNotes(c), ['Bladesong: Resistance to Fire damage.', 'Bladesong: Lasts 1 minute']);
});

test('mode Advantage on spell attacks, Concentration and attacks against you', () => {
  const fx = rulesEffects({}, {}, [{ target: 'spellAttack', x: 'adv', why: 'Innate Sorcery' }, { target: 'conc', x: 'adv', why: 'War Caster' }, { target: 'against', x: 'adv', why: 'Reckless' }]);
  assert.equal(fx.spellAttack.x, 'adv');
  assert.equal(fx.attack, null);   // weapon attacks are not changed
  assert.equal(fx.conc.x, 'adv');
  assert.ok(fx.notes.some((n) => /attack rolls against you have Advantage/.test(n)));
});

test('"only for" on Advantage: a class\'s spell attacks get it alone; others keep the flag in the reason', () => {
  const fx = rulesEffects({}, {}, [{ target: 'spellAttack', x: 'adv', why: 'Innate Sorcery (Sorcerer spells only)', only: 'Sorcerer spells' }, { target: 'attack', x: 'adv', why: 'Reckless Attack (Strength attacks only)', only: 'Strength attacks' }]);
  assert.equal(fx.spellAttackBy.Sorcerer.x, 'adv');
  assert.equal(fx.spellAttack.x, 'adv');   // from Reckless (all attacks), not from Innate Sorcery
  assert.deepEqual(fx.spellAttack.why, ['Reckless Attack (Strength attacks only)']);
  const fx2 = rulesEffects({}, {}, [{ target: 'spellAttack', x: 'adv', why: 'Innate Sorcery', only: 'Sorcerer spells' }]);
  assert.equal(fx2.spellAttack, null);     // Elf spells: no Advantage
  assert.equal(fx2.spellAttackBy.Sorcerer.x, 'adv');
  assert.equal(suggestMode('Doing so gives you Advantage on attack rolls using Strength until the start of your next turn.').adv[0].only, 'Strength attacks');
});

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
  assert.equal(fx.spellAttack, null);       // neither: Reckless is Strength attacks, Innate Sorcery Sorcerer spells
  assert.equal(fx.attack, null);
  assert.deepEqual(fx.attackLists.by.STR.map(([x]) => x), ['adv']);
  const fx2 = rulesEffects({}, {}, [{ target: 'spellAttack', x: 'adv', why: 'Innate Sorcery', only: 'Sorcerer spells' }]);
  assert.equal(fx2.spellAttack, null);     // Elf spells: no Advantage
  assert.equal(fx2.spellAttackBy.Sorcerer.x, 'adv');
  assert.equal(suggestMode('Doing so gives you Advantage on attack rolls using Strength until the start of your next turn.').adv[0].only, 'Strength attacks');
});

import { weaponAttacks } from '../lib/equipment.js';
import { onlyKey } from '../lib/actions.js';
test('"only for" Strength attacks: each weapon by the ability it uses (Rage Damage not on a Dexterity rapier)', () => {
  assert.equal(onlyKey('Strength attacks'), 'STR'); assert.equal(onlyKey('melee attacks'), 'melee'); assert.equal(onlyKey('Sorcerer spells'), 'cls:Sorcerer'); assert.equal(onlyKey('when raging'), null);
  const w = (id, name, rec) => ({ kind: 'weapon', item: { id, name, equipped: true, proficient: true }, bonus: 0, rec: { name, category: 'Martial', damage: '1d8', damageType: 'Slashing', properties: [], ...rec } });
  const resolved = [w('a', 'Longsword', {}), w('b', 'Rapier', { finesse: true }), w('c', 'Longbow', { ranged: true, range: '150/600' })];
  const at = weaponAttacks({}, {}, { mods: { STR: 3, DEX: 4 }, pb: 2, resolved, adj: { damageBy: { STR: 2 }, attackBy: { melee: 1 } } });
  const by = Object.fromEntries(at.map((a) => [a.name, a]));
  assert.equal(by.Longsword.flat, 5);   // STR 3 + Rage 2
  assert.equal(by.Rapier.flat, 4);      // DEX 4, no Rage
  assert.equal(by['Unarmed Strike'].flat, 6);   // 1 + STR 3 + Rage 2
  assert.equal(by.Longsword.attack, 6); assert.equal(by.Longbow.attack, 6);   // melee +1 only on the sword (3+2+1); bow 4+2
  assert.equal(by.Rapier.ability, 'DEX'); assert.equal(by.Longbow.ranged, true);
});

test('Advantage on Strength checks: plain Strength checks too, not only Athletics', () => {
  const fx = rulesEffects({}, {}, [{ target: 'check:STR', x: 'adv', why: 'Rage' }]);
  assert.equal(fx.marks['check:STR'].x, 'adv');
  assert.equal(fx.marks['skill:Athletics'].x, 'adv');
  assert.equal(fx.marks['skill:Acrobatics'], undefined);
  const p = rulesEffects({ play: { conditions: ['Poisoned'] } }, {}, []);
  assert.equal(p.marks['check:WIS'].x, 'dis');
});

import { clearOption } from '../lib/build.js';
test('changing an option removes the old pick even when it was kept under another heading', () => {
  const lib = { find: () => null };
  const c = { levels: [{ cls: 'Druid', choices: { 'Primal Order': ['Magician'] } }], spells: [{ name: 'Guidance', from: 'Magician' }],
    custom: { features: [{ name: 'Magician', group: 'Druid', text: 'a bonus to your Intelligence (Arcana or Nature) checks. The bonus equals your Wisdom modifier' }, { name: 'Lvl 1: Primal Order: Magician', group: 'Class features', text: '' }, { name: 'Alert', group: 'Feat', text: '' }] } };
  const n = clearOption(c, lib, 'Primal Order', ['Magician', 'Warden']);
  assert.deepEqual(n.custom.features.map((f) => f.name), ['Alert']);
  assert.deepEqual(n.spells, []);
  assert.equal(n.levels[0].choices['Primal Order'], undefined);
  assert.deepEqual(clearOption(c, lib, 'Primal Order').custom.features.length, 3);   // without names: only its own heading
});

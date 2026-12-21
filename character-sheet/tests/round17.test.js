import test from 'node:test';
import assert from 'node:assert/strict';
import { readDamageBonuses, spellDamageBonus, chosenDamage } from '../lib/bonuses.js';
import { spellEffect, modeAdjust, modeMarks, modeEffects, modeNowText } from '../lib/actions.js';
import { rulesEffects } from '../lib/engine.js';

const BURST = { name: 'Sorcerous Burst', fields: { Level: 'Cantrip' }, text: 'You cast sorcerous energy at one creature or object within range. Make a ranged attack roll against the target. On a hit, the target takes 1d8 damage of a type you choose: Acid, Cold, Fire, Lightning, Poison, Psychic, or Thunder.' };

test('a spell whose damage type you choose shows its dice with a pick, then the picked type', () => {
  assert.deepEqual(chosenDamage(BURST.text)[0].types, ['Acid', 'Cold', 'Fire', 'Lightning', 'Poison', 'Psychic', 'Thunder']);
  const e = spellEffect(BURST, 1, 4).effects[0];
  assert.equal(e.dice, '1d8'); assert.equal(e.pick.type, null); assert.equal(e.pick.types.length, 7);
  const p = spellEffect(BURST, 1, 4, null, { 'Sorcerous Burst': 'Fire' }).effects[0];
  assert.equal(p.type, 'Fire'); assert.equal(p.pick.type, 'Fire');
});

test('Elemental Affinity on a chosen-type spell: a maybe until the type is picked, then added', () => {
  const EA = 'Choose one of those types: Acid, Cold, Fire, Lightning, or Poison.\nYou have Resistance to that damage type, and when you cast a spell that deals damage of that type, you can add your Charisma modifier to one damage roll of that spell.';
  const D = { dmgBonus: readDamageBonuses([{ name: 'Elemental Affinity', text: EA, picked: ['Fire'] }]), mods: { CHA: 3 }, classes: [{ cls: 'Sorcerer' }] };
  const bon = spellDamageBonus(D, { name: 'Sorcerous Burst', from: 'Sorcerer', level: 0 }, BURST);
  assert.ok(bon);
  assert.ok(spellEffect(BURST, 1, 3, bon).effects[0].maybe?.length);
  assert.equal(spellEffect(BURST, 1, 3, bon, { 'Sorcerous Burst': 'Fire' }).effects[0].dice, '1d8+3');
  assert.equal(spellEffect(BURST, 1, 3, bon, { 'Sorcerous Burst': 'Cold' }).effects[0].dice, '1d8');
});

const withModes = (modes, on, values = {}) => ({ actionPrefs: { modes }, play: { activeModes: on, modeValues: values } });

test('a mode can change any number, and the old AC / attack fields still work', () => {
  const c = withModes({
    rage: { label: 'Rage', effects: [{ stat: 'damage', value: 2 }], adv: [{ target: 'check:STR', x: 'adv' }, { target: 'save:STR', x: 'adv' }] },
    innate: { label: 'Innate Sorcery', effects: [{ stat: 'saveDc', value: 1 }, { stat: 'save:CON', value: 1 }, { stat: 'check:DEX', value: 1 }, { stat: 'passive:Perception', value: 5 }] },
    old: { label: 'Old', ac: 2, attack: 1 },
    flourish: { label: 'Flourish', effects: [{ stat: 'ac', value: '1d8' }] },
  }, ['rage', 'innate', 'old', 'flourish'], { flourish: { e0: 5 } });
  const a = modeAdjust(c);
  assert.equal(a.damage, 2); assert.equal(a.saveDc, 1); assert.equal(a.saves.CON, 1);
  assert.equal(a.ac, 7); assert.equal(a.attack, 1); assert.equal(a.spellAttack, 1);
  assert.equal(a.skills.Stealth, 1); assert.equal(a.skills.Athletics, undefined); assert.equal(a.initiative, 1);
  assert.equal(a.passives.Perception, 5);
  assert.deepEqual(modeEffects({ ac: 2 }).map((e) => e.id), ['ac']);
  assert.equal(modeNowText(c.actionPrefs.modes.flourish, { e0: 5 }), 'AC +5');
  // Advantage marks reach saves and the skills of that ability.
  const fx = rulesEffects({ play: {} }, {}, modeMarks(c));
  assert.equal(fx.marks['save:STR'].x, 'adv'); assert.equal(fx.marks['skill:Athletics'].x, 'adv');
  assert.equal(fx.marks['skill:Stealth'], undefined);
  // Advantage from a mode and Disadvantage from armour cancel out.
  const fx2 = rulesEffects({ play: {} }, { stealthDis: 'Chain Mail' }, [{ target: 'skill:Stealth', x: 'adv', why: 'Mode' }]);
  assert.equal(fx2.marks['skill:Stealth'].x, 'none');
  assert.equal(rulesEffects({ play: {} }, {}, [{ target: 'attack', x: 'adv', why: 'Reckless' }]).attack.x, 'adv');
});

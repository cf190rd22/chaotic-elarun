import test from 'node:test';
import assert from 'node:assert/strict';
import { readDamageBonuses, spellDamageBonus } from '../lib/bonuses.js';
import { spellEffect } from '../lib/actions.js';
import { renderDesc } from '../lib/richtext.js';

const FURY = 'The might of the elements flows through you. You gain one of the following options of your choice.\nPotent Spellcasting\nAdd your Wisdom modifier to the damage you deal with any Druid cantrip.\nPrimal Strike\nOnce on each of your turns when you hit a creature with an attack roll using a weapon or a Beast form’s attack in Wild Shape, you can cause the target to take an extra 1d8 Cold, Fire, Lightning, or Thunder damage (choose when you hit).';
const d = (bon) => ({ dmgBonus: bon, mods: { WIS: 4, INT: 3, CHA: 2 }, classes: [{ cls: 'Druid', subclass: 'Circle of the Land' }, { cls: 'Wizard', subclass: 'Evoker' }] });
const thorn = { fields: { Level: 'Cantrip', School: 'Transmutation' }, text: 'Make a melee spell attack. On a hit, the target takes 1d6 Piercing damage.' };

test('a choice feature gives nothing until an option is picked; Potent Spellcasting then adds Wisdom to Druid cantrips', () => {
  assert.deepEqual(readDamageBonuses([{ name: 'Elemental Fury', text: FURY }]), { spell: [], weapon: [] });
  const bon = readDamageBonuses([{ name: 'Elemental Fury', text: FURY }, { name: 'Potent Spellcasting', text: 'Add your Wisdom modifier to the damage you deal with any Druid cantrip.', option: true }]);
  assert.equal(bon.spell.length, 1);
  const D = d(bon);
  assert.equal(spellDamageBonus(D, { name: 'Thorn Whip', from: 'Druid', level: 0 }, thorn).label, 'Potent Spellcasting +4');
  // A subclass's spell counts as the class's; a feat's (Magic Initiate) doesn't; a levelled spell doesn't.
  assert.equal(spellDamageBonus(D, { name: 'Ray of Frost', from: 'Circle of the Land', level: 0 }, thorn).value, 4);
  assert.equal(spellDamageBonus(D, { name: 'Fire Bolt', from: 'Magic Initiate (Wizard)', level: 0 }, thorn), null);
  assert.equal(spellDamageBonus(D, { name: 'Moonbeam', from: 'Druid', level: 2 }, thorn), null);
  const eff = spellEffect(thorn, 9, 4, spellDamageBonus(D, { name: 'Thorn Whip', from: 'Druid', level: 0 }, thorn));
  assert.equal(eff.effects[0].dice, '1d6+4');
});

test('Primal Strike adds weapon dice, and Improved Elemental Fury raises them', () => {
  const pick = { name: 'Primal Strike', text: FURY.split('\n').slice(4).join('\n'), option: true };
  const bon = readDamageBonuses([pick]);
  assert.deepEqual(bon.weapon, [{ source: 'Primal Strike', dice: '1d8', type: 'Cold, Fire, Lightning, or Thunder' }]);
  const up = readDamageBonuses([pick, { name: 'Improved Elemental Fury', text: 'The option you chose for Elemental Fury grows more powerful, as detailed below.\nPrimal Strike. The extra damage of your Primal Strike increases to 2d8.' }]);
  assert.equal(up.weapon[0].dice, '2d8');
});

test('Empowered Evocation, Radiant Soul and Agonizing Blast', () => {
  const bon = readDamageBonuses([
    { name: 'Empowered Evocation', text: 'Whenever you cast a Wizard spell from the Evocation school, you can add your Intelligence modifier to one damage roll of that spell.' },
    { name: 'Radiant Soul', text: 'Once per turn, when a spell you cast deals Radiant or Fire damage, you can add your Charisma modifier to that spell’s damage against one of the spell’s targets.' },
    { name: 'Agonizing Blast (Eldritch Blast)', text: 'Choose one of your known Warlock cantrips that deals damage. You can add your Charisma modifier to that spell’s damage rolls.', option: true },
  ]);
  const D = d(bon);
  const fireball = { fields: { Level: '3', School: 'Evocation' }, text: 'Each creature takes 8d6 Fire damage.' };
  assert.equal(spellDamageBonus(D, { name: 'Fireball', from: 'Wizard', level: 3 }, fireball).value, 3 + 2);   // Evocation + Fire
  assert.deepEqual(spellDamageBonus(D, { name: 'Eldritch Blast', from: 'Warlock', level: 0 }, { fields: { Level: 'Cantrip', School: 'Evocation' } }).label, 'Agonizing Blast +2');
  // Only from a chosen invocation: the same words inside a class feature's list of invocations give nothing.
  assert.equal(readDamageBonuses([{ name: 'Eldritch Invocations', text: 'Agonizing Blast\nChoose one of your known Warlock cantrips that deals damage. You can add your Charisma modifier to that spell’s damage rolls.' }]).spell.length, 0);
});

test('an option name on its own line is a heading, and the chosen one is marked', () => {
  const html = renderDesc('You have dedicated yourself to one of the following sacred roles of your choice.\nMagician\nYou know one extra cantrip from the Druid spell list. In addition, you gain a bonus.\nWarden\nTrained for battle, you gain proficiency with Martial weapons and training with Medium armor.', { chosen: ['Warden'] });
  assert.match(html, /<summary>Magician<\/summary>/);
  assert.match(html, /class="opt-chosen"><summary>Warden <span class="opt-tag">✓ Your choice/);
  assert.match(html, /^<p class="fd-intro">You have dedicated/);
});

test('Elemental Affinity: a maybe on each listed type until chosen, then only the chosen type counts', async () => {
  const { listChoice } = await import('../lib/levelup.js');
  const EA = 'Your draconic magic has an affinity with a damage type associated with dragons. Choose one of those types: Acid, Cold, Fire, Lightning, or Poison.\nYou have Resistance to that damage type, and when you cast a spell that deals damage of that type, you can add your Charisma modifier to one damage roll of that spell.';
  assert.deepEqual(listChoice(EA).options.map((o) => o.name), ['Acid', 'Cold', 'Fire', 'Lightning', 'Poison']);
  assert.equal(listChoice('When you finish a Long Rest, choose one of the following damage types: Acid, Cold, or Fire.'), null);
  const fireball = { fields: { Level: '3', School: 'Evocation' }, text: 'Each creature takes 8d6 Fire damage.' };
  const sp = { name: 'Fireball', from: 'Sorcerer', level: 3 };
  const D0 = d(readDamageBonuses([{ name: 'Elemental Affinity', text: EA, picked: [] }]));
  const b0 = spellDamageBonus(D0, sp, fireball);
  assert.equal(b0.value, 0); assert.equal(b0.parts[0].maybe, true);
  const e0 = spellEffect(fireball, 9, 2, b0).effects[0];
  assert.equal(e0.dice, '8d6'); assert.deepEqual(e0.maybe.map((m) => [m.value, m.source, m.type]), [[2, 'Elemental Affinity', 'Fire']]);
  const D1 = d(readDamageBonuses([{ name: 'Elemental Affinity', text: EA, picked: ['Fire'] }]));
  assert.equal(spellEffect(fireball, 9, 2, spellDamageBonus(D1, sp, fireball)).effects[0].dice, '8d6+2');
  const D2 = d(readDamageBonuses([{ name: 'Elemental Affinity', text: EA, picked: ['Cold'] }]));
  assert.equal(spellDamageBonus(D2, sp, fireball), null);
});

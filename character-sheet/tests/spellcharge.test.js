import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter, addLevel } from '../lib/character.js';
import { derive } from '../lib/engine.js';
import * as P from '../lib/play.js';

const lib = createLibrary({ entries: [...entries,
  { id: 'sp1', type: 'spell', name: 'Glow Ward', source: 'Test Book', fields: { Level: '1', Duration: '1 minute', Classes: 'Singer' }, sections: [], text: '' },
] });
const make = (spell) => {
  let c = newCharacter({ name: 'S' }); c.abilities.base.CHA = 16; for (let i = 0; i < 3; i++) c = addLevel(c, lib, 'Singer').character;
  c.trackers = [...(c.trackers || []), { key: 'lute', label: 'Lute charges', type: 'boxes', max: 2, reset: 'long' }];
  c.spells = [{ name: 'Glow Ward', from: 'Lute', origin: 'item', prepared: true, always: true, ...spell }];
  return c;
};
const left = (c) => derive(c, lib).trackers.find((t) => t.key === 'lute').left;

test('a single-use item spell that also spends a charge: both are spent', () => {
  const c = make({ single: { used: false, reset: 'long' }, charge: { key: 'lute', n: 1 } });
  const r = P.castSpell(c, lib, 0, { single: true });
  assert.ok(!r.events.some((e) => e.type === 'blocked'), JSON.stringify(r.events));
  assert.equal(r.character.spells[0].single.used, true);
  assert.equal(left(r.character), 1);
});

test('no charges left: the cast is blocked and its single use is kept', () => {
  let c = make({ single: { used: false, reset: 'long' }, charge: { key: 'lute', n: 2 } });
  c = P.useTracker(c, lib, 'lute', 1).character;
  const r = P.castSpell(c, lib, 0, { single: true });
  assert.ok(r.events.some((e) => e.type === 'blocked' && /Lute charges/.test(e.reason)));
  assert.equal(r.character.spells[0].single.used, false);
  assert.equal(left(r.character), 1);
});

test('without a charge link nothing changes: only the single use is spent', () => {
  const c = make({ single: { used: false, reset: 'long' } });
  const r = P.castSpell(c, lib, 0, { single: true });
  assert.equal(r.character.spells[0].single.used, true);
  assert.equal(left(r.character), 2);
});

/* What the item's own text says, read by the sheet ("Glow Ward (2nd) (1 Charge)", "until the next dawn"). */
import { characterSpells, itemSpellRule } from '../lib/spells.js';
const lib2 = createLibrary({ entries: [...entries,
  { id: 'sp1', type: 'spell', name: 'Glow Ward', source: 'Test Book', fields: { Level: '1', Duration: '1 minute', Classes: 'Singer' }, sections: [], text: '' },
  { id: 'sp2', type: 'spell', name: 'Dim Veil', source: 'Test Book', fields: { Level: '2', Duration: '1 minute' }, sections: [], text: '' },
] });
const withItem = (spells, desc) => {
  let c = newCharacter({ name: 'S' }); c.abilities.base.CHA = 16; for (let i = 0; i < 3; i++) c = addLevel(c, lib2, 'Singer').character;
  c.inventory = [{ id: 'i1', name: 'Test Cittern', desc, chargesKey: 'cit', equipped: true }];
  c.trackers = [...(c.trackers || []), { key: 'cit', label: 'Test Cittern Charges', type: 'boxes', max: 7, reset: 'long', item: 'i1' }];
  c.spells = spells.map((name) => ({ name, from: 'Test Cittern', prepared: true, always: false }));
  return c;
};
const TEXT = "7 Charges\nGlow Ward (2nd) (1 Charge), \nDim Veil(2nd) (2 Charges)\n\nOnce the Test Cittern has been used to cast a spell, it can’t be used to cast that spell again until the next dawn.";

test('the item text gives the level, the charges and once per dawn', () => {
  const c = withItem(['Glow Ward', 'Dim Veil'], TEXT);
  const r = itemSpellRule(c, lib2, c.spells[0]);
  assert.deepEqual([r.level, r.charges, r.once, r.key], [2, 1, true, 'cit']);
  assert.equal(itemSpellRule(c, lib2, c.spells[1]).charges, 2);   // "Dim Veil(2nd)": no space before the bracket
  const sp = characterSpells(c, lib2).find((s) => s.name === 'Glow Ward');
  assert.equal(sp.fixedLevel, 2); assert.deepEqual([sp.charge.key, sp.charge.n], ['cit', 1]); assert.equal(sp.single.used, false);
});

test('casting it: once per dawn and a charge, at the item’s level, then blocked', () => {
  const c = withItem(['Glow Ward'], TEXT), i = 0;
  const r = P.castSpell(c, lib2, i, { single: true });
  assert.ok(!r.events.some((e) => e.type === 'blocked'), JSON.stringify(r.events));
  assert.equal(r.events.find((e) => e.type === 'cast').level, 2);
  assert.equal(r.character.spells[0].single.used, true);
  assert.equal(derive(r.character, lib2).trackers.find((t) => t.key === 'cit').left, 6);
  assert.ok(P.castSpell(r.character, lib2, i, { single: true }).events.some((e) => e.type === 'blocked'));
});

test('a cost set to none in Edit stays none; an item without that text changes nothing', () => {
  const c = withItem(['Glow Ward'], TEXT); c.spells[0].charge = null; c.spells[0].single = null;
  const sp = characterSpells(c, lib2)[0];
  assert.equal(sp.charge, null); assert.equal(sp.single, null); assert.equal(sp.fixedLevel, 2);
  const plain = withItem(['Glow Ward'], 'A fine instrument.');
  const p2 = characterSpells(plain, lib2)[0];
  assert.equal(p2.fixedLevel, undefined); assert.equal(p2.charge, undefined); assert.equal(p2.single, undefined);
});

test('charges alone (no once per dawn): cast from the item on its charges', () => {
  const c = withItem(['Glow Ward'], '7 Charges\nGlow Ward (1st) (1 Charge)');
  const r = P.castSpell(c, lib2, 0, { item: true });
  assert.ok(!r.events.some((e) => e.type === 'blocked'), JSON.stringify(r.events));
  assert.equal(derive(r.character, lib2).trackers.find((t) => t.key === 'cit').left, 6);
});

// v167: what an item's own text says, in the wordings found in the DM database.
import { itemSpellText, itemOwnText } from '../lib/spells.js';
const IOTB = 'You can play the instrument to cast one of its spells. Once the instrument has been used to cast a spell, it can’t be used to cast that spell again until the next dawn.\nInstruments of the Bards\nInstrument\tRarity\tSpells\nAll\t—\tFly, Invisibility, Levitate, Protection from Evil and Good, plus the spells listed for the particular instrument\nAnstruth harp\tVery Rare\tCure Wounds (level 5), Ice Storm, Wall of Thorns\nCanaith mandolin\tRare\tCure Wounds (level 3), Dispel Magic\nMac-Fuirmidh cittern\tUncommon\tBarkskin, Cure Wounds, Fog Cloud\nOllamh harp\tLegendary\tConfusion, Control Weather, Fire Storm';
test('item text: an instrument reads only its own row (the Cittern is not the Anstruth harp)', () => {
  const cit = itemOwnText(IOTB, 'Mac-Fuirmidh Cittern', 'Instrument of the Bards');
  assert.equal(itemSpellText(cit, 'Cure Wounds').level, null);
  assert.equal(itemSpellText(cit, 'Cure Wounds').once, true);
  assert.equal(itemSpellText(itemOwnText(IOTB, 'Canaith Mandolin', 'Instrument of the Bards'), 'Cure Wounds').level, 3);
  assert.equal(itemSpellText(itemOwnText(IOTB, 'Anstruth Harp', 'Instrument of the Bards'), 'Cure Wounds').level, 5);
  assert.match(cit, /Fly, Invisibility/);   // the row for every instrument stays
});
test('item text: charge cost tables, level versions and longer names', () => {
  const t = 'The table indicates how many charges you must expend to cast the spell. Spell Charge Cost Cone of Cold 5 Fireball (level 5 version) 5 Levitate 2 Magic Missile 1 Regaining Charges.';
  assert.deepEqual([itemSpellText(t, 'Fireball').level, itemSpellText(t, 'Fireball').charges], [5, 5]);
  assert.equal(itemSpellText(t, 'Levitate').charges, 2);
  const orb = 'Spell Charge Cost Cure Wounds (level 9 version) 4 Daylight 1 Death Ward 2 Detect Magic 0';
  assert.deepEqual([itemSpellText(orb, 'Cure Wounds').level, itemSpellText(orb, 'Cure Wounds').charges], [9, 4]);   // "4 Daylight" is not "4 days"
  assert.equal(itemSpellText(orb, 'Detect Magic').charges, 0);
  const ng = 'Spell Charge Cost Calm Emotions 1 Delayed Blast Fireball 6 Slow 2';
  assert.equal(itemSpellText(ng, 'Fireball', '', ['Delayed Blast Fireball']).charges, null);
});
test('item text: charges per level, wands and the like', () => {
  const wand = 'This wand has 7 charges. While holding it, you can expend no more than 3 charges to cast Fireball (save DC 15) from it. For 1 charge, you cast the level 3 version of the spell. You can increase the spell’s level by 1 for each additional charge you expend.';
  assert.deepEqual(itemSpellText(wand, 'Fireball').perLevel, { from: 3, base: 1, max: 5 });
  const staff = 'This staff has 10 charges. The table indicates how many charges you must expend to cast the spell. Spell Charge Cost Cure Wounds 1 charge per spell level (maximum 4 for a level 4 spell) Lesser Restoration 2';
  assert.deepEqual(itemSpellText(staff, 'Cure Wounds', '', ['Mass Cure Wounds']).perLevel, { per: 1, max: 4 });
  const glass = 'The hourglass has 3 charges and regains 1d3 expended charges daily at dusk. While holding it, you can expend 1 or more of the glass’s charges to turn it over and cast the sleep spell from it. For 1 charge, you cast the 3rd-level version of the spell. You can increase the spell slot level by one for each additional charge you expend.';
  assert.deepEqual(itemSpellText(glass, 'Sleep').perLevel, { from: 3, base: 1, max: 5 });
  const harp = 'The bow has 10 charges. While holding the bow, you can expend no more than 5 charges to cast either the Magic Missile or Thunderwave spell from it, using your spell save DC; the spell’s level is equal to the number of expended charges.';
  assert.deepEqual(itemSpellText(harp, 'Thunderwave').perLevel, { per: 1, max: 5 });
});
test('item text: expend wordings and once per dawn', () => {
  assert.equal(itemSpellText('The rod has 5 charges. You can cast one of the following spells from it: Heal (expends 1 charge) or Resurrection (expends 5 charges).', 'Resurrection').charges, 5);
  assert.equal(itemSpellText('The cube has 3 charges. As a Magic action, you can expend 1 of the cube’s charges to cast one of the following spells using the cube.', 'Gate').charges, 1);
  assert.equal(itemSpellText('You can expend 1 charge as a Bonus Action to cast either Invisibility (targeting only yourself) or Sleep from it.', 'Sleep').charges, 1);
  assert.equal(itemSpellText('you can expend 1 or more charges to cast Fire Shield (2 charges, warm shield only) or Hellish Rebuke (1 charge, save DC 16) from it.', 'Fire Shield').charges, 2);
  const luck = 'Once used, this property can’t be used again until the next dawn. Wish. The weapon has 1d3 charges. While holding it, you can expend 1 charge and cast Wish from it. Once used, this property can’t be used again until the next dawn.';
  assert.deepEqual([itemSpellText(luck, 'Wish').charges, itemSpellText(luck, 'Wish').once], [1, true]);
  assert.equal(itemSpellText('you can cast the Control Water spell (“flood” or “part water” only) from it. The spell ends early if you are no longer holding the staff. Once the staff is used to cast this spell, it can’t do so again until the next dawn.', 'Control Water').once, true);
  // Another property's once per dawn doesn't make every spell once per dawn.
  const staffT = 'Spells. While holding the staff, you can cast Burning Hands from it. Fiery Burst. As a Magic action you release fire. Once used, this property can’t be used again until the next dawn.';
  assert.equal(itemSpellText(staffT, 'Burning Hands').once, false);
});
test('item spells with a choice of level: the cast pays that many charges', () => {
  let c = newCharacter({ name: 'Staffy' });
  c = addLevel(c, lib, 'Singer');
  c = { ...c, inventory: [{ id: 'st', name: 'Staff of Mending', qty: 1, equipped: true, desc: 'This staff has 10 charges. Spell Charge Cost Glow Ward 1 charge per spell level (maximum 4 for a level 4 spell)', chargesKey: 'item:st' }],
    trackers: [...(c.trackers || []), { key: 'item:st', label: 'Staff of Mending: charges', max: 10, reset: 'dawn', item: 'st' }],
    spells: [{ name: 'Glow Ward', from: 'Staff of Mending' }] };
  const s = P.castSpell(c, lib, 0, { item: true, at: 3 });
  assert.equal(s.events.find((e) => e.type === 'cast')?.level, 3);
  const d = derive(s.character, lib); assert.equal(d.trackers.find((t) => t.key === 'item:st').left, 7);
  const big = P.castSpell(s.character, lib, 0, { item: true, at: 4 });
  assert.equal(big.events.find((e) => e.type === 'cast')?.level, 4);
  assert.equal(derive(big.character, lib).trackers.find((t) => t.key === 'item:st').left, 3);
  assert.equal(P.castSpell(big.character, lib, 0, { item: true, at: 4 }).events[0].type, 'blocked');   // 3 left, needs 4
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { derive } from '../lib/engine.js';
import * as Q from '../lib/equipment.js';
import * as I from '../lib/inventory.js';
import * as L from '../lib/levelup.js';
import * as B from '../lib/build.js';
import { newCharacter } from '../lib/character.js';
import { migrateOldCharacter } from '../lib/migrate-old.js';

/* Made-up equipment chapters in the DM database's shape: tab tables under ### headings. */
const T = '\t';
const eq = [
  { id: 'o-w', type: 'other', name: 'Weapons', source: 'Test Book', sections: [], fields: {}, text: [
    'Intro text.', '##Weapons', '###Simple Melee Weapons', ['Name', 'Damage', 'Properties', 'Mastery', 'Weight', 'Cost'].join(T),
    ['Dagger', '1d4 Piercing', 'Finesse, Light, Thrown (Range 20/60)', 'Nick', '1 lb.', '2 GP'].join(T),
    ['Club', '1d4 Bludgeoning', 'Light', 'Slow', '2 lb.', '1 SP'].join(T),
    '###Martial Melee Weapons', ['Name', 'Damage', 'Properties', 'Mastery', 'Weight', 'Cost'].join(T),
    ['Longsword', '1d8 Slashing', 'Versatile (1d10)', 'Sap', '3 lb.', '15 GP'].join(T),
    ['Greatsword', '2d6 Slashing', 'Heavy, Two-Handed', 'Graze', '6 lb.', '50 GP'].join(T),
    '###Martial Ranged Weapons', ['Name', 'Damage', 'Properties', 'Mastery', 'Weight', 'Cost'].join(T),
    ['Longbow', '1d8 Piercing', 'Ammunition (Range 150/600; Arrow), Heavy, Two-Handed', 'Slow', '2 lb.', '50 GP'].join(T),
  ].join('\n') },
  { id: 'o-a', type: 'other', name: 'Armor', source: 'Test Book', sections: [], fields: {}, text: [
    '##Armor', '###Light Armor (1 Minute to Don or Doff)', ['Armor', 'Armor Class (AC)', 'Strength', 'Stealth', 'Weight', 'Cost'].join(T),
    ['Leather Armor', '11 + Dex modifier', '—', '—', '10 lb.', '10 GP'].join(T),
    '###Medium Armor (5 Minutes to Don and 1 Minute to Doff)', ['Armor', 'Armor Class (AC)', 'Strength', 'Stealth', 'Weight', 'Cost'].join(T),
    ['Chain Shirt', '13 + Dex modifier (max 2)', '—', '—', '20 lb.', '50 GP'].join(T),
    '###Heavy Armor (10 Minutes to Don and 5 Minutes to Doff)', ['Armor', 'Armor Class (AC)', 'Strength', 'Stealth', 'Weight', 'Cost'].join(T),
    ['Chain Mail', '16', 'Str 13', 'Disadvantage', '55 lb.', '75 GP'].join(T),
    '', '### Shield (Utilize Action to Don or Doff)', ['Armor', 'Armor Class (AC)', 'Strength', 'Stealth', 'Weight', 'Cost'].join(T),
    ['Shield', '+2', '—', '—', '6 lb.', '10 GP'].join(T),
  ].join('\n') },
  { id: 'o-g', type: 'other', name: 'Adventuring Gear', source: 'Test Book', sections: [], fields: {}, text: [
    '#### Adventuring Gear', ['Item', 'Weight', 'Cost'].join(T), ['Backpack', '5 lb.', '2 GP'].join(T), ['Rations', '2 lb.', '5 SP'].join(T),
    ['Torch', '1 lb.', '1 CP'].join(T), ['Explorer’s Pack', '55 lb.', '10 GP'].join(T),
    '### Backpack (2 GP)', 'A Backpack holds up to 30 pounds.',
    '### Explorer’s Pack (10 GP)', 'An Explorer’s Pack contains the following items: Backpack, 10 days of Rations, and 10 Torches.',
    '### Ammunition', ['Type', 'Amount', 'Storage', 'Weight', 'Cost'].join(T), ['Arrows', '20', 'Quiver', '1 lb.', '1 GP'].join(T),
  ].join('\n') },
  { id: 'm-ring', type: 'item', name: 'Ring of Guarding', source: 'Test Book', fields: { Type: 'Ring', Rarity: 'Rare', Attunement: 'Required' }, sections: [], text: 'You gain a +1 bonus to Armor Class and saving throws while wearing this ring.' },
  { id: 'm-wpn', type: 'item', name: 'Weapon, +1, +2, or +3', source: 'Test Book', fields: { Type: 'Weapon (Any Simple or Martial)', Rarity: 'Uncommon (+1), Rare (+2), or Very Rare (+3)' }, sections: [], text: 'You have a bonus to attack rolls and damage rolls made with this magic weapon.' },
  { id: 'm-wand', type: 'item', name: 'Wand of Sparks', source: 'Test Book', fields: { Type: 'Wand', Rarity: 'Uncommon' }, sections: [], text: 'This wand has 7 charges.\nRegaining Charges. The wand regains 1d6 + 1 expended charges daily at dawn.' },
  { id: 'm-arrow', type: 'item', name: 'Arrow-Stopping Shield', source: 'Test Book', fields: { Type: 'Armor (Shield)', Rarity: 'Rare', Attunement: 'Required' }, sections: [], text: 'You gain a +2 bonus to Armor Class against ranged attack rolls while you wield this Shield.' },
  { id: 'm-gaunt', type: 'item', name: 'Gauntlets of Might', source: 'Test Book', fields: { Type: 'Wondrous Item', Rarity: 'Uncommon', Attunement: 'Required' }, sections: [], text: 'Your Strength is 19 while you wear these gauntlets.' },
  { id: 'c-guard', type: 'class', name: 'Guard', source: 'Test Book', text: '',
    fields: { 'Hit Point Die': 'D10 per Guard level', 'Saving Throw Proficiencies': 'Strength and Constitution', 'Weapon Proficiencies': 'Simple and Martial weapons', 'Armor Training': 'Light, Medium, and Heavy armor and Shields',
      'Starting Equipment': 'Choose A or B: (A) Chain Mail, Shield, Longsword, Explorer’s Pack, and 4 GP; or (B) 75 GP' },
    table: { headers: ['Level', 'Proficiency Bonus', 'Class Features'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '—']) },
    sections: [{ heading: 'Class Features', intro: '', items: [{ name: 'Unarmored Defense', level: 1, text: 'While you aren’t wearing any armor, your base Armor Class equals 10 plus your Dexterity and Constitution modifiers. You can use a Shield and still gain this benefit.' }] }] },
];
const lib = createLibrary({ entries: [...entries, ...eq] });
const tables = Q.equipmentTables(lib);

const fighter = () => {
  let c = newCharacter({ name: 'Test' });
  c.abilities.base = { STR: 14, DEX: 16, CON: 14, INT: 10, WIS: 10, CHA: 10 };
  c = L.levelUp(c, lib, 'Guard').character;
  return c;
};
const add = (c, f) => I.addItem(c, lib, f).character;

test('the equipment chapters are read into weapons, armour, gear and packs', () => {
  assert.equal(tables.weapons.get('longsword').versatile, '1d10');
  assert.equal(tables.weapons.get('dagger').finesse, true);
  assert.deepEqual([tables.armor.get('chain shirt').base, tables.armor.get('chain shirt').dexCap], [13, 2]);
  assert.equal(tables.armor.get('chain mail').strength, 13);
  assert.equal(tables.armor.get('shield').kind, 'shield');
  assert.equal(tables.gear.get('arrows').weight, 0.05);
  assert.deepEqual(tables.packs.get('explorers pack'), [{ name: 'Backpack', qty: 1, detail: '' }, { name: 'Ration', qty: 10, detail: '' }, { name: 'Torch', qty: 10, detail: '' }]);
  assert.equal(Q.mundane(tables, 'Rations').name, 'Rations');
  assert.equal(Q.mundane(tables, 'Daggers').name, 'Dagger');
});

test('Armor Class: armour with its Dexterity cap, Shield, Unarmored Defense, attuned ring', () => {
  let c = fighter();
  assert.equal(derive(c, lib).ac, 15, 'Unarmored Defense: 10 + 3 + 2');
  c = add(c, { name: 'Chain Shirt', equipped: true });
  assert.equal(derive(c, lib).ac, 15, '13 + Dex (max 2)');
  c = add(c, { name: 'Shield', equipped: true });
  assert.equal(derive(c, lib).ac, 17);
  c = add(c, { name: 'Ring of Guarding', equipped: true });
  let d = derive(c, lib);
  assert.equal(d.ac, 17, 'the ring needs attunement');
  assert.ok(d.acNotes.some((n) => /needs attunement/.test(n)));
  const ring = c.inventory.find((x) => x.name === 'Ring of Guarding');
  c = I.updateItem(c, lib, ring.id, { attuned: true }).character;
  d = derive(c, lib);
  assert.equal(d.ac, 18);
  assert.equal(d.saves.STR.bonus, 2 + 2 + 1, 'the ring adds to saving throws too');
  // Chain mail needs Strength 13 (we have 14), and only one suit of armour counts.
  c = add(c, { name: 'Chain Mail' });
  const mail = c.inventory.find((x) => x.name === 'Chain Mail');
  const r = I.updateItem(c, lib, mail.id, { equipped: true });
  assert.deepEqual(r.events.map((e) => e.type), ['unequipped']);
  assert.equal(derive(r.character, lib).ac, 16 + 2 + 1);
  assert.ok(derive(r.character, lib).acNotes.some((n) => /Stealth/.test(n)));
});

test('a conditional AC bonus is shown, not added', () => {
  let c = fighter();
  c = add(c, { name: 'Arrow-Stopping Shield', equipped: true, attuned: true });
  const d = derive(c, lib);
  assert.equal(d.ac, 15 + 2);
  assert.ok(d.acNotes.some((n) => /against ranged attack rolls/.test(n)));
});

test('attacks: finesse uses the better of Strength and Dexterity, proficiency, magic bonus, versatile, unarmed', () => {
  let c = fighter();
  c = add(c, { name: 'Dagger', equipped: true });
  c = add(c, { name: 'Longsword +1', entry: 'Weapon, +1, +2, or +3', base: 'Longsword', bonus: 1, equipped: true });
  const d = derive(c, lib);
  const dagger = d.attacks.find((a) => a.name === 'Dagger');
  assert.deepEqual([dagger.ability, dagger.attack, dagger.damage, dagger.range], ['DEX', 5, '1d4+3', '20/60 ft']);
  const ls = d.attacks.find((a) => a.name === 'Longsword +1');
  // Versatile, no Shield: two hands unless the player says one; only that damage shows.
  assert.deepEqual([ls.ability, ls.attack, ls.damage, ls.grip, ls.gripChoice], ['STR', 2 + 2 + 1, '1d10+3', 'two', true]);
  const it = c.inventory.find((x) => x.name === 'Longsword +1');
  const one = derive({ ...c, inventory: c.inventory.map((x) => (x === it ? { ...x, grip: 'one' } : x)) }, lib).attacks.find((a) => a.name === 'Longsword +1');
  assert.deepEqual([one.damage, one.grip], ['1d8+3', 'one']);
  // With a Shield it is one hand unless set otherwise, and two hands with a Shield is flagged.
  const sh = add(c, { name: 'Shield', equipped: true });
  assert.equal(derive(sh, lib).attacks.find((a) => a.name === 'Longsword +1').grip, 'one');
  const two = derive({ ...sh, inventory: sh.inventory.map((x) => (x.name === 'Longsword +1' ? { ...x, grip: 'two' } : x)) }, lib).attacks.find((a) => a.name === 'Longsword +1');
  assert.ok(two.notes.some((n) => /Shield/.test(n)));
  const un = d.attacks.find((a) => a.key === 'unarmed');
  assert.deepEqual([un.attack, un.damage], [4, '3']);
  // Without proficiency, no Proficiency Bonus.
  c.proficiencies.weapons = [];
  assert.equal(derive(c, lib).attacks.find((a) => a.name === 'Dagger').attack, 3);
});

test('weapon mastery shows on attacks with weapons chosen for it', () => {
  let c = fighter();
  c = add(c, { name: 'Greatsword', equipped: true });
  c.custom.features.push({ name: 'Greatsword', group: 'Weapon Mastery' });
  assert.equal(derive(c, lib).attacks[0].mastery, 'Graze');
  assert.ok(L.masteryOptions(lib).some((o) => o.name === 'Longsword' && /Sap/.test(o.cost)));
});

test('an item that sets a score: Gauntlets of Might', () => {
  let c = fighter();
  c = add(c, { name: 'Gauntlets of Might', equipped: true, attuned: true });
  assert.equal(derive(c, lib).scores.STR, 19);
});

test('charges: a wand gets a dawn tracker, removed with the wand', () => {
  let c = fighter();
  const r = I.addItem(c, lib, { name: 'Wand of Sparks' });
  c = r.character;
  const t = c.trackers.find((x) => x.item === r.item.id);
  assert.deepEqual([t.max, t.reset], [7, 'dawn']);
  c = I.removeItem(c, r.item.id).character;
  assert.equal(c.trackers.some((x) => x.item === r.item.id), false);
});

test('starting equipment: packs opened, gold added, armour, Shield and weapons put on; level down takes it back', () => {
  let c = newCharacter({ name: 'New' });
  c.abilities.base = { STR: 15, DEX: 12, CON: 14, INT: 10, WIS: 10, CHA: 10 };
  const lu = L.levelUp(c, lib, 'Guard');
  const p = lu.pending.find((x) => x.kind === 'equipment');
  assert.ok(p, 'first class level asks for starting equipment');
  c = L.chooseStartingEquipment(lu.character, lib, p.id, 'A').character;
  assert.deepEqual(c.inventory.map((x) => `${x.name}${x.qty > 1 ? ' x' + x.qty : ''}${x.equipped ? ' (on)' : ''}`),
    ['Chain Mail (on)', 'Shield (on)', 'Longsword (on)', 'Backpack', 'Rations x10', 'Torch x10']);
  assert.equal(c.currency.gp, 4);
  const d = derive(c, lib);
  assert.equal(d.ac, 18);
  assert.equal(d.carry.items, 55 + 6 + 3 + 5 + 20 + 10);
  const down = L.levelDown(c, lib);
  assert.ok(down.undone.some((x) => /Starting equipment/.test(x)));
  assert.equal(down.character.inventory.length, 0);
  assert.equal(down.character.currency.gp, 0);
});

test('money: spending makes change', () => {
  let c = newCharacter({});
  c = I.setCurrency(c, { gp: 1, sp: 0, cp: 3 }).character;
  c = I.addGold(c, -0.35).character;
  assert.equal(Q.wealthGp(c.currency).toFixed(2), '0.68');
  assert.equal(I.addGold(c, -5).events[0].type, 'blocked');
});

test('old sheet items: two shields marked worn keep the magic one; DB bonus wins over a typed one', () => {
  const old = { id: 9, name: 'Old', abilities: { Strength: { score: 10 }, Dexterity: { score: 14 } }, cls: 'Guard', level: 1, level1: 1, hp: 10, ac: '12',
    _grantSourcesAC: [{ src: 'Shield', val: 2 }, { src: 'Arrow-Stopping Shield', val: 2 }],
    items: [{ name: 'Shield', subtype: 'armor', equipped: true }, { name: 'Arrow-Stopping Shield', subtype: 'Armor (Shield)', attune: 'attuned', magicBonus: 2, equipped: true },
      { name: 'Book', subtype: 'Adventuring Gear', magicBonus: 5 }, { name: 'Lucky Pebble*', weight: '--', notes: 'Shiny' }], gold: 12, pp: 1 };
  const c = migrateOldCharacter(old, {}, lib);
  assert.deepEqual(c.inventory.map((x) => [x.name, !!x.equipped, x.bonus ?? null]), [['Shield', false, null], ['Arrow-Stopping Shield', true, null], ['Book', false, null], ['Lucky Pebble', false, null]]);
  assert.equal(c.inventory[3].custom, true);
  assert.deepEqual(c.currency, { pp: 1, gp: 12 });
  const d = derive(c, lib);
  assert.equal(d.ac, 16, 'old sheet number kept until the player chooses');
  assert.deepEqual(d.acCheck, { oldSheet: 16, calculated: 10 + 2 + 0 + 2 }, 'Unarmored Defense (Dex +2, no Con) + Shield; the ranged-only bonus is not added');
});

test('changing background takes its equipment and gold away', () => {
  const bg = { id: 'bg-x', type: 'background', name: 'Porter', source: 'Test Book', sections: [], text: '', fields: { 'Ability Scores': 'Strength, Dexterity, Constitution', 'Skill Proficiencies': 'Athletics and Insight', Equipment: 'Choose A or B: (A) Club, Backpack, 12 GP; or (B) 50 GP' } };
  const lib2 = createLibrary({ entries: [...entries, ...eq, bg] });
  let c = B.startCharacter({});
  const r = B.chooseBackground(c, lib2, 'Porter', []);
  const p = r.pending.find((x) => x.kind === 'equipment');
  c = L.chooseStartingEquipment(r.character, lib2, p.id, 'A').character;
  assert.deepEqual([c.inventory.map((x) => x.name), c.currency.gp], [['Club', 'Backpack'], 12]);
  c = B.removeOrigin(c, 'background');
  assert.deepEqual([c.inventory.length, c.currency.gp], [0, 0]);
});

import { itemOff } from '../lib/spells.js';
test('item spells: off until attuned (when it needs attunement) or equipped; a plain item has no Equip button, so never off', () => {
  assert.match(itemOff(lib, { name: 'Ring of Guarding' }), /^attune Ring of Guarding/);
  assert.match(itemOff(lib, { name: 'Ring of Guarding', equipped: true }), /^attune/, 'equipped is not enough when it needs attunement');
  assert.equal(itemOff(lib, { name: 'Ring of Guarding', attuned: true }), null);
  assert.match(itemOff(lib, { name: 'Shield' }), /^equip Shield/);
  assert.equal(itemOff(lib, { name: 'Shield', equipped: true }), null);
  assert.match(itemOff(lib, { name: 'Ring of Wind', custom: true }), /^equip Ring of Wind/, 'a custom item not in the database is held back too');
  assert.equal(itemOff(lib, { name: 'Ring of Wind', custom: true, equipped: true }), null);
});

test('an item’s charges tracker is there only while the item is in use', () => {
  let c = fighter();
  const r = I.addItem(c, lib, { name: 'Wand of Sparks' }); c = r.character;
  const key = r.item.chargesKey; assert.ok(key, 'charges tracker made when added');
  const tk = (ch) => derive(ch, lib).trackers.find((t) => t.key === key);
  assert.equal(tk(c).active, false, 'not equipped: no tracker');
  c = I.updateItem(c, lib, r.item.id, { equipped: true }).character;
  assert.equal(tk(c).active, true, 'equipped: tracker');
  c = { ...c, play: { ...(c.play || {}), trackerUsed: { [key]: 3 } } };
  c = I.updateItem(c, lib, r.item.id, { equipped: false }).character;
  assert.equal(tk(c).active, false);
  assert.equal(tk(c).used, 3, 'charges spent are kept while it is put away');
});

test('worn armour of an unknown type (magic armour with no base set) never breaks: no "?" category, no training note', () => {
  const ctx = { mods: { DEX: 2 }, scores: { STR: 10 }, proficiencies: { armor: ['Light armor'] }, resolved: [{ item: { name: 'Armor, +1, +2, or +3', equipped: true }, kind: 'armor', rec: null }] };
  let r; assert.doesNotThrow(() => { r = Q.armorClass({}, null, ctx); });
  assert.equal(r.ac, 12);
  assert.ok(!r.notes.some((n) => /aren’t trained/.test(n)));
});

test('a library entry with a weapon\'s own name and a base the tables lack keeps the table weapon (Dagger: 1d4, Finesse, Thrown)', () => {
  const lib2 = createLibrary({ entries: [...entries, ...eq, { id: 'hb-dagger', type: 'item', name: 'Dagger', source: 'Homebrew', fields: { Type: 'Weapon (simple melee)', Rarity: 'Common' }, text: 'A small blade.' }] });
  const r = Q.resolveItem(lib2, Q.equipmentTables(lib2), { id: 'x', name: 'Dagger', qty: 1, equipped: true });
  assert.equal(r.kind, 'weapon');
  assert.equal(r.rec?.damage, '1d4');
  assert.ok(r.rec.finesse && r.rec.thrown);
});

import { characterSpells } from '../lib/spells.js';
test('an item’s spells show only while the item is in use: attuned if it needs it, otherwise equipped', () => {
  const spell = 'Light';
  let c = I.addItem(fighter(), lib, { name: 'Ring of Guarding', equipped: true }).character;
  c = I.addItem(c, lib, { name: 'Shield' }).character;
  c = { ...c, spells: [{ name: spell, from: 'Ring of Guarding', prepared: true }, { name: spell, from: 'Shield', prepared: true }] };
  const from = (ch, o) => characterSpells(ch, lib, o).map((s) => s.from).sort();
  assert.deepEqual(from(c), [], 'ring equipped but not attuned, shield not equipped: neither spell shows');
  assert.deepEqual(from(c, { all: true }), ['Ring of Guarding', 'Shield']);
  const ring = c.inventory.find((x) => x.name === 'Ring of Guarding'), sh = c.inventory.find((x) => x.name === 'Shield');
  c = I.updateItem(c, lib, ring.id, { attuned: true }).character;
  assert.deepEqual(from(c), ['Ring of Guarding']);
  c = I.updateItem(c, lib, sh.id, { equipped: true }).character;
  assert.deepEqual(from(c), ['Ring of Guarding', 'Shield']);
  assert.ok(characterSpells(c, lib).every((s) => !s.itemOff));
});

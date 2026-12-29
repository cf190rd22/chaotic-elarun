import test from 'node:test';
import assert from 'node:assert/strict';
import { entries, lib } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter, addLevel } from '../lib/character.js';
import { derive } from '../lib/engine.js';
import * as P from '../lib/play.js';
import { castsWithSlots } from '../lib/spells.js';
import { pdfFields, isDdbSheet, fromDdb, classLevels, spellRows, ddbDiffs } from '../lib/ddb.js';

const spellLib = createLibrary({ entries: [...entries,
  { id: 'sp1', type: 'spell', name: 'Glow Ward', source: 'Test Book', fields: { Level: '1', Duration: '1 minute', Classes: 'Singer' }, sections: [], text: '' },
] });
const singer = (spells) => { let c = newCharacter({ name: 'S' }); c.abilities.base.CHA = 16; for (let i = 0; i < 3; i++) c = addLevel(c, spellLib, 'Singer').character; c.spells = spells; return c; };

test('a single-use spell is never cast with a spell slot, even when it is on your class list', () => {
  const c = singer([{ name: 'Glow Ward', from: 'Singer', prepared: true, single: { used: false, reset: 'long' } }]);
  const d = derive(c, spellLib);
  assert.equal(castsWithSlots(c, d, { ...c.spells[0], level: 1 }), false);
  assert.equal(P.castSpell(c, spellLib, 0, { slot: 1 }).events[0].type, 'blocked');
  assert.equal(P.castSpell(c, spellLib, 0, { ritual: true }).events[0].type, 'blocked');
  const used = P.castSpell(c, spellLib, 0, { single: true }).character;
  assert.equal(used.spells[0].single.used, true);
  assert.deepEqual(used.play.slotsUsed || {}, {});
});

test('a free cast is always used before a spell slot', () => {
  const c = singer([{ name: 'Glow Ward', from: 'Singer', prepared: true, free: { used: false, reset: 'long' } }]);
  const r = P.castSpell(c, spellLib, 0, { slot: 1 });
  assert.equal(r.events[0].type, 'blocked');
  assert.match(r.events[0].reason, /free cast first/);
  const after = P.castSpell(c, spellLib, 0, { free: true }).character;
  assert.equal(after.spells[0].free.used, true);
  assert.equal(P.castSpell(after, spellLib, 0, { slot: 1 }).character.play.slotsUsed[1], 1);   // then slots
});

/* A tiny PDF with a filled-in form, as D&D Beyond writes them: literal strings, an escaped bracket, UTF-16 hex. */
function pdf(fields) {
  const hex = (s) => '<FEFF' + [...s].map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0')).join('').toUpperCase() + '>';
  const objs = Object.entries(fields).map(([k, v], i) => `${i + 4} 0 obj\n<< /FT/Tx /T(${k}) /DA(/Helv 0 Tf 0 g) /V${/[^\x20-\x7e]/.test(v) || v.includes('\n') ? hex(v) : `(${v.replace(/([()\\])/g, '\\$1')})`} >>\nendobj\n`);
  return new TextEncoder().encode(`%PDF-1.7\n1 0 obj\n<< /Type/Catalog >>\nendobj\n${objs.join('')}trailer\n<< /Root 1 0 R >>\n%%EOF`);
}

test('D&D Beyond PDF: form fields are read without a PDF library', async () => {
  const f = await pdfFields(pdf({ CharacterName: 'Elarien (IV)', 'CLASS  LEVEL': 'Singer 3', ProficienciesLang: '=== LANGUAGES === \nCommon, Elvish', Defenses: 'Immunities • Sleep' }));
  assert.equal(f.CharacterName, 'Elarien (IV)');
  assert.equal(f.ProficienciesLang, '=== LANGUAGES === \nCommon, Elvish');
  assert.equal(f.Defenses, 'Immunities • Sleep');
  assert.ok(isDdbSheet(f));
  await assert.rejects(pdfFields(new TextEncoder().encode('hello')), /Not a PDF/);
  assert.deepEqual(classLevels('Bard 5 / Wizard 3'), [['Bard', 5], ['Wizard', 3]]);
});

test('D&D Beyond PDF: a character with its class, scores, skills, items and spells by source', () => {
  const f = {
    CharacterName: 'Vell', 'PLAYER NAME': 'P', 'CLASS  LEVEL': 'Singer 3', RACE: 'Stoutfolk', BACKGROUND: 'Custom Background',
    STR: '8', DEX: '14', CON: '12', INT: '10', WIS: '10', CHA: '17', AcrobaticsProf: 'E', StealthProf: 'P', ArcanaProf: 'H',
    FeaturesTraits1: '* Subclass • TB\n\n   | College of Tests •\n\n=== FEATS ===\n\n* Alert • TB\n\n* Attunement •',
    ProficienciesLang: '=== ARMOR === \nLight Armor \n\n=== LANGUAGES === \nCommon, Dwarvish',
    'Eq Name0': 'Dagger', 'Eq Qty0': '1', 'Eq Name1': 'Dagger', 'Eq Qty1': '1', 'Eq Name2': 'Wand of Tests', 'Eq Qty2': '1', 'Eq Weight2': '1 lb.',
    'Attuned Name1': 'Wand of Tests', GP: '1,250', MaxHP: '24',
    spellHeader0: '=== CANTRIPS ===', spellName0: 'Spark', spellSource0: 'Singer', spellNotes0: '',
    spellHeader1: '=== 1st LEVEL ===', spellName1: 'Glow Ward', spellSource1: 'Singer', spellNotes1: '',
    spellName2: 'Feather Drop [R]', spellSource2: 'Wand of Tests', spellNotes2: '1 Charge (3/3), D: 1m', spellSaveHit2: 'DEX 13',
    spellName3: 'Hop', spellSource3: 'Stoutfolk Lineage Spells', spellNotes3: '1/LR, V', spellName4: 'Hop', spellSource4: 'Stoutfolk Lineage Spells', spellNotes4: 'V',
  };
  assert.deepEqual(spellRows(f).map((r) => [r.name, r.level, r.ritual]), [['Spark', 0, false], ['Glow Ward', 1, false], ['Feather Drop', 1, true], ['Hop', 1, false], ['Hop', 1, false]]);
  const { character: c, notes } = fromDdb(f, lib);
  assert.equal(c.levels.length, 3);
  assert.equal(c.subclasses.Singer, 'College of Tests');
  assert.equal(c.species, 'Stoutfolk');
  assert.equal(c.abilities.base.CHA, 17);
  assert.deepEqual(c.proficiencies.skills, { Acrobatics: 2, Stealth: 1 });   // H (Jack of All Trades) is worked out, not stored
  assert.deepEqual(c.proficiencies.languages, ['Common', 'Dwarvish']);
  assert.deepEqual(c.feats.map((x) => x.name), ['Alert']);                   // "Attunement" isn't a feat
  assert.equal(c.inventory.find((x) => x.name === 'Dagger').qty, 2);
  assert.equal(c.inventory.find((x) => x.name === 'Wand of Tests').attuned, true);
  assert.equal(c.currency.gp, 1250);
  const sp = (n) => c.spells.find((s) => s.name === n);
  assert.equal(sp('Glow Ward').from, 'Singer');
  assert.equal(sp('Glow Ward').always, false);
  assert.equal(sp('Feather Drop').from, 'Wand of Tests');
  assert.equal(sp('Feather Drop').origin, 'item');
  assert.match(sp('Feather Drop').notes, /1 Charge \(3\/3\).*Save DEX 13/);
  assert.equal(c.spells.filter((s) => s.name === 'Hop').length, 1);           // the slot row and the 1/LR row: one spell, with its free cast
  assert.deepEqual(sp('Hop').free, { used: false, reset: 'long' });
  assert.equal(derive(c, lib).hpMax, 24);
  const wand = c.inventory.find((x) => x.name === 'Wand of Tests');                // its charges counted, from "(3/3)"
  assert.equal(c.trackers.find((t) => t.key === wand.chargesKey).max, 3);
  // Not in the database: listed by the Import check's "to match" list (not a note), with a search to match it.
  assert.ok(M.toMatch(c, lib).some((x) => x.kind === 'background' && x.name === 'Custom Background'));
  // Every challenge is kept on the character, to tick off.
  assert.equal(c.importCheck.from, 'D&D Beyond');
  assert.deepEqual(c.importCheck.items.map((x) => x.text), notes);
  assert.ok(c.importCheck.items.every((x) => x.done === false));
});

test('D&D Beyond PDF: numbers that differ from the sheet are flagged (worked out live)', () => {
  const f = { CharacterName: 'Vell', 'CLASS  LEVEL': 'Singer 3', RACE: 'Stoutfolk', STR: '8', DEX: '14', CON: '12', INT: '10', WIS: '10', CHA: '17',
    ProfBonus: '+3', Init: '+2', 'Stealth ': '+5', Passive1: '11', spellCastingClass0: 'Singer', spellSaveDC0: '14', spellAtkBonus0: '+5' };
  const { character: c } = fromDdb(f, lib);
  const t = Object.fromEntries(ddbDiffs(c, lib).map((x) => [x.label, `${x.ours}|${x.theirs}`]));
  assert.equal(t['Proficiency bonus'], '2|3');
  assert.equal(t.Stealth, '3|5');
  assert.equal(t['Singer spell save DC'], '13|14');
  for (const k of ['Initiative', 'Passive Perception', 'Singer spell attack']) assert.equal(t[k], undefined, k + ' agrees');
});

import { readSentence, parseDdbDefences, defences } from '../lib/defences.js';

test('defences: what a sentence gives, only when it is about you', () => {
  const k = (s, o) => readSentence(s, o).map((x) => `${x.kind}:${typeof x.what === 'string' ? x.what : 'ref'}`);
  assert.deepEqual(k('You have Resistance to Necrotic damage and Radiant damage.'), ['resist:Necrotic', 'resist:Radiant']);
  assert.deepEqual(k('You have Advantage on saving throws you make to avoid or end the Charmed condition.'), ['saves:Advantage on saves to avoid or end the Charmed condition']);
  assert.deepEqual(k('You don’t need to sleep, and magic can’t put you to sleep.'), ['immune:Magical sleep']);
  assert.deepEqual(k('During that time, you have Resistance to all damage except Force damage.'), ['resist:All damage except Force']);
  assert.deepEqual(k('You have Immunity to the Frightened condition while in your Aura of Protection.'), ['immune:Frightened (condition)']);
  assert.deepEqual(k('You have Resistance to one damage type while wearing this ring.', { itemName: 'Ring of Resistance (Fire)' }), ['resist:Fire']);
  assert.deepEqual(k('The target has Resistance to Fire damage until the spell ends.'), []);           // not you
  assert.deepEqual(k('Each creature in the area has Disadvantage on saving throws.'), []);
});

test('defences: a feature you use (Rage) is "sometimes", never always; your own added ones show with their reason', () => {
  const ents = [...entries,
    { id: 'c-rager', type: 'class', name: 'Rager', source: 'T', fields: { 'Hit Point Die': 'D12 per Rager level', 'Saving Throw Proficiencies': 'Strength and Constitution' },
      table: { headers: ['Level', 'Proficiency Bonus', 'Class Features'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '—']) },
      sections: [{ heading: 'Class Features', intro: '', items: [
        { name: 'Rage', level: 1, text: 'You can enter a Rage as a Bonus Action. While active, your Rage follows these rules:\nDamage Resistance. You have Resistance to Bludgeoning, Piercing, and Slashing damage.' },
        { name: 'Danger Sense', level: 1, text: 'You have Advantage on Dexterity saving throws unless you have the Incapacitated condition.' }] }], text: '' }];
  const L = createLibrary({ entries: ents });
  let c = newCharacter({ name: 'R' }); c = addLevel(c, L, 'Rager').character;
  c.defences = [{ id: 'd1', kind: 'immune', what: 'Poison', why: 'DM ruling' }];
  const r = defences(c, L);
  assert.deepEqual(r.resist, []);
  assert.deepEqual(r.when.map((e) => [e.kind, e.what, e.why]), [['resist', 'Bludgeoning', 'Rager: Rage'], ['resist', 'Piercing', 'Rager: Rage'], ['resist', 'Slashing', 'Rager: Rage']]);
  assert.equal(r.saves[0].what, 'Advantage on Dexterity saves unless you have the Incapacitated condition');
  assert.equal(r.saves[0].why, 'Rager: Danger Sense');
  assert.deepEqual(r.immune.map((e) => [e.what, e.why, e.own]), [['Poison', 'DM ruling', true]]);
  assert.deepEqual(parseDdbDefences('Resistances - Fire, Poison\nImmunities - Charmed'), [{ kind: 'resist', what: 'Fire' }, { kind: 'resist', what: 'Poison' }, { kind: 'immune', what: 'Charmed' }]);
});

import { seedFromHtml } from '../lib/library.js';

test('DM database page: the data block is found even when the page\'s own save template comes first', () => {
  const data = JSON.stringify({ format: 'dnd-reference-db', entries: [{ id: 1, type: 'feat', name: 'Alert' }] });
  const template = '<script>function save(){ return `<script id="seedData" type="application/json">${json}<\\/script>\\n` + src; }</script>';
  assert.equal(seedFromHtml(`<html>${template}<script id="seedData" type="application/json">${data}</script></html>`).entries[0].name, 'Alert');
  assert.equal(seedFromHtml(`<html><script id="seedData" type="application/json">${data}</script>${template}</html>`).entries.length, 1);
  assert.equal(seedFromHtml(`<html><script type="application/json" id="seedData">${data}</script></html>`).entries.length, 1);   // attributes either way round
  assert.throws(() => seedFromHtml(`<html>${template}</html>`), /no data saved inside it/);
  assert.throws(() => seedFromHtml('<html><p>hello</p></html>'), /No DM database data/);
});

import * as I from '../lib/inventory.js';
const { matchItem, relinkToLibrary } = I;
import * as M from '../lib/matching.js';
import { rarityRank, actionRows } from '../lib/actions.js';

const itemLib = (extra = []) => createLibrary({ entries: [...entries,
  { id: 'eq', type: 'other', name: 'Weapons', source: 'T', fields: {}, sections: [], text: ['##Weapons', '###Simple Melee Weapons', ['Name', 'Damage', 'Properties', 'Mastery', 'Weight', 'Cost'].join('\t'),
    ['Dagger', '1d4 Piercing', 'Finesse, Light, Thrown (Range 20/60)', 'Nick', '1 lb.', '2 GP'].join('\t'), '###Martial Melee Weapons', ['Name', 'Damage', 'Properties', 'Mastery', 'Weight', 'Cost'].join('\t'),
    ['Scimitar', '1d6 Slashing', 'Finesse, Light', 'Nick', '3 lb.', '25 GP'].join('\t'), ['Shortsword', '1d6 Piercing', 'Finesse, Light', 'Vex', '2 lb.', '10 GP'].join('\t')].join('\n') },
  { id: 'vs', type: 'item', name: 'Vorpal Sword', source: 'T', fields: { Type: 'Weapon (Glaive, Greatsword, Longsword, or Scimitar)', Rarity: 'Legendary' }, sections: [], text: 'A blade.' },
  { id: 'vs2', type: 'item', name: 'Vorpal Sword', source: 'T2', fields: { Type: 'Weapon (Glaive, Greatsword, Longsword, or Scimitar)', Rarity: 'Legendary' }, sections: [], text: 'A blade.' },
  { id: 'ib', type: 'item', name: 'Instrument of the Bards', source: 'T', fields: { Rarity: 'Rarity Varies' }, sections: [], text: 'INSTRUMENTS OF THE BARDS (DOSS LUTE, MAC-FUIRMIDH CITTERN)' },
  { id: 'hs', type: 'item', name: 'Horn of Silent Alarm', source: 'T', fields: { Rarity: 'Common' }, sections: [], text: 'This horn has 4 charges. As a Magic action, you can blow it. It regains 1d4 expended charges daily at dawn.' },
  ...extra] });

test('items are matched to the database by name, as a variant on a weapon, or as the item whose text names them', () => {
  const L = itemLib();
  assert.deepEqual(matchItem(L, 'Vorpal Scimitar'), { entry: 'Vorpal Sword', base: 'Scimitar', how: 'variant' });   // two books: one item
  assert.deepEqual(matchItem(L, 'Mac-Fuirmidh Cittern'), { entry: 'Instrument of the Bards', how: 'text' });
  assert.equal(matchItem(L, 'Vorpal Dagger'), null);                    // a Vorpal Sword can't be a Dagger
  assert.equal(matchItem(L, 'Life Tether Ankh'), null);
});

test('when the library gains an item or spell, it is linked and listed in the Import check', () => {
  let c = newCharacter({ name: 'L' });
  c.inventory = [{ id: 'a', name: 'Ankh of Tests', qty: 1, custom: true }];
  c.spells = [{ name: 'Test Lance', from: 'Singer', data: { name: 'Test Lance', level: 1 } }];
  c.importCheck = { from: 'D&D Beyond', items: [] };
  assert.equal(relinkToLibrary(c, itemLib()).matched.length, 0);
  const L2 = itemLib([{ id: 'ank', type: 'item', name: 'Ankh of Tests', source: 'T', fields: { Rarity: 'Rare' }, sections: [], text: 'It has 3 charges and regains 1d3 expended charges daily at dawn.' },
    { id: 'tl', type: 'spell', name: 'Test Lance', source: 'T', fields: { Level: '1' }, sections: [], text: '' }]);
  const r = relinkToLibrary(c, L2);
  assert.deepEqual(r.matched, ['Ankh of Tests', 'Test Lance (spell)']);
  assert.equal(r.character.inventory[0].custom, undefined);
  assert.equal(r.character.trackers.find((t) => t.key === r.character.inventory[0].chargesKey).max, 3);
  assert.equal(r.character.spells[0].data, undefined);
  assert.deepEqual(M.toConfirm(r.character).map(M.matchText), ['Ankh of Tests', 'Test Lance']);
  // Wrong: back to "not in your database", its tracker gone; right: off the list.
  const u = M.undoMatch(r.character, 0);
  assert.equal(u.inventory[0].custom, true);
  assert.equal(u.trackers.length, 0);
  assert.deepEqual(M.toMatch(u, L2).map((x) => x.name), ['Ankh of Tests']);
  assert.equal(relinkToLibrary(u, L2).matched.length, 0);               // and not matched again by itself
  assert.equal(M.toConfirm(M.confirmMatch(r.character, 1)).length, 1);
});

test('Import check: search the database, match by hand, or keep as your own', () => {
  const L = itemLib();
  let c = newCharacter({ name: 'S' });
  c.inventory = [{ id: 'a', name: 'Fiddle of Odd Tests', qty: 1, custom: true }, { id: 'b', name: 'Lucky Pebble', qty: 1, custom: true }];
  c.feats = [{ name: 'Made Up Feat' }];
  assert.deepEqual(M.toMatch(c, L).map((x) => `${x.label}: ${x.name}`), ['Item: Fiddle of Odd Tests', 'Item: Lucky Pebble', 'Feat: Made Up Feat']);
  assert.equal(M.candidates(L, 'item', 'Vorpal Scimitar')[0].name, 'Vorpal Sword');
  assert.equal(M.candidates(L, 'item', 'Vorpal Scimitar')[0].base, 'Scimitar');
  assert.equal(M.candidates(L, 'item', 'cittern')[0].name, 'Instrument of the Bards');   // named in its text
  assert.ok(M.candidates(L, 'item', 'scim').some((x) => x.name === 'Scimitar'));
  c = M.applyMatch(c, L, { kind: 'item', ref: 'a' }, { name: 'Horn of Silent Alarm' });
  assert.equal(c.inventory[0].entry, 'Horn of Silent Alarm');
  assert.equal(c.inventory[0].name, 'Fiddle of Odd Tests');             // your name for it is kept
  assert.equal(c.trackers.find((t) => t.key === c.inventory[0].chargesKey).max, 4);
  c = M.keepOwn(c, { kind: 'item', ref: 'b' });
  c = M.keepOwn(c, { kind: 'feat', ref: 0 });
  assert.deepEqual(M.toMatch(c, L), []);
  assert.deepEqual(M.checkCounts(c, L), { match: 0, confirm: 0, notes: 0 });
});

test('Actions: rarest first; an item only uses its own charges tracker (a Horn is not the Horn of Silent Alarm)', () => {
  const L = itemLib();
  const c0 = newCharacter({ name: 'A' });
  assert.equal(rarityRank(c0, L, { name: 'Vorpal Sword' }), 5);
  assert.equal(rarityRank(c0, L, { name: 'Shortsword, +1', base: 'Shortsword', bonus: 1 }), 2);
  assert.equal(rarityRank(c0, L, { name: 'Dagger' }), 0);
  let c = addLevel(c0, L, 'Singer').character;
  c = I.addItem(c, L, { name: 'Horn of Silent Alarm', qty: 1 }).character;
  c = I.addItem(c, L, { name: 'Horn', qty: 1, custom: true, notes: 'As a Magic action, you blow it.' }).character;
  c.inventory.forEach((x) => { x.equipped = true; });
  const rows = actionRows(c, L, derive(c, L)).filter((r) => r.kind === 'item');
  assert.equal(rows.find((r) => r.name === 'Horn of Silent Alarm').tracker?.max, 4);
  assert.equal(rows.find((r) => r.name === 'Horn')?.tracker || null, null);
});

test('attunement slots: 3, or what the DM set on the sheet; sources shortened as the database does', async () => {
  const { attuneLimit } = await import('../lib/equipment.js');
  const { shortSource } = await import('../lib/text.js');
  assert.equal(attuneLimit(newCharacter({ name: 'a' })), 3);
  assert.equal(attuneLimit({ attuneSlots: { n: 4 } }), 4);
  assert.equal(attuneLimit({ attuneSlots: { n: 0 } }), 0);
  const L = itemLib([0, 1, 2, 3].map((k) => ({ id: 'r' + k, type: 'item', name: 'Ring of Tests ' + k, source: 'T', fields: { Rarity: 'Rare', Attunement: 'Required' }, sections: [], text: '' })));
  let c = newCharacter({ name: 'B' });
  for (let k = 0; k < 4; k++) c = I.addItem(c, L, { name: 'Ring of Tests ' + k, qty: 1 }).character;
  const ids = c.inventory.map((x) => x.id);
  for (const id of ids.slice(0, 3)) c = I.updateItem(c, L, id, { attuned: true }).character;
  assert.ok(I.updateItem(c, L, ids[3], { attuned: true }).events.some((e) => e.type === 'blocked'));
  c.attuneSlots = { n: 4 };
  assert.ok(!I.updateItem(c, L, ids[3], { attuned: true }).events.some((e) => e.type === 'blocked'));
  assert.equal(derive(c, L).attune.limit, 4);
  assert.equal(shortSource("Player's Handbook"), 'PHB');
  assert.equal(shortSource('Dungeon Master’s Guide'), 'DMG');
  assert.equal(shortSource('Grim Hollow: Player’s Guide'), 'GHPG');
  assert.equal(shortSource('Arcana Unleashed'), 'Arcana Unleashed');
});

test('the DM\'s friendly book tags: used everywhere, kept by the rulings, any spelling of the name', async () => {
  const { shortSource, setSourceTags, sourceKey } = await import('../lib/text.js');
  const RU = await import('../lib/rulings.js');
  const long = 'The Crooked Moon Part One: Player Options & Campaign Setting';
  assert.equal(shortSource(long), 'TCMPOPOCS');
  const r = RU.cleanRulings({ flags: {}, modes: {}, tags: { [sourceKey(long)]: ' Crooked Moon ', [sourceKey('Player’s Handbook')]: 'PHB24', x: '' } });
  assert.deepEqual(Object.values(r.tags), ['Crooked Moon', 'PHB24']);
  setSourceTags(r.tags);
  assert.equal(shortSource(long), 'Crooked Moon');
  assert.equal(shortSource("Player's Handbook"), 'PHB24');            // straight or curly apostrophe: the same book
  setSourceTags({});
  assert.equal(shortSource("Player's Handbook"), 'PHB');
});

test('a variant kept as its own entry ("Mac-Fuirmidh Cittern (Instrument of the Bards)"): matched, and items move onto it', () => {
  const L = itemLib([{ id: 'v', type: 'item', name: 'Mac-Fuirmidh Cittern (Instrument of the Bards)', source: 'T', fields: { Rarity: 'Uncommon', 'Variant of': 'Instrument of the Bards' }, sections: [], text: 'Cittern.' }]);
  assert.deepEqual(matchItem(L, 'Mac-Fuirmidh Cittern'), { entry: 'Mac-Fuirmidh Cittern (Instrument of the Bards)', how: 'name' });
  const c = newCharacter({ name: 'V' });
  c.inventory = [{ id: 'x', name: 'Mac-Fuirmidh Cittern', entry: 'Instrument of the Bards', qty: 1 }];
  const r = relinkToLibrary(c, L);
  assert.equal(r.character.inventory[0].entry, 'Mac-Fuirmidh Cittern (Instrument of the Bards)');
  assert.equal(M.toConfirm(r.character).length, 1);
  assert.equal(relinkToLibrary(r.character, L).matched.length, 0);
  assert.equal(rarityRank(r.character, L, r.character.inventory[0]), 2);
});

test('a staff "wielded as a magic Quarterstaff" is a +2 weapon; an item\'s Magic actions win over a rider\'s Bonus Action', async () => {
  const { economyOf } = await import('../lib/actions.js');
  const Q = await import('../lib/equipment.js');
  const t = 'This staff can be wielded as a magic Quarterstaff that grants a +2 bonus to attack rolls and damage rolls made with it. Thunder and Lightning. Immediately after you hit, you can take a Bonus Action to use both. Lightning Strike. You can take a Magic action to cause a bolt.';
  const m = Q.magicInfo({ name: 'Staff of Tests', fields: { Type: 'Staff', Rarity: 'Very Rare' }, text: t });
  assert.equal(m.base, 'Quarterstaff'); assert.equal(m.isWeapon, true); assert.equal(m.weaponBonus, 2);
  assert.equal(economyOf(t), 'bonus');                                 // the first words found (features keep this)
  assert.equal(economyOf(t, '', { prefer: 'action' }), 'action');     // items
  assert.equal(economyOf('You can take a Bonus Action to click the heels.', '', { prefer: 'action' }), 'bonus');
});

test('weapon mastery: the badge is on the weapon only when the character can use it, and every 2024 property is explained', async () => {
  const { MASTERY } = await import('../lib/rules-data.js');
  assert.deepEqual(Object.keys(MASTERY).sort(), ['Cleave', 'Graze', 'Nick', 'Push', 'Sap', 'Slow', 'Topple', 'Vex']);
  const L = itemLib();
  let c = addLevel(newCharacter({ name: 'W' }), L, 'Singer').character;
  c = I.addItem(c, L, { name: 'Scimitar', qty: 1 }).character; c.inventory[0].equipped = true;
  const row = () => actionRows(c, L, derive(c, L)).find((r) => r.name === 'Scimitar');
  assert.equal(row().mastery, '');
  c.custom = { ...(c.custom || {}), features: [{ name: 'Scimitar', group: 'Weapon Mastery (Weapon Master)' }] };
  assert.equal(row().mastery, 'Nick');
});

import { damageAfterDefences, conditionalAgainst } from '../lib/defences.js';
test('damage types: immunity 0, resistance halves (down), vulnerability doubles, resistance first; conditional ones on request', () => {
  const defs = { resist: [{ what: 'Fire', why: 'Tiefling' }, { what: 'Fire', why: 'Ring' }], immune: [{ what: 'Poison', why: 'DM' }, { what: 'Charmed', why: 'Elf' }], vuln: [{ what: 'Fire', why: 'Curse' }, { what: 'Cold', why: 'Curse' }], when: [{ kind: 'resist', what: 'Slashing', why: 'Rage', when: 'raging' }] };
  assert.equal(damageAfterDefences(13, 'Fire', defs).amount, 12);          // 13 → 6 → 12
  assert.equal(damageAfterDefences(13, 'Poison', defs).amount, 0);
  assert.equal(damageAfterDefences(7, 'Cold', defs).amount, 14);
  assert.equal(damageAfterDefences(7, 'Acid', defs).amount, 7);
  assert.equal(damageAfterDefences(7, '', defs).amount, 7);
  assert.equal(damageAfterDefences(9, 'Slashing', defs).amount, 9);         // Rage not said to apply
  assert.equal(conditionalAgainst('Slashing', defs).length, 1);
  assert.equal(damageAfterDefences(9, 'Slashing', defs, conditionalAgainst('Slashing', defs)).amount, 4);
  assert.match(damageAfterDefences(13, 'Fire', defs).steps[0], /Resistance \(Tiefling, Ring\)/);
});

import { upcastEffects } from '../lib/actions.js';
test('upcast: extra dice for each slot level above the spell\'s, same die counted together', () => {
  const fb = { text: 'Each creature takes 8d6 Fire damage.', fields: { 'At Higher Levels': 'The damage increases by 1d6 for each spell slot level above 3.' } };
  assert.equal(upcastEffects(fb, [{ dice: '8d6', type: 'Fire' }], 3, 5)[0].dice, '10d6');
  assert.equal(upcastEffects(fb, [{ dice: '8d6', type: 'Fire' }], 3, 3)[0].dice, '8d6');
  const cw = { text: 'regains Hit Points equal to 2d8 plus your spellcasting ability modifier.', fields: { 'At Higher Levels': 'The healing increases by 2d8 for each spell slot level above 1.' } };
  assert.equal(upcastEffects(cw, [{ dice: '2d8+6', type: 'heal' }], 1, 3)[0].dice, '6d8+6');
  const odd = { text: '', fields: { 'At Higher Levels': 'The damage increases by 1d10 for each spell slot level above 2.' } };
  assert.equal(upcastEffects(odd, [{ dice: '3d6', type: 'Cold' }], 2, 4)[0].dice, '3d6+2d10');
});

test('Favored Enemy: Hunter’s Mark always prepared, cast with the feature’s own uses (no slot)', async () => {
  const S = await import('../lib/spells.js');
  const lib0 = { find: (t, n) => ({ name: n }) };
  const t = 'You always have the Hunter’s Mark spell prepared. You can cast it twice without expending a spell slot, and you regain all expended uses of this ability when you finish a Long Rest.';
  assert.deepEqual(S.pointSpells(t, lib0).map((x) => [x.name, x.grant]), [['Hunter’s Mark', 'feature']]);
});

test('Actions: a feature whose uses are headed with a bare rules word (Lucky: Advantage, Disadvantage) is one row named after its points', () => {
  const L = itemLib();
  let c = addLevel(newCharacter({ name: 'L' }), L, 'Singer').character;
  c.custom = { features: [{ name: 'Lucky', text: 'Luck Points. You have a number of Luck Points equal to your Proficiency Bonus. You regain your expended Luck Points when you finish a Long Rest.\nAdvantage. When you roll a d20 for a D20 Test, you can spend 1 Luck Point to give yourself Advantage on the roll.\nDisadvantage. When a creature rolls a d20 for an attack roll against you, you can spend 1 Luck Point to impose Disadvantage on that roll.' }] };
  c.trackers = [{ key: 'use:luck-points', label: 'Luck Points', type: 'boxes', max: 2, reset: 'long', auto: true }];
  const rows = actionRows(c, L, derive(c, L));
  assert.ok(!rows.some((r) => /^(?:Advantage|Disadvantage)$/.test(r.name)), 'no row named after a rules word');
  const luck = rows.filter((r) => r.name === 'Luck Points');
  assert.equal(luck.length, 1);
  assert.match(luck[0].text, /^Advantage\. .*\nDisadvantage\. /s);
  assert.equal(luck[0].tracker?.key, 'use:luck-points');
});

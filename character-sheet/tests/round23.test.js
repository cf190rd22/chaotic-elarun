import test from 'node:test';
import assert from 'node:assert/strict';
import { entries, lib } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter, addLevel } from '../lib/character.js';
import { derive } from '../lib/engine.js';
import * as P from '../lib/play.js';
import { castsWithSlots } from '../lib/spells.js';
import { pdfFields, isDdbSheet, fromDdb, classLevels, spellRows } from '../lib/ddb.js';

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
  assert.ok(notes.some((n) => /Custom Background/.test(n)));
  // Every challenge is kept on the character, to tick off.
  assert.equal(c.importCheck.from, 'D&D Beyond');
  assert.deepEqual(c.importCheck.items.map((x) => x.text), notes);
  assert.ok(c.importCheck.items.every((x) => x.done === false));
});

test('D&D Beyond PDF: numbers that differ from the sheet are listed', () => {
  const f = { CharacterName: 'Vell', 'CLASS  LEVEL': 'Singer 3', RACE: 'Stoutfolk', STR: '8', DEX: '14', CON: '12', INT: '10', WIS: '10', CHA: '17',
    ProfBonus: '+3', Init: '+2', 'Stealth ': '+5', Passive1: '11', spellCastingClass0: 'Singer', spellSaveDC0: '14', spellAtkBonus0: '+5' };
  const { notes } = fromDdb(f, lib);
  const n = notes.find((x) => /^Different from D&D Beyond/.test(x)) || '';
  assert.match(n, /Proficiency bonus \+2 here, \+3 on D&D Beyond/);
  assert.match(n, /Stealth \+3 here, \+5 on D&D Beyond/);
  assert.match(n, /Singer spell save DC 13 here, 14 on D&D Beyond/);
  assert.doesNotMatch(n, /Initiative|Passive Perception|spell attack/);   // those agree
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

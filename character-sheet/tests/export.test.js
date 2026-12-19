import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter } from '../lib/character.js';
import * as L from '../lib/levelup.js';
import * as X from '../lib/export.js';
import * as C from '../lib/companions.js';
import { derive } from '../lib/engine.js';

const T = '\t';
const beast = (id, name, cr, src = 'Monster Manual', extraSpeed = '') => ({ id, type: 'monster', name, source: src, fields: { AC: '12' }, sections: [], text: '',
  raw: [name, 'Medium Beast, Unaligned', 'AC 12', 'HP 11 (2d8 + 2)', `Speed 40 ft.${extraSpeed}`, `STR${T}14${T}+2${T}+2`, `DEX${T}14${T}+2${T}+2`, `CON${T}12${T}+1${T}+1`, `INT${T}3${T}-4${T}-4`, `WIS${T}12${T}+1${T}+1`, `CHA${T}6${T}-2${T}-2`, `CR ${cr} (XP 10; PB +2)`, 'Actions', 'Bite. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Piercing damage.'].join('\n') });
const extra = [
  { id: 'c-druid', type: 'class', name: 'Druid', source: 'Core Book', text: '', fields: { 'Hit Point Die': 'D8 per Druid level', 'Saving Throw Proficiencies': 'Intelligence and Wisdom' },
    table: { headers: ['Level', 'Proficiency Bonus', 'Class Features', 'Wild Shape'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '—', i ? '2' : '—']) },
    sections: [{ heading: 'Class Features', intro: '', items: [{ name: 'Wild Shape', level: 2, text: `Beast Shapes\nDruid Level${T}Known Forms${T}Max CR${T}Fly Speed\n2${T}4${T}1/4${T}No\n4${T}6${T}1/2${T}No\n8${T}8${T}1${T}Yes` }] }] },
  { id: 'sub-moon', type: 'subclass', name: 'Circle of Tides', source: 'Core Book', fields: { Class: 'Druid' }, text: '', sections: [{ heading: 'Features', intro: '', items: [{ name: 'Tide Forms', level: 3, text: 'Challenge Rating. The maximum Challenge Rating for the form equals your Druid level divided by 3 (round down).' }] }] },
  { id: 'sub-land', type: 'subclass', name: 'Circle of Stones', source: 'Core Book', fields: { Class: 'Druid' }, text: '', sections: [{ heading: 'Features', intro: '', items: [{ name: 'Stone Lore', level: 3, text: '' }] }] },
  { id: 'sp-summon', type: 'spell', name: 'Summon Thing', source: 'Core Book', fields: { Level: '3' }, sections: [], text: 'It uses the Thing Spirit stat block.' },
  { id: 'sp-other', type: 'spell', name: 'Far Spell', source: 'Other Book', fields: { Level: '1' }, sections: [], text: '' },
  { id: 'it-ring', type: 'item', name: 'Odd Ring', source: 'Other Book', fields: {}, sections: [], text: '' },
  beast('b1', 'Cat', '0'), beast('b2', 'Wolf', '1/4'), beast('b3', 'Bear', '1'), beast('b4', 'Big Bear', '2'), beast('b5', 'Huge Beast', '6'), beast('b6', 'Huger Beast', '7'),
  beast('b7', 'Fen Lizard', '1/2', 'Tome of Things'),
  { id: 'm-spirit', type: 'monster', name: 'THING SPIRIT', source: 'Core Book', fields: { AC: '11' }, sections: [], text: '', raw: 'THING SPIRIT\nSmall Construct, Neutral\nAC 11\nHP 10\nSpeed 30 ft.\nActions\nHit. It hits.' },
  { id: 'm-hound', type: 'monster', name: 'Hell Hound', source: 'Monster Manual', fields: { AC: '15' }, sections: [], text: '', raw: 'Hell Hound\nMedium Fiend, Lawful Evil\nAC 15\nHP 58\nSpeed 50 ft.\nActions\nBite. It bites.' },
];
const lib = createLibrary({ entries: [...entries, ...extra] });
const names = (file, type) => file.library.entries.filter((e) => e.type === type).map((e) => e.name).sort();

const druid = (levels, sub) => {
  let c = newCharacter({ name: 'Rowan' });
  for (let i = 0; i < levels; i++) c = L.levelUp(c, lib, 'Druid').character;
  if (sub) c.subclasses.Druid = sub;
  return c;
};

test('a Druid gets Beasts up to the most they can ever reach; the sheet still limits by level', () => {
  const land = X.buildExport(druid(5, 'Circle of Stones'), lib, { sources: ['Core Book'] });
  assert.deepEqual(names(land.file, 'monster'), ['Bear', 'Cat', 'Fen Lizard', 'THING SPIRIT', 'Wolf']);
  assert.deepEqual(land.summary.wildShape, { cap: 1, count: 4 });
  const moon = X.buildExport(druid(5, 'Circle of Tides'), lib, { sources: ['Core Book'] });
  assert.equal(moon.summary.wildShape.cap, 6, 'Druid level 20 ÷ 3');
  assert.ok(names(moon.file, 'monster').includes('Huge Beast') && !names(moon.file, 'monster').includes('Huger Beast'));
  const mm = X.buildExport(druid(5, 'Circle of Stones'), lib, { sources: ['Core Book'], formsFrom: 'mm' });
  assert.ok(!names(mm.file, 'monster').includes('Fen Lizard'), 'Monster Manual only');
  // Before choosing a subclass: the highest of the subclasses in the export.
  assert.equal(X.buildExport(druid(2), lib, { sources: ['Core Book'] }).summary.wildShape.cap, 6);
  // In play, a level 6 Circle of Tides Druid can take CR 2.
  const c = druid(6, 'Circle of Tides');
  assert.equal(C.wildShapeLimits(lib, derive(c, lib)).maxCr, 2);
});

test('non-Druids get no Wild Shape Beasts; named stat blocks and DM picks go in', () => {
  let c = newCharacter({ name: 'Sam' });
  c = L.levelUp(c, lib, 'Warden').character;
  const r = X.buildExport(c, lib, { sources: ['Core Book'], monsters: [{ name: 'Hell Hound', source: 'Monster Manual' }] });
  assert.equal(r.summary.wildShape, null);
  assert.deepEqual(names(r.file, 'monster'), ['Hell Hound', 'THING SPIRIT']);
  assert.deepEqual([r.summary.autoMonsters, r.summary.extraMonsters], [['THING SPIRIT'], ['Hell Hound']]);
});

test('books: only ticked books, plus whatever the character already uses', () => {
  let c = newCharacter({ name: 'Sam' });
  c = L.levelUp(c, lib, 'Warden').character;
  c.inventory.push({ id: 'i1', name: 'Odd Ring', qty: 1 });
  const r = X.buildExport(c, lib, { sources: ['Core Book'] });
  assert.ok(names(r.file, 'item').includes('Odd Ring'), 'used, so kept though its book is not ticked');
  assert.ok(!names(r.file, 'spell').includes('Far Spell'));
  assert.ok(names(r.file, 'class').includes('Warden'), 'the class it uses (from Test Book)');
  assert.ok(names(r.file, 'class').includes('Druid'), 'classes they could multiclass into');
});

test('the player’s copy has no old-sheet record, DM settings or anything token-like', () => {
  const c = { ...druid(2), legacy: { _playerTokenEnc: 'abc', x: 1 }, dmExport: { sources: [] }, sync: { githubToken: 'ghp_x', repo: 'a/b' }, notes: { apiKey: 'k' } };
  const r = X.buildExport(c, lib, { sources: ['Core Book'] });
  const txt = JSON.stringify(r.file.character);
  assert.ok(!/legacy|dmExport|ghp_x|githubToken|apiKey|_playerTokenEnc/.test(txt));
  assert.equal(r.file.character.sync.repo, 'a/b');
  assert.equal(X.buildExport(c, lib, { sources: ['Core Book'], includeCharacter: false }).file.character, null);
});

test('a player’s library: the DM’s file is added, its copy of an entry wins', () => {
  const merged = X.mergeLibrary([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'b', v: 2 }, { id: 'c', v: 1 }]);
  assert.deepEqual(merged, [{ id: 'a', v: 1 }, { id: 'b', v: 2 }, { id: 'c', v: 1 }]);
});

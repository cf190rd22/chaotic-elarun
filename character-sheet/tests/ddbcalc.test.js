import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { derive } from '../lib/engine.js';
import { fromDdb, ddbDiffs, useDdbNumber, wearForAc } from '../lib/ddb.js';
import * as B from '../lib/build.js';

const T = '\t', hdr = ['Armor', 'Armor Class (AC)', 'Strength', 'Stealth', 'Weight', 'Cost'].join(T);
const lib = createLibrary({ entries: [...entries,
  { id: 'o-a', type: 'other', name: 'Armor', source: 'T', sections: [], fields: {}, text: ['##Armor', '###Light Armor (1 Minute to Don or Doff)', hdr,
    ['Leather Armor', '11 + Dex modifier', '—', '—', '10 lb.', '10 GP'].join(T), ['Studded Leather Armor', '12 + Dex modifier', '—', '—', '13 lb.', '45 GP'].join(T),
    '', '### Shield (Utilize Action to Don or Doff)', hdr, ['Shield', '+2', '—', '—', '6 lb.', '10 GP'].join(T)].join('\n') },
  { id: 'cu', type: 'item', name: 'Eagle Cuirass', source: 'T', fields: { Type: 'Armor (Studded Leather)', Rarity: 'Uncommon', Attunement: 'Requires Attunement' }, sections: [], text: 'A fine cuirass.' },
] });

// As D&D Beyond prints Vell: totals, its AC with the cuirass on, its HP, and a few numbers this sheet works out differently.
const ddb = () => ({ CharacterName: 'Vell', 'CLASS  LEVEL': 'Singer 3', RACE: 'Stoutfolk', BACKGROUND: 'Custom Background',
  STR: '8', DEX: '16', CON: '12', INT: '10', WIS: '10', CHA: '17', AC: '15', MaxHP: '30', ProfBonus: '+3', Init: '+5', 'Stealth ': '+5',
  FeaturesTraits1: '=== FEATS ===\n\n* Alert • TB', 'Eq Name0': 'Eagle Cuirass', 'Eq Qty0': '1',
  spellCastingClass0: 'Singer', spellSaveDC0: '14', spellAtkBonus0: '+5' });

test('D&D Beyond import: AC and HP are the sheet\'s own; D&D Beyond\'s numbers are kept and every difference is flagged live', () => {
  const { character: c } = fromDdb(ddb(), lib);
  assert.equal(c.acBase, null, 'AC is never copied in');
  assert.equal(c.adjust?.hpMax, undefined, 'nor HP as a hidden adjustment');
  assert.equal(c.importCheck.ddb.ac, 15);
  assert.equal(c.importCheck.ddb.scores.DEX, 16);
  // What's worn is read from D&D Beyond's AC: the magic suit (Studded Leather underneath) is put on.
  assert.equal(c.inventory.find((x) => x.name === 'Eagle Cuirass').equipped, true);
  const d = derive(c, lib);
  assert.equal(d.ac, 15);
  const diff = Object.fromEntries(ddbDiffs(c, lib).map((x) => [x.key, x]));
  assert.equal(diff.ac, undefined, 'AC agrees');
  assert.deepEqual([diff.pb.ours, diff.pb.theirs], [2, 3]);
  assert.deepEqual([diff['skill:Stealth'].ours, diff['skill:Stealth'].theirs], [d.skills.Stealth.bonus, 5]);
  assert.equal(diff['dc:Singer'].theirs, 14);
  assert.equal(diff.hp.theirs, 30); assert.equal(diff.hp.ours, d.hpMax); assert.equal(diff.hp.use, 'hp');
  assert.equal(diff.init, undefined, 'Initiative agrees (+5 with Alert)');
  // Fixing the cause clears the flag: take the cuirass off and AC is flagged; put it back and it's gone.
  const off = JSON.parse(JSON.stringify(c)); off.inventory[0].equipped = false;
  assert.deepEqual(ddbDiffs(off, lib).filter((x) => x.key === 'ac').map((x) => [x.ours, x.theirs]), [[derive(off, lib).ac, 15]]);
  // Ticked as checked: hidden until either number changes.
  const seen = JSON.parse(JSON.stringify(c)); seen.importCheck.seen = { pb: '2|3' };
  assert.ok(!ddbDiffs(seen, lib).some((x) => x.key === 'pb'));
});

test('D&D Beyond\'s AC or HP can be used instead, shown as in use, and undone', () => {
  let { character: c } = fromDdb(ddb(), lib);
  c.inventory[0].equipped = false;   // the sheet now works out less than D&D Beyond
  const calc = derive(c, lib).ac;
  const on = useDdbNumber(c, lib, 'ac', true);
  assert.equal(derive(on, lib).ac, 15);
  const row = ddbDiffs(on, lib).find((x) => x.key === 'ac');
  assert.deepEqual([row.ours, row.theirs, row.using], [calc, 15, true], 'still shown: the sheet\'s figure and that D&D Beyond\'s is in use');
  assert.equal(derive(useDdbNumber(on, lib, 'ac', false), lib).ac, calc);
  const hp = derive(c, lib).hpMax;
  const h = useDdbNumber(c, lib, 'hp', true);
  assert.equal(derive(h, lib).hpMax, 30);
  assert.equal(ddbDiffs(h, lib).find((x) => x.key === 'hp').ours, hp);
  const back = useDdbNumber(h, lib, 'hp', false);
  assert.equal(derive(back, lib).hpMax, hp);
  assert.equal(back.adjust?.hpMax, undefined);
});

test('a background chosen for an imported character comes out of its totals: scores unchanged, its feat not doubled', () => {
  const { character: c } = fromDdb(ddb(), lib);
  const bg = B.customBackground({ name: 'Custom Background', abilities: ['DEX', 'CON', 'CHA'], feat: 'Alert', skills: ['Insight', 'History'], tool: '' });
  const r = B.chooseBackground(c, lib, bg.name, [{ ab: 'DEX', value: 2 }, { ab: 'CHA', value: 1 }], bg).character;
  const d = derive(r, lib);
  assert.equal(d.scores.DEX, 16); assert.equal(d.scores.CHA, 17);
  assert.equal(r.abilities.base.DEX, 14); assert.equal(r.abilities.base.CHA, 16);
  assert.deepEqual(r.feats.map((x) => [x.name, x.origin || null]), [['Alert', 'background']]);
  // Changing it afterwards takes off exactly what it gave, and the new one's increases are new.
  const bg2 = B.customBackground({ name: 'Other', abilities: ['STR', 'DEX', 'CON'], feat: 'Alert', skills: ['Athletics', 'History'], tool: '' });
  const r2 = B.chooseBackground(r, lib, bg2.name, [{ ab: 'STR', value: 2 }, { ab: 'CON', value: 1 }], bg2).character;
  const d2 = derive(r2, lib);
  assert.deepEqual([d2.scores.STR, d2.scores.DEX, d2.scores.CON, d2.scores.CHA], [10, 14, 13, 16]);
});

test('an import an earlier version got wrong is mended once: scores, a doubled feat, a kept AC', () => {
  const { character: c0 } = fromDdb(ddb(), lib);
  // As the earlier version left it: the background's increases on top of the totals, Alert twice, D&D Beyond's AC kept.
  const c = JSON.parse(JSON.stringify(c0));
  c.background = 'Custom Background';
  c.abilities.bonuses = [{ ab: 'DEX', value: 2, source: 'Custom Background', origin: 'background' }, { ab: 'CHA', value: 1, source: 'Custom Background', origin: 'background' }];
  c.feats.push({ name: 'Alert (2nd)', origin: 'background', from: 'Custom Background' });
  c.trackers.push({ key: 'x', label: 'Alert (2nd)', link: 'Alert (2nd)', max: 1 });
  c.inventory[0].equipped = false; c.acBase = 15; delete c.acSource;
  delete c.importCheck.ddb.ac;
  assert.equal(derive(c, lib).scores.DEX, 18, 'too high before');
  const { character: m, notes } = B.mendImport(c, lib, { wear: wearForAc });
  const d = derive(m, lib);
  assert.equal(d.scores.DEX, 16); assert.equal(d.scores.CHA, 17);
  assert.deepEqual(m.feats.map((x) => [x.name, x.origin || null]), [['Alert', 'background']]);
  assert.equal(m.trackers.find((t) => t.key === 'x').link, 'Alert');
  assert.equal(m.acSource, 'calc'); assert.equal(m.importCheck.ddb.ac, 15);
  assert.equal(m.inventory[0].equipped, true, 'the armour that gives D&D Beyond\'s AC is put on');
  assert.equal(d.ac, 15);
  assert.equal(notes.length, 3);
  assert.ok(m.importCheck.items.some((x) => /Taken back off/.test(x.text)));
  assert.equal(B.mendImport(m, lib, { wear: wearForAc }).character, m, 'once only');
});

test('a character with an Import check only from a library update is not treated as imported', () => {
  const bg = B.customBackground({ name: 'Custom Background', abilities: ['DEX', 'CON', 'CHA'], feat: 'Alert', skills: ['Insight', 'History'], tool: '' });
  let c = B.startCharacter({});
  c.abilities.base.DEX = 14;
  c.importCheck = { from: 'a library update', items: [], matches: [] };
  const r = B.chooseBackground(c, lib, bg.name, [{ ab: 'DEX', value: 2 }], bg).character;
  assert.equal(derive(r, lib).scores.DEX, 16, 'the increase is added, not taken off');
  assert.equal(B.mendImport(r, lib).character, r);
});

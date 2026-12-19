import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { derive } from '../lib/engine.js';
import { newCharacter } from '../lib/character.js';
import * as L from '../lib/levelup.js';
import * as C from '../lib/companions.js';
import * as S from '../lib/statblock.js';
import * as P from '../lib/play.js';
import { migrateOldCharacter } from '../lib/migrate-old.js';

/* Made-up stat blocks in the DM database's shapes: plain 2024-style text, markdown, and a block inside a feature. */
const T = '\t';
const pup = ['FIRE PUP', 'Medium Beast, Unaligned', 'AC 13 Initiative +2 (12)', 'HP 22 (4d8 + 4)', 'Speed 40 ft.',
  `ABILITY${T}SCORE${T}MOD${T}SAVE`, `STR${T}14${T}+2${T}+2`, `DEX${T}14${T}+2${T}+2`, `CON${T}12${T}+1${T}+1`, `ABILITY${T}SCORE${T}MOD${T}SAVE`, `INT${T}3${T}-4${T}-4`, `WIS${T}12${T}+1${T}+3`, `CHA${T}6${T}-2${T}-2`,
  'Skills Perception +3', 'Senses Darkvision 60 ft.; Passive Perception 13', 'Languages None', 'CR 1/2 (XP 100; PB +2)',
  'Traits', 'Keen Nose. The pup has Advantage on Wisdom (Perception) checks that rely on smell.',
  'Actions', 'Bite. Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Piercing damage plus 3 (1d6) Fire damage.',
  'Ember Breath (1/Long Rest). Dexterity Saving Throw: DC 11, each creature in a 15-foot Cone. Failure: 7 (2d6) Fire damage.'].join('\n');
const spirit = ['TEST SPIRIT', 'Small Beast, Neutral', 'AC 11 + the spell’s level', 'HP 20 (Air only) or 30 (Land only) + 5 for each spell level above 2', 'Speed 30 ft.; Climb 30 ft. (Land only); Fly 60 ft. (Air only)',
  `MOD${T}SAVE`, `STR${T}18${T}+4${T}+4`, `DEX${T}11${T}+0${T}+0`, `CON${T}16${T}+3${T}+3`, `MOD${T}SAVE`, `INT${T}4-3${T}-3`, `WIS${T}14${T}+2${T}+2`, `CHA${T}5${T}-3${T}-3`,
  'CR None (XP 0; PB equals your Proficiency Bonus)', 'Traits', 'Flyby (Air Only). It doesn’t provoke Opportunity Attacks.', 'Pack Tactics (Land Only). Advantage with an ally nearby.',
  'Actions', 'Multiattack. The spirit makes a number of Rend attacks equal to half this spell’s level (round down).',
  'Rend. Melee Attack Roll: Bonus equals your spell attack modifier, reach 5 ft. Hit: 1d8 + 4 + the spell’s level Piercing damage.'].join('\n');
const extra = [
  { id: 'm-pup', type: 'monster', name: 'FIRE PUP', source: 'Test Book', fields: { Size: 'Medium', 'Creature Type': 'Beast', AC: '13' }, sections: [], text: '', raw: pup },
  { id: 'm-spirit', type: 'monster', name: 'TEST SPIRIT', source: 'Test Book', fields: { AC: '11 + the spell’s level' }, sections: [], text: '', raw: spirit },
  { id: 'm-md', type: 'monster', name: 'Marsh Hound', source: 'Third Book', fields: { AC: '14 (natural armor)' }, sections: [], text: '',
    raw: '# Marsh Hound\n\n*Medium* *Monstrosity* *neutral*\n\n- **Armor Class:** 14 (natural armor)\n- **Hit Points:** 33 (6d8+6)\n- **Speed:** walk 40 ft.\n\n| STR | DEX | CON | INT | WIS | CHA |\n| --- | --- | --- | --- | --- | --- |\n| 15 (+2) | 13 (+1) | 13 (+1) | 4 (-3) | 12 (+1) | 6 (-2) |\n\n- **Senses:** passive Perception 11\n\n### Actions\n\n- **Bite:** Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 7 (2d4+2) piercing damage.' },
  { id: 'm-lore', type: 'monster', name: 'Hounds', source: 'Test Book', fields: {}, sections: [], text: '', raw: 'Hounds\nPack hunters of the marsh.' },
  { id: 'sub-bw', type: 'subclass', name: 'Beastwarden', source: 'Test Book', fields: { Class: 'Warden' }, text: '',
    sections: [{ heading: 'Subclass Features', intro: '', items: [{ name: 'Bonded Beast', level: 3, text: [
      'A beast joins you. Choose its stat block below.', 'Beast of the Fen', 'Medium Beast, Neutral', 'AC 12 plus your Wisdom modifier',
      'HP 5 plus five times your Warden level (the beast has a number of Hit Dice [d8s] equal to your Warden level)', 'Speed 40 ft., Swim 40 ft.',
      `MOD${T}SAVE`, `STR${T}14${T}+2${T}+2`, `DEX${T}14${T}+2${T}+2`, `CON${T}15${T}+2${T}+2`, `MOD${T}SAVE`, `INT${T}8${T}-1${T}-1`, `WIS${T}14${T}+2${T}+2`, `CHA${T}11${T}+0${T}+0`,
      'Languages Understands the languages you know', 'CR None (XP 0; PB equals your Proficiency Bonus)',
      'Traits', 'Fen Bond. Add your Proficiency Bonus to any ability check or saving throw the beast makes.',
      'Actions', 'Beast’s Strike. Melee Attack Roll: Bonus equals your spell attack modifier, reach 5 ft. Hit: 1d8 + 2 plus your Wisdom modifier Piercing damage.'].join('\n') }] }] },
  { id: 'sp-call', type: 'spell', name: 'Call Spirit', source: 'Test Book', fields: { Level: '2', Classes: 'Warden' }, sections: [], text: 'A spirit appears and uses the Test Spirit stat block. Choose Air or Land.' },
  { id: 'sp-fam', type: 'spell', name: 'Find Familiar', source: 'Test Book', fields: { Level: '1', Classes: 'Warden' }, sections: [], text: 'You gain the service of a familiar, a spirit that takes an animal form you choose: Fire Pup, Goblin, or another Beast.' },
];
const lib = createLibrary({ entries: [...entries, ...extra] });

const warden = (levels = 5) => {
  let c = newCharacter({ name: 'W' });
  c.abilities.base = { STR: 10, DEX: 14, CON: 12, INT: 10, WIS: 16, CHA: 8 };
  for (let i = 0; i < levels; i++) c = L.levelUp(c, lib, 'Warden').character;
  c.subclasses.Warden = 'Beastwarden';
  return c;
};

test('stat blocks are read from plain text, markdown and the database fields', () => {
  const b = S.blockFromEntry(lib.find('monster', 'FIRE PUP'));
  assert.deepEqual([b.name, b.meta, b.ac, b.hp, b.scores.STR, b.saves.WIS], ['Fire Pup', 'Medium Beast, Unaligned', '13', '22 (4d8 + 4)', 14, '+3']);
  assert.deepEqual(b.sections.map((s) => s.items.map((i) => i.name)), [['Keen Nose'], ['Bite', 'Ember Breath (1/Long Rest)']]);
  const m = S.blockFromEntry(lib.find('monster', 'Marsh Hound'));
  assert.deepEqual([m.ac, m.hp, m.scores.STR, m.scores.CHA, m.sections[0].items[0].name], ['14 (natural armor)', '33 (6d8+6)', 15, 6, 'Bite']);
  assert.equal(S.scaleBlock(m).acValue, 14);
  // "INT 4-3 -3" (a cell run together in the database's text) still reads as 4.
  assert.equal(S.blockFromEntry(lib.find('monster', 'TEST SPIRIT')).scores.INT, 4);
  // A lore page with no stat block isn't kept for players.
  assert.equal(lib.find('monster', 'Hounds'), null);
});

test('numbers that depend on the spell level and the variant', () => {
  const raw = S.blockFromEntry(lib.find('monster', 'TEST SPIRIT'));
  assert.deepEqual(S.blockVariants(raw), ['Air', 'Land']);
  const land = S.scaleBlock(raw, { spellLevel: 4, spellAttack: 7, pb: 3 }, 'Land');
  assert.deepEqual([land.acValue, land.hpMax, land.speed, land.pb], [15, 40, '30 ft., Climb 30 ft. (Land only)', 3]);
  assert.deepEqual(land.sections[0].items.map((i) => i.name), ['Pack Tactics (Land Only)']);
  assert.match(land.sections[1].items[0].text, /equal to 2\./);
  assert.match(land.sections[1].items[1].text, /Melee Attack Roll: \+7, reach 5 ft\. Hit: 1d8 \+ 8 Piercing/);
  const air = S.scaleBlock(raw, { spellLevel: 2 }, 'Air');
  assert.deepEqual([air.hpMax, air.speed], [20, '30 ft., Fly 60 ft. (Air only)']);
});

test('a block inside a feature grows with the class level and uses your Wisdom', () => {
  let c = warden(5);
  let d = derive(c, lib);
  const opts = C.companionOptions(c, lib, d);
  const o = opts.find((x) => x.label === 'Beast of the Fen');
  assert.ok(o, 'offered from the Bonded Beast feature');
  c = C.addCompanion(c, { kind: o.kind, ref: o.ref, cls: o.cls, nickname: 'Moss' }).character;
  let v = C.companionView(c, lib, d, c.companions[0]);
  // AC 12 + WIS 3; HP 5 + 5 × 5; attack = spell attack (PB 3 + WIS 3); damage 1d8 + 2 + 3; saves + PB (Fen Bond).
  assert.deepEqual([v.name, v.blockName, v.block.acValue, v.hpMax, v.block.saveMods.STR], ['Moss', 'Beast of the Fen', 15, 30, 2 + 3]);
  assert.match(v.block.sections[1].items[0].text, /\+6, reach 5 ft\. Hit: 1d8 \+ 5 Piercing/);
  c = L.levelUp(c, lib, 'Warden').character; d = derive(c, lib);
  v = C.companionView(c, lib, d, c.companions[0]);
  assert.equal(v.hpMax, 35, 'level 6: 5 + 5 × 6');
});

test('spells offer their stat blocks and familiar forms', () => {
  let c = warden(5);
  c.spells.push({ name: 'Call Spirit', from: 'Warden', prepared: true }, { name: 'Find Familiar', from: 'Warden', prepared: true });
  const d = derive(c, lib);
  const opts = C.companionOptions(c, lib, d);
  const sp = opts.find((x) => x.label === 'Test Spirit');
  assert.deepEqual([sp.kind, sp.spell, sp.spellLevel], ['summon', 'Call Spirit', 2]);
  assert.ok(opts.some((x) => x.kind === 'familiar' && x.label === 'Fire Pup'));
  c = C.addCompanion(c, { kind: 'summon', ref: sp.ref, spell: sp.spell, spellLevel: 3, cls: 'Warden' }).character;
  let v = C.companionView(c, lib, d, c.companions[0]);
  assert.equal(v.needsVariant, true, 'asks which form (Air or Land)');
  c = C.updateCompanion(c, c.companions[0].id, { variant: 'Air' }).character;
  v = C.companionView(c, lib, d, c.companions[0]);
  assert.deepEqual([v.block.acValue, v.hpMax], [14, 25]);
});

test('companion HP, temporary HP, limited uses and rests', () => {
  let c = warden(5);
  c = C.addCompanion(c, { kind: 'companion', ref: { type: 'monster', name: 'FIRE PUP' }, nickname: 'Cinder' }).character;
  const id = c.companions[0].id;
  c = C.companionTemp(c, id, 4).character;
  c = C.companionDamage(c, id, 10, 22).character;
  assert.deepEqual([c.companions[0].hp, c.companions[0].temp], [16, 0]);
  c = C.useCompanionAbility(c, id, 'Ember Breath (1/Long Rest)', 1, 1).character;
  c = P.shortRest(c, lib).character;
  assert.equal(c.companions[0].used['Ember Breath (1/Long Rest)'], 1, 'a short rest doesn’t bring back a long-rest use');
  c = P.longRest(c, lib).character;
  assert.deepEqual([c.companions[0].hp, c.companions[0].used], [null, {}]);
  assert.equal(C.companionView(c, lib, derive(c, lib), c.companions[0]).hp, 22);
});

test('old sheet stat blocks: nicknamed homebrew kept as its own copy, then linked to the database keeping nickname and HP', () => {
  const old = { id: 3, name: 'Old', cls: 'Warden', level: 3, level1: 3, abilities: { Wisdom: { score: 14 } }, hp: 20,
    statblocks: [
      { name: 'Raggy', hpMax: 58, hpCur: 48, isFamiliar: true, hideHp: false, _sbData: { name: 'Raggy', subtitle: 'Medium, Lawful Doggo', ac: '15', hp: '58', speeds: { walk: '50' }, str: '17', dex: '12', con: '14', int: '6', wis: '13', cha: '6', cr: '3', traits: [], actions: [{ name: 'Bite', desc: 'Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) piercing damage.' }, { name: 'Fire Breath (1/Long Rest)', desc: 'DC 12 Dexterity save, 17 (5d6) fire damage.' }] } },
      { name: 'Fire Pup', hpMax: 0, hpCur: 0, isFamiliar: true, hideHp: true, _sbData: { name: 'Fire Pup', ac: '13', hp: '22', str: '14', dex: '14', con: '12', int: '3', wis: '12', cha: '6', cr: '1/2' } },
    ] };
  let c = migrateOldCharacter(old, {}, lib);
  const [raggy, pup2] = c.companions;
  assert.deepEqual([raggy.ref.type, raggy.kind, raggy.hp, pup2.ref.type, pup2.ref.name, pup2.kind], ['own', 'companion', 48, 'monster', 'FIRE PUP', 'companion']);
  let d = derive(c, lib);
  let v = C.companionView(c, lib, d, raggy);
  assert.deepEqual([v.name, v.block.acValue, v.hpMax, v.hp], ['Raggy', 15, 58, 48]);
  assert.ok(v.block.sections[0].items[1].uses);
  // Link Raggy to a database block: the name and current HP stay, the old copy is kept to go back to.
  c = C.relinkCompanion(c, raggy.id, { type: 'monster', name: 'Marsh Hound' }).character;
  v = C.companionView(c, lib, d, c.companions[0]);
  assert.deepEqual([v.name, v.blockName, v.nicknamed, v.block.acValue, v.hpMax, v.hp, !!c.companions[0].own], ['Raggy', 'Marsh Hound', true, 14, 33, 33, true]);
  c = C.relinkCompanion(c, raggy.id, { type: 'own' }).character;
  assert.equal(C.companionView(c, lib, d, c.companions[0]).hpMax, 58);
});

test('Wild Shape forms: no HP of their own, your mental scores, a use spent and temporary HP on transforming', () => {
  const druidLib = createLibrary({ entries: [...entries, ...extra, { id: 'c-druid', type: 'class', name: 'Druid', source: 'Test Book', text: '',
    fields: { 'Hit Point Die': 'D8 per Druid level', 'Saving Throw Proficiencies': 'Intelligence and Wisdom' },
    table: { headers: ['Level', 'Proficiency Bonus', 'Class Features', 'Wild Shape'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '—', i ? '2' : '—']) },
    sections: [{ heading: 'Class Features', intro: '', items: [{ name: 'Wild Shape', level: 2, text: `You shape-shift.\nBeast Shapes\nDruid Level${T}Known Forms${T}Max CR${T}Fly Speed\n2${T}4${T}1/4${T}No\n4${T}6${T}1/2${T}No\n8${T}8${T}1${T}Yes` }] }] }] });
  let c = newCharacter({ name: 'D' });
  c.abilities.base = { STR: 8, DEX: 14, CON: 12, INT: 12, WIS: 17, CHA: 10 };
  for (let i = 0; i < 4; i++) c = L.levelUp(c, druidLib, 'Druid').character;
  let d = derive(c, druidLib);
  const lim = C.wildShapeLimits(druidLib, d);
  assert.deepEqual(lim, { known: 6, maxCr: 0.5, fly: false });
  assert.equal(C.formFits(S.blockFromEntry(druidLib.find('monster', 'FIRE PUP')), lim), true);
  c = C.addCompanion(c, { kind: 'form', ref: { type: 'monster', name: 'FIRE PUP' } }).character;
  const v = C.companionView(c, druidLib, d, c.companions[0]);
  assert.deepEqual([v.hpMax, v.block.scores.WIS, v.block.scores.STR], [null, 17, 14]);
  c.trackers.push({ key: 'ws', label: 'Wild Shape', type: 'boxes', max: 2, reset: 'long' });
  d = derive(c, druidLib);
  const r = C.transform(c, d, c.companions[0].id);
  assert.deepEqual([r.character.play.form, r.character.play.temp], [c.companions[0].id, 4]);
  assert.equal(C.revert(r.character).character.play.form, undefined);
});

test('attack and damage text becomes rollable parts', () => {
  const parts = S.rollableParts('Melee Attack Roll: +4, reach 5 ft. Hit: 5 (1d6 + 2) Piercing damage plus 3 (1d6) Fire damage.');
  assert.deepEqual(parts.filter((p) => p.t !== 'text').map((p) => [p.t, p.v, p.type ?? null]), [['hit', 4, null], ['dmg', '1d6+2', 'Piercing'], ['dmg', '1d6', 'Fire']]);
  assert.deepEqual(S.usesOf('Fell Glare (Fiend Only; Recharges after a Long Rest)'), { max: 1, reset: 'long' });
  assert.deepEqual(S.usesOf('Fire Breath (Recharge 5–6)'), { max: 1, recharge: 5 });
});

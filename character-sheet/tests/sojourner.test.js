import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary, casterType, tableSlots } from '../lib/library.js';
import { newCharacter, addLevel } from '../lib/character.js';
import { derive } from '../lib/engine.js';
import { defences } from '../lib/defences.js';
import { classSpellList, subclassSpells, syncSubclassSpells, prepLimits } from '../lib/spells.js';
import * as SP from '../lib/spirits.js';

// The Sojourner as the DM's class text gives it: an older-style table ("1st" … "5th") with Spirits and Spells Known.
const SLOTS = [[2], [2], [3], [3], [4, 2], [4, 2], [4, 3], [4, 3], [4, 3, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2], [4, 3, 3, 3, 2]];
const soj = { id: 'cls-soj', type: 'class', name: 'Sojourner', source: 'Homebrew', fields: { 'Hit Point Die': 'D8 per Sojourner level', 'Saving Throw Proficiencies': 'Wisdom and Charisma' },
  table: { headers: ['Level', 'Proficiency Bonus', 'Features', 'Spirits', 'Cantrips', 'Spells Known', '1st', '2nd', '3rd', '4th', '5th'],
    rows: SLOTS.map((s, i) => [String(i + 1), '+2', '', String(SP.SPIRIT_COUNTS[i]), '2', String(3 + i), ...[0, 1, 2, 3, 4].map((k) => s[k] ? String(s[k]) : '—')]) },
  sections: [{ heading: 'Class Features', intro: '', items: [{ name: 'Spellcasting', level: 1, text: 'Charisma is your spellcasting ability for your Sojourner spells.' }, { name: 'Harmonic Nexus', level: 3, text: 'When you have one of your spirits drift with another creature, you continue to gain the benefits.' }] }], text: '' };
const spell = (name, Level) => ({ id: 'sp-' + name, type: 'spell', name, source: 'PHB', fields: { Level, Classes: 'Wizard' }, sections: [], text: '' });
const L = createLibrary({ entries: [...entries, soj, spell('Message', 'Cantrip'), spell('Fire Bolt', 'Cantrip'), spell('Bless', '1'), spell('Feather Fall', '1'), spell('Burning Hands', '1'), spell('Fireball', '3'), spell('Purify Food and Drink', '1'), spell('Enthrall', '2')] });
const make = (lv, spirits = []) => { let c = newCharacter({ name: 'Soj' }); c.abilities.base.CHA = 16; c.abilities.base.DEX = 14; for (let i = 0; i < lv; i++) c = addLevel(c, L, 'Sojourner').character; c.spirits = spirits; return c; };

test('Sojourner: the class table\'s "1st"… columns are spell slots, a half caster; Spells Known counts', () => {
  assert.equal(casterType(soj), 'half');
  assert.deepEqual(tableSlots(soj, 5), [4, 2]);
  const d = derive(make(5), L);
  assert.deepEqual(d.slots, [4, 2]);
  assert.equal(prepLimits(d).Sojourner.prepared, 7);
});

test('Sojourner: the spirits are read from the class text; how many from the Spirits column', () => {
  const defs = SP.spiritDefs(L);
  assert.equal(defs.length, 10);
  assert.deepEqual(defs.map((s) => s.name), ['Companion', 'Empyrean', 'Fallen', 'Hellion', 'Tectonic', 'Torrent', 'Verdant', 'Wildfire', 'Wyrm', 'Zephyr']);
  const w = defs.find((s) => s.name === 'Wildfire');
  assert.equal(w.cantrip, 'Fire Bolt'); assert.equal(w.benefitName, 'Blazing Spirit');
  assert.deepEqual(w.spells.map((x) => x.level), [1, 5, 9, 13, 17]);
  assert.equal(SP.spiritCount(make(1), L), 1);
  assert.equal(SP.spiritCount(make(6), L), 3);
  assert.equal(SP.spiritCount(newCharacter({ name: 'x' }), L), 0);
});

test('Sojourner: spirits give their cantrip, add their expanded spells by level, and the benefits apply', () => {
  const c = make(5, ['Wildfire', 'Zephyr']);
  // Bonus cantrips: always known.
  const want = subclassSpells(c, L).filter((s) => s.from === 'Sojourner').map((s) => s.name);
  assert.ok(want.includes('Fire Bolt') && !want.includes('Gust'.toLowerCase()));
  const synced = syncSubclassSpells(c, L).character;
  assert.ok(synced.spells.some((s) => s.name === 'Fire Bolt' && s.always));
  // The class list: from the class text (no spell in the database names the Sojourner), plus the spirits' spells.
  const base = classSpellList(L, 'Sojourner', 1).map((e) => e.name);
  assert.ok(base.includes('Bless') && base.includes('Feather Fall') && base.includes('Message'));   // "Featherfall" in the class text
  assert.ok(!base.includes('Burning Hands'));
  const withSpirits = classSpellList(L, 'Sojourner', 3, SP.spiritListSpells(c, L)).map((e) => e.name);
  assert.ok(withSpirits.includes('Burning Hands'));
  assert.ok(!withSpirits.includes('Fireball'));   // the Wildfire's 9th-level spell, not at Sojourner 5
  // Benefits: Wildfire +PB Initiative, Zephyr +5 ft Speed.
  const d0 = derive(make(5), L), d = derive(c, L);
  assert.equal(d.initiative - d0.initiative, 3);
  assert.equal(d.speed - d0.speed, 5);
});

test('Sojourner: a spirit drifting with an ally gives you nothing until Harmonic Nexus (level 3); saves show in Defences', () => {
  const c = make(2, ['Wyrm', 'Wildfire']);
  assert.ok(defences(c, L).saves.some((s) => /Advantage on saves against being charmed or frightened/i.test(s.what) && /Wyrm/.test(s.why)));
  const away = { ...c, spiritsAway: ['Wildfire'] };
  assert.equal(derive(away, L).initiative, derive(make(2), L).initiative);
  const nexus = { ...make(3, ['Wyrm', 'Wildfire']), spiritsAway: ['Wildfire'] };
  assert.equal(derive(nexus, L).initiative - derive(make(3), L).initiative, 2);
});

test('Sojourner: the database wins when its class text has the spirits', () => {
  const own = { ...soj, id: 'cls-soj2', sections: [...soj.sections, { heading: 'Harmonic Spirits', intro: '', items: [{ name: 'Spirits', level: 1, text: 'The Owl\nA watcher.\nBonus Cantrip. You learn the light cantrip.\nWise Spirit. The creature the Owl is drifting with has advantage on Wisdom saving throws.\nSojourner Level\tSpells\n1st\tBless\n\nThe Fox\nA trickster.\nBonus Cantrip. You learn the minor illusion cantrip.\nSly Spirit. The creature the Fox is drifting with ignores difficult terrain.' }] }] };
  const L2 = createLibrary({ entries: [...entries, own] });
  assert.deepEqual(SP.spiritDefs(L2).map((s) => s.name), ['Owl', 'Fox']);
  assert.equal(SP.spiritDefs(L2)[1].cantrip, 'Minor Illusion');
});

test('Sojourner level up: spirits are picked from the spirits (count from the Spirits column), languages with the language picker', async () => {
  const LU = await import('../lib/levelup.js');
  const { renderDesc } = await import('../lib/richtext.js');
  const own = { ...soj, id: 'cls-soj3', sections: [{ heading: 'Class Features', intro: '', items: [
    ...soj.sections[0].items,
    { name: 'Harmonic Spirits', level: 1, text: 'You gain one spirit of your choice. When you gain certain Sojourner levels, you gain additional spirits of your choice, as shown in the Spirits column.\n### Spiritual Drift\nYour spirits drift with you.' },
    { name: 'Song of the Spirits', level: 2, text: 'You learn two languages of your choice.\nEach time your proficiency bonus increases, you learn an additional language of your choice.' },
  ] }] };
  const L3 = createLibrary({ entries: [...entries, own] });
  let c = newCharacter({ name: 'S' });
  const kinds = [];
  for (let i = 0; i < 6; i++) { const r = LU.levelUp(c, L3, 'Sojourner'); c = { ...r.character, pending: [] }; kinds.push(r.pending.filter((p) => ['spirits', 'languages', 'choice'].includes(p.kind)).map((p) => `${p.kind}:${p.count}`)); }
  assert.deepEqual(kinds[0], ['spirits:1']);              // level 1: one spirit (the feature and the column, once)
  assert.deepEqual(kinds[1], ['languages:2', 'spirits:1']); // level 2: two languages, a second spirit
  assert.deepEqual(kinds[2], []);
  assert.deepEqual(kinds[4], ['languages:1']);             // level 5: Proficiency Bonus +3, one more language
  assert.deepEqual(kinds[5], ['spirits:1']);               // level 6: a third spirit
  // "### Expanded Spells" is a heading, not text.
  assert.ok(!renderDesc('Intro.\n### Spiritual Drift\nYour spirits drift with you.').includes('###'));
});

test('Choices of languages, skills or tools land in their own sections; old notes move there', async () => {
  const LU = await import('../lib/levelup.js');
  assert.equal(LU.sectionChoice(LU.readChoice('You learn three languages of your choice.'), 'Linguist').kind, 'languages');
  assert.equal(LU.sectionChoice(LU.readChoice('You gain two skills of your choice.'), 'X').kind, 'skills');
  const t = LU.sectionChoice(LU.readChoice('You learn one Musical Instrument of your choice.'), 'X');
  assert.equal(t.kind, 'tools'); assert.equal(t.what, 'Musical Instrument');
  assert.equal(LU.sectionChoice(LU.readChoice('You gain one spirit of your choice.'), 'X'), null);
  assert.ok(LU.featChoices({ name: 'Linguist', text: 'You learn three languages of your choice.' }).some((p) => p.kind === 'languages' && p.count === 3));
  // Notes typed before the language picker existed move into Languages.
  const own = { ...soj, id: 'cls-soj4', sections: [{ heading: 'Class Features', intro: '', items: [...soj.sections[0].items,
    { name: 'Song of the Spirits', level: 2, text: 'You learn two languages of your choice.' }] }] };
  const L4 = createLibrary({ entries: [...entries, own] });
  let c = newCharacter({ name: 'S' });
  c.levels = [{ cls: 'Sojourner', choices: {} }, { cls: 'Sojourner', choices: {} }];
  c.proficiencies.languages = ['Common'];
  c.custom = { features: [{ name: 'Song of the Spirits (level 2 Sojourner)', text: 'Dwarvish, giant', group: 'Song of the Spirits', levelIndex: 1 }, { name: 'Other', text: 'keep me', group: 'Other' }], actions: [], notes: '' };
  const r = LU.moveNotedChoices(c, L4);
  assert.deepEqual(r.character.proficiencies.languages, ['Common', 'Dwarvish', 'Giant']);
  assert.deepEqual(r.character.custom.features.map((f) => f.name), ['Other']);
  assert.equal(LU.moveNotedChoices(r.character, L4).moved.length, 0);
});

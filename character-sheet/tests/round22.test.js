import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import { skillChoices, removeFeat, chooseSubclass, requestSubclass } from '../lib/levelup.js';

const lib = createLibrary({ entries: [
  { id: 1, type: 'class', name: 'Fighter', source: 'Player’s Handbook', fields: { 'Hit Point Die': 'D10', 'Skill Proficiencies': 'Choose 2: Acrobatics, Animal Handling, Athletics, History, Insight, Intimidation, Persuasion, Perception, or Survival' }, sections: [{ name: 'Fighter Class Features', items: [{ name: 'Fighter Subclass', level: 3, text: 'You gain a Fighter subclass of your choice.' }, { name: 'Ability Score Improvement', level: 4, text: 'You gain the Ability Score Improvement feat or another feat of your choice.' }] }] },
  { id: 2, type: 'subclass', name: 'Battle Master', source: 'Player’s Handbook', fields: { Class: 'Fighter' }, sections: [{ name: 'Features', items: [{ name: 'Student of War', level: 3, text: 'You gain proficiency with one type of Artisan’s Tools of your choice, and you gain proficiency in one skill of your choice from the skills available to Fighters at level 1.' }] }] },
  { id: 3, type: 'feat', name: 'Alert', source: 'Player’s Handbook', fields: { Category: 'Origin Feat' }, text: 'Initiative Proficiency.' },
  { id: 4, type: 'feat', name: 'Actor', source: 'Player’s Handbook', fields: { Category: 'General Feat' }, text: 'Ability Score Increase. Increase your Charisma score by 1.' },
] });

test('skill choices in class and subclass features are read, with their lists', () => {
  assert.deepEqual(skillChoices('You also gain proficiency in one of the following skills of your choice: Animal Handling, Nature, or Survival.').map((x) => [x.count, x.from]), [[1, ['Animal Handling', 'Nature', 'Survival']]]);
  assert.equal(skillChoices('You gain proficiency with three skills of your choice.')[0].count, 3);
  assert.deepEqual(skillChoices('You gain proficiency in two skills of your choice from the following list: Deception, History, or Stealth.')[0].from, ['Deception', 'History', 'Stealth']);
  assert.deepEqual(skillChoices('You gain proficiency in the Arcana skill or one skill of your choice from the skills available to Clerics at level 1.', () => ['Insight', 'Religion'])[0].from, ['Arcana', 'Insight', 'Religion']);
  // Only if you already have one: not a free choice. Nor a bonus to checks ("Arcana or Nature" checks get it both).
  assert.equal(skillChoices('You gain proficiency in the Arcana and Nature skills. If you already have one of these proficiencies, you instead gain proficiency in a different skill of your choice.').length, 0);
  assert.equal(skillChoices('Your mystical connection to nature gives you a bonus to your Intelligence (Arcana or Nature) checks.').length, 0);
  assert.equal(skillChoices('The commoner has proficiency in one skill of the DM’s choice.').length, 0);
});

const fighter = (n) => ({ id: 'f', name: 'Bo', levels: Array.from({ length: n }, () => ({ cls: 'Fighter', hp: { method: 'avg' }, choices: {} })), subclasses: {},
  abilities: { base: { STR: 15, DEX: 14, CON: 13, INT: 10, WIS: 12, CHA: 8 }, bonuses: [] }, proficiencies: { skills: {}, saves: [], tools: [], armor: [], weapons: [], languages: [] }, spells: [], trackers: [], feats: [], pending: [], origins: {} });

test('choosing Battle Master asks for its skill, from the Fighter list', () => {
  const c = requestSubclass(fighter(3), lib, 'Fighter');
  const ch = c.character || c;
  const p = (ch.pending || []).find((x) => x.kind === 'subclass');
  const r = chooseSubclass(ch, lib, p.id, 'Battle Master');
  const sk = r.pending.find((x) => x.kind === 'skills');
  assert.ok(sk, 'a skill choice');
  assert.equal(sk.count, 1);
  assert.ok(sk.from.includes('Athletics') && !sk.from.includes('Arcana'));
});

test('remove any feat: a level feat goes with its increases and the choice opens again', () => {
  const c = fighter(4);
  c.feats = [{ name: 'Actor', levelIndex: 3, from: 'Fighter 4' }, { name: 'Alert', origin: 'background', from: 'Soldier' }, { name: 'Lucky' }];
  c.abilities.bonuses = [{ ab: 'CHA', value: 1, source: 'Actor', levelIndex: 3 }, { ab: 'STR', value: 2, source: 'Soldier', origin: 'background' }];
  c.levels[3].choices.feats = ['Actor'];
  const r = removeFeat(c, lib, 'Actor');
  assert.deepEqual(r.character.feats.map((f) => f.name), ['Alert', 'Lucky']);
  assert.deepEqual(r.character.abilities.bonuses.map((b) => b.ab), ['STR']);
  const p = r.character.pending.find((x) => x.id === r.reopened);
  assert.equal(p.kind, 'feat'); assert.equal(p.levelIndex, 3);
  const b = removeFeat(r.character, lib, 'Alert');
  assert.equal(b.character.pending.find((x) => x.id === b.reopened).origin, 'background');
  assert.deepEqual(b.character.abilities.bonuses.map((x) => x.ab), ['STR'], 'background increases stay');
  const o = removeFeat(b.character, lib, 'Lucky');   // from the old sheet: just goes
  assert.equal(o.reopened, null);
  assert.equal(o.character.feats.length, 0);
});

import { unreadChoices } from '../lib/levelup.js';
test('a choice the sheet can’t read is flagged to check; uses and targets are not', () => {
  assert.equal(unreadChoices('Choose two level 3 spells in your spellbook as your signature spells.').length, 1);
  assert.equal(unreadChoices('You know Thieves’ Cant and one other language of your choice.').length, 1);
  for (const t of ['Each Undead of your choice within 30 feet of you must make a Wisdom saving throw.',
    'The transformation ends early if you choose to end it (no action required).',
    'The extra damage is Necrotic or Radiant; you choose the type each time you deal the damage.',
    'Whenever you finish a Long Rest, choose one of the following options.',
    'Immediately after you cast a Sorcerer spell, you can create an effect of your choice from the table.']) assert.equal(unreadChoices(t).length, 0, t);
});

import { speciesChoices } from '../lib/build.js';
import { featChoices } from '../lib/levelup.js';
test('flags in species and feats too; Skill Expert asks for Expertise', () => {
  const sp = { name: 'Wanderer', type: 'species', fields: { Size: 'Medium' }, text: 'As a Wanderer, you have these special traits.\nFar Tongue. You know one extra language of your choice.\nSturdy. Your Hit Point maximum increases by 1.' };
  // "one extra language of your choice": a language pick now, not a flag.
  assert.equal(speciesChoices(sp).filter((p) => p.kind === 'confirm').length, 0);
  const f = speciesChoices(sp).filter((p) => p.kind === 'languages');
  assert.equal(f.length, 1); assert.equal(f[0].feature, 'Far Tongue');
  const ea = featChoices({ name: 'Elemental Adept', text: 'Ability Score Increase. Increase your Intelligence, Wisdom, or Charisma score by 1.\nEnergy Mastery. Choose one of the following damage types: Acid, Cold, Fire, Lightning, or Thunder.' });
  // Its listed damage types: a choice of those five, not a flag.
  assert.deepEqual(ea.map((p) => p.kind), ['choice']);
  assert.equal(ea[0].options.length, 5);
  const se = featChoices({ name: 'Skill Expert', text: 'Expertise. Choose one skill in which you have proficiency but lack Expertise. You gain Expertise with that skill.' });
  assert.deepEqual(se.map((p) => p.kind), ['expertise']);
});

import { flagKey, applyRulings } from '../lib/rulings.js';
import { setSharedModes, actionPrefs, setMode } from '../lib/actions.js';
test('DM rulings: a flag cleared, turned into a question, or given a note; shared modes fill in', () => {
  const flag = (id, s) => ({ id, kind: 'confirm', levelIndex: 2, cls: 'Rogue', classLevel: 3, feature: 'Odd Feature', text: 't', sentences: [s] });
  const c = { pending: [flag('a', 'You know one other language of your choice.'), flag('b', 'Choose two spells of your choice.'), flag('c', 'Choose an ability.'), { id: 'd', kind: 'skills', count: 1 }] };
  const r = { flags: {
    [flagKey(c.pending[0])]: { as: 'note', note: 'Any standard language' },
    [flagKey(c.pending[1])]: { as: 'spells', count: 2, level: 1, lists: ['Wizard'] },
    [flagKey(c.pending[2])]: { as: 'none' } } };
  const out = applyRulings(c, r);
  assert.deepEqual(out.pending.map((p) => p.id + ':' + p.kind), ['a:confirm', 'b:spellpick', 'd:skills']);
  assert.equal(out.pending[0].dmNote, 'Any standard language');
  assert.deepEqual([out.pending[1].count, out.pending[1].level, out.pending[1].lists, out.pending[1].levelIndex], [2, 1, ['Wizard'], 2]);
  assert.equal(applyRulings(out, r), out, 'nothing more to do: the same character');
  setSharedModes({ 'f:bless': { label: 'Blessed', effects: [{ stat: 'd20', value: '1d4' }] } });
  const ch = { actionPrefs: { starred: [], quick: [], group: {}, hidden: [], modes: {}, custom: [] } };
  assert.equal(actionPrefs(ch).modes['f:bless'].label, 'Blessed');
  const own = setMode(ch, 'f:bless', { label: 'Mine' }).character;
  assert.equal(actionPrefs(own).modes['f:bless'].label, 'Mine', 'the player’s own wins');
  assert.equal(setMode(ch, 'f:other', { label: 'X' }).character.actionPrefs.modes['f:bless'], undefined, 'shared modes are not copied into the character');
  setSharedModes({});
});

import { spellTags } from '../lib/spells.js';
test('spell filters: Action, Bonus Action and Reaction apart', () => {
  const t = (ct) => spellTags({ fields: { 'Casting Time': ct }, text: '' });
  assert.deepEqual([t('Action').action, t('Action').bonus], [true, false]);
  assert.deepEqual([t('Bonus Action').action, t('Bonus Action').bonus], [false, true]);
  assert.deepEqual([t('Reaction, which you take when…').action, t('Reaction, which you take when…').reaction], [false, true]);
  assert.equal(t('Action or Ritual').action, true);
});

import * as RMx from '../lib/reminders.js';
test('reminders: moments of danger from a trait\'s text, and the new moments', () => {
  const h = RMx.hintsFrom('When you are reduced to 0 Hit Points but not killed outright, you can drop to 1 Hit Point instead. Once you use this trait, you can’t do so again until you finish a Long Rest.');
  assert.equal(h[0]?.when, 'down');
  const h2 = RMx.hintsFrom('When a creature you can see hits you with an attack roll, you can take a Reaction to halve the attack’s damage against you.');
  assert.equal(h2[0]?.when, 'hurt');
  assert.ok(['hurt', 'down', 'deathSave'].every((k) => RMx.WHEN.some(([w]) => w === k)));
  const c = RMx.addReminder({ reminders: [] }, { text: 'Relentless Endurance', when: 'down' }).character;
  assert.equal(RMx.remindersAt(c, null, 'down').length, 1);
  assert.equal(RMx.remindersAt(c, null, 'hurt').length, 0);
});

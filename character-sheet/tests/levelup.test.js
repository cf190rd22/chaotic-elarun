import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter } from '../lib/character.js';
import { derive } from '../lib/engine.js';
import * as L from '../lib/levelup.js';
import * as P from '../lib/play.js';

/* A made-up martial class laid out like the 2024 tables: features named per level in the
   "Class Features" column (Ability Score Improvement repeats), counted columns, options text. */
const featuresAt = { 1: 'Fighting Style, Second Wind, Weapon Mastery', 2: 'Expertise', 3: 'Knight Subclass', 4: 'Ability Score Improvement', 5: 'Subclass feature', 6: 'Ability Score Improvement', 7: 'Subclass feature', 19: 'Epic Boon' };
const knight = {
  id: 'c-knight', type: 'class', name: 'Knight', source: 'Test Book',
  fields: { 'Primary Ability': 'Strength or Dexterity', 'Hit Point Die': 'D10 per Knight level', 'Saving Throw Proficiencies': 'Strength and Constitution', 'Skill Proficiencies': 'Choose 2: Athletics, History, Insight, or Perception' },
  table: { headers: ['Level', 'Proficiency Bonus', 'Class Features', 'Second Wind', 'Weapon Mastery'],
    rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+' + (2 + Math.floor(i / 4)), featuresAt[i + 1] || '—', String(i < 3 ? 2 : 3), String(i < 3 ? 3 : 4)]) },
  sections: [{ heading: 'Class Features', intro: '', items: [
    { name: 'Fighting Style', level: 1, text: 'You gain a Fighting Style feat of your choice.' },
    { name: 'Second Wind', level: 1, text: 'You can use this feature twice. You regain one expended use when you finish a Short Rest, and you regain all expended uses when you finish a Long Rest.' },
    { name: 'Weapon Mastery', level: 1, text: 'You can use the mastery properties of three kinds of weapons of your choice.' },
    { name: 'Expertise', level: 2, text: 'You gain Expertise in two of your skill proficiencies of your choice.\nAt Knight level 6, you gain Expertise in one more of your skill proficiencies of your choice.' },
    { name: 'Knight Subclass', level: 3, text: 'You gain a Knight subclass of your choice.' },
    { name: 'Ability Score Improvement', level: 4, text: 'You gain the Ability Score Improvement feat or another feat of your choice for which you qualify.' },
    { name: 'Epic Boon', level: 19, text: 'You gain an Epic Boon feat or another feat of your choice for which you qualify.' },
  ] }],
  text: '',
};
const tactician = {
  id: 's-tact', type: 'subclass', name: 'Tactician', source: 'Test Book', fields: { Class: 'Knight' },
  sections: [{ heading: 'Subclass Features', intro: '', items: [
    { name: 'Gambits', level: 3, text: 'You learn three gambits of your choice.\nYou learn two additional gambits of your choice when you reach Knight levels 7, 10, and 15.\nYou have four Gambit Dice. You regain all expended Gambit Dice when you finish a Short or Long Rest. You gain an additional Gambit Die when you reach Knight levels 7 (five dice total) and 15 (six dice total).' },
    { name: 'Gambit Options', level: 3, text: 'The gambits are listed here.\nFeint\nYou trick a foe.\nShove Aside\nYou push a foe.\nRally Cry\nYou cheer an ally.' },
    { name: 'Steady', level: 5, text: '' },
  ] }],
  text: '',
};
const feats = [
  { id: 'f-asi', type: 'feat', name: 'Ability Score Improvement', source: 'Test Book', fields: { Category: 'General Feat', Prerequisite: 'Level 4+', Repeatable: 'Yes' }, text: 'Increase one ability score of your choice by 2, or increase two ability scores of your choice by 1. This feat can’t increase an ability score above 20.', sections: [] },
  { id: 'f-grap', type: 'feat', name: 'Grappler', source: 'Test Book', fields: { Category: 'General Feat', Prerequisite: 'Level 4+, Strength or Dexterity 13+' }, text: 'Ability Score Increase. Increase your Strength or Dexterity score by 1, to a maximum of 20.', sections: [] },
  { id: 'f-boon', type: 'feat', name: 'Boon of Tests', source: 'Test Book', fields: { Category: 'Epic Boon Feat', Prerequisite: 'Level 19+' }, text: 'Ability Score Increase. Increase one ability score of your choice by 1, to a maximum of 30.', sections: [] },
  { id: 'f-arch', type: 'feat', name: 'Archery', source: 'Test Book', fields: { Category: 'Fighting Style Feat', Prerequisite: 'Fighting Style Feature' }, text: '', sections: [] },
];
const lib = createLibrary({ entries: [...entries, knight, tactician, ...feats] });

function make(n, cls = 'Knight') {
  let c = newCharacter({ name: 'K' });
  c.abilities.base = { STR: 15, DEX: 12, CON: 14, INT: 10, WIS: 10, CHA: 8 };
  const all = [];
  for (let i = 0; i < n; i++) { const r = L.levelUp(c, lib, cls, { method: 'avg' }); c = r.character; all.push(r); }
  return { c, all };
}
const kinds = (r) => r.pending.map((p) => p.kind).sort();

test('features per level come from the Class Features column, so repeated ones (Ability Score Improvement) show each time', () => {
  const { all } = make(6);
  assert.deepEqual(all[0].features.map((f) => f.name), ['Fighting Style', 'Second Wind', 'Weapon Mastery']);
  assert.deepEqual(all[3].features.map((f) => f.name), ['Ability Score Improvement']);
  assert.deepEqual(all[5].features.map((f) => f.name), ['Ability Score Improvement']);
});

test('level 1 asks for a Fighting Style feat, weapon masteries and skills, and adds a Second Wind tracker', () => {
  const { all, c } = make(1);
  assert.deepEqual(kinds(all[0]), ['choice', 'feat', 'skills']);
  const ws = all[0].pending.find((p) => p.kind === 'choice');
  assert.equal(ws.count, 3);
  assert.deepEqual(all[0].pending.find((p) => p.kind === 'skills').from, ['Athletics', 'History', 'Insight', 'Perception']);
  assert.equal(all[0].trackers[0].label, 'Second Wind');
  assert.equal(all[0].trackers[0].reset, 'short1');
  assert.equal(derive(c, lib).trackers[0].max, 2);
});

test('a column tracker follows the table and gives one use back on a short rest', () => {
  let { c } = make(4);
  const t = derive(c, lib).trackers.find((x) => x.label === 'Second Wind');
  assert.equal(t.max, 3);
  c = P.useTracker(c, lib, t.key, 3).character;
  c = P.shortRest(c, lib).character;
  assert.equal(derive(c, lib).trackers.find((x) => x.key === t.key).left, 1);
  c = P.longRest(c, lib).character;
  assert.equal(derive(c, lib).trackers.find((x) => x.key === t.key).left, 3);
});

test('subclass choice, then the subclass features bring their own choices with options read from the text', () => {
  const { all, c } = make(3);
  const p = all[2].pending.find((x) => x.kind === 'subclass');
  assert.ok(p);
  const r = L.chooseSubclass(c, lib, p.id, 'Tactician');
  assert.equal(r.character.subclasses.Knight, 'Tactician');
  const g = r.pending.find((x) => x.kind === 'choice');
  assert.equal(g.count, 3);
  assert.deepEqual(g.options.map((o) => o.name), ['Feint', 'Shove Aside', 'Rally Cry']);
  const done = L.chooseOptions(r.character, g.id, g.options.slice(0, 3));
  assert.equal(done.character.custom.features.filter((f) => f.group === 'Gambits').length, 3);
  assert.equal(done.character.pending.some((x) => x.id === g.id), false);
});

test('promises in earlier feature text come due: more gambits at 7, more expertise at 6', () => {
  let { c } = make(3);
  c = L.chooseSubclass(c, lib, c.pending.find((x) => x.kind === 'subclass').id, 'Tactician').character;
  const rs = [];
  for (let i = 4; i <= 7; i++) { const r = L.levelUp(c, lib, 'Knight'); c = r.character; rs.push(r); }
  assert.ok(rs[2].pending.some((p) => p.kind === 'expertise' && p.count === 1), 'level 6 expertise');
  const g = rs[3].pending.find((p) => p.kind === 'choice');
  assert.equal(g.count, 2);
  assert.equal(g.options.length, 3);
});

test('Ability Score Improvement: feat with +2 or +1/+1, capped by the feat text; prerequisites checked', () => {
  const { c } = make(4);
  const d = derive(c, lib);
  assert.deepEqual(L.featAbilityRule(lib.find('feat', 'Ability Score Improvement')), { mode: 'asi', abilities: ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'], max: 20 });
  assert.deepEqual(L.featAbilityRule(lib.find('feat', 'Grappler')), { mode: 'one', amount: 1, abilities: ['STR', 'DEX'], max: 20 });
  assert.equal(L.featAbilityRule(lib.find('feat', 'Boon of Tests')).max, 30);
  assert.equal(L.featQualifies(c, lib, d, lib.find('feat', 'Grappler')).ok, true);
  assert.deepEqual(L.featQualifies(c, lib, d, lib.find('feat', 'Boon of Tests')).reasons, ['level 19+']);
  assert.equal(L.featQualifies(c, lib, d, lib.find('feat', 'Archery')).ok, true, 'has the Fighting Style feature');
  const p = c.pending.find((x) => x.kind === 'feat' && x.feature === 'Ability Score Improvement');
  const r = L.chooseFeat(c, lib, p.id, 'Ability Score Improvement', [{ ab: 'STR', value: 1 }, { ab: 'CON', value: 1 }]);
  const d2 = derive(r.character, lib);
  assert.equal(d2.scores.STR, 16);
  assert.equal(d2.scores.CON, 15);
  assert.equal(L.featQualifies(r.character, lib, d2, lib.find('feat', 'Ability Score Improvement')).ok, true, 'repeatable');
});

test('level down removes the level and everything it brought: feat, ability increases, choices, trackers', () => {
  let { c } = make(3);
  const before = derive(c, lib);
  let r = L.levelUp(c, lib, 'Knight');
  c = r.character;
  c = L.chooseFeat(c, lib, r.pending.find((p) => p.kind === 'feat').id, 'Grappler', [{ ab: 'STR', value: 1 }]).character;
  assert.equal(derive(c, lib).scores.STR, 16);
  const down = L.levelDown(c, lib);
  const d = derive(down.character, lib);
  assert.equal(d.scores.STR, 15);
  assert.equal(down.character.feats.length, 0);
  assert.equal(d.hpMax, before.hpMax);
  assert.ok(down.undone.includes('Feat: Grappler'));
  // Down to level 0 from 1 also removes the Second Wind tracker and the skills chosen.
  let one = make(1).c;
  one = L.chooseSkills(one, one.pending.find((p) => p.kind === 'skills').id, ['Athletics', 'History']).character;
  const zero = L.levelDown(one, lib).character;
  assert.equal(zero.trackers.length, 0);
  assert.deepEqual(zero.proficiencies.skills, {});
  assert.equal(zero.pending.length, 0);
});

test('level down after choosing a subclass at that level removes the subclass and its features', () => {
  let { c } = make(3);
  c = L.chooseSubclass(c, lib, c.pending.find((x) => x.kind === 'subclass').id, 'Tactician').character;
  const down = L.levelDown(c, lib).character;
  assert.equal(down.subclasses.Knight, undefined);
  assert.equal(down.pending.length, make(2).c.pending.length);
});

test('expertise only in skills already proficient; undone by level down', () => {
  let { c } = make(1);
  c = L.chooseSkills(c, c.pending.find((p) => p.kind === 'skills').id, ['Athletics', 'Insight']).character;
  const r = L.levelUp(c, lib, 'Knight');
  c = L.chooseExpertise(r.character, r.pending.find((p) => p.kind === 'expertise').id, ['Athletics', 'Insight']).character;
  assert.equal(derive(c, lib).skills.Athletics.prof, 2);
  const down = L.levelDown(c, lib).character;
  assert.equal(down.proficiencies.skills.Athletics, 1);
});

test('current HP rises with the maximum on a level up', () => {
  let { c } = make(2);
  c = P.damage(c, lib, 5).character;
  const hp = P.currentHp(c, derive(c, lib));
  const r = L.levelUp(c, lib, 'Knight');
  assert.equal(P.currentHp(r.character, derive(r.character, lib)), hp + 6 + 2);   // d10 average 6, CON +2
});

test('spell columns that grow ask for new spells; multiclass needs 13 in each primary ability', () => {
  let c = newCharacter({ name: 'S' });
  c.abilities.base = { STR: 8, DEX: 12, CON: 14, INT: 10, WIS: 13, CHA: 16 };
  const r = L.levelUp(c, lib, 'Singer');
  assert.deepEqual(r.pending.find((p) => p.kind === 'spells').spells, { cantrips: 2 });
  const d = derive(r.character, lib);
  assert.equal(L.multiclassCheck(r.character, lib, d, 'Knight').ok, false);
  assert.deepEqual(L.multiclassCheck(r.character, lib, d, 'Knight').problems, ['Knight needs Strength or Dexterity 13+']);
});

test('reading options and counts from text', () => {
  assert.deepEqual(L.readChoice('You learn three maneuvers of your choice.'), { count: 3, what: 'maneuvers' });
  assert.equal(L.readChoice('one creature of your choice within 30 feet'), null);
  assert.deepEqual(L.parseOptions('Intro sentence.\nAmbush\nAdd the die.\nBait and Switch\nSwap places.').map((o) => o.name), ['Ambush', 'Bait and Switch']);
});

test('trackers read from feature text: four Gambit Dice, five at 7, six at 15, back on a short rest', () => {
  let { c } = make(3);
  const r = L.chooseSubclass(c, lib, c.pending.find((x) => x.kind === 'subclass').id, 'Tactician');
  const t = r.trackers.find((x) => x.label === 'Gambit Dice');
  assert.equal(t.maxFormula, 'LVL>=15?6:LVL>=7?5:4');
  assert.equal(t.reset, 'short');
  c = r.character;
  assert.equal(derive(c, lib).trackers.find((x) => x.label === 'Gambit Dice').max, 4);
  for (let i = 4; i <= 7; i++) c = L.levelUp(c, lib, 'Knight').character;
  assert.equal(derive(c, lib).trackers.find((x) => x.label === 'Gambit Dice').max, 5);
  assert.equal(c.trackers.filter((x) => x.label === 'Gambit Dice').length, 1, 'not added twice');
});

test('a Fighting Style that names its options offers only those (College of Swords: Dueling or Two-Weapon Fighting)', () => {
  const fl = { all: () => ['Dueling', 'Two-Weapon Fighting', 'Archery', 'Defense'].map((name) => ({ name, fields: { Category: 'Fighting Style Feat' } })) };
  const text = 'You adopt a style of fighting as your specialty. Choose one of the following options. You can’t take a Fighting Style option more than once.\nDueling\nWhen you are wielding a melee weapon…\nTwo-Weapon Fighting\nWhen you engage in two-weapon fighting…';
  assert.deepEqual(L.fightingStyleOnly(fl, text), { only: ['Dueling', 'Two-Weapon Fighting'] });
  assert.deepEqual(L.fightingStyleOnly(fl, 'You gain a Fighting Style feat of your choice.'), {});
});

test('a level asks for its feat once, and not once it has one', () => {
  const c = { levels: [{}, {}, {}, { choices: {} }, {}, {}, {}, { choices: { feats: ['Actor'] } }], feats: [{ name: 'Actor', levelIndex: 7 }], pending: [
    { id: 'a', kind: 'feat', levelIndex: 3, feature: 'Ability Score Improvement' }, { id: 'b', kind: 'feat', levelIndex: 3, feature: 'Ability Score Improvement' },
    { id: 'c', kind: 'feat', levelIndex: 7, feature: 'Ability Score Improvement' }, { id: 'd', kind: 'spells', levelIndex: 3 }, { id: 'e', kind: 'feat', origin: 'background' }] };
  assert.deepEqual(L.tidyFeatPending(c).pending.map((p) => p.id), ['a', 'd', 'e']);
  const t = L.tidyFeatPending(c); assert.equal(L.tidyFeatPending(t), t);
});

test('Weapon Master: its mastery sentence is a Weapon Mastery pick; an old "check your choice" becomes one, unless picked already', () => {
  const e = { kind: 'feat', name: 'Weapon Master', text: 'You gain the following benefits.\nWeapon Mastery. Your training with weapons allows you to use the mastery property of one kind of Simple or Martial weapon of your choice, provided you have proficiency with it.' };
  const ps = L.featChoicesAs(e, 'Weapon Master').filter((p) => p.what === 'weapon mastery');
  assert.equal(ps.length, 1);
  assert.equal(ps[0].feature, 'Weapon Mastery (Weapon Master)');
  const old = { pending: [{ id: 'x', kind: 'confirm', feature: 'Weapon Master', levelIndex: 7, sentences: ['Your training with weapons allows you to use the mastery property of one kind of Simple or Martial weapon of your choice.'] }], custom: { features: [] } };
  const up = L.upgradeMasteryConfirm(old).pending;
  assert.deepEqual(up.map((p) => [p.kind, p.what, p.levelIndex]), [['choice', 'weapon mastery', 7]]);
  const picked = { ...old, custom: { features: [{ name: 'Scimitar', group: 'Weapon Mastery (Weapon Master)' }] } };
  assert.deepEqual(L.upgradeMasteryConfirm(picked).pending, []);
  const none = { pending: [] };
  assert.equal(L.upgradeMasteryConfirm(none), none);
});

test('listed choices: a list in the sentence is asked as a choice of those; "one other language of your choice" a language pick', () => {
  const r = L.listedChoices('Elemental Adept', ['Choose one of the following damage types: Acid, Cold, Fire, Lightning, or Thunder.', 'You know Thieves’ Cant and one other language of your choice.', 'Choose a level 1 spell.']);
  assert.deepEqual(r.picks.map((p) => [p.kind, p.count, (p.options || []).map((o) => o.name).join(',')]), [['choice', 1, 'Acid,Cold,Fire,Lightning,Thunder'], ['languages', 1, '']]);
  assert.deepEqual(r.rest, ['Choose a level 1 spell.']);
  const ps = L.unreadPending({ levelIndex: 2 }, 'X', 't', ['Choose a level 1 spell.']);
  assert.deepEqual(ps.map((p) => [p.kind, p.levelIndex]), [['confirm', 2]]);
});

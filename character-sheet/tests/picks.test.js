import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter } from '../lib/character.js';
import { spellPick, readChoice, chooseSpells, chooseSkills } from '../lib/levelup.js';
import { redoPick, isPicked, profRecords, reopenProf } from '../lib/picks.js';

const sp = (name, level, school) => ({ id: 's-' + name, type: 'spell', name, source: 'Test Book', fields: { Level: String(level), School: school, Classes: 'Wizard' }, sections: [], text: '' });
const lib = createLibrary({ entries: [...entries,
  { id: 'f-touch', type: 'feat', name: 'Touched', source: 'Test Book', fields: { Category: 'General' }, sections: [], text: 'You learn one level 1 spell of your choice from the Divination school.' },
  { id: 'f-skil', type: 'feat', name: 'Skilful', source: 'Test Book', fields: { Category: 'General' }, sections: [], text: 'Choose one of the following skills: Arcana, History, or Nature.' },
  sp("Detect Magic", 1, "Divination"), sp("Identify", 1, "Divination"), sp("Comprehend Languages", 1, "Divination")] });

test('spell choices read from a feature: a named handful, or a school from any list', () => {
  const t1 = 'You learn one of the following cantrips of your choice: Dancing Lights, Mage Hand, Minor Illusion, Mysterious Presence*, or Prestidigitation.';
  const a = spellPick(t1, readChoice(t1), 'Rogue');
  assert.deepEqual(a.only, ['Dancing Lights', 'Mage Hand', 'Minor Illusion', 'Mysterious Presence', 'Prestidigitation']);
  assert.deepEqual(a.lists, [], 'not the Rogue list (it has none)');
  const t2 = 'You learn two Necromancy cantrips of your choice.';
  const b = spellPick(t2, readChoice(t2), 'Bard');
  assert.equal(b.school, 'Necromancy'); assert.deepEqual(b.lists, [], 'a school, not a class list');
});

test('a spell picked for a feat is listed with it and can be changed for another of the same pick', () => {
  let c = newCharacter({ name: 'T' });
  c.levels = [{ cls: 'Wizard', hp: { method: 'avg' }, choices: {} }];
  c.feats = [{ name: 'Touched', levelIndex: 0 }];
  c.pending = [{ id: 'p1', levelIndex: 0, kind: 'spellpick', feature: 'Touched', count: 1, level: 1, lists: [], school: 'Divination', always: true }];
  c = chooseSpells(c, 'p1', ['Detect Magic']).character;
  const i = c.spells.findIndex((s) => s.name === 'Detect Magic');
  assert.ok(isPicked(c, c.spells[i]));
  const r = redoPick(c, lib, i, () => 'p2');
  const q = r.character.pending.find((x) => x.id === 'p2');
  assert.deepEqual([q.feature, q.count, q.level, q.school], ['Touched', 1, 1, 'Divination']);
  assert.ok(!r.character.spells.some((s) => s.name === 'Detect Magic'));
  const after = chooseSpells(r.character, 'p2', ['Identify']).character;
  assert.deepEqual(after.spells.filter((s) => s.from === 'Touched').map((s) => s.name), ['Identify']);
});

test('a skill a feat gave is recorded for that feat and can be changed alone', () => {
  let c = newCharacter({ name: 'T' });
  c.levels = [{ cls: 'Wizard', hp: { method: 'avg' }, choices: { tools: ['Lute'] } }];
  c.proficiencies.tools = ['Lute'];
  c.feats = [{ name: 'Skilful', levelIndex: 0 }];
  c.pending = [{ id: 'p1', levelIndex: 0, kind: 'skills', feature: 'Skilful', count: 1, from: ['Arcana', 'History', 'Nature'] }];
  c = chooseSkills(c, 'p1', ['Arcana']).character;
  assert.deepEqual(profRecords(c, lib, 0, 'Skilful'), { skills: ['Arcana'], expertise: [], tools: [] });
  const r = reopenProf(c, lib, 0, 'Skilful', () => 'p2');
  assert.ok(!r.character.proficiencies.skills.Arcana);
  assert.deepEqual(r.character.proficiencies.tools, ['Lute'], 'the level’s other picks stay');
  const after = chooseSkills(r.character, 'p2', ['History']).character;
  assert.deepEqual(profRecords(after, lib, 0, 'Skilful').skills, ['History']);
});

test('a feature that prints an options list inside it asks for nothing from that list', async () => {
  const { ownText, readChoice: rc } = await import('../lib/levelup.js');
  const t = 'When you use your Magical Cunning feature, you regain all your expended Pact Magic spell slots.\nEldritch Invocation Options\nLessons of the First Ones\nYou gain one Origin feat of your choice.';
  assert.equal(rc(ownText(t)), null);
  assert.ok(rc(t), 'the whole text would have asked for an Origin feat');
});

test('taking back one feature’s skills leaves another source’s tool alone', async () => {
  const { takeBackProf } = await import('../lib/levelup.js');
  const c = newCharacter({ name: 'T' });
  c.levels = [{ cls: 'Cleric', choices: { skills: ['History'], expertise: ['History'], tools: ['Lute'], by: { 'Blessings of Knowledge': { skills: ['History'], expertise: ['History'] } } } }];
  c.proficiencies.skills = { History: 2 }; c.proficiencies.tools = ['Lute'];
  const went = takeBackProf(c, 0, 'Blessings of Knowledge', c.levels[0].choices.by['Blessings of Knowledge']);
  assert.deepEqual(went, ['History (Expertise)', 'History']);
  assert.deepEqual(c.proficiencies.skills, {}); assert.deepEqual(c.proficiencies.tools, ['Lute']);
  assert.deepEqual(c.levels[0].choices.tools, ['Lute']); assert.equal(c.levels[0].choices.by, undefined);
});

test('spellbookGrowth reads a class spellbook from its text', async () => {
  const { spellbookGrowth } = await import('../lib/levelup.js');
  const t = 'It starts with six level 1 Wizard spells of your choice. Whenever you gain a Wizard level after 1, add two Wizard spells of your choice to your spellbook.';
  assert.deepEqual(spellbookGrowth(t), { start: 6, per: 2 });
  assert.equal(spellbookGrowth('You know two cantrips.'), null);
});

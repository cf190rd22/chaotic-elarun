import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import * as B from '../lib/build.js';
import * as SRC from '../lib/sources.js';

const lib = createLibrary({ entries: [
  { id: 'c-bard', type: 'class', name: 'Bard', source: 'Test Book', sections: [], text: '',
    fields: { 'Skill Proficiencies': 'Choose any 3 skills', 'Tool Proficiencies': 'Choose 3 Musical Instruments', 'Saving Throw Proficiencies': 'Dexterity and Charisma' } },
] });

const bard = () => {
  const c = B.startCharacter({ name: 'B' });
  c.pending = []; c.background = 'Entertainer';
  c.levels = [0, 1].map(() => ({ cls: 'Bard', hp: { method: 'avg' }, choices: {} }));
  c.levels[0].choices = { skills: ['Perception', 'Persuasion', 'Performance'], tools: ['Lute', 'Fiddle', 'Tantan'] };
  c.levels[1].choices = { expertise: ['Persuasion'] };
  c.origins = { background: { skills: ['Acrobatics'] } };
  c.proficiencies.skills = { Perception: 1, Persuasion: 2, Performance: 1, Acrobatics: 1 };
  c.proficiencies.tools = ['Lute', 'Fiddle', 'Tantan'];
  return c;
};

test('each proficiency says where it came from', () => {
  const s = SRC.proficiencySources(bard());
  assert.deepEqual(s.skills.Perception, [{ label: 'Core Bard Traits', exp: false }]);
  assert.deepEqual(s.skills.Persuasion.map((x) => [x.label, x.exp]), [['Core Bard Traits', false], ['Bard 2', true]]);
  assert.deepEqual(s.skills.Acrobatics, [{ label: 'Background (Entertainer)', exp: false }]);
  assert.deepEqual(s.tools.Tantan, ['Core Bard Traits']);
});

test('Core Traits: count, list and the recorded picks', () => {
  const ct = SRC.coreTraits(bard(), lib);
  assert.equal(ct.skills.count, 3); assert.equal(ct.skills.from.length, 18);
  assert.deepEqual(ct.skills.picked, ['Perception', 'Persuasion', 'Performance']);
  assert.equal(ct.tools.count, 3); assert.deepEqual(ct.tools.picked, ['Lute', 'Fiddle', 'Tantan']);
});

test('changing a skill pick: the old one goes, Expertise in it is offered again', () => {
  const c = bard();
  const r = SRC.changeCoreTraits(c, { skills: ['Perception', 'Stealth', 'Performance'], oldSkills: c.levels[0].choices.skills });
  const sk = r.character.proficiencies.skills;
  assert.equal(sk.Persuasion, undefined); assert.equal(sk.Stealth, 1); assert.equal(sk.Acrobatics, 1);
  assert.deepEqual(r.lostExpertise, ['Persuasion']);
  assert.equal(r.pending.length, 1); assert.equal(r.pending[0].levelIndex, 1); assert.equal(r.pending[0].kind, 'expertise');
  assert.deepEqual(r.character.levels[1].choices.expertise, []);
  assert.deepEqual(r.character.levels[0].choices.skills, ['Perception', 'Stealth', 'Performance']);
});

test('a skill another source also gives stays proficient', () => {
  const c = bard(); c.origins.background.skills.push('Perception');
  const r = SRC.changeCoreTraits(c, { skills: ['Insight', 'Persuasion', 'Performance'], oldSkills: c.levels[0].choices.skills });
  assert.equal(r.character.proficiencies.skills.Perception, 1);
});

test('changing instruments swaps them; imported characters pre-fill only an exact fit', () => {
  const c = bard();
  const r = SRC.changeCoreTraits(c, { tools: ['Lute', 'Lyre', 'Yarting'], oldTools: ['Lute', 'Fiddle', 'Tantan'] });
  assert.deepEqual(r.character.proficiencies.tools, ['Lute', 'Lyre', 'Yarting']);
  const imp = bard(); imp.levels[0].choices = {}; imp.levels[1].choices = {};
  const ct = SRC.coreTraits(imp, lib);
  assert.deepEqual(ct.tools.prefill, ['Lute', 'Fiddle', 'Tantan']);
  assert.deepEqual(ct.skills.prefill, ['Perception', 'Persuasion', 'Performance']);   // Acrobatics is the background's
  imp.proficiencies.skills.Stealth = 1;
  assert.deepEqual(SRC.coreTraits(imp, lib).skills.prefill, []);   // four untraced skills for three picks: not guessed
});

test('reopening Expertise takes it back to proficient and asks again', () => {
  const r = SRC.reopenExpertise(bard(), 1);
  assert.equal(r.character.proficiencies.skills.Persuasion, 1);
  assert.equal(r.pending.count, 1);
});

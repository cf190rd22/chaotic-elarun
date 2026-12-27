import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import * as B from '../lib/build.js';
import * as SRC from '../lib/sources.js';

import { featChoicesAs } from '../lib/levelup.js';
const lib = createLibrary({ entries: [
  { id: 'bg-ent', type: 'background', name: 'Entertainer', source: 'Test Book', sections: [], text: '',
    fields: { 'Ability Scores': 'Strength, Dexterity, Charisma', Feat: 'Musician', 'Skill Proficiencies': 'Acrobatics and Performance', 'Tool Proficiencies': 'Choose one kind of Musical Instrument' } },
  { id: 'f-mus', type: 'feat', name: 'Musician', source: 'Test Book', fields: { Category: 'Origin Feat' }, sections: [], text: 'You gain the following benefits.\nInstrument Training. You gain proficiency with three Musical Instruments of your choice.' },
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
  assert.deepEqual(s.skills.Acrobatics, [{ label: 'Background (Entertainer)', exp: false, origin: 'background', loose: true }]);
  assert.deepEqual(s.tools.Tantan, [{ label: 'Core Bard Traits' }]);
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

test('a background\'s picks: increases, its tool, its feat\'s instruments, each changed on its own', () => {
  const c = bard();
  c.feats = [{ name: 'Musician', origin: 'background', from: 'Entertainer' }];
  c.abilities.bonuses = [{ ab: 'CHA', value: 2, source: 'Entertainer', origin: 'background' }, { ab: 'DEX', value: 1, source: 'Entertainer', origin: 'background' }];
  c.proficiencies.tools = ['Lute', 'Fiddle', 'Tantan', 'Drum', 'Flute', 'Horn', 'Lyre'];
  c.origins.background = { skills: ['Acrobatics'], tools: ['Drum', 'Flute', 'Horn', 'Lyre'], by: { 'Tool Proficiencies': { tools: ['Drum'] }, Musician: { tools: ['Flute', 'Horn', 'Lyre'] } } };
  const bp = SRC.backgroundPicks(c, lib, featChoicesAs);
  assert.deepEqual(bp.abilities.allowed, ['STR', 'DEX', 'CHA']);
  assert.deepEqual(bp.picks.map((x) => [x.feature, x.kind, x.count, x.current.join('+')]), [['Tool Proficiencies', 'tools', 1, 'Drum'], ['Musician', 'tools', 3, 'Flute+Horn+Lyre']]);
  const s = SRC.proficiencySources(c);
  assert.equal(s.tools.Drum[0].label, 'Background (Entertainer)'); assert.equal(s.tools.Flute[0].label, 'Musician');
  // Swap one of Musician's instruments; the background's own tool stays.
  const n = SRC.changeOriginPick(c, 'background', 'Musician', { picks: ['Flute', 'Horn', 'Bagpipes'], old: ['Flute', 'Horn', 'Lyre'] });
  assert.ok(n.proficiencies.tools.includes('Bagpipes')); assert.ok(!n.proficiencies.tools.includes('Lyre')); assert.ok(n.proficiencies.tools.includes('Drum'));
  assert.deepEqual(n.origins.background.by.Musician.tools, ['Flute', 'Horn', 'Bagpipes']);
  // New increases.
  const m = SRC.setBackgroundIncreases(c, [{ ab: 'STR', value: 1 }, { ab: 'DEX', value: 1 }, { ab: 'CHA', value: 1 }]);
  assert.deepEqual(m.abilities.bonuses.filter((b) => b.origin === 'background').map((b) => b.ab + b.value), ['STR1', 'DEX1', 'CHA1']);
});

test('an instrument the class also gives stays when a background pick lets it go', () => {
  const c = bard();
  c.origins.background = { tools: ['Lute'], by: { 'Tool Proficiencies': { tools: ['Lute'] } } };
  const n = SRC.changeOriginPick(c, 'background', 'Tool Proficiencies', { picks: ['Viol'], old: ['Lute'] });
  assert.ok(n.proficiencies.tools.includes('Lute'));   // Core Bard Traits gives it too
  assert.ok(n.proficiencies.tools.includes('Viol'));
});

test('a doubled background set: keep one, the other goes back onto the base, totals unchanged', () => {
  const c = { abilities: { base: { STR: 8, DEX: 11, CON: 11, INT: 11, WIS: 12, CHA: 11 }, bonuses: [
    { ab: 'CHA', value: 2, origin: 'background' }, { ab: 'DEX', value: 1, origin: 'background' },
    { ab: 'DEX', value: 2, origin: 'background' }, { ab: 'CHA', value: 1, origin: 'background' }, { ab: 'DEX', value: 1, levelIndex: 3 }] } };
  const tot = (x) => Object.fromEntries(Object.keys(x.abilities.base).map((a) => [a, x.abilities.base[a] + x.abilities.bonuses.filter((b) => b.ab === a).reduce((s, b) => s + b.value, 0)]));
  const n = SRC.keepBackgroundSet(c, 0);
  assert.deepEqual(tot(n), tot(c));
  assert.deepEqual(n.abilities.bonuses.map((b) => b.ab + b.value), ['CHA2', 'DEX1', 'DEX1']);
  assert.deepEqual(n.abilities.base, { STR: 8, DEX: 13, CON: 11, INT: 11, WIS: 12, CHA: 12 });
  const m = SRC.keepBackgroundSet(c, 1);
  assert.deepEqual(tot(m), tot(c));
  assert.deepEqual(m.abilities.bonuses.map((b) => b.ab + b.value), ['DEX2', 'CHA1', 'DEX1']);
});

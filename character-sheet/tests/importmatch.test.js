import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { derive } from '../lib/engine.js';
import { newCharacter } from '../lib/character.js';
import { matchImported, traceSkills, skillAsks, answerSkillAsk, featListFromName } from '../lib/importmatch.js';
import { proficiencySources } from '../lib/sources.js';
import { toMatch } from '../lib/matching.js';
import { needsCreationCheck } from '../lib/creationcheck.js';

/* The same made-up entries as build.test.js. */
const extra = [
  { id: 'bg-scout', type: 'background', name: 'Scout', source: 'Test Book', sections: [], text: 'A scout.',
    fields: { 'Ability Scores': 'Dexterity, Wisdom, Charisma', Feat: 'Magic Initiate (Wizard)', 'Skill Proficiencies': 'Insight and Stealth', 'Tool Proficiencies': 'Choose one kind of Gaming Set' } },
  { id: 'bg-clerk', type: 'background', name: 'Clerk', source: 'Test Book', sections: [], text: '',
    fields: { 'Ability Scores': 'Strength, Intelligence, Wisdom', Feat: 'Lucky', 'Skill Proficiencies': 'History and Insight', 'Tool Proficiencies': 'Calligrapher’s Supplies' } },
  { id: 'f-mi', type: 'feat', name: 'Magic Initiate', source: 'Test Book', fields: { Category: 'Origin Feat' }, sections: [],
    text: 'You gain the following benefits.\nTwo Cantrips. You learn two cantrips of your choice from the Cleric, Druid, or Wizard spell list.\nLevel 1 Spell. Choose a level 1 spell from the same list you selected for this feat’s cantrips. You always have that spell prepared. You can cast it once without a spell slot, and you regain the ability to cast it in that way when you finish a Long Rest.' },
  { id: 'f-lucky', type: 'feat', name: 'Lucky', source: 'Test Book', fields: { Category: 'Origin Feat' }, sections: [],
    text: 'You gain the following benefits.\nLuck Points. You have a number of Luck Points equal to your Proficiency Bonus and can spend the points on the benefits below. You regain your expended Luck Points when you finish a Long Rest.' },
  { id: 'f-skilled', type: 'feat', name: 'Skilled', source: 'Test Book', fields: { Category: 'Origin Feat' }, sections: [], text: 'You gain proficiency in any combination of three skills or tools of your choice.' },
  { id: 'sp-fey', type: 'species', name: 'Feyling', source: 'Test Book', sections: [], fields: { Size: 'Medium (about 5 feet tall) or Small (about 3 feet tall), chosen when you select this species', Speed: '30 feet' },
    text: 'Lore about feylings.\nAs a Feyling, you have these special traits.\nDarkvision. You have Darkvision with a range of 60 feet.\nFey Lineage. Choose a lineage from the Fey Lineages table. You gain the level 1 benefit of that lineage.\nKeen Senses. You have proficiency in the Insight, Perception, or Survival skill.\nFey Step. You can teleport 30 feet a number of times equal to your Proficiency Bonus, and you regain all expended uses when you finish a Long Rest.\nFey Lineages\nLineage\tLevel 1\tLevel 3\tLevel 5\nGlimmer\tYou know the Light cantrip.\tGlow Ward\tHold Still\nShade\tYou know the Spark cantrip.\tQuick Note\tHold Still' },
  { id: 'sp-stone', type: 'species', name: 'Stoneborn', source: 'Test Book', sections: [], fields: { Size: 'Medium', Speed: '35 feet' },
    text: 'As a Stoneborn, you have these special traits.\nGiant Ancestry. Choose one of the following benefits; you can use the chosen benefit a number of times equal to your Proficiency Bonus, and you regain all expended uses when you finish a Long Rest:\nHill’s Tumble (Hill Giant). You can knock a target Prone.\nStone’s Endurance (Stone Giant). You can reduce damage.\nLarge Form. Starting at character level 5, you can become Large. Once you use this trait, you can’t use it again until you finish a Long Rest.\nVersatile. You gain an Origin feat of your choice. Skilled is recommended.' },
  { id: 'spl-light', type: 'spell', name: 'Light', source: 'Test Book', fields: { Level: 'Cantrip', Classes: 'Wizard' }, sections: [], text: '' },
  { id: 'spl-glow', type: 'spell', name: 'Glow Ward', source: 'Test Book', fields: { Level: '2', Classes: 'Wizard' }, sections: [], text: '' },
  { id: 'spl-hold', type: 'spell', name: 'Hold Still', source: 'Test Book', fields: { Level: '2', Classes: 'Wizard' }, sections: [], text: '' },
  { id: 'c-warder', type: 'class', name: 'Warder', source: 'Test Book', sections: [{ heading: 'Class Features', intro: '', items: [{ name: 'Guard', level: 1, text: '' }] }],
    fields: { 'Primary Ability': 'Strength', 'Hit Point Die': 'D10 per Warder level', 'Saving Throw Proficiencies': 'Strength and Constitution', 'Skill Proficiencies': 'Choose 2: Athletics, History, or Perception', 'Weapon Proficiencies': 'Simple and Martial weapons', 'Armor Training': 'Light, Medium, and Heavy armor and Shields', 'Tool Proficiencies': 'Choose one type of Artisan’s Tools' },
    text: 'As a Multiclass Character\nGain the following traits from the Core Warder Traits table: Hit Point Die, proficiency with Martial weapons, proficiency in one skill of your choice from the Warder’s skill list, proficiency with Smith’s Tools, and training with Medium armor and Shields.\n',
    table: { headers: ['Level', 'Proficiency Bonus', 'Class Features'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', i ? '—' : 'Guard']) } },
];
const lib = createLibrary({ entries: [...entries, ...extra] });

const imported = (over) => Object.assign(newCharacter({ name: 'Imp' }), { importedFrom: 'D&D Beyond', levels: [{ cls: 'Warder', hp: { method: 'max' }, choices: {} }] }, over);
const labels = (c) => Object.fromEntries(Object.entries(proficiencySources(c).skills).map(([k, v]) => [k, v.map((x) => x.label + (x.exp ? ' (E)' : '')).sort()]));

test('an imported feat named with its list is that feat with that list; D&D Beyond’s background increases aren’t a feat', () => {
  const c0 = imported({ background: 'Clerk', feats: [{ name: 'Magic Initiate (Wizard)' }, { name: 'Clerk Ability Score Improvements' }, { name: 'Lucky' }] });
  assert.equal(featListFromName(c0, lib, 'Magic Initiate (Wizard)'), 'Wizard');
  assert.equal(featListFromName(c0, lib, 'Lucky (Wizard)'), null, 'Lucky offers no spell list');
  const { character: c, notes } = matchImported(c0, lib);
  assert.deepEqual(c.feats.map((f) => f.name), ['Magic Initiate (Wizard)', 'Lucky']);
  assert.equal(c.featLists['Magic Initiate (Wizard)'], 'Wizard');
  assert.equal(c.feats[0].listChosen, true);
  assert.match(notes[0], /Clerk Ability Score Improvements/);
  assert.deepEqual(toMatch(c, lib).filter((x) => x.kind === 'feat'), [], 'not "not in your database"');
  assert.equal(needsCreationCheck(c), true, 'the creation check still runs: the skill records say nothing about feats');
});

test('each skill is traced to where it came from when only one answer fits; the numbers stay the same', () => {
  const c0 = imported({ background: 'Clerk', proficiencies: { ...newCharacter({}).proficiencies, skills: { History: 1, Insight: 1, Athletics: 1, Perception: 1 }, tools: ['Calligrapher’s Supplies'] } });
  const { character: c } = matchImported(c0, lib);
  assert.deepEqual(labels(c), { History: ['Background (Clerk)'], Insight: ['Background (Clerk)'], Athletics: ['Core Warder Traits'], Perception: ['Core Warder Traits'] });
  assert.deepEqual(c.origins.background.tools, ['Calligrapher’s Supplies']);
  assert.deepEqual(skillAsks(c, lib), []);
  assert.deepEqual(derive(c, lib).skills, derive(c0, lib).skills);
  assert.deepEqual(traceSkills(c, lib).character.levels, c.levels, 'a second run adds nothing');
});

test('where two answers fit, the player is asked; the answer is recorded and nothing is asked twice', () => {
  const c0 = imported({ background: 'Scout', proficiencies: { ...newCharacter({}).proficiencies, skills: { Insight: 1, Stealth: 1, Athletics: 1, History: 1, Perception: 1 } } });
  const { character: c } = matchImported(c0, lib);
  const asks = skillAsks(c, lib);
  assert.equal(asks.length, 1);
  assert.deepEqual([asks[0].label, asks[0].count, asks[0].options], ['Core Warder Traits', 2, ['Athletics', 'History', 'Perception']]);
  assert.deepEqual(c.levels[0].choices.skills, undefined, 'not guessed');
  const n = answerSkillAsk(c, asks[0], ['Athletics', 'Perception']);
  assert.deepEqual(n.levels[0].choices.skills, ['Athletics', 'Perception']);
  assert.deepEqual(skillAsks(n, lib), []);
  assert.deepEqual(labels(n).History, [], 'the one left over says “not recorded”, not a made-up source');
});

test('without a background (a custom one), nothing is pinned on the class by mistake and nothing is asked yet', () => {
  const c0 = imported({ background: null, proficiencies: { ...newCharacter({}).proficiencies, skills: { Athletics: 1, Stealth: 1, History: 1 } } });   // the class could have given Athletics, History or both
  const { character: c } = matchImported(c0, lib);
  assert.deepEqual(skillAsks(c, lib), []);
  assert.equal(c.levels[0].choices.skills, undefined);
  // Only one skill the class could give, and two others the background must have: that one is the class's.
  const forced = matchImported(imported({ background: null, proficiencies: { ...newCharacter({}).proficiencies, skills: { Athletics: 1, Stealth: 1, Arcana: 1 } } }), lib).character;
  assert.deepEqual(forced.levels[0].choices.skills, ['Athletics']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { derive } from '../lib/engine.js';
import * as B from '../lib/build.js';
import * as L from '../lib/levelup.js';
import { characterSpells } from '../lib/spells.js';

/* Made-up entries in the DM database's shapes: background fields, species traits in the text. */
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

test('a new character starts with its build steps waiting, and Common', () => {
  const c = B.startCharacter({ name: 'Nyx' });
  assert.deepEqual(c.pending.map((p) => p.kind), ['class0', 'background', 'species', 'abilities', 'languages']);
  assert.deepEqual(c.proficiencies.languages, ['Common']);
});

test('ability scores: point buy costs, standard array, 4d6 drop lowest', () => {
  assert.equal(B.pointsSpent({ STR: 15, DEX: 15, CON: 15, INT: 8, WIS: 8, CHA: 8 }), 27);
  assert.equal(B.pointsSpent({ STR: 16, DEX: 8, CON: 8, INT: 8, WIS: 8, CHA: 8 }), null);
  assert.deepEqual(B.STANDARD_ARRAY, [15, 14, 13, 12, 10, 8]);
  let i = 0; const seq = [6, 1, 4, 5];
  assert.deepEqual(B.roll4d6(() => seq[i++]), { dice: [6, 1, 4, 5], dropped: 1, total: 15 });
  const c = B.setAbilities(B.startCharacter({}), 'pointbuy', { STR: 15, DEX: 15, CON: 15, INT: 8, WIS: 8, CHA: 8 }).character;
  assert.equal(c.abilities.method, 'pointbuy');
  assert.equal(c.pending.some((p) => p.kind === 'abilities'), false);
});

test('background: increases among its three abilities, skills, tool choice, Origin feat and the feat’s own choices', () => {
  let c = B.startCharacter({});
  const r = B.chooseBackground(c, lib, 'Scout', [{ ab: 'DEX', value: 2 }, { ab: 'WIS', value: 1 }, { ab: 'STR', value: 1 }]);
  c = r.character;
  const d = derive(c, lib);
  assert.equal(d.scores.DEX, 12);
  assert.equal(d.scores.STR, 10, 'Strength is not one of the background’s abilities');
  assert.deepEqual(c.proficiencies.skills, { Insight: 1, Stealth: 1 });
  assert.deepEqual(c.feats.map((f) => f.name), ['Magic Initiate (Wizard)']);
  const kinds = r.pending.map((p) => p.kind + ':' + (p.lists || []).join('/') + ':' + (p.level ?? ''));
  assert.deepEqual(kinds, ['tools::', 'spellpick:Wizard:0', 'spellpick:Wizard:1']);
  // The level 1 spell is always prepared and once free per long rest.
  const lvl1 = r.pending.find((p) => p.kind === 'spellpick' && p.level === 1);
  c = L.chooseSpells(c, lvl1.id, ['Glow Ward']).character;
  const sp = c.spells.find((s) => s.name === 'Glow Ward');
  assert.equal(sp.always, true);
  assert.deepEqual(sp.free, { used: false, reset: 'long' });
  assert.equal(sp.origin, 'background');
  c = L.chooseTools(c, r.pending.find((p) => p.kind === 'tools').id, ['Dice Set']).character;
  assert.ok(c.proficiencies.tools.includes('Dice Set'));
  // Changing background takes all of it away again.
  const ch = B.chooseBackground(c, lib, 'Clerk', [{ ab: 'INT', value: 1 }, { ab: 'WIS', value: 1 }, { ab: 'STR', value: 1 }]).character;
  assert.deepEqual(Object.keys(ch.proficiencies.skills).sort(), ['History', 'Insight']);
  assert.equal(ch.spells.length, 0);
  assert.equal(ch.proficiencies.tools.includes('Dice Set'), false);
  assert.deepEqual(ch.proficiencies.tools, ['Calligrapher’s Supplies']);
  assert.equal(derive(ch, lib).scores.DEX, 10);
  assert.ok(ch.trackers.some((t) => t.label === 'Luck Points' && t.maxFormula === 'PROF'));
  assert.equal(ch.pending.filter((p) => p.origin === 'background').length, 0);
});

test('a background skill you already have becomes a choice', () => {
  let c = B.startCharacter({});
  c.proficiencies.skills = { Insight: 1 };
  const r = B.chooseBackground(c, lib, 'Clerk', []);
  assert.equal(r.pending[0].kind, 'skills');
  assert.equal(r.pending[0].count, 1);
});

test('species: size, lineage from its table (with spells at levels 3 and 5), skill choice, uses', () => {
  let c = B.startCharacter({});
  const r = B.chooseSpecies(c, lib, 'Feyling');
  c = r.character;
  assert.deepEqual(r.pending.map((p) => p.kind + ':' + p.feature), ['choice:Size', 'choice:Fey Lineage', 'skills:Keen Senses']);
  assert.deepEqual(r.pending[0].options.map((o) => o.name), ['Medium', 'Small']);
  const lineage = r.pending[1];
  assert.deepEqual(lineage.options.map((o) => o.name), ['Glimmer', 'Shade']);
  assert.deepEqual(r.pending[2].from, ['Insight', 'Perception', 'Survival']);
  assert.deepEqual(r.trackers.map((t) => [t.label, t.maxFormula]), [['Fey Step', 'PROF']]);
  c = L.chooseOptions(c, lineage.id, [lineage.options[0]]).character;
  c = B.applySpeciesOption(c, lib, lineage.options[0]);
  assert.deepEqual(c.spells.map((s) => [s.name, s.minLevel || 0]), [['Light', 0], ['Glow Ward', 3], ['Hold Still', 5]]);
  assert.deepEqual(characterSpells(c, lib).map((s) => s.name), ['Light'], 'higher spells wait for character levels 3 and 5');
  // Changing species removes the lineage, its spells and trackers.
  const other = B.chooseSpecies(c, lib, 'Stoneborn').character;
  assert.equal(other.spells.length, 0);
  assert.deepEqual(other.trackers.map((t) => t.label).sort(), ['Giant Ancestry', 'Large Form']);
  assert.equal(other.trackers.find((t) => t.label === 'Large Form').minLevel, 5);
  const p = other.pending.filter((x) => x.origin === 'species');
  assert.deepEqual(p.map((x) => x.kind), ['choice', 'feat']);
  assert.deepEqual(p[0].options.map((o) => o.name), ['Hill’s Tumble (Hill Giant)', 'Stone’s Endurance (Stone Giant)']);
  assert.equal(p[1].suggest, 'Skilled');
});

test('first class level gives its Core traits; a multiclass gets only its multiclass list', () => {
  let c = B.startCharacter({});
  c.abilities.base = { STR: 14, DEX: 10, CON: 12, INT: 10, WIS: 10, CHA: 14 };
  let r = L.levelUp(c, lib, 'Warder');
  assert.deepEqual(r.character.proficiencies.armor, ['Light armor', 'Medium armor', 'Heavy armor', 'Shields']);
  assert.deepEqual(r.character.proficiencies.weapons, ['Simple weapons', 'Martial weapons']);
  assert.ok(r.pending.some((p) => p.kind === 'tools' && p.what === 'Artisan’s Tools'));
  // Multiclass into Warder from Singer.
  c.abilities.base.STR = 13;
  c = L.levelUp(c, lib, 'Singer').character;
  const armorBefore = c.proficiencies.armor.slice();
  r = L.levelUp(c, lib, 'Warder');
  assert.deepEqual(r.character.proficiencies.armor.slice(armorBefore.length), ['Medium armor', 'Shields']);
  assert.ok(r.character.proficiencies.weapons.includes('Martial weapons'));
  assert.ok(r.character.proficiencies.tools.includes('Smith’s Tools'));
  const sk = r.pending.find((p) => p.kind === 'skills');
  assert.deepEqual([sk.count, sk.from], [1, ['Athletics', 'History', 'Perception']]);
  // Level down takes the multiclass traits away again.
  const down = L.levelDown(r.character, lib).character;
  assert.deepEqual(down.proficiencies.armor, armorBefore);
  assert.equal(down.proficiencies.tools.includes('Smith’s Tools'), false);
});

test('options lists inside a feature’s text, with prerequisites and costs', () => {
  const entry = { sections: [{ items: [{ name: 'Magical Cunning', level: 2, text: 'Regain slots.\nEldritch Invocation Options\nThey appear in alphabetical order.\nAgonizing Blast\nPrerequisite: Level 2+ Warlock, a Warlock Cantrip That Deals Damage\nAdd your modifier.\nArmor of Shadows\nCast Mage Armor.\nQuick Spell\nCost: 2 Sorcery Points\nCast faster.' }] }] };
  const b = L.optionBlocks(entry);
  assert.equal(b[0].name, 'Eldritch Invocation Options');
  const o = L.parseOptions(b[0].text);
  assert.deepEqual(o.map((x) => x.name), ['Agonizing Blast', 'Armor of Shadows', 'Quick Spell']);
  assert.equal(o[0].prereq, 'Level 2+ Warlock, a Warlock Cantrip That Deals Damage');
  assert.equal(o[2].cost, '2 Sorcery Points');
  assert.equal(L.optionLevelOk(o[0], 'Warlock', 1, 1), false);
  assert.equal(L.optionLevelOk(o[0], 'Warlock', 2, 5), true);
});

test('languages: two more, no duplicates', () => {
  const c = B.chooseLanguages(B.startCharacter({}), ['Elvish', 'common', 'Giant']).character;
  assert.deepEqual(c.proficiencies.languages, ['Common', 'Elvish', 'Giant']);
});

test('spell picks naming two lists and a school; choosing the spellcasting ability', () => {
  const ch = L.readChoice('You learn one Cleric or Wizard cantrip of your choice. The cantrip must be from the Necromancy school.');
  const sp = L.spellPick('You learn one Cleric or Wizard cantrip of your choice. The cantrip must be from the Necromancy school.', ch);
  assert.deepEqual([sp.lists, sp.level, sp.school], [['Cleric', 'Wizard'], 0, 'Necromancy']);
  const fe = { name: 'Magic Initiate', text: extra.find((e) => e.id === 'f-mi').text + '\nIntelligence, Wisdom, or Charisma is your spellcasting ability for this feat’s spells.' };
  const p = L.featChoices(fe, 'Magic Initiate (Wizard)').find((x) => x.kind === 'castability');
  assert.deepEqual(p.options.map((o) => o.ab), ['INT', 'WIS', 'CHA']);
  let c = B.startCharacter({});
  c.pending.push({ id: 'x', levelIndex: null, ...p });
  c.spells.push({ name: 'Light', from: 'Magic Initiate', always: true, prepared: true });
  c.abilities.base.WIS = 16;
  c = L.chooseCastAbility(c, 'x', 'WIS').character;
  const d = derive(c, lib);
  assert.deepEqual(d.casting.map((x) => [x.cls, x.dc]), [['Magic Initiate', 13]]);
});

test('a species named with regex characters ("?") still loads its traits', () => {
  const e = { type: 'species', name: '?', source: 'Homebrew', text: 'As a ?, you have these special traits.\nLineage. Choose one of the following:\nMoon Way. One.\nSun Path. Two.' };
  assert.doesNotThrow(() => B.speciesTraits(e));
});

test('rebuilding a background whose skills an import never recorded: its own skills are not "already had"', () => {
  // As a D&D Beyond import leaves it: the background's skills on the sheet, nothing saying they came from it.
  const bg = B.customBackground({ name: 'Custom background', abilities: ['DEX', 'CON', 'CHA'], feat: 'Lucky', skills: ['Sleight of Hand', 'Stealth'], tool: "Jeweler's Tools" });
  let c = B.startCharacter({});
  c = B.chooseBackground(c, lib, bg.name, [], bg).character;
  c.origins = { background: {} };
  c.proficiencies.skills = { Acrobatics: 2, 'Sleight of Hand': 1, Stealth: 1 };
  c.pending = [];
  // The same background again: no question, the two skills now recorded as its.
  const r = B.chooseBackground(c, lib, bg.name, [], bg);
  assert.equal(r.pending.filter((p) => p.kind === 'skills').length, 0);
  assert.deepEqual(r.character.origins.background.skills.sort(), ['Sleight of Hand', 'Stealth']);
  // Another background: the old one's skills go, Acrobatics (from elsewhere, with Expertise) stays.
  const other = B.customBackground({ name: 'Other', abilities: ['DEX', 'CON', 'CHA'], feat: 'Lucky', skills: ['History', 'Arcana'], tool: '' });
  const o = B.chooseBackground(c, lib, other.name, [], other).character;
  assert.equal(o.proficiencies.skills.Stealth, undefined);
  assert.equal(o.proficiencies.skills['Sleight of Hand'], undefined);
  assert.equal(o.proficiencies.skills.Acrobatics, 2);
  assert.equal(o.proficiencies.skills.History, 1);
});

test('the wrong "you already had" question an import left behind is mended; a real one stays', () => {
  const bg = B.customBackground({ name: 'Custom background', abilities: ['DEX', 'CON', 'CHA'], feat: 'Lucky', skills: ['Sleight of Hand', 'Stealth'], tool: '' });
  let c = B.startCharacter({});
  c = B.chooseBackground(c, lib, bg.name, [], bg).character;
  c.origins = { background: { gp: 50 } };
  c.proficiencies.skills = { 'Sleight of Hand': 1, Stealth: 1 };
  const wrong = { kind: 'skills', origin: 'background', levelIndex: null, title: 'Custom background: you already had Sleight of Hand, Stealth; choose another', count: 2 };
  c.pending = [wrong];
  const t = B.tidyBackgroundSkills(c, lib);
  assert.equal(t.pending.length, 0);
  assert.deepEqual(t.origins.background.skills.sort(), ['Sleight of Hand', 'Stealth']);
  assert.equal(t.origins.background.gp, 50);
  assert.equal(B.tidyBackgroundSkills(t, lib), t, 'nothing more to do the second time');
  // Stealth truly from the species: the question about it is real and stays.
  const real = JSON.parse(JSON.stringify(c)); real.origins.species = { skills: ['Stealth'] };
  real.pending = [{ ...wrong, title: 'Custom background: you already had Stealth; choose another', count: 1 }];
  assert.equal(B.tidyBackgroundSkills(real, lib).pending.length, 1);
});

test('a D&D Beyond import listing a plain Magic Initiate: the background that names its list claims it (one feat, its list, its spells follow)', () => {
  let c = { ...B.startCharacter({ name: 'Imp' }), importedFrom: 'D&D Beyond', feats: [{ name: 'Magic Initiate' }], spells: [{ name: 'Light', from: 'Magic Initiate', prepared: true, always: true }] };
  const x = B.chooseBackground(c, lib, 'Scout', [{ ab: 'DEX', value: 2 }, { ab: 'WIS', value: 1 }]).character;
  assert.deepEqual(x.feats.map((f) => f.name), ['Magic Initiate (Wizard)']);
  assert.equal(x.featLists['Magic Initiate (Wizard)'], 'Wizard');
  assert.deepEqual(x.spells.map((s) => s.from), ['Magic Initiate (Wizard)']);
  assert.ok(!(x.pending || []).some((p) => /Magic Initiate/.test(p.title || '')), 'no second set of picks for spells the import already has');
});

test('a background feat saved without its list (Sage → "Magic Initiate"): given the list the background names, once', () => {
  const c = { ...B.startCharacter({ name: 'W' }), background: 'Scout', feats: [{ name: 'Magic Initiate', origin: 'background', from: 'Scout' }], spells: [{ name: 'Light', from: 'Magic Initiate', prepared: true, always: true }] };
  const t = B.tidyBackgroundFeat(c, lib);
  assert.equal(t.feats[0].name, 'Magic Initiate (Wizard)');
  assert.equal(t.spells[0].from, 'Magic Initiate (Wizard)');
  assert.equal(B.tidyBackgroundFeat(t, lib), t, 'nothing more to do');
  const other = { ...c, feats: [{ name: 'Magic Initiate (Cleric)', origin: 'background', from: 'Scout', listChosen: true }] };
  assert.equal(B.tidyBackgroundFeat(other, lib), other, 'a list already chosen is left alone');
});

import { itemSpellRule } from '../lib/spells.js';
import { canRitual } from '../lib/play.js';
test('a spellbook or Book of Shadows is never an item the spells need equipped (2024: prepared from the book / while it’s on you)', () => {
  const c = { ...B.startCharacter({ name: 'Wiz' }), inventory: [{ id: 'b1', name: 'Spellbook', qty: 1 }, { id: 'b2', name: 'Book of Shadows', qty: 1 }] };
  assert.equal(itemSpellRule(c, lib, { name: 'Light', from: 'Spellbook' }), null);
  assert.equal(itemSpellRule(c, lib, { name: 'Light', from: 'Book of Shadows' }), null);
  assert.equal(canRitual(c, {}, { name: 'Find Familiar', from: 'Book of Shadows', ritual: true, level: 1 }), true);
});

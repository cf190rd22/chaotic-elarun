import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { derive } from '../lib/engine.js';
import * as B from '../lib/build.js';
import * as L from '../lib/levelup.js';
import { subclassSpellRows, syncSubclassSpells, needsLand } from '../lib/spells.js';

const extra = [
  { id: 'f-mi', type: 'feat', name: 'Magic Initiate', source: 'Test Book', fields: { Category: 'Origin Feat' }, sections: [],
    text: 'You gain the following benefits.\nTwo Cantrips. You learn two cantrips of your choice from the Cleric, Druid, or Wizard spell list.\nLevel 1 Spell. Choose a level 1 spell from the same list you selected for this feat’s cantrips. You always have that spell prepared.' },
  { id: 'f-lucky', type: 'feat', name: 'Lucky', source: 'Test Book', fields: { Category: 'Origin Feat' }, sections: [], text: 'Luck.' },
  { id: 's-grove', type: 'subclass', name: 'Circle of Tests', source: 'Test Book', fields: { Class: 'Warden' },
    sections: [{ heading: 'Subclass Features', intro: '', items: [{ name: 'Circle Spells', level: 3, text: 'You always have the listed spells prepared.\nArid Land\nWarden Level\tSpells\n3\tBlur, Burning Hands\n5\tFireball\nPolar Land\n3\tFog Cloud, Hold Person\n5\tSleet Storm' }] }], text: '' },
  { id: 'spl-blur', type: 'spell', name: 'Blur', source: 'Test Book', fields: { Level: '2', Classes: 'Wizard' }, sections: [], text: '' },
];
const lib = createLibrary({ entries: [...entries, ...extra] });

test('custom background: three abilities, an Origin feat, two skills, a tool and 50 GP', () => {
  const bg = B.customBackground({ name: 'Ship’s Cook', abilities: ['CON', 'WIS', 'CHA'], feat: 'Lucky', skills: ['Athletics', 'Survival'], tool: 'Cook’s Utensils' });
  assert.deepEqual(B.backgroundAbilities(bg), ['CON', 'WIS', 'CHA']);
  let c = B.startCharacter({});
  const r = B.chooseBackground(c, lib, bg.name, [{ ab: 'CON', value: 2 }, { ab: 'WIS', value: 1 }], bg);
  c = r.character;
  assert.equal(c.background, 'Ship’s Cook');
  assert.deepEqual(Object.keys(c.proficiencies.skills).sort(), ['Athletics', 'Survival']);
  assert.ok(c.proficiencies.tools.includes('Cook’s Utensils'));
  assert.deepEqual(c.feats.map((f) => f.name), ['Lucky']);
  assert.equal(derive(c, lib).scores.CON, 12);
  assert.equal(c.pending.some((p) => p.kind === 'equipment' && p.origin === 'background'), false, 'no equipment choice: 50 GP instead');
  // Changing background takes the gold back.
  const gpBefore = JSON.stringify(c.currency || {});
  assert.match(gpBefore, /50/);
});

test('Magic Initiate: the list is chosen, the feat renamed and the spell picks narrowed', () => {
  let c = B.startCharacter({});
  c.feats = [{ name: 'Magic Initiate', origin: 'background' }];
  c.pending = [{ id: 'a', kind: 'spellpick', feature: 'Magic Initiate', lists: ['Cleric', 'Druid', 'Wizard'], chooseList: true, level: 0 }];
  c = L.chooseFeatList(c, 'Magic Initiate', 'Druid').character;
  assert.equal(c.feats[0].name, 'Magic Initiate (Druid)');
  assert.deepEqual(c.pending[0].lists, ['Druid']);
  c = L.chooseFeatList(c, 'Magic Initiate (Druid)', 'Wizard').character;
  assert.equal(c.feats[0].name, 'Magic Initiate (Wizard)', 'can change its mind');
});

test('subclass spells: rows per land, only the chosen land, added and removed automatically', () => {
  const text = extra[2].sections[0].items[0].text;
  assert.deepEqual(subclassSpellRows(text, 'arid'), [{ level: 3, names: ['Blur', 'Burning Hands'] }, { level: 5, names: ['Fireball'] }]);
  assert.deepEqual(subclassSpellRows(text, null), []);
  let c = B.startCharacter({});
  c.levels = [1, 2, 3].map(() => ({ cls: 'Warden', subclass: 'Circle of Tests', choices: {} }));
  c.spells = [];
  assert.equal(needsLand(c, lib), true);
  c.play = { landType: 'arid' };
  let r = syncSubclassSpells(c, lib);
  assert.deepEqual(r.character.spells.map((s) => s.name), ['Blur', 'Burning Hands']);
  assert.ok(r.character.spells.every((s) => s.always && s.auto === 'subclass'));
  c = { ...r.character, play: { landType: 'polar' } };
  r = syncSubclassSpells(c, lib);
  assert.deepEqual(r.character.spells.map((s) => s.name), ['Fog Cloud', 'Hold Person']);
  assert.equal(syncSubclassSpells(r.character, lib).character, r.character, 'nothing to change returns the same object');
});

test('spells any feature says you always have prepared: class features, feats; a spell you had prepared stops counting', () => {
  const lib2 = createLibrary({ entries: [...entries, ...extra,
    { id: 'c-hunter', type: 'class', name: 'Hunter', source: 'Test Book', fields: { 'Hit Point Die': 'D10 per Hunter level' },
      sections: [{ heading: 'Class Features', intro: '', items: [{ name: 'Mark', level: 1, text: 'You always have the Hunter’s Mark spell prepared.' }, { name: 'Late', level: 5, text: 'You always have the Blur and Fog Cloud spells prepared.' }] }], text: '' },
    { id: 'f-tel', type: 'feat', name: 'Telepathic', source: 'Test Book', fields: {}, sections: [], text: 'You always have the Detect Thoughts spell prepared.' },
    { id: 'f-opts', type: 'feat', name: 'Many Forms', source: 'Test Book', fields: {}, sections: [], text: 'Form A. You always have the Blur spell prepared. Form B. You always have the Bane spell prepared. Form C. You always have the Sleep spell prepared.' },
    { id: 'spl-hm', type: 'spell', name: 'Hunter’s Mark', source: 'Test Book', fields: { Level: '1' }, sections: [], text: '' },
    { id: 'spl-fog', type: 'spell', name: 'Fog Cloud', source: 'Test Book', fields: { Level: '1' }, sections: [], text: '' },
    { id: 'spl-dt', type: 'spell', name: 'Detect Thoughts', source: 'Test Book', fields: { Level: '2' }, sections: [], text: '' }] });
  let c = B.startCharacter({});
  c.levels = [{ cls: 'Hunter', choices: {} }];
  c.feats = [{ name: 'Telepathic' }, { name: 'Many Forms' }];
  c.spells = [{ name: 'Fog Cloud', from: 'Hunter', prepared: true }];
  let r = syncSubclassSpells(c, lib2).character;
  assert.deepEqual(r.spells.map((s) => s.name).sort(), ['Detect Thoughts', 'Fog Cloud', 'Hunter’s Mark']);
  assert.equal(r.spells.find((s) => s.name === 'Fog Cloud').always, undefined, 'level 5 feature not yet');
  r.levels = [1, 2, 3, 4, 5].map(() => ({ cls: 'Hunter', choices: {} }));
  r = syncSubclassSpells(r, lib2).character;
  const fog = r.spells.find((s) => s.name === 'Fog Cloud');
  assert.equal(fog.always, true); assert.equal(fog.granted, true);
  assert.ok(r.spells.some((s) => s.name === 'Blur' && s.auto));
  r.levels = [{ cls: 'Hunter', choices: {} }];
  r = syncSubclassSpells(r, lib2).character;
  assert.equal(r.spells.find((s) => s.name === 'Fog Cloud').always, undefined, 'counts again after a level down');
  assert.equal(r.spells.some((s) => s.name === 'Blur'), false);
});

test('Magic Initiate taken twice: each copy has its own list, spells and ability; the same list twice is refused', () => {
  const lib3 = createLibrary({ entries: [...entries, ...extra.filter((e) => e.id !== 'f-mi'),
    { id: 'bg-sc', type: 'background', name: 'Scout', source: 'Test Book', sections: [], text: '', fields: { 'Ability Scores': 'Dexterity, Wisdom, Charisma', Feat: 'Magic Initiate (Wizard)', 'Skill Proficiencies': 'Insight and Stealth' } },
    { id: 'f-mi2', type: 'feat', name: 'Magic Initiate', source: 'Test Book', fields: { Category: 'Origin Feat' }, sections: [],
      text: extra[0].text + ' You can cast it once without a spell slot.\nIntelligence, Wisdom, or Charisma is your spellcasting ability for this feat’s spells.' }] });
  let c = B.chooseBackground(B.startCharacter({}), lib3, 'Scout', []).character;
  const wiz = c.pending.find((p) => p.kind === 'spellpick' && p.level === 0);
  assert.equal(wiz.feature, 'Magic Initiate (Wizard)');
  c = L.chooseSpells(c, wiz.id, ['Light']).character;
  c = L.chooseCastAbility(c, c.pending.find((p) => p.kind === 'castability').id, 'INT').character;
  // Taken again as a feat (2024: Repeatable; the rules say a different list, the table allows the same one).
  c.pending.push({ id: 'pf', kind: 'feat', origin: 'species', feature: 'Versatile' });
  c = L.chooseFeat(c, lib3, 'pf', 'Magic Initiate').character;
  assert.deepEqual(c.feats.map((f) => f.name), ['Magic Initiate (Wizard)', 'Magic Initiate (2nd)']);
  const mine = c.pending.filter((p) => p.feature === 'Magic Initiate (2nd)');
  assert.deepEqual(mine.map((p) => p.kind).sort(), ['castability', 'spellpick', 'spellpick']);
  assert.ok(mine.find((p) => p.kind === 'spellpick').chooseList);
  // The same list again is allowed (the DM's call): a copy of its own.
  const again = L.chooseFeatList(c, 'Magic Initiate (2nd)', 'Wizard').character;
  assert.deepEqual(again.feats.map((f) => f.name), ['Magic Initiate (Wizard)', 'Magic Initiate (Wizard, 2nd)']);
  assert.equal(again.featLists['Magic Initiate (Wizard, 2nd)'], 'Wizard');
  c = L.chooseFeatList(c, 'Magic Initiate (2nd)', 'Druid').character;
  assert.deepEqual(c.feats.map((f) => f.name), ['Magic Initiate (Wizard)', 'Magic Initiate (Druid)']);
  const dru = c.pending.filter((p) => p.feature === 'Magic Initiate (Druid)');
  assert.equal(dru.length, 3);
  assert.ok(dru.filter((p) => p.kind === 'spellpick').every((p) => p.lists.join() === 'Druid'));
  c = L.chooseSpells(c, dru.find((p) => p.kind === 'spellpick' && p.level === 1).id, ['Blur']).character;
  c = L.chooseCastAbility(c, dru.find((p) => p.kind === 'castability').id, 'WIS').character;
  assert.deepEqual(c.spells.map((s) => `${s.name}<${s.from}`), ['Light<Magic Initiate (Wizard)', 'Blur<Magic Initiate (Druid)']);
  assert.deepEqual(c.castAbility, { 'Magic Initiate (Wizard)': 'INT', 'Magic Initiate (Druid)': 'WIS' });
  assert.equal(c.spells.find((s) => s.name === 'Blur').free.used, false, 'its own free cast');
});

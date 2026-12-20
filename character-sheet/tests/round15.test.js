import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import * as L from '../lib/levelup.js';
import * as B from '../lib/build.js';
import { derive } from '../lib/engine.js';
import { renderDesc } from '../lib/richtext.js';
import { createIndex } from '../lib/search.js';
import { newCharacter } from '../lib/character.js';

const lib = createLibrary({ entries });
const MAGICIAN = { name: 'Magician', text: 'You know one extra cantrip from the Druid spell list. In addition, your mystical connection to nature gives you a bonus to your Intelligence (Arcana or Nature) checks. The bonus equals your Wisdom modifier (minimum bonus of +1).' };
const WARDEN = { name: 'Warden', text: 'Trained for battle, you gain proficiency with Martial weapons and training with Medium armor.' };
const ch = () => { const c = newCharacter({ name: 'T' }); c.abilities.base = { STR: 10, DEX: 10, CON: 10, INT: 10, WIS: 16, CHA: 10 }; c.pending = [{ id: 'p1', kind: 'choice', feature: 'Primal Order', count: 1, options: [MAGICIAN, WARDEN], levelIndex: null }]; return c; };

test('a picked role is applied, and changing it takes back what it gave', () => {
  let c = L.chooseOptions(ch(), 'p1', [WARDEN]).character;
  assert.ok(c.proficiencies.weapons.includes('Martial weapons') && c.proficiencies.armor.includes('Medium armor'));
  c = B.clearOption(c, lib, 'Primal Order');
  assert.ok(!c.custom.features.some((f) => f.group === 'Primal Order'));
  assert.ok(!c.proficiencies.weapons.includes('Martial weapons') && !c.proficiencies.armor.includes('Medium armor'));
  c.pending.push({ id: 'p2', kind: 'choice', feature: 'Primal Order', count: 1, options: [MAGICIAN, WARDEN], levelIndex: null });
  c = L.chooseOptions(c, 'p2', [MAGICIAN]).character;
  assert.ok(c.pending.some((p) => p.kind === 'spellpick' && p.feature === 'Magician'), 'the extra cantrip is asked for');
  // Magician: Arcana and Nature get the Wisdom modifier (+3).
  const d = derive(c, lib);
  assert.equal(d.skills.Arcana.bonus, 0 + 3);   // Intelligence +0, Wisdom +3
  assert.equal(d.skills.Nature.bonus, 3);
  assert.equal(d.skills.History.bonus, 0);
});

test('a sentence before the options is text, not a fold-out heading', () => {
  const html = renderDesc('You gain the following benefits.\nTwo Cantrips. You learn two cantrips.\nLevel 1 Spell. Choose a level 1 spell.');
  assert.ok(!/<summary>You gain the following benefits/.test(html));
  assert.match(html, /<summary>Two /);
  assert.match(html, /<summary>Level 1 Spell<\/summary>/);
});

test('search: a name match first, then text matches by kind, not by the shortest name', () => {
  const docs = [
    { id: 1, kind: 'rules', name: 'Ala', text: 'Senses passive Perception 13', prior: 0 },
    { id: 2, kind: 'rules', name: 'Imp', text: 'Senses passive Perception 11', prior: 0 },
    { id: 3, kind: 'rules', name: 'Observant', text: 'You gain a +5 bonus to your passive Perception', prior: 5 },
    { id: 4, kind: 'rules', name: 'Passive Perception', text: 'A passive check', prior: 8 },
  ];
  const r = createIndex(docs).search('passive perception').map((d) => d.name);
  assert.deepEqual(r.slice(0, 2), ['Passive Perception', 'Observant']);
});

test('Magic Initiate can be taken again with the same list', () => {
  const e = lib.find('feat', 'Magic Initiate') || { name: 'Magic Initiate', text: 'Repeatable. You can take this feat more than once, but you must choose a different spell list each time.', fields: {} };
  assert.ok(L.featRepeatable(e));
  const c = newCharacter({ name: 'T' }); c.feats = [{ name: 'Magic Initiate (Wizard)' }];
  assert.ok(!L.featQualifies(c, lib, derive(c, lib), e).reasons.includes('already taken'));
});

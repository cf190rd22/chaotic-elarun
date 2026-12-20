import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import * as L from '../lib/levelup.js';
import * as B from '../lib/build.js';
import { newCharacter } from '../lib/character.js';

const feat = (name, text) => ({ id: 'f-' + name, type: 'feat', name, source: 'Test Book', fields: { Category: 'General Feat' }, sections: [], text });
const lib = createLibrary({ entries: [...entries,
  feat('Kitchen Hand', 'You gain the following benefits.\nAbility Score Increase. Increase your Constitution or Wisdom by 1, to a maximum of 20.\nCook’s Utensils. You gain proficiency with Cook’s Utensils if you don’t already have it.\nArms. You gain proficiency with Martial weapons.'),
  feat('Spark Touched', 'You gain the following benefits.\nSpark Spell. Choose a level 1 spell from the Wizard spell list. You always have that spell prepared. You can cast it once without a spell slot, and you regain the ability to cast it in that way when you finish a Long Rest.'),
  feat('Lucky Break', 'You gain the following benefits.\nLuck Points. You have a number of Luck Points equal to your Proficiency Bonus. You regain your expended Luck Points when you finish a Long Rest.'),
] });
const base = () => { const c = newCharacter({ name: 'T' }); c.abilities.base = { STR: 10, DEX: 10, CON: 10, INT: 14, WIS: 10, CHA: 10 }; return c; };

test('a feat added by hand gives its increases and proficiencies, and removing it takes them all away', () => {
  const c0 = base();
  const r = B.addFeatByHand(c0);
  assert.equal(r.character.pending.find((p) => p.id === r.id).kind, 'feat');
  let c = L.chooseFeat(r.character, lib, r.id, 'Kitchen Hand', [{ ab: 'CON', value: 1 }]).character;
  const f = c.feats.find((x) => x.name === 'Kitchen Hand');
  assert.match(f.origin, /^manual:/);
  assert.ok(c.proficiencies.tools.includes('Cook’s Utensils'));
  assert.ok(c.proficiencies.weapons.includes('Martial weapons'));
  assert.ok(c.abilities.bonuses.some((b) => b.source === 'Kitchen Hand' && b.ab === 'CON'));
  c = B.removeHandFeat(c, 'Kitchen Hand');
  assert.equal(c.feats.length, 0);
  assert.ok(!c.proficiencies.tools.includes('Cook’s Utensils'));
  assert.ok(!(c.proficiencies.weapons || []).includes('Martial weapons'));
  assert.equal(c.abilities.bonuses.filter((b) => b.source === 'Kitchen Hand').length, 0);
});

test('a cancelled hand-added feat leaves nothing; a tracker feat keeps its tracker until removed', () => {
  const r = B.addFeatByHand(base());
  assert.equal(B.dropHandPending(r.character, r.id).pending.length, 0);
  let c = L.chooseFeat(r.character, lib, r.id, 'Lucky Break').character;
  assert.ok(c.trackers.some((t) => t.link === 'Lucky Break'), 'Luck Points tracker');
  c = B.removeHandFeat(c, 'Lucky Break');
  assert.ok(!c.trackers.some((t) => t.link === 'Lucky Break'));
});

test('a feat whose spell is cast without a slot gets no Use tracker (Magic Initiate)', () => {
  const r = B.addFeatByHand(base());
  const out = L.chooseFeat(r.character, lib, r.id, 'Spark Touched');
  assert.equal(out.trackers.length, 0);
  assert.ok(out.pending.some((p) => p.kind === 'spellpick' && p.freeCast));
});

test('a feat of your own: name and text, removable', () => {
  let c = B.addOwnFeat(base(), 'Blessing of the Tide', 'You can breathe water.');
  assert.equal(c.feats[0].text, 'You can breathe water.');
  c = B.removeHandFeat(c, 'Blessing of the Tide');
  assert.equal(c.feats.length, 0);
});

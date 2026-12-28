// Trackers of their own kind: dice rolled and recorded (Portent) and a ward with Hit Points (Arcane Ward);
// and the DM's Party overview of a player's sheet in play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import { recordedDice, wardFromText } from '../lib/levelup.js';
import { syncTrackers } from '../lib/build.js';
import { derive } from '../lib/engine.js';
import * as P from '../lib/play.js';
import { partyStatus } from '../lib/partystatus.js';
import { readParty } from '../lib/sync.js';

const PORTENT = 'Glimpses of the future begin to press on your awareness. Whenever you finish a Long Rest, roll two d20s and record the numbers rolled. You can replace any D20 Test made by you or a creature that you can see with one of these foretelling rolls. You must choose to do so before the roll, and you can replace a roll in this way only once per turn. Each foretelling roll can be used only once. When you finish a Long Rest, you lose any unused foretelling rolls.';
const GREATER = 'The visions in your dreams intensify and paint a more accurate picture in your mind of what is to come. Roll three d20s for your Portent feature rather than two.';
const WARD = 'You can weave magic around yourself for protection. When you cast an Abjuration spell with a spell slot, you can simultaneously use a strand of the spell’s magic to create a magical ward on yourself that lasts until you finish a Long Rest. The ward has a Hit Point maximum equal to twice your Wizard level plus your Intelligence modifier. Whenever you take damage, the ward takes the damage instead, but if you have any Resistances or Vulnerabilities, apply them before the ward takes the damage. If the damage reduces the ward to 0 Hit Points, you take any remaining damage. While the ward has 0 Hit Points, it can’t absorb damage, but its magic remains. Whenever you cast an Abjuration spell with a spell slot, the ward regains a number of Hit Points equal to twice the level of the spell slot. Alternatively, as a Bonus Action, you can expend a spell slot, and the ward regains a number of Hit Points equal to twice the level of the spell slot expended. Once you create the ward, you can’t create it again until you finish a Long Rest.';

test('Portent: two d20s after a Long Rest, three from Greater Portent at 14', () => {
  const r = recordedDice('Portent', PORTENT, [{ level: 14, text: GREATER }]);
  assert.deepEqual({ n: r.n, die: r.die, reset: r.reset, more: r.more }, { n: 2, die: 'd20', reset: 'long', more: [[14, 3]] });
  assert.equal(recordedDice('Portent', 'You roll a d20 when you attack.'), null, 'a roll not recorded: no tracker');
  const s = recordedDice('Tailor the Skein', 'Whenever you finish a Short or Long Rest, roll a d6 twice and record the numbers rolled. Your die increases at higher level. At 7th level it becomes a d8; at 11th level, it becomes a d10.');
  assert.deepEqual({ n: s.n, die: s.die, reset: s.reset, steps: s.dieSteps }, { n: 2, die: 'd6', reset: 'short', steps: [[7, 'd8'], [11, 'd10']] });
});

test('Arcane Ward: twice the Wizard level plus the Intelligence modifier', () => {
  assert.deepEqual(wardFromText(WARD), { formula: '2*LVL + INT', cls: 'Wizard' });
  assert.equal(wardFromText('You gain a ward of light.'), null);
});

const lib = createLibrary({ entries: [
  { id: 'w', type: 'class', name: 'Wizard', fields: { 'Hit Point Die': 'D6 per Wizard level', 'Primary Ability': 'Intelligence' }, text: '',
    table: { headers: ['Level', 'Proficiency Bonus', 'Class Features', '1', '2', '3'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '—', ...[[2], [3], [4, 2], [4, 3], [4, 3, 2]][Math.min(4, i)].concat(['—', '—', '—']).slice(0, 3).map(String)]) },
    sections: [{ name: 'Features', items: [{ name: 'Spellcasting', level: 1, text: 'Intelligence is your spellcasting ability.' }] }] },
  { id: 'd', type: 'subclass', name: 'Diviner', fields: { Class: 'Wizard' }, sections: [{ name: 'Features', items: [{ name: 'Portent', level: 3, text: PORTENT }, { name: 'Greater Portent', level: 14, text: GREATER }] }], text: '' },
  { id: 'a', type: 'subclass', name: 'Abjurer', fields: { Class: 'Wizard' }, sections: [{ name: 'Features', items: [{ name: 'Arcane Ward', level: 3, text: WARD }] }], text: '' },
] });
const wiz = (sub, lvl) => syncTrackers({ name: 'W', abilities: { base: { STR: 10, DEX: 14, CON: 14, INT: 18, WIS: 12, CHA: 8 } }, levels: Array.from({ length: lvl }, () => ({ cls: 'Wizard', hp: { method: 'avg' } })), subclasses: { Wizard: sub }, trackers: [], play: {}, inventory: [], spells: [] }, lib).character;

test('Portent on the sheet: recorded, each used once, lost and asked for again on a Long Rest', () => {
  let c = wiz('Diviner', 3);
  let t = derive(c, lib).trackers.find((x) => x.type === 'dice');
  assert.ok(t, 'a dice tracker'); assert.equal(t.max, 2); assert.equal(t.left, 0, 'none until rolled'); assert.equal(t.recorded, false);
  assert.equal(derive(wiz('Diviner', 14), lib).trackers.find((x) => x.type === 'dice').max, 3, 'Greater Portent');
  c = P.recordDice(c, t.key, [18, 2]).character;
  t = derive(c, lib).trackers.find((x) => x.type === 'dice');
  assert.deepEqual(t.rolls.map((r) => r.v), [18, 2]); assert.equal(t.left, 2);
  c = P.useDie(c, t.key, 1).character;
  t = derive(c, lib).trackers.find((x) => x.type === 'dice');
  assert.equal(t.left, 1); assert.equal(t.rolls[1].used, true); assert.equal(t.rolls[0].used, false, 'the one tapped, not the first');
  assert.equal(P.shortRest(c, lib).character.play.trackerRolls[t.key].length, 2, 'a Short Rest keeps them');
  const lr = P.longRest(c, lib);
  assert.equal(derive(lr.character, lib).trackers.find((x) => x.type === 'dice').recorded, false, 'unused ones are lost');
  assert.deepEqual(lr.events.find((e) => e.type === 'diceRoll').rolls, [{ key: t.key, label: 'Portent', n: 2, die: 'd20' }], 'the player is asked to roll: never rolled for them');
});

test('Arcane Ward: raised, takes damage first, regains, ends on a Long Rest', () => {
  let c = wiz('Abjurer', 6);
  let t = derive(c, lib).trackers.find((x) => x.type === 'ward');
  assert.equal(t.max, 2 * 6 + 4); assert.equal(t.up, false);
  const hp = derive(c, lib).hpMax;
  assert.equal(P.damage(c, lib, 3).character.play.hp, hp - 3, 'not raised: you take it');
  c = P.raiseWard(c, lib, t.key).character;
  assert.equal(P.raiseWard(c, lib, t.key).events[0].type, 'blocked', 'once a Long Rest');
  let r = P.damage(c, lib, 10);
  assert.equal(derive(r.character, lib).trackers.find((x) => x.type === 'ward').left, 6);
  assert.ok(!r.events.some((e) => e.type === 'concentrationSave'));
  assert.equal(P.currentHp(r.character, derive(r.character, lib)), hp, 'all on the ward');
  r = P.damage(r.character, lib, 9);
  assert.equal(P.currentHp(r.character, derive(r.character, lib)), hp - 3, 'what is left goes through');
  assert.equal(derive(r.character, lib).trackers.find((x) => x.type === 'ward').left, 0);
  c = P.wardChange(r.character, lib, t.key, -4).character;   // a 2nd-level Abjuration spell
  assert.equal(derive(c, lib).trackers.find((x) => x.type === 'ward').left, 4);
  c = P.wardChange(c, lib, t.key, -100).character;
  assert.equal(derive(c, lib).trackers.find((x) => x.type === 'ward').left, 16, 'never above its maximum');
  c = { ...c, play: { ...c.play, concentration: { spell: 'Alarm' } } };
  r = P.damage(c, lib, 20);
  assert.equal(r.events.find((e) => e.type === 'concentrationSave').damage, 4, 'the save is for the damage you take');
  const lr = P.longRest(c, lib).character;
  assert.equal(derive(lr, lib).trackers.find((x) => x.type === 'ward').up, false, 'ends on a Long Rest');
  assert.equal(P.raiseWard(lr, lib, t.key).events[0].raised, true, 'and can be raised again');
});

test('Party overview: HP, slots, trackers and stat blocks from a player’s sheet', () => {
  let c = wiz('Diviner', 5);
  const k = derive(c, lib).trackers.find((x) => x.type === 'dice').key;
  c = P.recordDice(c, k, [7, 15]).character;
  c = P.useDie(c, k, 0).character;
  c = P.damage(c, lib, 4).character;
  c = { ...c, play: { ...c.play, slotsUsed: { 1: 2 }, temp: 3, concentration: { spell: 'Fly' } } };
  const st = partyStatus(c, lib);
  assert.equal(st.hp, st.hpMax - 4); assert.equal(st.temp, 3); assert.equal(st.concentration, 'Fly');
  assert.deepEqual(st.slots.map((s) => [s.level, s.left, s.max]), [[1, 2, 4], [2, 3, 3], [3, 2, 2]]);
  const pt = st.trackers.find((t) => t.key === k);
  assert.deepEqual(pt.rolls, [{ v: 7, used: true }, { v: 15, used: false }]); assert.equal(pt.left, 1);
  assert.deepEqual(st.hitDice, [{ die: 'd6', left: 5, total: 5 }]);
});

test('readParty keeps the whole character, and reads again an old cache without it', async () => {
  const file = JSON.stringify({ format: 'elarun-character-sync', version: 1, savedAt: '2026-12-28T10:00:00Z', device: 'phone', character: { id: 'x', name: 'Ilsa', levels: [] }, summary: { hp: 3 } });
  let reads = 0;
  const gh = { read: async () => { reads++; return { sha: 's1', text: file }; } };
  const out = await readParty(gh, [{ id: 'x', sha: 's1', path: 'p' }], { x: { sha: 's1', name: 'Ilsa', summary: { hp: 3 } } });
  assert.equal(reads, 1, 'old cache without the character: read again');
  assert.equal(out.x.character.name, 'Ilsa');
  await readParty(gh, [{ id: 'x', sha: 's1', path: 'p' }], out);
  assert.equal(reads, 1, 'unchanged since: kept');
});

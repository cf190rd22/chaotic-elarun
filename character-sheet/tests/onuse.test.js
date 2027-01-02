// What a feature's words say happens when you use it: done by the sheet when its tracker is spent, never a roll assumed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordsOnUse, wordsNow } from '../lib/onuse.js';

const trackers = [{ key: 'use:focus-points', label: 'Focus Points' }, { key: 'use:uncanny-metabolism', label: 'Uncanny Metabolism' }];
const D = { classes: [{ cls: 'Monk', level: 8 }, { cls: 'Druid', level: 4 }], mods: { WIS: 4, CON: 2 }, pb: 3, martialArtsDie: '1d8' };

test('Uncanny Metabolism: all Focus Points back, and Hit Points from your Monk level plus your Martial Arts die', () => {
  const t = 'When you roll Initiative, you can regain all expended Focus Points. When you do so, roll your Martial Arts die, and regain a number of Hit Points equal to your Monk level plus the number rolled. Once you use this feature, you can’t use it again until you finish a Long Rest.';
  const got = wordsOnUse(t, trackers, 'use:uncanny-metabolism');
  assert.deepEqual(got.map((x) => x.what), ['regain', 'heal']);
  assert.equal(got[0].tracker.key, 'use:focus-points'); assert.equal(got[0].all, true);
  const w = wordsNow(got[1].s, D);
  assert.match(w.text, /your Monk level \(8\)/);
  assert.equal(w.dice, '1d8+8'); assert.equal(w.amount, null, 'a roll: asked, never assumed');
});

test('a rest’s refill, another creature, "can’t regain", a trigger of its own: not something using it does', () => {
  assert.equal(wordsOnUse('You regain all expended Focus Points when you finish a Short or Long Rest.', trackers).length, 0);
  assert.equal(wordsOnUse('The target can’t regain Hit Points until the end of your next turn.', trackers).length, 0);
  assert.equal(wordsOnUse('At the start of each of your turns, you regain Hit Points equal to 5 plus your Constitution modifier.', trackers).length, 0);
  assert.equal(wordsOnUse('When you regain Hit Points from Second Wind, you gain a number of Temporary Hit Points equal to the roll’s total.', trackers).length, 0);
  assert.equal(wordsOnUse('Those creatures each gain Temporary Hit Points equal to half your Warlock level.', trackers).length, 0);
});

test('Second Wind asks for the roll; Wild Shape’s Temporary Hit Points are just your Druid level; "three times" is asked', () => {
  const sw = wordsOnUse('As a Bonus Action, you can use it to regain Hit Points equal to 1d10 plus your Fighter level.', trackers);
  assert.equal(sw[0].what, 'heal');
  const ws = wordsOnUse('When you assume a Wild Shape form, you gain a number of Temporary Hit Points equal to your Druid level.', trackers);
  assert.equal(ws[0].what, 'temp'); assert.equal(wordsNow(ws[0].s, D).amount, 4);
  const cf = wordsOnUse('You gain a number of Temporary Hit Points equal to three times your Druid level.', trackers);
  assert.equal(wordsNow(cf[0].s, D).amount, null);
});

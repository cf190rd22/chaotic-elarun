import test from 'node:test';
import assert from 'node:assert/strict';
import { readSentence } from '../lib/defences.js';

test('a bonus on saves against a condition, always on', () => {
  const g = readSentence('Whenever you make a saving throw against the Frightened condition, you gain a bonus to the saving throw equal to your Proficiency Bonus.');
  const s = g.find((x) => x.kind === 'saves');
  assert.ok(s && s.always && s.x === 'bonus' && /against Frightened/.test(s.what) && s.eq === 'Proficiency Bonus');
  const h = readSentence('You have a +1 bonus to saving throws against spells.').find((x) => x.kind === 'saves');
  assert.ok(h && /^\+1 on saves against spells/.test(h.what));
});

test('Advantage on skill checks is read', () => {
  const g = readSentence('You require half as much food and water to survive, and you have Advantage on Wisdom (Survival) checks made to forage for food and water.');
  assert.deepEqual(g.filter((x) => x.kind === 'checks').map((x) => x.what), ['Advantage on Wisdom (Survival) checks made to forage for food and water']);
});

test('Heroic Inspiration when you become Bloodied', () => {
  const g = readSentence('Immediately after you take damage that causes you to be Bloodied, you gain Heroic Inspiration.');
  assert.ok(g.some((x) => x.kind === 'bloodied'));
  assert.ok(!readSentence('You gain Heroic Inspiration when you finish a Long Rest.').some((x) => x.kind === 'bloodied'));
});

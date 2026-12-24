import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestMode } from '../lib/modetext.js';
import { isModeDie, toggleMode, turnModeKeys, effNow } from '../lib/actions.js';

const DEF = "When you take the Attack action on your turn, you can expend one use of your Bardic Inspiration to make a melee attack. You also add the number rolled to your AC until the start of your next turn.";

test('Defensive Flourish: the number rolled goes on AC, as its own die, until the start of your next turn', () => {
  const s = suggestMode(DEF);
  const ac = s.effects.find((e) => e.stat === 'ac');
  assert.equal(ac.value, 'die');
  assert.equal(s.duration, 'turn');
});
test('"its AC" (an ally\'s reaction) is not your own AC', () => {
  const s = suggestMode('It can use its Reaction to roll the Bardic Inspiration die and add the number rolled to its AC against that attack.');
  assert.equal(s.effects.find((e) => e.stat === 'ac'), undefined);
});
test('"die" counts as a die: asked for, never a fixed number', () => {
  assert.equal(isModeDie('die'), true);
  assert.equal(isModeDie('1d8'), true);
  assert.equal(isModeDie('3'), false);
  assert.equal(effNow({ id: 'e0', stat: 'ac', value: 'die' }, {}), 0);
  assert.equal(effNow({ id: 'e0', stat: 'ac', value: 'die' }, { e0: 6 }), 6);
});
test('how long it lasts, chosen as it comes on, wins over the mode and goes when it goes off', () => {
  const c = { actionPrefs: { modes: { 'f:x': { label: 'X', effects: [{ stat: 'ac', value: 'die' }] } } } };
  let n = toggleMode(c, 'f:x', { e0: 5 }, 'turn').character;
  assert.deepEqual(turnModeKeys(n), ['f:x']);
  assert.equal(n.play.modeValues['f:x'].e0, 5);
  n = toggleMode(n, 'f:x').character;
  assert.equal(n.play.modeUntil['f:x'], undefined);
  const m2 = { actionPrefs: { modes: { 'f:x': { label: 'X', duration: 'turn' } } } };
  const off = toggleMode(m2, 'f:x', null, '').character;
  assert.deepEqual(turnModeKeys(off), []);
});

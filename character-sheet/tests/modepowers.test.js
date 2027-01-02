// Modes can do what the effects builder does: a tracker's total while on, reminders at a moment while on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeAdjust } from '../lib/actions.js';
import { remindersAt } from '../lib/reminders.js';

const char = (on) => ({ actionPrefs: { modes: { 'f:rage': { label: 'Rage', effects: [{ stat: 'trackerMax:use:focus-points', value: 2 }], remind: { turnEnd: 'Ends unless you attacked or forced a save' } } } }, play: { activeModes: on ? ['f:rage'] : [] } });

test('a mode adds to a tracker’s total while it’s on (a key with colons kept whole)', () => {
  assert.deepEqual(modeAdjust(char(true)).trackerMax, { 'use:focus-points': 2 });
  assert.equal(modeAdjust(char(false)).trackerMax, undefined);
});

test('a mode’s reminder shows at its moment only while the mode is on', () => {
  assert.deepEqual(remindersAt(char(true), null, 'turnEnd').map((r) => r.text), ['Rage: Ends unless you attacked or forced a save']);
  assert.equal(remindersAt(char(false), null, 'turnEnd').length, 0);
  assert.equal(remindersAt(char(true), null, 'turn').length, 0);
});

test('builder: a number set "while one of my modes is on" counts only while that mode is on', async () => {
  const OF = await import('../lib/ownfx.js');
  const c = { fx: { 'Feat: Tough Hide': { rows: [{ what: 'ac', value: 2, when: 'mode', mode: 'f:rage', modeLabel: 'Rage' }, { what: 'speedMul', value: 2, when: 'mode', mode: 'f:rage' }] } } };
  assert.equal(OF.fxAdjust(c, {}, { modes: ['f:rage'] }).ac, 2);
  assert.equal(OF.fxAdjust(c, {}, { modes: ['f:rage'] }).speedMul, 2);
  assert.equal(OF.fxAdjust(c, {}, { modes: [] }).ac, undefined);
  assert.match(OF.fxText(c.fx['Feat: Tough Hide'].rows[0]), /while Rage is on/);
});

test('builder: effects for a mode coming on or going off, and the new kinds (Heroic Inspiration, a condition, Exhaustion)', async () => {
  const OF = await import('../lib/ownfx.js');
  const c = { fx: { 'Path of the World Tree: Vitality of the Tree': { rows: [{ what: 'tempHp', value: 'PB', when: 'modeOn', mode: 'f:rage', modeLabel: 'Rage' }, { what: 'exh', value: 1, when: 'modeOff', mode: 'f:rage', modeLabel: 'Rage' }, { what: 'insp', when: 'use' }] } } };
  assert.deepEqual(OF.fxOnMode(c, 'f:rage', 'modeOn').map((r) => r.what), ['tempHp']);
  assert.deepEqual(OF.fxOnMode(c, 'f:rage', 'modeOff').map((r) => r.what), ['exh']);
  assert.equal(OF.fxOnMode(c, 'f:other', 'modeOn').length, 0);
  assert.equal(OF.fxOnUse(c, 'Path of the World Tree: Vitality of the Tree', 'use')[0].what, 'insp');
  assert.equal(OF.fxText(c.fx['Path of the World Tree: Vitality of the Tree'].rows[1]), '1 level of Exhaustion, when Rage goes off.');
});

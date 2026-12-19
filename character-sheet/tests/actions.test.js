import { test } from 'node:test';
import assert from 'node:assert/strict';
import { economyOf, spellEffect, actionPrefs, modeAdjust, toggleMode, setMode, toggleStar, toggleQuick } from '../lib/actions.js';

test('which part of a turn a feature uses', () => {
  assert.equal(economyOf('You can take a Bonus Action to inspire another creature'), 'bonus');
  assert.equal(economyOf('When a creature within 30 feet fails a save, you can take a Reaction'), 'reaction');
  assert.equal(economyOf('As a Magic action, you touch a creature'), 'action');
  assert.equal(economyOf('You have Darkvision with a range of 60 feet.'), null);
  assert.equal(economyOf('', 'Reaction, which you take when you are hit'), 'reaction');
  assert.equal(economyOf('', '1 minute'), 'other');
});

test('spell effects: cantrip scaling, healing, conditions', () => {
  const vm = { fields: { Level: 'Cantrip', 'At Higher Levels': 'The damage increases by 1d6 when you reach levels 5 (2d6), 11 (3d6), and 17 (4d6).' }, text: 'take 1d6 Psychic damage' };
  assert.deepEqual(spellEffect(vm, 11, 3).effects, [{ dice: '3d6', type: 'Psychic' }]);
  const cw = { fields: { Level: '1', 'At Higher Levels': 'more' }, text: 'regains a number of Hit Points equal to 2d8 plus your spellcasting ability modifier.' };
  const r = spellEffect(cw, 3, 4);
  assert.deepEqual(r.effects, [{ dice: '2d8+4', type: 'heal' }]);
  assert.equal(r.upcast, true);
  assert.deepEqual(spellEffect({ fields: {}, text: 'it has the Prone and Incapacitated conditions' }, 1, 0).effects, [{ text: 'Prone/Incapacitated' }]);
});

test('old sheet choices carry over; modes add to the numbers while on', () => {
  const c = { play: { activeModes: [] }, legacy: { actions: [
    { name: 'Flourish - Defensive', kind: 'feat', atype: 'other', _flag: 'True', _modeLabel: 'Defensive Flourish', _modeAcBonus: '2' },
    { name: 'Blade Flourish', kind: 'feat', atype: 'feature' },
  ] } };
  const p = actionPrefs(c);
  assert.deepEqual(p.quick, ['f:flourish-defensive']);   // the old red dot is Quick ref
  assert.deepEqual(p.starred, []);
  assert.equal(p.group['f:blade-flourish'], 'additional');
  assert.deepEqual(modeAdjust(c), {});
  const on = toggleMode(c, 'f:flourish-defensive').character;
  assert.equal(modeAdjust(on).ac, 2);
  const off = setMode(on, 'f:flourish-defensive', null).character;
  assert.deepEqual(off.play.activeModes, []);
  assert.deepEqual(toggleStar(c, 'f:flourish-defensive').character.actionPrefs.starred, ['f:flourish-defensive']);
  assert.deepEqual(toggleQuick(c, 'f:flourish-defensive').character.actionPrefs.quick, []);
  // saved before the dot existed: stars stay in Quick ref
  assert.deepEqual(actionPrefs({ actionPrefs: { starred: ['x'], group: {}, hidden: [], modes: {}, custom: [] } }).quick, ['x']);
});

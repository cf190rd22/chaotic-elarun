import test from 'node:test';
import assert from 'node:assert/strict';

test('textOptions: the options a feature lists to pick one from', async () => {
  const { textOptions } = await import('../lib/modetext.js');
  const t = 'Whenever you take the Attack action, you can use one of the following Test Flourish options of your choice.\nGuarded Flourish. You expend one use and add the number rolled to your AC until the start of your next turn.\nSweeping Flourish. You expend one use; the damage equals the number you roll.\nMore text for the sweep.';
  const o = textOptions(t);
  assert.deepEqual(o.map((x) => x.name), ['Guarded Flourish', 'Sweeping Flourish']);
  assert.match(o[1].text, /More text/);
  assert.deepEqual(textOptions('A feature. With no list.\nAnother Line. Here.'), []);
});

test('chosenOnly: a feature read as its picked option only', async () => {
  const { chosenOnly } = await import('../lib/defences.js');
  const f = { name: 'Test Style', text: 'Pick a style. Choose one of the following options.\nGuard Style\nWhile wearing armor, you gain a +1 bonus to AC.\nSplit Style\nWhen you fight with two weapons, add your modifier.' };
  assert.equal(chosenOnly({}, f), f.text);
  const c = { importPicks: [{ name: 'Test Style', picks: ['Split Style'] }] };
  assert.doesNotMatch(chosenOnly(c, f), /Guard Style|\+1 bonus to AC/);
  assert.match(chosenOnly(c, f), /Pick a style[\s\S]*Split Style\nWhen you fight/);
  assert.match(chosenOnly({ custom: { features: [{ group: 'Test Style', name: 'Guard Style' }] } }, f), /\+1 bonus to AC/);
});

test('Fly, Swim, Climb and Burrow Speed from a mode: read from the words, and counted only while it is on', async () => {
  const { suggestMode } = await import('../lib/modetext.js');
  assert.deepEqual(suggestMode('Until it ends, you have a Fly Speed equal to your Speed.').effects.map((e) => [e.stat, e.value]), [['flySpeed', 'SPD']]);
  assert.deepEqual(suggestMode('You gain a Swim Speed of 40 feet.').effects.map((e) => [e.stat, e.value]), [['swimSpeed', 40]]);
  const A = await import('../lib/actions.js');
  const c = { actionPrefs: { modes: { 'f:x': { label: 'Wings', effects: [{ stat: 'flySpeed', value: 'SPD' }, { stat: 'climbSpeed', value: 20 }] } } }, play: { activeModes: ['f:x'] } };
  const out = A.modeAdjust(c, {});
  assert.deepEqual(out.modeSpeeds, { Fly: { mult: 1, why: 'Wings' }, Climb: { ft: 20, why: 'Wings' } });
  assert.equal(A.modeNowText(c.actionPrefs.modes['f:x'], {}, {}), 'Fly Speed = your Speed, Climb Speed 20 ft.');
  assert.deepEqual(A.modeAdjust({ ...c, play: { activeModes: [] } }, {}), {});
});

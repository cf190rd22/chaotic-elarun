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

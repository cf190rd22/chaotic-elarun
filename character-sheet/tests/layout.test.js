import test from 'node:test';
import assert from 'node:assert/strict';
import * as LY from '../lib/layout.js';

test('Layout: default, saved, cleaned, new items appended, reset', () => {
  assert.deepEqual(LY.layoutOf({}, 'bar').items, LY.DEFAULT_BAR);
  assert.equal(LY.layoutOf({}, 'side').custom, false);
  let c = LY.setLayout({ name: 'X' }, 'bar', ['hp', 'ac', 'nonsense', 'hp', 'card:saves', 'card:bogus']);
  assert.deepEqual(LY.layoutOf(c, 'bar').items, ['hp', 'ac', 'card:saves']);   // unknown and repeated dropped
  // A card the sheet gained after the layout was saved is added at the end; one the player hid stays hidden.
  c = { layout: { side: { items: ['skills', 'saves'], known: ['skills', 'saves', 'abil'] } } };
  const side = LY.layoutOf(c, 'side').items;
  assert.ok(!side.includes('abil'));
  assert.ok(side.includes('quick') && side.includes('spirits'));
  assert.deepEqual(side.slice(0, 2), ['skills', 'saves']);
  assert.equal(LY.resetLayout(c, 'side').layout, undefined);
});

test('Layout: groups (Rest, Saves and Skills), move, ungroup, not shown', () => {
  let items = LY.groupTogether(LY.DEFAULT_BAR, ['sr', 'lr'], 'Rest', '⛺');
  assert.deepEqual(items.map((x) => (LY.isGroup(x) ? `[${x.name}:${x.items}]` : x)), ['ac', 'hp', 'speed', 'init', 'dc', 'insp', '[Rest:sr,lr]', 'battle']);
  items = LY.moveTo(items, 'insp', items[6].id);
  assert.deepEqual(items[5].items, ['sr', 'lr', 'insp']);
  items = LY.moveTo(items, 'insp', null);
  assert.deepEqual(items.slice(5).map((x) => (LY.isGroup(x) ? 'G' : x)), ['G', 'insp', 'battle']);
  items = LY.ungroup(items, items[5].id);
  assert.deepEqual(items, ['ac', 'hp', 'speed', 'init', 'dc', 'sr', 'lr', 'insp', 'battle']);
  assert.ok(LY.notShown(items, 'bar').includes('pb') && LY.notShown(items, 'bar').includes('card:saves'));
  const s = LY.groupTogether(LY.DEFAULT_SIDE, ['saves', 'skills'], 'Saves & Skills', '🎲');
  const at = s.findIndex((x) => LY.isGroup(x));
  assert.equal(at, LY.DEFAULT_SIDE.indexOf('saves'));
  assert.deepEqual(LY.leaves(s).sort(), [...LY.DEFAULT_SIDE].sort());
});

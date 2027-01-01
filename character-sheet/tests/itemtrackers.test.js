// Item trackers on a sheet whose items came in without them (a D&D Beyond import): charges and once-a-dawn uses,
// one tracker per use (never a hand-made twin beside the item's own), shown only while the item is in use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { syncTrackers } from '../lib/build.js';
import { derive } from '../lib/engine.js';
import * as I from '../lib/inventory.js';

const lib = createLibrary({ entries: [...entries,
  { id: 'gs', type: 'item', name: 'Gentleman’s Blade', source: 'Test', fields: { Type: 'Weapon (scimitar)', Rarity: 'Rare', Attunement: 'Optional' },
    text: 'Even if you aren’t attuned to the sword, you gain a +1 bonus to attack and damage rolls made with this magic weapon.\nIn addition, the sword has 3 charges, which you can use only if you’re attuned to it. The sword regains 1d3 expended charges daily at dawn.' },
  { id: 'se', type: 'item', name: 'Eagle Cuirass', source: 'Test', fields: { Type: 'Armor (studded leather)', Rarity: 'Uncommon', Attunement: 'Required' },
    text: 'You can use your reaction to push yourself back. Once this property of the armor has been used, it can’t be used again until the next dawn.' }] });
const base = (inv, trackers = [], used = {}) => ({ name: 'T', abilities: { base: { STR: 10, DEX: 14, CON: 12, INT: 10, WIS: 10, CHA: 14 } }, levels: [{ cls: 'Fighter', hp: { method: 'avg' } }], trackers, play: { trackerUsed: used }, inventory: inv, spells: [] });

test('charges on an imported item get their tracker; shown only once attuned where its text needs it', () => {
  const c = syncTrackers(base([{ id: 'a', name: 'Gentleman’s Blade', qty: 1, equipped: true, attuned: false }]), lib).character;
  const t = c.trackers.find((x) => x.key === 'item:a');
  assert.ok(t, 'tracker made');
  assert.equal(t.max, 3); assert.equal(t.reset, 'dawn');
  assert.equal(derive(c, lib).trackers.find((x) => x.key === 'item:a').active, false, 'not attuned: hidden');
  const on = I.updateItem(c, lib, 'a', { attuned: true }).character;
  assert.equal(derive(on, lib).trackers.find((x) => x.key === 'item:a').active, true);
  assert.equal(syncTrackers(c, lib).added.length, 0, 'not added twice');
});

test('a once-a-dawn item: named after the item alone, one tracker even with a hand-made twin, spent use kept, hidden when off', () => {
  const inv = [{ id: 'e', name: 'Eagle Cuirass', qty: 1, equipped: true, attuned: true }];
  const old = { key: 'item:e:once0', label: 'Eagle Cuirass: Once a dawn', type: 'boxes', max: 1, reset: 'dawn', auto: true, item: 'e' };
  const hand = { key: 'tk-1', label: 'Eagle Cuirass', type: 'boxes', max: 1, reset: 'dawn', custom: true };
  const c = syncTrackers(base(inv, [hand, old], { 'tk-1': 1 }), lib).character;
  const mine = c.trackers.filter((t) => /Eagle/.test(t.label));
  assert.equal(mine.length, 1);
  assert.equal(mine[0].key, 'item:e:once0');
  assert.equal(mine[0].label, 'Eagle Cuirass');
  assert.equal(c.play.trackerUsed['item:e:once0'], 1);
  const off = I.updateItem(c, lib, 'e', { equipped: false, attuned: false }).character;
  assert.equal(derive(off, lib).trackers.find((t) => t.key === 'item:e:once0').active, false);
  // Added fresh: the item's name alone, not "…: Once a dawn".
  const added = I.addItem(base([]), lib, { name: 'Eagle Cuirass' }).character;
  assert.deepEqual(added.trackers.map((t) => t.label), ['Eagle Cuirass']);
});

test('Check item: brings back a tracker the player deleted, merges a hand-made twin, and says what it already had', async () => {
  const { checkItem } = await import('../lib/build.js');
  const inv = [{ id: 'a', name: 'Gentleman’s Blade', qty: 1, equipped: true, attuned: true }, { id: 'e', name: 'Eagle Cuirass', qty: 1, equipped: true, attuned: true }];
  // The blade's charges tracker was deleted (dismissed): the visit check leaves it gone, Check item brings it back.
  const c0 = base(inv, [], {}); c0.trackerDismissed = ['item:a'];
  assert.ok(!syncTrackers(c0, lib).character.trackers.some((t) => t.key === 'item:a'));
  const r = checkItem(c0, lib, 'a');
  assert.deepEqual(r.added.map((t) => t.key), ['item:a']);
  assert.ok(!(r.character.trackerDismissed || []).includes('item:a'));
  assert.equal(checkItem(r.character, lib, 'a').added.length, 0, 'second check adds nothing');
  assert.deepEqual(checkItem(r.character, lib, 'a').had, ['Gentleman’s Blade: charges']);
  // A hand-made twin of the cuirass's use: merged, spent use kept.
  const c1 = base(inv, [{ key: 'tk-9', label: 'Eagle Cuirass', type: 'boxes', max: 1, reset: 'dawn', custom: true }], { 'tk-9': 1 });
  const r1 = checkItem(c1, lib, 'e');
  assert.deepEqual(r1.merged, ['Eagle Cuirass']);
  assert.deepEqual(r1.character.trackers.filter((t) => /Eagle/.test(t.label)).map((t) => t.key), ['item:e:once0']);
  assert.equal(r1.character.play.trackerUsed['item:e:once0'], 1);
});

test('a tracker the sheet made and you deleted is not added back when the sheet looks for missing trackers again', async () => {
  const { deleteTracker } = await import('../lib/trackers.js');
  const c = syncTrackers(base([{ id: 'e', name: 'Eagle Cuirass', qty: 1, equipped: true, attuned: true }]), lib).character;
  const t = (c.trackers || []).find((x) => /Eagle Cuirass/.test(x.label));
  assert.ok(t, 'made on the first look');
  const gone = deleteTracker(c, t.key).character;
  const again = syncTrackers(gone, lib);
  assert.equal(again.added.length, 0);
  assert.ok(!(again.character.trackers || []).some((x) => x.key === t.key));
});

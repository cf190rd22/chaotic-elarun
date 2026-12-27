import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import * as I from '../lib/inventory.js';

const lib = createLibrary({ entries: [...entries,
  { id: 'i1', type: 'item', source: 'T', name: 'Bag of Holding', fields: { Type: 'Wondrous Item', Rarity: 'Uncommon' }, text: 'This bag…' },
  { id: 'i2', type: 'item', source: 'T', name: 'Potion of Healing', fields: { Type: 'Potion', Rarity: 'Common' }, text: 'You regain 2d4 + 2 Hit Points.' },
] });

test('a pasted list: quantities either side, bullets, +1, commas, a table row; unknowns kept by name', () => {
  const rows = I.parseItemList(lib, 'Equipment\n- Bag of Holding\nPotion of Healing x3\n2x Dagger\nLongsword +1\nBackpack, 10 Torches\nRapier\t2 lb.\t1\nShiny pebble');
  const got = rows.map((r) => [r.name, r.qty, r.match ? (r.match.entry || r.match.base) : null, r.match?.bonus || 0]);
  assert.deepEqual(got.slice(0, 2), [['Bag of Holding', 1, 'Bag of Holding', 0], ['Potion of Healing', 3, 'Potion of Healing', 0]]);
  assert.equal(got[2][1], 2);
  assert.equal(got[3][0], 'Longsword +1');
  assert.deepEqual(got.slice(4, 6).map((x) => [x[0], x[1]]), [['Backpack', 1], ['Torch', 10]]);
  assert.equal(got[6][0], 'Rapier');
  assert.deepEqual(got[7], ['Shiny pebble', 1, null, 0]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import { migrateOldCharacter } from '../lib/migrate-old.js';

test('old sheet items keep their rarity and (homebrew) type, so names show in rarity colours', () => {
  const lib = createLibrary({ entries: [] });
  const old = { id: 1, name: 'Bard', abilities: { Strength: { score: 10 } }, cls: 'Bard', level: 1, level1: 1, hp: 8, ac: '12',
    items: [{ name: 'Mac-Fuirmidh Cittern', subtype: 'wondrous item', rarity: 'uncommon', attune: 'attuned', equipped: true },
      { name: 'Second Fiddle', subtype: 'Wondrous Item', equipped: true }] };
  const c = migrateOldCharacter(old, {}, lib);
  const [cit, fid] = c.inventory;
  assert.equal(cit.rarity, 'uncommon');
  assert.equal(cit.type, 'Wondrous Item');
  assert.equal(cit.attuned, true);
  assert.equal(fid.rarity, undefined);
  assert.equal(fid.equipped, true);
});

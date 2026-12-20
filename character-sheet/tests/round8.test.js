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

import * as A from '../lib/actions.js';
import { newCharacter } from '../lib/character.js';

test('modes: a die is rolled as it comes on and counts until it goes off; plain numbers still count', () => {
  let c = A.setMode(newCharacter({}), 'f:flourish-defensive', { label: 'Defensive Flourish', ac: '1d8', attack: 0, damage: 0, saveDc: 0, duration: 'turn' }).character;
  c = A.setMode(c, 'f:rage', { label: 'Rage', ac: 0, attack: 0, damage: 2, saveDc: 0 }).character;
  assert.equal(A.isModeDie('1d8'), true); assert.equal(A.isModeDie('2'), false);
  assert.deepEqual(A.modeAdjust(c), {});
  c = A.toggleMode(c, 'f:flourish-defensive', { ac: 5 }).character;
  c = A.toggleMode(c, 'f:rage').character;
  assert.deepEqual(A.modeAdjust(c), { ac: 5, damage: 2 });
  c = A.toggleMode(c, 'f:flourish-defensive').character;
  assert.deepEqual(A.modeAdjust(c), { damage: 2 });
  assert.equal(c.play.modeValues['f:flourish-defensive'], undefined);
  assert.deepEqual(A.turnModeKeys(c), ['f:flourish-defensive']);
});

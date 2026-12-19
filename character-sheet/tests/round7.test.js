import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import * as Q from '../lib/equipment.js';
import * as I from '../lib/inventory.js';

const lib = createLibrary({ entries: [] });
const tables = Q.equipmentTables(lib);

test('attunement: an old sheet item says so in its description; it can be set by hand either way', () => {
  const cittern = I.makeItem({ name: 'Mac-Fuirmidh Cittern', custom: true, desc: 'A creature that attempts to play the instrument without being attuned to it must succeed on a DC 15 Wisdom saving throw.' });
  assert.equal(Q.resolveItem(lib, tables, cittern).needsAttunement, true);
  const rope = I.makeItem({ name: 'Rope', custom: true, desc: 'Fifty feet of hempen rope.' });
  assert.equal(Q.resolveItem(lib, tables, rope).needsAttunement, false);
  assert.equal(Q.resolveItem(lib, tables, { ...rope, attune: true }).needsAttunement, true);
  assert.equal(Q.resolveItem(lib, tables, { ...cittern, attune: false }).needsAttunement, false);
  const att = Q.attunement([Q.resolveItem(lib, tables, { ...cittern, attuned: true }), Q.resolveItem(lib, tables, rope)]);
  assert.deepEqual(att.list, ['Mac-Fuirmidh Cittern']);
});

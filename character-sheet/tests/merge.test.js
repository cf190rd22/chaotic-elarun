import { test } from 'node:test';
import assert from 'node:assert/strict';
import { github, syncCharacter, mergeItems, mergeCoins } from '../lib/sync.js';
import { fakeGitHub } from './fake-github.js';

const cfg = { owner: 'o', repo: 'r', token: 'tok' };
const it = (id, name, qty = 1) => ({ id, name, qty });

test('items, coins and notes: both devices’ changes are kept', async () => {
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const start = { id: 'c1', name: 'Lemmy', savedAt: 't0', play: { hp: 20 }, stamps: {}, spells: [], inventory: [it('a', 'Rope'), it('b', 'Lute')], currency: { gp: 100 }, custom: { notes: 'start' } };
  const first = await syncCharacter(gh, 'd', start, {}, 'phone');
  // The laptop takes the same version.
  const lap0 = await syncCharacter(gh, 'd', { ...start }, {}, 'laptop');
  // Phone: drops the rope, finds a dagger, spends 20 gp. Laptop: adds a potion, gets 50 gp, writes a note.
  const phone = { ...start, savedAt: 't1', inventory: [it('b', 'Lute'), it('c', 'Dagger')], currency: { gp: 80 } };
  const laptop = { ...start, savedAt: 't2', inventory: [it('a', 'Rope'), it('b', 'Lute'), it('d', 'Potion')], currency: { gp: 150 }, custom: { notes: 'met the duke' } };
  await syncCharacter(gh, 'd', phone, first.st, 'phone');
  const r = await syncCharacter(gh, 'd', laptop, lap0.st, 'laptop');
  assert.equal(r.action, 'merge');
  assert.deepEqual(r.character.inventory.map((x) => x.name).sort(), ['Dagger', 'Lute', 'Potion']);
  assert.equal(r.character.currency.gp, 130);
  assert.equal(r.character.custom.notes, 'met the duke');
});

test('mergeItems: a change beats a removal; both changed: the newer save', () => {
  const b = [it('a', 'Rope', 1)];
  assert.deepEqual(mergeItems(b, [it('a', 'Rope', 3)], []).map((x) => x.qty), [3]);           // changed here, removed there: kept
  assert.deepEqual(mergeItems(b, [it('a', 'Rope', 1)], []), []);                              // unchanged here, removed there: gone
  assert.deepEqual(mergeItems(b, [it('a', 'Rope', 2)], [it('a', 'Rope', 5)], true).map((x) => x.qty), [5]);
  assert.deepEqual(mergeCoins({ gp: 10, sp: 5 }, { gp: 0, sp: 5 }, { gp: 10, sp: 9 }), { gp: 0, sp: 9 });
});

test('two old-sheet characters with the same old number never share a GitHub file', async () => {
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const a = { id: 'migrated-401', name: 'Lemmy', importedAs: 'Lemmy', savedAt: 't1', play: {}, stamps: {}, spells: [] };
  await syncCharacter(gh, 'd', a, {}, 'p1');
  const b = { id: 'migrated-401', name: 'Kiza', importedAs: 'Kiza', savedAt: 't2', play: {}, stamps: {}, spells: [] };
  await assert.rejects(() => syncCharacter(gh, 'd', b, {}, 'p2'), /would share a file/);
});

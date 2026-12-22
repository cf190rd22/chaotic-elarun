import test from 'node:test';
import assert from 'node:assert/strict';
import * as PI from '../lib/party.js';

test('party inventory: add, who has it, take out, remove', () => {
  let { party: p, item } = PI.addPartyItem(PI.emptyParty(), { name: 'Potion of Healing', qty: 3 });
  p = PI.setHolder(p, item.id, { id: 'c1', name: 'Lemmy' }, 2);
  p = PI.setHolder(p, item.id, { id: null, name: 'Raggy' }, 1);
  assert.deepEqual(PI.liveItems(p)[0].holders.map((h) => h.name), ['Lemmy', 'Raggy']);
  const g = PI.byHolder(p);
  assert.deepEqual(g.groups.map((x) => x.holder.name), ['Lemmy', 'Raggy']);
  p = PI.setHolder(p, item.id, { id: 'c1', name: 'Lemmy' }, 0);
  assert.equal(PI.liveItems(p)[0].holders.length, 1);
  p = PI.takeOut(p, item.id, 1);
  assert.equal(PI.liveItems(p)[0].qty, 2);
  p = PI.takeOut(p, item.id, 5);
  assert.equal(PI.liveItems(p).length, 0);
  assert.equal(PI.qtyLeft(p.items[0]), 0);   // none left: gone from the list, but kept so a take made elsewhere still counts
});

test('two devices apart: merged item by item, newer wins, a removal sticks', async () => {
  const base = PI.addPartyItem(PI.emptyParty(), { name: 'Rope' });
  let a = base.party, b = base.party;
  await new Promise((r) => setTimeout(r, 5));
  a = PI.addPartyItem(a, { name: 'Lantern' }).party;
  b = PI.removePartyItem(b, base.item.id);
  await new Promise((r) => setTimeout(r, 5));
  const m = PI.mergeParty(a, b);
  assert.deepEqual(PI.liveItems(m).map((x) => x.name), ['Lantern']);
  assert.ok(PI.sameParty(PI.mergeParty(m, a), m));
});

test('character code: short, stable, different per id', () => {
  assert.match(PI.charCode('abc'), /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  assert.equal(PI.charCode('abc'), PI.charCode('abc'));
  const codes = new Set(Array.from({ length: 2000 }, (_, i) => PI.charCode('id-' + i)));
  assert.ok(codes.size > 1990);
});

const tick = () => new Promise((r) => setTimeout(r, 3));
test('party inventory, two players at once: both takes count, both holder changes stay', async () => {
  const base = PI.addPartyItem(PI.emptyParty(), { name: 'Potion of Healing', qty: 3 });
  const id = base.item.id;
  await tick();
  let a = PI.takeOut(base.party, id, 1, 'c1', 'Lemmy');
  await tick();
  let b = PI.takeOut(base.party, id, 1, 'c2', 'Sam');
  const m = PI.mergeParty(a, b);
  assert.equal(PI.liveItems(m)[0].qty, 1);          // 3 - 1 - 1, not 2
  assert.deepEqual(PI.mergeParty(b, a), m);          // the same whichever way round
  // Each holds some: two people's own changes both survive.
  await tick();
  a = PI.setHolder(m, id, { id: 'c1', name: 'Lemmy' }, 1, 'Lemmy');
  await tick();
  b = PI.setHolder(m, id, { id: 'c2', name: 'Sam' }, 1, 'Sam');
  assert.deepEqual(PI.liveItems(PI.mergeParty(a, b))[0].holders.map((h) => h.name).sort(), ['Lemmy', 'Sam']);
  // A rename and a take at the same time: both kept.
  await tick();
  a = PI.editPartyItem(m, id, { notes: 'From the crypt' }, 'Lemmy');
  b = PI.takeOut(m, id, 1, null, 'Sam');
  const m2 = PI.mergeParty(a, b);
  assert.equal(PI.liveItems(m2).length, 0);
  assert.equal(m2.items[0].notes, 'From the crypt');
});

test('party inventory: the last one taken twice is a clash, and a fresh copy says who got it', async () => {
  const base = PI.addPartyItem(PI.emptyParty(), { name: 'Cloak of Elvenkind', qty: 1 });
  const id = base.item.id;
  await tick();
  const a = PI.takeOut(base.party, id, 1, null, 'Lemmy');
  await tick();
  const b = PI.takeOut(base.party, id, 1, null, 'Sam');
  // Online: Sam's sheet reads Lemmy's copy first and is told.
  assert.deepEqual(PI.canTake(a, id), { ok: false, left: 0, msg: 'Already taken by Lemmy.' });
  assert.equal(PI.canTake(base.party, id).ok, true);
  // Offline both: a clash to sort out.
  const m = PI.mergeParty(a, b);
  const cl = PI.clashes(m);
  assert.equal(cl.length, 1);
  assert.deepEqual(cl[0].takers.sort(), ['Lemmy', 'Sam']);
  assert.equal(PI.clashes(PI.settleClash(m, id, 'DM')).length, 0);
  // Removed sticks against a take made elsewhere.
  const r = PI.mergeParty(PI.removePartyItem(base.party, id), a);
  assert.equal(r.items[0].deleted, true);
});

test('party inventory: an old-style copy (no counts per take) still reads and merges', () => {
  const old = { format: PI.PARTY_FORMAT, items: [{ id: 'pi-x', name: 'Rope', qty: 2, holders: [{ id: null, name: 'Raggy', qty: 1 }], at: '2026-01-01T00:00:00.000Z', by: '' }] };
  assert.equal(PI.liveItems(old)[0].qty, 2);
  const t = PI.takeOut(old, 'pi-x', 1, null, 'Lemmy');
  const m = PI.mergeParty(old, t);
  assert.equal(PI.liveItems(m)[0].qty, 1);
  assert.ok(PI.sameParty(m, PI.mergeParty(m, old)));
});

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
  assert.equal(p.items[0].deleted, true);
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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcileHold, releaseHold, heldValue } from '../lib/hold.js';

// A stand-in for derive: maximums from a "rules version", as a sheet or library update would change them.
let rules = { hp: 49, slot1: 4, ki: 2 };
const derive = (c) => ({
  hpMax: rules.hp + (c.bonusHp || 0), slots: [rules.slot1], pact: null,
  trackers: [{ key: 'ki', label: 'Focus Points', max: rules.ki }], hitDice: { d8: 5 },
});
const shown = (c) => { const h = c.play?.held; const d = derive(c); return { hp: heldValue(h, 'hpMax', null, d.hpMax), slot1: heldValue(h, 'slots', 1, d.slots[0]), ki: heldValue(h, 'trackers', 'ki', 2 && d.trackers[0].max) }; };

test('an update holds the old maximums until a long rest; a player change applies at once', () => {
  rules = { hp: 49, slot1: 4, ki: 2 };
  let c = { id: 'a', name: 'Ves', play: { hp: 30 } };
  let r = reconcileHold(c, derive);
  assert.equal(r.held.length, 0);
  c = r.character;
  assert.ok(c.play.lastMax);
  assert.equal(reconcileHold(c, derive).character, c, 'nothing changed: same object, no save');
  // The library is updated: more HP, more Focus Points. The character did not change.
  rules = { hp: 52, slot1: 4, ki: 3 };
  r = reconcileHold(c, derive);
  assert.deepEqual(r.held.map((x) => `${x.what} ${x.from}>${x.to}`), ['Max HP 49>52', 'Focus Points 2>3']);
  c = r.character;
  assert.deepEqual(shown(c), { hp: 49, slot1: 4, ki: 2 });
  assert.equal(c.play.hp, 30, 'current HP untouched');
  assert.equal(reconcileHold(c, derive).character, c, 'stable while held');
  // Spending uses (play state) keeps the hold.
  c = { ...c, play: { ...c.play, hp: 20 } };
  assert.deepEqual(shown(reconcileHold(c, derive).character), { hp: 49, slot1: 4, ki: 2 });
  // A second update while held keeps the first old number.
  rules = { hp: 55, slot1: 4, ki: 3 };
  c = reconcileHold(c, derive).character;
  assert.deepEqual(shown(c), { hp: 49, slot1: 4, ki: 2 });
  // An update that puts a number back as it was ends that hold.
  rules = { hp: 49, slot1: 4, ki: 3 };
  c = reconcileHold(c, derive).character;
  assert.equal(c.play.held.hpMax, undefined);
  assert.deepEqual(shown(c), { hp: 49, slot1: 4, ki: 2 });
  rules = { hp: 55, slot1: 4, ki: 3 };
  c = reconcileHold(c, derive).character;
  // Long rest: everything new applies.
  c = releaseHold(c);
  assert.equal(c.play.held, undefined);
  r = reconcileHold(c, derive);
  assert.equal(r.held.length, 0, 'no re-hold after the rest');
  c = r.character;
  assert.deepEqual(shown(c), { hp: 55, slot1: 4, ki: 3 });
});

test('a change to the character itself is never held', () => {
  rules = { hp: 49, slot1: 4, ki: 2 };
  let c = reconcileHold({ id: 'b', play: {} }, derive).character;
  c = { ...c, bonusHp: 5 };   // a level up, an item, an edit
  const r = reconcileHold(c, derive);
  assert.equal(r.held.length, 0);
  assert.equal(shown(r.character).hp, 54);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter, addLevel } from '../lib/character.js';
import { derive } from '../lib/engine.js';
import * as P from '../lib/play.js';

const lib = createLibrary({ entries: [...entries,
  { id: 'sp1', type: 'spell', name: 'Glow Ward', source: 'Test Book', fields: { Level: '1', Duration: '1 minute', Classes: 'Singer' }, sections: [], text: '' },
] });
const make = (spell) => {
  let c = newCharacter({ name: 'S' }); c.abilities.base.CHA = 16; for (let i = 0; i < 3; i++) c = addLevel(c, lib, 'Singer').character;
  c.trackers = [...(c.trackers || []), { key: 'lute', label: 'Lute charges', type: 'boxes', max: 2, reset: 'long' }];
  c.spells = [{ name: 'Glow Ward', from: 'Lute', origin: 'item', prepared: true, always: true, ...spell }];
  return c;
};
const left = (c) => derive(c, lib).trackers.find((t) => t.key === 'lute').left;

test('a single-use item spell that also spends a charge: both are spent', () => {
  const c = make({ single: { used: false, reset: 'long' }, charge: { key: 'lute', n: 1 } });
  const r = P.castSpell(c, lib, 0, { single: true });
  assert.ok(!r.events.some((e) => e.type === 'blocked'), JSON.stringify(r.events));
  assert.equal(r.character.spells[0].single.used, true);
  assert.equal(left(r.character), 1);
});

test('no charges left: the cast is blocked and its single use is kept', () => {
  let c = make({ single: { used: false, reset: 'long' }, charge: { key: 'lute', n: 2 } });
  c = P.useTracker(c, lib, 'lute', 1).character;
  const r = P.castSpell(c, lib, 0, { single: true });
  assert.ok(r.events.some((e) => e.type === 'blocked' && /Lute charges/.test(e.reason)));
  assert.equal(r.character.spells[0].single.used, false);
  assert.equal(left(r.character), 1);
});

test('without a charge link nothing changes: only the single use is spent', () => {
  const c = make({ single: { used: false, reset: 'long' } });
  const r = P.castSpell(c, lib, 0, { single: true });
  assert.equal(r.character.spells[0].single.used, true);
  assert.equal(left(r.character), 2);
});

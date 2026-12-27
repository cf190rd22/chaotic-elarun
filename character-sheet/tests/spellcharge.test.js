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

/* What the item's own text says, read by the sheet ("Glow Ward (2nd) (1 Charge)", "until the next dawn"). */
import { characterSpells, itemSpellRule } from '../lib/spells.js';
const lib2 = createLibrary({ entries: [...entries,
  { id: 'sp1', type: 'spell', name: 'Glow Ward', source: 'Test Book', fields: { Level: '1', Duration: '1 minute', Classes: 'Singer' }, sections: [], text: '' },
  { id: 'sp2', type: 'spell', name: 'Dim Veil', source: 'Test Book', fields: { Level: '2', Duration: '1 minute' }, sections: [], text: '' },
] });
const withItem = (spells, desc) => {
  let c = newCharacter({ name: 'S' }); c.abilities.base.CHA = 16; for (let i = 0; i < 3; i++) c = addLevel(c, lib2, 'Singer').character;
  c.inventory = [{ id: 'i1', name: 'Test Cittern', desc, chargesKey: 'cit' }];
  c.trackers = [...(c.trackers || []), { key: 'cit', label: 'Test Cittern Charges', type: 'boxes', max: 7, reset: 'long', item: 'i1' }];
  c.spells = spells.map((name) => ({ name, from: 'Test Cittern', prepared: true, always: false }));
  return c;
};
const TEXT = "7 Charges\nGlow Ward (2nd) (1 Charge), \nDim Veil(2nd) (2 Charges)\n\nOnce the Test Cittern has been used to cast a spell, it can’t be used to cast that spell again until the next dawn.";

test('the item text gives the level, the charges and once per dawn', () => {
  const c = withItem(['Glow Ward', 'Dim Veil'], TEXT);
  const r = itemSpellRule(c, lib2, c.spells[0]);
  assert.deepEqual([r.level, r.charges, r.once, r.key], [2, 1, true, 'cit']);
  assert.equal(itemSpellRule(c, lib2, c.spells[1]).charges, 2);   // "Dim Veil(2nd)": no space before the bracket
  const sp = characterSpells(c, lib2).find((s) => s.name === 'Glow Ward');
  assert.equal(sp.fixedLevel, 2); assert.deepEqual([sp.charge.key, sp.charge.n], ['cit', 1]); assert.equal(sp.single.used, false);
});

test('casting it: once per dawn and a charge, at the item’s level, then blocked', () => {
  const c = withItem(['Glow Ward'], TEXT), i = 0;
  const r = P.castSpell(c, lib2, i, { single: true });
  assert.ok(!r.events.some((e) => e.type === 'blocked'), JSON.stringify(r.events));
  assert.equal(r.events.find((e) => e.type === 'cast').level, 2);
  assert.equal(r.character.spells[0].single.used, true);
  assert.equal(derive(r.character, lib2).trackers.find((t) => t.key === 'cit').left, 6);
  assert.ok(P.castSpell(r.character, lib2, i, { single: true }).events.some((e) => e.type === 'blocked'));
});

test('a cost set to none in Edit stays none; an item without that text changes nothing', () => {
  const c = withItem(['Glow Ward'], TEXT); c.spells[0].charge = null; c.spells[0].single = null;
  const sp = characterSpells(c, lib2)[0];
  assert.equal(sp.charge, null); assert.equal(sp.single, null); assert.equal(sp.fixedLevel, 2);
  const plain = withItem(['Glow Ward'], 'A fine instrument.');
  const p2 = characterSpells(plain, lib2)[0];
  assert.equal(p2.fixedLevel, undefined); assert.equal(p2.charge, undefined); assert.equal(p2.single, undefined);
});

test('charges alone (no once per dawn): cast from the item on its charges', () => {
  const c = withItem(['Glow Ward'], '7 Charges\nGlow Ward (1st) (1 Charge)');
  const r = P.castSpell(c, lib2, 0, { item: true });
  assert.ok(!r.events.some((e) => e.type === 'blocked'), JSON.stringify(r.events));
  assert.equal(derive(r.character, lib2).trackers.find((t) => t.key === 'cit').left, 6);
});

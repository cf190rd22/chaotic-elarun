import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import { changeSubclass, chooseSubclass } from '../lib/levelup.js';

const lib = createLibrary({ entries: [
  { id: 1, type: 'class', name: 'Bard', source: 'Player’s Handbook', fields: { 'Primary Ability': 'Charisma', 'Hit Point Die': 'D8' }, sections: [{ name: 'Bard Class Features', items: [{ name: 'Bard Subclass', level: 3, text: 'You gain a Bard subclass of your choice.' }] }] },
  { id: 2, type: 'subclass', name: 'College of Swords (XGtE)', source: 'Homebrew', fields: { Class: 'Bard (2024)' }, sections: [{ name: 'Features', items: [{ name: 'Blade Flourish', level: 3, text: 'Some text.' }] }] },
  { id: 3, type: 'subclass', name: 'College of Lore', source: 'Player’s Handbook', fields: { Class: 'Bard' }, sections: [{ name: 'Features', items: [{ name: 'Cutting Words', level: 3, text: 'Some text.' }] }] },
] });

test('a subclass is found when the database names it a little differently', () => {
  assert.equal(lib.find('subclass', 'College of Swords').name, 'College of Swords (XGtE)');
  assert.equal(lib.find('subclass', 'Swords').name, 'College of Swords (XGtE)');
  assert.deepEqual(lib.subclassesOf('Bard').map((e) => e.name).sort(), ['College of Lore', 'College of Swords (XGtE)']);
  assert.equal(lib.find('subclass', 'College of Whistles'), null);
});

test('change subclass: the old one and what it gave go, a new one is asked for', () => {
  const c = { id: 'x', name: 'Lemmy', levels: [1, 2, 3, 4].map(() => ({ cls: 'Bard', hp: { method: 'avg' }, choices: {} })), subclasses: { Bard: 'College of Swords' },
    abilities: { base: { STR: 10, DEX: 14, CON: 12, INT: 10, WIS: 10, CHA: 16 }, bonuses: [] }, proficiencies: { skills: {}, saves: [] },
    spells: [{ name: 'Shield', from: 'College of Lore' }, { name: 'Healing Word', from: 'Bard', prepared: true }],
    trackers: [{ key: 'use:blade-flourish', label: 'Blade Flourish', auto: true, link: 'Blade Flourish', origin: 'subclass' }, { key: 'use:bardic', label: 'Bardic Inspiration', auto: true, link: 'Bardic Inspiration' }],
    custom: { features: [{ name: 'Fighting Style', group: 'College of Swords', fromOldSheet: true }] }, pending: [] };
  c.levels[2].choices.subclass = { cls: 'Bard', name: 'College of Swords' };
  const r = changeSubclass(c, lib, 'Bard');
  assert.equal(r.character.subclasses.Bard, undefined);
  assert.equal(r.pending.kind, 'subclass');
  assert.equal(r.pending.levelIndex, 2);
  assert.deepEqual(r.character.trackers.map((t) => t.key), ['use:bardic']);
  assert.deepEqual(r.character.custom.features, []);
  assert.deepEqual(r.character.spells.map((s) => s.name), ['Shield', 'Healing Word']);
  assert.ok(r.removed.includes('Tracker: Blade Flourish'));
  assert.equal(c.subclasses.Bard, 'College of Swords', 'the original is untouched');
  const done = chooseSubclass(r.character, lib, r.pending.id, 'College of Lore');
  assert.equal(done.character.subclasses.Bard, 'College of Lore');
  assert.equal(done.character.levels[2].choices.subclass.name, 'College of Lore');
});

import { armourExceptions } from '../lib/equipment.js';
import { changeClass } from '../lib/levelup.js';

test('armour made of something that takes a rule away: Mithral, Elven Chain, Adamantine', () => {
  assert.deepEqual(armourExceptions('Mithral is a light, flexible metal. If the armor normally imposes Disadvantage on Dexterity (Stealth) checks or has a Strength requirement, the mithral version of the armor doesn’t.'), { noStealthDis: true, noStrength: true });
  assert.deepEqual(armourExceptions('You gain a +1 bonus to Armor Class while you wear this armor. You are considered trained with this armor even if you lack training with Medium or Heavy armor.'), { anyTrained: true });
  assert.deepEqual(armourExceptions('While you’re wearing it, any Critical Hit against you becomes a normal hit.'), { critNormal: true });
  assert.deepEqual(armourExceptions('You have Disadvantage on Dexterity (Stealth) checks while wearing this armor.'), {});
});

test('change class: levels become the new class, what the old one gave goes, items stay', () => {
  const lib2 = createLibrary({ entries: [
    { id: 1, type: 'class', name: 'Bard', fields: { 'Hit Point Die': 'D8', 'Armor Training': 'Light armor' }, sections: [{ name: 'F', items: [{ name: 'Bard Subclass', level: 3, text: 'x' }, { name: 'Bardic Inspiration', level: 1, text: 'x' }] }] },
    { id: 2, type: 'class', name: 'Wizard', fields: { 'Hit Point Die': 'D6' }, sections: [{ name: 'F', items: [{ name: 'Wizard Subclass', level: 3, text: 'x' }] }] },
  ] });
  const c = { id: 'y', levels: [1, 2, 3].map(() => ({ cls: 'Bard', hp: { method: 'avg' }, choices: {} })), subclasses: { Bard: 'College of Lore' },
    abilities: { base: { STR: 10, DEX: 14, CON: 12, INT: 10, WIS: 10, CHA: 16 }, bonuses: [] }, proficiencies: { skills: {}, saves: [], armor: ['Light armor'], weapons: [] },
    spells: [{ name: 'Vicious Mockery', from: 'Bard' }, { name: 'Misty Step', from: 'Fey Touched' }],
    trackers: [{ key: 'bi', label: 'Bardic Inspiration', auto: true, link: 'Bardic Inspiration', levelFrom: 'Bard' }, { key: 'cloak', label: 'Cloak Charges' }],
    inventory: [{ id: 'i1', name: 'Lute', qty: 1, levelIndex: 0 }], feats: [{ name: 'Fey Touched', origin: 'background' }], pending: [] };
  const r = changeClass(c, lib2, 'Bard', 'Wizard');
  const n = r.character;
  assert.deepEqual(n.levels.map((l) => l.cls), ['Wizard', 'Wizard', 'Wizard']);
  assert.equal(n.subclasses.Bard, undefined);
  assert.deepEqual(n.spells.map((s) => s.name), ['Misty Step']);
  assert.deepEqual(n.trackers.map((t) => t.key), ['cloak']);
  assert.deepEqual(n.inventory.map((x) => x.name), ['Lute']);
  assert.deepEqual(n.feats.map((x) => x.name), ['Fey Touched']);
  assert.ok(!n.proficiencies.armor.includes('Light armor'));
  assert.ok(r.pending.some((p) => p.kind === 'subclass' && p.cls === 'Wizard'));
  assert.equal(c.levels[0].cls, 'Bard', 'the original is untouched');
});

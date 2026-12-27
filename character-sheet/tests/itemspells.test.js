import test from 'node:test';
import assert from 'node:assert/strict';
import { itemSpellNames, itemSpellText } from '../lib/spells.js';
import { renderDesc } from '../lib/richtext.js';

const NAMES = ['Fly', 'Invisibility', 'Levitate', 'Protection from Evil and Good', 'Confusion', 'Control Weather', 'Fire Storm', 'Mage Armor', 'Shield', 'Magic Missile', 'Meld into Stone', 'Stone Shape', 'Enlarge/Reduce', 'Resistance', 'Fear', 'Cure Wounds'];
const lib = { memo: new Map(), all: (k) => (k === 'spell' ? NAMES.map((name) => ({ name })) : []) };

test('Spells field, "following spells" list and level lines', () => {
  assert.deepEqual(itemSpellNames('Spells: Fly, Invisibility, Levitate, Protection from Evil and Good, Confusion, Control Weather, Fire Storm', lib),
    ['Fly', 'Invisibility', 'Levitate', 'Protection from Evil and Good', 'Confusion', 'Control Weather', 'Fire Storm']);
  assert.deepEqual(itemSpellNames('You can play it to cast one of the following spells: Fly, Invisibility, and Protection from Evil and Good.', lib), ['Fly', 'Invisibility', 'Protection from Evil and Good']);
  assert.deepEqual(itemSpellNames('Spells (each once per dawn)\nFire Storm (7th)\nFly (3rd)\nCure Wounds (level 5) (1 Charge)', lib), ['Fire Storm', 'Fly', 'Cure Wounds']);
});
test('tables, "cast the X spell", "version of X", "A or B"', () => {
  assert.deepEqual(itemSpellNames('Cast the spell shown.\nSpell\tCharge Cost\nMage Armor\t1\nShield\t1', lib), ['Mage Armor', 'Shield']);
  assert.deepEqual(itemSpellNames('expend it to cast the level 5 version of Magic Missile.', lib), ['Magic Missile']);
  assert.deepEqual(itemSpellNames('you can cast the Meld into Stone or Stone Shape spell from the weapon', lib), ['Meld into Stone', 'Stone Shape']);
  assert.deepEqual(itemSpellNames('cast the Enlarge/Reduce spell on yourself', lib), ['Enlarge/Reduce']);
});
test('a table that isn’t about spells reads nothing', () => {
  assert.deepEqual(itemSpellNames('Dragon\tResistance\nBlack\tAcid', lib), []);
  assert.deepEqual(itemSpellNames('Emotion\tColor\nFear\tGreen', lib), []);
});
test('level and once per dawn from a corrected list', () => {
  const t = 'Spells (each once per dawn)\nCure Wounds (5th)\nYou can play Anstruth Harp to cast one of the following spells: Cure Wounds (level 5). Once the Anstruth Harp has been used to cast a spell, it can’t be used to cast that spell again until the next dawn.';
  const r = itemSpellText(t, 'Cure Wounds'); assert.equal(r.level, 5); assert.equal(r.once, true);
});
test('a list of "Name (level)" lines isn’t turned into a heading', () => {
  const h = renderDesc('Fire Storm (7th)\nFly (3rd)\nProtection from Evil and Good (1st)');
  assert.ok(!/<details/.test(h), h);
  assert.ok(/<details/.test(renderDesc('Magician\nYou know one extra cantrip from the Wizard spell list of your choice.')));
});

import { removeItem, dropItemSpells } from '../lib/inventory.js';
test('removing an item takes its spells; class spells, renames and a second copy keep them', () => {
  const c = { inventory: [{ id: 'a', name: 'Ollamh Harp', qty: 1 }, { id: 'b', name: 'Rope', qty: 1 }], spells: [{ name: 'Fly', from: 'Ollamh Harp' }, { name: 'Fire Storm', from: 'Ollamh Harp' }, { name: 'Fly', from: 'Bard' }] };
  assert.deepEqual(removeItem(c, 'a').character.spells, [{ name: 'Fly', from: 'Bard' }]);
  assert.equal(removeItem(c, 'b').character.spells.length, 3);
  const renamed = { ...c, inventory: [{ id: 'a', name: 'My Harp', qty: 1 }, c.inventory[1]] };
  assert.equal(dropItemSpells(renamed, c).spells.length, 3);
  const two = { ...c, inventory: [...c.inventory, { id: 'c', name: 'Ollamh Harp', qty: 1 }] };
  assert.equal(removeItem(two, 'a').character.spells.length, 3);
});

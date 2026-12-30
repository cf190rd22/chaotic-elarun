import test from 'node:test';
import assert from 'node:assert/strict';
import { bookPick, bookPickLater, chooseSpells, upgradeBookConfirm } from '../lib/levelup.js';

const FIRST = 'Choose two Wizard spells from the Abjuration school, each of which must be no higher than level 2, and add them to your spellbook for free.';
const LATER = 'In addition, whenever you gain access to a new level of spell slots in this class, you can add one Wizard spell from the Abjuration school to your spellbook for free. The chosen spell must be of a level for which you have spell slots.';

test('Savant wording reads as a pick of spells for the spellbook', () => {
  assert.deepEqual(bookPick(FIRST), { count: 2, lists: ['Wizard'], school: 'Abjuration', level: 2, orLower: true, book: true });
  assert.deepEqual(bookPick('Sangromancy spells count as Wizard spells for you. Choose two Sangromancy spells, each of which must be no higher than level 2, and add them to your spellbook for free.'),
    { count: 2, lists: ['Sangromancy'], school: null, level: 2, orLower: true, book: true });
  assert.deepEqual(bookPickLater(LATER), { count: 1, lists: ['Wizard'], school: 'Abjuration', orLower: true, book: true });
  assert.equal(bookPick('Choose one level 1 spell from the Divination or Enchantment school of magic.'), null);
});

test('Spellbook picks go in the book unprepared, and one already there is only marked', () => {
  const c = { levels: [{ cls: 'Wizard', choices: {} }, { cls: 'Wizard', choices: {} }, { cls: 'Wizard', choices: {} }], spells: [{ name: 'Shield', from: 'Wizard', prepared: true, always: false }],
    pending: [{ id: 'p1', kind: 'spellpick', levelIndex: 2, cls: 'Wizard', classLevel: 3, feature: 'Abjuration Savant', ...bookPick(FIRST) }] };
  const n = chooseSpells(c, 'p1', ['Arcane Lock', 'Shield']).character;
  const { pick, ...lock } = n.spells.find((s) => s.name === 'Arcane Lock');
  assert.deepEqual(lock, { name: 'Arcane Lock', from: 'Wizard', prepared: false, always: false, book: 'Abjuration Savant', levelIndex: 2 });
  assert.deepEqual([pick.feature, pick.book, pick.level, pick.school, pick.levelIndex], ['Abjuration Savant', true, 2, 'Abjuration', 2], 'how it was picked, to change it later');
  assert.equal(n.spells.filter((s) => s.name === 'Shield').length, 1);
  assert.equal(n.spells.find((s) => s.name === 'Shield').prepared, true);
  assert.equal(n.spells.find((s) => s.name === 'Shield').book, 'Abjuration Savant');
  assert.equal(c.spells[0].book, undefined, 'the original is untouched');
  assert.equal(n.pending.length, 0);
});

test('An old "check your choice" for a Savant becomes its spell pick', () => {
  const c = { pending: [{ id: 'x', kind: 'confirm', levelIndex: 2, cls: 'Wizard', classLevel: 3, feature: 'Abjuration Savant', text: FIRST + '\n' + LATER, sentences: [FIRST] }] };
  const n = upgradeBookConfirm(c);
  assert.equal(n.pending.length, 1);
  assert.equal(n.pending[0].kind, 'spellpick');
  assert.equal(n.pending[0].school, 'Abjuration');
  assert.equal(n.pending[0].level, 2);
  assert.match(n.pending[0].title, /Abjuration Savant: 2 Abjuration spells for your spellbook \(level 2 or lower\)/);
  assert.equal(upgradeBookConfirm(n), n);
});

test('An imported spell with no source counts as already in the book', () => {
  const c = { levels: [{ cls: 'Wizard', choices: {} }], spells: [{ name: 'Shield', prepared: true }], pending: [{ id: 'p1', kind: 'spellpick', levelIndex: 0, cls: 'Wizard', classLevel: 3, feature: 'Abjuration Savant', ...bookPick(FIRST) }] };
  const n = chooseSpells(c, 'p1', ['Shield']).character;
  assert.equal(n.spells.length, 1);
  assert.equal(n.spells[0].book, 'Abjuration Savant');
});

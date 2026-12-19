/* Small made-up entries in the DM database's export shape, for tests. No book text. */
import { createLibrary } from '../lib/library.js';

const dash = '—';
const fullSlots = [
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
const halfSlots = (l) => (l < 2 ? [] : fullSlots[Math.ceil(l / 2) - 1]).slice(0, 5);
const pb = (l) => '+' + (2 + Math.floor((l - 1) / 4));
const pad = (arr, n) => Array.from({ length: n }, (_, i) => (arr[i] ? String(arr[i]) : dash));

function klass(name, die, cols, rowFor, features, extra = {}) {
  return {
    id: 'c-' + name, type: 'class', name, source: 'Test Book',
    fields: { 'Primary Ability': 'x', 'Hit Point Die': `D${die} per ${name} level`, 'Saving Throw Proficiencies': extra.saves || 'Wisdom and Charisma' },
    table: { headers: ['Level', 'Proficiency Bonus', 'Class Features', ...cols], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), pb(i + 1), dash, ...rowFor(i + 1)]) },
    sections: [{ heading: 'Class Features', intro: '', items: features }],
    text: '',
  };
}

export const entries = [
  klass('Singer', 8, ['Song Die', 'Cantrips', '1', '2', '3', '4', '5', '6', '7', '8', '9'], (l) => [l < 5 ? 'D6' : 'D8', '2', ...pad(fullSlots[l - 1], 9)], [
    { name: 'Spellcasting', level: 1, text: 'Charisma is your spellcasting ability for your Singer spells.' },
    { name: 'Jack of All Trades', level: 2, text: 'Half proficiency.' },
    { name: 'Expertise', level: 2, text: 'Choose two skills.' },
    { name: 'Subclass', level: 3, text: '' },
  ], { saves: 'Dexterity and Charisma' }),
  klass('Warden', 10, ['Vows', '1', '2', '3', '4', '5'], (l) => ['2', ...pad(halfSlots(l), 5)], [
    { name: 'Spellcasting', level: 1, text: 'Wisdom is your spellcasting ability for your Warden spells.' },
    { name: 'Extra Attack', level: 5, text: '' },
  ], { saves: 'Strength and Wisdom' }),
  klass('Pactbound', 8, ['Cantrips', 'Spell Slots', 'Slot Level'], (l) => ['2', l < 2 ? '1' : l < 11 ? '2' : '3', String(Math.min(5, Math.ceil(l / 2)))], [
    { name: 'Pact Magic', level: 1, text: 'Charisma is your spellcasting ability for your Pactbound spells.' },
  ]),
  klass('Brawler', 12, ['Rages'], (l) => [String(l < 3 ? 2 : 3)], [
    { name: 'Rage', level: 1, text: '' },
    { name: 'Subclass', level: 3, text: '' },
  ], { saves: 'Strength and Constitution' }),
  { id: 's-spellblade', type: 'subclass', name: 'Spellblade', source: 'Test Book', fields: { Class: 'Brawler' },
    sections: [{ heading: 'Subclass Features', intro: '', items: [
      { name: 'Spellcasting', level: 3, text: 'Intelligence is your spellcasting ability for these spells.' },
      { name: 'Arcane Strike', level: 7, text: '' }] }], text: '' },
  { id: 's-lore', type: 'subclass', name: 'College of Tests', source: 'Test Book', fields: { Class: 'Singer' },
    sections: [{ heading: 'Subclass Features', intro: '', items: [{ name: 'Cutting Remarks', level: 3, text: '' }, { name: 'More Secrets', level: 6, text: '' }] }], text: '' },
  { id: 'sp-stout', type: 'species', name: 'Stoutfolk', source: 'Test Book', fields: { Speed: '30 feet' },
    sections: [{ heading: 'Traits', intro: '', items: [{ name: 'Dwarven Toughness', level: null, text: 'Your Hit Point maximum increases by 1, and it increases by 1 again whenever you gain a level.' }] }], text: '' },
  { id: 'sp-quick', type: 'species', name: 'Quickling', source: 'Test Book', fields: { Speed: '35 feet' }, sections: [], text: '' },
  { id: 'f-alert', type: 'feat', name: 'Alert', source: 'Test Book', fields: { Category: 'Origin' }, sections: [], text: '' },
  { id: 'f-tough', type: 'feat', name: 'Tough', source: 'Test Book', fields: { Category: 'Origin' }, sections: [], text: '' },
  { id: 'm-goblin', type: 'monster', name: 'Goblin', source: 'Test Book', fields: {}, sections: [], text: '' },
];

export const lib = createLibrary({ format: 'dnd-reference-db', entries });

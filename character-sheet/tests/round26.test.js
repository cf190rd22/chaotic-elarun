import { test } from 'node:test';
import assert from 'node:assert/strict';
import { economyOf, spendFor, featureParts, dcFormula, featureNumbers } from '../lib/actions.js';
import { diceTable, poolFromText, usesFromText } from '../lib/levelup.js';

const FOCUS = { key: 'f', label: 'Focus Points', active: true };
const CD = { key: 'cd', label: 'Channel Divinity', active: true };

test('what a feature spends from a tracker', () => {
  assert.deepEqual(spendFor([FOCUS], 'Once per turn when you hit, you can expend 1 Focus Point to attempt a stunning strike.'), { tracker: FOCUS, n: 1 });
  assert.equal(spendFor([FOCUS], 'you can expend 3 Focus Points to gain Resistance').n, 3);
  assert.equal(spendFor([CD], 'you can expend one use of this class’s Channel Divinity to overwhelm foes').tracker, CD);
  assert.equal(spendFor([{ key: 'p', label: 'Psionic Energy Dice', active: true }], 'you can expend and roll a Psionic Energy Die').n, 1);
  assert.equal(spendFor([{ key: 's', label: 'Sorcery Points', active: true }], 'you must spend the number of Sorcery Points that it costs').vary, true);
  assert.equal(spendFor([{ key: 'l', label: 'Lay On Hands', active: true }], 'You must expend 5 Hit Points from the healing pool of Lay On Hands for each').n, 5);
  assert.equal(spendFor([FOCUS], 'You regain all expended Focus Points when you finish a Short Rest.'), null);
});

test('named uses inside a feature become their own actions', () => {
  const text = 'Your focus is represented by Focus Points.\nFlurry of Blows. You can expend 1 Focus Point to make two Unarmed Strikes as a Bonus Action.\nPatient Defense. You can take the Disengage action as a Bonus Action. Alternatively, you can expend 1 Focus Point to take both the Disengage and the Dodge actions as a Bonus Action.\nNote. Nothing to do.';
  const { parts, rest } = featureParts(text, [FOCUS]);
  assert.deepEqual(parts.map((p) => p.name), ['Flurry of Blows', 'Patient Defense']);
  assert.match(rest, /Note\. Nothing/);
  assert.equal(economyOf(parts[1].text), 'bonus');   // "take the Disengage action as a Bonus Action"
});

test('a save with a condition and a DC from the class', () => {
  assert.equal(dcFormula('the DC equals 8 plus your Wisdom modifier and Proficiency Bonus', { WIS: 3, PROF: 4 }), 15);
  const n = featureNumbers('The target must succeed on a Constitution saving throw. On a failed save, the target has the Stunned condition until the start of your next turn.', { classDc: 15 });
  assert.deepEqual([n.hit.save, n.hit.dc, n.effects[0].text], ['CON', 15, 'Stunned']);
});

test('pools and dice tables in a feature become trackers', () => {
  const psi = 'It is represented by your Psionic Energy Dice.\nPsi Warrior Energy Dice\nFighter Level\tDie Size\tNumber\n3\tD6\t4\n5\tD8\t6\n9\tD8\t8\nYou regain one of your expended Psionic Energy Dice when you finish a Short Rest, and you regain all of them when you finish a Long Rest.';
  assert.equal(diceTable(psi).label, 'Psionic Energy Dice');
  const p = poolFromText('Psionic Power', psi);
  assert.deepEqual([p.label, p.maxFormula, p.reset], ['Psionic Energy Dice', 'LVL>=9?8:LVL>=5?6:LVL>=3?4:0', 'short1']);
  assert.equal(usesFromText('Psionic Power', psi + ' Once you use this, you can’t do so again until you finish a Long Rest.'), null);
  assert.deepEqual(poolFromText('Divine Blessings', 'You have a pool of Divine Points equal to 1 + your Wisdom modifier (minimum of 1 point). You regain all expended points when you finish a Short or Long Rest.'), { label: 'Divine Points', maxFormula: 'MAX(1, 1+WIS)', type: 'boxes', reset: 'short', minLevel: null });
  assert.equal(poolFromText('Healing Light', 'You have a pool of d6s to fuel this healing. The number of dice in the pool equals 1 plus your Warlock level. Your pool regains all expended dice when you finish a Long Rest.').maxFormula, '1+LVL');
  assert.equal(usesFromText('Blood Strike', 'You can use this feature a number of times equal to 1 + your Constitution modifier (minimum of once), and you regain all expended uses when you finish a Short or Long Rest.').maxFormula, 'MAX(1, 1+CON)');
  assert.equal(usesFromText('Unstoppable Assault', 'As an action, you spin. Once you have used this feature, you cannot use it again until after you’ve finished a Long Rest.').max, 1);
});

import { pointSpells } from '../lib/spells.js';
test('spells a feature casts with its points', () => {
  const lib = { find: (t, n) => ['Hold Person', 'Levitate', 'Shatter', 'Detect Evil and Good', 'Mage Hand'].includes(n.trim()) ? { name: n.trim() } : null };
  const x = pointSpells('You know the Mage Hand spell. You can take a Magic action and expend 1 Focus Point to cast Detect Evil and Good. You can also take a Magic action and expend 2 Focus Points to cast Hold Person, Levitate, or Shatter. Wisdom is your spellcasting ability for these spells.', lib);
  assert.deepEqual(x.map((s) => [s.name, s.cost?.n ?? 0, s.ability]), [['Detect Evil and Good', 1, 'WIS'], ['Hold Person', 2, 'WIS'], ['Levitate', 2, 'WIS'], ['Shatter', 2, 'WIS'], ['Mage Hand', 0, 'WIS']]);
});

test('spells a feature lets you cast another way: no slot, once a day, only as a ritual, with its uses', () => {
  const names = ['Zone of Truth', 'Barkskin', 'Comprehend Languages', 'Find Familiar', 'Summon Dragon', 'Bestow Curse', 'Meld into Stone', 'Passwall', 'Stone Shape', 'Lesser Restoration', 'Greater Restoration', 'Find the Path'];
  const lib = { find: (t, n) => names.includes(n.trim()) ? { name: n.trim() } : null };
  const g = (txt) => pointSpells(txt, lib).map((s) => [s.name, s.grant || (s.cost ? `${s.cost.n} ${s.cost.label}` : '')]);
  assert.deepEqual(g('You can cast Zone of Truth without expending a spell slot.'), [['Zone of Truth', 'atWill']]);
  assert.deepEqual(g('You can cast the Barkskin spell on yourself once a day without expending a spell slot.'), [['Barkskin', 'free']]);
  assert.deepEqual(g('You can cast the Comprehend Languages spell but only as a Ritual. Charisma is your spellcasting ability for it.'), [['Comprehend Languages', 'ritual']]);
  assert.deepEqual(g('You learn the Find Familiar spell and can cast it as a Magic action without expending a spell slot.'), [['Find Familiar', 'atWill']]);
  assert.deepEqual(g('You can cast Summon Dragon without a Material component. You can also cast it once without a spell slot, and you regain the ability to cast it in this way when you finish a Long Rest.'), [['Summon Dragon', 'free']]);
  assert.deepEqual(g('You can take a Magic action and spend 3 Jinx Points to cast Bestow Curse.'), [['Bestow Curse', '3 Jinx Points']]);
  assert.deepEqual(g('You can expend a use of your Wild Shape to cast Meld into Stone, Passwall, or Stone Shape without a spell slot.'), [['Meld into Stone', '1 Wild Shape'], ['Passwall', '1 Wild Shape'], ['Stone Shape', '1 Wild Shape']]);
  assert.deepEqual(g('You can cast Lesser Restoration and Greater Restoration on a willing creature without expending spell slots.'), [['Lesser Restoration', 'atWill'], ['Greater Restoration', 'atWill']]);
  assert.deepEqual(g('When you cast Find the Path, you can choose two destinations.'), []);
});
test('a save then damage in the same sentence, or a save against a condition with the DC between', () => {
  const qp = featureNumbers('When you end them, the target must make a Constitution saving throw, taking 10d12 Force damage on a failed save or half as much damage on a successful one.', {});
  assert.deepEqual([qp.hit.save, qp.effects[0].dice, qp.effects[0].type], ['CON', '10d12', 'Force']);
  const hp = featureNumbers('It must succeed on a Wisdom saving throw against your spell save DC or have the Charmed condition for 1 minute.', {});
  assert.deepEqual([hp.hit.save, hp.effects[0].text], ['WIS', 'Charmed']);
});

import { knownId } from '../lib/layout.js';
test('a tracker whose key has a space can go on the numbers bar (Focus Points)', () => {
  assert.equal(knownId('bar', 'tk:col:monk:focus points'), true);
});

test('plural item names match the singular entry, not an item that mentions them', async () => {
  const { matchItem, relinkToLibrary } = await import('../lib/inventory.js');
  const { createLibrary } = await import('../lib/library.js');
  const L = createLibrary({ entries: [
    { id: 'p1', type: 'item', name: 'Potion of Healing', text: 'You regain 2d4 + 2 Hit Points.' },
    { id: 'r1', type: 'item', name: 'Robe of Useful Items', text: 'Patches include: 2 Potions of Healing (varies).' }] });
  assert.deepEqual(matchItem(L, 'Potions of Healing (varies)'), { entry: 'Potion of Healing', how: 'name' });
  const c = { inventory: [{ id: 'a', name: 'Potions of Healing (varies)', entry: 'Robe of Useful Items' }], importCheck: { items: [], matches: [{ kind: 'item', ref: 'a', from: 'Potions of Healing (varies)', to: 'Robe of Useful Items', how: 'text', ok: false }] } };
  const r = relinkToLibrary(c, L).character;
  assert.equal(r.inventory[0].entry, 'Potion of Healing');
  assert.equal(r.importCheck.matches[0].to, 'Potion of Healing');
});

test('a markdown stat block with a Source line: header lines stay header lines, no made-up Traits', async () => {
  const { parseBlocks } = await import('../lib/statblock.js');
  const raw = "# Dragon, Prismatic Wyrmling\n\n*Medium* *Dragon* *neutral*\n\n- **Armor Class:** 16 (natural armor)\n- **Hit Points:** 39 (6d8+12)\n- **Speed:** walk 30 ft. climb 15 ft.\n- **Challenge Rating:** 2 (450 XP)\n- **Source:** Tome of Beasts 3, page 140\n\n| STR | DEX | CON | INT | WIS | CHA |\n| --- | --- | --- | --- | --- | --- |\n| 15 (+2) | 10 (+0) | 15 (+2) | 14 (+2) | 12 (+1) | 13 (+1) |\n\n- **Saving Throws**: Dex +2, Con +4, Wis +3, Cha +3\n- **Skills:** perception +1\n- **Damage Immunities:** radiant\n- **Condition Immunities:** blinded\n- **Senses:** blindsight 10', darkvision 60', passive Perception 15\n- **Languages:** Draconic\n\n### Actions\n\n- **Bite:** Melee Weapon Attack: +4 to hit, 5 ft., one target, 7 (1d10+2) piercing damage.\n- **Spellcasting:** Int (DC 12) no material components: At will: dancing lights1/day ea: charm person color spray";
  const [b] = parseBlocks(raw, 'Dragon, Prismatic Wyrmling');
  assert.deepEqual(b.sections.map((s) => s.heading), ['Actions']);
  assert.equal(b.scores.CON, 15);
  assert.equal(b.saves.CON, '+4');
  assert.ok(b.lines.some(([l, v]) => l === 'Languages' && v === 'Draconic'));
  assert.match(b.sections[0].items[1].text, /dancing lights\n1\/day ea:/);
});

test('Boots of Speed text: Speed doubled as a number, Disadvantage on Opportunity Attacks against you', async () => {
  const { suggestMode } = await import('../lib/modetext.js');
  const s = suggestMode('While you wear these boots, you can take a Bonus Action to click the boots’ heels together. If you do, the boots double your Speed, and any creature that makes an Opportunity Attack against you has Disadvantage on the attack roll.');
  assert.deepEqual(s.effects.map((e) => [e.stat, e.value]), [['speedMul', 2]]);
  assert.deepEqual(s.adv.map((a) => [a.target, a.x]), [['againstOA', 'dis']]);
  const h = suggestMode('While you are infused, your Speed is doubled, and Opportunity Attacks against you are made with Disadvantage.');
  assert.ok(h.effects.some((e) => e.stat === 'speedMul') && h.adv.some((a) => a.target === 'againstOA'));
});

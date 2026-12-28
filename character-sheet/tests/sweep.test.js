// The full sweep's fixes, each held down by a test: subclass spell tables, replaced features, Mystic Arcanum,
// columns that count choices, and a feature's name matching its plural tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary, replacedBy } from '../lib/library.js';
import { subclassSpellRows, spellTableChoices, subclassSpells, arcanumLevels } from '../lib/spells.js';
import { choiceColumnText } from '../lib/levelup.js';

test('a subclass spell table: never the flavour table after it', () => {
  const t = 'You always have the listed spells prepared.\nClockwork Spells\nSorcerer Level\tSpells\n3\tAid, Alarm\n5\tDispel Magic\nIn addition, choose a manifestation.\nManifestations of Order\n1d6\tManifestation\n1\tSpectral cogwheels hover behind you.\n2\tThe hands of a clock spin in your eyes.';
  assert.deepEqual(subclassSpellRows(t), [{ level: 3, names: ['Aid', 'Alarm'] }, { level: 5, names: ['Dispel Magic'] }]);
});

test('a subclass spell table with columns: All, and the one chosen', () => {
  const t = 'Ebon Spells\nPaladin Level\tSpells (All)\tSpells (Blood)\tSpells (Frost)\n3\tDeath Grip\tVampiric Blood\tChains of Ice\n5\tDeath and Decay\tSpiritual Weapon\tFrostscythe';
  assert.deepEqual(spellTableChoices(t), ['Blood', 'Frost']);
  assert.deepEqual(subclassSpellRows(t), [{ level: 3, names: ['Death Grip'] }, { level: 5, names: ['Death and Decay'] }], 'nothing chosen yet: All only');
  assert.deepEqual(subclassSpellRows(t, null, 'Frost'), [{ level: 3, names: ['Death Grip', 'Chains of Ice'] }, { level: 5, names: ['Death and Decay', 'Frostscythe'] }]);
  const h = 'Cleric Level\tSowing\tGrowing\tReaping\n3\tDruidcraft, Goodberry\tGuidance\tChill Touch, Inflict Wounds';
  assert.deepEqual(spellTableChoices(h), ['Sowing', 'Growing', 'Reaping']);
  assert.deepEqual(subclassSpellRows(h, null, 'Reaping'), [{ level: 3, names: ['Chill Touch', 'Inflict Wounds'] }]);
});

test('a spell named with a limit or a mark, or without its wizard: the database’s spell', () => {
  const lib = createLibrary({ entries: [
    { id: 's1', type: 'spell', name: 'Conjure Animals', fields: { Level: '3' }, sections: [], text: '' },
    { id: 's2', type: 'spell', name: 'Tasha’s Hideous Laughter', fields: { Level: '1' }, sections: [], text: '' },
    { id: 's3', type: 'spell', name: 'Delay', fields: { Level: '1' }, sections: [], text: '' },
    { id: 'sc', type: 'subclass', name: 'Test Patron', fields: { Class: 'Warlock' }, sections: [{ items: [{ name: 'Test Patron Spells', level: 3, text: 'You always have the listed spells prepared.\nWarlock Level\tSpells\n3\tHideous Laughter,* Delay\n5\tConjure Animals (bats, rats, or wolves only)' }] }], text: '' }] });
  const c = { levels: Array.from({ length: 5 }, () => ({ cls: 'Warlock', subclass: 'Test Patron' })), subclasses: { Warlock: 'Test Patron' }, play: {}, spells: [] };
  const got = subclassSpells(c, lib).filter((s) => s.from === 'Test Patron').map((s) => [s.name, s.limit || null]);
  assert.deepEqual(got, [['Tasha’s Hideous Laughter', null], ['Delay', null], ['Conjure Animals', 'bats, rats, or wolves only']]);
});

test('a feature another replaces is gone (Ebon Blade: Death Coil for Lay On Hands)', () => {
  const rep = replacedBy([{ name: 'Death Coil', text: 'This feature replaces the Lay On Hands feature of the Paladin class.' }, { name: 'Runic Strikes', text: 'This feature replaces the Paladin’s Radiant Strikes feature.' }]);
  assert.equal(rep('Lay On Hands'), 'Death Coil');
  assert.equal(rep('Radiant Strikes'), 'Runic Strikes');
  assert.equal(rep('Divine Sense'), null);
});

test('a column that counts choices is no tracker (Sojourner Spirits); one that counts uses is', () => {
  const items = [{ text: 'When you gain certain Sojourner levels, you gain additional spirits of your choice, as shown in the Spirits column of the Sojourner table.' }];
  assert.equal(choiceColumnText(items, 'Spirits'), true);
  assert.equal(choiceColumnText([{ text: 'You can enter your Rage the number of times shown in the Rages column.' }], 'Rages'), false);
});

test('Mystic Arcanum: one spell level at 11, read from its text, up to four by 17', () => {
  const lib = createLibrary({ entries: [{ id: 'w', type: 'class', name: 'Warlock', fields: {}, sections: [{ items: [{ name: 'Mystic Arcanum', level: 11, text: 'Your patron grants you a magical secret called an arcanum. Choose one level 6 Warlock spell as this arcanum.\nYou can cast your arcanum spell once without expending a spell slot.\nAs shown in the Warlock Features table, you gain another Warlock spell of your choice that can be cast in this way when you reach Warlock levels 13 (level 7 spell), 15 (level 8 spell), and 17 (level 9 spell).' }] }], text: '' }] });
  const at = (n) => arcanumLevels({ levels: Array.from({ length: n }, () => ({ cls: 'Warlock' })) }, lib).flatMap((a) => a.levels);
  assert.deepEqual(at(10), []);
  assert.deepEqual(at(11), [6]);
  assert.deepEqual(at(14), [6, 7]);
  assert.deepEqual(at(17), [6, 7, 8, 9]);
});

// ---- Feats: the free cast, read from the feat's own words ----
import { freeCastRest, featChoices, freeCastOnSpell } from '../lib/levelup.js';
test('a feat free cast: its rest, and none for "a number of times"', () => {
  assert.deepEqual(freeCastRest('You can cast it once without a spell slot, and you regain the ability to cast it in this way when you finish a Long Rest.'), { reset: 'long' });
  assert.deepEqual(freeCastRest('You can cast it once without expending a spell slot. Once you cast it in this way, you can’t do so again until you finish a Short or Long Rest.'), { reset: 'short' });
  assert.equal(freeCastRest('You can cast it without a spell slot a number of times equal to your Proficiency Bonus, and you regain all expended uses when you finish a Long Rest.'), null);
});
test('Boon of Magic School Mastery: Rote Casting is at will, not a once-per-rest tracker', () => {
  const fe = { name: 'Boon of Magic School Mastery', text: 'You gain the following benefits.\nRote Casting. Choose a level 1 spell from the chosen school that appears on your class’s spell list. You always have that spell prepared and can cast it without a spell slot or spell components.\nSignature Arcanum. Choose a level 7 or lower spell from the chosen school. You always have that spell prepared. You can cast it once without a spell slot, and you regain the ability to cast it in this way when you finish a Long Rest.' };
  const sp = featChoices(fe).find((x) => x.kind === 'spellpick' && x.level === 1);
  assert.equal(sp.freeCast, false); assert.equal(sp.atWill, true);
  const sig = featChoices(fe).find((x) => x.kind === 'spellpick' && x.level === 7);
  assert.equal(sig.orLower, true, 'Signature Arcanum: any level 1-7 spell'); assert.equal(sig.freeCast, true); assert.equal(sig.freeReset, 'long');
});

// ---- Items: charges as the item's text gives them ----
import { magicInfo, equipmentTables, resolveItem, mundane } from '../lib/equipment.js';
import { chargesTracker } from '../lib/inventory.js';
const item = (name, text, f = {}) => ({ name, type: 'item', fields: { Type: 'Wand', Rarity: 'Rare', ...f }, text });
test('item charges: back at dusk or midday, never by themselves, or a roll to start with', () => {
  const dusk = magicInfo(item('Wand of Whispers', 'This wand has 7 charges.\nThe wand regains 1d6 + 1 expended charges daily at dusk.'));
  assert.deepEqual(dusk.charges, { max: 7, reset: 'dusk', regain: '1d6 + 1' });
  assert.equal(chargesTracker({ id: 'x', name: 'Wand of Whispers' }, dusk).note, 'regains 1d6 + 1 at dusk');
  assert.equal(magicInfo(item('Half Plate', 'This armor has 8 charges and regains 1d4 + 4 expended charges daily at midday.')).charges.reset, 'midday');
  const never = magicInfo(item('Talisman', 'The talisman has 7 charges. When you expend the last charge, the talisman is destroyed.'));
  assert.equal(never.charges.reset, ''); assert.equal(chargesTracker({ id: 'x', name: 'Talisman' }, never).reset, '');
  const luck = magicInfo(item('Luck Blade', 'Wish. The weapon has 1d3 charges. While holding it, you can expend 1 charge and cast Wish from it.'));
  assert.equal(luck.charges.roll, '1d3'); assert.equal(luck.charges.max, 3);
  assert.equal(magicInfo(item('Nine Lives Stealer', 'The weapon has 1d8 + 1 charges.')).charges.roll, '1d8 + 1');
});
test('item charges: the many ways a text says how many', () => {
  const n = (t) => magicInfo(item('X', t)).charges?.max ?? null;
  assert.equal(n('These boots have 4 charges and regain 1d4 expended charges daily at dawn.'), 4);
  assert.equal(n('The bracers have a total of 7 charges and regain all expended charges daily at dawn.'), 7);
  assert.equal(n('While wearing this ring, you can expend 1 of its 3 charges to cast Wish from it.'), 3);
  assert.equal(n('The cube starts with 10 charges, and it regains 1d6 expended charges daily at dawn.'), 10);
  assert.equal(n('It has 10 holly berries that each contain 1 charge.'), 10);
  assert.equal(n('Each ring has 1 charge, which it regains daily at dawn.'), 1);
  assert.equal(magicInfo(item('X', 'Each ring has 1 charge, which it regains daily at dawn.')).charges.regain, 'all');
  const up = magicInfo(item('Scarlet Scourge', 'The whip gains 1 charge whenever you hit. The whip can hold up to 10 charges and loses its charges whenever you finish a short or long rest.')).charges;
  assert.deepEqual(up, { max: 10, buildUp: true, reset: '', regain: null, emptyOn: 'short' }, 'charges that build up: count up to 10, lost on a rest');
  assert.equal(magicInfo(item('Necrolace', 'It gains 1 charge. The necklace can have up to 3 charges and has 1d3 charges when found.')).charges.roll, '1d3');
});
test('items: "crossbow, hand" is a Hand Crossbow; magic ammunition is ammunition; a two-word name is not its first word', () => {
  assert.equal(magicInfo(item('Rope Caster', 'A crossbow.', { Type: 'Weapon (crossbow, hand)' })).base, 'hand crossbow');
  const tables = { weapons: new Map([['hand crossbow', { name: 'Hand Crossbow', kind: 'weapon', category: 'Martial' }]]), armor: new Map(), gear: new Map([['rope', { name: 'Rope', kind: 'gear' }]]), tools: new Map() };
  assert.equal(mundane(tables, 'Rope Caster'), null);
  assert.equal(mundane(tables, 'Rope')?.name, 'Rope');
});

// ---- Item spells ----
import { itemSpellNames, itemSpellText } from '../lib/spells.js';
test('item spells: "cast either X (save DC 18) or Y", and a cost per spell level in brackets', () => {
  const lib = createLibrary({ entries: [{ id: 'm', type: 'spell', name: 'Maze', fields: { Level: '8' }, text: '' }, { id: 't', type: 'spell', name: 'Teleport', fields: { Level: '7' }, text: '' }] });
  assert.deepEqual(itemSpellNames('While holding the staff, you can expend 1 charge to cast either Maze (save DC 18) or Teleport from it.', lib).sort(), ['Maze', 'Teleport']);
  const r = itemSpellText('You can expend 1 or more charges to cast either Cure Wounds (1 charge per spell level, up to level 4) or Spirit Guardians (3 charges) from it.', 'Cure Wounds');
  assert.deepEqual(r.perLevel, { per: 1, max: 4 });
});

// ---- Spells: damage and healing as the text says ----
import { spellEffect } from '../lib/actions.js';
const sp = (name, Level, text, higher) => ({ name, fields: { Level, ...(higher ? { 'At Higher Levels': higher } : {}) }, text });
test('spell damage: lower-case types (older books), "damage equal to … plus your modifier", healing, old cantrip scaling', () => {
  assert.deepEqual(spellEffect(sp('Thunder Step', '3', 'each creature … taking 3d10 thunder damage on a failed save'), 5, 3).effects, [{ dice: '3d10', type: 'Thunder' }]);
  assert.deepEqual(spellEffect(sp('Spiritual Weapon', '2', 'On a hit, the target takes Force damage equal to 1d8 plus your spellcasting ability modifier.'), 5, 3).effects, [{ dice: '1d8+3', type: 'Force' }]);
  assert.deepEqual(spellEffect(sp('Regenerate', '7', 'A creature you touch regains 4d8 + 15 Hit Points.'), 13, 3).effects, [{ dice: '4d8+15', type: 'heal' }]);
  assert.deepEqual(spellEffect(sp('Frostbite', 'Cantrip', 'the target takes 1d6 cold damage.\nThe spell’s damage increases by 1d6 when you reach 5th level (2d6), 11th level (3d6), and 17th level (4d6).'), 11, 3).effects, [{ dice: '3d6', type: 'Cold' }]);
  const ce = spellEffect(sp('Conjure Elemental', '5', 'Choose the spirit’s element, which determines its damage type: air (Lightning), earth (Thunder), fire (Fire), or water (Cold). On failed save, the target takes 8d8 damage of the spirit’s type.'), 9, 3).effects;
  assert.deepEqual(ce[0].pick.types, ['Lightning', 'Thunder', 'Fire', 'Cold']);
});

import { usesFromText, usesTracker } from '../lib/levelup.js';
test('feat uses: "can\'t gain this benefit again until" (Grizzled), and the ability this feat raised (Spell Subterfuge)', () => {
  const gz = usesFromText('Grizzled', "Withstand. Immediately after you take damage that causes you to be Bloodied, you gain Heroic Inspiration. You can't gain this benefit again until you finish a Short or Long Rest.");
  assert.equal(gz.max, 1); assert.equal(gz.reset, 'short');
  const txt = 'Shrouding Spells. You can use this benefit a number of times equal to the ability modifier of the score increased by this feat, and you regain all expended uses when you finish a Long Rest.';
  const c = { trackers: [], abilities: { bonuses: [{ ab: 'WIS', value: 1, source: 'Spell Subterfuge' }] } };
  assert.equal(usesTracker(c, 'Spell Subterfuge', txt).maxFormula, 'MAX(1, WIS)');
  assert.equal(usesTracker({ trackers: [], abilities: { bonuses: [] } }, 'Spell Subterfuge', txt), null, 'no raised ability recorded: no guess');
});

import { addItem } from '../lib/inventory.js';
import { shortRest, longRest, useTracker } from '../lib/play.js';
test('build-up charges: start empty, gain, spend, and are lost on a rest only where the item says', () => {
  const lib = createLibrary({ entries: [
    { id: 'w', type: 'item', name: 'Scarlet Scourge', fields: { Type: 'Weapon (whip)', Rarity: 'Rare' }, text: 'The whip gains 1 charge whenever you hit. The whip can hold up to 10 charges and loses its charges whenever you finish a short or long rest.' },
    { id: 'k', type: 'item', name: 'Killskull Longbow', fields: { Type: 'Weapon (longbow)', Rarity: 'Rare' }, text: 'The bow can have up to 4 charges and gains 1 charge whenever you reduce a creature to 0 Hit Points with it.' }] });
  let c = { name: 'T', levels: [{ cls: 'Fighter' }], abilities: { base: { STR: 10, DEX: 10, CON: 10, INT: 10, WIS: 10, CHA: 10 }, bonuses: [] }, proficiencies: {}, trackers: [], inventory: [], spells: [], feats: [] };
  c = addItem(c, lib, { name: 'Scarlet Scourge' }).character; c = addItem(c, lib, { name: 'Killskull Longbow' }).character;
  const [ws, kb] = c.trackers;
  assert.equal(ws.buildUp, true); assert.equal(c.play.trackerUsed[ws.key], 10, 'starts empty');
  c = useTracker(c, lib, ws.key, -3).character; c = useTracker(c, lib, kb.key, -2).character;
  assert.equal(c.play.trackerUsed[ws.key], 7, '3 held');
  c = useTracker(c, lib, ws.key, 1).character; assert.equal(c.play.trackerUsed[ws.key], 8, 'spent one');
  c = shortRest(c, lib).character;
  assert.equal(c.play.trackerUsed[ws.key], 10, 'Scarlet Scourge: lost on a rest'); assert.equal(c.play.trackerUsed[kb.key], 2, 'Killskull keeps its 2');
  c = longRest(c, lib).character; assert.equal(c.play.trackerUsed[kb.key], 2, 'never refilled by a Long Rest either');
});

import { onceProperties } from '../lib/equipment.js';
import { removeItem } from '../lib/inventory.js';
import { itemFlags } from '../lib/itemflags.js';
test('once-a-dawn properties: named by heading, spells left to the spell side, one tracker each, gone with the item', () => {
  assert.deepEqual(onceProperties('Luck. While holding it, you can reroll. Once this property is used, it can’t be used again until the next dawn.'), [{ name: 'Luck', reset: 'dawn' }]);
  assert.deepEqual(onceProperties('You can focus your senses. This action can’t be used again until the next dusk.'), [{ name: 'Once a dusk', reset: 'dusk' }]);
  assert.deepEqual(onceProperties('You can cast the Grease spell from them. The oil runs off. Once this property is used, it can’t be used again until the next dawn.'), [], 'a spell cast: the spell tracks it');
  assert.deepEqual(onceProperties('You can recover one expended spell slot. Once used, the ring can’t be used again until the next dawn.').length, 1, 'a spell slot is not a spell cast');
  assert.deepEqual(onceProperties('The effect lasts until the next dawn.'), [], 'a duration, not a limit');
  const lib = createLibrary({ entries: [{ id: 'r', type: 'item', name: 'Rod of Lordly Might', fields: { Type: 'Rod', Rarity: 'Legendary', Attunement: 'Required' },
    text: 'Drain Life. When you hit, it takes 4d6 damage. Once used, this property can’t be used again until the next dawn.\nParalyze. When you hit, it is Paralyzed. Once used, this property can’t be used again until the next dawn.' }] });
  let c = { name: 'T', levels: [{ cls: 'Fighter' }], abilities: { base: { STR: 10, DEX: 10, CON: 10, INT: 10, WIS: 10, CHA: 10 }, bonuses: [] }, proficiencies: {}, trackers: [], inventory: [], spells: [], feats: [] };
  const r = addItem(c, lib, { name: 'Rod of Lordly Might' }); c = r.character;
  assert.deepEqual(c.trackers.map((t) => [t.label, t.max, t.reset]), [['Rod of Lordly Might: Drain Life', 1, 'dawn'], ['Rod of Lordly Might: Paralyze', 1, 'dawn']]);
  c = removeItem(c, r.item.id).character; assert.equal(c.trackers.length, 0, 'gone with the item');
});
test('readings: berries regrow, "the expended charge", table titles are not spells, a pair of weapons, magic ammunition', () => {
  assert.equal(magicInfo(item('Wand', 'It has 10 holly berries that each contain 1 charge. The wand regrows 1d6 + 4 missing berries daily at dawn.')).charges.regain, '1d6 + 4');
  assert.equal(magicInfo(item('Spoon', 'It has 1 charge. It regains the expended charge daily at dawn.')).charges.regain, 'all');
  const lib = createLibrary({ entries: [{ id: 's', type: 'spell', name: 'Resistance', fields: { Level: 'Cantrip' }, text: '' }] });
  assert.deepEqual(itemSpellNames('You can cast a spell.\nDragon\tResistance\nBlack\tAcid', lib), [], 'a column title');
  const m = magicInfo({ name: 'Hour and Minute', fields: { Type: 'Weapon (dagger and shortsword)', Rarity: 'Very Rare' }, text: 'You gain a +1 bonus to attack and damage rolls made with these magic weapons.' });
  assert.deepEqual(m.pair, ['dagger', 'shortsword']);
});
test('item flags: only what needs a person', () => {
  const lib = createLibrary({ entries: [
    { id: 'f', type: 'item', name: 'Fortune’s Fivepence', fields: { Type: 'Wondrous Item', Rarity: 'Uncommon' }, text: 'This coin has 2 charges. You can attempt to regain expended charges once every 24 hours by flipping a coin.' },
    { id: 'w', type: 'item', name: 'Wand of Magic Missiles', fields: { Type: 'Wand', Rarity: 'Uncommon' }, text: 'This wand has 7 charges. The wand regains 1d6 + 1 expended charges daily at dawn.' },
    { id: 'g', type: 'item', name: 'Flame Tongue', fields: { Type: 'Weapon (Any Melee Weapon)', Rarity: 'Rare' }, text: 'You can speak the command word.' },
    { id: 'x', type: 'item', name: 'Grave Pick', fields: { Type: 'Weapon (pick)', Rarity: 'Rare' }, text: 'You can cast the Spirit Lantern spell from it.' }] });
  const flagsOf = (name, extra = {}) => { const r = addItem({ inventory: [], trackers: [] }, lib, { name, ...extra }); return itemFlags(r.character, lib, r.item, resolveItem(lib, equipmentTables(lib), r.item)).map((f) => f.fix); };
  assert.deepEqual(flagsOf('Fortune’s Fivepence'), ['Set the tracker by hand when it does']);
  assert.deepEqual(flagsOf('Wand of Magic Missiles'), [], 'read in full: no flag');
  assert.deepEqual(flagsOf('Flame Tongue'), ['Edit → Works as']);
  assert.deepEqual(flagsOf('Flame Tongue', { base: 'Longsword' }), []);
  assert.deepEqual(flagsOf('Grave Pick'), ['Ask your DM to add it to the database']);
});

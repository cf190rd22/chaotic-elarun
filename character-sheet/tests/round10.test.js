import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { derive, rulesEffects } from '../lib/engine.js';
import * as I from '../lib/inventory.js';
import * as L from '../lib/levelup.js';
import { toggleCondition } from '../lib/play.js';
import { newCharacter } from '../lib/character.js';
import { migrateOldCharacter } from '../lib/migrate-old.js';

const T = '\t';
const hdr = ['Armor', 'Armor Class (AC)', 'Strength', 'Stealth', 'Weight', 'Cost'].join(T);
const eq = [
  { id: 'o-a', type: 'other', name: 'Armor', source: 'Test Book', sections: [], fields: {}, text: [
    '##Armor', '###Light Armor (1 Minute to Don or Doff)', hdr, ['Leather Armor', '11 + Dex modifier', '—', '—', '10 lb.', '10 GP'].join(T),
    '###Heavy Armor (10 Minutes to Don and 5 Minutes to Doff)', hdr, ['Plate Armor', '18', 'Str 15', 'Disadvantage', '65 lb.', '1,500 GP'].join(T),
  ].join('\n') },
  { id: 'm-luck', type: 'item', name: 'Lucky Stone', source: 'Test Book', fields: { Type: 'Wondrous Item', Rarity: 'Uncommon', Attunement: 'Required' }, sections: [], text: 'While this polished agate is on your person, you gain a +1 bonus to ability checks and saving throws.' },
  { id: 'm-wand', type: 'item', name: 'Wand of the Test Mage, +1, +2, or +3', source: 'Test Book', fields: { Type: 'Wand', Rarity: 'Uncommon (+1), Rare (+2), or Very Rare (+3)', Attunement: 'by a Spellcaster' }, sections: [], text: 'While holding this wand, you gain a bonus to spell attack rolls determined by the wand’s rarity.' },
  { id: 'm-rod', type: 'item', name: 'Rod of the Test Pact', source: 'Test Book', fields: { Type: 'Rod', Rarity: 'Rare (+2)', Attunement: 'by a Warlock' }, sections: [], text: 'While holding this rod, you gain a bonus to spell attack rolls and to the saving throw DCs of your Warlock spells.' },
  { id: 'm-ioun', type: 'item', name: 'Many Stones', source: 'Test Book', fields: { Type: 'Wondrous Item', Rarity: 'Rarity Varies', Attunement: 'Required' }, sections: [], text: 'Protection (Rare)\nYou gain a +1 bonus to Armor Class while this stone orbits your head.' },
  { id: 'c-sage', type: 'class', name: 'Sage', source: 'Test Book', text: '',
    fields: { 'Hit Point Die': 'D6 per Sage level', 'Saving Throw Proficiencies': 'Intelligence and Wisdom', 'Armor Training': 'Light armor', 'Spellcasting Ability': 'Intelligence' },
    table: { headers: ['Level', 'Proficiency Bonus', 'Class Features'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '—']) },
    sections: [{ heading: 'Class Features', intro: '', items: [{ name: 'Extra Attack', level: 5, text: 'You can attack twice.' }] }] },
];
const lib = createLibrary({ entries: [...entries, ...eq] });
const sage = (lv = 1) => {
  let c = newCharacter({ name: 'S' });
  c.abilities.base = { STR: 16, DEX: 14, CON: 12, INT: 16, WIS: 10, CHA: 10 };
  for (let i = 0; i < lv; i++) c = L.levelUp(c, lib, 'Sage').character;
  return c;
};
const add = (c, f) => I.addItem(c, lib, f).character;

test('armour with Stealth Disadvantage marks Stealth; untrained armour marks STR/DEX and stops casting', () => {
  let c = add(sage(), { name: 'Plate Armor', equipped: true });
  const d = derive(c, lib);
  assert.equal(d.autoAd['skill:Stealth'].x, 'dis');
  assert.equal(d.autoAd['save:DEX'].x, 'dis');
  assert.equal(d.autoAd['skill:Athletics'].x, 'dis');
  assert.equal(d.attackAd.x, 'dis');
  assert.equal(d.cantCast, true);
  c = add(sage(), { name: 'Leather Armor', equipped: true });
  assert.equal(derive(c, lib).cantCast, false);
  assert.equal(derive(c, lib).autoAd['skill:Stealth'], undefined);
});

test('conditions: Poisoned gives check and attack Disadvantage, Restrained stops movement, Invisible gives attack Advantage', () => {
  let fx = rulesEffects({ play: { conditions: ['Poisoned'] } });
  assert.equal(fx.marks['skill:Perception'].x, 'dis');
  assert.equal(fx.attack.x, 'dis');
  fx = rulesEffects({ play: { conditions: ['Restrained'] } });
  assert.equal(fx.speedZero, true);
  assert.equal(fx.marks['save:DEX'].x, 'dis');
  fx = rulesEffects({ play: { conditions: ['Invisible'] } });
  assert.equal(fx.attack.x, 'adv');
  fx = rulesEffects({ play: { conditions: ['Invisible', 'Poisoned'] } });
  assert.equal(fx.attack.x, 'none', 'Advantage and Disadvantage cancel');
  fx = rulesEffects({ play: { conditions: ['Stunned'] } });
  assert.equal(fx.marks['save:STR'].x, 'fail');
  assert.equal(fx.incapacitated, true);
});

test('Unconscious adds Prone and ends concentration; Stunned ends concentration', () => {
  let c = sage();
  c.play = { ...(c.play || {}), concentration: { spell: 'Bless' } };
  const r = toggleCondition(c, 'Unconscious');
  const names = r.character.play.conditions.map((x) => (typeof x === 'string' ? x : x.name));
  assert.ok(names.includes('Prone'));
  assert.equal(r.character.play.concentration, null);
  assert.equal(r.events[0].type, 'concentrationEnded');
  c.play.concentration = { spell: 'Bless' };
  assert.equal(toggleCondition(c, 'Stunned').character.play.concentration, null);
  assert.equal(toggleCondition(c, 'Prone').character.play.concentration.spell, 'Bless');
});

test('Extra Attack sets two attacks; a number set by hand wins', () => {
  assert.equal(derive(sage(4), lib).attacksPerAction, 1);
  const c = sage(5);
  assert.equal(derive(c, lib).attacksPerAction, 2);
  assert.equal(derive({ ...c, attacksPerAction: 3 }, lib).attacksPerAction, 3);
});

test('items: luck stone adds to checks and saves, wand to spell attacks, warlock rod only to warlock spells, a varies entry does nothing', () => {
  const c0 = sage();
  c0.castAbility = { Gift: 'INT' }; c0.spells = [{ name: 'Fire Bolt', from: 'Gift' }];
  const d0 = derive(c0, lib);
  let c = add(c0, { name: 'Lucky Stone', equipped: true, attuned: true });
  let d = derive(c, lib);
  assert.equal(d.saves.CON.bonus, d0.saves.CON.bonus + 1);
  assert.equal(d.skills.Arcana.bonus, d0.skills.Arcana.bonus + 1);
  assert.equal(d.initiative, d0.initiative + 1);
  assert.equal(d.passives.Perception, d0.passives.Perception + 1);
  c = add(c0, { name: 'Wand of the Test Mage +2', entry: 'Wand of the Test Mage, +1, +2, or +3', bonus: 2, equipped: true, attuned: true });
  d = derive(c, lib);
  assert.equal(d.casting[0].attack, d0.casting[0].attack + 2);
  assert.equal(d.casting[0].dc, d0.casting[0].dc);
  c = add(c0, { name: 'Rod of the Test Pact', equipped: true, attuned: true });
  assert.equal(derive(c, lib).casting[0].attack, d0.casting[0].attack, 'not a Warlock');
  c = add(c0, { name: 'Many Stones', equipped: true, attuned: true });
  assert.equal(derive(c, lib).ac, d0.ac);
  c = add(c0, { name: 'Lucky Stone', equipped: true });
  assert.equal(derive(c, lib).saves.CON.bonus, d0.saves.CON.bonus, 'needs attunement');
});

test('an old-sheet subclass missing from the database brings its features along', () => {
  const old = { id: 1, name: 'Bard', abilities: { Strength: { score: 10 } }, cls: 'Sage', level: 5, level1: 5, hp: 30, ac: '12', subclassId: 9 };
  const db = { subclasses: [{ id: 9, name: 'College of Odd Blades', features: [{ name: 'Extra Attack', level: 6, desc: 'Twice.' }, { name: 'Bonus Proficiencies', level: 3, description: '<p>Medium armour &amp; scimitars.</p><ul><li>One</li></ul>' }] }] };
  const c = migrateOldCharacter(old, db, lib);
  const names = (c.custom?.features || []).map((f) => f.name);
  assert.ok(names.includes('Bonus Proficiencies'));
  assert.ok(!names.includes('Extra Attack'), 'level 6 feature not yet reached');
  assert.equal(c.custom.features[0].text, 'Medium armour & scimitars.\n\n• One');
});

test('changing armour on a character from the old sheet switches its Armor Class to the worked-out one', () => {
  let c = add(sage(), { name: 'Plate Armor' });
  c.acBase = 13;
  assert.equal(derive(c, lib).ac, 13);
  const r = I.updateItem(c, lib, c.inventory.at(-1).id, { equipped: true });
  assert.equal(r.character.acSource, 'calc');
  assert.ok(r.events.some((e) => e.type === 'acCalc'));
  assert.equal(derive(r.character, lib).ac, 18);
});

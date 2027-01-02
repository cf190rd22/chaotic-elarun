import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldsFromText, fromDdbText, isDdbText } from '../lib/ddbtext.js';

// A made-up character, laid out line by line as D&D Beyond's page pastes (values split across lines).
const page = `Character portrait
Tess
Half-ElfFighter 5 / Rogue 2
Level 7
Ability Scores
Strength
+
3
16
Dexterity
+
2
14
Constitution
+
2
14
Intelligence
+
0
10
Wisdom
+
1
12
Charisma
-
1
8
Proficiency Bonus
Proficiency
+
3
Bonus
Speed
Walking
30ft.
Speed
Inspiration
Hit Points
Max hit points
60
Saving Throws
Strength Saving Throw
str
+
6
Dexterity Saving Throw
dex
+
2
Constitution Saving Throw
con
+
5
Intelligence Saving Throw
int
+
0
Wisdom Saving Throw
wis
+
1
Charisma Saving Throw
cha
-
1
Senses
14Passive Perception
10Passive Investigation
11Passive Insight
Darkvision 60 ft.
Proficiencies and Languages
Armor
Heavy Armor, Shields
Weapons
Martial Weapons
Tools
Thieves' Tools
Languages
Common, Elvish
Proficiencies & Training
Skills
DEX
Acrobatics
+
2
STR
Athletics
+
9
WIS
Perception
+
4
DEX
Stealth
+
5
Initiative
Initiative
+
2
Armor Class
Armor
18
Class
Defenses and Conditions
Defenses
Fire*
Conditions
Actions
Longsword
Melee Weapon
5ft.
Modifier
+
5
Spell Attack
13
Save DC
Cantrip
At Will
Fire Bolt
Ring of Sparks
1A
120ft.
--
2d10
V/S
1st Level
Cast
Shield
Fighter
1R
Self
--
Buff
V/S
1 C
Cure Wounds
Ring of Sparks
1A
Touch
--
1d8
1 Charge (2/3), V/S
2nd Level
1
st
Cast
Shield
Fighter
1R
Self
--
Buff
V/S
My Inventory
Weight Carried: 80lb.
Equipment (4)
60lb.
Inventory
Longsword
LongswordMastery
3lb.
--
--
Martial, Versatile, Sap
Ring of Sparks
Wondrous item
--
--
--
2/3 Charges
--
Rope
GearAdventuring Gear
5lb.
1
1
Utility
Dagger
Dagger
1lb.
--
2
Attunement
Attuned Items
Ring of Sparks
Wondrous item
Items Requiring Attunement
Class Features
Fighter Features
Fighting StylePHB-2024, pg. 91
You gain a Fighting Style feat of your choice.
Defense
Second WindPHB-2024, pg. 91
You have a limited well of physical and mental stamina that you can draw on.
Second Wind: 1 Bonus Action
Species Traits
DarkvisionPHB, pg. 38
You have Darkvision with a range of 60 ft.
Feats
AlertPHB-2024, pg. 200
From
Soldier
Initiative Proficiency. When you roll Initiative, you can add your Proficiency Bonus to the roll.
Lucky Star
Once per Long Rest, you can reroll one attack roll you make and take the higher result.
Lucky Star: Special
/
Long Rest`;

test('paste: reads a D&D Beyond page into the PDF form fields', () => {
  assert.ok(isDdbText(page));
  assert.ok(!isDdbText('Just some notes'));
  const { fields: f, customs, charges, notes } = fieldsFromText(page);
  assert.equal(f.CharacterName, 'Tess');
  assert.equal(f.RACE, 'Half-Elf');
  assert.equal(f['CLASS  LEVEL'], 'Fighter 5 / Rogue 2');
  assert.deepEqual([f.STR, f.DEX, f.CON, f.INT, f.WIS, f.CHA], ['16', '14', '14', '10', '12', '8']);
  assert.equal(f.ProfBonus, '+3'); assert.equal(f.MaxHP, '60'); assert.equal(f.AC, '18'); assert.equal(f.Init, '+2');
  assert.equal(f.Speed, '30 ft. (Walking)');
  assert.equal(f.StrProf, 'P'); assert.equal(f.ConProf, 'P'); assert.equal(f.DexProf, undefined);
  // Skills from totals: Athletics +9 is Expertise (3 + 6), Perception +4 proficient (1 + 3), Stealth +5 proficient, Acrobatics +2 none.
  assert.equal(f.AthleticsProf, 'E'); assert.equal(f.PerceptionProf, 'P'); assert.equal(f.StealthProf, 'P'); assert.equal(f.AcrobaticsProf, undefined);
  assert.equal(f.Passive1, '14'); assert.equal(f.AdditionalSenses, 'Darkvision 60 ft.');
  assert.match(f.ProficienciesLang, /=== ARMOR === \nHeavy Armor, Shields/);
  assert.equal(f['Wpn Name0'], 'Longsword');
  assert.equal(f.spellAtkBonus0, '+5'); assert.equal(f.spellSaveDC0, '13');
  // Spells: the 2nd-level row marked "1st" is Shield cast higher, not a second Shield.
  const spells = Object.keys(f).filter((k) => /^spellName/.test(k)).map((k) => f[k]);
  assert.deepEqual(spells, ['Fire Bolt', 'Shield', 'Cure Wounds']);
  assert.match(f.spellNotes2, /1 Charge \(2\/3\)/);
  // Items: notes read as notes, "--" before a row skipped, a row with no notes, the next row's name never taken as notes.
  const items = Object.keys(f).filter((k) => /^Eq Name/.test(k)).map((k) => `${f[k]} x${f['Eq Qty' + k.slice(7)]}`);
  assert.deepEqual(items, ['Longsword x1', 'Ring of Sparks x1', 'Rope x1', 'Dagger x1']);
  assert.equal(f['Attuned Name0'], 'Ring of Sparks');
  assert.deepEqual(charges, [{ name: 'Ring of Sparks', left: 2, max: 3 }]);
  // Features in the PDF's layout: picks as "| name", the background from a feat's "From".
  const ft = f.FeaturesTraits1;
  assert.match(ft, /=== FIGHTER FEATURES ===/); assert.match(ft, /\* Fighting Style • PHB-2024\n\| Defense •/);
  assert.match(ft, /=== FEATS ===\n\* Alert • PHB-2024/);
  assert.equal(f.BACKGROUND, 'Soldier');
  // A feature of your own (no book): kept with its words.
  assert.deepEqual(customs.map((x) => x.name), ['Lucky Star']);
  assert.match(customs[0].text, /reroll one attack roll/);
  assert.ok(notes.some((n) => /Fire\*/.test(n)));
});

test('paste: builds the character through the same importer as the PDF, and says what it couldn’t read', () => {
  const { character: c } = fromDdbText(page);
  assert.equal(c.name, 'Tess');
  assert.equal(c.levels.length, 7);
  assert.equal(c.proficiencies.skills.Athletics, 2);
  assert.ok(c.custom.features.some((x) => x.name === 'Lucky Star' && /reroll/.test(x.text)));
  assert.ok(c.trackers.some((t) => t.label === 'Ring of Sparks: charges' && t.max === 3));
  assert.equal(c.importCheck.from, 'D&D Beyond (pasted page)');
  // What the page lists under each feature is kept, in order, so skill choices are recorded rather than asked.
  assert.deepEqual(c.importPicks.find((x) => x.name === 'Fighting Style')?.picks, ['Defense']);
  assert.ok(c.importCheck.items.some((x) => /Coins/.test(x.text)));
  // Missing tabs are named: a page with no Features & Traits, Spells or Inventory.
  const bare = fieldsFromText(page.slice(0, page.indexOf('Actions')));
  assert.ok(bare.notes.some((n) => /Not in the pasted text: Spells, Inventory, Features & Traits/.test(n)));
});

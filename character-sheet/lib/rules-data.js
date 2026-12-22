/* Fixed 2024 rules facts the engine needs that are not entries in the DM database:
   ability names, which ability each skill uses, and the multiclass spellcaster table.
   Everything else (hit dice, tables, features, spellcasting ability) is read from the database. */

export const ABILITIES = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
export const ABILITY_NAMES = { STR: 'Strength', DEX: 'Dexterity', CON: 'Constitution', INT: 'Intelligence', WIS: 'Wisdom', CHA: 'Charisma' };
export const ABILITY_FROM_NAME = Object.fromEntries(Object.entries(ABILITY_NAMES).map(([k, v]) => [v.toLowerCase(), k]));

export const SKILLS = {
  Acrobatics: 'DEX', 'Animal Handling': 'WIS', Arcana: 'INT', Athletics: 'STR', Deception: 'CHA',
  History: 'INT', Insight: 'WIS', Intimidation: 'CHA', Investigation: 'INT', Medicine: 'WIS',
  Nature: 'INT', Perception: 'WIS', Performance: 'CHA', Persuasion: 'CHA', Religion: 'INT',
  'Sleight of Hand': 'DEX', Stealth: 'DEX', Survival: 'WIS',
};

/** Multiclass Spellcaster table (2024 PHB): spell slots by combined caster level. */
export const MULTICLASS_SLOTS = [
  null,
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

export const proficiencyBonus = (totalLevel) => 2 + Math.floor((Math.max(1, totalLevel) - 1) / 4);
export const abilityMod = (score) => Math.floor(((+score || 0) - 10) / 2);

/** The 2024 weapon mastery properties, in short (the DM database has which weapon has which, not what they do). */
export const MASTERY = {
  Cleave: 'Once per turn, when you hit a creature with a melee attack with this weapon, you can make one more attack with it against a second creature within 5 ft of the first and within your reach. On a hit it takes the weapon’s damage, without your ability modifier (unless that is negative).',
  Graze: 'If you miss a creature with this weapon, it still takes damage equal to the ability modifier you used for the attack roll (the weapon’s damage type). It can be raised only by raising that modifier.',
  Nick: 'Once per turn, the extra attack from the Light property can be made as part of the Attack action instead of as a Bonus Action.',
  Push: 'When you hit a creature with this weapon, you can push it up to 10 ft straight away from you if it is Large or smaller.',
  Sap: 'When you hit a creature with this weapon, it has Disadvantage on its next attack roll before the start of your next turn.',
  Slow: 'When you hit and deal damage with this weapon, you can reduce the creature’s Speed by 10 ft until the start of your next turn (not more than 10 ft, however many times).',
  Topple: 'When you hit a creature with this weapon, you can force it to make a Constitution saving throw (DC 8 + the ability modifier you used for the attack + your Proficiency Bonus). On a failure it has the Prone condition.',
  Vex: 'When you hit a creature with this weapon and deal damage, you have Advantage on your next attack roll against it before the end of your next turn.',
};

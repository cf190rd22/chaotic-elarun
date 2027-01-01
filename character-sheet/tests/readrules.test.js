import test from 'node:test';
import assert from 'node:assert/strict';
import { readSentence } from '../lib/defences.js';
const k = (s) => readSentence(s).map((x) => `${x.kind}:${x.what}${x.always ? ' [always]' : ''}${x.oneoff ? ' [oneoff]' : ''}${x.auto ? ` [${x.auto}]` : ''}`);

test('bonuses on saves and checks, in their many wordings', () => {
  assert.deepEqual(k('Whenever you make a saving throw against the Frightened condition, you gain a bonus to the saving throw equal to your Proficiency Bonus.'), ['saves:Bonus equal to your Proficiency Bonus on saves against the Frightened condition [always]']);
  assert.deepEqual(k('You have a +1 bonus to saving throws against spells.'), ['saves:+1 on saves against spells']);
  assert.deepEqual(k('You gain a bonus to Constitution saving throws equal to your Wisdom modifier (minimum of +1).'), ['saves:Bonus equal to your Wisdom modifier on Constitution saves']);
  assert.deepEqual(k('Whenever you make a Charisma check, you gain a bonus to the check equal to your Wisdom modifier (minimum of +1).'), ['checks:Bonus equal to your Wisdom modifier on Charisma check [always]']);
  assert.deepEqual(k('While holding it, you gain a +2 bonus to Armor Class, saving throws, and spell attack rolls.'), ['saves:+2 on saves']);
  assert.deepEqual(k('Add your Proficiency Bonus to any ability check or saving throw the beast makes.'), [], 'the beast’s, not yours');
  assert.deepEqual(k('Each creature must make a Dexterity saving throw (DC 8 plus your Constitution modifier and Proficiency Bonus).'), [], 'a DC, not a bonus');
});

test('Advantage on checks, Initiative and Death Saving Throws', () => {
  assert.deepEqual(k('You require half as much food and water to survive, and you have Advantage on Wisdom (Survival) checks made to forage for food and water.'), ['checks:Advantage on Wisdom (Survival) checks made to forage for food and water']);
  assert.deepEqual(k('Thanks to your athleticism, you have Advantage on Initiative rolls and Strength (Athletics) checks.'), ['init:Advantage on Initiative', 'checks:Advantage on Strength (Athletics) checks']);
  assert.deepEqual(k('You have Advantage on Death Saving Throws.'), ['saves:Advantage on Death saves']);
  assert.deepEqual(k('When you take the Influence action, you don’t have Disadvantage on checks to influence Hostile creatures, and you have Advantage on checks to influence Indifferent creatures.'), ['checks:Advantage on checks to influence Indifferent creatures']);
  assert.deepEqual(k('While wearing this armor, you gain a +1 bonus to Armor Class and it doesn’t impose Disadvantage on Dexterity (Stealth) checks.'), [], 'taken away, not given');
});

test('Heroic Inspiration when something happens', () => {
  assert.deepEqual(k('Immediately after you take damage that causes you to be Bloodied, you gain Heroic Inspiration.'), ['insp:Immediately after you take damage that causes you to be Bloodied [always] [bloodied]']);
  assert.deepEqual(k('You gain Heroic Inspiration whenever you finish a Long Rest.'), ['insp:Whenever you finish a Long Rest [always] [long]']);
  assert.deepEqual(k('Whenever you roll a 1 on a D20 Test, you gain Heroic Inspiration.'), ['insp:Whenever you roll a 1 on a D20 Test [always] [nat1]']);
  assert.deepEqual(k('You gain Heroic Inspiration if you don’t already have it.'), ['insp: [always]'], 'what brings it is in the sentence before');
  assert.deepEqual(k('Up to six creatures of your choice within 60 feet of you gain Heroic Inspiration.'), [], 'theirs, not yours');
});

import { ruleLike } from '../lib/defences.js';
test('rules the sheet does not apply are flagged, the ones it does or that are used are not', () => {
  assert.equal(ruleLike('You are Immune to the Grappled, Paralyzed, and Restrained conditions.'), 'A defence');
  assert.equal(ruleLike('While you aren’t wearing any armor, you gain a +1 bonus to AC.'), 'Armor Class');
  assert.equal(ruleLike('Your speed increases by 10 feet while you aren’t wearing Heavy armor.'), null, 'worked out (ruleNumbers)');
  assert.equal(ruleLike('Your Hit Point maximum increases by 3, and it increases by 1 whenever you gain another Sorcerer level.'), null, 'worked out (ruleNumbers)');
  assert.equal(ruleLike('Your familiar has Resistance to the chosen damage type.'), null, 'the familiar’s');
  assert.equal(ruleLike('Climb Speed.'), null, 'a heading');
});

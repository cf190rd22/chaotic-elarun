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

import { guessRule } from '../lib/defences.js';
test('while Bloodied: read as usual, on only then, and under review; damage to weapon attacks', () => {
  const g = readSentence('While you are Bloodied, you add your Wisdom modifier to the damage you deal with Unarmed Strikes and Monk weapons.');
  assert.equal(g.length, 1);
  assert.deepEqual({ kind: g[0].kind, ab: g[0].ab, tg: g[0].tg, sure: g[0].sure, state: g[0].state, review: g[0].review }, { kind: 'dmg', ab: 'WIS', tg: { unarmed: 1, monk: 1 }, sure: true, state: 'bloodied', review: true });
  assert.deepEqual(readSentence('When you cast a spell, you can add your Intelligence modifier to one damage roll of that spell.').filter((x) => x.kind === 'dmg'), [], 'spells: bonuses.js');
  assert.equal(readSentence('While you are Bloodied, you have Advantage on Strength saving throws.')[0].state, 'bloodied');
});
test('anything else that changes a number or roll is flagged, with the sheet’s reading where it has one; colour is not', () => {
  assert.equal(ruleLike('Opportunity Attacks have Disadvantage against you.'), 'Could change a number or roll');
  assert.equal(guessRule('Opportunity Attacks have Disadvantage against you.'), 'Opportunity Attacks against you have Disadvantage');
  assert.equal(guessRule('Whenever you finish a Short Rest, your Exhaustion level, if any, decreases by 1.'), 'Exhaustion −1 when you finish a Short Rest');
  assert.equal(ruleLike('Damage dealt to you is damage dealt to your pride, and that is something you simply can’t allow.'), null, 'colour');
  assert.equal(ruleLike('You can finish a Long Rest in 4 hours if you spend those hours in a trancelike meditation.'), 'A rule to remember');
  assert.equal(ruleLike('Increase your Strength or Dexterity score by 1, to a maximum of 20.'), null, 'the feat picker does it');
});

import { readSpendTemp } from '../lib/defences.js';
import { spendFor } from '../lib/actions.js';
test('Bruised Ego: Temporary Hit Points when you spend a Focus Point, twice while Bloodied; the trigger is not a cost', () => {
  const s = 'When you expend a Focus Point, you can also gain Temporary Hit Points equal to your Wisdom modifier (minimum of 1 Temporary Hit Point).';
  const r = readSpendTemp(s, 'While you are Bloodied, you gain twice that amount instead.');
  assert.deepEqual({ spend: r.spend, ab: r.ab, min: r.min, m: r.bloodiedMult }, { spend: 'Focus Point', ab: 'WIS', min: 1, m: 2 });
  assert.equal(readSpendTemp('You can expend 1 Focus Point to take the Dash action.'), null);
  const fp = [{ active: true, label: 'Focus Points' }];
  assert.equal(spendFor(fp, s), null, 'Bruised Ego costs nothing');
  assert.equal(spendFor(fp, 'Whenever a creature deals damage to you, you can take a Reaction and expend 1 Focus Point to target that creature.').n, 1, 'Irrational Retaliation costs one');
});

import { fxAdjust, fxText, fxSpend } from '../lib/ownfx.js';
test('your own effects: the numbers they add, in plain words, and Temporary Hit Points on a spend', () => {
  const c = { fx: { 'Warrior of Pride: Assertive Attacker': { rows: [{ what: 'damage', value: 'WIS', only: 'unarmed', when: 'always' }, { what: 'damage', value: 'WIS', only: 'monk', when: 'bloodied' }] },
    'Feat: Tough-ish': { rows: [{ what: 'save', sub: 'CON', value: '2xPB min 1', when: 'always' }] },
    'Warrior of Pride: Bruised Ego': { rows: [{ what: 'tempHp', value: '2xWIS min 1', when: 'spendBloodied', spend: 'Focus Points' }] } } };
  const ctx = { mods: { WIS: 3 }, pb: 3 };
  assert.deepEqual(fxAdjust(c, ctx, {}), { damageBy: { unarmed: 3 }, saves: { CON: 6 } }, 'Monk weapons only while Bloodied; nothing for every weapon');
  assert.deepEqual(fxAdjust(c, ctx, { bloodied: true }).damageBy, { unarmed: 3, monk: 3 });
  assert.equal(fxText(c.fx['Feat: Tough-ish'].rows[0]), 'Constitution saving throws + twice your Proficiency Bonus (minimum 1), always.');
  assert.deepEqual(fxSpend(c).map((e) => [e.spend, e.state, e.value]), [['Focus Points', 'bloodied', '2xWIS min 1']]);
});

import { reconcile } from '../lib/sync.js';
test('sync: effects you set up and what you checked are kept when both devices changed', () => {
  const base = { id: 'x', name: 'A', savedAt: '2027-01-01T10:00:00Z' };
  const local = { ...base, savedAt: '2027-01-01T11:00:00Z', fx: { 'Feat: X': { rows: [{ what: 'ac', value: 1, when: 'always' }] } }, reviewed: { 'Feat: X': '2027-01-01T11:00:00Z' }, stamps: { fx: '2027-01-01T11:00:00Z', reviewed: '2027-01-01T11:00:00Z' } };
  const remote = { savedAt: '2027-01-01T12:00:00Z', character: { ...base, savedAt: '2027-01-01T12:00:00Z', name: 'B' } };
  const r = reconcile(local, remote, 'sha2', { sha: 'sha1', savedAt: base.savedAt });
  assert.equal(r.character.name, 'B');
  assert.deepEqual(Object.keys(r.character.fx), ['Feat: X']);
  assert.ok(r.character.reviewed['Feat: X']);
});

test('own effects: a save bonus only against a condition stays off the number and is offered on the roll', async () => {
  const OF = await import('../lib/ownfx.js');
  const c = { fx: { 'Feat: Grizzled': { rows: [{ what: 'allSaves', value: 'PB', only: 'against:Frightened', when: 'always' }, { what: 'adv', sub: 'save:WIS', only: 'against:Charmed', when: 'always' }] } } };
  const ctx = { mods: { STR: 0, DEX: 0, CON: 0, INT: 0, WIS: 3, CHA: 0 }, pb: 4 };
  const adj = OF.fxAdjust(c, ctx, {});
  assert.ok(!adj.allSaves && !(adj.save && adj.save.WIS), 'not added to every save');
  assert.equal(OF.fxMarks(c, {}).length, 0, 'no Advantage mark on every Wisdom save');
  const wis = OF.fxSaveExtras(c, 'WIS', ctx, {});
  assert.deepEqual(wis.map((e) => [e.n ?? e.x, e.label]), [[4, 'Saves against the Frightened condition'], ['adv', 'Saves against the Charmed condition']]);
  assert.equal(OF.fxSaveExtras(c, 'STR', ctx, {}).length, 1, 'the Wisdom-only Advantage is not offered on a Strength save');
  assert.match(OF.fxText(c.fx['Feat: Grizzled'].rows[0] && { ...c.fx['Feat: Grizzled'].rows[0], src: 'Feat: Grizzled' }), /against the Frightened condition/);
});

test('own effects about rolls are listed under Saving throws and Skills, with when they count', async () => {
  const OF = await import('../lib/ownfx.js');
  const c = { fx: { 'Feat: Grizzled': { rows: [
    { what: 'allSaves', value: 'PB', only: 'against:Frightened', when: 'always' },
    { what: 'adv', sub: 'save:DEX', when: 'bloodied' },
    { what: 'note', note: 'Advantage on Wisdom (Survival) checks made to forage for food and water', when: 'always' },
    { what: 'speed', value: 10, when: 'always' }] } } };
  const n = OF.fxRollNotes(c, { mods: { STR: 0, DEX: 0, CON: 0, INT: 0, WIS: 3, CHA: 0 }, pb: 4 });
  assert.deepEqual(n.saves.map((e) => [e.what, e.x || '', e.stateLabel || '']), [
    ['+4 on saves against the Frightened condition (your Proficiency Bonus)', '', ''],
    ['Advantage on Dexterity saves', 'adv', 'while you’re Bloodied']]);
  assert.deepEqual(n.rolls.map((e) => [e.what, e.x]), [['Advantage on Wisdom (Survival) checks made to forage for food and water', 'adv']]);
});

test('own effects: a tracker total, regaining uses and Hit Points with a formula', async () => {
  const OF = await import('../lib/ownfx.js');
  const c = { fx: { 'Monk: Uncanny Metabolism': { rows: [
    { what: 'trackerMax', sub: 'use:focus-points', value: 1, when: 'always', subLabel: 'Focus Points' },
    { what: 'regain', sub: 'use:focus-points', value: 'all', when: 'use', subLabel: 'Focus Points' },
    { what: 'heal', value: 'MA + LVL:Monk', when: 'use' }] } } };
  const adj = OF.fxAdjust(c, { mods: {}, pb: 3 }, {});
  assert.equal(adj.trackerMax['use:focus-points'], 1, 'the key keeps its colon');
  assert.deepEqual(OF.fxOnUse(c, 'Monk: Uncanny Metabolism').map((r) => r.what), ['regain', 'heal']);
  assert.equal(OF.fxFormula('MA + LVL:Monk', { ma: 'd8', classLevels: { Monk: 7 } }).expr, '1d8+7');
  assert.equal(OF.fxFormula('2d4 + WIS + PB', { mods: { WIS: 3 }, pb: 3 }).expr, '2d4+3+3');
  assert.match(OF.fxText({ ...c.fx['Monk: Uncanny Metabolism'].rows[2] }), /your Martial Arts die \+ your Monk level, when you use it/);
  assert.match(OF.fxText({ ...c.fx['Monk: Uncanny Metabolism'].rows[1] }), /^Regain all Focus Points, when you use it/);
});

test('species: a list opened by a later paragraph stays with its trait (Celestial Revelation), and "each time" options are no build choice', async () => {
  const { speciesTraits } = await import('../lib/build.js');
  const e = { name: 'Aasimar', text: 'As an Aasimar, you have these special traits.\nDarkvision. You have Darkvision.\nCelestial Revelation. You can transform using one of the options below (choose the option each time you transform).\nThe type is Necrotic for Necrotic Shroud or Radiant for Heavenly Wings.\nHere are the transformation options:\nHeavenly Wings. You have a Fly Speed.\nNecrotic Shroud. Creatures must succeed on a save.' };
  const t = speciesTraits(e);
  assert.deepEqual(t.map((x) => x.name), ['Darkvision', 'Celestial Revelation']);
  assert.deepEqual(t[1].options.map((o) => o.name), ['Heavenly Wings', 'Necrotic Shroud']);
  assert.ok(t[1].eachTime && /Heavenly Wings\. You have a Fly Speed/.test(t[1].full));
  assert.ok(!/Fly Speed/.test(t[1].text), 'an option is not read as always on');
});

test('Actions: options you choose between stay one row; separate uses stay apart', async () => {
  const { isChoiceOfOptions } = await import('../lib/actions.js');
  assert.ok(isChoiceOfOptions('When you do so, choose one of the following armor models: Dreadnaught, Guardian, or Infiltrator.'));
  assert.ok(isChoiceOfOptions('You gain one of the following options of your choice.\nJealousy. …\nTerror. …'));
  assert.ok(isChoiceOfOptions('The effect is based on the environment you chose for your Storm Aura.\nDesert. …'));
  assert.ok(isChoiceOfOptions('The effect depends on the rune you have inscribed. Blood. … Frost. …'));
  assert.ok(!isChoiceOfOptions('Your focus and martial training allow you to harness extraordinary energy. Flurry of Blows. … Patient Defense. …'), "Monk's Focus");
  assert.ok(!isChoiceOfOptions('Each time you use this class’s Channel Divinity, choose which Channel Divinity effect from this class to create.'), 'Channel Divinity');
  assert.ok(!isChoiceOfOptions('Your Replicate Magic Item feature gains the following options.'), 'Magic Item Tinker');
});

test('Effects: a reminder set for a moment shows with your reminders then; When choices are grouped', async () => {
  const RM = await import('../lib/reminders.js');
  const OF = await import('../lib/ownfx.js');
  const c = { fx: { 'Feat: Tough Guy': { rows: [{ what: 'note', note: 'Roll a d4', when: 'turn' }, { what: 'note', note: 'Always this', when: 'always' }] } }, reminders: [] };
  const at = RM.remindersAt(c, null, 'turn');
  assert.equal(at.length, 1); assert.equal(at[0].text, 'Roll a d4'); assert.equal(at[0].link, 'Tough Guy');
  assert.equal(RM.remindersAt(c, null, 'always').length, 0, 'an always note is not a battle reminder');
  for (const [, , g] of OF.FX_WHEN) assert.ok(OF.FX_WHEN_GROUPS[g], g);
  assert.equal(OF.fxWhenText({ when: 'long' }), 'when you finish a Long Rest');
});

test('Layout: Rules from your features is its own card; an old saved layout keeps it just after Senses', async () => {
  const LY = await import('../lib/layout.js');
  assert.ok(LY.SIDE_ITEMS.rules);
  const old = { layout: { side: { items: ['abil', 'other', 'saves'], known: ['abil', 'other', 'saves'] } } };
  assert.deepEqual(LY.layoutOf(old, 'side').items.slice(0, 3), ['abil', 'other', 'rules']);
  assert.ok(LY.notShown(['ac'], 'bar').includes('card:rules'), 'can be added to the numbers bar');
});

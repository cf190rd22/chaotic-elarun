import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import { derive } from '../lib/engine.js';
import * as B from '../lib/build.js';
import * as CC from '../lib/creationcheck.js';

const lib = createLibrary({ entries: [
  { id: 'bg-clerk', type: 'background', name: 'Clerk', source: 'Test Book', sections: [], text: '',
    fields: { 'Ability Scores': 'Strength, Intelligence, Wisdom', Feat: 'Lucky', 'Skill Proficiencies': 'History and Insight', 'Tool Proficiencies': 'Calligrapher’s Supplies' } },
  { id: 'f-lucky', type: 'feat', name: 'Lucky', source: 'Test Book', fields: { Category: 'Origin Feat' }, sections: [], text: 'Luck Points.' },
  { id: 'f-wm', type: 'feat', name: 'Weapon Master', source: 'Test Book', fields: { Category: 'General Feat' }, sections: [], text: 'Ability Score Increase. Increase your Strength or Dexterity score by 1, to a maximum of 20.' },
] });

/** An imported character: final scores as base, feats with no source. */
const imported = () => {
  const c = B.startCharacter({ name: 'Imp' });
  c.pending = []; c.importedAs = 'Imp';
  c.abilities.base = { STR: 16, DEX: 14, CON: 13, INT: 13, WIS: 10, CHA: 8 };
  c.background = 'Clerk';
  c.feats = [{ name: 'Lucky' }, { name: 'Weapon Master' }, { name: 'Homebrew Gift' }];
  c.proficiencies.skills = { History: 1, Insight: 1, Athletics: 1 };
  c.proficiencies.tools = ['Calligrapher’s Supplies'];
  c.levels = [0, 1, 2, 3].map(() => ({ cls: 'Fighter', hp: { method: 'avg' }, choices: {} }));
  return c;
};

test('the base scores closest to a 2024 creation: standard array first, then point buy', () => {
  assert.equal(CC.scoreBase({ STR: 15, DEX: 14, CON: 13, INT: 12, WIS: 10, CHA: 8 }), 0);
  assert.equal(CC.baseMethod({ STR: 15, DEX: 15, CON: 15, INT: 8, WIS: 8, CHA: 8 }), '27-point buy');
  assert.equal(CC.baseMethod({ STR: 18, DEX: 14, CON: 13, INT: 12, WIS: 10, CHA: 8 }), null);
  // 16/14/13/13/11/8 with Clerk's increases (STR, INT, WIS): +1 to all three gives the standard array back
  const g = CC.guessIncreases({ STR: 16, DEX: 14, CON: 13, INT: 13, WIS: 11, CHA: 8 }, [CC.bgOptions(['STR', 'INT', 'WIS'])]);
  assert.deepEqual(g[0], [{ ab: 'STR', value: 1 }, { ab: 'INT', value: 1 }, { ab: 'WIS', value: 1 }]);
});

test('increase options: background +2/+1 or +1 to all three; a feat its own; an ASI +2 or +1/+1', () => {
  assert.equal(CC.bgOptions(['STR', 'INT', 'WIS']).length, 7);
  assert.equal(CC.asiOptions().length, 21);
  assert.deepEqual(CC.featOptions(lib.find('feat', 'Weapon Master')).map((o) => o[0].ab), ['STR', 'DEX']);
});

test('the check records where things came from and keeps the ability scores', () => {
  const c = imported();
  assert.equal(CC.needsCreationCheck(c), true);
  const ans = { species: '', background: 'Clerk', bgInc: [{ ab: 'STR', value: 1 }, { ab: 'INT', value: 1 }, { ab: 'WIS', value: 1 }], originFeat: 'Lucky', speciesFeat: null,
    slots: [{ levelIndex: 3, cls: 'Fighter', classLevel: 4, title: 'Ability Score Improvement or a feat', categories: ['General Feat'], feat: 'Weapon Master', asi: null, inc: [{ ab: 'STR', value: 1 }] }],
    others: [{ name: 'Homebrew Gift', from: 'item' }] };
  const before = derive(c, lib).scores || derive(c, lib).abilities;
  const n = CC.applyCreationCheck(c, lib, ans);
  assert.deepEqual(derive(n, lib).scores || derive(n, lib).abilities, before);
  assert.deepEqual(n.abilities.base, { STR: 14, DEX: 14, CON: 13, INT: 12, WIS: 9, CHA: 8 });
  assert.deepEqual(n.feats.find((f) => f.name === 'Lucky'), { name: 'Lucky', origin: 'background', from: 'Clerk' });
  assert.deepEqual(n.feats.find((f) => f.name === 'Weapon Master'), { name: 'Weapon Master', levelIndex: 3, from: 'Fighter 4' });
  assert.equal(n.feats.find((f) => f.name === 'Homebrew Gift').from, 'From an item');
  assert.deepEqual(n.levels[3].choices.feats, ['Weapon Master']);
  assert.deepEqual(n.origins.background, { skills: ['History', 'Insight'], tools: ['Calligrapher’s Supplies'] });
  assert.equal(CC.needsCreationCheck(n), false);
  // Now a change of background takes off exactly what Clerk gave: its increases, Lucky, its skills and tool.
  const r = B.removeOrigin(n, 'background');
  assert.equal(r.feats.some((f) => f.name === 'Lucky'), false);
  assert.equal(r.abilities.bonuses.some((b) => b.origin === 'background'), false);
  assert.equal(!!r.proficiencies.skills.History, false);
  assert.equal(!!r.proficiencies.skills.Athletics, true);
  assert.deepEqual(r.proficiencies.tools, []);
});

test('an Ability Score Improvement with no feat is recorded as one, at its level', () => {
  const c = imported();
  const n = CC.applyCreationCheck(c, lib, { species: '', background: '', bgInc: [], originFeat: null, speciesFeat: null,
    slots: [{ levelIndex: 3, cls: 'Fighter', classLevel: 4, title: 'Ability Score Improvement or a feat', categories: [], feat: null, asi: [], inc: [{ ab: 'STR', value: 2 }] }], others: [] });
  assert.deepEqual(n.feats.at(-1), { name: 'Ability Score Improvement', levelIndex: 3, from: 'Fighter 4' });
  assert.equal(n.abilities.base.STR, 14);
  assert.deepEqual(n.abilities.bonuses, [{ ab: 'STR', value: 2, source: 'Ability Score Improvement', levelIndex: 3, from: 'Fighter 4' }]);
});

test('D&D Beyond ability details pasted: base score and each bonus’s source are used, not guessed', () => {
  const t = 'Dexterity 16(\n+\n3\n)\nTotal Score\t16\nModifier\t\n+\n3\nBase Score\t14\nBonus\n+\n2\nClerk Ability Score Improvements (Clerk)\t(\n+\n1\n)\nWeapon Master (Fighter)\t(\n+\n1\n)\nSet Score\n0\nStacking Bonus\n+\n0\nOther Modifier\t\n--\nOverride Score\t\n--';
  const p = CC.parseDdbAbilities(t);
  assert.deepEqual(p, { DEX: { total: 16, base: 14, bonuses: [{ source: 'Clerk Ability Score Improvements (Clerk)', value: 1 }, { source: 'Weapon Master (Fighter)', value: 1 }] } });
  const f = CC.ddbFacts(p, { feats: ['Lucky', 'Weapon Master'], backgrounds: ['Clerk'] });
  assert.equal(f.background, 'Clerk');
  assert.deepEqual(f.bg, { DEX: 1 });
  assert.deepEqual(f.feat, { 'Weapon Master': { DEX: 1 } });
  // Clerk only increases STR, INT, WIS here, so "+1 DEX from Clerk" can't be met: the guess falls back rather than failing.
  const c = { abilities: { base: { STR: 16, DEX: 16, CON: 13, INT: 13, WIS: 11, CHA: 8 } } };
  const ans = CC.withGuessedIncreases(c, lib, { background: 'Clerk', slots: [{ levelIndex: 3, cls: 'Fighter', classLevel: 4, title: 'x', categories: [], feat: 'Weapon Master', asi: null }], ddb: { ...f, bg: {} } });
  assert.deepEqual(ans.slots[0].inc, [{ ab: 'DEX', value: 1 }]);
  assert.equal(CC.baseAfter(c, ans).DEX, 15);
});

test('a second check replaces what the first recorded: same totals, increases once', () => {
  const c = imported();
  const ans = { species: '', background: 'Clerk', bgInc: [{ ab: 'STR', value: 2 }, { ab: 'INT', value: 1 }], originFeat: 'Lucky', speciesFeat: null,
    slots: [{ levelIndex: 3, cls: 'Fighter', classLevel: 4, title: 'Ability Score Improvement or a feat', categories: ['General Feat'], feat: 'Weapon Master', asi: null, inc: [{ ab: 'STR', value: 1 }] }],
    others: [{ name: 'Homebrew Gift', from: 'item' }] };
  const before = derive(c, lib).scores;
  const once = CC.applyCreationCheck(c, lib, ans);
  // The second check pre-fills from what was recorded, and saving it changes nothing.
  const g = CC.creationGuess(once, lib);
  assert.deepEqual(g.bgInc, [{ ab: 'STR', value: 2 }, { ab: 'INT', value: 1 }]);
  const twice = CC.applyCreationCheck(once, lib, { ...ans, bgInc: g.bgInc });
  assert.deepEqual(derive(twice, lib).scores, before);
  assert.deepEqual(twice.abilities.bonuses.map((b) => `${b.ab}${b.value}`), ['STR2', 'INT1', 'STR1']);
  assert.deepEqual(twice.abilities.base, once.abilities.base);
  // Already doubled (an earlier version added them twice): the check works from the totals and records once.
  const doubled = JSON.parse(JSON.stringify(once)); doubled.abilities.base.STR -= 2; doubled.abilities.base.INT -= 1;
  doubled.abilities.bonuses.push({ ab: 'STR', value: 2, source: 'Clerk', origin: 'background' }, { ab: 'INT', value: 1, source: 'Clerk', origin: 'background' });
  assert.deepEqual(CC.creationGuess(doubled, lib).bgInc, [{ ab: 'STR', value: 2 }, { ab: 'INT', value: 1 }]);   // the one set, not a new guess
  const fixed = CC.applyCreationCheck(doubled, lib, ans);
  assert.deepEqual(derive(fixed, lib).scores, before);
  assert.equal(fixed.abilities.bonuses.filter((b) => b.origin === 'background').length, 2);
});

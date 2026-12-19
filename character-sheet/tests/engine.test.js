import test from 'node:test';
import assert from 'node:assert/strict';
import { lib } from './fixtures.js';
import { newCharacter, addLevel, removeLastLevel } from '../lib/character.js';
import { derive } from '../lib/engine.js';
import { evaluate, check } from '../lib/formula.js';
import { usesSpec } from '../lib/uses.js';
import { normalise, toLines, fold } from '../lib/text.js';

/** A character with the given class levels (in order) and scores. */
function make(levels, { scores = {}, species = null, feats = [], skills = {}, subclasses = {}, hp = [] } = {}) {
  let c = newCharacter({ name: 'Test' });
  c.abilities.base = { STR: 10, DEX: 10, CON: 10, INT: 10, WIS: 10, CHA: 10, ...scores };
  c.species = species;
  c.feats = feats.map((name) => ({ name }));
  c.proficiencies.skills = skills;
  levels.forEach((cls, i) => { c = addLevel(c, lib, cls, hp[i] || { method: 'avg' }).character; });
  c.subclasses = subclasses;
  return c;
}

test('library ignores non-player entries and finds by folded name', () => {
  assert.equal(lib.find('monster', 'Goblin'), null);
  assert.equal(lib.find('class', 'singer').name, 'Singer');
  assert.equal(lib.subclassesOf('Singer').length, 1);
});

test('proficiency bonus follows total level', () => {
  for (const [lv, pb] of [[1, 2], [4, 2], [5, 3], [8, 3], [9, 4], [12, 4], [13, 5], [17, 6], [20, 6]]) {
    assert.equal(derive(make(Array(lv).fill('Singer')), lib).pb, pb, `level ${lv}`);
  }
});

test('saving throws come from the first class only', () => {
  const d = derive(make(['Brawler', 'Singer']), lib);
  assert.equal(d.saves.STR.prof, true);
  assert.equal(d.saves.CON.prof, true);
  assert.equal(d.saves.CHA.prof, false);
});

test('skills: proficiency, expertise and Jack of All Trades', () => {
  const c = make(['Singer', 'Singer'], { scores: { WIS: 14, CHA: 16 }, skills: { Perception: 1, Persuasion: 2 } });
  const d = derive(c, lib);
  assert.equal(d.skills.Perception.bonus, 2 + 2);
  assert.equal(d.skills.Persuasion.bonus, 3 + 4);
  assert.equal(d.skills.Insight.bonus, 2 + 1, 'half proficiency rounded down');
  assert.equal(d.passives.Perception, 14);
  const lvl1 = derive(make(['Singer'], { scores: { WIS: 14 } }), lib);
  assert.equal(lvl1.skills.Insight.bonus, 2, 'no Jack of All Trades before level 2');
  const lvl5 = derive(make(Array(5).fill('Singer'), { scores: { WIS: 14 } }), lib);
  assert.equal(lvl5.skills.Insight.bonus, 2 + 1, 'half of +3 rounds down to 1');
});

test('HP: first level max, then average or roll, CON applied to every level', () => {
  const c = make(['Brawler', 'Brawler', 'Singer'], { scores: { CON: 14 }, hp: [null, { method: 'roll', value: 3 }, { method: 'avg' }] });
  // 12 + 3 + 5 + 2*3
  assert.equal(derive(c, lib).hpMax, 26);
  c.abilities.base.CON = 16;
  assert.equal(derive(c, lib).hpMax, 29, 'a CON increase raises HP retroactively');
  c.levels[0].hp = { method: 'avg' };
  assert.equal(derive(c, lib).hpMax, 29, 'the first character level is always the maximum, whatever is stored');
  c.levels[1].hp = { method: 'roll', value: 99 };
  assert.equal(derive(c, lib).hpMax, 29 - 3 + 12, 'a roll can never exceed the die');
});

test('HP: Tough and Dwarven Toughness add per level', () => {
  const base = derive(make(['Singer', 'Singer']), lib).hpMax;
  assert.equal(derive(make(['Singer', 'Singer'], { feats: ['Tough'] }), lib).hpMax, base + 4);
  assert.equal(derive(make(['Singer', 'Singer'], { species: 'Stoutfolk' }), lib).hpMax, base + 2);
});

test('spell slots: single class uses its own table', () => {
  assert.deepEqual(derive(make(Array(5).fill('Singer')), lib).slots, [4, 3, 2]);
  assert.deepEqual(derive(make(Array(5).fill('Warden')), lib).slots, [4, 2]);
  assert.deepEqual(derive(make(['Warden']), lib).slots, []);
});

test('spell slots: multiclass full + half rounds the half caster up', () => {
  // Singer 3 + Warden 3 -> caster level 3 + 2 = 5
  const d = derive(make(['Singer', 'Singer', 'Singer', 'Warden', 'Warden', 'Warden']), lib);
  assert.deepEqual(d.slots, [4, 3, 2]);
  assert.equal(d.casting.length, 2);
});

test('spell slots: a subclass caster counts a third, and alone uses its own progression', () => {
  const alone = make(Array(7).fill('Brawler'), { subclasses: { Brawler: 'Spellblade' } });
  assert.deepEqual(derive(alone, lib).slots, [4, 2], 'level 7 third caster');
  const multi = make([...Array(6).fill('Brawler'), 'Singer', 'Singer'], { subclasses: { Brawler: 'Spellblade' } });
  // floor(6/3) + 2 = 4
  assert.deepEqual(derive(multi, lib).slots, [4, 3]);
  assert.equal(derive(multi, lib).casting.find((x) => x.cls === 'Brawler').ability, 'INT');
});

test('Pact Magic is separate from other slots', () => {
  const d = derive(make(['Pactbound', 'Pactbound', 'Pactbound', 'Singer']), lib);
  assert.deepEqual(d.pact, { count: 2, level: 2 });
  assert.deepEqual(d.slots, [2], 'Singer 1 alone');
});

test('spell DC and attack use the ability named in the feature text', () => {
  const d = derive(make(Array(9).fill('Singer'), { scores: { CHA: 18 } }), lib);
  assert.equal(d.casting[0].ability, 'CHA');
  assert.equal(d.casting[0].dc, 8 + 4 + 4);
  assert.equal(d.casting[0].attack, 8);
});

test('initiative adds proficiency bonus with Alert; speed comes from species', () => {
  const d = derive(make(['Singer'], { scores: { DEX: 14 }, feats: ['Alert'], species: 'Quickling' }), lib);
  assert.equal(d.initiative, 2 + 2);
  assert.equal(d.speed, 35);
});

test('class table columns are read for the class level', () => {
  assert.equal(derive(make(Array(4).fill('Singer')), lib).columns.Singer['Song Die'], 'D6');
  assert.equal(derive(make(Array(5).fill('Singer')), lib).columns.Singer['Song Die'], 'D8');
});

test('anything not in the database is reported, not guessed', () => {
  const c = make(['Singer']);
  c.feats = [{ name: 'Homebrew Feat' }];
  c.levels.push({ cls: 'Chaos Thing', hp: { method: 'avg' } });
  const d = derive(c, lib);
  assert.deepEqual(d.missing.map((m) => m.name).sort(), ['Chaos Thing', 'Homebrew Feat']);
  assert.equal(d.totalLevel, 2);
});

test("the character's own copy is used before the database", () => {
  const c = make(['Singer']);
  c.owned['class|singer'] = { ...lib.find('class', 'Singer'), fields: { 'Hit Point Die': 'D12 per Singer level', 'Saving Throw Proficiencies': 'Strength' } };
  const d = derive(c, lib);
  assert.equal(d.hpMax, 12);
  assert.equal(d.saves.STR.prof, true);
});

test('trackers: formulas, class level, level range and uses', () => {
  const c = make([...Array(6).fill('Singer'), 'Warden']);
  c.abilities.base.CHA = 16;
  c.trackers = [
    { key: 'insp', label: 'Inspiration', maxFormula: 'CHA' },
    { key: 'vow', label: 'Vow', maxFormula: 'LVL', levelFrom: 'Warden' },
    { key: 'late', label: 'Late', max: 2, minLevel: 10 },
  ];
  c.play.trackerUsed = { insp: 2 };
  const t = Object.fromEntries(derive(c, lib).trackers.map((x) => [x.key, x]));
  assert.equal(t.insp.max, 3);
  assert.equal(t.insp.left, 1);
  assert.equal(t.vow.max, 1, 'LVL is the Warden level');
  assert.equal(t.late.active, false);
});

test('level up: summary lists what changes', () => {
  const c = make(Array(4).fill('Singer'), { subclasses: { Singer: 'College of Tests' } });
  const { character, summary } = addLevel(c, lib, 'Singer', { method: 'avg' });
  assert.equal(character.levels.length, 5);
  assert.deepEqual(summary.pb, { from: 2, to: 3 });
  assert.deepEqual(summary.slots, [{ level: 3, from: 0, to: 2 }]);
  assert.deepEqual(summary.columns, [{ cls: 'Singer', name: 'Song Die', from: 'D6', to: 'D8' }]);
  assert.equal(summary.hpMax.to - summary.hpMax.from, 5);
  assert.equal(c.levels.length, 4, 'the original character is not changed');
});

test('level up into a new class reports new features and spellcasting', () => {
  const { summary } = addLevel(make(['Brawler']), lib, 'Singer');
  assert.ok(summary.gained.some((f) => f.name === 'Spellcasting'));
  assert.equal(summary.casting[0].cls, 'Singer');
});

test('level down removes exactly the last level, and the subclass with its class', () => {
  const c = make(['Singer', 'Singer', 'Singer', 'Brawler'], { subclasses: { Singer: 'College of Tests', Brawler: 'Spellblade' } });
  const { character, summary, removed } = removeLastLevel(c, lib);
  assert.equal(removed.cls, 'Brawler');
  assert.equal(character.subclasses.Brawler, undefined);
  assert.equal(character.subclasses.Singer, 'College of Tests');
  assert.ok(summary.lost.some((f) => f.name === 'Rage'));
  const back = removeLastLevel(character, lib);
  assert.ok(back.summary.lost.some((f) => f.name === 'Cutting Remarks'));
});

test('formulas: same results as the old sheet', () => {
  const v = { LVL: 9, PROF: 4, CHA: 4, CON: 1, WIS: 4 };
  assert.equal(evaluate('3', v), 3);
  assert.equal(evaluate('cha', v), 4);
  assert.equal(evaluate('LVL*2+CON', v), 19);
  assert.equal(evaluate('LVL>=17?4:LVL>=6?3:LVL>=2?2:0', v), 3);
  assert.equal(evaluate('(LVL-6)>=17?5:(LVL-6)>=13?4:(LVL-6)>=9?3:(LVL-6)>=5?2:1', { LVL: 7 }), 1);
  assert.equal(evaluate('TIER(LVL, 6:1, 14:2, 20:3)', v), 2);
  assert.equal(evaluate('TIER(LVL, 2:1, 4:2)', v), 2, 'past every threshold: the last result');
  assert.equal(evaluate('MAX(1, WIS-5)', v), 1);
  assert.equal(evaluate('LVL/2', v), 5, 'rounded like the old sheet');
  assert.equal(evaluate('0', v), 1, 'never below 1, as before');
  assert.equal(evaluate('alert(1)', v), 1, 'anything unreadable gives 1, never runs code');
  assert.equal(check('LVL + FOO', v).ok, false);
});

test('uses and text helpers behave as in the DM database', () => {
  assert.deepEqual(usesSpec('Breath Weapon (Recharge 5–6)'), { of: 1, rc: 5 });
  assert.deepEqual(usesSpec('Misty Step (2/Day)'), { of: 2 });
  assert.equal(usesSpec('Bite'), null);
  assert.equal(normalise('a\u00a0b −3 [Link](https://x.y/z)'), 'a b -3 Link');
  const l = toLines('One\n\nTwo\nThree');
  assert.deepEqual([...l], ['One', 'Two', 'Three']);
  assert.equal(l.gap[0], true);
  assert.equal(fold("Tasha’s"), 'tashas');
});

test('old-sheet HP is used while a class is missing, then the sheet asks which to keep', () => {
  let c = newCharacter({ name: 'H' });
  c.abilities.base = { STR: 10, DEX: 10, CON: 10, INT: 10, WIS: 10, CHA: 10 };
  c = addLevel(c, lib, 'Singer').character;
  c.levels.push({ cls: 'Homebrew Knight', hp: { method: 'avg' } });
  c.hpFromOldSheet = 30;
  let d = derive(c, lib);
  assert.equal(d.hpMax, 30);
  assert.equal(d.hpCheck, null);
  c.levels.pop();                                   // as if the class were now known
  d = derive(c, lib);
  assert.deepEqual(d.hpCheck, { oldSheet: 30, calculated: d.hpMax });
});

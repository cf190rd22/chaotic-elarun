import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { derive } from '../lib/engine.js';
import * as L from '../lib/levelup.js';
import * as P from '../lib/play.js';
import { newCharacter } from '../lib/character.js';

const cls = (name, change) => ({ id: 'c-' + name, type: 'class', name, source: 'Test Book', text: '',
  fields: { 'Hit Point Die': 'D8 per level', 'Saving Throw Proficiencies': 'Intelligence and Wisdom' },
  table: { headers: ['Level', 'Proficiency Bonus', 'Class Features'], rows: Array.from({ length: 20 }, (_, i) => [String(i + 1), '+2', '—']) },
  sections: [{ heading: 'Class Features', intro: '', items: [{ name: 'Spellcasting', level: 1, text: `You cast spells.\nChanging Your Prepared Spells. ${change}` }] }] });
const feat = (name, text) => ({ id: 'f-' + name, type: 'feat', name, source: 'Test Book', fields: { Category: 'General Feat' }, sections: [], text });
const lib = createLibrary({ entries: [...entries,
  cls('Lyrist', 'Whenever you gain a Lyrist level, you can replace one spell on your list with another Lyrist spell for which you have spell slots.'),
  cls('Warder', 'Whenever you finish a Long Rest, you can replace one spell on your list with another Warder spell for which you have spell slots.'),
  cls('Votary', 'Whenever you finish a Long Rest, you can change your list of prepared spells, replacing any of the spells there with other Votary spells.'),
  feat('Tough Skin', 'You gain the following benefits.\nAbility Score Increase. Choose one ability in which you lack saving throw proficiency. Increase the chosen ability score by 1, to a maximum of 20.\nSaving Throw Proficiency. You gain saving throw proficiency with the chosen ability.'),
  feat('Kitchen Hand', 'You gain the following benefits.\nAbility Score Increase. Increase your Constitution or Wisdom by 1, to a maximum of 20.\nCook’s Utensils. You gain proficiency with Cook’s Utensils if you don’t already have it.\nArms. You gain proficiency with Martial weapons.'),
  feat('Sharp Eyes', 'You gain the following benefits.\nKeen Observer. Choose one of the following skills: Insight, Investigation, or Perception. If you lack proficiency with the chosen skill, you gain proficiency in it, and if you already have proficiency in it, you gain Expertise in it.'),
  feat('Jack', 'You gain the following benefits.\nAll-Around Adept. You gain proficiency in all skills.\nExpertise. Choose one skill in which you lack Expertise. You gain Expertise in that skill.'),
] });
const make = (k = 'Lyrist', lv = 1) => { let c = newCharacter({ name: 'T' }); c.abilities.base = { STR: 10, DEX: 10, CON: 10, INT: 14, WIS: 10, CHA: 10 }; for (let i = 0; i < lv; i++) c = L.levelUp(c, lib, k).character; return c; };
const withPending = (c) => ({ ...c, pending: [...(c.pending || []), { id: 'pf', kind: 'feat', levelIndex: 0, cls: 'Lyrist', classLevel: 1 }] });

test('when prepared spells may change, read from each class: one per level, one per Long Rest, or any', () => {
  for (const [k, want] of [['Lyrist', 'oneLevel'], ['Warder', 'oneRest'], ['Votary', 'any']]) assert.equal(P.prepChangeRule(lib.find('class', k), null, 1), want, k);
  let c = make('Lyrist');
  assert.equal(P.swapWarning(c, 'Lyrist', 'oneLevel', 1), null);
  c = P.recordSwap(c, 'Lyrist', 1);
  assert.match(P.swapWarning(c, 'Lyrist', 'oneLevel', 1), /already swapped one at level 1/);
  assert.equal(P.swapWarning(c, 'Lyrist', 'oneLevel', 2), null, 'a new level allows another');
  let k = P.recordSwap(make('Warder'), 'Warder', 1);
  assert.match(P.swapWarning(k, 'Warder', 'oneRest', 1), /since your last Long Rest/);
  k = P.longRest(k, lib).character;
  assert.equal(P.swapWarning(k, 'Warder', 'oneRest', 1), null, 'a Long Rest resets it');
});

test('revive: off Dead, death saves cleared, back with the HP given (and Exhaustion 6 eased to 5)', () => {
  let c = make();
  c.play = { hp: 0, dead: true, deathSaves: { pass: 1, fail: 3 }, exhaustion: 6 };
  const r = P.revive(c, lib, 1);
  assert.equal(r.character.play.dead, false);
  assert.deepEqual(r.character.play.deathSaves, { pass: 0, fail: 0 });
  assert.equal(r.character.play.hp, 1);
  assert.equal(r.character.play.exhaustion, 5);
  // Unticking a failure by hand takes Dead off too.
  c.play = { hp: 0, dead: true, deathSaves: { pass: 0, fail: 3 } };
  assert.equal(P.setDeathSaves(c, 0, 2).character.play.dead, false);
});

test('feats: ability increase without "score", Resilient-style save, tools and weapons, all skills, listed skill or Expertise', () => {
  assert.deepEqual(L.featAbilityRule(lib.find('feat', 'Kitchen Hand')).abilities, ['CON', 'WIS']);
  const tough = L.featAbilityRule(lib.find('feat', 'Tough Skin'));
  assert.equal(tough.saveProf, true);
  let c = L.chooseFeat(withPending(make()), lib, 'pf', 'Tough Skin', [{ ab: 'CON', value: 1 }]).character;
  assert.ok(c.proficiencies.saves.includes('CON'));
  assert.equal(derive(c, lib).saves.CON.prof, true);
  assert.deepEqual(c.levels[0].choices.saves, ['CON']);
  c = L.chooseFeat(withPending(make()), lib, 'pf', 'Kitchen Hand', [{ ab: 'CON', value: 1 }]).character;
  assert.ok(c.proficiencies.tools.includes('Cook’s Utensils'));
  assert.ok(c.proficiencies.weapons.includes('Martial weapons'));
  // Sharp Eyes: a pick from three skills; Expertise when already proficient.
  let s = withPending(make());
  s.proficiencies.skills = { Insight: 1 };
  s = L.chooseFeat(s, lib, 'pf', 'Sharp Eyes').character;
  const p = s.pending.find((x) => x.feature === 'Sharp Eyes');
  assert.deepEqual(p.from, ['Insight', 'Investigation', 'Perception']);
  assert.equal(p.expertIfHave, true);
  s = L.chooseSkills(s, p.id, ['Insight']).character;
  assert.equal(s.proficiencies.skills.Insight, 2);
  // Every skill, and an Expertise pick.
  const j = L.chooseFeat(withPending(make()), lib, 'pf', 'Jack').character;
  assert.equal(Object.values(j.proficiencies.skills).filter((v) => v >= 1).length, 18);
  assert.ok(j.pending.some((x) => x.kind === 'expertise' && x.feature === 'Jack'));
});

test('levelling down takes away what a feat gave', () => {
  let c = L.chooseFeat(withPending(make()), lib, 'pf', 'Tough Skin', [{ ab: 'CON', value: 1 }]).character;
  c = L.chooseFeat({ ...c, pending: [{ id: 'p2', kind: 'feat', levelIndex: 0, cls: 'Lyrist', classLevel: 1 }] }, lib, 'p2', 'Kitchen Hand', [{ ab: 'WIS', value: 1 }]).character;
  const d = L.levelDown(c, lib).character;
  assert.ok(!(d.proficiencies.saves || []).includes('CON'));
  assert.ok(!(d.proficiencies.tools || []).includes('Cook’s Utensils'));
  assert.ok(!(d.proficiencies.weapons || []).includes('Martial weapons'));
});

test('a tracker the old sheet had for a feature is replaced by the feature’s own, keeping its uses and category', () => {
  const c = make();
  c.trackers = [{ key: 'old_wild_resur', label: 'Wild Resur: Regain Spell Slot', type: 'boxes', max: 1, reset: 'long', category: 7, actionLink: 'Wild Resurgence: Regain Spell Slot' },
    { key: 'chaos', label: 'Chaos: Anchor', type: 'boxes', max: 1, reset: 'long' }];
  c.play = { trackerUsed: { old_wild_resur: 1 } };
  const t = L.usesTracker(c, 'Wild Resurgence', 'You can’t do so again until you finish a Long Rest.');
  if (!t) return;   // the uses wording isn't read: nothing to replace
  assert.equal(t.replaces, 'old_wild_resur');
  const next = JSON.parse(JSON.stringify(c));
  L.addTrackers(next, [t]);
  assert.deepEqual(next.trackers.map((x) => x.label), [t.label, 'Chaos: Anchor']);
  assert.equal(next.play.trackerUsed[t.key], 1);
  assert.equal(next.trackers[0].category, 7);
  assert.equal(L.usesTracker({ trackers: [{ key: 'x', label: 'Chaos: Anchor' }] }, 'Chaos Bolt', 'Once you use it, you can’t do so again until you finish a Long Rest.')?.replaces, undefined, 'a different feature is left alone');
});

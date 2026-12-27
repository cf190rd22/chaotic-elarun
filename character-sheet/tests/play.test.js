import test from 'node:test';
import assert from 'node:assert/strict';
import { lib, entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter, addLevel } from '../lib/character.js';
import { derive } from '../lib/engine.js';
import * as P from '../lib/play.js';

const spellLib = createLibrary({ entries: [...entries,
  { id: 'sp1', type: 'spell', name: 'Glow Ward', source: 'Test Book', fields: { Level: '2', Duration: 'Concentration, up to 1 minute', Concentration: 'Yes', Classes: 'Singer' }, sections: [], text: '' },
  { id: 'sp2', type: 'spell', name: 'Quick Note', source: 'Test Book', fields: { Level: '1', 'Casting Time': '1 Action or Ritual', Ritual: 'Yes', Classes: 'Singer' }, sections: [], text: '' },
  { id: 'sp3', type: 'spell', name: 'Spark', source: 'Test Book', fields: { Level: 'Cantrip', Classes: 'Singer' }, sections: [], text: '' },
  { id: 'sp4', type: 'spell', name: 'Hold Still', source: 'Test Book', fields: { Level: '2', Concentration: 'Yes', Classes: 'Singer' }, sections: [], text: '' },
] });

function make(levels, { con = 14, extra = {} } = {}) {
  let c = newCharacter({ name: 'P' });
  c.abilities.base = { STR: 10, DEX: 10, CON: con, INT: 10, WIS: 10, CHA: 16 };
  for (const cls of levels) c = addLevel(c, spellLib, cls).character;
  return Object.assign(c, extra);
}
const hp = (c) => P.currentHp(c, derive(c, spellLib));

test('damage: Temporary HP first, then HP', () => {
  let c = make(['Singer', 'Singer']);           // 8 + 5 + 2*2 = 17
  c = P.setTempHp(c, 5).character;
  c = P.damage(c, spellLib, 7).character;
  assert.equal(c.play.temp, 0);
  assert.equal(hp(c), 15);
});

test('temporary HP do not stack: the higher amount stays', () => {
  let c = P.setTempHp(make(['Singer']), 8).character;
  c = P.setTempHp(c, 5).character;
  assert.equal(c.play.temp, 8);
  assert.equal(P.setTempHp(c, 3, { replace: true }).character.play.temp, 3);
});

test('concentration save even when Temporary HP absorb the damage; DC from the full damage, capped at 30', () => {
  let c = make(['Singer', 'Singer', 'Singer']);
  c = P.setConcentration(c, 'Glow Ward', 2).character;
  c = P.setTempHp(c, 30).character;
  const r = P.damage(c, spellLib, 24);
  const ev = r.events.find((e) => e.type === 'concentrationSave');
  assert.ok(ev, 'a save is asked for');
  assert.equal(ev.dc, 12);
  assert.equal(ev.bonus, 2, 'CON modifier only: Singer has no CON save proficiency');
  c = P.setTempHp(c, 200, { replace: true }).character;
  assert.equal(P.damage(c, spellLib, 100).events.find((e) => e.type === 'concentrationSave').dc, 30);
});

test('dropping to 0 HP ends concentration; massive damage kills', () => {
  let c = P.setConcentration(make(['Singer', 'Singer']), 'Glow Ward').character;
  const r = P.damage(c, spellLib, 20);
  assert.equal(hp(r.character), 0);
  assert.equal(r.character.play.concentration, null);
  assert.ok(r.events.some((e) => e.type === 'down'));
  assert.ok(!r.events.some((e) => e.type === 'concentrationSave'), 'no save once concentration has ended');
  const dead = P.damage(make(['Singer', 'Singer']), spellLib, 17 + 17);
  assert.ok(dead.events.some((e) => e.type === 'dead'));
});

test('death saves: damage at 0 HP fails, critical fails twice, healing resets', () => {
  let c = P.damage(make(['Singer', 'Singer']), spellLib, 17).character;
  c = P.damage(c, spellLib, 3).character;
  assert.equal(c.play.deathSaves.fail, 1);
  c = P.damage(c, spellLib, 3, { crit: true }).character;
  assert.equal(c.play.deathSaves.fail, 3);
  assert.equal(c.play.dead, true);
  let d = P.damage(make(['Singer', 'Singer']), spellLib, 17).character;
  d = P.damage(d, spellLib, 2).character;
  d = P.heal(d, spellLib, 4).character;
  assert.deepEqual(d.play.deathSaves, { pass: 0, fail: 0 });
  assert.equal(hp(d), 4);
});

test('death save rolls: 20 revives with 1 HP, 1 is two failures, three successes stabilise', () => {
  const down = P.damage(make(['Singer', 'Singer']), spellLib, 17).character;
  assert.equal(hp(P.deathSaveRoll(down, spellLib, 20).character), 1);
  assert.equal(P.deathSaveRoll(down, spellLib, 1).character.play.deathSaves.fail, 2);
  let c = down;
  for (const r of [12, 15, 10]) c = P.deathSaveRoll(c, spellLib, r).character;
  assert.equal(c.play.stable, true);
  assert.equal(P.deathSaveRoll(down, spellLib, 9).character.play.deathSaves.fail, 1);
});

test('healing never goes above the maximum', () => {
  const c = P.damage(make(['Singer', 'Singer']), spellLib, 5).character;
  assert.equal(hp(P.heal(c, spellLib, 99).character), 17);
});

test('casting: uses a slot, upcasting uses the higher slot, cantrips and rituals use none', () => {
  let c = make(['Singer', 'Singer', 'Singer'], { extra: { spells: [{ name: 'Glow Ward' }, { name: 'Quick Note' }, { name: 'Spark' }] } }); // slots 4/2
  let r = P.castSpell(c, spellLib, 0, { slot: 2 });
  assert.equal(r.character.play.slotsUsed[2], 1);
  assert.equal(r.character.play.concentration.spell, 'Glow Ward');
  r = P.castSpell(c, spellLib, 1, { ritual: true });
  assert.deepEqual(r.character.play.slotsUsed || {}, {});
  r = P.castSpell(c, spellLib, 2, {});
  assert.deepEqual(r.character.play.slotsUsed || {}, {});
  r = P.castSpell(c, spellLib, 1, { slot: 2 });
  assert.equal(r.character.play.slotsUsed[2], 1, 'level 1 spell cast with a level 2 slot');
  assert.ok(P.castSpell(c, spellLib, 0, { slot: 1 }).character.play.slotsUsed[2], 'never below the spell level');
});

test('casting: blocked when no slot is left; a new concentration spell ends the old one', () => {
  let c = make(['Singer', 'Singer', 'Singer'], { extra: { spells: [{ name: 'Glow Ward' }, { name: 'Hold Still' }] } });
  c = P.castSpell(c, spellLib, 0, { slot: 2 }).character;
  const r = P.castSpell(c, spellLib, 1, { slot: 2 });
  assert.ok(r.events.some((e) => e.type === 'concentrationEnded' && e.spell === 'Glow Ward'));
  c = r.character;
  assert.ok(P.castSpell(c, spellLib, 1, { slot: 2 }).events.some((e) => e.type === 'blocked'));
});

test('Pact Magic: cast at the pact slot level, back on a short rest without touching other slots', () => {
  let c = make(['Pactbound', 'Pactbound', 'Pactbound', 'Singer', 'Singer', 'Singer'], { extra: { spells: [{ name: 'Quick Note' }, { name: 'Glow Ward' }] } });
  let r = P.castSpell(c, spellLib, 0, { pact: true });
  assert.equal(r.events.find((e) => e.type === 'cast').level, 2);
  c = P.castSpell(r.character, spellLib, 1, { slot: 2 }).character;
  c = P.shortRest(c, spellLib).character;
  assert.equal(c.play.pactUsed, 0);
  assert.equal(c.play.slotsUsed[2], 1, 'regular slots wait for a long rest');
});

test('free casting is used once and comes back on a long rest', () => {
  let c = make(['Singer', 'Singer', 'Singer'], { extra: { spells: [{ name: 'Glow Ward', free: { reset: 'long', used: false } }] } });
  c = P.castSpell(c, spellLib, 0, { free: true }).character;
  assert.equal(c.spells[0].free.used, true);
  assert.deepEqual(c.play.slotsUsed || {}, {});
  assert.ok(P.castSpell(c, spellLib, 0, { free: true }).events.some((e) => e.type === 'blocked'));
  assert.equal(P.shortRest(c, spellLib).character.spells[0].free.used, true);
  assert.equal(P.longRest(c, spellLib).character.spells[0].free.used, false);
});

test('a spell with several free casts: each one used, then slots; all back on the rest', () => {
  let c = make(['Singer', 'Singer', 'Singer'], { extra: { spells: [{ name: 'Glow Ward', free: { reset: 'short', n: 3, usedN: 0, used: false } }] } });
  assert.ok(P.castSpell(c, spellLib, 0, { slot: 2 }).events.some((e) => e.type === 'blocked'), 'free casts first');
  for (let k = 1; k <= 3; k++) { c = P.castSpell(c, spellLib, 0, { free: true }).character; assert.equal(P.usesLeft(c.spells[0].free), 3 - k); }
  assert.equal(c.spells[0].free.used, true);
  assert.ok(P.castSpell(c, spellLib, 0, { free: true }).events.some((e) => e.type === 'blocked'));
  assert.deepEqual(c.play.slotsUsed || {}, {});
  c = P.castSpell(c, spellLib, 0, { slot: 2 }).character;
  assert.equal(c.play.slotsUsed[2], 1, 'then a slot');
  const back = P.shortRest(c, spellLib).character.spells[0].free;
  assert.equal(P.usesLeft(back), 3); assert.equal(back.used, false);
  // one use: as before, a bare used flag
  assert.equal(P.usesMax({ reset: 'long', used: true }), 1); assert.equal(P.usesLeft({ reset: 'long', used: true }), 0);
});

test('hit dice: spend on a short rest to heal roll + CON; all back on a long rest', () => {
  let c = P.damage(make(['Singer', 'Singer', 'Singer']), spellLib, 15).character;
  const r = P.spendHitDie(c, spellLib, 8, 6);
  assert.equal(hp(r.character), hp(c) + 6 + 2);
  assert.equal(r.character.play.hitDiceUsed[8], 1);
  c = r.character;
  for (let i = 0; i < 2; i++) c = P.spendHitDie(c, spellLib, 8, 1).character;
  assert.ok(P.spendHitDie(c, spellLib, 8, 4).events.some((e) => e.type === 'blocked'));
  c = P.longRest(c, spellLib).character;
  assert.deepEqual(c.play.hitDiceUsed, {});
  const low = P.spendHitDie(P.damage(make(['Singer', 'Singer'], { con: 6 }), spellLib, 5).character, spellLib, 8, 1);
  assert.equal(low.events[0].healed, 0, 'never negative healing');
});

test('trackers: use, none left, short vs long vs manual resets', () => {
  let c = make(['Singer', 'Singer'], { extra: { trackers: [
    { key: 's', label: 'Short', max: 2, reset: 'short' },
    { key: 'l', label: 'Long', max: 1, reset: 'long' },
    { key: 'd', label: 'Dawn', max: 3, reset: 'dawn' },
    { key: 'm', label: 'Manual', max: 1, reset: '' },
  ] } });
  for (const k of ['s', 'l', 'd', 'm']) c = P.useTracker(c, spellLib, k).character;
  assert.ok(P.useTracker(c, spellLib, 'l').events.some((e) => e.type === 'blocked'));
  const sr = P.shortRest(c, spellLib).character.play.trackerUsed;
  assert.deepEqual(sr, { l: 1, d: 1, m: 1 });
  const lr = P.longRest(c, spellLib).character.play.trackerUsed;
  assert.deepEqual(lr, { m: 1 }, 'manual trackers are left alone');
});

test('long rest: HP to the real maximum (with adjustments), temp HP gone, exhaustion -1, conditions cleared', () => {
  let c = make(['Singer', 'Singer'], { extra: { adjust: { hpMax: 9 } } });
  c = P.damage(c, spellLib, 20).character;
  c = P.setTempHp(c, 4).character;
  c = P.setExhaustion(c, 2).character;
  c = P.toggleCondition(c, 'Poisoned').character;
  const r = P.longRest(c, spellLib);
  assert.equal(hp(r.character), 26, '17 + 9');
  assert.equal(r.character.play.temp, 0);
  assert.equal(r.character.play.exhaustion, 1);
  assert.deepEqual(r.character.play.conditions, []);
  assert.ok(r.events[0].changes.length >= 3);
});

test('long rest needs at least 1 HP; it is blocked at 0', () => {
  const c = P.damage(make(['Singer', 'Singer']), spellLib, 17).character;
  assert.ok(P.longRest(c, spellLib).events.some((e) => e.type === 'blocked'));
});

test('rests and concentration: short keeps it by default, long ends it by default', () => {
  const c = P.setConcentration(make(['Singer']), 'Glow Ward').character;
  assert.equal(P.shortRest(c, spellLib).character.play.concentration.spell, 'Glow Ward');
  assert.equal(P.shortRest(c, spellLib, { endConcentration: true }).character.play.concentration, null);
  assert.equal(P.longRest(c, spellLib).character.play.concentration, null);
});

test('exhaustion: -2 per level to d20 tests and -5 ft speed; level 6 is death', () => {
  const base = derive(make(['Singer']), spellLib);
  const c = P.setExhaustion(make(['Singer']), 2).character;
  const d = derive(c, spellLib);
  assert.equal(d.saves.DEX.bonus, base.saves.DEX.bonus - 4);
  assert.equal(d.skills.Stealth.bonus, base.skills.Stealth.bonus - 4);
  assert.equal(d.initiative, base.initiative - 4);
  assert.equal(d.speed, base.speed - 10);
  assert.ok(P.setExhaustion(c, 6).events.some((e) => e.type === 'dead'));
});

test('temporary adjustments apply until a long rest or the end of a battle', () => {
  let c = P.setTempAdjust(make(['Singer']), 'ac', 2).character;
  assert.equal(derive(c, spellLib).ac, derive(make(['Singer']), spellLib).ac + 2);
  assert.equal(derive(P.endBattle(c).character, spellLib).ac, derive(make(['Singer']), spellLib).ac);
});

test('every play change records when it happened, for merging between devices', () => {
  const c = P.damage(make(['Singer']), spellLib, 1).character;
  assert.ok(c.stamps.hp);
});

test('play actions never change the character passed in', () => {
  const c = make(['Singer', 'Singer']);
  const before = JSON.stringify(c);
  P.damage(c, spellLib, 5); P.longRest(c, spellLib); P.setTempHp(c, 3); P.toggleCondition(c, 'Prone');
  assert.equal(JSON.stringify(c), before);
});

test('single-use spells: cast once without a slot, back on a long rest', () => {
  let c = make(['Singer', 'Singer', 'Singer']);
  c.spells = [{ name: 'Hold Still', from: 'Feat', prepared: true, single: { used: false } }];
  const r = P.castSpell(c, spellLib, 0, { single: true });
  assert.equal(r.character.spells[0].single.used, true);
  assert.deepEqual(r.character.play.slotsUsed || {}, {});
  assert.equal(r.character.play.concentration.spell, 'Hold Still');
  assert.equal(P.castSpell(r.character, spellLib, 0, { single: true }).events[0].type, 'blocked');
  assert.equal(P.longRest(r.character, spellLib).character.spells[0].single.used, false);
});

test('damage while stable restarts death saves; setting HP above 0 clears dead and stable', () => {
  let c = make(['Singer']);
  c = P.damage(c, spellLib, 10).character;
  assert.equal(hp(c), 0);
  for (let i = 0; i < 3; i++) c = P.deathSaveRoll(c, spellLib, 15).character;
  assert.equal(c.play.stable, true);
  c = P.damage(c, spellLib, 1).character;
  assert.equal(c.play.stable, false);
  assert.equal(c.play.deathSaves.fail, 1);
  c = P.damage(c, spellLib, 1, { crit: true }).character;
  assert.equal(c.play.dead, true);
  c = P.setHp(c, spellLib, 5).character;
  assert.equal(c.play.dead, false);
  assert.equal(hp(c), 5);
});

test('exhaustion 6 is death; lowering it again undoes that death', () => {
  let c = P.setExhaustion(make(['Singer']), 6).character;
  assert.equal(c.play.dead, true);
  assert.equal(P.setExhaustion(c, 5).character.play.dead, false);
});

test('item spells with a single use are cast from the item, never with slots; class spells use slots', () => {
  let c = make(['Singer', 'Singer', 'Singer']);
  c.inventory = [{ id: 'i1', name: 'Lute of Glow', qty: 1, equipped: true }];
  c.spells = [
    { name: 'Glow Ward', from: 'Lute of Glow', origin: 'item', prepared: true, always: true, single: { reset: 'long', used: false } },
    { name: 'Quick Note', from: 'Singer', prepared: true },
  ];
  const r1 = P.castSpell(c, spellLib, 0, { slot: 2 });
  assert.equal(r1.events[0].type, 'blocked', 'no slot casting for an item spell');
  const r2 = P.castSpell(c, spellLib, 0, { single: true });
  assert.equal(r2.events.at(-1).type, 'cast');
  assert.equal(r2.character.spells[0].single.used, true);
  assert.equal(P.castSpell(r2.character, spellLib, 0, { single: true }).events[0].type, 'blocked', 'used up until a long rest');
  assert.equal(P.castSpell(c, spellLib, 1, { slot: 1 }).events.at(-1).type, 'cast');
});

test('Adv / Disadv stays on until changed or End battle; New turn switches off turn-long modes only', () => {
  let c = make(['Singer']);
  c = P.setRollMode(c, P.nextRollMode(null)).character;
  assert.equal(c.play.rollMode, 'adv');
  assert.equal(P.nextRollMode('adv'), 'dis');
  assert.equal(P.nextRollMode('dis'), null);
  c.play.activeModes = ['a', 'b'];
  const t = P.newTurn(c, ['a']);
  assert.deepEqual(t.character.play.activeModes, ['b']);
  assert.deepEqual(t.events[0].ended, ['a']);
  const e = P.endBattle(t.character).character;
  assert.equal(e.play.rollMode, null);
  assert.deepEqual(e.play.activeModes, []);
  assert.equal(P.setInitAdv(c, true).character.play.initAdv, true);
});

import { canRitual } from '../lib/spells.js';
test('ritual casting: prepared spells only, except a Wizard spellbook and Ritual Caster', () => {
  const d = { classes: [{ cls: 'Bard', level: 5 }] };
  assert.equal(canRitual({}, d, { ritual: true, level: 1, prepared: true, from: 'Bard' }), true);
  assert.equal(canRitual({}, d, { ritual: true, level: 1, prepared: false, from: 'Bard' }), false);
  assert.equal(canRitual({}, d, { ritual: false, level: 1, prepared: true, from: 'Bard' }), false);
  assert.equal(canRitual({}, { classes: [{ cls: 'Wizard', level: 3 }] }, { ritual: true, level: 1, prepared: false, from: 'Wizard' }), true);
  assert.equal(canRitual({}, d, { ritual: true, level: 1, prepared: false, from: 'Ritual Caster' }), true);
  assert.equal(canRitual({}, d, { ritual: true, level: 1, always: true, from: 'Bard' }), true);
});
test('ritual casting: not from a magic item', () => {
  const d = { classes: [{ cls: 'Bard', level: 5 }] };
  assert.equal(canRitual({}, d, { ritual: true, level: 1, prepared: true, always: true, origin: 'item', from: 'Cittern' }), false);
  assert.equal(canRitual({ inventory: [{ name: 'Wand of Detection' }] }, d, { ritual: true, level: 1, prepared: true, from: 'Wand of Detection' }), false);
});

test('Max HP change: ends on a long rest by default, or a short rest, the end of a fight, or never; old ones stay', () => {
  let c = newCharacter({ name: 'H' }); c = addLevel(c, lib, 'Fighter').character;
  const base = derive(c, lib).hpMax;
  let r = P.setMaxHpAdjust(c, 10).character;
  assert.equal(r.adjust.hpMaxReset, 'long');
  assert.equal(derive(P.setMaxHpAdjust(c, 20).character, lib).hpMax - derive(r, lib).hpMax, 10);
  assert.equal(P.shortRest(r, lib).character.adjust.hpMax, 10);           // a short rest leaves a long-rest change
  const lr = P.longRest(r, lib);
  assert.equal(lr.character.adjust.hpMax, undefined);
  assert.equal(lr.character.play.hp, derive(lr.character, lib).hpMax);    // HP fills to the maximum without it
  assert.ok(base > 0);
  assert.ok(lr.events[0].changes.some((x) => /Max HP \+10 ended/.test(x)));
  assert.equal(P.shortRest(P.setMaxHpAdjust(c, 5, 'short').character, lib).character.adjust.hpMax, undefined);
  assert.equal(P.endBattle(P.setMaxHpAdjust(c, -3, 'battle').character).character.adjust.hpMax, undefined);
  assert.equal(P.longRest(P.setMaxHpAdjust(c, 4, 'never').character, lib).character.adjust.hpMax, 4);
  const old = { ...c, adjust: { hpMax: 7 } };                              // from the old sheet: no end set
  assert.equal(P.longRest(old, lib).character.adjust.hpMax, 7);
  assert.equal(P.setMaxHpAdjust(r, 0).character.adjust.hpMax, undefined);
});

test('dawn charges: a roll comes back by the roll (asked for), a number by that much, otherwise all', () => {
  let c = newCharacter({ name: 'D' }); c = addLevel(c, lib, 'Fighter').character;
  const tk = (key, note) => ({ key, label: `${key}: charges`, type: 'boxes', max: 4, reset: 'dawn', note });
  c = { ...c, trackers: [tk('horn', 'regains 1d4 at dawn'), tk('ring', 'regains 2 at dawn'), tk('cape', '')], play: { ...(c.play || {}), trackerUsed: { horn: 3, ring: 3, cape: 3 } } };
  const r = P.longRest(c, lib);
  assert.equal(r.character.play.trackerUsed.horn, 3);              // not filled: the player rolls
  assert.equal(r.character.play.trackerUsed.ring, 1);              // 2 back
  assert.equal(r.character.play.trackerUsed.cape, undefined);      // nothing said: all back
  const rr = r.events.find((e) => e.type === 'regainRoll');
  assert.deepEqual(rr.rolls.map((x) => [x.key, x.dice, x.used]), [['horn', '1d4', 3]]);
  assert.ok(r.events[0].changes.some((x) => /horn: roll 1d4/.test(x)));
});

test('reminders: "the target drops to 0 Hit Points" is not about you; "you are reduced to 0" is', async () => {
  const R = await import('../lib/reminders.js');
  assert.deepEqual(R.hintsFrom('If the target drops to 0 Hit Points before this spell ends, you can take a Bonus Action to move the mark to a new creature you can see within range.').map((x) => x.when), []);
  assert.deepEqual(R.hintsFrom('When you are reduced to 0 Hit Points but not killed outright, you can drop to 1 Hit Point instead.').map((x) => x.when), ['down']);
});


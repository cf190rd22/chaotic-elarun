/* Play actions: damage, healing, temporary HP, death saves, casting, slots, trackers, hit dice,
   rests, conditions and exhaustion. Each takes a character and returns { character, events }
   without changing the one passed in. `events` tells the screen what to show (a concentration
   save, dropping to 0 HP, a rest summary...). Rules are the 2024 Player's Handbook.

   Fixes compared with the old sheet:
   - damage absorbed by Temporary HP still calls for a concentration save, and the DC uses the full damage;
   - the concentration DC is capped at 30; dropping to 0 HP ends concentration;
   - damage at 0 HP adds death save failures (two for a critical hit); massive damage kills outright;
   - a long rest restores HP to the real maximum (the old sheet used the base HP before item bonuses);
   - "manual" trackers are not refilled by rests; hit dice can be spent to heal on a short rest;
   - Pact Magic slots come back on a short rest without touching other slots;
   - exhaustion also reduces speed (handled in engine.js). */
import { releaseHold } from './hold.js';
import { fold } from './text.js';
import { derive, resolve } from './engine.js';
import { restCompanions } from './companions.js';
import { castsWithSlots, withItemRule, freeTrackerKey } from './spells.js';
import { featuresUpTo } from './library.js';
import { magicInfo } from './equipment.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const play = (c) => { c.play = c.play || {}; return c.play; };
const now = () => new Date().toISOString();
/** Record when a play field last changed (used to merge play state between devices). */
const stamp = (c, ...fields) => { c.stamps = c.stamps || {}; const t = now(); for (const f of fields) c.stamps[f] = t; };

/** Current HP, defaulting to the maximum for a character that has never been damaged. */
export function currentHp(c, d) { const hp = (c.play || {}).hp; return hp === null || hp === undefined ? d.hpMax : Math.min(hp, d.hpMax); }

/* ---------- hit points ---------- */

export function damage(c, lib, amount, { crit = false } = {}) {
  const n = Math.max(0, Math.floor(+amount || 0));
  const next = clone(c), p = play(next), d = derive(c, lib), events = [];
  if (!n) return { character: c, events };
  const hpBefore = currentHp(c, d);
  let rest = n;
  // A ward (Arcane Ward) takes the damage instead, until it's at 0 Hit Points; you take what's left.
  for (const w of d.trackers.filter((t) => t.type === 'ward' && t.active && t.up && t.left > 0)) {
    if (!rest) break;
    const a = Math.min(w.left, rest); rest -= a;
    p.trackerUsed = { ...(p.trackerUsed || {}), [w.key]: w.used + a };
    events.push({ type: 'ward', label: w.label, absorbed: a, left: w.left - a, max: w.max });
    stamp(next, 'trackerUsed');
  }
  if (!rest) return { character: next, events };   // all on the ward: you take no damage, so no Concentration save
  const taken = rest;   // what gets past the ward: Temporary HP take it, but it's still damage you take
  const temp = +p.temp || 0;
  if (temp > 0) { const a = Math.min(temp, rest); p.temp = temp - a; rest -= a; }

  if (hpBefore === 0) {
    p.stable = false;   // damage while stable starts the death saves again
    // Already at 0: damage is a death save failure (two on a critical hit), or death if it is massive.
    if (rest >= d.hpMax) { p.dead = true; events.push({ type: 'dead', reason: 'massive damage' }); }
    else if (rest > 0) addFail(p, crit ? 2 : 1, events);
  } else {
    const after = hpBefore - rest;
    if (after <= 0) {
      p.hp = 0; p.stable = false; p.deathSaves = { pass: 0, fail: 0 };   // fresh death saves each time you drop
      if (-after >= d.hpMax) { p.dead = true; events.push({ type: 'dead', reason: 'massive damage' }); }
      else events.push({ type: 'down' });
      if (p.concentration) { events.push({ type: 'concentrationEnded', spell: p.concentration.spell, reason: 'dropped to 0 HP' }); p.concentration = null; }
    } else p.hp = after;
  }
  // Any damage while concentrating calls for a Constitution save, even if Temporary HP took it.
  if (p.concentration && !p.dead) events.push({ type: 'concentrationSave', spell: p.concentration.spell, damage: taken, dc: Math.min(30, Math.max(10, Math.floor(taken / 2))), bonus: d.concBonus ?? d.saves.CON.bonus, x: d.concAd || null });
  stamp(next, 'hp', 'temp', 'deathSaves', 'concentration', 'dead');
  return { character: next, events };
}

function addFail(p, k, events) {
  p.deathSaves = p.deathSaves || { pass: 0, fail: 0 };
  p.deathSaves.fail = Math.min(3, (+p.deathSaves.fail || 0) + k);
  events.push({ type: 'deathSave', result: 'fail', count: k });
  if (p.deathSaves.fail >= 3) { p.dead = true; events.push({ type: 'dead', reason: 'three failed death saves' }); }
}

export function heal(c, lib, amount) {
  const n = Math.max(0, Math.floor(+amount || 0));
  if (!n) return { character: c, events: [] };
  const next = clone(c), p = play(next), d = derive(c, lib), events = [];
  if (p.dead) return { character: c, events: [{ type: 'blocked', reason: 'dead' }] };
  const before = currentHp(c, d);
  p.hp = Math.min(d.hpMax, before + n);
  if (before === 0) { p.deathSaves = { pass: 0, fail: 0 }; p.stable = false; events.push({ type: 'revived' }); }
  stamp(next, 'hp', 'deathSaves');
  return { character: next, events };
}

/** Temporary HP don't stack: keep the higher amount unless `replace` is set. */
export function setTempHp(c, amount, { replace = false } = {}) {
  const next = clone(c), p = play(next);
  const n = Math.max(0, Math.floor(+amount || 0));
  p.temp = replace ? n : Math.max(+p.temp || 0, n);
  stamp(next, 'temp');
  return { character: next, events: [] };
}

export function setHp(c, lib, value) {
  const next = clone(c), p = play(next), d = derive(c, lib);
  p.hp = Math.max(0, Math.min(d.hpMax, Math.floor(+value || 0)));
  if (p.hp > 0) { p.deathSaves = { pass: 0, fail: 0 }; p.stable = false; p.dead = false; }
  stamp(next, 'hp', 'deathSaves');
  return { character: next, events: [] };
}

/** Back from death or 0 HP (Revivify, Raise Dead, a DM's ruling): not Dead, death saves cleared, `hp` HP (at least 1). */
export function revive(c, lib, hp = 1) {
  const next = clone(c), p = play(next), d = derive(c, lib);
  if (+p.exhaustion >= 6) p.exhaustion = 5;
  p.dead = false; delete p.deadReason; p.stable = false;
  p.deathSaves = { pass: 0, fail: 0 };
  p.hp = Math.max(1, Math.min(d.hpMax, Math.floor(+hp || 1)));
  stamp(next, 'hp', 'deathSaves', 'dead', 'exhaustion');
  return { character: next, events: [{ type: 'revivedSpell', hp: p.hp }] };
}

/** Record a death save from a d20 roll: 20 regains 1 HP, 1 counts as two failures, 10+ succeeds. */
export function deathSaveRoll(c, lib, roll) {
  const next = clone(c), p = play(next), events = [];
  p.deathSaves = p.deathSaves || { pass: 0, fail: 0 };
  const r = Math.floor(+roll);
  if (r === 20) { p.hp = 1; p.deathSaves = { pass: 0, fail: 0 }; events.push({ type: 'revived', reason: 'natural 20' }); }
  else if (r === 1) addFail(p, 2, events);
  else if (r >= 10) {
    p.deathSaves.pass = Math.min(3, (+p.deathSaves.pass || 0) + 1);
    events.push({ type: 'deathSave', result: 'pass', count: 1 });
    if (p.deathSaves.pass >= 3) { p.stable = true; p.deathSaves = { pass: 0, fail: 0 }; events.push({ type: 'stable' }); }
  } else addFail(p, 1, events);
  stamp(next, 'hp', 'deathSaves');
  return { character: next, events };
}

/** Tick or untick a death save box by hand. */
export function setDeathSaves(c, pass, fail) {
  const next = clone(c), p = play(next);
  p.deathSaves = { pass: Math.max(0, Math.min(3, +pass || 0)), fail: Math.max(0, Math.min(3, +fail || 0)) };
  p.dead = p.deathSaves.fail >= 3 || (p.deadReason === 'Exhaustion 6' && p.dead);
  if (!p.dead) delete p.deadReason;
  stamp(next, 'deathSaves', 'dead');
  return { character: next, events: [] };
}

/* ---------- spells ---------- */

/** Spell level from a database entry ("Cantrip" -> 0). */
export function spellLevel(entry) {
  const v = String(entry?.fields?.Level ?? entry?.level ?? '');
  if (/cantrip|^0$/i.test(v)) return 0;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : 0;
}
export const isConcentration = (entry) => /yes|true/i.test(String(entry?.fields?.Concentration ?? '')) || /concentration/i.test(String(entry?.fields?.Duration ?? entry?.duration ?? ''));
/**
 * Whether a Ritual-tagged spell can be cast as a ritual (no slot, 10 minutes longer). The 2024 rule in the
 * database: "If you have a spell prepared that has the Ritual tag, you can cast that spell as a Ritual."
 * So any caster can, but only spells they have prepared, plus the exceptions that skip preparing:
 * a Wizard's spellbook (Ritual Adept), Ritual Caster spells and a Pact of the Tome book. A spell cast
 * from a magic item isn't one you have prepared, so it can't be cast as a ritual.
 */
export function canRitual(c, d, s) {
  if (!s || !s.ritual || s.level === 0) return false;
  const from = fold(s.from || '');
  const book = /^(spellbook|spell book|book of shadows|book of ancient secrets)$/.test(from.trim());   // the class's own book, not a magic item
  const fromItem = !book && (s.origin === 'item' || from.trim() === 'item' || (c?.inventory || []).some((it) => fold(it.name).trim() === from.trim()));
  if (book) return true;
  if (fromItem) return false;
  if (s.prepared || s.always) return true;
  if (/ritual caster|pact of the tome|book of shadows|book of ancient secrets/.test(from)) return true;
  return !!((d?.classes || []).some((k) => fold(k.cls) === 'wizard') && from.trim() === 'wizard');
}
export const isRitual = (entry) => /yes|true/i.test(String(entry?.fields?.Ritual ?? '')) || /ritual/i.test(String(entry?.fields?.['Casting Time'] ?? ''));

/** Slots still available: { regular: [left per level], pact: { left, level } | null }. */
export function slotsLeft(c, d) {
  const used = (c.play || {}).slotsUsed || {};
  return {
    regular: d.slots.map((n, i) => Math.max(0, n - (+used[i + 1] || 0))),
    pact: d.pact ? { left: Math.max(0, d.pact.count - (+(c.play || {}).pactUsed || 0)), level: d.pact.level, count: d.pact.count } : null,
  };
}

/**
 * Cast a spell from the character's list (index into c.spells).
 * how: { slot: n } | { pact: true } | { free: true } | { single: true } | { ritual: true } | {} for cantrips.
 */
/** The tracker a spell's point cost comes from ("Focus Points"): matched by its words, singular or plural. */
export function costTracker(d, cost) {
  if (!cost) return null;
  const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/\s*:.*$/, '').replace(/\b(points?|dice|die|uses?)$/, '').trim().replace(/s$/, '');
  const w = norm(cost.label);
  return (d.trackers || []).find((t) => t.active && norm(t.label) === w) || (d.trackers || []).find((t) => t.active && (t.nick && norm(t.nick) === w)) || null;
}
export function castSpell(c, lib, index, how = {}) {
  const raw = (c.spells || [])[index];
  if (!raw) return { character: c, events: [{ type: 'blocked', reason: 'no such spell' }] };
  const sp = withItemRule(c, lib, raw);   // what its item's text says: fixed level, charges, once per dawn
  // A spell cast from an item works only while the item is attuned (when it needs attunement) or equipped.
  if (sp.itemOff) return { character: c, events: [{ type: 'blocked', reason: sp.itemOff }] };
  const entry = resolve(c, lib, 'spell', sp.name).entry || sp.data || null;
  const lvl = spellLevel(entry || sp);
  const d = derive(c, lib), left = slotsLeft(c, d);
  const next = clone(c), p = play(next), events = [];
  let castAt = lvl;
  if (lvl > 0) {
    if (how.ritual && sp.single) return { character: c, events: [{ type: 'blocked', reason: 'a single-use spell: only its single use' }] };
    if (how.ritual && sp.grant === 'ritual') {
      // A feature lets you cast it as a ritual: no need to have it prepared from a class.
    } else if (sp.grant === 'ritual') {
      return { character: c, events: [{ type: 'blocked', reason: 'only as a ritual' }] };
    } else if (how.atWill || (sp.grant === 'atWill' && !how.slot && !how.pact)) {
      // A feature casts it without a spell slot.
    } else if (how.ritual) {
      if (!isRitual(entry)) return { character: c, events: [{ type: 'blocked', reason: 'not a ritual' }] };
      if (!canRitual(c, d, { ...sp, level: lvl, ritual: true })) return { character: c, events: [{ type: 'blocked', reason: 'only a prepared spell can be cast as a ritual' }] };
    } else if (how.cost || (sp.cost && !castsWithSlots(c, d, { ...sp, level: lvl }))) {
      const tr = costTracker(d, sp.cost);
      if (!tr || tr.left < (sp.cost?.n || 1)) return { character: c, events: [{ type: 'blocked', reason: `not enough ${sp.cost?.label || 'points'}` }] };
      p.trackerUsed = { ...(p.trackerUsed || {}), [tr.key]: (+(p.trackerUsed || {})[tr.key] || 0) + (sp.cost.n || 1) };
      stamp(next, 'trackerUsed');
    } else if (how.free) {
      const s = next.spells[index];
      const fk = freeTrackerKey(c, lib, s), ftr = fk && d.trackers.find((t) => t.key === fk && t.active);
      if (ftr) {
        // Its free casts come out of the trait's tracker (Forest Gnome: Proficiency Bonus times per Long Rest).
        if (ftr.left <= 0) return { character: c, events: [{ type: 'blocked', reason: 'no free casting left' }] };
        p.trackerUsed = { ...(p.trackerUsed || {}), [fk]: (+(p.trackerUsed || {})[fk] || 0) + 1 };
        stamp(next, 'trackerUsed');
      } else {
        if (!s.free || !usesLeft(s.free)) return { character: c, events: [{ type: 'blocked', reason: 'no free casting left' }] };
        spendUse(s.free);
      }
    } else if (how.single) {
      const s = next.spells[index];
      if (!s.single && sp.single?.auto) s.single = { reset: sp.single.reset, used: false };   // its item's once per dawn, stored from its first cast
      if (!s.single || !usesLeft(s.single)) return { character: c, events: [{ type: 'blocked', reason: 'already used' }] };
      spendUse(s.single);
    } else if (sp.single) {
      return { character: c, events: [{ type: 'blocked', reason: 'a single-use spell: only its single use, never a spell slot' }] };
    } else if (how.item && !castsWithSlots(c, d, { ...sp, level: lvl })) {
      // Cast from its item on its charges alone (spent below).
    } else if (sp.free && usesLeft(sp.free)) {
      return { character: c, events: [{ type: 'blocked', reason: 'use its free cast first' }] };
    } else if (!castsWithSlots(c, d, { ...sp, level: lvl })) {
      return { character: c, events: [{ type: 'blocked', reason: sp.single ? 'only its single use (from the item)' : 'cast from its item, not with spell slots' }] };
    } else if (how.pact) {
      if (!left.pact || left.pact.left < 1 || left.pact.level < lvl) return { character: c, events: [{ type: 'blocked', reason: 'no Pact Magic slot' }] };
      p.pactUsed = (+p.pactUsed || 0) + 1; castAt = left.pact.level;
    } else {
      const at = Math.max(lvl, +how.slot || lvl);
      if (!(left.regular[at - 1] > 0)) return { character: c, events: [{ type: 'blocked', reason: `no level ${at} slot left` }] };
      p.slotsUsed = p.slotsUsed || {}; p.slotsUsed[at] = (+p.slotsUsed[at] || 0) + 1; castAt = at;
    }
  }
  if (lvl > 0 && sp.fixedLevel && !how.slot && !how.pact && !how.ritual) castAt = sp.fixedLevel;   // the level its item casts it at: never upcast
  // You chose the level, and it costs that many of its item's charges (Staff of Healing, Wand of Fireballs).
  let lvCharge = null;
  if (lvl > 0 && sp.itemLevels && how.item) {
    lvCharge = sp.itemLevels.find((x) => x.level === +how.at) || sp.itemLevels[0];
    castAt = lvCharge.level;
    const r = sp.itemRule, tr = r?.key && d.trackers.find((t) => t.key === r.key);
    if (!tr) return { character: c, events: [{ type: 'blocked', reason: 'its charges tracker is gone' }] };
    if (tr.left < lvCharge.n) return { character: c, events: [{ type: 'blocked', reason: `not enough ${tr.label} (${tr.left} left, needs ${lvCharge.n})` }] };
    p.trackerUsed = { ...(p.trackerUsed || {}), [tr.key]: (+(p.trackerUsed || {})[tr.key] || 0) + lvCharge.n };
    stamp(next, 'trackerUsed');
  }
  // Also spends a tracker (an item's charges, say) on top of its own use: blocked when there aren't enough.
  if (lvl > 0 && sp.charge?.key && !lvCharge && !how.ritual && !how.slot && !how.pact) {
    const tr = d.trackers.find((t) => t.key === sp.charge.key), n = Math.max(1, +sp.charge.n || 1);
    if (!tr) return { character: c, events: [{ type: 'blocked', reason: 'its tracker is gone: check the spell’s Edit' }] };
    if (tr.left < n) return { character: c, events: [{ type: 'blocked', reason: `not enough ${tr.label} (${tr.left} left, needs ${n})` }] };
    p.trackerUsed = { ...(p.trackerUsed || {}), [tr.key]: (+(p.trackerUsed || {})[tr.key] || 0) + n };
    stamp(next, 'trackerUsed');
  }
  if (isConcentration(entry || sp)) {
    if (p.concentration && p.concentration.spell !== sp.name) events.push({ type: 'concentrationEnded', spell: p.concentration.spell, reason: 'cast ' + sp.name });
    p.concentration = { spell: sp.name, level: castAt, at: now() };
  }
  events.push({ type: 'cast', spell: sp.name, level: castAt, ritual: !!how.ritual });
  stamp(next, 'slotsUsed', 'pactUsed', 'concentration', 'spells');
  return { character: next, events };
}

/** Tick or untick slot boxes by hand. level: 1-9, or 'pact'. */
export function setSlotsUsed(c, lib, level, used) {
  const next = clone(c), p = play(next), d = derive(c, lib);
  if (level === 'pact') p.pactUsed = Math.max(0, Math.min(d.pact ? d.pact.count : 0, +used || 0));
  else { p.slotsUsed = p.slotsUsed || {}; p.slotsUsed[level] = Math.max(0, Math.min(d.slots[level - 1] || 0, +used || 0)); }
  stamp(next, 'slotsUsed', 'pactUsed');
  return { character: next, events: [] };
}

export function setConcentration(c, spell, level = null) {
  const next = clone(c), p = play(next);
  p.concentration = spell ? { spell, level, at: now() } : null;
  stamp(next, 'concentration');
  return { character: next, events: [] };
}

/* ---------- trackers and hit dice ---------- */

/** Use (delta > 0) or restore (delta < 0) uses of a tracker. */
export function useTracker(c, lib, key, delta = 1) {
  const d = derive(c, lib), t = d.trackers.find((x) => x.key === key);
  if (!t) return { character: c, events: [{ type: 'blocked', reason: 'no such tracker' }] };
  if (t.type === 'ward' && !t.up) return { character: c, events: [{ type: 'blocked', reason: `${t.label}: not raised yet` }] };
  if (delta > 0 && t.left < delta) return { character: c, events: [{ type: 'blocked', reason: `${t.label}: none left` }] };
  if (t.type === 'dice') {
    // One die used: the first not used yet; back: the last one used.
    const next = clone(c), p = play(next), rolls = (p.trackerRolls || {})[key] || [];
    for (let k = 0; k < Math.abs(delta); k++) {
      const i = delta > 0 ? rolls.findIndex((r) => !r.used) : rolls.map((r) => r.used).lastIndexOf(true);
      if (i >= 0) rolls[i].used = delta > 0;
    }
    stamp(next, 'trackerRolls');
    return { character: next, events: [] };
  }
  const next = clone(c), p = play(next);
  p.trackerUsed = p.trackerUsed || {};
  p.trackerUsed[key] = Math.max(0, Math.min(t.max, (+p.trackerUsed[key] || 0) + delta));
  stamp(next, 'trackerUsed');
  return { character: next, events: [] };
}

/** Hit dice left by die size: { 8: { total, left } }. */
/** Dice rolled and recorded for a tracker (Portent): values in order, none used yet. */
export function recordDice(c, key, values) {
  const next = clone(c), p = play(next);
  p.trackerRolls = { ...(p.trackerRolls || {}), [key]: values.map((v) => ({ v: Math.max(1, Math.floor(+v) || 1), used: false })) };
  stamp(next, 'trackerRolls');
  return { character: next, events: [] };
}
/** One recorded die marked used (or back). */
export function useDie(c, key, i, used = true) {
  const next = clone(c), p = play(next), r = ((p.trackerRolls || {})[key] || [])[i];
  if (!r) return { character: c, events: [] };
  r.used = !!used; stamp(next, 'trackerRolls');
  return { character: next, events: [] };
}
/** The ward raised (Arcane Ward): at its full Hit Points, until a Long Rest. Once a Long Rest. */
export function raiseWard(c, lib, key) {
  const t = derive(c, lib).trackers.find((x) => x.key === key);
  if (!t) return { character: c, events: [] };
  if (t.up) return { character: c, events: [{ type: 'blocked', reason: `${t.label} is already up: it comes again after a Long Rest` }] };
  const next = clone(c), p = play(next);
  p.wardUp = { ...(p.wardUp || {}), [key]: true };
  p.trackerUsed = { ...(p.trackerUsed || {}) }; delete p.trackerUsed[key];
  stamp(next, 'wardUp', 'trackerUsed');
  return { character: next, events: [{ type: 'ward', label: t.label, left: t.max, max: t.max, raised: true }] };
}
/** The ward takes damage (n > 0) or regains Hit Points (n < 0), within 0 and its maximum. */
export function wardChange(c, lib, key, n) {
  const t = derive(c, lib).trackers.find((x) => x.key === key);
  if (!t || !t.up) return { character: c, events: [{ type: 'blocked', reason: `${t?.label || 'The ward'}: not raised yet` }] };
  const next = clone(c), p = play(next);
  const used = Math.max(0, Math.min(t.max, t.used + Math.floor(+n || 0)));
  p.trackerUsed = { ...(p.trackerUsed || {}), [key]: used };
  stamp(next, 'trackerUsed');
  return { character: next, events: [{ type: 'ward', label: t.label, left: t.max - used, max: t.max }] };
}

export function hitDiceLeft(c, d) {
  const used = (c.play || {}).hitDiceUsed || {};
  return Object.fromEntries(Object.entries(d.hitDice).map(([die, total]) => [die, { total, left: Math.max(0, total - (+used[die] || 0)) }]));
}

/** Spend one hit die and heal: the roll plus the Constitution modifier (never less than 0). */
export function spendHitDie(c, lib, die, roll) {
  const d = derive(c, lib), left = hitDiceLeft(c, d)[die];
  if (!left || left.left < 1) return { character: c, events: [{ type: 'blocked', reason: `no d${die} left` }] };
  const r = Math.max(1, Math.min(+die, Math.floor(+roll || 1)));
  const healed = Math.max(0, r + d.mods.CON);
  const next = clone(c), p = play(next);
  p.hitDiceUsed = p.hitDiceUsed || {};
  p.hitDiceUsed[die] = (+p.hitDiceUsed[die] || 0) + 1;
  const res = heal(next, lib, healed);
  stamp(res.character, 'hitDiceUsed');
  return { character: res.character, events: [{ type: 'hitDie', die: +die, roll: r, healed }, ...res.events] };
}

/** Tick or untick hit dice by hand. */
export function setHitDiceUsed(c, lib, die, used) {
  const d = derive(c, lib), next = clone(c), p = play(next);
  p.hitDiceUsed = p.hitDiceUsed || {};
  p.hitDiceUsed[die] = Math.max(0, Math.min(+d.hitDice[die] || 0, +used || 0));
  stamp(next, 'hitDiceUsed');
  return { character: next, events: [] };
}

/* ---------- rests ---------- */

const resetsOn = (reset, rest) => {
  const r = String(reset || '').toLowerCase();
  if (!r || r === 'manual') return false;
  if (rest === 'short') return /short/.test(r);
  return /short|long|dawn|dusk|day/.test(r);
};

/** How much an item's charges come back at dawn ("regains 1d4 expended charges daily at dawn"): '1d4', '3', 'all'
 *  or null when nothing says (then it all comes back, as before). From the tracker's note, else the item's text. */
export function regainOf(t, c, lib) {
  const m = /regains?\s+(.+?)\s+at\s+/i.exec(t.note || '');
  if (m) return m[1].replace(/\s+/g, '');
  if (!t.item || !lib) return null;
  const it = (c.inventory || []).find((x) => x.id === t.item);
  const e = it && (lib.find('item', it.entry || it.name) || (it.base ? null : null));
  const r = e ? magicInfo(e)?.charges?.regain : null;
  return r ? String(r).replace(/\s+/g, '') : null;
}

/** A spell's free or single uses: { reset, used, n?, usedN? }. n uses (default 1); used is true once all are spent. */
export const usesMax = (u) => Math.max(1, Math.floor(+u?.n || 1));
export const usesSpent = (u) => (u ? Math.min(usesMax(u), u.usedN != null ? Math.max(0, +u.usedN || 0) : u.used ? usesMax(u) : 0) : 0);
export const usesLeft = (u) => (u ? usesMax(u) - usesSpent(u) : 0);
function spendUse(u) { const n = usesSpent(u) + 1; if (usesMax(u) > 1) u.usedN = n; u.used = n >= usesMax(u); }
function resetSpellUses(next, rest, changes) {
  for (const s of next.spells || []) {
    for (const k of ['free', 'single']) {
      const u = s[k];
      if (u && usesSpent(u) > 0 && (rest === 'long' || /short/.test(u.reset || ''))) { u.used = false; if (u.usedN != null) u.usedN = 0; changes.push(`${s.name}: ${k === 'free' ? `free cast${usesMax(u) > 1 ? 's' : 'ing'}` : `use${usesMax(u) > 1 ? 's' : ''}`} back`); }
    }
  }
}

/** Short rest: trackers that reset on a short rest, Pact Magic slots, short-rest spell uses. Hit dice are spent separately. */
export function shortRest(c, lib, { endConcentration = false } = {}) {
  const d = derive(c, lib), next = clone(c), p = play(next), changes = [], rolls = [];
  for (const t of d.trackers) {
    const used = +(p.trackerUsed || {})[t.key] || 0;
    // Charges that build up and are lost on a rest (Scarlet Scourge): emptied, never refilled.
    if (t.buildUp) { if (t.emptyOn === 'short' && used < t.max) { p.trackerUsed = { ...(p.trackerUsed || {}), [t.key]: t.max }; changes.push(`${t.label}: all lost`); } continue; }
    if (t.type === 'ward') continue;   // lasts until a Long Rest
    if (t.type === 'dice') { if (t.reset === 'short') { p.trackerRolls = { ...(p.trackerRolls || {}), [t.key]: [] }; changes.push(`${t.label}: roll ${t.max}${t.die} again and record them`); rolls.push({ key: t.key, label: t.label, n: t.max, die: t.die }); } continue; }
    if (!used) continue;
    // "short1": one use back on a short rest, all on a long rest (Second Wind, Rage in the 2024 rules).
    if (t.reset === 'short1') { p.trackerUsed[t.key] = used - 1; changes.push(`${t.label}: one use back (${t.max - used + 1} of ${t.max})`); }
    else if (resetsOn(t.reset, 'short')) { delete p.trackerUsed[t.key]; changes.push(`${t.label} back to ${t.max}`); }
  }
  if (+p.pactUsed) { p.pactUsed = 0; changes.push('Pact Magic slots back'); }
  endHpMax(next, 'short', changes);
  resetSpellUses(next, 'short', changes);
  if (endConcentration && p.concentration) { changes.push(`Stopped concentrating on ${p.concentration.spell}`); p.concentration = null; }
  stamp(next, 'trackerUsed', 'pactUsed', 'spells', 'concentration', 'companions', ...(rolls.length ? ['trackerRolls'] : []));
  return { character: restCompanions(next, lib, 'short'), events: [{ type: 'rest', rest: 'short', changes, notes: (c.restNotes || {}).short || '' }, ...(rolls.length ? [{ type: 'diceRoll', rolls }] : [])] };
}

/** Long rest: HP to maximum, Temporary HP gone, all slots and hit dice back, trackers (not manual ones) refilled,
    one level of Exhaustion removed, temporary adjustments and conditions other than Exhaustion cleared. */
export function longRest(c, lib, { endConcentration = true } = {}) {
  // Changes from a sheet or library update that were held (lib/hold.js) come in now.
  const wasHeld = c.play?.held || null;
  const next = clone(releaseHold(c)), p = play(next), changes = [];
  if (p.dead) return { character: c, events: [{ type: 'blocked', reason: 'dead' }] };
  if (wasHeld) changes.push('Updates to your maximums now apply');
  // 2024: a Long Rest only gives its benefits if you start it with at least 1 Hit Point.
  if (currentHp(c, derive(c, lib)) < 1) return { character: c, events: [{ type: 'blocked', reason: 'needs at least 1 HP to benefit from a Long Rest' }] };
  const exhBefore = +p.exhaustion || 0;
  p.exhaustion = Math.max(0, exhBefore - 1);
  if (exhBefore) changes.push(`Exhaustion ${exhBefore} → ${p.exhaustion}`);
  p.tempAdjust = {};
  endHpMax(next, 'long', changes);   // before the new maximum is worked out, so HP fills to it
  p.spellSwaps = {};   // "Whenever you finish a Long Rest, you can replace one spell": a fresh count
  const d = derive(next, lib);
  if (currentHp(c, d) < d.hpMax) changes.push(`HP ${currentHp(c, d)} → ${d.hpMax}`);
  p.hp = d.hpMax;
  if (+p.temp) changes.push('Temporary HP gone');
  p.temp = 0;
  p.deathSaves = { pass: 0, fail: 0 }; p.stable = false;
  if (Object.values(p.slotsUsed || {}).some(Boolean) || +p.pactUsed) changes.push('All spell slots back');
  p.slotsUsed = {}; p.pactUsed = 0;
  if (Object.values(p.hitDiceUsed || {}).some(Boolean)) changes.push('All hit dice back');
  p.hitDiceUsed = {};
  // Dawn charges that come back by a roll ("regains 1d4"): not filled; the player rolls (events: regainRoll).
  // A set number comes back by that much; "all" or nothing said: all of them.
  const rolls = [], dice = [];
  for (const t of d.trackers) {
    const used = +(p.trackerUsed || {})[t.key] || 0;
    // Recorded dice (Portent): any not used are lost; the player rolls and records new ones (event diceRoll).
    if (t.type === 'dice') { if (resetsOn(t.reset, 'long')) { p.trackerRolls = { ...(p.trackerRolls || {}), [t.key]: [] }; if (t.active) { dice.push({ key: t.key, label: t.label, n: t.max, die: t.die }); changes.push(`${t.label}: roll ${t.max}${t.die} and record them`); } } continue; }
    // A ward (Arcane Ward) ends; it can be raised again.
    if (t.type === 'ward') { if (t.up) changes.push(`${t.label} ends: raise it again with an Abjuration spell`); p.wardUp = { ...(p.wardUp || {}) }; delete p.wardUp[t.key]; delete p.trackerUsed?.[t.key]; continue; }
    if (t.buildUp) { if (t.emptyOn && used < t.max) { p.trackerUsed = { ...(p.trackerUsed || {}), [t.key]: t.max }; changes.push(`${t.label}: all lost`); } continue; }
    if (!resetsOn(t.reset, 'long') || !used) continue;
    const rg = /dawn|dusk|midday/i.test(t.reset || '') ? regainOf(t, c, lib) : null;
    if (rg && /d\d/i.test(rg)) { rolls.push({ key: t.key, label: t.label.replace(/:\s*charges$/i, ''), dice: rg, used, max: t.max, when: t.reset }); changes.push(`${t.label.replace(/:\s*charges$/i, '')}: roll ${rg} for charges back`); continue; }
    if (rg && /^\d+$/.test(rg) && +rg < used) { p.trackerUsed[t.key] = used - +rg; changes.push(`${t.label} +${rg} back (${t.max - used + +rg}/${t.max})`); continue; }
    delete p.trackerUsed[t.key]; changes.push(`${t.label} back to ${t.max}`);
  }
  resetSpellUses(next, 'long', changes);
  const cleared = (p.conditions || []).filter((x) => !/exhaustion/i.test(typeof x === 'string' ? x : x.name || ''));
  if (cleared.length) changes.push('Conditions cleared: ' + cleared.map((x) => (typeof x === 'string' ? x : x.name)).join(', '));
  p.conditions = (p.conditions || []).filter((x) => /exhaustion/i.test(typeof x === 'string' ? x : x.name || ''));
  p.activeModes = [];
  if (endConcentration && p.concentration) { changes.push(`Stopped concentrating on ${p.concentration.spell}`); p.concentration = null; }
  if ((next.companions || []).some((x) => x.kind !== 'form' && (x.hp !== null || +x.temp || Object.keys(x.used || {}).length))) changes.push('Companions rested: HP and abilities back');
  stamp(next, 'hp', 'temp', 'deathSaves', 'slotsUsed', 'pactUsed', 'hitDiceUsed', 'trackerUsed', 'spells', 'conditions', 'exhaustion', 'concentration', 'tempAdjust', 'activeModes', 'companions', 'trackerRolls', 'wardUp');
  return { character: restCompanions(next, lib, 'long'), events: [{ type: 'rest', rest: 'long', changes, notes: (c.restNotes || {}).long || '' }, ...(rolls.length ? [{ type: 'regainRoll', rolls }] : []), ...(dice.length ? [{ type: 'diceRoll', rolls: dice }] : [])] };
}

/** When a Max HP change ends: 'long' (the default), 'short', 'battle' or 'never'. An adjustment saved without one
    (from the old sheet, before this setting) stays until changed. */
export const HP_MAX_RESETS = [['long', 'Long rest'], ['short', 'Short or long rest'], ['battle', 'End of the fight'], ['never', 'Never (until I change it)']];
export function setMaxHpAdjust(c, value, reset = 'long') {
  const next = clone(c), v = Math.floor(+value || 0);
  next.adjust = { ...(next.adjust || {}) };
  if (v) { next.adjust.hpMax = v; next.adjust.hpMaxReset = reset; } else { delete next.adjust.hpMax; delete next.adjust.hpMaxReset; }
  return { character: next, events: [] };
}
function endHpMax(next, on, changes) {
  const a = next.adjust, r = a?.hpMaxReset;
  if (!a?.hpMax || !r || r === 'never') return;
  const ends = on === 'long' ? ['long', 'short', 'battle'] : on === 'short' ? ['short'] : ['battle'];
  if (!ends.includes(r)) return;
  changes.push(`Max HP ${a.hpMax > 0 ? '+' : ''}${a.hpMax} ended`);
  delete a.hpMax; delete a.hpMaxReset;
}

/** End of a fight: temporary adjustments and active modes cleared. */
export function endBattle(c) {
  const next = clone(c), p = play(next);
  p.tempAdjust = {}; p.activeModes = []; p.modeValues = {}; p.modeUntil = {}; p.rollMode = null;
  endHpMax(next, 'battle', []);
  stamp(next, 'tempAdjust', 'activeModes', 'modeValues', 'rollMode');
  return { character: next, events: [] };
}

/** Advantage or Disadvantage on d20 rolls until changed or the battle ends: 'adv' | 'dis' | null.
    As the old sheet's ADV button: it cycles none → adv → dis → none. */
export function setRollMode(c, mode) {
  const next = clone(c), p = play(next);
  p.rollMode = mode === 'adv' || mode === 'dis' ? mode : null;
  stamp(next, 'rollMode');
  return { character: next, events: [] };
}
export const nextRollMode = (m) => (m === 'adv' ? 'dis' : m === 'dis' ? null : 'adv');

/** New turn: modes set to last a turn switch off. `turnKeys` are the keys of those modes. */
export function newTurn(c, turnKeys = []) {
  const next = clone(c), p = play(next);
  const before = p.activeModes || [];
  p.activeModes = before.filter((k) => !turnKeys.includes(k));
  stamp(next, 'activeModes');
  return { character: next, events: [{ type: 'turn', ended: before.filter((k) => turnKeys.includes(k)) }] };
}

/* ---------- conditions, exhaustion, inspiration, adjustments ---------- */

export function toggleCondition(c, name) {
  const next = clone(c), p = play(next);
  const list = p.conditions || [];
  const has = list.some((x) => (typeof x === 'string' ? x : x.name) === name);
  p.conditions = has ? list.filter((x) => (typeof x === 'string' ? x : x.name) !== name) : [...list, name];
  const events = [];
  if (!has) {
    // 2024: Unconscious brings Prone with it; anything that makes you Incapacitated ends Concentration.
    if (name === 'Unconscious' && !p.conditions.some((x) => (typeof x === 'string' ? x : x.name) === 'Prone')) p.conditions.push('Prone');
    if (['Incapacitated', 'Paralyzed', 'Petrified', 'Stunned', 'Unconscious'].includes(name) && p.concentration) {
      events.push({ type: 'concentrationEnded', spell: p.concentration.spell, reason: name });
      p.concentration = null; stamp(next, 'concentration');
    }
  }
  stamp(next, 'conditions');
  return { character: next, events };
}

export function setExhaustion(c, level) {
  const next = clone(c), p = play(next), before = +p.exhaustion || 0;
  p.exhaustion = Math.max(0, Math.min(6, Math.floor(+level || 0)));
  if (before >= 6 && p.exhaustion < 6 && p.deadReason === 'Exhaustion 6') { p.dead = false; delete p.deadReason; }
  const events = p.exhaustion >= 6 ? [{ type: 'dead', reason: 'Exhaustion 6' }] : [];
  if (p.exhaustion >= 6) { p.dead = true; p.deadReason = 'Exhaustion 6'; }
  stamp(next, 'exhaustion');
  return { character: next, events };
}

export function setInspiration(c, on) {
  const next = clone(c), p = play(next);
  p.inspiration = !!on;
  stamp(next, 'inspiration');
  return { character: next, events: [] };
}

/** Advantage on Initiative (kept until switched off, as the old sheet's Init Adv). */
export function setInitAdv(c, on) {
  const next = clone(c), p = play(next);
  p.initAdv = !!on;
  stamp(next, 'initAdv');
  return { character: next, events: [] };
}

/** Temporary adjustment for this fight: key 'ac' | 'speed' | 'saveDc' | 'initiative' | 'spellAttack'. */
export function setTempAdjust(c, key, value) {
  const next = clone(c), p = play(next);
  p.tempAdjust = { ...(p.tempAdjust || {}), [key]: Math.floor(+value || 0) };
  if (!p.tempAdjust[key]) delete p.tempAdjust[key];
  stamp(next, 'tempAdjust');
  return { character: next, events: [] };
}

/* ---------- changing prepared spells (2024: each class's Spellcasting says when) ---------- */

/**
 * When a class may change its prepared spells, read from its Spellcasting feature's "Changing Your Prepared Spells":
 * 'any' (change any of them after a Long Rest: Cleric, Druid, Wizard), 'oneRest' (one after each Long Rest: Paladin,
 * Ranger), 'oneLevel' (one when you gain a level in the class: Bard, Sorcerer, Warlock, Eldritch Knight), or null.
 */
export function prepChangeRule(classEntry, subEntry, level = 20) {
  const all = (e) => [e?.text || '', ...(e?.sections || []).flatMap((s) => [s.intro || '', ...(s.items || []).map((i) => i.text || '')])];
  const text = [...featuresUpTo(classEntry, level).map((f) => f.text || ''), ...all(classEntry), ...all(subEntry)].join('\n');
  const m = /Changing Your Prepared Spells\.?\s*Whenever you (finish a Long Rest|gain an? \w+ level), you can (change your list|replace one spell)/i.exec(text);
  if (!m) return null;
  if (/level/i.test(m[1])) return 'oneLevel';
  return /change your list/i.test(m[2]) ? 'any' : 'oneRest';
}

/** A warning before swapping a prepared spell, if the class's rule says this swap is one too many; else null. */
export function swapWarning(c, cls, rule, classLevel) {
  const sw = (c.play?.spellSwaps || {})[cls] || {};
  if (rule === 'oneRest' && (+sw.rest || 0) >= 1) return `${cls}s replace one prepared spell after each Long Rest, and you've already swapped one since your last Long Rest.`;
  if (rule === 'oneLevel' && +sw.atLevel === +classLevel && (+sw.level || 0) >= 1) return `${cls}s replace one spell when they gain a ${cls} level, and you've already swapped one at level ${classLevel}.`;
  return null;
}

/** Count a swap against the class's rule (since the last Long Rest, and at this class level). */
export function recordSwap(c, cls, classLevel) {
  const next = clone(c), p = play(next);
  p.spellSwaps = p.spellSwaps || {};
  const sw = p.spellSwaps[cls] || {};
  p.spellSwaps[cls] = { rest: (+sw.rest || 0) + 1, atLevel: classLevel, level: +sw.atLevel === +classLevel ? (+sw.level || 0) + 1 : 1 };
  stamp(next, 'spellSwaps');
  return next;
}

/**
 * Updates never change a character mid-adventure. Their current HP, spent uses and slots are saved on the
 * character, but the maximums (max HP, each tracker's uses, spell slots, Pact slots, hit dice) are worked out by
 * the sheet from the rules and the library. A new version of the sheet or of the library can change one of those.
 * When a maximum changes although nothing on the character changed, the change came from an update: the old
 * number is held (c.play.held) until the next long rest, which then brings in the new one.
 * A change the player makes (level up, an item, an edit) applies straight away as before.
 *
 * c.play.lastMax = { key, m }: the maximums last seen, and a key of what they came from (the character without its
 * play state, plus the play state that changes maximums: modes, temporary adjustments).
 * c.play.held = { hpMax: { old, new }, slots: { 1: { old, new } }, pact: …, trackers: { key: … }, hitDice: { d8: … } }:
 * while the sheet works out `new`, it shows `old`. If it works out something else (a level up), the hold goes.
 */
const SKIP = new Set(['play', 'stamps', 'savedAt', 'syncedAt', 'pending', 'migrationNotes']);

/** A short fingerprint of what the maximums are worked out from. */
export function structKey(c) {
  const p = c.play || {};
  const s = JSON.stringify([Object.keys(c).filter((k) => !SKIP.has(k)).sort().map((k) => [k, c[k]]), p.activeModes || [], p.modeValues || {}, p.tempAdjust || {}]);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + s.length.toString(36);
}

/** The maximums from a derived sheet. */
export function maxima(d) {
  return {
    hpMax: d.hpMax,
    slots: Object.fromEntries((d.slots || []).map((n, i) => [i + 1, n]).filter(([, n]) => n)),
    pact: d.pact ? d.pact.count : null,
    trackers: Object.fromEntries((d.trackers || []).filter((t) => t.key).map((t) => [t.key, t.max])),
    hitDice: { ...(d.hitDice || {}) },
  };
}

/** The number to show: the held old one while the sheet still works out the same new one. */
export function heldValue(held, group, key, raw) {
  const h = !held ? null : key == null ? held[group] : (held[group] || {})[key];
  return h && h.new === raw ? h.old : raw;
}

const GROUPS = ['slots', 'trackers', 'hitDice'];
/**
 * After any change, or after the sheet or library was updated: compare with what was seen last time.
 * derive(c) must work out the sheet without any hold. Returns { character, held: [what was newly held] }.
 */
export function reconcileHold(c, derive) {
  const p = c.play || {};
  const plain = { ...c, play: { ...p, held: undefined } };
  const d = derive(plain), now = maxima(d);
  const tname = Object.fromEntries((d.trackers || []).map((t) => [t.key, t.name || t.label || t.key]));
  const key = structKey(c);
  const last = p.lastMax;
  let held = p.held ? JSON.parse(JSON.stringify(p.held)) : {};
  const newly = [];
  const same = !!(last && last.key === key && last.m);
  // The character changed (a level up, an edit): holds whose new number the sheet no longer works out go.
  // (A second update while held keeps the first old number: that's below.)
  if (!same && held.hpMax && held.hpMax.new !== now.hpMax) delete held.hpMax;
  if (!same && held.pact && held.pact.new !== now.pact) delete held.pact;
  if (!same) for (const g of GROUPS) for (const k of Object.keys(held[g] || {})) if (held[g][k].new !== now[g][k]) delete held[g][k];
  // Same character, different maximums: an update did it. Keep the old number (or the one already held).
  if (same) {
    const hold1 = (cur, oldV, newV, set, label) => {
      if (oldV == null || newV == null || oldV === newV) return;
      if (cur && cur.old === newV) { set(undefined); return; }   // a later update put it back as it was
      set({ old: cur ? cur.old : oldV, new: newV });
      newly.push({ what: label, from: cur ? cur.old : oldV, to: newV });
    };
    hold1(held.hpMax, last.m.hpMax, now.hpMax, (v) => { held.hpMax = v; }, 'Max HP');
    hold1(held.pact, last.m.pact, now.pact, (v) => { held.pact = v; }, 'Pact slots');
    for (const g of GROUPS) {
      for (const k of new Set([...Object.keys(last.m[g] || {}), ...Object.keys(now[g] || {})])) {
        const o = (last.m[g] || {})[k], n = (now[g] || {})[k];
        if (o === undefined || n === undefined) continue;   // a tracker or slot level that came or went: not a number to hold
        held[g] = held[g] || {};
        hold1(held[g][k], o, n, (v) => { held[g][k] = v; }, g === 'slots' ? `Level ${k} slots` : g === 'hitDice' ? `Hit dice (${k})` : tname[k] || k);
      }
    }
  }
  for (const g of ['hpMax', 'pact']) if (!held[g]) delete held[g];
  for (const g of GROUPS) { for (const k of Object.keys(held[g] || {})) if (!held[g][k]) delete held[g][k]; if (held[g] && !Object.keys(held[g]).length) delete held[g]; }
  const hasHeld = Object.keys(held).length > 0;
  const sameLast = last && last.key === key && JSON.stringify(last.m) === JSON.stringify(now);
  const sameHeld = JSON.stringify(p.held || null) === JSON.stringify(hasHeld ? held : null);
  if (sameLast && sameHeld) return { character: c, held: [] };
  const next = { ...c, play: { ...p, lastMax: { key, m: now } } };
  if (hasHeld) next.play.held = held; else delete next.play.held;
  return { character: next, held: newly };
}

/** A long rest brings in every held change, and anything else an update changed: the next check starts afresh. */
export function releaseHold(c) {
  if (!c.play?.held && !c.play?.lastMax) return c;
  const next = { ...c, play: { ...c.play } };
  delete next.play.held;
  delete next.play.lastMax;
  return next;
}

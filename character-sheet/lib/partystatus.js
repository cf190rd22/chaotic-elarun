/**
 * A player's sheet as the DM sees it in the Party overview: everything that changes in play, read from the
 * character itself (their synced file) and worked out with the DM's database. Read only.
 */
import { derive } from './engine.js';
import { currentHp, slotsLeft, hitDiceLeft } from './play.js';
import { companionView } from './companions.js';

const nm = (t) => t.nick || t.label;

/** One character's state in play: HP, AC, conditions, slots, trackers, Hit Point Dice and stat blocks. */
export function partyStatus(c, lib) {
  const d = derive(c, lib), p = c.play || {};
  const sl = slotsLeft(c, d);
  const slots = d.slots.map((max, i) => ({ level: i + 1, max, left: sl.regular[i] })).filter((s) => s.max > 0);
  const trackers = d.trackers.filter((t) => t.active && t.max > 0).map((t) => ({
    key: t.key, name: nm(t), max: t.max, left: t.left, reset: t.reset || '', type: t.buildUp ? 'up' : t.type || 'boxes',
    ...(t.type === 'dice' ? { die: t.die, rolls: (t.rolls || []).map((r) => ({ v: r.v, used: !!r.used })), recorded: !!t.recorded } : {}),
    ...(t.type === 'ward' ? { up: !!t.up } : {}),
  }));
  const companions = [];
  for (const comp of c.companions || []) {
    try {
      const v = companionView(c, lib, d, comp);
      companions.push({ name: v.name, block: v.blockName || v.label || '', form: comp.kind === 'form', active: !!comp.active, missing: !!v.missing,
        hp: v.hp ?? null, hpMax: v.hpMax ?? null, temp: v.temp || 0, ac: v.block?.acValue ?? v.acBlock ?? null });
    } catch { companions.push({ name: comp.nickname || comp.ref?.name || 'Companion', missing: true, active: !!comp.active }); }
  }
  const hd = hitDiceLeft(c, d);
  return {
    name: c.name, level: d.totalLevel, line: d.classes.map((k) => `${k.cls}${k.subclass ? ` (${k.subclass})` : ''} ${k.level}`).join(' / '), species: c.species || '',
    hp: currentHp(c, d), hpMax: d.hpMax, temp: +p.temp || 0, ac: d.ac, speed: d.speed ?? null,
    perception: d.passives?.Perception ?? null, insight: d.passives?.Insight ?? null, investigation: d.passives?.Investigation ?? null,
    conditions: (p.conditions || []).map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean), exhaustion: d.exhaustion || 0,
    concentration: p.concentration?.spell || null, inspiration: !!p.inspiration, dead: !!p.dead,
    deathSaves: currentHp(c, d) === 0 && p.deathSaves ? { pass: +p.deathSaves.pass || 0, fail: +p.deathSaves.fail || 0 } : null,
    slots, pact: sl.pact, hitDice: Object.entries(hd).map(([die, x]) => ({ die: `d${die}`, left: x.left, total: x.total })),
    trackers, companions,
  };
}

/* The character record and the changes made to it. A character stores only what the player
   decided; everything shown on the sheet comes from engine.derive(). Every change returns a
   new character and never edits the one passed in, so any earlier state can be kept as history. */
import { derive } from './engine.js';
import { ABILITIES } from './rules-data.js';

export const SCHEMA = 1;

const newId = () => (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'c-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clone = (o) => JSON.parse(JSON.stringify(o));

export function newCharacter(p = {}) {
  return {
    schema: SCHEMA,
    id: p.id || newId(),
    name: p.name || 'New character',
    player: p.player || '',
    allowedSources: p.allowedSources || null,           // null = every book in the library
    abilities: { method: 'manual', base: Object.fromEntries(ABILITIES.map((a) => [a, 10])), bonuses: [], rolledSets: [], ...(p.abilities || {}) },
    species: p.species || null,
    background: p.background || null,
    levels: [],                                         // [{ cls, hp: { method, value }, choices, at }]
    subclasses: {},                                     // { className: subclassName }
    feats: [],                                          // [{ name, level?, from? }]
    proficiencies: { saves: [], skills: {}, armor: [], weapons: [], tools: [], languages: [] },
    owned: {},                                          // the character's own copies of entries
    acBase: null, acBonuses: [],
    adjust: {},                                         // DM-approved manual adjustments
    trackers: [], trackerCats: [],                     // trackerCats: [{ id, name }]
    inventory: [], currency: {}, companions: [], spells: [],         // spells: [{ name, from, prepared, always, free?, single?, notes?, data? }]
    custom: { features: [], actions: [], notes: '' },
    play: { hp: null, temp: 0, deathSaves: { pass: 0, fail: 0 }, conditions: [], exhaustion: 0, concentration: null, slotsUsed: {}, pactUsed: 0, hitDiceUsed: {}, trackerUsed: {}, inspiration: false, activeModes: [] },
    pending: [],
    stamps: {},
    ...p.extra,
  };
}

/** What changes between two derived sheets: the level-up / level-down summary. */
export function changeSummary(before, after) {
  const names = (d) => new Set(d.features.map((f) => f.from + '|' + f.name));
  const b = names(before), a = names(after);
  const slotDiff = [];
  for (let i = 0; i < Math.max(before.slots.length, after.slots.length); i++) {
    const x = before.slots[i] || 0, y = after.slots[i] || 0;
    if (x !== y) slotDiff.push({ level: i + 1, from: x, to: y });
  }
  const columns = [];
  for (const cls of new Set([...Object.keys(before.columns), ...Object.keys(after.columns)])) {
    const x = before.columns[cls] || {}, y = after.columns[cls] || {};
    for (const h of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[h] !== y[h]) columns.push({ cls, name: h, from: x[h] ?? null, to: y[h] ?? null });
  }
  const pact = JSON.stringify(before.pact) !== JSON.stringify(after.pact) ? { from: before.pact, to: after.pact } : null;
  const trackers = [];
  for (const t of after.trackers) {
    const o = before.trackers.find((x) => x.key === t.key);
    if (!o || o.max !== t.max || o.active !== t.active) trackers.push({ key: t.key, label: t.label, from: o ? (o.active ? o.max : 0) : 0, to: t.active ? t.max : 0 });
  }
  return {
    totalLevel: { from: before.totalLevel, to: after.totalLevel },
    pb: before.pb !== after.pb ? { from: before.pb, to: after.pb } : null,
    hpMax: { from: before.hpMax, to: after.hpMax },
    slots: slotDiff, pact, columns, trackers,
    gained: after.features.filter((f) => !b.has(f.from + '|' + f.name)),
    lost: before.features.filter((f) => !a.has(f.from + '|' + f.name)),
    casting: after.casting.filter((x) => !before.casting.some((y) => y.cls === x.cls)),
  };
}

/** Add a level in a class. hp: { method: 'avg' } or { method: 'roll', value } (the first level is always the maximum). */
export function addLevel(c, lib, cls, hp = { method: 'avg' }, at = new Date().toISOString()) {
  const before = derive(c, lib);
  const next = clone(c);
  next.levels.push({ cls, hp: next.levels.length === 0 ? { method: 'max' } : hp, choices: {}, at });
  const after = derive(next, lib);
  return { character: next, summary: changeSummary(before, after) };
}

/** Remove the last level taken, with what goes with it: its choices, and the subclass if that class is now gone. */
export function removeLastLevel(c, lib) {
  if (!c.levels.length) return { character: c, summary: null, removed: null };
  const before = derive(c, lib);
  const next = clone(c);
  const removed = next.levels.pop();
  if (!next.levels.some((l) => l.cls === removed.cls)) delete next.subclasses[removed.cls];
  next.pending = (next.pending || []).filter((p) => p.levelIndex !== c.levels.length - 1);
  const after = derive(next, lib);
  return { character: next, summary: changeSummary(before, after), removed };
}

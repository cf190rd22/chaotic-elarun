/**
 * Matching what a character has to the DM's database, by hand: after an import (D&D Beyond, the old sheet) or when
 * the library changes. Three lists, kept apart so it is always clear what is sorted:
 *  - toMatch:   items, spells, feats and a background the database doesn't have (yet) and that weren't kept as the
 *               player's own on purpose;
 *  - toConfirm: what the sheet matched by itself (c.importCheck.matches, ok false), to say right or wrong;
 *  - the import notes (c.importCheck.items), ticked off as before.
 */
import { equipmentTables, mundane, resolveItem } from './equipment.js';
import { chargesTracker, matchItem } from './inventory.js';
import { fold, shortSource } from './text.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const has = (lib, type, name) => !!(lib && name && lib.find(type, name));
const LABEL = { item: 'Item', spell: 'Spell', feat: 'Feat', background: 'Background' };

/** What still has no match in the database: [{ kind, ref, name, label }]. ref: item id, spell index, feat index, 'bg'. */
export function toMatch(c, lib) {
  if (!c || !lib) return [];
  const out = [];
  (c.inventory || []).forEach((it) => { if (it.custom && !it.ownOk) out.push({ kind: 'item', ref: it.id, name: it.name }); });
  (c.spells || []).forEach((s, i) => { if (!s.ownOk && !has(lib, 'spell', s.name) && (s.data || c.legacy)) out.push({ kind: 'spell', ref: i, name: s.name }); });
  (c.feats || []).forEach((f, i) => { if (!f.ownOk && !has(lib, 'feat', f.name) && !(c.featLists?.[f.name] && has(lib, 'feat', f.name.replace(/\s*\([^)]*\)\s*$/, '')))) out.push({ kind: 'feat', ref: i, name: f.name }); });
  const bg = !c.background && !c.legacy?.bgOk ? String(c.legacy?.fields?.BACKGROUND || '').trim() : '';
  if (bg && !has(lib, 'background', bg)) out.push({ kind: 'background', ref: 'bg', name: bg });
  return out.map((x) => ({ ...x, label: LABEL[x.kind] }));
}

/** Matches the sheet made by itself that nobody has checked yet: [{ ...match, index }]. */
export function toConfirm(c) {
  return (c?.importCheck?.matches || []).map((m, index) => ({ ...m, index })).filter((m) => !m.ok);
}

/** The counts the Import check bar shows. */
export function checkCounts(c, lib) {
  const notes = (c?.importCheck?.items || []).filter((x) => !x.done).length;
  return { match: toMatch(c, lib).length, confirm: toConfirm(c).length, notes };
}

const words = (s) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !['the', 'and', 'of', 'with'].includes(w));

/**
 * Database entries that could be `name`, best first: [{ name, base?, sub, why }].
 * Items: magic items and the equipment tables (weapons, armour, gear); spells, feats, backgrounds by type.
 */
export function candidates(lib, kind, query, { limit = 30 } = {}) {
  if (!lib) return [];
  const q = fold(String(query || '').trim()), qw = words(query);
  const tables = kind === 'item' ? equipmentTables(lib) : null;
  const pool = new Map();
  const put = (name, sub, text, extra = {}) => { const k = fold(name) + '|' + (extra.base || ''); if (!pool.has(k)) pool.set(k, { name, sub, text, ...extra }); };
  if (kind === 'item') {
    for (const e of lib.all('item')) put(e.name, [e.fields?.Type, e.fields?.Rarity, shortSource(e.source)].filter(Boolean).join(' · '), e.text || '', { entry: true });
    for (const [map, sub] of [[tables.weapons, 'Weapon'], [tables.armor, 'Armour'], [tables.gear, 'Gear'], [tables.tools, 'Tool']]) for (const r of map.values()) put(r.name, [sub, shortSource(r.source)].filter(Boolean).join(' · '), r.text || '', { gear: true });
  } else for (const e of lib.all(kind)) put(e.name, [e.fields?.Level != null ? `Level ${e.fields.Level}` : '', e.fields?.Category, shortSource(e.source)].filter(Boolean).join(' · '), e.text || '');
  // The sheet's own guess ("Vorpal Scimitar": Vorpal Sword on a Scimitar) goes first.
  const guess = kind === 'item' ? matchItem(lib, query, tables) : null;
  const scored = [];
  for (const x of pool.values()) {
    const n = fold(x.name); let s = 0, why = '';
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const wordStart = q && new RegExp(`(^|[^a-z0-9])${esc}`).test(n), wholeInText = q.length >= 4 && new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(fold(x.text));
    if (!q) s = 1;
    else if (n === q) { s = 100; why = 'same name'; }
    else if (n.startsWith(q)) { s = 85; why = 'name'; }
    else if (wordStart) { s = 75; why = 'name'; }
    else if (q.includes(n) && n.length >= 4) { s = 65; why = 'name'; }
    else {
      const nw = words(x.name), both = qw.filter((w) => nw.some((v) => v === w || (w.length > 4 && (v.startsWith(w) || w.startsWith(v))))).length;
      if (both) { s = 30 + both * 15; why = 'name'; }
      if (wholeInText) { s = Math.max(s, 50); why = why || 'named in its text'; }
      else if (!s && q.length >= 4 && n.includes(q)) { s = 20; why = 'name'; }
    }
    if (guess && fold(x.name) === fold(guess.entry || guess.base || '')) { s = 120; why = guess.base && guess.entry ? `on a ${guess.base}` : 'best guess'; }
    if (s) scored.push({ name: x.name, sub: x.sub, why, s, ...(guess && fold(x.name) === fold(guess.entry || '') && guess.base ? { base: guess.base } : {}) });
  }
  return scored.sort((a, b) => b.s - a.s || a.name.localeCompare(b.name)).slice(0, limit).map(({ s, ...x }) => x);
}

const findItem = (c, id) => (c.inventory || []).find((x) => x.id === id);

/** Link one thing to the database entry `pick` ({ name, base? }). Returns the new character. */
export function applyMatch(c, lib, { kind, ref }, pick) {
  const next = clone(c);
  if (kind === 'item') {
    const it = findItem(next, ref); if (!it) return c;
    const tables = equipmentTables(lib);
    delete it.custom; delete it.ownOk; delete it.noAuto; delete it.entry; delete it.base;
    if (lib.find('item', pick.name)) { if (fold(pick.name) !== fold(it.name)) it.entry = lib.find('item', pick.name).name; if (pick.base) it.base = pick.base; }
    else { const m = mundane(tables, pick.name); if (m && fold(m.name) !== fold(it.name)) it.base = m.name; }
    if (!it.chargesKey) {
      const tr = chargesTracker(it, resolveItem(lib, tables, it).magic);
      if (tr) { next.trackers = [...(next.trackers || []), tr]; it.chargesKey = tr.key; }
    }
  } else if (kind === 'spell') {
    const s = next.spells?.[ref]; if (!s) return c;
    const e = lib.find('spell', pick.name); s.name = e ? e.name : pick.name; delete s.data; delete s.ownOk;
  } else if (kind === 'feat') {
    const f = next.feats?.[ref]; if (!f) return c;
    f.name = lib.find('feat', pick.name)?.name || pick.name; delete f.ownOk;
  } else if (kind === 'background') {
    next.background = lib.find('background', pick.name)?.name || pick.name;
  }
  return next;
}

/** Keep it as the player's own (homebrew, or not worth adding): it leaves the "to match" list. */
export function keepOwn(c, { kind, ref }) {
  const next = clone(c);
  if (kind === 'item') { const it = findItem(next, ref); if (it) it.ownOk = true; }
  else if (kind === 'spell') { if (next.spells?.[ref]) next.spells[ref].ownOk = true; }
  else if (kind === 'feat') { if (next.feats?.[ref]) next.feats[ref].ownOk = true; }
  else if (kind === 'background') next.legacy = { ...(next.legacy || {}), bgOk: true };
  return next;
}

/** An automatic match was right. */
export function confirmMatch(c, index) {
  const next = clone(c); const m = next.importCheck?.matches?.[index]; if (m) m.ok = true; return next;
}

/** An automatic match was wrong: put the thing back as unmatched (it shows under "Not in your database"). */
export function undoMatch(c, index) {
  const next = clone(c); const m = next.importCheck?.matches?.[index]; if (!m) return c;
  if (m.kind === 'item') {
    const it = findItem(next, m.ref);
    if (it) {
      delete it.entry; delete it.base; it.custom = true; it.noAuto = true;   // matched by hand from now on
      if (m.tracker && it.chargesKey === m.tracker) { next.trackers = (next.trackers || []).filter((t) => t.key !== m.tracker); delete it.chargesKey; }
    }
  } else if (m.kind === 'spell') {
    const s = (next.spells || []).find((x) => x.name === m.to); if (s) { s.name = m.from; if (m.data) s.data = m.data; }
  } else if (m.kind === 'feat') {
    const f = (next.feats || []).find((x) => x.name === m.to); if (f) f.name = m.from;
  } else if (m.kind === 'background') next.background = null;
  next.importCheck.matches.splice(index, 1);
  return next;
}

/** One line for a match: "Vorpal Scimitar → Vorpal Sword (Scimitar)". */
export const matchText = (m) => `${m.from}${m.to && fold(m.to) !== fold(m.from) ? ` → ${m.to}` : ''}${m.base && fold(m.base) !== fold(m.to || m.from) ? ` (${m.base})` : ''}`;

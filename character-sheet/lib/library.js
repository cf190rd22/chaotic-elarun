/* Read-only view of the DM database's data, as exported by the D&D Reference app
   (format "dnd-reference-db": { types, entries, settings }). Nothing here changes the
   data: it only looks things up and reads class tables, features and fields. */
import { fold } from './text.js';
import { ABILITY_FROM_NAME } from './rules-data.js';

const PLAYER_TYPES = new Set(['class', 'subclass', 'species', 'background', 'feat', 'spell', 'item']);
/** The equipment chapters (tables of weapons, armour, gear and tools) are kept with the player types. */
export const EQUIPMENT_TABLES = ['Weapons', 'Armor', 'Adventuring Gear', 'Tools'];
/** Monsters with a stat block (not the lore pages that introduce a group): for companions, familiars, summons and Wild Shape. */
const hasStatBlock = (e) => !!(e.fields?.AC || /(^|\n)\s*(?:[-*]\s*)?(?:\*\*)?(?:AC|Armor Class)\b/.test(e.raw || ''));
/** Whether the sheet keeps an entry from the DM database: player-facing types, the rules glossary, the equipment tables and stat blocks. */
/** The conditions' rules, for the sheet's condition info buttons. */
export const CONDITION_RULES = ['Blinded', 'Charmed', 'Deafened', 'Exhaustion', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious', 'Condition'];
export const keepForPlayers = (e) => !!e && (PLAYER_TYPES.has(e.type) || e.type === 'rule' || (e.type === 'other' && EQUIPMENT_TABLES.includes(e.name)) || (e.type === 'monster' && hasStatBlock(e)));

/** Sample material from before the 2024 rules (the 5.1 SRD, anything marked 2014): always listed after the 2024 books. */
export const isLegacy = (source) => /\bSRD\b|\b2014\b/i.test(String(source || ''));

/** "College of Swords (XGtE)" → "swords": the part of a subclass name that tells it apart. */
export const looseName = (n) => fold(String(n || '')).replace(/\(.*?\)/g, ' ')
  .replace(/^\s*(?:the\s+)?(?:college|path|oath|circle|school|domain|way|order|conclave|archetype|tradition|patron|bloodline|origin)\s+(?:of\s+)?(?:the\s+)?/, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The DM database's data in a saved copy of its page: its <script id="seedData"> block. The page's own code holds a
 * template of that same block ("${json}") for saving itself, which may come first: every candidate is tried, and the
 * one that really is the data (JSON with entries) is used. Throws, saying why, when there is none.
 */
export function seedFromHtml(text) {
  const re = /<script\b[^>]*\bid=["']seedData["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m, templates = 0, best = null;
  while ((m = re.exec(text))) {
    const body = m[1].trim();
    if (!body.startsWith('{')) { templates++; re.lastIndex = m.index + 20; continue; }
    try { const j = JSON.parse(body); if (Array.isArray(j.entries) && (!best || j.entries.length > best.entries.length)) best = j; } catch { templates++; re.lastIndex = m.index + 20; }
  }
  if (best) return best;
  if (templates) throw new Error('This copy of the DM database has no data saved inside it (only the page itself). In the database, export or save it with its data, then load that file.');
  throw new Error('No DM database data found in this file');
}

export function createLibrary(payload) {
  if (!payload || !Array.isArray(payload.entries)) throw new Error('Not a DM database export: expected { entries: [...] }');
  const byKey = new Map();   // "type|folded name" -> [entries]
  const byId = new Map();
  const loose = new Map();   // subclass names without "College of", "(XGtE)" and the like: a fallback when the exact name misses
  for (const e of payload.entries) {
    if (!keepForPlayers(e)) continue;
    byId.set(e.id, e);
    const k = e.type + '|' + fold(e.name).trim();
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(e);
    if (e.type === 'subclass') { const l = looseName(e.name); if (!loose.has(l)) loose.set(l, []); loose.get(l).push(e); }
  }
  return {
    /** Look up by type and name. Where a name exists in several books, `source` picks one. */
    find(type, name, source) {
      let list = byKey.get(type + '|' + fold(name).trim()) || [];
      if (!list.length && type === 'subclass') list = loose.get(looseName(name)) || [];
      if (source) { const s = fold(source).trim(); const hit = list.find((e) => fold(e.source).trim() === s); if (hit) return hit; }
      // Same name in several books and none asked for: prefer anything over the 2014 SRD samples (the sheet is 2024 only).
      return list.find((e) => !isLegacy(e.source)) || list[0] || null;
    },
    byId: (id) => byId.get(id) || null,
    // 2024 first: anything older after, so a list or search that keeps this order shows the 2024 version first.
    all: (type) => { const l = [...byId.values()].filter((e) => !type || e.type === type); return [...l.filter((e) => !isLegacy(e.source)), ...l.filter((e) => isLegacy(e.source))]; },
    /** Cache for things worked out once per library (the equipment tables). */
    memo: new Map(),
    subclassesOf(className) {
      const c = fold(className).trim();
      // "Bard", "Bard (2024)", "Bard, College": the class named first.
      return [...byId.values()].filter((e) => e.type === 'subclass' && fold(e.fields?.Class || '').replace(/\(.*?\)/g, '').split(/[,;/]/)[0].trim() === c);
    },
  };
}

/* ---------- reading a class entry ---------- */

const cellNum = (v) => { const n = parseInt(String(v ?? '').replace(/[^\d-]/g, ''), 10); return Number.isFinite(n) ? n : 0; };
const isBlank = (v) => v === undefined || v === null || /^\s*[-—–]?\s*$/.test(String(v));

/** The class table row for a level, as { header: value }. Rows may start "1" or "1st". */
/** A slot-level column heading: "1st" / "2nd" (an older-style class table) read as "1" / "2". */
const slotHead = (h) => { const m = /^\s*(\d)(?:st|nd|rd|th)\s*$/i.exec(String(h)); return m ? m[1] : h; };
export function tableRow(entry, level) {
  const t = entry?.table;
  if (!t || !Array.isArray(t.rows)) return null;
  const row = t.rows.find((r) => parseInt(r[0], 10) === level);
  if (!row) return null;
  return Object.fromEntries(t.headers.map((h, i) => [slotHead(h), row[i] ?? '']));
}

/** Class-specific columns (Bardic Die, Sorcery Points, Wild Shape...) at a level, blanks left out. */
const STANDARD_COLS = /^(level|proficiency bonus|(class )?features|\d)$/i;
export function classColumns(entry, level) {
  const row = tableRow(entry, level);
  if (!row) return {};
  const out = {};
  for (const [h, v] of Object.entries(row)) if (!STANDARD_COLS.test(h.trim()) && !/^(spell slots|slot level)$/i.test(h) && !isBlank(v)) out[h] = String(v).trim();
  return out;
}

/** Hit die size from "D8 per Bard level" (2024) or "1d10 per fighter level" (older). */
export function hitDie(entry) {
  const f = entry?.fields || {};
  const m = /d\s*(\d+)/i.exec(f['Hit Point Die'] || f['Hit Dice'] || '');
  return m ? +m[1] : null;
}

/** Saving throw proficiencies granted by a class (used for the first class only). */
export function classSaves(entry) {
  const f = entry?.fields || {};
  const txt = f['Saving Throw Proficiencies'] || f['Saving Throws'] || '';
  return Object.entries(ABILITY_FROM_NAME).filter(([name]) => new RegExp('\\b' + name + '\\b', 'i').test(txt)).map(([, k]) => k);
}

/** Features of a class or subclass entry gained at or below a level: [{ name, level, text }]. */
export function featuresUpTo(entry, level) {
  if (!entry) return [];
  const out = [];
  for (const s of entry.sections || []) for (const it of s.items || []) {
    if (it.level && it.level <= level) out.push({ name: it.name, level: it.level, text: it.text || '' });
  }
  return out;
}

/**
 * Features that others the character has take the place of ("This feature replaces the Lay On Hands feature of the
 * Paladin class"): a test on a feature's name, giving the name of the feature that replaces it, or null.
 */
export function replacedBy(features) {
  const key = (s) => fold(String(s || '')).replace(/[’']/g, "'").replace(/\s*\([^)]*\)\s*$/, '').trim();
  const gone = new Map();
  for (const f of features || []) for (const m of String(f.text || '').matchAll(/\breplaces (?:the )?([^.\n]{3,60}?) feature\b/gi)) {
    gone.set(key(m[1]), f.name);
    gone.set(key(m[1].replace(/^[A-Z][\w-]*[’']s\s+/, '')), f.name);   // "the Paladin’s Radiant Strikes feature": Radiant Strikes
  }
  return (name) => (gone.size ? gone.get(key(name)) || null : null);
}

/** "full" | "half" | "pact" | "none" from the class table's columns. */
export function casterType(entry) {
  const h = (entry?.table?.headers || []).map((x) => String(slotHead(x)).trim());
  if (h.some((x) => /^slot level$/i.test(x))) return 'pact';
  const nums = h.filter((x) => /^\d$/.test(x)).map(Number);
  if (!nums.length) return 'none';
  return Math.max(...nums) >= 6 ? 'full' : 'half';
}

/** A subclass that brings its own spellcasting (Eldritch Knight, Arcane Trickster...): "third". */
export function subclassCasterType(entry) {
  return (entry?.sections || []).some((s) => (s.items || []).some((it) => /^spellcasting$/i.test(String(it.name).trim()))) ? 'third' : 'none';
}

/** Spellcasting ability from the Spellcasting / Pact Magic feature text, e.g. "Charisma is your spellcasting ability". */
export function spellcastingAbility(...entries) {
  const re = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+is\s+(?:your|the)\s+spellcasting\s+ability|spellcasting\s+ability\s+(?:is|for[^.]{0,40}?is)\s+(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\b/i;
  for (const e of entries) for (const s of e?.sections || []) for (const it of s.items || []) {
    if (!/spellcasting|pact magic/i.test(it.name)) continue;
    const m = re.exec(it.text || '');
    if (m) return ABILITY_FROM_NAME[(m[1] || m[2]).toLowerCase()];
  }
  return null;
}

/** Spell slots for a single-class caster from its own table: [n1, n2, ...]. */
export function tableSlots(entry, level) {
  const row = tableRow(entry, level);
  if (!row) return [];
  const out = [];
  for (let i = 1; i <= 9; i++) out.push(cellNum(row[String(i)]));
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
}

/** Pact Magic slots from the Warlock table: { count, level }. */
export function pactSlots(entry, level) {
  const row = tableRow(entry, level);
  if (!row) return null;
  const k = Object.keys(row);
  const countKey = k.find((x) => /^spell slots$/i.test(x)), lvlKey = k.find((x) => /^slot level$/i.test(x));
  if (!countKey || !lvlKey) return null;
  return { count: cellNum(row[countKey]), level: cellNum(row[lvlKey]) };
}

/** Speed in feet from a species' "Speed" field ("30 feet"). */
export function speciesSpeed(entry) {
  const m = /(\d+)/.exec(entry?.fields?.Speed || '');
  return m ? +m[1] : null;
}

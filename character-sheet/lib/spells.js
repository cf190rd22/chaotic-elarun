/* Spells for the sheet: the character's own list resolved against the database, class spell
   lists read from the database's "Classes" field, and how many can be prepared. */
import { resolve, derive } from './engine.js';
import { spellLevel, isConcentration, isRitual } from './play.js';
import { fold } from './text.js';
import { featuresUpTo, replacedBy } from './library.js';
import { freeCastRest } from './levelup.js';
import { itemOff } from './equipment.js';
export { itemOff };
import { SPIRIT_CLASS, sojournerBaseList, spiritCantrips } from './spirits.js';

/** What an item's own text says about a spell it casts ("Fog Cloud (1st) (1 Charge)", "Cure Wounds (level 3)",
 * "can't be used to cast that spell again until the next dawn"): its fixed level, its charge cost and that charges tracker, once per dawn. */
const RARITY_ROW = /([A-Z][\w’'-]*(?: [\w’'-]+){0,2}) (?:Common|Uncommon|Rare|Very Rare|Legendary|Artifact)\b/g;
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** An item's text cut to what concerns this item: from a table shared by several items (Instruments of the Bards), only its own row and the row for all of them. */
export function itemOwnText(text, itemName, entryName = '') {
  const t = String(text || ''), f = fold(itemName || '').trim();
  if (!f || fold(entryName || '').trim() === f) return t;
  // A table with a row per item (tab-separated lines): keep its own row and the "All" row, drop the other items' rows.
  const lines = t.split('\n'), isRow = (l) => l.includes('\t') && /\t(?:Common|Uncommon|Rare|Very Rare|Legendary|Artifact|—|-)\t/i.test(l);
  const cell = (l) => fold(l.split('\t')[0]).trim();
  const ownLine = lines.findIndex((l) => isRow(l) && cell(l).length > 2 && (f.includes(cell(l)) || cell(l).includes(f)));
  if (ownLine >= 0) return lines.filter((l, i) => i === ownLine || !isRow(l) || cell(l) === 'all').join('\n');
  const rows = []; let m; RARITY_ROW.lastIndex = 0;
  while ((m = RARITY_ROW.exec(t))) rows.push({ at: m.index, name: fold(m[1]).trim() });
  const own = rows.findIndex((r) => r.name && (f.includes(r.name) || r.name.includes(f)));
  if (own < 0) return t;
  const head = t.slice(0, rows[0].at), end = (i) => (i + 1 < rows.length ? rows[i + 1].at : t.length);
  return head + ' ' + t.slice(rows[own].at, end(own));
}
/** What an item's text says about casting one spell from it: the level, the charges, a cost per level, once per dawn. */
export function itemSpellText(text, spellName, notes = '', longer = []) {
  let t = String(text || '').replace(/\s+/g, ' ');
  // Longer spell names that hold this one ("Delayed Blast Fireball" for Fireball, "Mass Cure Wounds") are masked first.
  for (const L of longer) t = t.replace(new RegExp(String(L).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'gi'), '¤');
  const nm = String(spellName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  const lvIn = (x) => { const k = /(\d)(?:st|nd|rd|th)|level\s*(\d)/i.exec(x || ''); return k ? +(k[1] || k[2]) : null; };
  let level = null, charges = null, perLevel = null;
  // "Barkskin (2nd) (1 Charge)", "Cure Wounds (level 3)", "Fireball (level 5 version)", "Wall of Fire (4 charges)"
  const m = new RegExp(`\\b${nm}\\s*\\(((?:at\\s+)?(?:level\\s*\\d|\\d(?:st|nd|rd|th))[^)]*)\\)(?:\\s*\\((\\d+)\\s*charges?\\))?`, 'i').exec(t);
  if (m) { level = lvIn(m[1]); if (m[2]) charges = +m[2]; }
  // "Cure Wounds (1 charge per spell level, up to level 4)": you choose the level and pay that many.
  const pb = new RegExp(`\\b${nm}\\s*\\((\\d+)\\s*charges?\\s+per\\s+spell\\s+level(?:[^)]*?(?:up to|maximum(?: of)?)\\s+(?:level\\s+)?(\\d))?[^)]*\\)`, 'i').exec(t);
  if (pb) perLevel = { per: +pb[1], max: pb[2] ? +pb[2] : null };
  const c2 = new RegExp(`\\b${nm}\\s*\\((?:expends?\\s+)?(\\d+)\\s*charges?\\b[^)]*\\)`, 'i').exec(t);
  if (charges == null && !perLevel && c2) charges = +c2[1];
  // A "Spell Charge Cost" table: "Fireball (level 5 version) 5", "Cure Wounds 1 charge per spell level (maximum 4 for a level 4 spell)"
  if (/charge cost/i.test(t)) {
    const pl = new RegExp(`\\b${nm}\\s+(\\d+)\\s+charges?\\s+per\\s+spell\\s+level(?:\\s*\\(maximum\\s+(\\d+)[^)]*\\))?`, 'i').exec(t);
    if (pl) perLevel = { per: +pl[1], max: pl[2] ? +pl[2] : null };
    else {
      const row = new RegExp(`\\b${nm}(?:\\s*\\(([^)]*)\\))?\\s+(\\d+)\\b(?!\\s*(?:(?:feet|foot|ft|minutes?|hours?|days?)\\b|d\\d|%))`, 'i').exec(t);
      if (row) { if (charges == null) charges = +row[2]; if (level == null && row[1]) level = lvIn(row[1]); }
    }
  }
  // Wand of Fireballs: "expend no more than 3 charges to cast Fireball ... For 1 charge, you cast the level 3 version ... increase the spell’s level by 1 for each additional charge"
  // Eyes of Charming: "expend 1 or more charges to cast Charm Person ... For 1 charge, you cast the level 1 version ... increase the spell’s level by one for each additional charge"; Hourglass of Slumber: "the 3rd-level version ... increase the spell slot level"
  const wf = new RegExp(`(?:no more than (\\d+)|\\d+ or more)(?: of [^.]{0,30}?)? charges[^.]{0,40}? cast (?:the )?${nm}[^.]*\\.\\s*For (\\d+) charges?, you cast the (?:level (\\d)|(\\d)(?:st|nd|rd|th)[- ]level) version[^.]*\\.\\s*You (?:can )?increase the spell(?:[’']?s)?(?: slot)? level by (?:1|one) for each additional charge`, 'i').exec(t);
  const total = +(/\b(?:has|have) (\d+) charges\b/i.exec(t)?.[1] || 0);
  if (wf && (wf[1] || total)) { const max = wf[1] ? +wf[1] : total, c0 = +wf[2], l0 = +(wf[3] || wf[4]); level = l0; charges = c0; perLevel = { from: l0, base: c0, max: Math.min(9, l0 + (max - c0)) }; }
  // Royal Incinerator: "fireball (3 or more charges) ... increase the spell slot level by one for each additional charge"
  const om = new RegExp(`\\b${nm}\\s*\\((\\d+) or more charges[^)]*\\)`, 'i').exec(t);
  if (om && !perLevel && total && /increase the spell(?:[’']?s)?(?: slot)? level by (?:1|one) for each additional charge/i.test(t)) { charges = +om[1]; perLevel = { base: +om[1], extra: total - +om[1] }; }
  // Harp of Valor: "expend no more than 5 charges to cast either the Magic Missile or Thunderwave spell ... the spell’s level is equal to the number of expended charges"
  const eq = new RegExp(`no more than (\\d+) charges to cast [^.]*\\b${nm}\\b[^.]*?(?:\\.|;)[^.]*level is equal to the number of (?:expended )?charges`, 'i').exec(t);
  if (eq && !perLevel) perLevel = { per: 1, max: Math.min(9, +eq[1]) };
  // "expend 1 charge to cast Gate", "expend 1 of the cube’s charges to cast one of the following spells"
  if (charges == null && !perLevel) {
    const ex = new RegExp(`expend (\\d+|one|two|three|four|five|six)(?: or more)? (?:of (?:the|its) [^.]{0,30}?)?charges?(?: \\([^)]*\\))?(?: [^.]{0,30}?)? (?:to|and) cast ([^.]{0,80})`, 'gi');
    let k; while ((k = ex.exec(t))) {
      if (new RegExp(`\\b${nm}\\b`, 'i').test(k[2]) || /\b(?:one of|the following|these|its) spells?\b|\bone of the following\b/i.test(k[2])) { charges = NUMW[k[1].toLowerCase()] ?? +k[1]; break; }
    }
  }
  // D&D Beyond's note on the spell itself ("1 Charge") when the item's text doesn't give a cost.
  const noteN = /\b(\d+)\s*charges?\b/i.exec(String(notes || ''));
  if (charges == null && !perLevel && noteN) charges = +noteN[1];
  // Once per dawn: said for every spell ("can't be used to cast that spell again"), for all its properties, or in the sentences just after this spell.
  const at = new RegExp(`\\b${nm}\\b`, 'i').exec(t), near = at ? t.slice(at.index, at.index + 380).split(/(?<=\.)\s+(?=(?:[A-Z][\w’'-]*\s?){1,4}\.\s)/)[0] : '';
  const once = /can[’']?t be used to cast (?:that|the same|this) spell again until the next dawn|(?:that|this) bead can[’']?t be used again until the next dawn|once one of these properties is used, that property can[’']?t be used again until the next dawn|can[’']?t cast (?:that|the same|this) spell again from (?:it|the \w+) until the next dawn/i.test(t)
    || /can[’']?t (?:be used|be cast|cast)[^.]{0,50}again until the next dawn|can[’']?t be used to cast (?:it|that|this)[^.]{0,30}until the next dawn|can[’']?t do so again until the next dawn/i.test(near);
  return { level, charges, perLevel, once };
}
/** A database entry that is this item's own form of a shared one: "Mac-Fuirmidh Cittern (Instrument of the Bards)", Variant of "Instrument of the Bards". */
function itemVariant(lib, name, base) {
  if (!lib?.all || !name) return null;
  const memo = lib.memo || new Map(), k = 'itemVariants';
  if (!memo.has(k)) memo.set(k, lib.all('item').filter((x) => x.fields?.['Variant of'] || /\([^)]*\)\s*$/.test(x.name)));
  const f = fold(name).trim(), b = fold(base || '').trim();
  const hits = memo.get(k).filter((x) => fold(x.name).trim().startsWith(f + ' ('));
  return hits.find((x) => b && fold(x.fields?.['Variant of'] || '').trim() === b) || hits.find((x) => x.fields?.['Variant of']) || hits[0] || null;
}
/** Spell names in the database that hold this one inside them ("Delayed Blast Fireball" for "Fireball"). */
function longerSpellNames(lib, name) {
  if (!lib?.all) return [];
  const memo = lib.memo || new Map(), k = 'longerSpells';
  if (!memo.has(k)) memo.set(k, [...new Set(lib.all('spell').map((e) => e.name))]);
  const f = fold(name).trim();
  return memo.get(k).filter((n) => { const g = fold(n).trim(); return g !== f && new RegExp(`\\b${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(g); });
}
/** An inventory item's own text (desc, notes) and its database text cut to this item's row. */
export function itemTexts(c, lib, it) {
  // Its database entry: its own form of a shared item first ("Mac-Fuirmidh Cittern (Instrument of the Bards)"), then the
  // entry it's linked to, then its name.
  let e = itemVariant(lib, it.name, it.entry) || (it.entry && lib?.find?.('item', it.entry)) || resolve(c, lib, 'item', it.ref?.name || it.name).entry;
  // A stub entry with no text (a name listed in one book, its text in another): read the one of the same name that has it.
  if (e && !String(e.text || e.desc || '').trim() && lib?.all) e = lib.all('item').find((x) => fold(x.name) === fold(e.name) && String(x.text || x.desc || '').trim()) || e;
  // Its own text first (an old sheet's "Barkskin (2nd) (1 Charge)"), then the database entry cut to this item's row.
  const own = [it.desc, it.notes].filter((x) => typeof x === 'string' && x).join('\n');
  const dbText = itemOwnText([e?.text, e?.desc, e?.fields?.Spells ? `Spells: ${e.fields.Spells}` : ''].filter((x) => typeof x === 'string' && x).join('\n'), it.name, e?.name);
  return { own, dbText, entry: e };
}
/**
 * The spells an item's text says it casts, as named in your database: "cast one of the following spells: Fly,
 * Invisibility, Levitate…", a list of "Fire Storm (7th)" lines, "a Spell Charge Cost" table, "expend 1 charge to cast
 * Gate", "you can use an action to cast the Fireball spell". Only names that are spells in the database count.
 */
export function itemSpellNames(text, lib) {
  if (!lib?.all || !text) return [];
  const memo = lib.memo || new Map(), k = 'spellNameMap';
  if (!memo.has(k)) memo.set(k, new Map(lib.all('spell').map((e) => [fold(e.name).replace(/[’']/g, "'").trim(), e.name])));
  const names = memo.get(k);
  const t = String(text).replace(/[’]/g, "'");
  const out = [], add = (raw) => {
    const x = fold(String(raw || '').replace(/^(?:the|a|an|either|or|and)\s+/i, '').replace(/\s+spells?$/i, '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/[*_]/g, '')).replace(/[’']/g, "'").trim();
    const n = names.get(x); if (n && !out.includes(n)) out.push(n);
    return !!n;
  };
  // Commas first, so "Protection from Evil and Good" stays whole; "Fly or Levitate" is split only when it isn't a spell.
  const addList = (txt) => { for (const part of String(txt).split(/,\s*/)) { const p = part.replace(/^(?:and|or)\s+/i, ''); if (!add(p)) for (const q of p.split(/\s+(?:and|or)\s+/)) add(q); } };
  // "the following spells: A, B, and C." / "one of these spells: A, B, or C"
  for (const m of t.matchAll(/(?:following|these) spells?(?: from it)?\s*(?:\([^)]*\))?\s*:\s*([^.\n]+)/gi)) addList(m[1]);
  // A "Spells: A, B, C" line (the database's Spells field)
  for (const m of t.matchAll(/^\s*Spells\s*(?:\([^)]*\))?\s*:\s*(.+)$/gim)) addList(m[1]);
  // A table row: any cell that is a spell ("Mage Armor\t1", "1-6\tBead of Blessing\tBless")
  // A table's first row is its column titles ("Dragon\tResistance"), not spells.
  if (/\bcast|\bspells?\b/i.test(t)) { const ls = t.split('\n'); ls.forEach((line, i) => { if (line.includes('\t') && i && ls[i - 1].includes('\t')) for (const cell of line.split('\t')) add(cell); }); }
  // "cast the level 5 version of Magic Missile"
  for (const m of t.matchAll(/version of ((?:[A-Z][\w'-]*\s*){1,5})/g)) { const w = m[1].trim().split(/\s+/); for (let n = w.length; n > 0; n--) { const b = out.length; add(w.slice(0, n).join(' ')); if (out.length > b) break; } }
  // A line per spell: "Fire Storm (7th)", "Shillelagh (Cantrip)", "Cure Wounds (level 3) (1 Charge)", "Fireball (level 5 version) 5"
  for (const line of t.split('\n')) { const m = /^\s*(?:[-•*]\s*)?([A-Z][^()\t\n:]{1,60}?)\s*\((?:\d+(?:st|nd|rd|th)|cantrip|level\s*\d)[^)]*\)/i.exec(line); if (m) add(m[1]); }
  // "cast the Fireball spell", "to cast Gate", "cast Fly or Levitate from it"
  // "cast either Maze (save DC 18) or Teleport from it": brackets after a name left out.
  for (const m of t.replace(/\s*\([^)]*\)/g, '').matchAll(/\bcast (?:the |either )?((?:[A-Z][\w'\/-]*(?:\s+(?:of|from|and|or|the|with|to|into|without|in|on|at|for|by|a)\b)?\s*){1,7})/g)) {
    // "the Meld into Stone or Stone Shape spell": each side of "or", longest name first.
    for (const side of m[1].trim().split(/\s+or\s+/)) { const words = side.trim().split(/\s+/); for (let n = words.length; n > 0; n--) if (add(words.slice(0, n).join(' '))) break; }
  }
  return out;
}
/** The spells an item casts that aren't yet on the character's list from it: { names, missing }. */
export function itemSpellsFor(c, lib, it) {
  const { own, dbText } = itemTexts(c, lib, it);
  const names = [...new Set([...itemSpellNames(own, lib), ...itemSpellNames(dbText, lib)])];
  const have = new Set((c.spells || []).filter((s) => fold(s.from || '') === fold(it.name)).map((s) => fold(s.name)));
  return { names, missing: names.filter((n) => !have.has(fold(n))) };
}
/** The character with an item's missing spells added: each from the item, prepared, once per dawn where its text says so. */
export function addItemSpells(c, lib, it, only = null) {
  const { missing } = itemSpellsFor(c, lib, it);
  const pick = only ? missing.filter((n) => only.includes(n)) : missing;
  if (!pick.length) return c;
  const next = { ...c, spells: [...(c.spells || [])] };
  for (const name of pick) {
    const s = { name, from: it.name, prepared: true, always: false };
    const r = itemSpellRule(next.inventory ? next : c, lib, s);
    const lvl = spellLevel(resolve(c, lib, 'spell', name).entry || {});
    if (r?.once && lvl > 0) s.single = { reset: 'long', used: false };
    next.spells.push(s);
  }
  return next;
}
export const BOOK_SOURCE = /^(spellbook|spell book|book of shadows|book of ancient secrets)$/;
export function itemSpellRule(c, lib, s) {
  if (!s?.from || !(c.inventory || []).length) return null;
  // A Wizard's spellbook and a Pact of the Tome's Book of Shadows hold the class's own spells: carried, never
  // equipped, and their spells aren't cast from the item (2024: prepared from the book / prepared while it's on you).
  if (BOOK_SOURCE.test(fold(s.from).trim())) return null;
  const it = c.inventory.find((x) => fold(x.name) === fold(s.from));
  if (!it) return null;
  const { own, dbText } = itemTexts(c, lib, it);
  const longer = longerSpellNames(lib, s.name);
  const a = itemSpellText(own, s.name, '', longer), b = itemSpellText(dbText, s.name, s.notes, longer);
  const pick = (k) => (a[k] != null && a[k] !== false ? a[k] : b[k]);
  const tr = (it.chargesKey && (c.trackers || []).find((t) => t.key === it.chargesKey)) || (c.trackers || []).find((t) => (!t.item || t.item === it.id) && fold(t.label).startsWith(fold(it.name)));
  const rule = { level: pick('level'), charges: pick('charges'), perLevel: a.perLevel || b.perLevel, once: a.once || b.once, key: tr?.key || it.chargesKey || null, off: itemOff(lib, it) };
  return rule.level || rule.charges != null || rule.perLevel || rule.once || rule.off ? rule : null;
}
/** A stored spell with what its item says filled in where the player hasn't set it (null = set to none on purpose). */
export function withItemRule(c, lib, s, base = null) {
  const r = itemSpellRule(c, lib, s);
  if (!r) return s;
  const lvl = base ?? spellLevel(resolve(c, lib, 'spell', s.name).entry || s.data || s);
  const out = { ...s, itemRule: r, ...(r.off ? { itemOff: r.off } : {}) };
  if (r.level && r.level >= lvl) out.fixedLevel = r.level;
  if (r.perLevel && r.key && s.charge === undefined) {
    // You choose the level and pay that many charges: "1 charge per spell level (maximum 4)", Wand of Fireballs' extra charges.
    const pl = r.perLevel, from = pl.from || lvl;
    const top = pl.from ? pl.max : pl.extra != null ? Math.min(9, lvl + pl.extra) : (pl.max || 9);
    const cost = (L) => (pl.base != null ? pl.base + (L - from) : pl.per * L);
    out.itemLevels = []; for (let L = from; L <= top; L++) out.itemLevels.push({ level: L, n: cost(L) });
    delete out.fixedLevel;
  } else if (s.charge === undefined && r.charges && r.key) out.charge = { key: r.key, n: r.charges, auto: true };
  if (s.single === undefined && !s.free && r.once && lvl > 0) out.single = { reset: 'long', used: false, auto: true };
  return out;
}

/** The character's spells with their database entry (or their own copy), sorted by level then name. */
/** The tracker a spell's free casts come out of, when its trait counts them in one ("Forest Gnome … cast it without a spell
 *  slot a number of times equal to your Proficiency Bonus": the Forest Gnome tracker). Set when the lineage is picked;
 *  found from the species text for characters made before that. null: the spell counts its own free uses. */
export function freeTrackerKey(c, lib, s) {
  if (!s?.free) return null;
  if (s.free.tracker) return (c.trackers || []).some((t) => t.key === s.free.tracker) ? s.free.tracker : null;
  if (s.origin !== 'species') return null;
  const e = lib.find('species', c.species);
  if (!e) return null;
  const paras = [e.text || '', ...(e.sections || []).map((x) => x.text || '')].join('\n').split(/\n+/);
  for (const t of (c.trackers || []).filter((x) => x.origin === 'species' && (x.link || x.label))) {
    const head = fold(t.link || t.label);
    const para = paras.find((l) => fold(l).replace(/^[^a-z0-9]+/, '').startsWith(head));
    if (para && fold(para).includes(fold(s.name)) && /without a spell slot/i.test(para) && /number of times/i.test(para)) return t.key;
  }
  return null;
}

/**
 * Mystic Arcanum: a class feature that gives one spell of each of some levels, each cast once per Long Rest without a
 * spell slot. Read from its text ("Choose one level 6 Warlock spell as this arcanum… when you reach Warlock levels 13
 * (level 7 spell), 15 (level 8 spell), and 17 (level 9 spell)"): [{ cls, feature, levels: [6, 7…] (reached so far) }].
 */
export function arcanumLevels(c, lib) {
  const n = {};
  for (const l of c.levels || []) if (l && l.cls) n[l.cls] = (n[l.cls] || 0) + 1;
  const out = [];
  for (const [cls, lvl] of Object.entries(n)) {
    const e = lib.find('class', cls);
    for (const f of e ? featuresUpTo(e, lvl) : []) {
      const t = String(f.text || ''), m = /choose one level (\d) ([a-z]+) spell as (?:this|your) arcanum/i.exec(t);
      if (!m) continue;
      const levels = [+m[1]];
      for (const x of t.matchAll(/\b(\d+) \(level (\d) spell\)/gi)) if (lvl >= +x[1]) levels.push(+x[2]);
      out.push({ cls, feature: f.name, list: m[2], levels: [...new Set(levels)].sort((a, b) => a - b) });
    }
  }
  return out;
}

/** The character's spells, worked out. { all: true } keeps an unattuned item's spells too (they're hidden otherwise). */
export function characterSpells(c, lib, { all = false } = {}) {
  const lvl = (c.levels || []).length;
  return (c.spells || []).map((s, index) => {
    const base = resolve(c, lib, 'spell', s.name).entry || s.data || null;
    // The player's own numbers for this spell (damage dice, type, range, an extra die): on a copy, never the database.
    const entry = base && s.own ? { ...base, own: s.own, fields: { ...(base.fields || {}), ...(s.own.range ? { Range: s.own.range } : {}) } } : base;
    const lv0 = spellLevel(entry || s);
    s = withItemRule(c, lib, s, lv0);
    return {
      ...s, index, entry, missing: !entry,
      level: spellLevel(entry || s), concentration: isConcentration(entry || s), ritual: isRitual(entry),
    };
  }).map((s, _, all) => {
    // Free casts counted on a trait's tracker: the spell shows (and spends) the tracker's uses.
    const key = freeTrackerKey(c, lib, s);
    if (!key) return s;
    const tr = (all.d ||= derive(c, lib)).trackers.find((t) => t.key === key);
    if (!tr || !tr.active) return s;
    return { ...s, free: { ...s.free, tracker: key, n: Math.max(1, tr.max), usedN: tr.used, used: tr.left <= 0 } };
  }).filter((s) => !(s.minLevel && lvl < s.minLevel))   // species spells that arrive at character level 3 or 5
    // An item's spells only while the item is in use: equipped, or attuned if it needs attunement. Otherwise they
    // aren't shown anywhere (Actions, Spells, search) until you equip or attune it.
    .filter((s) => all || !s.itemOff)
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

/** Spells on a class's list in the database, up to a spell level. */
export function classSpellList(lib, cls, maxLevel = 9, extra = []) {
  const want = fold(cls).trim();
  let list = lib.all('spell').filter((e) => String(e.fields?.Classes || '').split(/\s*,\s*/).some((x) => fold(x).trim() === want));
  // A class no spell in the database names yet (the Sojourner): its list from the class text.
  if (!list.length && want === fold(SPIRIT_CLASS)) list = sojournerBaseList().map((n) => lib.find('spell', n)).filter(Boolean);
  // Spells added to the list for this character (a Sojourner's spirits).
  const ids = new Set(list.map((e) => e.id));
  for (const n of extra) { const e = lib.find('spell', n); if (e && !ids.has(e.id)) { ids.add(e.id); list.push(e); } }
  return list.filter((e) => spellLevel(e) <= maxLevel)
    .sort((a, b) => spellLevel(a) - spellLevel(b) || a.name.localeCompare(b.name));
}

/** Highest spell level a class can cast at its level (from slots or Pact Magic). */
export function maxSpellLevel(d) {
  return Math.max(d.slots.length, d.pact ? d.pact.level : 0);
}

/** Cantrips and prepared spells allowed per class, read from the class table columns. */
export function prepLimits(d) {
  const out = {};
  for (const [cls, cols] of Object.entries(d.columns)) {
    const get = (re) => { const k = Object.keys(cols).find((h) => re.test(h)); return k ? parseInt(cols[k], 10) || 0 : null; };
    const prepared = get(/^(?:prepared spells|spells known)$/i), cantrips = get(/^cantrips( known)?$/i);
    if (prepared !== null || cantrips !== null) out[cls] = { prepared, cantrips };
  }
  return out;
}

/** How many of a class's spells are prepared now: { cantrips, prepared } (always-prepared spells don't count). */
export function prepCounts(list, cls) {
  const mine = list.filter((s) => fold(s.from || '').trim() === fold(cls).trim() && s.prepared && !s.always);
  return { cantrips: mine.filter((s) => s.level === 0).length, prepared: mine.filter((s) => s.level > 0).length };
}

/**
 * Whether a spell can be cast with spell slots. Spells from a spellcasting class can; spells from a
 * feat or species with a free casting can too (2024 rules: "you can also cast it using any spell
 * slots you have"). Spells from a magic item, or with only a single use, can't: they are cast from
 * the item, once, as the old sheet's "1×" spells.
 */
export function castsWithSlots(c, d, s) {
  if (s.level === 0) return false;
  if (s.grant === 'ritual') return false;   // "only as a Ritual"
  if (s.single) return false;   // a single use is that, never a spell slot (even when the spell is on a class list)
  const from = fold(s.from || '').trim();
  if ((d.casting || []).some((x) => fold(x.cls).trim() === from)) return true;
  const fromItem = from === 'item' || s.origin === 'item' || (c.inventory || []).some((it) => fold(it.name).trim() === from);
  if (fromItem || s.single) return false;
  return true;
}

export { canRitual } from './play.js';

/* ----- Spells a subclass always has prepared (Domain, Circle, Oath, Patron, Sorcerous Origin spells) ----- */
export const LAND_TYPES = ['arid', 'polar', 'temperate', 'tropical'];

/**
 * The rows of a "… Spells" feature's table: [{ level, names }]. Circle of the Land has one table per land
 * ("Arid Land", "Polar Land"…): only the chosen land's rows are given (none if no land is chosen yet).
 */
export function subclassSpellRows(text, land = null, column = null) {
  const out = [];
  const lines = String(text || '').split('\n');
  // Only the rows of a table headed "Cleric Level\tSpells": never a d6 table of flavour after it (Clockwork Sorcery's
  // "Manifestations of Order"). A feature with no such header is read as before: every "3\tName, Name" row.
  const headed = lines.some((l) => SPELL_HEAD.test(l));
  let cur = null, lands = false, inTable = !headed, cols = null;
  for (const raw of lines) {
    const l = raw.trim();
    const lm = /^(Arid|Polar|Temperate|Tropical) Land$/i.exec(l);
    if (lm) { cur = lm[1].toLowerCase(); lands = true; inTable = true; continue; }
    if (SPELL_HEAD.test(l)) { inTable = true; cols = l.split('\t').slice(1).map((x) => x.trim()); continue; }
    const m = /^(\d{1,2})\t(.+)$/.exec(raw.replace(/\s{2,}/g, '\t'));
    if (!m) { if (l && headed) inTable = false; continue; }
    if (!inTable || (lands && cur !== land)) continue;
    // Several columns (Oath of the Ebon Blade: "Spells (All)", "Spells (Blood)"…): the All column, and the one chosen.
    const cells = m[2].split('\t');
    const take = cols && cols.length > 1 && cells.length > 1
      ? cells.filter((_, i) => /\(all\)/i.test(cols[i] || '') || (column && fold(columnName(cols[i] || '')) === fold(column)))
      : [m[2]];
    const names = take.flatMap((x) => x.split(/\s*,\s*(?![^()]*\))/)).map((x) => x.replace(/^\*+|[.*]+$/g, '').trim()).filter(Boolean);
    if (names.length) out.push({ level: +m[1], names });
  }
  return out;
}
const SPELL_HEAD = /^[A-Z][a-z]+ Level\t/;
const columnName = (h) => String(h || '').replace(/^Spells?\s*\((.+)\)$/i, '$1').trim();
/** The columns of a subclass spell table to choose between (not "All"): ['Blood', 'Frost', 'Unholy'], or []. */
export function spellTableChoices(text) {
  const h = String(text || '').split('\n').map((l) => l.trim()).find((l) => SPELL_HEAD.test(l));
  const cols = h ? h.split('\t').slice(1).map((x) => x.trim()) : [];
  return cols.length > 1 ? cols.filter((x) => !/\(all\)/i.test(x)).map(columnName) : [];
}
/** Each subclass whose spells depend on a column the player chooses: [{ subclass, options, chosen }]. */
export function spellColumnChoices(c, lib) {
  return subclassSpellFeatures(c, lib).map(({ subclass, it }) => ({ subclass, feature: it.name, options: spellTableChoices(it.text), chosen: c.play?.spellColumn?.[subclass] || null })).filter((x) => x.options.length);
}
/** A spell the table names without its wizard ("Hideous Laughter" for "Tasha’s Hideous Laughter"): the one it can only mean. */
function spellByName(lib, n) {
  const e = lib.find('spell', n); if (e) return e;
  const k = fold(n).trim(); if (k.length < 6) return null;
  const hits = lib.all('spell').filter((x) => fold(x.name).endsWith(' ' + k) && /^[a-z]+s$/.test(fold(x.name).slice(0, -k.length - 1)));
  return hits.length === 1 ? hits[0] : null;
}
/** Whether a feature is a table of spells always prepared. */
export const isSubclassSpellFeature = (it) => /spells$/i.test(it?.name || '') && /always have (?:the|certain|these|those)?\s*(?:listed )?spells|have the spells listed|you thereafter always have/i.test(it?.text || '') && /^\d{1,2}\t/m.test(it?.text || '');
/** Whether this character's subclass asks for a land type (Circle of the Land). */
export function needsLand(c, lib) {
  return subclassSpellFeatures(c, lib).some(({ it }) => /^(Arid|Polar|Temperate|Tropical) Land$/im.test(it.text));
}
function subclassSpellFeatures(c, lib) {
  const count = new Map(), sub = new Map();
  for (const l of c.levels || []) { count.set(l.cls, (count.get(l.cls) || 0) + 1); if (l.subclass) sub.set(l.cls, l.subclass); }
  const out = [];
  for (const [cls, level] of count) {
    const name = sub.get(cls) || (c.subclasses || {})[cls];
    if (!name) continue;
    const e = resolve(c, lib, 'subclass', name).entry;
    for (const s of e?.sections || []) for (const it of s.items || []) if ((!it.level || it.level <= level) && isSubclassSpellFeature(it)) out.push({ cls, level, subclass: e.name, it });
  }
  return out;
}
/** The spells the subclass gives now: [{ name, from: subclass, cls }], plus every other feature's "always have … prepared". */
export function subclassSpells(c, lib) {
  const land = c.play?.landType || null, out = [];
  for (const { cls, level, subclass, it } of subclassSpellFeatures(c, lib)) {
    for (const r of subclassSpellRows(it.text, land, c.play?.spellColumn?.[subclass] || null)) if (r.level <= level) for (const n of r.names) {
      // "Conjure Elemental (Cold damage only)": the database's spell, with what the table limits it to.
      const lim = /^(.+?)\s*\(([^)]+)\)$/.exec(n), e = spellByName(lib, n) || (lim && spellByName(lib, lim[1]));
      out.push({ name: e ? e.name : n, from: subclass, cls, ...(lim && e && fold(e.name) !== fold(n) ? { limit: lim[2].replace(/;/g, ',') } : {}) });
    }
  }
  return [...out, ...featureSpells(c, lib), ...spiritCantrips(c, lib)];
}

/**
 * "You always have the Hunter’s Mark spell prepared" and the like, in class features, subclass features without a
 * table (College of Glamour, Oath of the Ebon Blade…) and feats (Telepathic, Familiar Friend…), up to the
 * character's level. A feature with three or more such sentences is a list of options (Circle of Flowers' forms):
 * those come from the option the player picks, not from here. Species spells are granted when the species is chosen.
 */
export function alwaysPreparedNames(text, lib) {
  // "You always have that spell and the Misty Step spell prepared" (Fey Touched): the named one.
  const ms = [...String(text || '').matchAll(/always have (?:that spell and |those spells and |it and )?the ([A-Z][^.]*?) spells? prepared/g)];
  if (ms.length >= 3) return [];
  const out = [];
  for (const m of ms) {
    for (let part of m[1].split(/\s*,\s*/)) {
      part = part.replace(/^and\s+/i, '').trim();
      if (!part) continue;
      const whole = lib.find('spell', part);
      if (whole) { out.push(whole.name); continue; }
      for (const p of part.split(/\s+and\s+/)) { const e = lib.find('spell', p.trim()); out.push(e ? e.name : p.trim()); }
    }
  }
  return out;
}
/**
 * Spells a feature lets you cast with its own points, not slots: "You can take a Magic action and expend 1 Focus Point to
 * cast Detect Evil and Good or Protection from Evil and Good", and spells it says you know ("You know the Mage Hand spell").
 * [{ name, cost: { label: 'Focus Points', n } | null }]
 */
const LIMIT = /\bOnce you (?:use|have used) this (?:feature|benefit)|can(?:'|’|no)t (?:use|do) (?:it|this|so|this feature) again until you finish|a number of times equal to|You can cast it in that way/i;
export function pointSpells(text, lib) {
  const t = String(text || '').replace(/\s+/g, ' '), out = [];
  const N = { one: 1, two: 2, three: 3, four: 4, five: 5, a: 1, an: 1 };
  const names = (list) => {
    const got = [];
    for (let part of list.replace(/^\s*the\s+/i, '').replace(/\b(?:spells?|cantrips?)\b/gi, ' ').replace(/,?\s+and the\s+/gi, ' and ').split(/\s*,\s*|\s+or\s+/)) {
      part = part.replace(/^\s*(?:and|or)\s+/i, '').replace(/\s+/g, ' ').trim();
      if (!part) continue;
      const e = lib.find('spell', part);
      if (e) { got.push(e.name); continue; }
      for (const p of part.split(/\s+and\s+/)) { const x = lib.find('spell', p.trim()); if (x) got.push(x.name); }
    }
    return got;
  };
  if ((t.match(/\bPrerequisite:/g) || []).length >= 2) return [];   // a list of options to pick from (invocations), not spells you get
  for (const m of t.matchAll(/\bexpend (\d+|one|two|three|four|five|a|an) (?:uses? of (?:your |this class's )?)?([A-Za-z][A-Za-z’' ]*?) to cast ([^.;]+?)(?:\.|;| as | at | without | using |, and you|$)/g)) {
    const n = +m[1] || N[m[1].toLowerCase()] || 1;
    let label = m[2].trim().replace(/^.*\bspell slot or (?:a |one )?(?:uses? of (?:your )?)?/i, '').replace(/\bPoint$/, 'Points').replace(/\bDie$/, 'Dice').replace(/\b(\w)/, (x) => x.toUpperCase());
    for (const name of names(m[3])) out.push({ name, cost: { label, n } });
  }
  const ab = (/\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) is your spellcasting ability\b/.exec(t) || [])[1];
  if (ab) for (const x of out) x.ability = ab.slice(0, 3).toUpperCase();
  for (const m of t.matchAll(/\b[Yy]ou (?:also )?(?:know|learn) the ([A-Z][A-Za-z’' ]+?) (?:spell|cantrip)s?\b/g)) for (const name of names(m[1])) if (!out.some((x) => x.name === name)) out.push({ name, cost: null, ...(ab ? { ability: ab.slice(0, 3).toUpperCase() } : {}) });
  // "spend 3 Jinx Points to cast Bestow Curse" (spend, not expend).
  for (const m of t.matchAll(/\bspend (\d+|one|two|three|four|five|a|an) ([A-Z][A-Za-z’' ]*?(?:Points?|Dice|Die)) to cast ([^.;]+?)(?:\.|;| as | at | without | using |, and you|$)/g)) {
    const n = +m[1] || N[m[1].toLowerCase()] || 1, label = m[2].trim().replace(/\bPoint$/, 'Points').replace(/\bDie$/, 'Dice');
    for (const name of names(m[3])) if (!out.some((x) => x.name === name)) out.push({ name, cost: { label, n }, ...(ab ? { ability: ab.slice(0, 3).toUpperCase() } : {}) });
  }
  // Casting it another way: "You can cast Zone of Truth without expending a spell slot", "cast the Beast Sense and Speak with
  // Animals spells but only as Rituals", "cast the Barkskin spell on yourself once a day without expending a spell slot",
  // "you have the Guidance and Guiding Bolt spells prepared". Not "When you cast …" (that changes a spell you have).
  let last = [];
  for (const sen of t.split(/(?<=[.!?])\s+/)) {
    // Skip when the first "cast" is "When you cast …" (that changes a spell you have, it doesn't give one).
    if (!/\bcast|spells? prepared|cantrips? prepared/i.test(sen) || /^[^]*?\bcast/i.exec(sen)?.[0].match(/\b(?:when(?:ever)?|if|after|before|until) you cast$/i)) continue;
    const ab2 = (/\busing (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) as (?:the|your) spellcasting (?:ability|modifier)/i.exec(sen) || [])[1] || ab;
    const extra = ab2 ? { ability: ab2.slice(0, 3).toUpperCase() } : {};
    let m = /\b(?:always )?have the ([A-Z][^.]*?) (?:spells?|cantrips?) prepared/.exec(sen);
    if (m && (!/^always/.test(m[0]) || /cantrip/.test(m[0]))) for (const name of names(m[1])) if (!out.some((x) => x.name === name)) out.push({ name, cost: null, ...extra });
    // "You always have the Hunter’s Mark spell prepared. You can cast it twice …": "it" is that spell.
    if (m) last = names(m[1]);
    const after = m ? sen.slice(m.index + m[0].length) : sen;
    m = /\bcast (?:the )?([A-Z][A-Za-z’' ,]*?(?: (?:and|or) [A-Z][A-Za-z’' ]*?)*)(?: spells?| cantrips?)?(?= on | once| but only| without| using| as a| at will|,(?! (?:and |or )?[A-Z])|\.| requiring| targeting)/.exec(after);
    // "You can also cast it once without a spell slot": the spell the sentence before named.
    const k = [...sen.matchAll(/\b(?:learn|know) (?:the )?([A-Z][A-Za-z’' ]+?)(?: spell| cantrip|,|\.| without| as)/g)].flatMap((x) => names(x[1]));
    if (k.length) last = k;
    const list = m ? names(m[1]) : /\bcast (?:it|them)\b/.test(after) ? last : [];
    if (m && list.length) last = list;
    if (!list.length) continue;
    const ritual = /\bonly as (?:a )?Rituals?\b/i.test(sen);
    const noSlot = /without (?:expending |using )?(?:a )?spell slots?|no spell slot|at will/i.test(sen);
    // A set number of casts that come back on a rest (Favored Enemy: "cast it twice … regain all expended uses") are the feature's own uses.
    const counted = /\b(?:twice|three times|four times|five times|a number of times)\b/i.test(sen) && /\bregain (?:all )?(?:expended|spent) uses\b/i.test(t);
    const viaFeature = counted || /\buse this (?:feature|benefit) to cast\b|\b(?:used|use) for this feature\b/i.test(sen) || (!/\bonce\b/i.test(sen.replace(/minimum of once/gi, '')) && LIMIT.test(t));
    const once = /\bonce\b/i.test(sen.replace(/minimum of once/gi, '')) || /\bonce (?:per|a) day\b/i.test(t);
    if (!(ritual || noSlot || viaFeature || /\b(?:immediately|you) cast\b/.test(sen))) continue;
    const how = ritual ? { grant: 'ritual' } : viaFeature ? { grant: 'feature' } : once ? { grant: 'free', reset: /Short or Long Rest|Short Rest/i.test(t) ? 'short' : 'long' } : { grant: 'atWill' };
    for (const name of list) { const had = out.find((x) => x.name === name); if (!had) out.push({ name, cost: null, ...extra, ...how }); else if (!had.cost) Object.assign(had, extra, how); }
  }
  return out;
}
export function featureSpells(c, lib) {
  const count = new Map(), sub = new Map(), out = [];
  for (const l of c.levels || []) { count.set(l.cls, (count.get(l.cls) || 0) + 1); if (l.subclass) sub.set(l.cls, l.subclass); }
  const scan = (items, level, from, cls) => {
    for (const it of items) {
      if (it.level && it.level > level) continue;
      if (/options?$/i.test(it.name || '') || isSubclassSpellFeature(it)) continue;
      for (const n of alwaysPreparedNames(it.text, lib)) out.push({ name: n, from, cls });
      for (const x of pointSpells(it.text, lib)) {
        const cost = x.cost || (x.grant === 'feature' ? { label: String(it.name || '').replace(/\s*\(.*?\)\s*$/, '').trim(), n: 1 } : null);
        // Already given by "always have … prepared" in the same feature (Favored Enemy): add how else it's cast.
        const had = out.find((o) => o.name === x.name && o.from === from);
        if (had) { if (cost && !had.cost) had.cost = cost; continue; }
        out.push({ name: x.name, from, cls, ...(cost ? { cost } : {}), ...(x.ability ? { ability: x.ability } : {}), ...(x.grant && x.grant !== 'feature' ? { grant: x.grant } : {}), ...(x.reset ? { reset: x.reset } : {}) });
      }
    }
  };
  for (const [cls, level] of count) {
    const ce = resolve(c, lib, 'class', cls).entry;
    const sn = sub.get(cls) || (c.subclasses || {})[cls];
    const se = sn && resolve(c, lib, 'subclass', sn).entry;
    // A feature another replaces gives no spells (Ebon Blade's Runic Smite for Paladin’s Smite: Rune Strike, not Divine Smite).
    const rep = replacedBy([...featuresUpTo(ce, level), ...featuresUpTo(se, level)]);
    const items = (e) => (e.sections || []).flatMap((s) => s.items || []).filter((it) => !rep(it.name));
    if (ce) scan(items(ce), level, cls, cls);
    if (se) scan(items(se), level, se.name, cls);
  }
  for (const f of c.feats || []) {
    const base = String(f.name || '').replace(/\s*\([^)]*\)\s*$/, '');
    const fe = resolve(c, lib, 'feat', f.name).entry || resolve(c, lib, 'feat', base).entry;
    // Cast once without a slot until a rest, as the feat's chosen spells are (Fey Touched's Misty Step).
    const fr = fe && freeCastRest(fe.text);
    if (fe) for (const n of alwaysPreparedNames(fe.text, lib)) out.push({ name: n, from: f.name, ...(fr ? { grant: 'free', reset: fr.reset } : {}) });
  }
  return out;
}
/**
 * Keep the character's list in step: add the subclass spells it should have (marked auto), drop auto ones it
 * no longer should (a level down, a new land after a Long Rest). A spell the player already has from elsewhere
 * isn't added twice. Returns { character, added, removed } (the same character if nothing changed).
 */
/** How a feature lets you cast it, as spell fields: a free cast per rest, ritual only, or no slot at all. */
function grantOf(w, had = null) {
  if (w.grant === 'free') return { free: { ...(had && had.n > 1 ? { n: had.n, usedN: had.usedN || 0 } : {}), reset: w.reset || 'long', used: !!(had && had.used) } };
  if (w.grant === 'ritual' || w.grant === 'atWill') return { grant: w.grant };
  return {};
}
export function syncSubclassSpells(c, lib) {
  const want = subclassSpells(c, lib), have = c.spells || [];
  const key = (s) => fold(s.name).trim() + '|' + fold(s.from || '').trim();
  const wantKeys = new Set(want.map(key));
  const removed = have.filter((s) => s.auto === 'subclass' && !wantKeys.has(key(s)));
  // Two features giving the same spell: once is enough.
  const seen = new Set();
  for (let i = want.length - 1; i >= 0; i--) { const k = fold(want[i].name).trim(); if (seen.has(k)) want.splice(i, 1); else seen.add(k); }
  const names = new Set(have.filter((s) => !removed.includes(s)).map((s) => fold(s.name).trim()));
  const added = want.filter((w) => !names.has(fold(w.name).trim()) && !have.some((s) => key(s) === key(w)));
  // A spell the player had already prepared themselves that a feature now gives: it stops counting against their
  // limit (marked granted), and counts again if the feature goes (a level down).
  const wantNames = new Set(want.map((w) => fold(w.name).trim()));
  const cover = have.filter((s) => !s.auto && !s.always && s.prepared && !s.origin && wantNames.has(fold(s.name).trim())).map((s) => have.indexOf(s));
  const uncover = have.filter((s) => s.granted && !wantNames.has(fold(s.name).trim())).map((s) => have.indexOf(s));
  // A feature's own cost for a spell it gives (Psionic Prowess: 2 Focus Points), kept on the sheet's copy.
  const sig = (s) => JSON.stringify([s.cost || null, s.grant === 'free' ? null : s.grant || null, s.free ? s.free.reset : s.grant === 'free' ? s.reset : null]);
  const costFix = have.map((s, i) => [s, i]).filter(([s]) => s.auto === 'subclass' && !removed.includes(s)).map(([s, i]) => [i, want.find((w) => fold(w.name).trim() === fold(s.name).trim()) || {}]).filter(([i, w]) => sig(have[i]) !== sig(w));
  if (!removed.length && !added.length && !cover.length && !uncover.length && !costFix.length) return { character: c, added, removed };
  const next = JSON.parse(JSON.stringify(c));
  for (const [i, w] of costFix) { const s = next.spells[i]; if (w.cost) s.cost = w.cost; else delete s.cost; if (w.ability) s.ability = w.ability; Object.assign(s, grantOf(w, s.free)); if (!w.grant || w.grant === 'free') delete s.grant; if (w.grant !== 'free') delete s.free; }
  for (const i of cover) { next.spells[i].always = true; next.spells[i].granted = true; }
  for (const i of uncover) { delete next.spells[i].always; delete next.spells[i].granted; }
  next.spells = [...next.spells.filter((s, i) => !removed.includes(have[i])), ...added.map((w) => ({ name: w.name, from: w.from, ...(w.cls ? { cls: w.cls } : {}), ...(w.limit ? { limit: w.limit } : {}), ...(w.cost ? { cost: w.cost } : {}), ...(w.ability ? { ability: w.ability } : {}), ...grantOf(w), prepared: true, always: true, auto: 'subclass' }))];
  return { character: next, added, removed };
}

/* ---------- finding a spell to pick: what it does at a glance, and quick filters ---------- */
const ABBR = { Strength: 'STR', Dexterity: 'DEX', Constitution: 'CON', Intelligence: 'INT', Wisdom: 'WIS', Charisma: 'CHA' };
/** What a spell does in one line: "Action · 150 ft · 8d6 Fire · DEX save" (from its fields and first damage / save / healing). */
export function spellGist(e) {
  const f = e?.fields || {}, t = String(e?.text || '');
  const ct = String(f['Casting Time'] || '').replace(/^1 /, '').replace(/,.*$/, '').replace(/^action$/i, 'Action').replace(/^bonus action$/i, 'Bonus Action').replace(/^reaction$/i, 'Reaction');
  const range = String(f.Range || '').replace(/\s*feet\b/i, ' ft').replace(/\s*\(.*\)$/, '');
  const dmg = /(\d+d\d+(?:\s*\+\s*\d+)?)\s+([A-Z][a-z]+) damage/.exec(t);
  const heal = /regains? (?:a number of )?Hit Points equal to (\d+d\d+|\w+)/i.exec(t) || (/regains? .{0,40}Hit Points/i.test(t) ? ['', ''] : null);
  const save = /(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/.exec(t);
  const atk = /\b(melee|ranged) spell attack/i.exec(t);
  return [ct, range, dmg ? `${dmg[1].replace(/\s+/g, '')} ${dmg[2]}` : heal ? `heals${heal[1] ? ' ' + heal[1] : ''}` : '', save ? `${ABBR[save[1]]} save` : atk ? 'spell attack' : ''].filter(Boolean).join(' · ');
}
/** Quick filters for a spell list. */
export const SPELL_FILTERS = [['action', 'A', 'Cast with an Action'], ['bonus', 'BA', 'Cast with a Bonus Action'], ['reaction', 'R', 'Cast with a Reaction'], ['damage', '⚔ Damage'], ['heal', '✚ Healing'], ['ritual', 'Ritual'], ['noconc', 'No Concentration']];
export function spellTags(e) {
  const f = e?.fields || {}, t = String(e?.text || ''), ct = String(f['Casting Time'] || '');
  const conc = /yes|true/i.test(String(f.Concentration ?? '')) || /concentration/i.test(String(f.Duration ?? ''));
  return {
    damage: /\d+d\d+(?:\s*\+\s*\d+)?\s+[A-Z][a-z]+ damage/.test(t), heal: /regains? .{0,60}Hit Points/i.test(t),
    action: /\baction\b/i.test(ct.replace(/bonus action/ig, '')), bonus: /bonus action/i.test(ct), reaction: /reaction/i.test(ct), ritual: /yes|true/i.test(String(f.Ritual ?? '')) || /ritual/i.test(ct), noconc: !conc,
  };
}
/** The spells that pass every filter switched on (filters: a Set of SPELL_FILTERS keys). */
export const filterSpells = (list, filters) => (!filters?.size ? list : list.filter((e) => { const t = spellTags(e); return [...filters].every((k) => t[k]); }));

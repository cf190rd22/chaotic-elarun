/* Spells for the sheet: the character's own list resolved against the database, class spell
   lists read from the database's "Classes" field, and how many can be prepared. */
import { resolve } from './engine.js';
import { spellLevel, isConcentration, isRitual } from './play.js';
import { fold } from './text.js';

/** The character's spells with their database entry (or their own copy), sorted by level then name. */
export function characterSpells(c, lib) {
  const lvl = (c.levels || []).length;
  return (c.spells || []).map((s, index) => {
    const entry = resolve(c, lib, 'spell', s.name).entry || s.data || null;
    return {
      ...s, index, entry, missing: !entry,
      level: spellLevel(entry || s), concentration: isConcentration(entry || s), ritual: isRitual(entry),
    };
  }).filter((s) => !(s.minLevel && lvl < s.minLevel))   // species spells that arrive at character level 3 or 5
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

/** Spells on a class's list in the database, up to a spell level. */
export function classSpellList(lib, cls, maxLevel = 9) {
  const want = fold(cls).trim();
  return lib.all('spell').filter((e) => String(e.fields?.Classes || '').split(/\s*,\s*/).some((x) => fold(x).trim() === want) && spellLevel(e) <= maxLevel)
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
    const prepared = get(/^prepared spells$/i), cantrips = get(/^cantrips( known)?$/i);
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
  const from = fold(s.from || '').trim();
  if ((d.casting || []).some((x) => fold(x.cls).trim() === from)) return true;
  const fromItem = from === 'item' || s.origin === 'item' || (c.inventory || []).some((it) => fold(it.name).trim() === from);
  if (fromItem || s.single) return false;
  return true;
}

/**
 * Whether a Ritual-tagged spell can be cast as a ritual (no slot, 10 minutes longer). The 2024 rule in the
 * database: "If you have a spell prepared that has the Ritual tag, you can cast that spell as a Ritual."
 * So any caster can, but only spells they have prepared, plus the exceptions that skip preparing:
 * a Wizard's spellbook (Ritual Adept), Ritual Caster spells (always prepared) and a Pact of the Tome book.
 */
export function canRitual(c, d, s) {
  if (!s || !s.ritual || s.level === 0) return false;
  if (s.prepared || s.always) return true;
  const from = fold(s.from || '');
  if (/ritual caster|pact of the tome|book of shadows|book of ancient secrets/.test(from)) return true;
  const wiz = (d.classes || []).find((k) => fold(k.cls) === 'wizard');
  return !!(wiz && from.trim() === 'wizard');
}

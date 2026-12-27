/* Spells for the sheet: the character's own list resolved against the database, class spell
   lists read from the database's "Classes" field, and how many can be prepared. */
import { resolve } from './engine.js';
import { spellLevel, isConcentration, isRitual } from './play.js';
import { fold } from './text.js';
import { SPIRIT_CLASS, sojournerBaseList, spiritCantrips } from './spirits.js';

/** What an item's own text says about a spell it casts ("Fog Cloud (1st) (1 Charge)", "Cure Wounds (level 3)",
 * "can't be used to cast that spell again until the next dawn"): its fixed level, its charge cost and that charges tracker, once per dawn. */
export function itemSpellRule(c, lib, s) {
  if (!s?.from || !(c.inventory || []).length) return null;
  const it = c.inventory.find((x) => fold(x.name) === fold(s.from));
  if (!it) return null;
  // Its database entry: the one it's linked to ("Mac-Fuirmidh Cittern" → Instrument of the Bards), else by its name.
  const e = (it.entry && lib?.find?.('item', it.entry)) || resolve(c, lib, 'item', it.ref?.name || it.name).entry;
  const text = [e?.text, e?.desc, it.desc, it.notes].filter((x) => typeof x === 'string' && x).join('\n');
  const nm = String(s.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  const m = new RegExp(`${nm}\\s*\\((\\d)(?:st|nd|rd|th)(?:[- ]level)?\\)(?:\\s*\\((\\d+)\\s*charges?\\))?`, 'i').exec(text)
    || new RegExp(`${nm}\\s*\\((?:at\\s+)?level\\s*(\\d)\\)(?:\\s*\\((\\d+)\\s*charges?\\))?`, 'i').exec(text);
  const once = /can[’']?t be used to cast (?:that|the same) spell again until the next dawn/i.test(text);
  // D&D Beyond's note on the spell itself ("1 Charge") when the item's text doesn't give a cost.
  const noteN = /\b(\d+)\s*charges?\b/i.exec(String(s.notes || ''));
  const tr = (it.chargesKey && (c.trackers || []).find((t) => t.key === it.chargesKey)) || (c.trackers || []).find((t) => (!t.item || t.item === it.id) && fold(t.label).startsWith(fold(it.name)));
  const rule = { level: m ? +m[1] : null, charges: m && m[2] ? +m[2] : noteN ? +noteN[1] : null, once, key: tr?.key || it.chargesKey || null };
  return rule.level || rule.charges || rule.once ? rule : null;
}
/** A stored spell with what its item says filled in where the player hasn't set it (null = set to none on purpose). */
export function withItemRule(c, lib, s, base = null) {
  const r = itemSpellRule(c, lib, s);
  if (!r) return s;
  const lvl = base ?? spellLevel(resolve(c, lib, 'spell', s.name).entry || s.data || s);
  const out = { ...s, itemRule: r };
  if (r.level && r.level >= lvl) out.fixedLevel = r.level;
  if (s.charge === undefined && r.charges && r.key) out.charge = { key: r.key, n: r.charges, auto: true };
  if (s.single === undefined && !s.free && r.once && lvl > 0) out.single = { reset: 'long', used: false, auto: true };
  return out;
}

/** The character's spells with their database entry (or their own copy), sorted by level then name. */
export function characterSpells(c, lib) {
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
  }).filter((s) => !(s.minLevel && lvl < s.minLevel))   // species spells that arrive at character level 3 or 5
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
export function subclassSpellRows(text, land = null) {
  const out = [];
  let cur = null, lands = false;
  for (const raw of String(text || '').split('\n')) {
    const l = raw.trim();
    const lm = /^(Arid|Polar|Temperate|Tropical) Land$/i.exec(l);
    if (lm) { cur = lm[1].toLowerCase(); lands = true; continue; }
    const m = /^(\d{1,2})\t(.+)$/.exec(raw.replace(/\s{2,}/g, '\t'));
    if (!m) continue;
    if (lands && cur !== land) continue;
    out.push({ level: +m[1], names: m[2].split(/\s*,\s*/).map((x) => x.replace(/[.*]+$/, '').trim()).filter(Boolean) });
  }
  return out;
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
    for (const r of subclassSpellRows(it.text, land)) if (r.level <= level) for (const n of r.names) {
      const e = lib.find('spell', n);
      out.push({ name: e ? e.name : n, from: subclass, cls });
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
  const ms = [...String(text || '').matchAll(/always have the ([A-Z][^.]*?) spells? prepared/g)];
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
    if (ce) scan((ce.sections || []).flatMap((s) => s.items || []), level, cls, cls);
    const sn = sub.get(cls) || (c.subclasses || {})[cls];
    const se = sn && resolve(c, lib, 'subclass', sn).entry;
    if (se) scan((se.sections || []).flatMap((s) => s.items || []), level, se.name, cls);
  }
  for (const f of c.feats || []) {
    const base = String(f.name || '').replace(/\s*\([^)]*\)\s*$/, '');
    const fe = resolve(c, lib, 'feat', f.name).entry || resolve(c, lib, 'feat', base).entry;
    if (fe) for (const n of alwaysPreparedNames(fe.text, lib)) out.push({ name: n, from: f.name });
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
  next.spells = [...next.spells.filter((s, i) => !removed.includes(have[i])), ...added.map((w) => ({ name: w.name, from: w.from, ...(w.cls ? { cls: w.cls } : {}), ...(w.cost ? { cost: w.cost } : {}), ...(w.ability ? { ability: w.ability } : {}), ...grantOf(w), prepared: true, always: true, auto: 'subclass' }))];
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

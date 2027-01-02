/* Matching an imported character (D&D Beyond) to the way the sheet records a character built here, so it works
   the first time: each feat by its database entry and chosen list, each feat's spellcasting ability, a Wizard
   Savant's spells in the spellbook, and where every skill proficiency and Expertise came from (background,
   species, class, a level's feature, a feat). Only what the character's own facts settle is recorded; where two
   or more answers fit, the player is asked (asks). Nothing is given or taken away: the numbers stay the same. */
import { resolve, derive } from './engine.js';
import { choicesForLevel, featChoicesAs, castingChoice, pickSpec } from './levelup.js';
import { speciesChoices } from './build.js';
import { backgroundSkills } from './creationcheck.js';
import { spellRows, featurePicks } from './ddb.js';
import { fold } from './text.js';
import { SKILLS } from './rules-data.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const newId = () => 'im-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const LIST_IN_NAME = /\s*\(([A-Z][a-z]+)\)\s*$/;
const featEntry = (c, lib, name) => resolve(c, lib, 'feat', name).entry || resolve(c, lib, 'feat', String(name).replace(/\s*\([^)]*\)\s*$/, '')).entry || null;

/** A feat named with its list ("Magic Initiate (Wizard)") whose database entry offers that list. */
export function featListFromName(c, lib, name) {
  const m = LIST_IN_NAME.exec(String(name || ''));
  if (!m || !lib || lib.find('feat', name)) return null;
  const e = resolve(c, lib, 'feat', String(name).replace(LIST_IN_NAME, '')).entry;
  return e && new RegExp(`\\b${m[1]}\\b`).test(e.text || '') && /spell list/i.test(e.text || '') ? m[1] : null;
}

/** The choices each level gave, with the character's own levels (as the level-up made them). */
function levelChoices(c, lib) {
  const out = [];
  for (let i = 0; i < (c.levels || []).length; i++) {
    const upTo = (n) => ({ ...c, levels: c.levels.slice(0, n), pending: [] });
    let found = [];
    try { found = choicesForLevel(upTo(i + 1), lib, i, derive(upTo(i), lib), derive(upTo(i + 1), lib)); } catch { found = []; }
    for (const p of found) out.push({ ...p, levelIndex: i });
  }
  return out;
}

/** The spellbook pick a level's feature gave (a Savant's), as a choice to make again: to change one free spell. */
export function bookPickAt(c, lib, feature, levelIndex) {
  const at = (i) => { const upTo = (n) => ({ ...c, levels: c.levels.slice(0, n), pending: [] }); try { return choicesForLevel(upTo(i + 1), lib, i, derive(upTo(i), lib), derive(upTo(i + 1), lib)); } catch { return []; } };
  const want = (p) => p.kind === 'spellpick' && p.book && p.feature === feature;
  if (levelIndex != null) { const p = at(levelIndex).find(want); if (p) return { ...p, levelIndex }; }
  for (let i = 0; i < (c.levels || []).length; i++) { const p = at(i).find(want); if (p) return { ...p, levelIndex: i }; }
  return null;
}

/** Feats: list in the name, D&D Beyond's "<Background> Ability Score Improvements" (the background's increases,
    already in the scores: not a feat), each feat's spellcasting ability from the DC D&D Beyond printed. */
function matchFeats(c, lib, notes) {
  const bg = String(c.background || '');
  c.feats = (c.feats || []).filter((f) => {
    const m = /^(.+?)\s+ability score improvements?$/i.exec(f.name);
    if (!m || lib.find('feat', f.name) || (bg && fold(m[1]) !== fold(bg) && !lib.find('background', m[1]))) return true;
    notes.push(`"${f.name}" is how D&D Beyond lists the background's ability increases: they're in the scores, so it isn't kept as a feat.`);
    return false;
  });
  for (const f of c.feats) {
    const list = featListFromName(c, lib, f.name);
    if (list && !f.listChosen) { f.listChosen = true; c.featLists = { ...(c.featLists || {}), [f.name]: list }; }
  }
  // Spellcasting ability for a feat's spells ("Intelligence, Wisdom, or Charisma"): the one that gives the DC or
  // attack D&D Beyond printed on those spells. Two abilities with the same modifier: asked, not guessed.
  const rows = c.legacy?.from === 'ddb' && c.legacy.fields ? spellRows(c.legacy.fields) : [];
  if (!rows.length) return;
  const d = derive(c, lib);
  for (const f of c.feats) {
    if (c.castAbility?.[f.name]) continue;
    const e = featEntry(c, lib, f.name), ch = e && castingChoice(e.text, f.name);
    if (!ch) continue;
    const mine = rows.filter((r) => fold(r.source) === fold(f.name));
    if (!mine.length) continue;
    const dcs = mine.map((r) => /^[A-Z]{3}\s+(\d+)$/.exec(r.saveHit || '')?.[1]).filter(Boolean).map(Number);
    const atks = mine.map((r) => /^\+(\d+)$/.exec(r.saveHit || '')?.[1]).filter(Boolean).map(Number);
    if (!dcs.length && !atks.length) continue;
    const fits = ch.options.filter((o) => dcs.every((x) => x === 8 + d.pb + d.mods[o.ab]) && atks.every((x) => x === d.pb + d.mods[o.ab]));
    if (fits.length === 1) c.castAbility = { ...(c.castAbility || {}), [f.name]: fits[0].ab };
    else if (fits.length > 1 && !(c.pending || []).some((p) => p.kind === 'castability' && p.feature === f.name)) c.pending = [...(c.pending || []), { id: newId(), ...ch, options: fits }];
  }
}

/** A Wizard Savant's spells (D&D Beyond lists them under the feature): into the spellbook, as the sheet records
    them, each with the level that gave it; the free picks D&D Beyond doesn't show become choices to make. */
function matchBookSpells(c, lib, lc) {
  // Every level's spell pick (a Savant's free spellbook spells, Magical Discoveries, Student of Arcana…): D&D Beyond lists
  // the spells under the feature's name.
  const picks = lc.filter((p) => p.kind === 'spellpick');
  if (!picks.length) return;
  const spellLevel = (n) => { const e = lib.find('spell', n); const v = parseInt(e?.fields?.Level, 10); return Number.isFinite(v) ? v : (/cantrip/i.test(e?.fields?.Level || '') ? 0 : 9); };
  const byFeature = new Map();
  for (const p of picks) { if (!byFeature.has(p.feature)) byFeature.set(p.feature, []); byFeature.get(p.feature).push(p); }
  for (const [feature, list] of byFeature) {
    const theirs = (c.spells || []).filter((s) => fold(s.from || '') === fold(feature));
    const left = theirs.slice().sort((a, b) => spellLevel(a.name) - spellLevel(b.name));
    for (const p of list) {
      const got = [];
      for (let k = 0; k < p.count; k++) {
        const i = left.findIndex((s) => spellLevel(s.name) <= (p.level ?? 9));
        if (i < 0) break;
        got.push(left.splice(i, 1)[0]);
      }
      for (const s of got) {
        if (!p.book) { s.levelIndex = p.levelIndex; s.pick = pickSpec(p); delete s.origin; continue; }
        const had = (c.spells || []).find((x) => x !== s && fold(x.name) === fold(s.name) && fold(x.from || '') === fold(p.cls));
        if (had) { Object.assign(had, { book: had.book || feature, bookHad: true, pick: pickSpec(p) }); c.spells = c.spells.filter((x) => x !== s); }
        else { s.from = p.cls; s.book = feature; s.always = false; s.levelIndex = p.levelIndex; s.pick = pickSpec(p); delete s.origin; }
      }
      const lv = c.levels[p.levelIndex];
      if (got.length) lv.choices = { ...(lv.choices || {}), spells: [...(lv.choices?.spells || []), ...got.map((s) => s.name)] };   // as a pick made here records it
      const short = p.count - got.length;
      if (short > 0 && !(c.pending || []).some((q) => q.feature === feature && q.levelIndex === p.levelIndex)) {
        c.pending = [...(c.pending || []), { ...p, id: newId(), count: short, ...(got.length ? { title: p.title.replace(/^(.*?:\s*)\d+/, `$1${short}`) } : {}) }];
      }
    }
    // Anything still under a Savant that fitted no pick stays in the book all the same.
    if (list[0].book) for (const s of left) { s.from = list[0].cls; s.book = feature; s.always = false; delete s.origin; }
  }
}

/** The places a skill proficiency or Expertise can come from, for this character: [{ key, label, count, from, exp, fixed?, put }]. */
function skillSources(c, lib, lc) {
  const out = [];
  const bgE = c.background ? resolve(c, lib, 'background', c.background).entry : null;
  if (bgE) out.push({ key: 'bg', label: `Background (${c.background})`, fixed: backgroundSkills(bgE), put: ['origin', 'background', null, 'skills'] });
  // No background yet (a custom one D&D Beyond doesn't name): it gave two skills all the same, so none is pinned on another source by mistake.
  else if ((c.levels || []).length) out.push({ key: 'bg?', label: 'Background', count: 2, from: null, unknown: true, put: null });
  const spE = c.species ? resolve(c, lib, 'species', c.species).entry : null;
  if (spE) for (const p of speciesChoices(spE).filter((x) => x.kind === 'skills')) out.push({ key: 'sp:' + p.feature, label: p.feature, count: p.count || 1, from: p.from || (p.options || []).map((o) => o.name || o), put: ['origin', 'species', p.feature, 'skills'] });
  for (const p of lc) {
    if (p.kind !== 'skills' && p.kind !== 'expertise') continue;
    const exp = p.kind === 'expertise';
    const label = p.levelIndex === 0 && !exp ? `Core ${p.cls} Traits` : `${p.feature} (${p.cls} ${p.classLevel})`;
    out.push({ key: `lv${p.levelIndex}:${p.feature}`, label, count: p.count || 1, from: p.from || null, exp, put: ['level', p.levelIndex, null, exp ? 'expertise' : 'skills'] });
  }
  // Feats whose place is known (the background's Origin feat, a level's feat): their skill and Expertise choices.
  for (const f of c.feats || []) {
    const e = featEntry(c, lib, f.name); if (!e) continue;
    const at = f.levelIndex != null ? ['level', f.levelIndex, null] : f.origin === 'background' || f.origin === 'species' ? ['origin', f.origin, f.name] : null;
    if (!at) continue;
    for (const p of featChoicesAs(e, f.name)) {
      if (p.kind !== 'skills' && p.kind !== 'expertise') continue;
      const exp = p.kind === 'expertise';
      out.push({ key: `ft:${f.name}:${p.kind}`, label: f.name, count: p.count === 'pb' ? 2 : (p.count || 1), from: (p.from || []).filter((x) => x in SKILLS).length ? p.from.filter((x) => x in SKILLS) : null, exp, upTo: p.kind === 'skills' && (p.from || []).some((x) => !(x in SKILLS)), put: [...at, exp ? 'expertise' : 'skills'] });
    }
  }
  return out;
}

/** What is recorded already, so a second run adds nothing twice. */
function recorded(c) {
  const prof = new Set(), exp = new Set();
  for (const lv of c.levels || []) { for (const s of lv.choices?.skills || []) prof.add(s); for (const s of lv.choices?.expertise || []) exp.add(s); }
  for (const o of Object.values(c.origins || {})) {
    for (const s of o.skills || []) prof.add(s); for (const s of o.expertise || []) exp.add(s);
    for (const f of Object.values(o.by || {})) { for (const s of f.skills || []) prof.add(s); for (const s of f.expertise || []) exp.add(s); }
  }
  return { prof, exp };
}

function put(c, src, picks) {
  if (!picks.length) return;
  const [kind, where, feature, k] = src.put;
  const merge = (a) => [...new Set([...(a || []), ...picks])];
  if (kind === 'level') { const lv = c.levels[where]; if (lv) lv.choices = { ...(lv.choices || {}), [k]: merge(lv.choices?.[k]) }; return; }
  c.origins = { ...(c.origins || {}) };
  const o = (c.origins[where] = { ...(c.origins[where] || {}) });
  if (!feature) { o[k] = merge(o[k]); return; }
  o.by = { ...(o.by || {}) };
  o.by[feature] = { ...(o.by[feature] || {}), [k]: merge(o.by[feature]?.[k]) };
}

const combos = (arr, n) => {
  if (n <= 0) return [[]];
  if (arr.length < n) return [];
  const out = [];
  const go = (start, acc) => { if (acc.length === n) { out.push(acc.slice()); return; } for (let i = start; i < arr.length; i++) { acc.push(arr[i]); go(i + 1, acc); acc.pop(); } };
  go(0, []);
  return out;
};

/**
 * Where each skill proficiency and Expertise came from. Every answer that explains the most of the character's
 * skills is found; a source all those answers agree on is recorded, the rest are returned as asks:
 * [{ key, label, count, options, exp, put }]. Returns { character, asks }.
 */
export function traceSkills(c0, lib, lc = null) {
  const c = clone(c0);
  lc = lc || levelChoices(c, lib);
  const have = c.proficiencies?.skills || {};
  const profSet = Object.keys(SKILLS).filter((s) => +have[s] >= 1), expSet = Object.keys(SKILLS).filter((s) => +have[s] === 2);
  const rec = recorded(c);
  const sources = skillSources(c, lib, lc), bgKnown = !sources.some((x) => x.unknown);
  // Fixed ones (the background's two skills) first; then only sources with nothing recorded yet are worked out.
  const fixedCover = new Set();
  for (const s of sources.filter((x) => x.fixed)) {
    const picks = s.fixed.filter((k) => profSet.includes(k));
    put(c, s, picks.filter((k) => !rec.prof.has(k)));
    picks.forEach((k) => fixedCover.add(k));
  }
  const coveredP = new Set([...fixedCover, ...rec.prof]), coveredE = new Set(rec.exp);
  // What D&D Beyond listed under each feature (c.importPicks, in page order): those skills are recorded as that
  // source's, not worked out or asked. Two features of one name (Expertise at 2 and 9) take the lists in order.
  const stated = c.importPicks || (c.legacy?.from === 'ddb' ? featurePicks(c.legacy.fields) : []),   // one imported before this: from the text it came with
     usedSt = new Set(), settled = new Set(), doubled = [];
  for (const s of sources) {
    if (s.fixed || s.unknown || alreadyFilled(c, s)) continue;
    const nm = s.key.startsWith('lv') ? (s.label.startsWith('Core ') ? s.label : s.key.replace(/^lv\d+:/, '')) : s.label;
    const at = stated.findIndex((x, i) => !usedSt.has(`${i}:${!!s.exp}`) && fold(x.name) === fold(nm));
    if (at < 0) continue;
    usedSt.add(`${at}:${!!s.exp}`);
    let cands = stated[at].picks.filter((k) => k in SKILLS && (s.exp ? expSet : profSet).includes(k) && (!s.from || s.from.includes(k)));
    if (!s.exp && cands.length > (s.count || 1)) cands = [...cands.filter((k) => !expSet.includes(k)), ...cands.filter((k) => expSet.includes(k))];   // a feat's skill pick, not its Expertise pick
    const take = cands.slice(0, s.count || 1);
    if (!take.length) continue;
    if (!s.exp) for (const k of take) if (fixedCover.has(k)) doubled.push({ skill: k, from: s.label });
    put(c, s, take);
    take.forEach((k) => (s.exp ? coveredE : coveredP).add(k));
    settled.add(s);
  }
  const open = sources.filter((s) => !s.fixed && !settled.has(s) && !alreadyFilled(c, s));
  let best = -1, sols = [];
  const walk = (i, cp, ce, picks) => {
    if (sols.length > 400) return;
    if (i === open.length) {
      const score = profSet.filter((k) => cp.has(k)).length + expSet.filter((k) => ce.has(k)).length;
      if (score > best) { best = score; sols = [picks.slice()]; } else if (score === best) sols.push(picks.slice());
      return;
    }
    const s = open[i];
    const pool = (s.exp ? expSet.filter((k) => !ce.has(k)) : profSet.filter((k) => !cp.has(k))).filter((k) => !s.from || s.from.includes(k));
    const n = Math.min(s.count, pool.length);
    const sizes = s.upTo ? Array.from({ length: n + 1 }, (_, k) => n - k) : [n];
    for (const size of sizes) for (const pick of combos(pool, size)) {
      const np = new Set(cp), ne = new Set(ce);
      pick.forEach((k) => (s.exp ? ne : np).add(k));
      picks.push(pick); walk(i + 1, np, ne, picks); picks.pop();
    }
  };
  walk(0, coveredP, coveredE, []);
  const asks = [];
  open.forEach((s, i) => {
    if (s.unknown) return;
    const keys = new Set(sols.map((p) => (p[i] || []).slice().sort().join('|')));
    if (keys.size === 1) put(c, s, sols[0]?.[i] || []);
    else if (keys.size > 1 && bgKnown) asks.push({ key: s.key, label: s.label, count: s.count, exp: !!s.exp, options: [...new Set(sols.flatMap((p) => p[i] || []))].sort(), put: s.put });
  });
  return { character: c, asks, doubled };
}
function alreadyFilled(c, s) {
  if (!s.put) return false;
  const [kind, where, feature, k] = s.put;
  if (kind === 'level') return !!(c.levels[where]?.choices?.[k] || []).length && !s.key.startsWith('ft:');
  const o = c.origins?.[where];
  return !!(feature ? o?.by?.[feature]?.[k] : o?.[k])?.length;
}

/** Records the player's answer to an ask: the skills picked for that source. */
export function answerSkillAsk(c, ask, picks) {
  const next = clone(c);
  put(next, ask, picks);
  return next;
}

/** What is still to ask about an imported character's skills, worked out from the character as it is now (an answer,
    or a background chosen since, settles others). [] for a character built here. */
const askMemo = new WeakMap();
export function skillAsks(c, lib) {
  if (!c || !lib || !c.importMatched) return [];
  const m = askMemo.get(c);
  if (m && m.lib === lib) return m.asks;
  let asks = [];
  try { asks = traceSkills(c, lib).asks; } catch { asks = []; }
  askMemo.set(c, { lib, asks });
  return asks;
}

/** The background's tool, as the background's own. */
function matchTools(c, lib) {
  const bgE = c.background ? resolve(c, lib, 'background', c.background).entry : null;
  const tp = String(bgE?.fields?.['Tool Proficiencies'] || '');
  const tools = (c.proficiencies?.tools || []).filter((t) => tp && fold(tp).includes(fold(t)));
  if (!tools.length) return;
  c.origins = { ...(c.origins || {}) };
  const o = (c.origins.background = { ...(c.origins.background || {}) });
  o.tools = [...new Set([...(o.tools || []), ...tools])];
}

/**
 * The whole match, for a character just read from D&D Beyond (and once for one read before this existed).
 * Returns { character, notes }. What only the player can say is worked out live by skillAsks.
 */
export function matchImported(c0, lib) {
  if (!c0 || !lib) return { character: c0, notes: [] };
  const c = clone(c0), notes = [];
  matchFeats(c, lib, notes);
  const lc = levelChoices(c, lib);
  matchBookSpells(c, lib, lc);
  matchTools(c, lib);
  const t = traceSkills(c, lib, lc);
  // The 2024 rules: a skill you'd get twice is replaced by another of your choice. D&D Beyond can list it twice.
  const bgName = c.background || 'your background';
  for (const d of t.doubled || []) notes.push(`${d.skill} is given by both ${bgName} and ${d.from} on D&D Beyond. The 2024 rules say you pick a different skill instead of the second one: check which skill that is.`);
  t.character.importMatched = new Date().toISOString().slice(0, 10);
  return { character: t.character, notes };
}

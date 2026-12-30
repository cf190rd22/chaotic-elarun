/* Creation check: an imported character (D&D Beyond, the old sheet) has its final ability scores and its
   feats, but not where each came from. This walks the 2024 creation choices again (species, background
   with its ability increases and Origin feat, each level's feat or Ability Score Improvement) with the
   character's own things pre-filled, and records where each came from, as a character built here has.
   Nothing new is given and the totals stay the same: the increases are taken off the base scores, so
   base + increases = the scores the character already had. Changing species or background afterwards
   then takes off exactly what that one gave. */
import { resolve, derive } from './engine.js';
import { choicesForLevel, classLevelAt, featKey, featAbilityRule, featChoicesAs } from './levelup.js';
import { backgroundAbilities, speciesChoices } from './build.js';
import { fold } from './text.js';
import { ABILITIES, SKILLS } from './rules-data.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const newId = () => 'cc-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
const PB_COST = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };

/** Whether a character still needs the check: it has levels or feats but nothing records where they came from. */
export function needsCreationCheck(c) {
  if (!c || c.creationChecked) return false;
  const traced = (c.feats || []).some((f) => f.origin || f.levelIndex != null) || (c.abilities?.bonuses || []).length || (Object.keys(c.origins || {}).length && !c.importMatched);   // the import's own skill records don't count: they say nothing about feats or increases
  return !traced && !!(c.importedAs || c.importCheck || (c.feats || []).length);
}

/** The feat choices each level gave (Ability Score Improvement, Fighting Style, Epic Boon), in level order. */
export function featSlots(c, lib) {
  const out = [];
  for (let i = 0; i < (c.levels || []).length; i++) {
    const upTo = (n) => ({ ...c, levels: c.levels.slice(0, n), pending: [] });
    let found = [];
    try { found = choicesForLevel(upTo(i + 1), lib, i, derive(upTo(i), lib), derive(upTo(i + 1), lib)); } catch { found = []; }
    for (const p of found.filter((x) => x.kind === 'feat')) out.push({ levelIndex: i, cls: c.levels[i].cls, classLevel: classLevelAt(c, i), title: p.title, feature: p.feature, categories: p.categories || [], ...(p.only ? { only: p.only } : {}) });
  }
  return out;
}

const catOf = (lib, c, name) => resolve(c, lib, 'feat', name).entry?.fields?.Category || resolve(c, lib, 'feat', String(name).replace(/\s*\([^)]*\)\s*$/, '')).entry?.fields?.Category || '';
const featEntry = (lib, c, name) => resolve(c, lib, 'feat', name).entry || resolve(c, lib, 'feat', String(name).replace(/\s*\([^)]*\)\s*$/, '')).entry || null;

/** The background's own Origin feat (2024: each background names one), or ''. */
export const backgroundFeat = (e) => String(e?.fields?.Feat || '').replace(/\s*\(see[^)]*\)/i, '').trim();
/** The skills a background lists. */
export const backgroundSkills = (e) => Object.keys(SKILLS).filter((s) => new RegExp('\\b' + s + '\\b', 'i').test(e?.fields?.['Skill Proficiencies'] || ''));

/** Whether the species gives an Origin feat of the player's choice (Human: Versatile). */
export const speciesGivesFeat = (e) => !!e && speciesChoices(e).some((p) => p.kind === 'feat');

/**
 * Ability increases that make the base scores look like a 2024 creation (standard array, then point buy),
 * given what each increase may go to. Each option is a list of { ab, value } choices; one is picked per option.
 */
export function guessIncreases(scores, options, ok = null) {
  let best = null;
  const total = options.reduce((n, o) => n * Math.max(1, o.length), 1);
  if (total > 200000) return options.map((o) => o[0] || []);
  const pick = (k, chosen) => {
    if (k === options.length) {
      const base = { ...scores };
      for (const ch of chosen) for (const x of ch) base[x.ab] -= x.value;
      if (ok && !ok(chosen, base)) return;
      const sc = scoreBase(base);
      if (!best || sc < best.sc) best = { sc, chosen: chosen.slice() };
      return;
    }
    if (!options[k].length) return pick(k + 1, [...chosen, []]);
    for (const o of options[k]) pick(k + 1, [...chosen, o]);
  };
  pick(0, []);
  if (!best && ok) return guessIncreases(scores, options);
  return best ? best.chosen : options.map(() => []);
}
/** Lower is more like a 2024 creation: 0 for the standard array, 1 for 27-point buy, more the further off. */
export function scoreBase(base) {
  const v = ABILITIES.map((a) => base[a]);
  if (v.some((x) => x < 3)) return 1000;
  const sorted = [...v].sort((a, b) => b - a);
  if (sorted.every((x, i) => x === STANDARD_ARRAY[i])) return 0;
  if (v.every((x) => x >= 8 && x <= 15)) { const cost = v.reduce((n, x) => n + PB_COST[x], 0); return cost === 27 ? 1 : 2 + Math.abs(27 - cost); }
  return 40 + v.reduce((n, x) => n + (x < 8 ? 8 - x : x > 15 ? x - 15 : 0), 0) * 3;
}
/** How the base scores read: 'standard array', '27-point buy', or null (rolled or set by hand). */
export function baseMethod(base) {
  const s = scoreBase(base);
  return s === 0 ? 'standard array' : s === 1 ? '27-point buy' : null;
}

/** The choices for an Ability Score Improvement: +2 to one, or +1 to two. */
export const asiOptions = () => [...ABILITIES.map((a) => [{ ab: a, value: 2 }]), ...ABILITIES.flatMap((a, i) => ABILITIES.slice(i + 1).map((b) => [{ ab: a, value: 1 }, { ab: b, value: 1 }]))];
/** A background's increases: +2/+1 between two of its three, or +1 to all three. */
export const bgOptions = (abs) => abs.length !== 3 ? [] : [...abs.flatMap((a) => abs.filter((b) => b !== a).map((b) => [{ ab: a, value: 2 }, { ab: b, value: 1 }])), abs.map((a) => ({ ab: a, value: 1 }))];
/** A feat's own increase (Weapon Master: Strength or Dexterity +1). */
export function featOptions(entry) {
  const r = featAbilityRule(entry);
  if (!r) return [];
  if (r.mode === 'asi') return asiOptions();
  return r.abilities.map((a) => [{ ab: a, value: r.amount }]);
}

/**
 * The check, pre-filled from the character: species, background, its increases and Origin feat, a feat or
 * Ability Score Improvement for each level that gives one, and where the other feats came from.
 */
export function creationGuess(c, lib) {
  const feats = (c.feats || []).map((f) => f.name);
  // Each feat on the sheet once (two Ability Score Improvements are two).
  const left = feats.slice();
  const take = (pred) => { const i = left.findIndex((x) => pred(x)); if (i < 0) return null; return left.splice(i, 1)[0]; };
  const bgE = c.background ? resolve(c, lib, 'background', c.background).entry : null;
  const spE = c.species ? resolve(c, lib, 'species', c.species).entry : null;
  const bgFeat = bgE ? backgroundFeat(bgE) : '';
  const originFeat = take((x) => bgFeat && featKey(x) === featKey(bgFeat)) || take((x) => /^origin/i.test(catOf(lib, c, x)));
  const speciesFeat = speciesGivesFeat(spE) ? take((x) => /^origin/i.test(catOf(lib, c, x))) : null;
  // A second check: what is recorded at each level stays at that level.
  const recorded = featSlots(c, lib).map((s) => { const f = (c.feats || []).find((x) => x.levelIndex === s.levelIndex); return f ? take((x) => x === f.name) : null; });
  const slots = featSlots(c, lib).map((s, k) => {
    if (recorded[k]) return { ...s, feat: recorded[k], asi: null };
    const ok = (x) => { const cat = catOf(lib, c, x); return !s.categories.length || s.categories.includes(cat); };
    const f = take((x) => ok(x) && catOf(lib, c, x) === (s.categories[0] || '')) || (s.categories.includes('Fighting Style Feat') ? null : take((x) => ok(x) && catOf(lib, c, x) && !/^origin/i.test(catOf(lib, c, x))));
    return { ...s, feat: f, asi: f ? null : (s.categories.includes('Fighting Style Feat') ? null : []) };
  });
  // A level still without its feat while a feat that level allows has no other place (Lucky taken at level 8): that level's.
  slots.forEach((s, k) => {
    if (s.feat || recorded[k] || s.categories.includes('Fighting Style Feat')) return;
    const f = take((x) => !/^ability score improvement$/i.test(x) && catOf(lib, c, x) && (!s.categories.length || s.categories.includes(catOf(lib, c, x))));
    if (f) slots[k] = { ...s, feat: f, asi: null };
  });
  const others = left.map((name) => ({ name, from: 'dm' }));
  const ans = { species: c.species || '', background: c.background || '', bgInc: [], originFeat, speciesFeat, slots, others };
  const g = withGuessedIncreases(c, lib, ans);
  // Already recorded (a second check): what was recorded, not a new guess, where it is a 2024 shape.
  const bonuses = c.abilities?.bonuses || [];
  const shape = (list) => list.map((x) => `${x.ab}${x.value}`).sort().join(',');
  const fits = (rec, options) => rec.length && options.some((o) => shape(o) === shape(rec));
  // Counted twice by an earlier version (the same increases again): the one set.
  const once = (list) => { const k = list.map((x) => `${x.ab}${x.value}`), h = k.length / 2; return k.length % 2 === 0 && k.length && k.slice(0, h).join() === k.slice(h).join() ? list.slice(0, h) : list; };
  const bgRec = once(bonuses.filter((b) => b.origin === 'background').map((b) => ({ ab: b.ab, value: +b.value })));
  if (bgE && fits(bgRec, bgOptions(backgroundAbilities(bgE)))) g.bgInc = bgRec;
  g.slots = g.slots.map((s) => {
    const rec = once(bonuses.filter((b) => b.levelIndex === s.levelIndex).map((b) => ({ ab: b.ab, value: +b.value })));
    const options = s.feat ? featOptions(featEntry(lib, c, s.feat)) : s.asi ? asiOptions() : [];
    return fits(rec, options) ? { ...s, inc: rec } : s;
  });
  return g;
}

/** The character's scores, or D&D Beyond's totals for the abilities pasted when the player chose to use them. */
/* The increases the check records (the background's, each level's): a second check replaces them, never adds to them. */
export const managedBonus = (b) => b.origin === 'background' || (b.levelIndex !== null && b.levelIndex !== undefined);
const sumBy = (list) => { const t = {}; for (const b of list) t[b.ab] = (t[b.ab] || 0) + (+b.value || 0); return t; };
/** Base + every increase: the score the sheet shows (before items). */
export const totalsOf = (c) => { const s = { ...c.abilities.base }, t = sumBy(c.abilities?.bonuses || []); for (const ab of ABILITIES) s[ab] = (s[ab] || 0) + (t[ab] || 0); return s; };
/** The scores the check works from: base + the increases it records (so a second check starts from the same
    totals), or D&D Beyond's totals for the abilities pasted when the player chose to use them. */
export function scoresOf(c, ans) {
  const s = { ...c.abilities.base }, m = sumBy((c.abilities?.bonuses || []).filter(managedBonus)), other = sumBy((c.abilities?.bonuses || []).filter((b) => !managedBonus(b)));
  for (const ab of ABILITIES) s[ab] = (s[ab] || 0) + (m[ab] || 0);
  if (ans?.ddb && ans.ddbTotals) for (const ab of ans.ddb.abilities) if (ans.ddb.total?.[ab] != null) s[ab] = ans.ddb.total[ab] - (other[ab] || 0);
  return s;
}
/** Abilities where D&D Beyond's total isn't the sheet's. */
export const ddbDiffers = (c, ans) => (ans?.ddb ? ans.ddb.abilities.filter((ab) => ans.ddb.total?.[ab] != null && ans.ddb.total[ab] !== totalsOf(c)[ab]) : []);

/** Fills the increases (background, Ability Score Improvements, a feat's +1) to look most like a 2024 creation. */
export function withGuessedIncreases(c, lib, ans) {
  const scores = scoresOf(c, ans);
  const bgE = ans.background ? resolve(c, lib, 'background', ans.background).entry : null;
  const opts = [bgE ? bgOptions(backgroundAbilities(bgE)) : [], ...ans.slots.map((s) => s.feat ? featOptions(featEntry(lib, c, s.feat)) : s.asi ? asiOptions() : [])];
  // D&D Beyond's facts first (base and sources); if the sheet's scores can't give that base, its sources alone.
  let g = null;
  if (ans.ddb) { g = guessIncreases(scores, opts, ddbCheck(ans, true)); if (!ddbCheck(ans, true)(g, after(scores, g))) g = guessIncreases(scores, opts, ddbCheck(ans, false)); }
  else g = guessIncreases(scores, opts);
  return { ...ans, bgInc: g[0] || [], slots: ans.slots.map((s, i) => ({ ...s, inc: g[i + 1] || [] })) };
}

/** Base scores once the increases come off (what the character rolled or bought at level 1). */
const after = (scores, chosen) => { const b = { ...scores }; for (const ch of chosen) for (const x of ch || []) b[x.ab] -= x.value; return b; };
export function baseAfter(c, ans) {
  const base = scoresOf(c, ans);
  for (const x of [...(ans.bgInc || []), ...ans.slots.flatMap((s) => s.inc || [])]) base[x.ab] -= x.value;
  return base;
}

/**
 * Records the check on the character. Same totals: every increase recorded comes off the base score. Feats are
 * tagged with where they came from (background, species, a level, the DM or an item); the background's listed
 * skills and tool are recorded as its own, so a later change of background takes them off.
 */
export function applyCreationCheck(c, lib, ans) {
  const next = clone(c);
  // What an earlier check (or a background change) recorded is replaced, not added to.
  next.abilities = { ...next.abilities, base: baseAfter(c, ans), bonuses: (next.abilities.bonuses || []).filter((b) => !managedBonus(b)) };
  next.origins = { ...(next.origins || {}) };
  const byName = (n) => (next.feats || []).find((f) => f.name === n);
  // Species
  if (ans.species && ans.species !== next.species) next.species = ans.species;
  if (ans.speciesFeat && byName(ans.speciesFeat)) Object.assign(byName(ans.speciesFeat), { origin: 'species', from: next.species || 'Species' });
  // Background
  if (ans.background) {
    const bgE = resolve(next, lib, 'background', ans.background).entry;
    next.background = ans.background;
    for (const x of ans.bgInc || []) next.abilities.bonuses.push({ ab: x.ab, value: x.value, source: ans.background, origin: 'background' });
    if (ans.originFeat && byName(ans.originFeat)) Object.assign(byName(ans.originFeat), { origin: 'background', from: ans.background });
    const o = (next.origins.background = { ...(next.origins.background || {}) });
    const sk = bgE ? backgroundSkills(bgE).filter((s) => next.proficiencies?.skills?.[s]) : [];
    if (sk.length) o.skills = [...new Set([...(o.skills || []), ...sk])];
    const tp = String(bgE?.fields?.['Tool Proficiencies'] || '');
    const tools = (next.proficiencies?.tools || []).filter((t) => tp && fold(tp).includes(fold(t)));
    if (tools.length) o.tools = [...new Set([...(o.tools || []), ...tools])];
  }
  // Each level's feat or Ability Score Improvement
  const claimed = new Set();
  for (const s of ans.slots) {
    const lv = next.levels[s.levelIndex]; if (!lv) continue;
    lv.choices = { ...(lv.choices || {}) };
    const tag = { levelIndex: s.levelIndex, from: `${s.cls} ${s.classLevel}` };
    const name = s.feat || (s.asi ? 'Ability Score Improvement' : null);
    if (!name) continue;
    // What was recorded at this level before and is now something else: an Ability Score Improvement goes; a feat
    // stays on the sheet, no longer tied to this level (the Other feats step says where it came from).
    next.feats = (next.feats || []).filter((f) => !(f.levelIndex === s.levelIndex && f.name !== name && /^ability score improvement$/i.test(f.name)));
    for (const f of next.feats) if (f.levelIndex === s.levelIndex && f.name !== name) { delete f.levelIndex; delete f.from; }
    // This level's feat: the one already recorded here, else the same feat on the sheet with no source, else a new one
    // (a feat picked from your database that the import missed).
    // (Also one the Other feats step of an earlier check said came from your DM: you now say it's this level's.)
    const free = (f) => !claimed.has(f) && f.levelIndex == null && (!f.origin || String(f.origin).startsWith('manual:'));
    const mine = next.feats.find((f) => f.name === name && f.levelIndex === s.levelIndex && !claimed.has(f)) || next.feats.find((f) => f.name === name && free(f));
    if (mine) { claimed.add(mine); if (mine.origin) { if (next.origins) delete next.origins[mine.origin]; delete mine.origin; } Object.assign(mine, tag); }
    else {
      next.feats.push({ name, ...tag }); claimed.add(next.feats[next.feats.length - 1]);
      // New on the sheet: its own choices (Skilled's skills, Magic Initiate's spells) go to Choices to make.
      const e = resolve(next, lib, 'feat', name).entry || resolve(next, lib, 'feat', name.replace(/\s*\([^)]*\)\s*$/, '')).entry;
      const pb = Math.ceil(Math.max(1, next.levels.length) / 4) + 1;
      const extra = e ? featChoicesAs(e, name).map((x) => ({ id: newId(), levelIndex: s.levelIndex, cls: s.cls, classLevel: s.classLevel, ...x, ...(x.count === 'pb' ? { count: pb } : {}) })) : [];
      if (extra.length) next.pending = [...(next.pending || []), ...extra];
    }
    lv.choices.feats = [name];
    for (const x of s.inc || []) next.abilities.bonuses.push({ ab: x.ab, value: x.value, source: name, ...tag });
  }
  // A level answered here asks no more; an Ability Score Improvement that no level has now can't be from anywhere else.
  const answered = new Set(ans.slots.filter((s) => s.feat || s.asi).map((s) => s.levelIndex));
  next.pending = (next.pending || []).filter((p) => !(p.kind === 'feat' && answered.has(p.levelIndex) && !p.origin));
  next.feats = next.feats.filter((f) => !(/^ability score improvement$/i.test(f.name) && f.levelIndex == null && !claimed.has(f)));
  // The rest: from the DM, an item, or something else
  const LABEL = { dm: 'From your DM', item: 'From an item', other: 'Other' };
  for (const o of ans.others || []) {
    const f = byName(o.name); if (!f || f.origin || f.levelIndex != null) continue;
    Object.assign(f, { origin: 'manual:' + newId(), from: LABEL[o.from] || LABEL.other });
  }
  next.creationChecked = new Date().toISOString().slice(0, 10);
  return next;
}

/** What the check will change, in plain words, for the summary. */
export function creationSummary(c, ans) {
  const out = [];
  for (const ab of ans.ddbTotals ? ddbDiffers(c, ans) : []) out.push(`${ab}: ${c.abilities.base[ab]} → ${ans.ddb.total[ab]} (D&D Beyond’s total)`);
  if (ans.species && ans.species !== c.species) out.push(`Species: ${c.species || 'none'} → ${ans.species}`);
  if (ans.background && ans.background !== c.background) out.push(`Background: ${c.background || 'none'} → ${ans.background}`);
  const inc = (l) => (l || []).map((x) => `${x.ab} +${x.value}`).join(', ');
  if (ans.background) out.push(`${ans.background}: ${inc(ans.bgInc) || 'no increases'}${ans.originFeat ? ` · Origin feat ${ans.originFeat}` : ''}`);
  if (ans.speciesFeat) out.push(`${ans.species}: Origin feat ${ans.speciesFeat}`);
  for (const s of ans.slots) out.push(`${s.cls} ${s.classLevel}: ${s.feat || (s.asi ? 'Ability Score Improvement' : 'left as it is')}${(s.inc || []).length ? ` (${inc(s.inc)})` : ''}`);
  for (const o of ans.others || []) out.push(`${o.name}: ${{ dm: 'from your DM', item: 'from an item', other: 'other' }[o.from] || 'other'}`);
  return out;
}
export { fold };

/* ----- D&D Beyond's ability score details, pasted by the player -----
   Its pop-up for an ability reads: "Dexterity 16 (+3) Total Score 16 Modifier +3 Base Score 14 Bonus +2
   Entertainer Ability Score Improvements (Entertainer) (+1) Weapon Master (Bard) (+1) Set Score 0 …". */
const AB_WORD = { Strength: 'STR', Dexterity: 'DEX', Constitution: 'CON', Intelligence: 'INT', Wisdom: 'WIS', Charisma: 'CHA' };

/** { DEX: { total, base, bonuses: [{ source, value }] } } from pasted text: one ability or several. */
export function parseDdbAbilities(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const out = {};
  const parts = t.split(/(?=\b(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) \d+ ?\()/);
  for (const part of parts) {
    const m = /^(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) (\d+)/.exec(part);
    if (!m) continue;
    const base = /Base Score (\d+)/.exec(part);
    if (!base) continue;
    const total = /Total Score (\d+)/.exec(part);
    const bonusPart = (/Bonus [+-] ?\d+ (.*?)(?: Set Score|$)/.exec(part) || [])[1] || '';
    const bonuses = [...bonusPart.matchAll(/(.+?) \( ?([+-]) ?(\d+) ?\)/g)].map((x) => ({ source: x[1].trim(), value: (x[2] === '-' ? -1 : 1) * +x[3] }));
    out[AB_WORD[m[1]]] = { total: total ? +total[1] : +m[2], base: +base[1], bonuses };
  }
  return out;
}

/** What each pasted bonus is: the background's, a feat's (by name) or an Ability Score Improvement; the rest unmatched. */
export function ddbFacts(parsed, { background = '', feats = [], backgrounds = [] } = {}) {
  const facts = { abilities: Object.keys(parsed), base: {}, total: Object.fromEntries(Object.entries(parsed).map(([a, x]) => [a, x.total])), bg: {}, feat: {}, asi: {}, unmatched: [], background: '' };
  const named = (src) => { const inP = (/\(([^)]+)\)\s*$/.exec(src) || [])[1] || ''; return { inP, lead: src.replace(/\s*\([^)]*\)\s*$/, '').trim() }; };
  for (const [ab, x] of Object.entries(parsed)) {
    facts.base[ab] = x.base;
    for (const b of x.bonuses) {
      const { inP, lead } = named(b.source);
      const bgHit = [background, ...backgrounds].filter(Boolean).find((n) => fold(n) === fold(inP) || fold(lead).startsWith(fold(n) + ' ability score'));
      const f = feats.find((n) => featKey(n) === featKey(lead) || featKey(n) === featKey(b.source));
      if (bgHit) { facts.bg[ab] = (facts.bg[ab] || 0) + b.value; facts.background = facts.background || bgHit; }
      else if (f) { facts.feat[f] = { ...(facts.feat[f] || {}), [ab]: ((facts.feat[f] || {})[ab] || 0) + b.value }; }
      else if (/ability score improvement/i.test(b.source)) facts.asi[ab] = (facts.asi[ab] || 0) + b.value;
      else facts.unmatched.push(`${ab}: ${b.source} +${b.value}`);
    }
  }
  return facts;
}

/** Whether a set of increases agrees with what D&D Beyond said, for the abilities pasted. */
function ddbCheck(ans, withBase = true) {
  const f = ans.ddb;
  return (chosen, base) => {
    const sum = (list, ab) => (list || []).reduce((n, x) => n + (x.ab === ab ? x.value : 0), 0);
    for (const ab of f.abilities) {
      if (withBase && f.base[ab] != null && base[ab] !== f.base[ab]) return false;
      if (sum(chosen[0], ab) !== (f.bg[ab] || 0)) return false;
      let asi = 0;
      for (let i = 0; i < ans.slots.length; i++) {
        const s = ans.slots[i], v = sum(chosen[i + 1], ab);
        if (s.feat) { if (v !== ((f.feat[s.feat] || {})[ab] || 0)) return false; } else asi += v;
      }
      if (asi !== (f.asi[ab] || 0)) return false;
    }
    return true;
  };
}

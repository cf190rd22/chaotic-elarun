/* Where each skill and tool proficiency came from, and changing the picks made at level 1 (Core Traits).
   Sources come from what the sheet recorded when each choice was made: a level's choices, a background's or
   species' (origins), a feat's. An imported character's own proficiencies have no record: they read
   "not recorded" until the creation check or a change here records them. Nothing here changes the database. */
import { resolve } from './engine.js';
import { classTraits } from './levelup.js';
import { fold } from './text.js';
import { SKILLS } from './rules-data.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const num = (x) => NUM[String(x || '').toLowerCase()] || parseInt(x, 10) || 0;

/** A name for an origins key: "background" → "Background (Entertainer)", a feat's "manual:…" → the feat. */
function originLabel(c, key) {
  if (key === 'background') return c.background ? `Background (${c.background})` : 'Background';
  if (key === 'species') return c.species ? `Species (${c.species})` : 'Species';
  const f = (c.feats || []).find((x) => x.origin === key);
  if (f) return f.name;
  return String(key).replace(/^manual:/, '');
}

/** The label for level i: "Core Bard Traits" for the first class's level 1, else "Bard 4" (with its feat). */
function levelLabel(c, i) {
  const lv = c.levels[i]; let k = 0;
  for (let j = 0; j <= i; j++) if (c.levels[j].cls === lv.cls) k++;
  if (i === 0) return `Core ${lv.cls} Traits`;
  const feats = lv.choices?.feats || [];
  return `${lv.cls} ${k}${feats.length ? ` (${feats.join(', ')})` : ''}`;
}

/** A name for one choice an origin made: its own tool or skill choice → the origin ("Background (Entertainer)"),
    its Origin feat's → the feat ("Musician"). */
export function featureLabel(c, origin, feature) {
  if (!feature || /^(Tool|Skill) Proficiencies$/.test(feature)) return originLabel(c, origin);
  return feature;
}

/**
 * Where each proficiency came from. Returns { skills: { Skill: [{ label, exp, origin?, feature?, loose? }] },
 * tools: { name: [{ label, origin?, feature?, loose? }] } }, keyed by the names as the character has them.
 * loose: from an origin, but not known which of its choices (a character built before choices were told apart).
 * Proficient with no record: an empty list.
 */
export function proficiencySources(c) {
  const skills = {}, tools = {};
  const addS = (s, label, exp = false, more = {}) => { (skills[s] = skills[s] || []).push({ label, exp, ...more }); };
  const addT = (t, label, more = {}) => { const k = (c.proficiencies?.tools || []).find((x) => fold(x) === fold(t)) || t; (tools[k] = tools[k] || []).push({ label, ...more }); };
  (c.levels || []).forEach((lv, i) => {
    const ch = lv.choices || {}, label = levelLabel(c, i);
    for (const s of ch.skills || []) addS(s, label);
    for (const s of ch.expertise || []) addS(s, label, true);
    for (const t of ch.tools || []) addT(t, label);
    for (const t of ch.grants?.tools || []) addT(t, label);
  });
  for (const [key, o] of Object.entries(c.origins || {})) {
    const label = originLabel(c, key), by = o.by || {};
    const covered = (k) => new Set(Object.values(by).flatMap((f) => f[k] || []).map(fold));
    for (const [feature, f] of Object.entries(by)) {
      const more = { origin: key, feature }, l = featureLabel(c, key, feature);
      for (const s of f.skills || []) addS(s, l, false, more);
      for (const s of f.expertise || []) addS(s, l, true, more);
      for (const t of f.tools || []) addT(t, l, more);
    }
    const cs = covered('skills'), ce = covered('expertise'), ct = covered('tools');
    for (const s of o.skills || []) if (!cs.has(fold(s))) addS(s, label, false, { origin: key, loose: true });
    for (const s of o.expertise || []) if (!ce.has(fold(s))) addS(s, label, true, { origin: key, loose: true });
    for (const t of o.tools || []) if (!ct.has(fold(t))) addT(t, label, { origin: key, loose: true });
  }
  for (const [s, v] of Object.entries(c.proficiencies?.skills || {})) if (v && !skills[s]) skills[s] = [];
  for (const t of c.proficiencies?.tools || []) if (!tools[t]) tools[t] = [];
  return { skills, tools };
}

/**
 * What the first class's Core Traits let the player pick at level 1, and what was picked.
 * Returns null without a first class, else { cls, skills: { count, from, picked, prefill, text },
 * tools: { count, what, picked, prefill, text } | null }. picked: recorded at level 1. prefill (imported
 * characters, nothing recorded): proficiencies with no recorded source that fit, when they fill the count exactly.
 */
export function coreTraits(c, lib) {
  const lv = c.levels?.[0]; if (!lv) return null;
  const e = resolve(c, lib, 'class', lv.cls).entry; if (!e) return null;
  const f = e.fields || {}, src = proficiencySources(c), ch = lv.choices || {};
  const untraced = (list) => list.filter(([, from]) => !from.length).map(([n]) => n);
  // Skills: "Choose any 3 skills", "Choose 2: Athletics, Intimidation, …".
  const st = f['Skill Proficiencies'] || f.Skills || '';
  const m = /choose\s+(any\s+)?(\w+)\s*:?\s*(?:skills?\b)?\s*(?:from\s+)?(.*)$/i.exec(st);
  let skills = null;
  if (m) {
    const named = Object.keys(SKILLS).filter((s) => new RegExp('\\b' + s + '\\b', 'i').test(m[3]));
    const from = m[1] || !named.length ? Object.keys(SKILLS) : named;
    const count = num(m[2]) || 2;
    const picked = (ch.skills || []).filter((s) => from.includes(s));
    const loose = untraced(Object.entries(src.skills)).filter((s) => from.includes(s));
    skills = { count, from, picked, prefill: !picked.length && loose.length === count ? loose : [], loose: picked.length ? [] : loose, text: st };
  }
  // Tools: "Choose 3 Musical Instruments", "Thieves' Tools", "One type of Artisan's Tools of your choice".
  const tp = classTraits(e, false).pending.find((p) => p.kind === 'tools');
  let tools = null;
  if (tp) {
    const fixed = new Set(classTraits(e, false).tools.map(fold));
    const picked = (ch.tools || []).filter((t) => !fixed.has(fold(t)));
    const loose = untraced(Object.entries(src.tools));
    tools = { count: tp.count || 1, what: tp.what, picked, prefill: !picked.length && loose.length === (tp.count || 1) ? loose : [], loose: picked.length ? [] : loose, text: f['Tool Proficiencies'] || '' };
  }
  return { cls: lv.cls, skills, tools };
}

/** Does anything other than level 1's picks give this skill / tool? */
function otherSource(c, kind, name) {
  const src = proficiencySources(c)[kind];
  const key = Object.keys(src).find((k) => fold(k) === fold(name));
  return (src[key] || []).some((x) => x.label !== levelLabel(c, 0) && !x.exp);
}

/**
 * Change the level-1 picks. old: what counted as the earlier picks (recorded ones, or the pre-filled ones of an
 * imported character); picks: the new ones. What goes loses its proficiency unless something else gives it;
 * Expertise in a skill that goes is taken off and offered again (a pending choice at the level that gave it).
 * Returns { character, lostExpertise: [skill], pending: [new pending] }.
 */
export function changeCoreTraits(c, { skills = null, tools = null, oldSkills = [], oldTools = [] }) {
  const next = clone(c), lv = next.levels[0];
  lv.choices = lv.choices || {};
  next.proficiencies = next.proficiencies || {};
  const lostExpertise = [], pending = [];
  if (skills) {
    const sk = (next.proficiencies.skills = { ...(next.proficiencies.skills || {}) });
    for (const s of oldSkills.filter((x) => !skills.includes(x))) {
      if (otherSource(c, 'skills', s)) continue;
      if (sk[s] === 2) {
        lostExpertise.push(s);
        // The level that gave the Expertise offers it again.
        const i = next.levels.findIndex((l) => (l.choices?.expertise || []).includes(s));
        if (i >= 0) {
          next.levels[i].choices.expertise = next.levels[i].choices.expertise.filter((x) => x !== s);
          let k = 0; for (let j = 0; j <= i; j++) if (next.levels[j].cls === next.levels[i].cls) k++;
          const p = { id: 'ex-' + Date.now().toString(36) + lostExpertise.length, levelIndex: i, cls: next.levels[i].cls, classLevel: k, kind: 'expertise', title: 'Expertise (choose again)', feature: 'Expertise', text: `${s} is no longer one of your skills, so its Expertise is chosen again.`, count: 1 };
          next.pending = [...(next.pending || []), p]; pending.push(p);
        }
      }
      delete sk[s];
    }
    for (const s of skills) if (!sk[s]) sk[s] = 1;
    lv.choices.skills = [...skills];
  }
  if (tools) {
    const keep = (next.proficiencies.tools || []).filter((t) => {
      const gone = oldTools.some((o) => fold(o) === fold(t)) && !tools.some((n) => fold(n) === fold(t));
      return !gone || otherSource(c, 'tools', t);
    });
    for (const t of tools) if (!keep.some((x) => fold(x) === fold(t))) keep.push(t);
    next.proficiencies.tools = keep;
    lv.choices.tools = [...tools];
  }
  return { character: next, lostExpertise, pending };
}

/** Take back the Expertise picked at level i and offer it again. Returns { character, pending } or null. */
export function reopenExpertise(c, i) {
  const lv = c.levels?.[i]; const had = lv?.choices?.expertise || [];
  if (!had.length) return null;
  const next = clone(c), sk = (next.proficiencies.skills = { ...(next.proficiencies.skills || {}) });
  for (const s of had) if (sk[s] === 2) sk[s] = 1;
  next.levels[i].choices.expertise = [];
  let k = 0; for (let j = 0; j <= i; j++) if (next.levels[j].cls === lv.cls) k++;
  const p = { id: 'ex-' + Date.now().toString(36), levelIndex: i, cls: lv.cls, classLevel: k, kind: 'expertise', title: 'Expertise', feature: 'Expertise', text: '', count: had.length };
  next.pending = [...(next.pending || []), p];
  return { character: next, pending: p, had };
}

/* ---------- a background's own picks ---------- */
const SK = new Set(Object.keys(SKILLS));
const lowerFirst = (x) => String(x || '');

/**
 * What a background let the player pick, and what was picked: its ability increases, its tool (when it lets you
 * choose one), and its Origin feat's choices (Musician's instruments, Skilled's skills or tools, Crafter's tools,
 * Magic Initiate's spells). Returns null without a background in the database, else
 * { name, abilities: { allowed, current }, picks: [{ feature, label, kind: 'tools'|'skills'|'spells', count, what,
 *   tools, from, current, text, levels? }] }.
 */
export function backgroundPicks(c, lib, featChoicesAs) {
  if (!c.background) return null;
  const e = resolve(c, lib, 'background', c.background).entry; if (!e) return null;
  const f = e.fields || {}, o = (c.origins || {}).background || {}, by = o.by || {};
  const allowed = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'].filter((ab) => new RegExp('\\b' + { STR: 'Strength', DEX: 'Dexterity', CON: 'Constitution', INT: 'Intelligence', WIS: 'Wisdom', CHA: 'Charisma' }[ab] + '\\b', 'i').test(f['Ability Scores'] || ''));
  const current = (c.abilities?.bonuses || []).filter((b) => b.origin === 'background').map((b) => ({ ab: b.ab, value: +b.value }));
  const picks = [];
  const got = (feature, kind) => (by[feature]?.[kind] || []);
  const tp = String(f['Tool Proficiencies'] || '').trim();
  const tch = /choose (one|two) (?:kind|type)s? of ([A-Z][A-Za-z’' ]+)/i.exec(tp) || /\b(one|two) (?:kind|type)s? of ([A-Z][A-Za-z’' ]+?) of your choice/i.exec(tp);
  if (tch) picks.push({ feature: 'Tool Proficiencies', label: 'Tool', kind: 'tools', count: num(tch[1]) || 1, what: tch[2], current: got('Tool Proficiencies', 'tools'), text: tp });
  const feat = (c.feats || []).find((x) => x.origin === 'background');
  const fe = feat && (lib.find('feat', feat.name.replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', feat.name));
  if (fe && featChoicesAs) {
    const ch = featChoicesAs(fe, feat.name);
    for (const x of ch.filter((y) => y.kind === 'tools' || y.kind === 'skills')) {
      picks.push({ feature: x.feature, label: x.feature, kind: x.kind, count: x.count || 1, what: x.what, tools: !!x.tools, from: x.from, current: [...got(x.feature, 'skills'), ...got(x.feature, 'tools')], text: lowerFirst(x.title) });
    }
    const sp = ch.filter((y) => y.kind === 'spellpick');
    if (sp.length) picks.push({ feature: sp[0].feature, label: sp[0].feature, kind: 'spells', count: sp.reduce((t, y) => t + (y.count || 1), 0), current: (c.spells || []).filter((s) => s.origin === 'background' && s.from === sp[0].feature).map((s) => s.name), text: sp.map((y) => y.title).join('; ') });
  }
  // A 2024 shape: +2 and +1 to two different ones, or +1 to each of the three. Anything else (counted twice) isn't.
  const sh = current.map((x) => `${x.ab}${x.value}`).sort().join(',');
  const one = (l) => l.every((x) => allowed.includes(x.ab)) && ((l.length === 2 && l[0].ab !== l[1].ab && l.some((x) => x.value === 2) && l.some((x) => x.value === 1)) || (l.length === 3 && l.every((x) => x.value === 1) && new Set(l.map((x) => x.ab)).size === 3));
  const valid = !current.length || one(current);
  // Counted twice (two sets recorded one after the other): the sets, so you can keep the one you chose.
  const sets = [];
  if (!valid) for (const n of [2, 3]) if (current.length === n * 2 && one(current.slice(0, n)) && one(current.slice(n))) {
    const a = current.slice(0, n), b = current.slice(n), same = a.map((x) => x.ab + x.value).join() === b.map((x) => x.ab + x.value).join();
    sets.push(...(same ? [a] : [a, b]));   // the same set twice: one button
  }
  void sh;
  return { name: e.name, abilities: allowed.length ? { allowed, current, valid, sets } : null, picks };
}

/** New ability increases from the background (+2/+1 or +1/+1/+1 among its three). */
export function setBackgroundIncreases(c, increases) {
  const next = clone(c);
  next.abilities.bonuses = [...(next.abilities.bonuses || []).filter((b) => b.origin !== 'background'), ...increases.filter((x) => +x.value).map((x) => ({ ab: x.ab, value: +x.value, source: c.background, origin: 'background' }))];
  return next;
}

/**
 * Change one tool or skill pick an origin made (the background's tool, its feat's instruments or skills).
 * old: what counted as the earlier picks; picks: the new ones. What goes loses its proficiency unless something
 * else gives it. Returns the changed character.
 */
export function changeOriginPick(c, origin, feature, { picks, old }) {
  const next = clone(c);
  next.origins = next.origins || {};
  const o = (next.origins[origin] = { ...(next.origins[origin] || {}) });
  const src = proficiencySources(c), mine = featureLabel(c, origin, feature);
  const elsewhere = (kind, n) => { const k = Object.keys(src[kind]).find((x) => fold(x) === fold(n)); return (src[kind][k] || []).some((x) => !x.exp && x.label !== mine && !(x.loose && x.origin === origin)); };
  const isSkill = (n) => SK.has(n);
  const gone = old.filter((n) => !picks.some((p) => fold(p) === fold(n)));
  next.proficiencies = { ...(next.proficiencies || {}) };
  const sk = (next.proficiencies.skills = { ...(next.proficiencies.skills || {}) });
  let tools = [...(next.proficiencies.tools || [])];
  for (const n of gone) {
    if (isSkill(n)) { if (!elsewhere('skills', n) && sk[n] === 1) delete sk[n]; }
    else if (!elsewhere('tools', n)) tools = tools.filter((t) => fold(t) !== fold(n));
  }
  for (const n of picks) {
    if (isSkill(n)) { if (!sk[n]) sk[n] = 1; }
    else if (!tools.some((t) => fold(t) === fold(n))) tools.push(n);
  }
  next.proficiencies.tools = tools;
  const drop = (list) => (list || []).filter((x) => !old.some((n) => fold(n) === fold(x)) && !picks.some((n) => fold(n) === fold(x)));
  o.skills = [...drop(o.skills), ...picks.filter(isSkill)];
  o.tools = [...drop(o.tools), ...picks.filter((n) => !isSkill(n))];
  o.by = { ...(o.by || {}), [feature]: { ...((o.by || {})[feature] || {}), skills: picks.filter(isSkill), tools: picks.filter((n) => !isSkill(n)) } };
  return next;
}

/**
 * The spells an origin's feat gave (Magic Initiate) go, and its spell choices are asked for again.
 * spellChoices: that feat's choices (featChoicesAs). Returns { character, pending: [new pending] }.
 */
export function reopenOriginSpells(c, origin, feature, spellChoices) {
  const next = clone(c);
  next.spells = (next.spells || []).filter((s) => !(s.origin === origin && s.from === feature));
  const o = next.origins?.[origin];
  if (o?.by?.[feature]) { const was = o.by[feature].spells || []; o.spells = (o.spells || []).filter((x) => !was.includes(x)); o.by = { ...o.by, [feature]: { ...o.by[feature], spells: [] } }; }
  const pending = spellChoices.filter((x) => x.kind === 'spellpick' || x.kind === 'castability').map((x, i) => ({ id: 'rp-' + Date.now().toString(36) + i, levelIndex: null, origin, ...x }));
  next.pending = [...(next.pending || []), ...pending];
  return { character: next, pending };
}

/** Keeps one set of a doubled background's increases (sets[k] of backgroundPicks): the other comes off the bonuses
    and goes back onto the base scores, so every total stays the same. */
export function keepBackgroundSet(c, k) {
  const next = JSON.parse(JSON.stringify(c));
  const bg = (next.abilities.bonuses || []).filter((b) => b.origin === 'background');
  const n = bg.length / 2;
  if (!Number.isInteger(n) || (n !== 2 && n !== 3)) return next;
  const drop = k === 0 ? bg.slice(n) : bg.slice(0, n);
  for (const b of drop) next.abilities.base[b.ab] += +b.value;
  next.abilities.bonuses = next.abilities.bonuses.filter((b) => !drop.includes(b));
  return next;
}

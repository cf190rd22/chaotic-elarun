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

/**
 * Where each proficiency came from. Returns { skills: { Skill: [{ label, exp }] }, tools: { name: [label] } },
 * keyed by the names as the character has them. Proficient with no record: an empty list.
 */
export function proficiencySources(c) {
  const skills = {}, tools = {};
  const addS = (s, label, exp = false) => { (skills[s] = skills[s] || []).push({ label, exp }); };
  const addT = (t, label) => { const k = (c.proficiencies?.tools || []).find((x) => fold(x) === fold(t)) || t; (tools[k] = tools[k] || []).push(label); };
  (c.levels || []).forEach((lv, i) => {
    const ch = lv.choices || {}, label = levelLabel(c, i);
    for (const s of ch.skills || []) addS(s, label);
    for (const s of ch.expertise || []) addS(s, label, true);
    for (const t of ch.tools || []) addT(t, label);
    for (const t of ch.grants?.tools || []) addT(t, label);
  });
  for (const [key, o] of Object.entries(c.origins || {})) {
    const label = originLabel(c, key);
    for (const s of o.skills || []) addS(s, label);
    for (const s of o.expertise || []) addS(s, label, true);
    for (const t of o.tools || []) addT(t, label);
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
  return (src[key] || []).some((x) => (typeof x === 'string' ? x : x.label) !== levelLabel(c, 0) && !(typeof x === 'object' && x.exp));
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

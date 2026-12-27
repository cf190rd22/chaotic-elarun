/* Proficiencies a class, subclass or species feature gives outright, read from its text each time the sheet is worked
   out, so they're never missed: "you gain proficiency with medium armor and the scimitar" (College of Swords, in its
   own description in the database), "proficiency with Martial weapons and training with Medium armor and Shields"
   (Skald), "proficiency with the Herbalism Kit", "proficiency in the Insight and Medicine skills". Choices ("of your
   choice"), options a feature offers (Primal Order's Warden) and anything conditional ("while you wear this mask",
   "until the bond ends") are left to their own pickers or to the player. */
import { fold } from './text.js';
import { SKILLS } from './rules-data.js';

const cap = (s) => s.replace(/(^|\s)([a-z])/g, (m, a, b) => a + b.toUpperCase());
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const CONDITIONAL = /\b(while|until|if|alternatively|of your choice|choose|whenever|each time|for the duration|when you (?:cast|use|take|hit))\b/i;

/** One feature's grants: { armor: [], weapons: [], tools: [], skills: [] }. level: the class level reached (for "at 6th level"). */
export function grantsFromText(text, { weaponNames = [], level = 20 } = {}) {
  const out = { armor: [], weapons: [], tools: [], skills: [] };
  const t = String(text || '');
  // A feature offering options ("Choose one of the following roles") gives nothing until one is chosen.
  const optionAt = t.search(/\b(?:choose one|one of the following)\b/i);
  const weaponSet = new Map(weaponNames.map((n) => [fold(n), n]));
  for (const s0 of t.split(/(?<=[.!?])\s+|\n/)) {
    const s = s0.trim();
    if (/\t/.test(s0)) continue;   // a table row: one option among several
    if (!/\byou (?:gain|have|get)\b[^.]*\b(?:proficiency|training) (?:with|in)\b/i.test(s)) continue;
    if (optionAt >= 0 && t.indexOf(s) > optionAt) continue;
    const at = /\bat (\d+)(?:st|nd|rd|th) level\b/i.exec(s);
    if (at && +at[1] > level) continue;
    if (CONDITIONAL.test(s.replace(/^when you join [^,]+,\s*/i, ''))) continue;
    const plain = s.replace(/\s*\([^)]*\)/g, '');
    const parts = [];
    // "You gain a Disguise Kit and a Poisoner's Kit, and you have proficiency with them."
    const them = /you gain ((?:an? [A-Z][\w’' ]+?(?:,\s*| and ))*an? [A-Z][\w’' ]+?),? and you have proficiency with (?:them|it)\b/i.exec(plain);
    if (them) parts.push(...them[1].split(/,\s*(?:and\s+)?|\s+and\s+/));
    for (const m of plain.matchAll(/\b(?:proficiency|training) (?:with|in) (.+?)(?=,? and (?:you|your|add|training|proficiency|can)\b|,? (?:but|which|so)\b|;|\.$|$)/gi)) {
      if (/\bor\b/i.test(m[1].replace(/\bthe [\w-]+ or [\w-]+ propert\w*/i, '')) || /^(?:this|that|them|it|one|two|three|any)\b/i.test(m[1])) continue;   // a choice, or a thing named elsewhere
      parts.push(...m[1].split(/,\s*(?:and\s+)?|\s+and\s+/));
    }
    for (const p0 of parts) {
      const p = p0.replace(/^(?:a set of|set of|the|all|an?|your)\s+/i, '').replace(/^set of\s+/i, '').replace(/^(?:the|all|an?)\s+/i, '').trim();
      if (!p) continue;
      let m;
      if ((m = /^(light|medium|heavy) armou?r$/i.exec(p))) out.armor.push(`${cap1(m[1].toLowerCase())} armor`);
      else if (/^shields?$/i.test(p)) out.armor.push('Shields');
      else if (/\bweapons?\b/i.test(p)) out.weapons.push(cap1(p.replace(/\bweapon\b/i, 'weapons')));
      else if (weaponSet.has(fold(p)) || weaponSet.has(fold(p.replace(/s$/, '')))) out.weapons.push(weaponSet.get(fold(p)) || weaponSet.get(fold(p.replace(/s$/, ''))));
      else if (/\b(kit|tools|supplies|utensils|set)\b/i.test(p)) out.tools.push(cap(p));
      else if ((m = /^(.+?) skills?$/i.exec(p))) for (const k of m[1].split(/,\s*(?:and\s+)?|\s+and\s+/)) { const sk = Object.keys(SKILLS).find((x) => fold(x) === fold(k.trim())); if (sk) out.skills.push(sk); }
      else { const sk = Object.keys(SKILLS).find((x) => fold(x) === fold(p)); if (sk) out.skills.push(sk); }
    }
  }
  return out;
}

/** Everything the character's features give: [{ kind, name, from }] and the merged lists. features: [{ name, text, from, level? }]. */
export function featureGrants(features, opts = {}) {
  const list = [];
  for (const f of features || []) {
    if (/options?$/i.test(f.name || '')) continue;
    const g = grantsFromText(f.text, { ...opts, level: f.level ?? opts.level ?? 20 });
    for (const kind of ['armor', 'weapons', 'tools', 'skills']) for (const name of g[kind]) list.push({ kind, name, from: f.from || f.name });
  }
  const by = (k) => [...new Map(list.filter((x) => x.kind === k).map((x) => [fold(x.name), x.name])).values()];
  return { list, armor: by('armor'), weapons: by('weapons'), tools: by('tools'), skills: by('skills') };
}

/** The character's own proficiencies with what their features give added (nothing taken away, nothing stored). */
export function withGrants(profs, g) {
  const p = profs || {};
  const add = (have, more) => { const s = new Set((have || []).map(fold)); return [...(have || []), ...more.filter((x) => !s.has(fold(x)))]; };
  const skills = { ...(p.skills || {}) };
  for (const s of g.skills) if (!(+skills[s] > 0)) skills[s] = 1;
  return { ...p, armor: add(p.armor, g.armor), weapons: add(p.weapons, g.weapons), tools: add(p.tools, g.tools), skills };
}

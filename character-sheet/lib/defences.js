/*
 * Defences: Resistances, Immunities and Vulnerabilities, and what changes your saving throws (Advantage to avoid or end
 * Charmed, +1 on saves), each with where it comes from. Read from the text of what the character has: class and subclass
 * features up to their level, species traits (and the lineage option chosen), feats, features and options chosen, items
 * worn (and attuned, if they need it), modes switched on in Actions, and what the player added by hand.
 *
 * Something a feature does only when used (Rage, a Bonus Action, spending points) is listed under "when", with that
 * feature, and never as always on.
 *
 * defences(c, lib, d?) -> { resist, immune, vuln, saves, checks, when } ; each [{ what, why, note?, own?, id? }]
 */
import { classLevels } from './engine.js';
import { featuresUpTo } from './library.js';
import { speciesTraits } from './build.js';
import { equipmentTables, resolveItem } from './equipment.js';
import { actionPrefs, modeMarks } from './actions.js';
import { DAMAGE_TYPES } from './modetext.js';
import { CONDITIONS } from './richtext.js';
import { fold } from './text.js';
import { spiritsOnYou, benefitForYou } from './spirits.js';

const ABN = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
// A feature used now and then, not always on: what it does belongs to "when it's used".
const ACTIVATED = /\b(Cost: \d+|Bonus Action|Magic action|as an action|take the \w+ action|as a Reaction|you can expend|expend (?:a|one|\d+)|spend (?:a|one|\d+) \w+ Points?|While active|while (?:it|this|the \w+) is active|for 1 minute|for 10 minutes|until the (?:start|end) of)\b/i;
const CONDITIONAL = /^(While|When|If|Until|As long as|Whenever|Once|For the duration|During)\b/i;
const OTHERS = /\b(a creature|another creature|allies|an ally|each creature|the target|that creature|one creature|willing creature|creatures of your choice)\b/i;

// A table in the text (rows with tabs: the Fiendish Legacies, Elven Lineages) lists every option, not the one you have.
const sentences = (t) => String(t || '').split('\n').filter((l) => !l.includes('\t')).join(' ').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean);
const typesIn = (s) => DAMAGE_TYPES.filter((d) => new RegExp(`\\b${d}\\b`, 'i').test(s));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Is this sentence about you (not a creature you affect)? */
const aboutYou = (s, at) => {
  const pre = s.slice(0, at);
  if (/\bignor\w*\s+(?:(?:a|the|any) )?(?:target|creature)?(?:s|’s|'s|s’|s')?\s*$/i.test(pre)) return false;   // "… ignores Resistance to Necrotic damage": the enemy's
  if (/^\s*(?:[A-Z][\w' ]+\.\s*)?$/.test(pre)) return true;          // starts with it (a bullet: "Damage Resistance. …")
  if (OTHERS.test(pre) && !/\byou and\b/i.test(pre)) return false;
  return /\b(you|your)\b/i.test(pre);
};
/** "While your Rage is active, …" -> "while your Rage is active"; "… while in your Aura of Protection." -> that. */
const condOf = (s) => {
  const m = /^((?:While|When|If|Until|As long as|Whenever|Once|For the duration|During)[^,]*),/i.exec(s);
  if (m) return m[1].charAt(0).toLowerCase() + m[1].slice(1);
  const t = /\b(while (?!(?:you (?:are )?)?(?:wear|wearing|hold|holding|carry|carrying|attuned))[^.,;]+)/i.exec(s);
  return t ? t[1].trim() : '';
};

/** What one sentence gives. kind: resist | immune | vuln | saves. */
export function readSentence(s, { itemName = '' } = {}) {
  const out = [];
  let m;
  const push = (kind, what) => out.push({ kind, what });
  // An item worn: "while wearing this ring" is met by wearing it.
  const t = s.replace(/,?\s*while (?:you (?:are )?)?(?:wear|wearing|hold|holding|carry|carrying|attuned to) (?:this|the|it)\b[^,.]*/i, '');
  for (const x of t.matchAll(/Resistance to ([^.]*?) damage((?:,?\s*(?:and|or)\s+[A-Z][a-z]+ damage)*)/gi)) {
    if (!aboutYou(t, x.index)) continue;
    const exc = /^\s*except ([^.]+)/i.exec(t.slice(x.index + x[0].length));
    if (/^all\b/i.test(x[1]) && exc) push('resist', `All damage except ${typesIn(exc[1]).join(', ') || exc[1]}`);
    else if (/\ball damage except\b/i.test(x[0])) push('resist', `All damage except ${typesIn(x[1]).join(', ')}`);
    else if ((m = /the damage type (?:determined by|of|chosen for) your ([A-Z][\w’' ]+?) trait/i.exec(x[1] + ' damage' + t.slice(x.index + x[0].length)))) push('resist', { ref: m[1] });
    else if (/^an?$/i.test(x[1].trim()) && /^ type\b/i.test(t.slice(x.index + x[0].length))) push('resist', 'A damage type (see the feature)');
    else if (/\bone damage type\b|\bone type\b|the chosen type|of your choice/i.test(t.slice(x.index, x.index + x[0].length + 16))) { const n = typesIn(itemName); if (n.length) n.forEach((d) => push('resist', d)); else push('resist', 'One damage type (choose)'); }
    else typesIn(x[1] + (x[2] || '')).forEach((d) => push('resist', d));
  }
  for (const x of t.matchAll(/Resistance to the damage (?:of|from|dealt by) spells/gi)) if (aboutYou(t, x.index)) push('resist', 'Damage from spells');
  for (const x of t.matchAll(/Vulnerability to ([^.]*?) damage((?:,?\s*(?:and|or)\s+[A-Z][a-z]+ damage)*)/gi)) if (aboutYou(t, x.index)) typesIn(x[1] + (x[2] || '')).forEach((d) => push('vuln', d));
  for (const x of t.matchAll(/Immunity to ([^.]*?) damage((?:,?\s*(?:and|or)\s+[A-Z][a-z]+ damage)*)/gi)) if (aboutYou(t, x.index)) typesIn(x[1] + (x[2] || '')).forEach((d) => push('immune', d));
  for (const x of t.matchAll(/(?:Immunity to|immune to) (?:the )?([A-Z][a-z]+)(?: and ([A-Z][a-z]+))?(?: conditions?)?/g)) {
    if (!aboutYou(t, x.index)) continue;
    for (const w of [x[1], x[2]]) if (w && CONDITIONS.includes(cap(w.toLowerCase()))) push('immune', `${cap(w.toLowerCase())} (condition)`);
  }
  for (const x of t.matchAll(/(?:you )?can(?:'|’)t be (charmed|frightened|poisoned|paralyzed|petrified|stunned|blinded|deafened)/gi)) if (aboutYou(t, x.index) || /^you/i.test(x[0])) push('immune', `${cap(x[1].toLowerCase())} (condition)`);
  if (/magic can(?:'|’)t put you to sleep/i.test(t)) push('immune', 'Magical sleep');
  if (/\bimmun\w* to disease\b/i.test(t)) push('immune', 'Disease');
  // Saving throws: Advantage / Disadvantage on some of them, and why.
  for (const x of t.matchAll(/\b(Advantage|Disadvantage) on ([^.]*?saving throws?[^.]*)/g)) {
    if (!aboutYou(t, x.index)) continue;
    const rest = x[2].split(/,\s*(?:and|but)\s+(?:you|your)\b|;/)[0].replace(/saving throws? you make to/i, 'saves to').replace(/saving throws?/i, 'saves').replace(/\s+$/, '');
    const abs = Object.keys(ABN).filter((a) => new RegExp(`\\b${a}\\b`, 'i').test(rest.split(/\bsaves\b/)[0]));
    out.push({ kind: 'saves', what: `${x[1] === 'Advantage' ? 'Advantage' : 'Disadvantage'} on ${rest}`, x: x[1] === 'Advantage' ? 'adv' : 'dis', abs: abs.map((a) => ABN[a]) });
  }
  if ((m = /bonus to (?:all )?(?:your )?saving throws equal to your (\w+) modifier/i.exec(t)) && aboutYou(t, m.index)) out.push({ kind: 'saves', what: `Bonus to saves equal to your ${cap(m[1])} modifier`, x: 'bonus' });
  // A bonus on saves against one thing: "Whenever you make a saving throw against the Frightened condition, you gain a
  // bonus to the saving throw equal to your Proficiency Bonus" (Grizzled). Always on: the "whenever" is the save itself.
  const vsBonus = /saving throws? (?:you make )?against (?:the |being )?([^,.]+?)(?: conditions?)?,\s*you (?:gain|get|have|add) (?:a )?(?:\+(\d+) )?bonus to (?:the|that|those) saving throws?(?: equal to your ([A-Z][\w ]*?(?:Bonus|modifier)))?(?=[.,;]|$)/i.exec(t)
    || /(?:a )?(?:\+(\d+) )?bonus to saving throws (?:you make )?against (?:the |being )?([^,.]+?)(?: conditions?)?(?: equal to your ([A-Z][\w ]*?(?:Bonus|modifier)))?(?=[.,;]|$)/i.exec(t);
  if (vsBonus && aboutYou(t, vsBonus.index) || vsBonus && /^whenever you\b/i.test(t)) {
    const first = /^saving/i.test(vsBonus[0]);
    const vs = first ? vsBonus[1] : vsBonus[2], n = first ? vsBonus[2] : vsBonus[1], eq = vsBonus[3];
    out.push({ kind: 'saves', what: `${n ? `+${n}` : eq ? `Bonus equal to your ${eq}` : 'A bonus'} on saves against ${vs.replace(/^the /i, '')}`, x: 'bonus', always: true, eq: eq || '' });
  }
  // Something that happens when you become Bloodied: "Immediately after you take damage that causes you to be Bloodied,
  // you gain Heroic Inspiration" (Grizzled). The sheet gives it when damage takes you to half your Hit Points or lower.
  if (/\b(?:causes? you to (?:be|become)|you (?:are|become|['’]re) (?:now )?|leaves you)\s*Bloodied\b|\bwhen(?:ever)? you (?:are|become) Bloodied\b/i.test(t) && /\byou (?:gain|regain|get) Heroic Inspiration\b/i.test(t)) out.push({ kind: 'bloodied', what: 'Heroic Inspiration', always: true });
  // Ability checks and skills: "you have Advantage on Wisdom (Survival) checks made to forage for food and water".
  for (const x of t.matchAll(/\b(Advantage|Disadvantage) on ((?:any |all )?(?:(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?: \([A-Z][\w ]+\))?|ability|[A-Z][a-z]+ \([A-Z][\w ]+\))(?:,? (?:and|or) (?:(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?: \([A-Z][\w ]+\))?))* checks?\b[^.;]*)/g)) {
    if (!aboutYou(t, x.index) && !/^you\b/i.test(t.slice(Math.max(0, x.index - 20)))) continue;
    const rest = x[2].split(/,\s*(?:and|but)\s+(?:you|your|the|a|an|it)\b/)[0].replace(/\s+$/, '');
    out.push({ kind: 'checks', what: `${x[1]} on ${rest}`, x: x[1] === 'Advantage' ? 'adv' : 'dis' });
  }
  return out;
}

/** Every resistance, immunity, vulnerability and saving-throw note the character has, with its reason. */
export function defences(c, lib, d = null) {
  const res = { resist: [], immune: [], vuln: [], saves: [], checks: [], bloodied: [], when: [] };
  const seen = new Set();
  const add = (kind, what, why, { note = '', when = '', own = false, id = null, x = null } = {}) => {
    const k = `${kind}|${fold(what)}|${when ? fold(why) : ''}`;
    if (!when && seen.has(k)) { const e = res[kind].find((y) => fold(y.what) === fold(what)); if (e && why && !e.why.split(', ').includes(why)) e.why += `, ${why}`; return; }
    seen.add(k);
    const e = { kind, what, why, ...(note ? { note } : {}), ...(own ? { own } : {}), ...(id ? { id } : {}), ...(x ? { x } : {}) };
    if (when) res.when.push({ ...e, when }); else res[kind].push(e);
  };
  const fromText = (text, why, { item = '', activated = null } = {}) => {
    const act = activated ?? ACTIVATED.test(String(text || ''));
    for (const s of sentences(text)) {
      for (const g0 of readSentence(s, { itemName: item })) {
        // "the damage type determined by your Draconic Ancestry trait": the ancestry you chose.
        let g = g0;
        // "a damage type associated with your current land choice": the land picked today, from the feature's own table.
        if (g.what === 'A damage type (see the feature)' && c.play?.landType) {
          const row = String(text || '').split('\n').find((l) => l.includes('\t') && fold(l).startsWith(fold(c.play.landType)));
          const ts = row ? typesIn(row) : [];
          if (ts.length) g = { ...g, what: `${ts[0]} (${c.play.landType} land)` };
        }
        if (g.what && typeof g.what === 'object') {
          const pick = (c.custom?.features || []).find((f) => fold(f.group || '') === fold(g.what.ref));
          const ts = pick ? typesIn(`${pick.name} ${pick.text || ''}`) : [];
          if (ts.length) { for (const d of ts.slice(1)) add(g.kind, d, why, { note: s }); g = { ...g, what: ts[0] }; }
          else g = { ...g, what: `${g.what.ref} damage type (choose your ${g.what.ref})` };
        }
        // "equal to your Proficiency Bonus": the number now, too.
        if (g.eq && d) { const v = /proficiency/i.test(g.eq) ? d.pb : (() => { const a = Object.keys(ABN).find((k) => new RegExp(k, 'i').test(g.eq)); return a ? d.mods?.[ABN[a]] : null; })(); if (v != null) g = { ...g, what: g.what.replace(/^Bonus equal to your .*? on /, `${v >= 0 ? '+' : ''}${v} on `) + ` (your ${g.eq})` }; }
        const cond = g.always ? '' : condOf(s);
        const when = g.always ? '' : cond || (act || CONDITIONAL.test(s) ? 'when used' : '');
        add(g.kind, g.what, why, { note: s, when, x: g.x });
      }
    }
  };
  if (!lib) return res;
  // Class and subclass features.
  for (const { cls, level } of classLevels(c)) {
    const ce = lib.find('class', cls), sub = (c.subclasses || {})[cls], se = sub ? lib.find('subclass', sub) : null;
    for (const f of featuresUpTo(ce, level)) fromText(f.text, `${cls}: ${f.name}`);
    for (const f of featuresUpTo(se, level)) fromText(f.text, `${sub}: ${f.name}`);
  }
  // Species traits (a trait's own text; the lineage or legacy option is the one chosen, below).
  const sp = c.species ? lib.find('species', c.species) : null;
  if (sp) for (const t of speciesTraits(sp)) fromText(t.text, `${sp.name}: ${t.name}`);
  // Feats.
  for (const f of c.feats || []) {
    const fe = lib.find('feat', String(f.name).replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', f.name);
    if (fe) fromText(fe.text, `Feat: ${fe.name}`);
  }
  // Options chosen and your own features (a Tiefling's legacy, an invocation, a fighting style).
  for (const f of c.custom?.features || []) fromText(f.text, f.group ? `${f.group}: ${f.name}` : f.name);
  // A Sojourner's spirits with them (or anywhere, with Harmonic Nexus).
  for (const sp of spiritsOnYou(c, lib)) fromText(benefitForYou(sp), `Spirit: The ${sp.name}`);
  // Items worn (attuned when they need it).
  const tables = equipmentTables(lib);
  for (const it of c.inventory || []) {
    if (!it.equipped) continue;
    const r = resolveItem(lib, tables, it);
    if (r.needsAttunement && !r.attuned) continue;
    if (r.text) fromText(r.text, it.name, { item: it.name });
    if (r.magic?.saveBonus) add('saves', `+${r.magic.saveBonus} on saves`, it.name, { x: 'bonus' });
  }
  // Modes switched on in Actions (Rage, a spell you're under).
  const p = actionPrefs(c);
  for (const k of c.play?.activeModes || []) {
    const m = p.modes[k]; if (!m) continue;
    for (const t of m.resist || []) add('resist', t, `${m.label || k} (on)`);
  }
  for (const a of modeMarks(c)) if (/^save:|^allSaves$/.test(a.target)) add('saves', `${a.x === 'adv' ? 'Advantage' : 'Disadvantage'} on ${a.target === 'allSaves' ? 'all' : a.target.slice(5)} saves`, `${a.why} (on)`, { x: a.x });
  // Added by hand (or brought from D&D Beyond).
  for (const o of c.defences || []) if (res[o.kind]) add(o.kind, o.what, o.why || 'Added by you', { own: true, id: o.id, x: o.kind === 'saves' ? (/^dis/i.test(o.what) ? 'dis' : /^adv/i.test(o.what) ? 'adv' : 'bonus') : null });
  // What's always on doesn't need saying again under "when".
  const always = new Set(['resist', 'immune', 'vuln', 'saves', 'checks'].flatMap((k) => res[k].map((e) => `${k}|${fold(e.what)}`)));
  res.when = res.when.filter((e) => !always.has(`${e.kind}|${fold(e.what)}`));
  return res;
}

/** D&D Beyond's "Defenses" box ("Immunities - Magical Sleep", "Resistances - Fire, Cold") as entries. */
export function parseDdbDefences(text) {
  const out = [];
  for (const part of String(text || '').split(/\n+|;\s*/)) {
    const m = /^\s*(Resistances?|Immunit(?:y|ies)|Vulnerabilit(?:y|ies))\s*[-–•:]\s*(.+)$/i.exec(part);
    if (!m) continue;
    const kind = /^res/i.test(m[1]) ? 'resist' : /^imm/i.test(m[1]) ? 'immune' : 'vuln';
    for (const w of m[2].split(/\s*[,•]\s*/)) if (w.trim()) out.push({ kind, what: w.trim() });
  }
  return out;
}

/** Damage of a type after the character's defences, by the 2024 rules: Immunity takes it to 0; Resistance halves it
 *  (rounded down) and Vulnerability doubles it, Resistance first; several of one kind count once. `defs` is what
 *  defences() returns; `extra` adds the conditional ones the player says apply now (e.g. [{ kind: 'resist' }] while
 *  raging). Returns { amount, steps: ['Resistance (Elf: …)'], kinds: Set }. No type: the damage as it is. */
export function damageAfterDefences(n, type, defs, extra = []) {
  const amount0 = Math.max(0, Math.floor(+n || 0));
  if (!type || !defs) return { amount: amount0, steps: [], kinds: new Set() };
  const hit = (list) => (list || []).filter((e) => fold(e.what) === fold(type) || typesIn(e.what).some((t) => fold(t) === fold(type)));
  const im = [...hit(defs.immune), ...extra.filter((e) => e.kind === 'immune')];
  const rs = [...hit(defs.resist), ...extra.filter((e) => e.kind === 'resist')];
  const vu = [...hit(defs.vuln), ...extra.filter((e) => e.kind === 'vuln')];
  const why = (l) => [...new Set(l.map((e) => e.why).filter(Boolean))].join(', ');
  if (im.length) return { amount: 0, steps: [`Immunity${why(im) ? ` (${why(im)})` : ''}`], kinds: new Set(['immune']) };
  let a = amount0; const steps = [], kinds = new Set();
  if (rs.length) { a = Math.floor(a / 2); steps.push(`Resistance${why(rs) ? ` (${why(rs)})` : ''}: halved`); kinds.add('resist'); }
  if (vu.length) { a *= 2; steps.push(`Vulnerability${why(vu) ? ` (${why(vu)})` : ''}: doubled`); kinds.add('vuln'); }
  return { amount: a, steps, kinds };
}

/** The conditional defences against a damage type ("while raging"): the player says whether they apply now. */
export function conditionalAgainst(type, defs) {
  if (!type || !defs) return [];
  return (defs.when || []).filter((e) => ['resist', 'immune', 'vuln'].includes(e.kind) && (fold(e.what) === fold(type) || typesIn(e.what).some((t) => fold(t) === fold(type))));
}

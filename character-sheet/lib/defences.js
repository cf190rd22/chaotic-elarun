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
  if (/\byou (?:\w+ )?(?:have|gain|get)\s+(?:a |an )?(?:\+\d+ )?$/i.test(pre)) return true;   // "…, you have Advantage on …": you, whatever came before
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

// Roll words ("Initiative rolls and Strength (Athletics) checks") as a list, each with its noun, the wording kept.
const NOUN = /\b(saving throws?|saves?|checks?|attack rolls?|attacks|rolls?|D20 Tests?)\b/i;
const ONEOFF = /\b(?:next|the check|that check|this check|the save|that save|this save|the roll|that roll|against (?:it|that creature|the target|them)|on it)\b/i;
const PLAIN_ROLL = /^(?:(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?: \([A-Z][\w ]+(?: or [A-Z][\w ]+)?\))? )?(?:ability )?(?:check|saving throw|save)(?: against (?:the )?(?:[A-Z]\w+(?: condition)?|spells(?: and (?:other )?magical effects)?))?$/i;
const START = /^(?:on |to )?(?:(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\b|Initiative|Death|saving|saves?\b|ability|attack|spell attack|D20|[A-Z][\w’']+ \(|Armor Class|AC\b|(?:all|any) )/i;
// "doesn't impose Disadvantage on …", "you don't have Disadvantage": not given, taken away.
const NEGATED = (t, at) => /(?:n[’']t|\bnot|\bno longer|\bwithout|\bnever)\s+(?:\w+\s+){0,2}$/i.test(t.slice(Math.max(0, at - 40), at));
function rollItems(clause) {
  let c = String(clause).split(/,\s*(?:and|but|as well as|while|if|when|unless|until|provided|which)\b|\s+(?:until|for \d+|for the next|for 1|unless|provided)\b|,\s*(?:you|your|the|it)\b|\s+and (?:can|you|it|is|are|has|have|gain|take|deal|when|its)\b/i)[0];
  // What follows the last roll word ("… checks made to forage for food and water") stays with the last one.
  const all = [...c.matchAll(new RegExp(NOUN.source, 'gi'))]; if (!all.length) return [];
  const last = all[all.length - 1], end = last.index + last[0].length;
  const tail = c.slice(end), head = c.slice(0, end).replace(/\(([^)]*)\)/g, (m) => m.replace(/ or /g, ' \u2228 ').replace(/, /g, ' \u201a '));
  // Split only where a new roll starts ("… checks and Strength saving throws"), not inside one ("made to identify or
  // perceive illusions").
  const parts = [];
  let from = 0;
  for (const m of head.matchAll(/,\s*(?:and|or)\s+|,\s+|\s+(?:and|or)\s+/gi)) {
    const right = head.slice(m.index + m[0].length);
    if (!START.test(right)) continue;
    parts.push(head.slice(from, m.index).trim()); from = m.index + m[0].length;
  }
  parts.push(head.slice(from).trim());
  for (let i = 0; i < parts.length; i++) parts[i] = parts[i].replace(/^(?:on|to)\s+/i, '');
  const out = [];
  for (let i = parts.length - 1, noun = ''; i >= 0; i--) { const m = NOUN.exec(parts[i]); if (m) noun = m[1]; out.unshift(m ? parts[i] : noun ? `${parts[i]} ${noun}` : parts[i]); }
  if (out.length) out[out.length - 1] += tail.replace(/\s+$/, '');
  return out.map((x) => x.replace(/ \u2228 /g, ' or ').replace(/ \u201a /g, ', ').replace(/^(?:your|any|all|on) /i, ''));
}
const rollKind = (p) => (/\binitiative\b/i.test(p) ? 'init' : /death sav/i.test(p) ? 'death' : /saving throw|\bsaves?\b/i.test(p) ? 'saves'
  : /\bD20 Tests?\b/i.test(p) ? 'checks' : /\battack/i.test(p) && !/\bcheck/i.test(p) ? 'attacks' : /\bchecks?\b/i.test(p) ? 'checks' : null);

/** What one sentence gives. kind: resist | immune | vuln | saves. */
export function readSentence(s, { itemName = '' } = {}) {
  const out = [];
  let m;
  const push = (kind, what) => out.push({ kind, what });
  // An item worn: "while wearing this ring" is met by wearing it.
  const t = s.replace(/,?\s*while (?:you (?:are )?)?(?:wear|wearing|hold|holding|carry|carrying|attuned to) (?:this|the|it|these|them)\b[^,.]*/i, '').replace(/^While (?:this|the) [^,]+? (?:is|are) on your person,\s*/i, '').replace(/^\s*,\s*/, '').replace(/^\w/, (m) => m.toUpperCase());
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
  // Saving throws: Advantage / Disadvantage on some of them, and why ("Death Saving Throws" and lower-case "advantage"
  // in older items too).
  // Each "Advantage on" read to the end of its own clause (a second one in the sentence is read on its own).
  const advAt = [...t.matchAll(/\b([Aa]dvantage|[Dd]isadvantage) on /g)].map((x) => [x.index, x[1], t.slice(x.index + x[0].length).split(/[.;]/)[0].split(/\b(?:[Aa]dvantage|[Dd]isadvantage) on\b/)[0]]);
  for (const x of advAt.filter((a) => /[Ss]aving [Tt]hrows?/.test(a[2])).map(([index, a, b]) => Object.assign([null, a, b], { index }))) {
    if (!aboutYou(t, x.index) || NEGATED(t, x.index)) continue;
    const rest = x[2].split(/,\s*(?:and|but)\s+(?:you|your|spell|attacks?|it|creatures?)\b|;/)[0].replace(/saving throws? you make to/i, 'saves to').replace(/saving throws?/i, 'saves').replace(/\s+$/, '');
    const abs = Object.keys(ABN).filter((a) => new RegExp(`\\b${a}\\b`, 'i').test(rest.split(/\bsaves\b/)[0]));
    const adv = /^a/i.test(x[1]);
    out.push({ kind: 'saves', what: `${adv ? 'Advantage' : 'Disadvantage'} on ${rest}`, x: adv ? 'adv' : 'dis', abs: abs.map((a) => ABN[a]), ...(ONEOFF.test(rest) ? { oneoff: true } : {}) });
  }
  // Checks, Initiative and attack rolls: "Advantage on Initiative rolls and Wisdom (Perception) checks".
  for (const x of advAt.map(([index, a, b]) => Object.assign([null, a, b], { index }))) {
    if (!aboutYou(t, x.index) || NEGATED(t, x.index)) continue;
    const adv = /^a/i.test(x[1]);
    for (const it of rollItems(x[2])) {
      const k = rollKind(it);
      if (!k || k === 'saves' || k === 'death') continue;   // saves: read above
      if (k === 'attacks' && /\bagainst you\b|\bother than you\b/i.test(it)) continue;   // attacks made against you: not your roll
      const what = k === 'init' ? `${adv ? 'Advantage' : 'Disadvantage'} on Initiative` : `${adv ? 'Advantage' : 'Disadvantage'} on ${it}`;
      out.push({ kind: k, what, x: adv ? 'adv' : 'dis', ...(ONEOFF.test(it) ? { oneoff: true } : {}) });
    }
  }
  // Bonuses: "+1 bonus to saving throws", "a bonus to Constitution saving throws equal to your Wisdom modifier (minimum
  // of +1)", "Whenever you make an Intelligence check, you gain a bonus to the check equal to your Wisdom modifier",
  // "you can add your Proficiency Bonus to any Strength (Athletics) check". Attack, damage and AC bonuses are counted
  // in the numbers already (items, fighting styles), so only saves and checks are noted here.
  const made = /\b(?:When|Whenever|If|Each time) you make (?:a|an|any) ([^,]+?),/i.exec(t);
  const bonusAt = [];
  for (const x of t.matchAll(/(?<![Pp]roficiency )(?:\+(\d+) )?bonus (?:to|on) ((?:your |any |all |the )?[^.;]+?)(?: equal to (twice |double )?your ([A-Z][\w ]*?(?:Bonus|modifier|level))(?:\s*\((?:minimum(?: bonus)?(?: of)? \+?(\d+)|round(?:ed)? down)\))?)?(?=[.;]|$| while\b| when\b| if\b| provided\b| as long as\b| for each\b| up to\b)/gi)) bonusAt.push({ at: x.index, n: x[1], tgt: x[2], mult: x[3], eq: x[4], min: x[5] });
  for (const x of t.matchAll(/\badd (twice |double )?your ([A-Z][\w ]*?(?:Bonus|modifier))(?: \(round(?:ed)? down\))? to (?:the result of )?((?:any |the |your |its )?[^.;,]+?)(?=[.;]|,|$| if\b| while\b| when\b| even\b)/gi)) bonusAt.push({ at: x.index, tgt: x[3], mult: x[1], eq: x[2] });
  for (const b of bonusAt) {
    if (!aboutYou(t, b.at) && !/^(?:you|your)\b/i.test(t.slice(Math.max(0, b.at - 6)).trim())) continue;
    const after = t.slice(b.at).split(/[.;]/)[0];
    if (/\b(?:the beast|the creature|it makes|they make|that creature|the target|an ally|the (?:defender|vestige|grim|bearer|wearer|familiar|companion))\b|\bits\b/i.test(after)) continue;
    if (!b.n && !b.eq) continue;   // "a bonus" with no number: nothing to add up (the text says it, the feature shows it)
    let tgt = b.tgt.replace(/^(?:your|any|all) /i, '');
    // "a bonus to the check": the roll named at the start ("Whenever you make an Intelligence check, …").
    if (/^(?:the|that|this|those) (?:check|roll|saving throw|save|ability check)s?$/i.test(tgt)) { if (!made) continue; tgt = made[1]; }
    const val = b.n ? `+${b.n}` : b.eq ? `Bonus equal to ${b.mult ? 'twice ' : ''}your ${b.eq}` : 'A bonus';
    for (const it of rollItems(tgt)) {
      const k = rollKind(it);
      if (k !== 'saves' && k !== 'checks' && k !== 'death') continue;
      if (/\bDCs?\b|Armor Class|\bAC\b|spell attack/i.test(it)) continue;
      const w = it.replace(/\bsaving throws?\b/gi, 'saves').replace(/\bsave\b/i, 'saves').replace(/^(?:the|a|an) /i, '');
      out.push({ kind: k === 'checks' ? 'checks' : 'saves', what: `${val} on ${/^saves\b/i.test(w) ? w : w}`, x: 'bonus', ...(b.eq ? { eq: b.eq, mult: b.mult ? 2 : 1, min: b.min ? +b.min : null } : {}),
        ...(made && PLAIN_ROLL.test(made[1]) && !/^(?:If|When you take|While)\b/i.test(t) ? { always: true } : {}), ...(ONEOFF.test(it) ? { oneoff: true } : {}) });
    }
  }
  // Heroic Inspiration you gain when something happens: "whenever you finish a Long Rest" (Human), "Immediately after you
  // take damage that causes you to be Bloodied" (Grizzled), "Whenever you roll a 1 on a D20 Test" (Faithful). auto says
  // which the sheet can see happen and give itself; the others are listed so you remember them.
  if (/(?<!\b(?:of|to|from|with|near|around|than|like) )\byou (?:also |then |immediately )?(?:gain|regain|get|receive) (?:one |a use of )?Heroic Inspiration\b/i.test(t) && (aboutYou(t, t.search(/Heroic Inspiration/)) || /^(?:\w+ly )?(?:When|Whenever|If|After|As|Each time)\b[^,]*\byou\b/i.test(t))) {
    const trig = (/Heroic Inspiration\b(?: (?:if you don[’']t already have it,? )?)?(?:,\s*)?((?:when|whenever|if|after|each time|as)\b[^.;]+)/i.exec(t)?.[1]
      || /^((?:\w+ly )?(?:When|Whenever|If|After|As|Each time)\b[^,]+),/i.exec(t)?.[1] || '').trim();
    const trig2 = /^if you don[’']t already have it$/i.test(trig) ? '' : trig;
    const auto = /\bBloodied\b/i.test(t) ? 'bloodied' : /\bfinish (?:a|your) Short or Long Rest\b|\bfinish (?:a|your) Short Rest\b/i.test(t) ? 'short' : /\bfinish (?:a|your) Long Rest\b/i.test(t) ? 'long'
      : /\broll (?:a )?1 on (?:a|the|your) d20\b/i.test(t) ? 'nat1' : /\broll Initiative\b/i.test(t) ? 'init' : null;
    out.push({ kind: 'insp', what: trig2 ? trig2.charAt(0).toUpperCase() + trig2.slice(1) : '', always: true, ...(auto ? { auto } : {}), ...(/don[’']t already have it/i.test(t) ? { ifNone: true } : {}) });
  }
  return out;
}

/** Every resistance, immunity, vulnerability and saving-throw note the character has, with its reason. */
export function defences(c, lib, d = null) {
  const res = { resist: [], immune: [], vuln: [], saves: [], checks: [], init: [], attacks: [], insp: [], when: [] };
  const seen = new Set();
  const add = (kind, what, why, { note = '', when = '', own = false, id = null, x = null, more = null } = {}) => {
    const k = `${kind}|${fold(what)}|${when ? fold(why) : ''}`;
    if (!when && seen.has(k)) { const e = res[kind].find((y) => fold(y.what) === fold(what)); if (e && why && !e.why.split(', ').includes(why)) e.why += `, ${why}`; return; }
    seen.add(k);
    const e = { kind, what, why, ...(note ? { note } : {}), ...(own ? { own } : {}), ...(id ? { id } : {}), ...(x ? { x } : {}), ...(more || {}) };
    if (when) res.when.push({ ...e, when }); else res[kind].push(e);
  };
  const fromText = (text, why, { item = '', activated = null } = {}) => {
    const act = activated ?? ACTIVATED.test(String(text || ''));
    let prev = '';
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
        if (g.eq && d) {
          const lv = /level/i.test(g.eq) ? ((/(\w+) level/i.exec(g.eq) || [])[1] && classLevels(c).find((x) => fold(x.cls) === fold(/(\w+) level/i.exec(g.eq)[1]))?.level) || d.totalLevel : null;
          const a = Object.keys(ABN).find((k) => new RegExp(k, 'i').test(g.eq));
          let v = /proficiency/i.test(g.eq) ? d.pb : lv != null && /level/i.test(g.eq) ? lv : a ? d.mods?.[ABN[a]] : null;
          if (v != null) { v *= g.mult || 1; if (g.min != null) v = Math.max(g.min, v); g = { ...g, what: g.what.replace(/^Bonus equal to .*? on /, `${v >= 0 ? '+' : ''}${v} on `) + ` (${g.mult === 2 ? 'twice ' : ''}your ${g.eq})` }; }
        }
        // "You gain Heroic Inspiration if you don't already have it": what brings it is the sentence before.
        if (g.kind === 'insp' && !g.what) g = { ...g, what: prev.length > 140 ? prev.slice(0, 137).replace(/\s+\S*$/, '') + '…' : prev };
        const cond = g.always ? '' : condOf(s);
        const when = g.always ? '' : g.oneoff ? (cond || 'when used') : cond || (act || CONDITIONAL.test(s) ? 'when used' : '');
        add(g.kind, g.what, why, { note: s, when, x: g.x, more: g.kind === 'insp' ? { auto: g.auto || null, ifNone: !!g.ifNone } : null });
      }
      prev = s;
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
  const always = new Set(['resist', 'immune', 'vuln', 'saves', 'checks', 'init', 'attacks'].flatMap((k) => res[k].map((e) => `${k}|${fold(e.what)}`)));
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

/**
 * Plain Advantage / Disadvantage that is always on, as roll marks: "Advantage on Initiative rolls" (Champion, a Sentinel
 * Shield), "Advantage on Wisdom (Perception) checks", "Advantage on Dexterity saving throws". Only the plain ones: a
 * check "made to forage" or a save "against spells" stays a note, since the sheet can't tell when it applies.
 * [{ target: 'initiative' | 'skill:Perception' | 'check:STR' | 'save:DEX' | 'allSaves', x, why }]
 */
const MARKS = new WeakMap();
const ABW = 'Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma';
export function textMarks(c, lib, skills = {}) {
  if (!lib || !c) return [];
  const had = MARKS.get(c); if (had && had.lib === lib) return had.v;
  let r; try { r = defences(c, lib); } catch { return []; }
  const out = [];
  for (const e of r.init) if (e.x === 'adv' || e.x === 'dis') out.push({ target: 'initiative', x: e.x, why: e.why });
  for (const e of r.checks) {
    const m = new RegExp(`^(?:Advantage|Disadvantage) on (${ABW})(?: \\(([A-Z][\\w ]+?)(?: or ([A-Z][\\w ]+?))?\\))? checks?$`).exec(e.what);
    if (!m || (e.x !== 'adv' && e.x !== 'dis')) continue;
    const sk = [m[2], m[3]].filter(Boolean);
    if (sk.length) for (const s of sk) { if (!Object.keys(skills).length || skills[s]) out.push({ target: 'skill:' + s, x: e.x, why: e.why }); }
    else out.push({ target: 'check:' + ABN[m[1].toLowerCase()], x: e.x, why: e.why });
  }
  for (const e of r.saves) {
    if (e.x !== 'adv' && e.x !== 'dis') continue;
    const rest = e.what.replace(/^(?:Advantage|Disadvantage) on /, '');
    if (rest === 'saves' || rest === 'all saves') { out.push({ target: 'allSaves', x: e.x, why: e.why }); continue; }
    const m = new RegExp(`^((?:${ABW})(?:,? (?:and|or) (?:${ABW}))*) saves$`).exec(rest);
    if (m) for (const a of m[1].split(/,? (?:and|or) /)) out.push({ target: 'save:' + ABN[a.toLowerCase()], x: e.x, why: e.why });
  }
  MARKS.set(c, { lib, v: out });
  return out;
}

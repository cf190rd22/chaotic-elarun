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
import { fxSources, fxResist, fxMarks, fxSpend, fxNotes, fxButtons } from './ownfx.js';
import { classLevels } from './engine.js';
import { featuresUpTo } from './library.js';
import { speciesTraits } from './build.js';
import { inlineOptions } from './levelup.js';
import { equipmentTables, resolveItem } from './equipment.js';
import { actionPrefs, modeMarks } from './actions.js';
import { DAMAGE_TYPES } from './modetext.js';
import { CONDITIONS } from './richtext.js';
import { fold } from './text.js';
import { spiritsOnYou, benefitForYou } from './spirits.js';

const ABN = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
// A feature used now and then, not always on: what it does belongs to "when it's used".
const ACTIVATED = /\b(Cost: \d+|Bonus Action|Magic action|as an action|take the \w+ action|as a Reaction|take a Reaction|use your Reaction|Once per turn|Once on each of your turns|you can expend|expend (?:a|one|\d+)|spend (?:a|one|\d+) \w+ Points?|While active|while (?:it|this|the \w+) is active|for 1 minute|for 10 minutes|until the (?:start|end) of)\b/i;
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
/* A state the sheet can see (your Hit Points say whether you're Bloodied): what follows it is read as usual and holds
   only while that's so. The reading is new, so it's marked for the player to check. */
const STATES = [
  [/^While you (?:are|’re|'re) Bloodied,\s*/i, 'bloodied', 'while Bloodied'],
  [/^While you have 0 Hit Points,\s*/i, 'zeroHp', 'while at 0 Hit Points'],
];
export const stateKeys = STATES.map((x) => x[1]);
const up1 = (x) => x.charAt(0).toUpperCase() + x.slice(1);
/** Damage a feature adds to your weapon attacks: "you add your Wisdom modifier to the damage you deal with Unarmed
    Strikes and Monk weapons", "a +1 bonus to attack and damage rolls made with the special weapon". Spells and
    cantrips are read in bonuses.js. tg: which attacks; sure: every word of the target understood. */
function dmgTargets(t) {
  const x = String(t).toLowerCase(), tg = {};
  if (/unarmed strikes?/.test(x)) tg.unarmed = 1;
  if (/monk weapons?/.test(x)) tg.monk = 1;
  if (/\bmelee (?:weapons?|(?:weapon )?attacks?)\b/.test(x)) tg.melee = 1;
  if (/\branged (?:weapons?|(?:weapon )?attacks?)\b/.test(x)) tg.ranged = 1;
  if (/\bheavy weapons?\b/.test(x)) tg.heavy = 1;
  if (/\bfinesse weapons?\b/.test(x)) tg.finesse = 1;
  if (/\bthrown weapons?\b/.test(x)) tg.thrown = 1;
  if (!Object.keys(tg).length && /\b(?:weapons?|weapon attacks?)\b/.test(x)) tg.weapon = 1;
  const left = x.replace(/unarmed strikes?|monk weapons?|melee|ranged|heavy|finesse|thrown|weapons?|attacks?|\b(?:and|or|any|your|the|a|with|that|you|make|made|rolls?|deal|using|wield|wielding)\b|[,()]/g, '').trim();
  return { tg, sure: !left && Object.keys(tg).length > 0 };
}
function readDamage(s) {
  const t = s;
  if (/\b(?:spells?|cantrips?)\b/i.test(t) || /\bone damage roll\b/i.test(t) || !aboutYou(t, 0)) return [];
  let m;
  if ((m = /\badd your (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier(?: \(minimum of \+?(\d)\))? to (?:the )?damage (?:you deal |rolls? (?:you make )?)?(?:with|of|for) ([^.;]+)/i.exec(t))) {
    const { tg, sure } = dmgTargets(m[3]); if (!Object.keys(tg).length) return [];
    return [{ kind: 'dmg', what: `+ your ${m[1]} modifier to damage with ${m[3].trim()}`, ab: ABN[m[1].toLowerCase()], min: m[2] ? +m[2] : null, tg, sure }];
  }
  if ((m = /\+(\d+) bonus to (?:attack and )?damage rolls (?:you make |made )?with ([^.;]+)/i.exec(t))) {
    const { tg, sure } = dmgTargets(m[2]); if (!Object.keys(tg).length) return [];
    return [{ kind: 'dmg', what: `+${m[1]} damage with ${m[2].trim()}`, n: +m[1], tg, sure }];
  }
  return [];
}
export function readSentence(s, opts = {}) {
  for (const [re, state, stateLabel] of STATES) {
    const m = re.exec(s);
    if (m) { const rest = up1(s.slice(m[0].length)); return [...readSentence0(rest, opts), ...readDamage(rest)].map((g) => ({ ...g, state, stateLabel, always: true, review: true })); }
  }
  return [...readSentence0(s, opts), ...readDamage(s)].map((g) => (g.kind === 'dmg' ? { ...g, review: true } : g));
}
function readSentence0(s, { itemName = '' } = {}) {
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
/* A rule the sheet could act on but none of its readers did: flagged so the player checks it, never dropped quietly.
   [pattern, what it is, handled elsewhere (by another part of the sheet) when this matches]. */
const RULEISH = [
  [/\b(?:Advantage|Disadvantage) on\b/, 'Advantage or Disadvantage'],
  [/\b(?:\+\d+ )?bonus (?:to|on) (?!the damage|damage|its damage|one damage)|\bpenalty (?:to|on)\b/i, 'A bonus or penalty', /Armor Class|\bAC\b|\bDC\b|spell attack|Proficiency Bonus (?:to|on)/],
  [/\b(?:Resistance|Immunity|Vulnerability) to\b|\bimmune to\b/i, 'A defence'],
  [/\bHeroic Inspiration\b/, 'Heroic Inspiration'],
  [/\bSpeed (?:increases|is|equals)\b|\b(?:Fly|Swim|Climb|Burrow)(?:ing)? Speed\b/i, 'Speed', /\bSpeed increases to \d+ feet\b/],
  [/\bHit Point maximum increases\b/i, 'Hit Point maximum', /\bTough\b|Dwarven Toughness/],
  [/\bArmor Class (?:equals|increases)|\bbonus to (?:your )?Armor Class\b|\bbonus to AC\b/, 'Armor Class', /Armor Class equals 10 plus your Dexterity|gain a \+\d bonus to Armor Class/],
  [/\bCritical Hit on a roll of\b|\bscore a Critical Hit on\b/i, 'Critical Hit range'],
  [/\bcan(?:'|’)t be (?:Blinded|Charmed|Deafened|Frightened|Grappled|Paralyzed|Petrified|Poisoned|Restrained|Stunned|put to sleep)/, 'A condition you can’t have'],
  [/\btreat (?:a|the|any) (?:d20 )?roll of \d+ or lower\b|\btreat the roll as a \d+\b|\b(?:roll|result) of \d+ or lower (?:as|can be treated)/i, 'A lowest roll'],
  [/\bcarrying capacity\b|\bcount as one size larger\b/i, 'Carrying capacity'],
  [/\byou (?:have|gain) (?:Darkvision|Blindsight|Tremorsense|Truesight)\b/, 'A sense', /^$/],
  // Anything else that changes a number or a roll: flagged whatever its wording, so nothing new slips by.
  [/\badd (?:your|a|an|\d|twice|half)\b[^.]*?\bto (?:the |its |your |one )?(?:damage|roll|total|result|check|save|attack)|\b(?:extra|additional) (?:\d+d\d+|\d+|die|dice|damage)\b|\bbonus to damage\b/i, 'Damage or a roll'],
  [/\bTemporary Hit Points\b/i, 'Temporary Hit Points'],
  [/\breroll\b|\broll (?:one |an )?additional\b|\broll (?:it |the die |the dice )?twice\b/i, 'A reroll or extra die'],
  [/\b(?:are|is) considered\b|\bcounts? as (?:having|being|a|an)\b/i, 'Counts as'],
  [/\breach (?:is|increases|becomes)\b|\bjump distance\b/i, 'Reach or movement'],
  [/\b(?:increases?|decreases?|reduces?|doubles?|halves?) (?:by|to)\b[^.]*\b(?:your|its)\b/i, 'A number changes'],
];
/** A rule that holds all the time (or while you wear or don't wear armour, which the sheet knows), not one you use
    or that lasts a while: those are yours to play from the feature. */
const alwaysRule = (s) => !ACTIVATED.test(s) && !/\b(?:for \d+ (?:minute|hour|round)s?|until (?:the|your|you)|for the duration|during (?:this|that|the)|when you (?:use|cast|activate|take)|as a (?:Bonus Action|Reaction|Magic action)|of your choice|your choice|choose|instead|this (?:turn|movement))\b/i.test(s)
  && (!condOf(s) || /^(?:while|when) you (?:aren(?:'|’)t|are not|are) (?:wearing|wielding)/i.test(condOf(s)) || /^while you aren/i.test(condOf(s)) || /^while you (?:are|’re|'re) Bloodied|^while you have 0 Hit Points|^while you (?:are|have the) (?:Blinded|Charmed|Deafened|Exhausted|Frightened|Grappled|Incapacitated|Invisible|Paralyzed|Petrified|Poisoned|Prone|Restrained|Stunned|Unconscious)\b|^(?:when|whenever) you finish a (?:Short|Long) Rest/i.test(condOf(s)));
/** Each sentence of a feature with whether it's part of something you use: after "as a Bonus Action …" in the same
    paragraph, or anywhere after "While your Rage is active, you gain the following benefits". */
function ruleSentences(text) {
  const out = [];
  // A feature whose first rule is one you use (Sneak Attack: "Once per turn, you can deal an extra 1d6 damage") is
  // used as a whole: its later sentences say how it works, not what's always on.
  const first = sentences(text).find((x) => GAME.test(x) && RULEVERB.test(x));
  let gate = !!first && ACTIVATED.test(first) && !/\bfollowing benefits\b/i.test(String(text || ''));
  for (const para of String(text || '').split(/\n+/)) {
    let before = '';
    for (const s of sentences(para)) {
      out.push({ s, used: gate || ACTIVATED.test(before) });
      if (/\bfollowing (?:benefits|effects)\b|:$/.test(s) && (ACTIVATED.test(s) || condOf(s))) gate = true;
      before += ' ' + s;
    }
  }
  return out;
}
const PETS = /\byour (?:familiar|companion|steed|beast|mount|vestige|drake|homunculus|defender|spirit|eidolon|construct|servant)\b/i;
/** The sheet's best reading of a rule it doesn't apply, for the player to check ("Exhaustion −1 when you finish a
    Short Rest"). null when it has none. */
export function guessRule(s) {
  let m;
  const t = String(s);
  if ((m = /(Short|Long) Rest, your Exhaustion level(?:, if any,)? decreases by (\d+)/i.exec(t))) return `Exhaustion −${m[2]} when you finish a ${m[1]} Rest`;
  if ((m = /(?:doesn(?:'|’)t|don(?:'|’)t|does not|do not) (?:impose|have) Disadvantage on ([^.;]+)/i.exec(t))) return `No Disadvantage on ${m[1].trim()}`;
  if ((m = /^([A-Z][\w ]*?attacks?|Attack rolls) (?:against you )?have (Advantage|Disadvantage) against you/i.exec(t)) || (m = /^([A-Z][\w ]*?attacks?) have (Advantage|Disadvantage)/i.exec(t))) return `${m[1]} against you have ${m[2]}`;
  if ((m = /\+(\d+) (?:bonus )?(?:on|to) (?:all )?([^.;]+?checks)(.*?\bfor each\b[^.;]*)?/i.exec(t))) return `+${m[1]} on ${m[2].trim()}${m[3] ? ` (${m[3].trim()})` : ''}`;
  if ((m = /\b(?:are|is) immune to (?:the )?([A-Z][\w, ]+?(?: and [A-Z]\w+)?) conditions?/i.exec(t)) || (m = /\bImmune to the ([A-Z][\w, ]+?(?: and [A-Z]\w+)?) conditions?/.exec(t))) return `Immune to ${m[1]}`;
  if ((m = /\bwhile you aren(?:'|’)t wearing (?:any )?armor, you gain a \+(\d+) bonus to (?:AC|Armor Class)/i.exec(t))) return `+${m[1]} Armor Class without armour`;
  if ((m = /\bTemporary Hit Points equal to ([^.;]+)/i.exec(t))) return `Temporary Hit Points equal to ${m[1].trim()}`;
  if ((m = /\bwield (?:a|any) ([^.;]*?Two-Handed property) in one hand/i.exec(t))) return `Can hold a weapon with the Two-Handed property in one hand`;
  return null;
}
/* A sentence that leans on the one before ("you gain twice that amount instead"): shown with it, so it reads whole. */
const BACKREF = /\b(?:that|those|it|its|this|these|them|instead|the bonus|the extra|the same|the roll|the number)\b/i;
/** "When you expend a Focus Point, you can also gain Temporary Hit Points equal to your Wisdom modifier (minimum of 1
    Temporary Hit Point)." → { spend: 'Focus Point', ab: 'WIS', min: 1, bloodiedMult: 2 (from the next sentence), label }. */
export function readSpendTemp(s, next = '') {
  const m = /^(?:When|Whenever|Each time) you (?:expend|spend) (?:(?:a|an|one|any number of|one or more|\d+(?: or more)?) )?(?:of your )?([A-Z][\w’' ]*?)s?,(?: you can)?(?: also)? gain (?:a number of )?Temporary Hit Points equal to (?:your (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier|your (Proficiency Bonus)|(\d+))(?: \(minimum of (\d+)[^)]*\))?/i.exec(String(s).trim());
  if (!m) return null;
  const ab = m[2] ? ABN[Object.keys(ABN).find((k) => new RegExp(k, 'i').test(m[2]))] : null;
  const k = /^While you (?:are|’re|'re) Bloodied, you gain (twice|three times) that amount instead\.?$/i.exec(String(next).trim());
  const mult = k ? (/twice/i.test(k[1]) ? 2 : 3) : 0;
  const base = ab ? `your ${m[2]} modifier${m[5] ? ` (minimum ${m[5]})` : ''}` : m[3] ? 'your Proficiency Bonus' : m[4];
  return { spend: m[1].trim(), ab, pb: !!m[3], n: m[4] ? +m[4] : null, min: m[5] ? +m[5] : null, bloodiedMult: mult,
    label: `Temporary Hit Points equal to ${base} when you spend a ${m[1].trim()}${mult ? `; ${mult === 2 ? 'twice' : 'three times'} that while Bloodied` : ''}` };
}
export const ruleKey = (why, s) => `${fold(why)}|${fold(s).slice(0, 90)}`;
/* A sentence with game terms in it is a rule; one without ("You are small and thin for your species") is colour. */
/* A sentence that tells you what you can do or have, not colour ("Damage dealt to you is damage dealt to your pride"). */
const RULEVERB = /\b(?:you|your \w+) (?:can|can't|can’t|have|gain|are|add|roll|take|deal|regain|make|know|learn|use|ignore|count|score|need|don't|don’t|lose|become|move|get)\b|\b(?:Whenever|When|Once|As an?|If|While|Until|Each time|Starting at|increases?|decreases?|equals?|Advantage|Disadvantage|Resistance|Immunity|bonus|penalty|against you)\b|\d/i;
const GAME = /\b(?:Advantage|Disadvantage|bonus|penalty|damage|Hit Points?|Hit Dice|Speed|Armor Class|AC|saving throws?|saves?|checks?|attacks?|attack rolls?|rolls?|d20|\d*d\d+|Exhaustion|Blinded|Charmed|Deafened|Frightened|Grappled|Incapacitated|Invisible|Paralyzed|Petrified|Poisoned|Prone|Restrained|Stunned|Unconscious|Resistance|Immun\w*|Vulnerab\w*|Initiative|Critical Hit|weapons?|armor|Shield|feet|reach|Rest|food|water|breathe|sleep|carrying|size|Temporary|Inspiration|Concentration|difficult terrain|modifier)\b/;
/* Handled elsewhere in the sheet, so not flagged: ability score increases (the feat picker), proficiencies and
   Expertise (grants and pickers), spells and cantrips (the Spells page), uses and rests of a feature (trackers). */
const NUMBERISH = /\b(?:Advantage|Disadvantage|bonus|penalty|damage|Hit Points?|Speed|Armor Class|AC|saving throws?|checks?|attack rolls?|d20|\d*d\d+|Resistance|Immun\w*|Initiative|Critical Hit|modifier|Temporary|Exhaustion|reach|\+\d+)\b/;
const CLAIMED = /^For example\b|\badditional uses?\b|\bpool of\b|\breplenish|Armor Class equals 10 plus your Dexterity|still gain this benefit|Features table|\bcolumn of\b|\btable shows\b|represented by your|half your Proficiency Bonus to (?:the|any) (?:ability )?check|weapon choices|kinds? of weapons|\buse this (?:feature|trait) (?:twice|three times|\w+ times)\b|times before a (?:Long|Short) Rest|regain (?:one of |all of )?(?:your )?expended|regain all of them|additional uses|don(?:'|’)t benefit from this feature|\bforms?\b[^.]*\b(?:Challenge Rating|Fly Speed)\b|adopt a form|^(?:The|That|Each|A|An|Any|One) (?:target|creature|ally|enemy|object)\b|require (?:your|the) target|\bcan(?:'|’)t use this (?:feature|trait|benefit)\b|\byou can (?:change|replace|swap)\b|\b(?:record|foretelling rolls?|expended Luck Points)\b|^(?:Increase (?:your |one )?|Your \w+ score increases)|\b(?:proficiency|proficient|Expertise|training with)\b|\b(?:spells?|cantrips?|spell slots?|spellcasting)\b|\b(?:expended uses|all expended|uses of this|number of times equal|once you use this|you can't use (?:it|this feature) again|regain (?:all|one|\d+|a) (?:expended )?uses?)\b/i;
export function ruleLike(s, why = '') {
  if (s.split(/\s+/).length < 4) return null;   // a heading left over ("Climb Speed.")
  if (/\*/.test(s) || Object.values(RULE_NUMBERS).some((x) => x.test(s)) || /\bforms?\b[^.]*\b(?:Challenge Rating|Fly Speed)\b|adopt a form|^For example\b/i.test(s)) return null;   // a table row; a number worked out
  if (/Darkvision/.test(s) && /^[^:]+: Darkvision$/.test(why)) return null;   // the species' senses: shown under Senses
  const label = ruleLike0(s, why);
  if (label) return label;
  // Anything else with game terms in it that no part of the sheet handles: flagged too, so nothing slips by.
  if (GAME.test(s) && RULEVERB.test(s) && !CLAIMED.test(s) && aboutYou(s, 0) && !PETS.test(s) && /\b(?:you|your)\b/i.test(s)) return NUMBERISH.test(s) ? 'Could change a number or roll' : 'A rule to remember';
  return null;
}
function ruleLike0(s, why = '') {
  for (const [re, label, handled] of RULEISH) {
    const m = re.exec(s); if (!m) continue;
    if (handled && (handled.test(s) || handled.test(why))) continue;
    if (Object.values(RULE_NUMBERS).some((x) => x.test(s))) continue;   // worked out by ruleNumbers
    if (/Archery\b/.test(why) && /Ranged weapons/.test(s)) continue;     // the Archery fighting style: in the attacks
    if (!aboutYou(s, m.index) || NEGATED(s, m.index) || PETS.test(s.slice(0, m.index))) continue;
    return label;
  }
  return null;
}

export function defences(c, lib, d = null) {
  const res = { resist: [], immune: [], vuln: [], saves: [], checks: [], init: [], attacks: [], insp: [], dmg: [], when: [], unread: [], stateNotes: [], onSpend: [] };
  const review = c.ruleReview || {};
  const seen = new Set();
  const add = (kind, what, why, { note = '', when: when0 = '', own = false, id = null, x = null, more = null } = {}) => {
    // A reading that holds only while Bloodied (or at 0 HP) is on only then; otherwise it waits under "when".
    const when = more?.state && !more.on ? more.stateLabel : when0;
    const k = `${kind}|${fold(what)}|${when ? fold(why) : ''}|${more?.state || ''}`;
    if (!when && seen.has(k)) { const e = res[kind].find((y) => fold(y.what) === fold(what)); if (e && why && !e.why.split(', ').includes(why)) e.why += `, ${why}`; return; }
    seen.add(k);
    const e = { kind, what, why, ...(note ? { note } : {}), ...(own ? { own } : {}), ...(id ? { id } : {}), ...(x ? { x } : {}), ...(more || {}) };
    if (when) res.when.push({ ...e, when }); else res[kind].push(e);
  };
  const mine = fxSources(c);
  const fromText = (text, why, { item = '', activated = null, species = false } = {}) => {
    // Set up by the player ("Set up effects"): their version is used, not the sheet's reading.
    if (mine.has(why) || (item && mine.has(`Item: ${item}`))) return;
    const act = activated ?? ACTIVATED.test(String(text || ''));
    let prev = '';
    // Options a feature offers ("Choose one of the following") count only once chosen, as your own feature.
    const optionAt = String(text || '').search(/\bone of the following\b|\bchoose one\b|\bof your choice from the following\b/i);
    const usedS = new Set(ruleSentences(text).filter((x) => x.used).map((x) => x.s));
    const all = sentences(text), skip = new Set();
    for (const [si, s] of all.entries()) {
      if (skip.has(si)) { prev = s; continue; }
      // "When you expend a Focus Point, you can also gain Temporary Hit Points equal to your Wisdom modifier": given
      // when you spend one (and "While you are Bloodied, you gain twice that amount instead" right after it).
      const sp = readSpendTemp(s, all[si + 1] || '');
      if (sp) {
        const rk = ruleKey(why, s), said = review[rk];
        if (sp.bloodiedMult) skip.add(si + 1);
        if (said === 'no') res.unread.push({ why, label: 'You said the sheet’s reading was wrong', s: sp.bloodiedMult ? `${s} ${all[si + 1]}` : s, rk, guess: sp.label });
        else res.onSpend.push({ ...sp, why, s: sp.bloodiedMult ? `${s} ${all[si + 1]}` : s, rk, ...(said !== 'ok' ? { review: true } : {}) });
        prev = s; continue;
      }
      const got = readSentence(s, { itemName: item });
      if (!got.length && !(optionAt >= 0 && String(text).indexOf(s) > optionAt) && !usedS.has(s) && alwaysRule(s)) { const label = ruleLike(s, why); if (label && !(species && label === 'A sense') && !res.unread.some((u) => u.why === why && u.s === s)) res.unread.push({ why, label, s, ctx: BACKREF.test(s) ? prev : '', guess: guessRule(s) }); }
      // What a feature does while you're Bloodied that the sheet can't put in a number (Bruised Ego: twice the
      // Temporary Hit Points): shown as a reminder while you are.
      if (!got.length && /\b(?:while you (?:are|’re|'re) Bloodied|you are Bloodied|while Bloodied)\b/i.test(s) && !RULE_NUMBERS.bloodied.test(s)) res.stateNotes.push({ state: 'bloodied', why, s, ctx: BACKREF.test(s) ? prev : '' });
      for (const g0 of got) {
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
        // A reading marked for review: the player's "that's right" takes the mark off; "that's wrong" takes it out.
        const rk = ruleKey(why, s), said = review[rk];
        if (g.review && said === 'no') { res.unread.push({ why, label: 'You said the sheet’s reading was wrong', s, rk, guess: g.what }); continue; }
        const more = { ...(g.kind === 'insp' ? { auto: g.auto || null, ifNone: !!g.ifNone } : {}),
          ...(g.kind === 'dmg' ? { ab: g.ab || null, n: g.n || 0, min: g.min ?? null, tg: g.tg, sure: g.sure } : {}),
          ...(g.state ? { state: g.state, stateLabel: g.stateLabel, on: !!d?.states?.[g.state] } : {}),
          ...(g.review && said !== 'ok' ? { review: true, rk, ctx: BACKREF.test(s) ? prev : '' } : {}),
          // "Advantage on attack rolls against that creature": a reading that points back needs the sentence it points to,
          // so it is shown in the feature's own words (the sentence before, then this one).
          ...(prev && BACKREF.test(g.what || '') ? { full: `${prev} ${s}`.replace(/\s+/g, ' ').trim(), prev } : {}) };
        add(g.kind, g.what, why, { note: s, when, x: g.x, more: Object.keys(more).length ? more : null });
      }
      prev = s;
    }
  };
  if (!lib) return res;
  // Class and subclass features.
  for (const { cls, level } of classLevels(c)) {
    const ce = lib.find('class', cls), sub = (c.subclasses || {})[cls], se = sub ? lib.find('subclass', sub) : null;
    for (const f of featuresUpTo(ce, level)) fromText(chosenOnly(c, f), `${cls}: ${f.name}`);
    for (const f of featuresUpTo(se, level)) fromText(chosenOnly(c, f), `${sub}: ${f.name}`);
  }
  // Species traits (a trait's own text; the lineage or legacy option is the one chosen, below).
  const sp = c.species ? lib.find('species', c.species) : null;
  if (sp) for (const t of speciesTraits(sp)) fromText(t.text, `${sp.name}: ${t.name}`, { species: true });
  // Feats.
  for (const f of c.feats || []) {
    const fe = lib.find('feat', String(f.name).replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', f.name);
    if (fe) fromText(fe.text, `Feat: ${fe.name}`);
  }
  // Options chosen and your own features (a Tiefling's legacy, an invocation, a fighting style).
  for (const f of c.custom?.features || []) fromText(f.text, f.group ? `${f.group}: ${f.name}` : f.name, { species: f.origin === 'species' });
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
  // Set up by the player for a feature, feat or item: resistances, Advantage on saves, Temporary Hit Points on a spend, reminders.
  const st = d?.states || {}, worn = (n) => (c.inventory || []).some((it) => it.name === n && it.equipped);
  for (const r of fxResist(c, st, worn)) add('resist', r.what, r.why, r.on ? {} : { when: r.when });
  for (const a of fxMarks(c, st, worn)) if (/^save:|^allSaves$/.test(a.target)) add('saves', `${a.x === 'adv' ? 'Advantage' : 'Disadvantage'} on ${a.target === 'allSaves' ? 'all' : a.target.slice(5)} saves`, a.why, { x: a.x });
  res.onSpend.push(...fxSpend(c).filter((e) => !/^Item: /.test(e.why) || worn(e.why.slice(6))));
  res.ownNotes = fxNotes(c);
  res.ownButtons = fxButtons(c);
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
export function textMarks(c, lib, skills = {}, df = null) {
  if (!lib || !c) return [];
  const had = MARKS.get(c); if (!df && had && had.lib === lib) return had.v;
  let r = df; if (!r) { try { r = defences(c, lib); } catch { return []; } }
  const on = (e) => !e.state || e.on;
  const out = [];
  for (const e of r.init.filter(on)) if (e.x === 'adv' || e.x === 'dis') out.push({ target: 'initiative', x: e.x, why: e.why });
  for (const e of r.checks.filter(on)) {
    const m = new RegExp(`^(?:Advantage|Disadvantage) on (${ABW})(?: \\(([A-Z][\\w ]+?)(?: or ([A-Z][\\w ]+?))?\\))? checks?$`).exec(e.what);
    if (!m || (e.x !== 'adv' && e.x !== 'dis')) continue;
    const sk = [m[2], m[3]].filter(Boolean);
    if (sk.length) for (const s of sk) { if (!Object.keys(skills).length || skills[s]) out.push({ target: 'skill:' + s, x: e.x, why: e.why }); }
    else out.push({ target: 'check:' + ABN[m[1].toLowerCase()], x: e.x, why: e.why });
  }
  for (const e of r.saves.filter(on)) {
    if (e.x !== 'adv' && e.x !== 'dis') continue;
    const rest = e.what.replace(/^(?:Advantage|Disadvantage) on /, '');
    if (rest === 'saves' || rest === 'all saves') { out.push({ target: 'allSaves', x: e.x, why: e.why }); continue; }
    const m = new RegExp(`^((?:${ABW})(?:,? (?:and|or) (?:${ABW}))*) saves$`).exec(rest);
    if (m) for (const a of m[1].split(/,? (?:and|or) /)) out.push({ target: 'save:' + ABN[a.toLowerCase()], x: e.x, why: e.why });
  }
  MARKS.set(c, { lib, v: out });
  return out;
}

/* ----- Numbers a feature changes outright, read from its text (so none is missed whatever the class or feat) ----- */
export const RULE_NUMBERS = {
  speed: /\byour (?:walking )?speed increases by (\d+) feet(?: while you aren(?:'|’)t wearing (Heavy )?armor( or wielding a Shield)?)?\.?$/i,
  speeds: /\b(?:gain|have|grants? you) an? ((?:Climb|Swim|Fly|Burrow) Speed(?: and an? (?:Climb|Swim|Fly|Burrow) Speed)?) (?:equal to (twice )?your (?:walking )?Speed|of (\d+) feet)/i,
  hp: /\byour Hit Point maximum increases by (\d+)(?:, and it increases by (\d+) (?:again )?whenever you gain another (\w+) level)?\.?$/i,
  crit: /\byour (?:attack rolls|attacks) with weapons(?: and Unarmed Strikes)? can (?:now )?score a Critical Hit on a roll of (\d+)/i,
  sense: /\byou (?:have|gain) (Darkvision|Blindsight|Tremorsense|Truesight) (?:with a range of|out to|to a range of) (\d+) feet/i,
  bloodied: /\byou are considered Bloodied if your current Hit Points are below your Hit Point maximum/i,
  carry: /\bcount as one size larger (?:\([^)]*\) )?when determining your carrying capacity/i,
};
/** A feature that has you pick one of its options (Fighting Style: Dueling or Two-Weapon Fighting): once the pick is
    known (a choice made here, or one D&D Beyond listed), only that option's words count, with the lead-in. Not known:
    all of it, as before. */
export function chosenOnly(c, f) {
  const text = String(f?.text || '');
  const picks = [...(c.custom?.features || []).filter((x) => x.group && fold(x.group) === fold(f.name)).map((x) => x.name),
    ...(c.importPicks || []).filter((x) => fold(x.name) === fold(f.name)).flatMap((x) => x.picks || [])].map((x) => fold(x).trim());
  if (!picks.length) return text;
  const names = (inlineOptions(text) || []).map((o) => String(o.name || '').trim()).filter(Boolean);
  if (names.length < 2) return text;
  const lines = text.split('\n');
  const at = lines.map((l, i) => { const t = l.trim(); const n = names.find((x) => t === x || t.startsWith(`${x}.`) || t.startsWith(`${x}:`)); return n ? { i, n } : null; }).filter(Boolean);
  if (at.length < 2) return text;
  const chosen = at.filter((a) => picks.some((p) => p === fold(a.n).trim() || p.startsWith(fold(a.n).trim())));
  if (!chosen.length) return text;
  const keep = lines.slice(0, at[0].i);
  for (const a of chosen) { const j = at.indexOf(a), end = at[j + 1] ? at[j + 1].i : lines.length; keep.push(...lines.slice(a.i, end)); }
  return keep.join('\n');
}
/** Every text of the character's own: class and subclass features up to their level, species traits, feats, options chosen. */
export function ownTexts(c, lib) {
  const out = [];
  if (!lib) return out;
  for (const { cls, level } of classLevels(c)) {
    const ce = lib.find('class', cls), sub = (c.subclasses || {})[cls], se = sub ? lib.find('subclass', sub) : null;
    for (const f of featuresUpTo(ce, level)) out.push({ text: chosenOnly(c, f), why: `${cls}: ${f.name}`, cls, at: f.level, level });
    for (const f of featuresUpTo(se, level)) out.push({ text: chosenOnly(c, f), why: `${sub}: ${f.name}`, cls, at: f.level, level });
  }
  const sp = c.species ? lib.find('species', c.species) : null;
  if (sp) for (const t of speciesTraits(sp)) out.push({ text: t.text, why: `${sp.name}: ${t.name}`, species: true });
  for (const f of c.feats || []) {
    const fe = lib.find('feat', String(f.name).replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', f.name);
    if (fe) out.push({ text: fe.text, why: `Feat: ${fe.name}` });
  }
  for (const f of c.custom?.features || []) out.push({ text: f.text, why: f.group ? `${f.group}: ${f.name}` : f.name, species: f.origin === 'species' });
  return out;
}
/**
 * Speed, other speeds, Hit Point maximum, Critical Hit range and carrying capacity from the character's own features:
 * "Your speed increases by 10 feet while you aren't wearing Heavy armor" (Barbarian, Ranger; Monk by its class table),
 * "You gain a Climb Speed equal to your Speed" (Athlete, Thief), "Your Hit Point maximum increases by 3, and it increases
 * by 1 whenever you gain another Sorcerer level" (Draconic Resilience), "can score a Critical Hit on a roll of 19 or 20"
 * (Champion). Tough and Dwarven Toughness are worked out in the engine already. gear: { armorCategory, shield }.
 */
export function ruleNumbers(c, lib, gear = {}, columns = {}) {
  const r = { speed: [], speeds: {}, hp: [], critOn: 20, critWhy: '', sizeUp: 0, sizeWhy: [], bloodiedBelowMax: '', senses: {} };
  const mine = fxSources(c);
  for (const src of ownTexts(c, lib)) {
    if (mine.has(src.why)) continue;   // the player's own version of it is used instead
    // A feature you use (Large Form: "as a Bonus Action … For that duration, your Speed increases by 10 feet") changes
    // nothing until used: a sentence after the use is said, in the same paragraph, is part of it.
    {
    for (const { s, used } of ruleSentences(src.text)) {
      if (used || !alwaysRule(s)) continue;
      let m;
      if ((m = RULE_NUMBERS.speed.exec(s))) {
        if (m[2] && /heavy/i.test(gear.armorCategory || '')) continue;
        if (!m[2] && /armor/i.test(m[0]) && (gear.armorCategory || (m[3] && gear.shield))) continue;
        // The Monk's grows with level: its class table says how much ("+15 ft.").
        const col = src.cls && Object.entries(columns[src.cls] || {}).find(([k]) => fold(k) === fold(src.why.split(': ')[1] || ''));
        const n = col ? +(/\d+/.exec(col[1]) || [0])[0] : +m[1];
        if (n) r.speed.push({ n, why: src.why });
      }
      if ((m = RULE_NUMBERS.speeds.exec(s))) for (const k of m[1].match(/Climb|Swim|Fly|Burrow/g)) {
        const v = m[3] ? { ft: +m[3] } : { mult: m[2] ? 2 : 1 };
        const had = r.speeds[k];
        if (!had || (v.ft || 0) > (had.ft || 0) || (v.mult || 0) > (had.mult || 0)) r.speeds[k] = { ...v, why: src.why };
      }
      if ((m = RULE_NUMBERS.hp.exec(s))) {
        const per = m[2] ? +m[2] * Math.max(0, (classLevels(c).find((x) => fold(x.cls) === fold(m[3]))?.level || src.at || 0) - (src.at || 0)) : 0;
        r.hp.push({ n: +m[1] + per, why: src.why });
      }
      if ((m = RULE_NUMBERS.crit.exec(s)) && +m[1] < r.critOn) { r.critOn = +m[1]; r.critWhy = src.why; }
      if (RULE_NUMBERS.bloodied.test(s)) r.bloodiedBelowMax = src.why;
      if ((m = RULE_NUMBERS.sense.exec(s)) && +m[2] > (r.senses[m[1]]?.ft || 0)) r.senses[m[1]] = { ft: +m[2], why: src.why };
      if (RULE_NUMBERS.carry.test(s) && !r.sizeWhy.includes(src.why)) { r.sizeUp = 1; r.sizeWhy.push(src.why); }
    }
    }
  }
  return r;
}

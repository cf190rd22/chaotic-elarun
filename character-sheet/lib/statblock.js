/* Stat blocks: reading them and filling in the numbers that depend on the character.
   A stat block can come from a monster entry in the DM database, from inside a feature or spell's
   text (Beast Master's Beast of the Land, Battle Smith's Steel Defender) or from text a player
   pastes (homebrew). All three are read by the same code into one shape:
     { name, meta, ac, hp, speed, init, scores: {STR: 14}, saves: {STR: '+2'}, lines: [[label, value]],
       sections: [{ heading, items: [{ name, text }] }] }
   Text such as "AC 13 plus your Wisdom modifier" or "Bonus equals your spell attack modifier" is kept
   as written; scaleBlock() turns it into numbers for one character. Nothing here changes the entry. */
import { leadIn, htmlToText } from './text.js';
import { ABILITIES, ABILITY_FROM_NAME, abilityMod } from './rules-data.js';

const SIZE = /^(Tiny|Small|Medium|Large|Huge|Gargantuan)\b/;
const HEADINGS = {
  traits: 'Traits', 'special abilities': 'Traits', actions: 'Actions', 'bonus actions': 'Bonus Actions', reactions: 'Reactions',
  'legendary actions': 'Legendary Actions', 'mythic actions': 'Mythic Actions', 'lair actions': 'Lair Actions',
};
const LABELS = [
  ['Saving Throws', 'Saving Throws'], ['Saves', 'Saving Throws'], ['Skills', 'Skills'], ['Damage Vulnerabilities', 'Vulnerabilities'], ['Damage Resistances', 'Resistances'],
  ['Damage Immunities', 'Immunities'], ['Condition Immunities', 'Condition Immunities'], ['Vulnerabilities', 'Vulnerabilities'], ['Resistances', 'Resistances'],
  ['Immunities', 'Immunities'], ['Gear', 'Gear'], ['Senses', 'Senses'], ['Languages', 'Languages'], ['Challenge Rating', 'CR'], ['Challenge', 'CR'], ['CR', 'CR'],
];
const reLabel = new RegExp(`^(${LABELS.map(([l]) => l).join('|')})\\s*:?\\s+(.+)$`, 'i');
const reScore = /\b(STR|DEX|CON|INT|WIS|CHA)\s+(\d{1,2})\s*\(?\s*([+−–-]\s*\d+)?\s*\)?\s*([+−–-]\s*\d+)?/gi;
/** "Name. Text", also when the name carries a long note: "Fell Glare (Fiend Only; Recharges after a Long Rest). …" */
function lead(line) {
  const a = leadIn(line);
  if (a) return a;
  const m = /^([A-Z][^.!?()]{0,40}?)\s*(\([^()]{0,80}\))\.\s+(\S.*)$/.exec(line);
  if (!m || m[1].split(/\s+/).length > 6 || !/^[A-Z]/.test(m[1])) return null;
  const words = m[1].split(/\s+/);
  return words.every((w, i) => /^[A-Z0-9'’]/.test(w) || (i > 0 && /^(of|the|and|or|a|an|to|in|on|with)$/.test(w))) ? { name: `${m[1]} ${m[2]}`, text: m[3] } : null;
}
const num = (s) => { const m = /[+−–-]?\s*\d+/.exec(String(s ?? '')); return m ? parseInt(m[0].replace(/[−–]/, '-').replace(/\s+/g, ''), 10) : null; };
const signed = (n) => (n >= 0 ? '+' : '−') + Math.abs(n);

/** Lines of a stat block, with markdown and list marks taken off. Bold "- **Name:** text" items are marked. */
function cleanLines(text) {
  const src = /<\w[^>]*>/.test(text) ? htmlToText(text) : String(text || '');
  return src.replace(/\r/g, '').split('\n').map((raw) => {
    const bold = /^\s*[-*]?\s*\*\*(.+?)[:.]?\*\*[:.]?\s*(.*)$/.exec(raw);
    let line = raw.replace(/^\s*#+\s*/, '').replace(/^\s*[-•]\s+/, '').replace(/\*\*/g, '').replace(/(^|\s)\*([^*]+)\*/g, '$1$2').replace(/[ \t]+$/g, '').trim();
    return { line, bold: bold ? { name: bold[1].trim(), text: bold[2].trim() } : null };
  });
}

/** Where stat blocks start in a text: a short name line, then a "Medium Beast, Neutral" line, then AC. */
export function findBlocks(text) {
  const L = cleanLines(text);
  const next = (i) => { let j = i + 1; while (j < L.length && !L[j].line) j++; return j; };
  const starts = [];
  for (let i = 0; i < L.length; i++) {
    if (!SIZE.test(L[i].line)) continue;
    const a = next(i), b = next(a);
    if (!/^(AC|Armor Class)\b/i.test(L[a]?.line || '') && !/^(AC|Armor Class)\b/i.test(L[b]?.line || '')) continue;
    // The name is the line above, when that line looks like a name.
    let p = i - 1; while (p >= 0 && !L[p].line) p--;
    const nameLine = p >= 0 && L[p].line.length <= 48 && !/[.:;]$/.test(L[p].line) && !SIZE.test(L[p].line) ? p : -1;
    starts.push({ at: nameLine >= 0 ? nameLine : i, name: nameLine >= 0 ? L[nameLine].line : null });
  }
  return starts.map((s, k) => ({ name: s.name, lines: L.slice(s.at, k + 1 < starts.length ? starts[k + 1].at : L.length) }));
}

/** Read one block from its cleaned lines. */
function readLines(lines, fallbackName = '') {
  const b = { name: '', meta: '', ac: '', hp: '', speed: '', init: '', scores: {}, saves: {}, mods: {}, lines: [], sections: [], lore: '' };
  let i = 0;
  while (i < lines.length && !lines[i].line) i++;
  if (i < lines.length && !SIZE.test(lines[i].line) && !/^(AC|Armor Class|HP|Hit Points)\b/i.test(lines[i].line)) b.name = lines[i++].line;
  b.name = b.name || fallbackName;
  let section = null, item = null;
  const addItem = (name, text) => {
    if (!section) { section = { heading: 'Traits', items: [], implicit: true }; b.sections.push(section); }
    item = { name, text }; section.items.push(item);
  };
  for (; i < lines.length; i++) {
    const { line, bold } = lines[i];
    if (!line) continue;
    const head = HEADINGS[line.toLowerCase().replace(/[:.]$/, '')];
    if (head) { section = { heading: head, items: [] }; b.sections.push(section); item = null; continue; }
    // Header lines (AC, the ability table, Saving Throws, Senses...) are read as such until a heading such as Actions,
    // also after a stray "Name: text" line started a Traits list by itself (a markdown block's "**Source:** Tome of Beasts").
    if (!section || section.implicit) {
      if (!b.meta && SIZE.test(line)) { b.meta = line; continue; }
      if (/^(Source|Page|Environment|Habitat|Treasure|Tags)\s*:/i.test(line)) continue;   // where it's from: not a trait
      let m;
      if ((m = /^(?:AC|Armor Class)\s*:?\s+(.*?)(?:\s+Initiative\s+(.*))?$/i.exec(line))) { b.ac = m[1].trim(); if (m[2]) b.init = m[2].trim(); continue; }
      if ((m = /^Initiative\s*:?\s+(.*)$/i.exec(line))) { b.init = m[1].trim(); continue; }
      if ((m = /^(?:HP|Hit Points)\s*:?\s+(.*)$/i.exec(line))) { b.hp = m[1].trim(); continue; }
      if ((m = /^Speed\s*:?\s+(.*)$/i.exec(line))) { b.speed = m[1].trim(); continue; }
      if (/^(ABILITY\s+SCORE|MOD\s+SAVE|\|?\s*STR\s*\|)/i.test(line) || /^\|?\s*-{3}/.test(line)) continue;
      if (/^\|\s*\d+\s*\(/.test(line)) {   // markdown ability table row: | 20 (+5) | 15 (+2) | …
        line.split('|').map((x) => x.trim()).filter(Boolean).forEach((cell, k) => { if (ABILITIES[k]) { b.scores[ABILITIES[k]] = num(cell); } });
        continue;
      }
      const scoreHits = [...line.matchAll(reScore)];
      if (scoreHits.length && /^(STR|DEX|CON|INT|WIS|CHA)\b/i.test(line)) {
        for (const h of scoreHits) {
          const ab = h[1].toUpperCase();
          b.scores[ab] = +h[2];
          if (h[3]) b.mods[ab] = num(h[3]);
          if (h[4]) b.saves[ab] = signed(num(h[4]));
        }
        continue;
      }
      if ((m = reLabel.exec(line))) {
        const label = LABELS.find(([l]) => l.toLowerCase() === m[1].toLowerCase())[1];
        b.lines.push([label, m[2].replace(/\s*·\s*$/, '').trim()]);
        continue;
      }
    }
    if (bold && bold.text && !/^(Hit|Failure|Success|Trigger|Response|Miss)$/i.test(bold.name)) { addItem(bold.name, bold.text); continue; }
    const ld = lead(line);
    if (ld && !/^(Hit|Failure|Success|Trigger|Response|Miss|Failure or Success|First Failure|Second Failure)$/i.test(ld.name)) { addItem(ld.name, ld.text); continue; }
    if (item) item.text += '\n' + line;
    else if (section) section.intro = (section.intro ? section.intro + '\n' : '') + line;
    else b.lore += (b.lore ? '\n' : '') + line;
  }
  for (const s of b.sections) { delete s.implicit; for (const it of s.items) it.text = tidySpells(it.text); }
  b.sections = b.sections.filter((s) => s.items.length || s.intro);
  // Saves the block didn't list: from "Saving Throws Str +8, Con +9", else the modifier.
  const st = b.lines.find(([l]) => l === 'Saving Throws');
  if (st) for (const m of st[1].matchAll(/\b(Str|Dex|Con|Int|Wis|Cha)\w*\s*([+−–-]\s*\d+)/gi)) b.saves[m[1].toUpperCase().slice(0, 3)] = signed(num(m[2]));
  return b;
}

/** A spell list run together in the source ("At will: dancing lights1/day ea: charm person"): each "N/day" and
    "At will" on its own line. Only the spacing changes, never the words. */
const tidySpells = (s) => String(s || '').replace(/([a-z,])\s*(\d+\/day(?: each| ea)?\s*:)/gi, '$1\n$2').replace(/:\s*(At will\s*:)/gi, ':\n$1');

/** Every stat block in a text (several in a feature such as Primal Companion). A text that is one
    block without a size line (pasted homebrew) is read as a single block. */
export function parseBlocks(text, fallbackName = '') {
  const found = findBlocks(text);
  if (found.length) return found.map((f) => readLines(f.lines, f.name || fallbackName)).filter(ok);
  const one = readLines(cleanLines(text), fallbackName);
  return ok(one) ? [one] : [];
}
const ok = (b) => !!(b && (b.ac || b.hp) && (Object.keys(b.scores).length >= 3 || b.sections.length));

/** A monster entry as a block: read from the entry's own text, with the database's fields where the text is unclear. */
export function blockFromEntry(entry, which = null) {
  if (!entry) return null;
  const blocks = entry.raw ? parseBlocks(entry.raw, entry.name) : [];
  let b = (which ? blocks.find((x) => x.name.toLowerCase() === which.toLowerCase()) : null) || blocks.find((x) => x.name.toLowerCase() === String(entry.name).toLowerCase()) || blocks[0];
  if (!b || (which && b.name.toLowerCase() !== which.toLowerCase() && blocks.length > 1)) {
    if (blocks.length > 1 && which) return null;
  }
  b = b || { name: entry.name, meta: '', ac: '', hp: '', speed: '', init: '', scores: {}, saves: {}, mods: {}, lines: [], sections: [], lore: '' };
  const f = entry.fields || {};
  if (blocks.length <= 1) {
    b.name = titleName(entry.name);
    if (!b.meta && f.Size) b.meta = [f.Size, f['Creature Type']].filter(Boolean).join(' ') + (f.Alignment ? ', ' + f.Alignment : '');
    if (!b.ac && f.AC) b.ac = f.AC;
    if (!b.hp && f.HP) b.hp = f.HP;
    if (!b.speed && f.Speed) b.speed = f.Speed;
    if (!b.init && f.Initiative) b.init = f.Initiative;
    for (const ab of ABILITIES) {
      const a = entry.abilities?.[ab];
      if (a && b.scores[ab] == null) b.scores[ab] = +a.score;
      if (a && a.save && !b.saves[ab]) b.saves[ab] = signed(num(a.save));
    }
    for (const [label, key] of [['Saving Throws', 'Saving Throws'], ['Skills', 'Skills'], ['Damage Resistances', 'Resistances'], ['Damage Immunities', 'Immunities'], ['Condition Immunities', 'Condition Immunities'], ['Senses', 'Senses'], ['Languages', 'Languages'], ['CR', 'CR']])
      if (f[label] && !b.lines.some(([l]) => l === key)) b.lines.push([key, f[label]]);
    if (!b.sections.length) b.sections = (entry.sections || []).filter((s) => HEADINGS[String(s.heading).toLowerCase()])
      .map((s) => ({ heading: HEADINGS[String(s.heading).toLowerCase()], items: [...(s.items || []).map((x) => ({ name: x.name, text: x.text })), ...introItems(s.intro)] }));
  }
  b.entry = entry.name; b.source = entry.source;
  return b;
}
const introItems = (intro) => String(intro || '').split('\n').map(lead).filter(Boolean);
/** "OWL" → "Owl"; names already in mixed case are left alone. */
export const titleName = (n) => (/[a-z]/.test(n) ? n : String(n).toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Of|The|And|Or|A|An|In|On)\b/g, (w) => w.toLowerCase()).replace(/^./, (m) => m.toUpperCase()));

/** The old builder's stat block form (_sbData) as a block. */
export function blockFromOldSheet(sb) {
  const d = sb._sbData || {};
  const sp = d.speeds ? Object.entries(d.speeds).filter(([, v]) => v).map(([k, v]) => (k === 'walk' ? `${v} ft.` : `${k[0].toUpperCase()}${k.slice(1)} ${v} ft.`)).join(', ') : sb.speed || '';
  const clean = (s) => String(s || '').replace(/\s*·\s*$/, '').trim();
  const b = { name: d.name || sb.name, meta: clean(d.subtitle), ac: String(d.ac || sb.ac || ''), hp: String(d.hp || sb.hpMax || ''), speed: sp, init: '', scores: {}, saves: {}, mods: {}, lines: [], sections: [], lore: '' };
  for (const ab of ABILITIES) if (d[ab.toLowerCase()] !== undefined && d[ab.toLowerCase()] !== '') b.scores[ab] = +d[ab.toLowerCase()];
  for (const [k, label] of [['skills', 'Skills'], ['dmgRes', 'Resistances'], ['dmgImm', 'Immunities'], ['condImm', 'Condition Immunities'], ['senses', 'Senses'], ['languages', 'Languages'], ['cr', 'CR']])
    if (clean(d[k])) b.lines.push([label, clean(d[k])]);
  for (const [k, heading] of [['traits', 'Traits'], ['actions', 'Actions'], ['bonus', 'Bonus Actions'], ['reactions', 'Reactions']])
    if ((d[k] || []).length) b.sections.push({ heading, items: d[k].map((x) => ({ name: x.name, text: htmlToText(x.desc || '') })) });
  if (!Object.keys(b.scores).length && sb.text) { const p = parseBlocks(htmlToText(sb.text), sb.name)[0]; if (p) return p; }
  return b;
}

/* ---------- variants ("Air only", "Fiend only") ---------- */

/** The variants a block offers, from names such as "Flyby (Air Only)" and HP such as "20 (Air only) or 30 (Land and Water only)". */
export function blockVariants(b) {
  const out = [];
  const add = (inner) => String(inner).split(/,|\band\b|\bor\b/).map((w) => w.trim()).filter((w) => /^[A-Z][a-z]+$/.test(w)).forEach((w) => { if (!out.includes(w)) out.push(w); });
  const scan = (s) => { for (const m of String(s || '').matchAll(/\(([^()]*?)\s+[Oo]nly\b/g)) add(m[1]); };
  scan(b.hp); scan(b.ac); scan(b.speed);
  for (const s of b.sections) for (const it of s.items) scan(it.name);
  return out.length >= 2 ? out : [];
}
const variantOk = (s, variant) => {
  if (!variant) return true;
  const m = /\(([^()]*?)\s+[Oo]nly\b/.exec(String(s || ''));
  return !m || new RegExp(`\\b${String(variant).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(m[1]);
};

/* ---------- filling in the numbers ---------- */

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twice: 2, half: 0.5 };
const n = (w) => (/^\d+$/.test(w) ? +w : WORDS[String(w).toLowerCase()] ?? null);

/**
 * Text with the character's numbers put in. ctx: { spellLevel, classLevels: { ranger: 5 }, level, pb, spellAttack, spellDc, mods: { WIS: 3 } }.
 * Anything not known is left as written.
 */
export function scaleText(text, ctx = {}) {
  let s = String(text ?? '');
  const L = ctx.spellLevel;
  if (L) {
    s = s.replace(/half (?:this|the) spell[’']s level \(round down\)/gi, String(Math.floor(L / 2)));
    s = s.replace(/(\d+|one|two|three|four|five|ten) (?:per|for each) (?:spell|slot) level above (\d+|\w+)/gi, (m, a, b) => (n(a) != null && n(b) != null ? String(n(a) * Math.max(0, L - n(b))) : m));
    s = s.replace(/(\d+|one|two|three|four|five|ten) (?:per|for each) spell(?:[’']s)? level/gi, (m, a) => (n(a) != null ? String(n(a) * L) : m));
    s = s.replace(/(?:this|the) spell[’']s level|the spell level|the level of the spell/gi, String(L));
  }
  if (ctx.spellAttack != null) s = s.replace(/Bonus equals your spell attack modifier/gi, signed(ctx.spellAttack)).replace(/your spell attack modifier/gi, signed(ctx.spellAttack));
  if (ctx.spellDc != null) s = s.replace(/DC equals your spell save DC/gi, `DC ${ctx.spellDc}`).replace(/your spell save DC/gi, String(ctx.spellDc));
  if (ctx.pb != null) s = s.replace(/PB equals your Proficiency Bonus/gi, `PB ${signed(ctx.pb)}`);
  const lvl = (cls) => (!cls || /^(character|total)$/i.test(cls) ? ctx.level : ctx.classLevels?.[cls.toLowerCase()]);
  s = s.replace(/(\d+|one|two|three|four|five|six|ten|twice|half) times your (?:(\w+) )?level/gi, (m, a, cls) => { const v = lvl(cls); return v != null && n(a) != null ? String(Math.floor(n(a) * v)) : m; });
  s = s.replace(/your (\w+) level\b/gi, (m, cls) => { const v = lvl(cls); return v != null && !/spell/i.test(cls) ? String(v) : m; }).replace(/your level\b/gi, (m) => (ctx.level != null ? String(ctx.level) : m));
  if (ctx.mods) s = s.replace(/your (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier/gi, (m, ab) => { const v = ctx.mods[ABILITY_FROM_NAME[ab.toLowerCase()]]; return v != null ? String(v) : m; });
  if (ctx.pb != null) s = s.replace(/your Proficiency Bonus/gi, String(ctx.pb));
  // "1d8 plus 3" → "1d8 + 3"; then add up plain numbers: "13 plus 3" → "16", "1d8 + 2 + 3" → "1d8 + 5".
  s = s.replace(/(\d+d\d+)\s+plus\s+(-?\d+)\b/g, '$1 + $2').replace(/(\d+d\d+\s*[+−–-]\s*\d+)\s+plus\s+(-?\d+)\b(?!\s*\()/g, '$1 + $2');
  let guard = 0, prev;
  do {
    prev = s;
    s = s.replace(/(?<![\w.+−–-]|[+−–-]\s)(\d+)\s*(\+|plus|−|–|-|minus)\s*(-?\d+)(?![\w.]|\s*d\d)/g, (m, a, op, b) => String(/^(\+|plus)$/.test(op) ? +a + +b : +a - +b));
    s = s.replace(/(\d+d\d+)\s*\+\s*(\d+)\s*\+\s*(\d+)(?![\w.]|\s*d\d)/g, (m, d, a, b) => `${d} + ${+a + +b}`);
    s = s.replace(/(\d+d\d+)\s*\+\s*-(\d+)/g, '$1 − $2');
  } while (s !== prev && ++guard < 6);
  return s;
}

/** Pick one of "20 (Air only) or 30 (Land and Water only)". */
function pickVariant(s, variant) {
  if (!variant) return s;
  return String(s).replace(/(\d+)\s*\(([^()]*?)\s+only\)\s*or\s*(\d+)\s*\(([^()]*?)\s+only\)/gi, (m, a, x, b, y) => (new RegExp(`\\b${String(variant).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(x) ? a : new RegExp(`\\b${String(variant).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(y) ? b : m));
}

/**
 * A block made ready for one character: numbers filled in, the chosen variant's parts kept.
 * Returns the block plus acValue, hpMax, pb, initiative, scores, saves and a flag when the
 * block adds your Proficiency Bonus to its checks and saves (Primal Bond, Steel Bond).
 */
export function scaleBlock(b, ctx = {}, variant = null) {
  const sc = (t) => scaleText(pickVariant(t, variant), ctx);
  const bond = b.sections.some((s) => s.items.some((it) => /Add your Proficiency Bonus to any ability check or saving throw/i.test(it.text)));
  const out = {
    ...b,
    meta: sc(b.meta), ac: sc(b.ac), hp: sc(b.hp),
    speed: String(b.speed || '').split(/[;,](?![^()]*\))/).map((x) => x.trim()).filter((x) => x && variantOk(x, variant)).map(sc).join(', '),
    lines: b.lines.map(([l, v]) => [l, sc(v)]),
    sections: b.sections.map((s) => ({ heading: s.heading, intro: s.intro ? sc(s.intro) : '', items: s.items.filter((it) => variantOk(it.name, variant)).map((it) => ({ name: it.name, text: sc(it.text), uses: usesOf(it.name) })) })).filter((s) => s.items.length || s.intro),
  };
  out.acValue = num(out.ac);
  out.hpMax = /^\s*\d+/.test(out.hp) ? num(out.hp) : null;
  const cr = out.lines.find(([l]) => l === 'CR');
  const pbm = cr && /PB\s*([+−–-]\s*\d+)/.exec(cr[1]);
  const crN = crValue(out);
  out.pb = pbm ? num(pbm[1]) : crN != null ? 2 + Math.floor(Math.max(0, Math.ceil(crN) - 1) / 4) : ctx.pb ?? null;
  out.mods = Object.fromEntries(ABILITIES.map((ab) => [ab, out.scores[ab] != null ? abilityMod(out.scores[ab]) : 0]));
  out.saveMods = Object.fromEntries(ABILITIES.map((ab) => [ab, b.saves[ab] ? num(b.saves[ab]) : out.mods[ab]]));
  out.bond = bond;
  if (bond && ctx.pb != null) for (const ab of ABILITIES) out.saveMods[ab] = out.mods[ab] + ctx.pb;
  const im = /[+−–-]\s*\d+/.exec(out.init || '');
  out.initiative = im ? num(im[0]) : out.mods.DEX;
  return out;
}

/** "Fire Breath (1/Long Rest)", "Repair (3/Day)", "(Recharges after a Long Rest)", "(Recharge 5–6)". */
export function usesOf(name) {
  const s = String(name || '');
  let m;
  if ((m = /\((\d+)\/(Day|Long Rest|Short Rest|Short or Long Rest|Turn)\b/i.exec(s))) return { max: +m[1], reset: /short/i.test(m[2]) ? 'short' : /turn/i.test(m[2]) ? 'turn' : 'long' };
  if ((m = /Recharges? after a (Short or Long|Long|Short) Rest/i.exec(s))) return { max: 1, reset: /short/i.test(m[1]) ? 'short' : 'long' };
  if ((m = /Recharge (\d)(?:[–-]6)?/i.exec(s))) return { max: 1, recharge: +m[1] };
  return null;
}

/**
 * Pieces of an action's text for the screen: plain text, attack bonuses to roll ("Attack Roll: +4",
 * "+5 to hit") and damage dice ("5 (1d6 + 2) Piercing").
 */
export function rollableParts(text) {
  const s = String(text || '');
  const re = /((?:Attack Roll|Weapon Attack|Spell Attack|Attack):\s*)([+−–-]\s?\d+)|(\d+d\d+(?:\s*[+−–-]\s*\d+)?)(\)?)(\s+([A-Z]?[a-z]+)(?=\s+damage))?/g;
  const out = [];
  let last = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
    if (m[2]) { out.push({ t: 'text', v: m[1] }); out.push({ t: 'hit', v: num(m[2]), raw: m[2] }); }
    else { out.push({ t: 'dmg', v: m[3].replace(/\s+/g, '').replace(/[−–]/g, '-'), raw: m[3], type: m[6] || '' }); out.push({ t: 'text', v: (m[4] || '') + (m[5] || '') }); }
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}

/** Challenge rating as a number: "1/4 (XP 50; PB +2)" → 0.25; "None" → null. */
export function crValue(b) {
  const cr = (b.lines || []).find(([l]) => l === 'CR');
  const m = cr && /^\s*(\d+)(?:\/(\d+))?/.exec(cr[1]);
  return m ? (m[2] ? +m[1] / +m[2] : +m[1]) : null;
}
export const hasFly = (b) => /\bfly\b/i.test(b.speed || '');
export const isBeast = (b) => /\bBeast\b/.test(b.meta || '');

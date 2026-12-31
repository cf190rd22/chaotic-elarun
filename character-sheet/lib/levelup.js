/* Levelling up and down. Reads what each level gives from the DM database (the class table's
   "Class Features" column, the class and subclass feature text, the table's other columns) and
   turns it into:
   - a summary for the pop-up (features, proficiency bonus, HP, slots, columns);
   - choices the player still has to make ("pending"), which stay until they are done:
     subclass, feats (Ability Score Improvement, Fighting Style, Epic Boon), Expertise, new spells,
     and options such as maneuvers, invocations, metamagic or weapon masteries;
   - trackers for counted class columns (Rages, Second Wind, Wild Shape, Sorcery Points...).
   Everything a level adds is tagged with that level's index, so levelling down removes it again.
   Nothing here changes the database. */
import { derive, resolve } from './engine.js';
import { addLevel, removeLastLevel } from './character.js';
import { tableRow, tableSlots, featuresUpTo, replacedBy } from './library.js';
import { fold, isTitleCaseName, leadIn } from './text.js';
import { SPIRIT_CLASS } from './spirits.js';
import { ABILITIES, ABILITY_FROM_NAME, SKILLS } from './rules-data.js';
import { equipmentText, equipmentTables } from './equipment.js';
import { equipmentChoices, takeStartingEquipment } from './inventory.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const newId = () => 'p-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (w) => WORDS[String(w).toLowerCase()] ?? (parseInt(w, 10) || null);
const bare = (s) => fold(String(s || '').replace(/\([^)]*\)/g, '')).replace(/[’']/g, "'").trim();

/** How many levels the character has in a class, up to and including level index i. */
export function classLevelAt(c, i) {
  const cls = c.levels[i]?.cls;
  return c.levels.slice(0, i + 1).filter((l) => l.cls === cls).length;
}

/** Features gained at level index i: [{ name, text, source, kind: 'class' | 'subclass' }]. */
export function levelFeatures(c, lib, i) {
  const cls = c.levels[i]?.cls;
  if (!cls) return [];
  return classLevelFeatures(c, lib, cls, classLevelAt(c, i), (c.subclasses || {})[cls]);
}
/** Features a class (and a subclass, if named) gives at one class level, as levelFeatures reads them. */
export function classLevelFeatures(c, lib, cls, lvl, subName = null) {
  const ce = resolve(c, lib, 'class', cls).entry;
  const se = subName ? resolve(c, lib, 'subclass', subName).entry : null;
  const items = (e) => (e?.sections || []).flatMap((s) => s.items || []);
  const out = [];
  const add = (f) => { if (!out.some((x) => bare(x.name) === bare(f.name) && x.source === f.source)) out.push(f); };
  const row = tableRow(ce, lvl);
  const cell = row ? (row['Class Features'] ?? row.Features ?? '') : null;
  const named = cell === null || cell === undefined ? [] : String(cell).split(/\s*,\s*/).map((x) => x.trim()).filter((x) => x && !/^[-—–]$/.test(x));
  if (named.length) {
    for (const raw of named) {
      if (/^subclass features?$/i.test(raw)) continue;   // filled in from the subclass below
      const it = items(ce).find((x) => bare(x.name) === bare(raw)) || items(ce).find((x) => bare(raw).startsWith(bare(x.name)));
      add({ name: it ? it.name : raw.replace(/\s*\([^)]*\)/, ''), text: it ? it.text || '' : '', source: cls, kind: 'class' });
    }
  } else {
    for (const it of items(ce)) if (+it.level === lvl) add({ name: it.name, text: it.text || '', source: cls, kind: 'class' });
  }
  if (se) for (const it of items(se)) if (+it.level === lvl) add({ name: it.name, text: it.text || '', source: subName, kind: 'subclass' });
  return out;
}
/** The road ahead for one class: levels 1-20, each with its features, and whether the character has reached it. */
export function classRoadmap(c, lib, cls, subName = null) {
  const have = (c.levels || []).filter((l) => l.cls === cls).length;
  return Array.from({ length: 20 }, (_, k) => ({ level: k + 1, reached: k + 1 <= have, features: classLevelFeatures(c, lib, cls, k + 1, subName) }));
}

/* ---------- reading choices from feature text ---------- */

/** Option names and text from an "… Options" feature (Maneuver Options): title-case lines followed by their text. */
export function parseOptions(text) {
  const L = String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (let k = 0; k < L.length; k++) {
    const l = L[k], isName = l.length <= 45 && !/[:;!?,]|\.$/.test(l) && isTitleCaseName(l) && k + 1 < L.length;
    if (isName) out.push({ name: l, text: '' });
    else if (out.length) out[out.length - 1].text += (out[out.length - 1].text ? '\n' : '') + l;
  }
  // Leading "Prerequisite: …" and "Cost: …" lines become fields of the option.
  return out.filter((o) => o.text).map((o) => {
    const r = { name: o.name, text: o.text };
    for (let m; (m = /^(Prerequisites?|Cost):\s*(.+)(?:\n|$)/.exec(r.text));) { r[/^cost/i.test(m[1]) ? 'cost' : 'prereq'] = m[2].trim(); r.text = r.text.slice(m[0].length).trim(); }
    return r;
  });
}

/** Whether an option's prerequisite level ("Level 5+ Warlock") is met. Other parts are shown, not enforced. */
export function optionLevelOk(o, cls, classLevel, totalLevel) {
  const m = /level (\d+)\+\s*([A-Z][a-z]+)?/i.exec(o?.prereq || '');
  if (!m) return true;
  const lv = +m[1];
  return m[2] && fold(m[2]) === fold(cls || '') ? classLevel >= lv : (m[2] ? classLevel >= lv : totalLevel >= lv);
}

/** "You learn three maneuvers of your choice" -> { count: 3, what: 'maneuvers' }. */
export function readChoice(text) {
  const m = /\b(?:you\s+)?(?:learn|gain|choose|pick|select)\s+(a|an|one|two|three|four|five|six|\d+)\s+(?:additional\s+|more\s+|new\s+)?([A-Za-z’' -]{2,40}?)\s+(?:of your choice|that you choose)/i.exec(String(text || ''));
  if (!m || /creature|target|ally|allies|enem|damage type|point/i.test(m[2])) return null;
  // "Whenever you activate your Rage, you gain one of the following options": chosen each use, not when levelling.
  const t = String(text), start = Math.max(t.lastIndexOf('.', m.index), t.lastIndexOf('\n', m.index)) + 1;
  if (/^\s*(whenever|each time|when you (?:activate|use|cast|enter|hit|take))/i.test(t.slice(start, m.index))) return null;
  return { count: num(m[1]) || 1, what: m[2].trim() };
}

/** A choice of languages, skills or tools: asked with that section's picker, and it lands in that section (not in notes). */
export function sectionChoice(ch, name, text) {
  if (!ch) return null;
  const w = String(ch.what).toLowerCase().replace(/[’']/g, "'"), n = ch.count || 1, s = n > 1 ? 's' : '';
  if (/^(?:standard |additional |rare |exotic )?languages?$/.test(w)) return { kind: 'languages', title: `${name}: choose ${n} language${s}`, count: n };
  if (/^skills?(?: proficienc(?:y|ies))?$/.test(w)) return { kind: 'skills', title: `${name}: ${n} skill${s}`, count: n, from: Object.keys(SKILLS) };
  if (/^(?:tools?|tool proficienc(?:y|ies)|artisan's tools|musical instruments?|gaming sets?|kinds? of artisan's tools|types? of artisan's tools)$/.test(w))
    return { kind: 'tools', title: `${name}: ${n} ${ch.what}`, count: n, what: /^tools?|tool prof/.test(w) ? '' : ch.what };
  return null;
}

/** Sentences that give more of something at later levels: "two additional maneuvers of your choice when you reach Fighter levels 7, 10, and 15". */
function laterChoices(text, lvl) {
  const out = [];
  for (const s of String(text || '').split(/(?<=[.!?])\s+|\n/)) {
    const lv = /(?:when you reach|at)\s+[A-Za-z’' ]*?\blevels?\s+((?:\d+(?:,\s*and\s+|,\s*|\s+and\s+|\s+or\s+)?)+)/i.exec(s);
    if (!lv) continue;
    const levels = lv[1].match(/\d+/g).map(Number);
    if (!levels.includes(lvl)) continue;
    if (/expertise/i.test(s) && /of your choice/i.test(s)) { const m = /expertise in\s+(\w+)/i.exec(s); out.push({ kind: 'expertise', count: num(m?.[1]) || 1 }); continue; }
    const m = /(a|an|one|two|three|four|five|six|\d+)\s+(?:additional|more|new)\s+([A-Za-z’' -]{2,40}?)\s+(?:of your choice|that you choose)/i.exec(s);
    if (m && !/creature|target|ally|die|dice/i.test(m[2])) out.push({ kind: 'choice', count: num(m[1]) || 1, what: m[2].trim() });
  }
  return out;
}

/**
 * A choice from a list written in one sentence: "Choose one of those types: Acid, Cold, Fire, Lightning, or Poison."
 * (Elemental Affinity, Elemental Arrows). Not one made again each time ("When you finish a Long Rest, choose…"), and
 * not skills (read as skill choices elsewhere). Returns { what, options: [{ name, text }] } or null.
 */
export function listChoice(text) {
  const t = String(text || '');
  const m = /\b[Cc]hoose one of (?:those|these|the following) ([a-z ]+?):\s*((?:[A-Z][\w’' ]*?,\s*)+(?:or\s+)?[A-Z][\w’' ]*?)\./.exec(t);
  if (!m || /skill/i.test(m[1])) return null;
  const start = Math.max(t.lastIndexOf('.', m.index), t.lastIndexOf('\n', m.index)) + 1;
  if (/\b(when|whenever|each time|after)\b/i.test(t.slice(start, m.index))) return null;
  const names = m[2].split(/,\s*(?:or\s+)?|\s+or\s+/).map((x) => x.trim()).filter(Boolean);
  if (names.length < 2) return null;
  const what = /those|these/.test(m[0]) ? (/types?/.test(m[1]) ? 'damage type' : m[1]) : m[1].replace(/s$/, '');
  return { what, options: names.map((n) => ({ name: n, text: '' })) };
}

/** Options listed inside the feature itself ("one of the following options"): title lines or "Name. Text" lines. */
export function inlineOptions(text) {
  const lines = String(text || '').split('\n').slice(1);
  const titled = parseOptions(lines.join('\n'));
  if (titled.length >= 2) return titled;
  const led = lines.map((l) => leadIn(l.trim())).filter(Boolean);
  return led.length >= 2 ? led : null;
}

/** A feature's own text, without an options section printed inside it (the Warlock's Eldritch Master carries every
    Eldritch Invocation: "You gain one Origin feat of your choice" there is an invocation's, not Eldritch Master's). */
export function ownText(text) {
  const L = String(text || '').split('\n');
  const k = L.findIndex((l, i) => i > 0 && /^[A-Z][A-Za-z’' ]{2,40} Options$/.test(l.trim()));
  return k > 0 ? L.slice(0, k).join('\n') : String(text || '');
}

/** Options for a choice whose list is printed elsewhere in the database: another class's "… Options" (Stolen Secrets'
    Eldritch Invocation), or an entry of its own ("Level 3: Adventurer's Talents", "Persona Mask Options"). Exact names only. */
const libOptCache = new WeakMap();
export function libOptions(lib, what, cls = null) {
  if (!lib?.all || !what) return null;
  const norm = (x) => fold(String(x || '').replace(/[’']/g, "'")).replace(/^level \d+:\s*/, '').replace(/\boptions?\b/g, '').replace(/s\b/g, '').replace(/\s+/g, ' ').trim();
  const w = norm(what); if (!w) return null;
  let cache = libOptCache.get(lib); if (!cache) libOptCache.set(lib, (cache = new Map()));
  const key = w + '|' + (cls || ''); if (cache.has(key)) return cache.get(key);
  let found = null;
  for (const e of [...lib.all('class'), ...lib.all('subclass'), ...lib.all('other')]) {
    if (e.type === 'subclass' && cls && e.fields?.Class && fold(e.fields.Class) !== fold(cls)) continue;
    // A whole entry that is the list.
    const n = norm(e.name);
    if (n === w || n.endsWith(' ' + w)) {
      const heads = [...String(e.text || '').matchAll(/^###\s+(.+)$/gm)].map((m) => m[1].trim());
      const opts = heads.length >= 2 ? heads.map((h) => ({ name: h, text: (String(e.text).split(new RegExp('^###\\s+' + h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'm'))[1] || '').split(/^###\s/m)[0].trim() })) : parseOptions(e.text);
      if (opts.length >= 2) { found = { feature: e.name, options: opts }; break; }
    }
    // A "… Options" list inside an entry.
    for (const b of optionBlocks(e)) {
      if (norm(b.name) !== w) continue;
      const opts = parseOptions(b.text);
      if (opts.length >= 2) { found = { feature: b.name, options: opts }; break; }
    }
    if (found) break;
  }
  cache.set(key, found);
  return found;
}

/** Every options list in an entry: features named "… Options", and "… Options" headings inside a feature's text
    (the Warlock's Eldritch Invocation Options and the Sorcerer's Metamagic Options sit inside another feature). */
export function optionBlocks(entry) {
  const out = [];
  for (const s of entry?.sections || []) for (const it of s.items || []) {
    if (/options$/i.test(it.name)) out.push({ name: it.name, text: it.text || '' });
    // "The following options are available to your Misfortunist feature.": that feature's options.
    const avail = /following options are available to your (.+?) feature/i.exec(it.name);
    if (avail) out.push({ name: `${avail[1]} Options`, text: it.text || '', feature: avail[1] });
    const L = String(it.text || '').split('\n');
    L.forEach((l, k) => { if (/^[A-Z][A-Za-z’' ]{2,40} Options$/.test(l.trim()) && fold(l.trim()) !== fold(it.name)) out.push({ name: l.trim(), text: L.slice(k + 1).join('\n') }); });
  }
  return out;
}

function optionsFor(entry, what, feature = null) {
  if (!entry || !what) return null;
  if (feature) for (const b of optionBlocks(entry)) if (b.feature && fold(b.feature) === fold(feature)) { const o = parseOptions(b.text); if (o.length >= 2) return { feature: b.name, options: o }; }
  const sing = (x) => fold(x).replace(/\boptions?\b/g, '').replace(/s\b/g, '').replace(/\s+/g, ' ').trim();
  const w = sing(what), last = w.split(' ').pop();
  for (const b of optionBlocks(entry)) {
    const n = sing(b.name);
    if (!(n && (w.includes(n) || n.includes(w) || n.split(' ').pop() === last))) continue;
    const titled = parseOptions(b.text);
    const opts = titled.length >= 2 ? titled : String(b.text || '').split('\n').map((l) => leadIn(l.trim())).filter(Boolean);
    if (opts.length >= 2) return { feature: b.name, options: opts };
  }
  return null;
}

/** A choice of spells read from text: "two cantrips of your choice from the Cleric, Druid, or Wizard spell list". */
export function spellPick(text, ch, defaultList = null) {
  if (!ch || !/cantrip|spell/i.test(ch.what)) return null;
  const t = String(text || '');
  const from = /from the ((?:[A-Z][a-z]+,?\s+)*(?:(?:and|or)\s+)?[A-Z][a-z]+) spell lists?/.exec(t);
  const inWhat = /^(?:different\s+)?([A-Z][a-z]+(?:,? (?:or |and )?[A-Z][a-z]+)*) (?:cantrips?|spells?)$/.exec(ch.what.trim());
  const split = (x) => x.split(/,?\s+(?:and|or)\s+|,\s*/).map((y) => y.trim()).filter(Boolean);
  const SCH = /^(Abjuration|Conjuration|Divination|Enchantment|Evocation|Illusion|Necromancy|Transmutation)$/;
  // "two Necromancy cantrips": a school, from any list; "one of the following cantrips of your choice: A, B, or C": those only.
  const whatSchool = inWhat && split(inWhat[1]).every((x) => SCH.test(x)) ? split(inWhat[1])[0] : null;
  const named = /(?:one|two|three) of the following (?:cantrips|spells)(?: of your choice)?:\s*([^.]+)\./i.exec(t);
  const only = named ? split(named[1].replace(/\*/g, '')) : null;
  const lists = only || whatSchool ? (from ? split(from[1]) : []) : from ? split(from[1]) : inWhat ? split(inWhat[1]) : defaultList ? [defaultList] : [];
  const lv = /cantrip/i.test(ch.what) ? 0 : (/level (\d) spell/i.exec(t) ? +/level (\d) spell/i.exec(t)[1] : null);
  return { count: ch.count, level: lv, lists, ...(only ? { only } : {}), school: whatSchool || (/(Abjuration|Conjuration|Divination|Enchantment|Evocation|Illusion|Necromancy|Transmutation)/.exec(ch.what) || /from the (Abjuration|Conjuration|Divination|Enchantment|Evocation|Illusion|Necromancy|Transmutation) school/.exec(t) || [])[1] || null };
}

const SCHOOLS = 'Abjuration|Conjuration|Divination|Enchantment|Evocation|Illusion|Necromancy|Transmutation';
/**
 * Spells added to a spellbook for free (the Wizard Savant features): "Choose two Wizard spells from the Abjuration school,
 * each of which must be no higher than level 2, and add them to your spellbook for free", "Choose two Sangromancy spells,
 * each of which must be no higher than level 2, …". They go in the book, not prepared: the Wizard prepares them as usual.
 */
export function bookPick(text) {
  const m = new RegExp(`\\bchoose (a|an|one|two|three|four|\\d+) ([A-Z][a-z]+) spells?(?: from the (${SCHOOLS}) school)?,? each of which must be no higher than level (\\d)[^.]*?\\badd (?:them|it) to your spellbook`, 'i').exec(String(text || ''));
  return m ? { count: num(m[1]) || 1, lists: [m[2]], school: m[3] || null, level: +m[4], orLower: true, book: true } : null;
}
/** "Whenever you gain access to a new level of spell slots in this class, you can add one Wizard spell from the Abjuration school to your spellbook for free." */
export function bookPickLater(text) {
  const m = new RegExp(`whenever you gain access to a new level of spell slots in this class, you can add (one|two) ([A-Z][a-z]+) spells?(?: from the (${SCHOOLS}) school)? to your spellbook`, 'i').exec(String(text || ''));
  return m ? { count: num(m[1]) || 1, lists: [m[2]], school: m[3] || null, orLower: true, book: true } : null;
}

/** A class's spellbook as its text sets it out (the Wizard): "It starts with six level 1 Wizard spells of your choice" and
 *  "Whenever you gain a Wizard level after 1, add two Wizard spells of your choice to your spellbook". { start, per } or null. */
export function spellbookGrowth(text) {
  const t = String(text || '');
  const a = /\bstarts with (one|two|three|four|five|six|seven|eight|nine|ten|\d+) level 1 [A-Z][a-z]+ spells/i.exec(t);
  const b = /\bwhenever you gain an? [A-Z][a-z]+ level after 1, add (one|two|three|four|\d+) [A-Z][a-z]+ spells?[^.]*?to your spellbook/i.exec(t);
  return a && b ? { start: num(a[1]), per: num(b[1]) } : null;
}

/** "Intelligence, Wisdom, or Charisma is your spellcasting ability for … (choose …)": a choice of ability for those spells. */
export function castingChoice(text, forName) {
  const m = /((?:Intelligence|Wisdom|Charisma)(?:,? (?:or )?(?:Intelligence|Wisdom|Charisma))+) is your spellcasting ability/.exec(String(text || ''));
  if (!m) return null;
  const options = m[1].split(/,?\s+or\s+|,\s*/).map((n) => ({ name: n.trim(), ab: ABILITY_FROM_NAME[n.trim().toLowerCase()] || ABILITY_FROM_NAME[n.trim()] })).filter((o) => o.ab);
  return { kind: 'castability', title: `${forName}: spellcasting ability`, feature: forName, text: m[0], count: 1, options };
}

/** Choices a feat brings once taken: spells (Magic Initiate), skills or tools (Skilled), instruments (Musician). */
export function featChoices(entry, takenAs = '') {
  const out = [];
  const listInName = /\(([A-Z][a-z]+)\)/.exec(takenAs || '');
  const lines = String(entry?.text || '').split('\n');
  let lastLists = null;
  const unread = [];
  for (const line of lines) {
    const ch = readChoice(line);
    const lvl = /choose (a|one|two) level (\d) (or lower )?spells?/i.exec(line);   // "a level 7 or lower spell" (Signature Arcanum)
    if (ch && /cantrip|spell/i.test(ch.what)) {
      const sp = spellPick(line, ch);
      if (listInName) sp.lists = [listInName[1]];
      lastLists = sp.lists;
      // "from the Cleric, Druid, or Wizard spell list": one list, chosen once for the whole feat.
      out.push({ kind: 'spellpick', title: `${entry.name}: choose ${sp.count} ${sp.level === 0 ? 'cantrip' : 'spell'}${sp.count > 1 ? 's' : ''}`, feature: entry.name, text: entry.text, ...sp, always: true, ...(sp.lists.length > 1 ? { chooseList: true } : {}), ...(listInName ? { listFixed: listInName[1] } : {}) });
    } else if (lvl) {
      out.push({ kind: 'spellpick', title: `${entry.name}: choose ${num(lvl[1])} level ${lvl[2]}${lvl[3] ? ' or lower' : ''} spell`, feature: entry.name, text: entry.text, count: num(lvl[1]) || 1, level: +lvl[2], ...(lvl[3] ? { orLower: true } : {}), lists: lastLists || (listInName ? [listInName[1]] : []), always: true, ...spellPickCast(line, entry.text), ...((lastLists || []).length > 1 ? { chooseList: true } : {}), ...(listInName ? { listFixed: listInName[1] } : {}) });
    } else if (/Choose (one|two) of the following skills: ([^.]+)\./i.test(line)) {
      // Observant, Keen Mind: one of a short list; Expertise in it if you already have proficiency.
      const m = /Choose (one|two) of the following skills: ([^.]+)\./i.exec(line);
      const from = Object.keys(SKILLS).filter((k) => new RegExp('\\b' + k + '\\b', 'i').test(m[2]));
      out.push({ kind: 'skills', title: `${entry.name}: ${num(m[1]) || 1} skill`, feature: entry.name, text: entry.text, count: num(m[1]) || 1, from, expertIfHave: /already have (?:proficiency|it)[^.]*Expertise/i.test(entry.text || '') });
    } else if (/Choose (one|two) skills? in which you lack Expertise|Choose (one|two) skills? in which you have proficiency but lack Expertise/i.test(line)) {
      out.push({ kind: 'expertise', title: `${entry.name}: Expertise`, feature: entry.name, text: entry.text, count: num(/Choose (\w+)/i.exec(line)[1]) || 1 });
    } else if (/level 1 spells equal to your Proficiency Bonus that have the Ritual tag/i.test(line)) {
      out.push({ kind: 'spellpick', title: `${entry.name}: Ritual spells`, feature: entry.name, text: entry.text, count: 'pb', level: 1, lists: [], ritual: true, always: true });
    } else if (/proficiency in any combination of (\w+) skills or tools/i.test(line)) {
      const k = num(/combination of (\w+)/i.exec(line)[1]) || 3;
      out.push({ kind: 'skills', title: `${entry.name}: ${k} skills or tools`, feature: entry.name, text: entry.text, count: k, from: Object.keys(SKILLS), tools: true });
    } else if (/proficiency in (one|two|three) of the following skills of your choice/i.test(line) && skillChoices(line).length) {
      const sc = skillChoices(line)[0];
      out.push({ kind: 'skills', title: `${entry.name}: ${sc.count} skill${sc.count > 1 ? 's' : ''}`, feature: entry.name, text: entry.text, count: sc.count, from: sc.from });
    } else if (/proficiency in (one|two|three) skills? of your choice/i.test(line)) {
      const k = num(/proficiency in (\w+) skill/i.exec(line)[1]) || 1;
      out.push({ kind: 'skills', title: `${entry.name}: ${k} skill${k > 1 ? 's' : ''}`, feature: entry.name, text: entry.text, count: k, from: Object.keys(SKILLS) });
    } else if (/proficiency with (one|two|three) (?:different )?([A-Z][A-Za-z’' ]+?) of your choice/i.test(line)) {
      const m = /proficiency with (\w+) (?:different )?([A-Z][A-Za-z’' ]+?) of your choice/i.exec(line);
      out.push({ kind: 'tools', title: `${entry.name}: ${m[1]} ${m[2]}`, feature: entry.name, text: entry.text, count: num(m[1]) || 1, what: m[2] });
    } else if (/mastery propert(?:y|ies) of (one|two|three|\d+) kinds? of /i.test(line)) {
      // Weapon Master: "the mastery property of one kind of Simple or Martial weapon of your choice". Picked as a
      // Weapon Mastery, so the weapon's mastery shows on Actions as a class's Weapon Mastery does.
      const k = num(/mastery propert(?:y|ies) of (\w+) kinds?/i.exec(line)[1]) || 1;
      out.push({ kind: 'choice', title: `${entry.name}: Weapon Mastery (${k} kind${k > 1 ? 's' : ''} of weapon)`, feature: `Weapon Mastery (${entry.name})`, text: entry.text, count: k, what: 'weapon mastery', options: null, optionsFeature: null });
    } else if (sectionChoice(readChoice(line), entry.name)) {
      out.push({ ...sectionChoice(readChoice(line), entry.name), feature: entry.name, text: entry.text });
    } else {
      unread.push(...unreadChoices(line).filter((x) => !/ability score|\bincrease\b|lack saving throw proficiency/i.test(x)));
    }
  }
  // A choice the sheet couldn't read: one item to check for the feat.
  if (unread.length) out.push(...unreadPending({}, entry.name, entry.text, unread));
  const cast = out.some((p) => p.kind === 'spellpick') && castingChoice(entry.text, entry.name);
  if (cast) out.push(cast);
  return out;
}

/**
 * The name one copy of a feat goes by, so a feat taken twice (Magic Initiate, Skilled…) keeps its own spells, list
 * and ability apart: "Magic Initiate", then "Magic Initiate (2nd)" until its list is chosen ("Magic Initiate (Wizard)").
 */
const featBase = (n) => String(n || '').replace(/\s*\([^)]*\)\s*$/, '');
export function featInstanceName(c, featName) {
  const feats = c.feats || [], base = fold(featBase(featName)).trim();
  const same = feats.filter((f) => fold(featBase(f.name)).trim() === base);
  if (!same.length || (featName !== featBase(featName) && !feats.some((f) => fold(f.name) === fold(featName)))) return featName;
  const ord = ['', '', '2nd', '3rd', '4th', '5th', '6th'];
  for (let k = same.length + 1; ; k++) { const n = `${featBase(featName)} (${ord[k] || k + 'th'})`; if (!feats.some((f) => fold(f.name) === fold(n))) return n; }
}
/** The feat's own choices, named after this copy of the feat. */
export function featChoicesAs(entry, label) {
  return featChoices(entry, label).map((x) => (x.feature === entry.name && label !== entry.name ? { ...x, feature: label, title: x.title.replace(entry.name, label) } : x));
}

/** Limited uses read from a trait or feat: "a number of times equal to your Proficiency Bonus", "Luck Points equal to your
    Proficiency Bonus", "Once you use this trait, you can't use it again until you finish a Long Rest". */
const ABIL_SHORT = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
const TIMES = { once: 1, twice: 2, 'two times': 2, 'three times': 3, 'four times': 4, 'five times': 5, 'six times': 6 };
/** Sentences about something else that happens on a rest (slots, swapping choices, things vanishing). */
const NOT_USES = /(expended (?:Pact Magic )?(?:spell )?slots|spell slot you create|replace (?:one|any)|change (?:the|your|one|those)|vanishes|lasts until|disappears|weapon drills|DC resets|Exhaustion level|create one or two|store a spell|study your spellbook|2d4 Long Rests)/i;

/**
 * Limited uses read from a feature's text, as the 2024 rules word them. Returns
 * { label, max, maxFormula, reset: 'long'|'short'|'short1', type, minLevel } or null.
 *   "a number of times equal to your Charisma modifier (minimum of once)"  -> MAX(1, CHA)
 *   "a number of times equal to your Proficiency Bonus"                     -> PROF
 *   "You can use this feature twice" / "Once you use this feature, you can't … until you finish a Long Rest" -> 2 / 1
 *   "twice before a Long Rest starting at level 13 and three times … level 17" -> grows with the class level
 *   "a pool of … equal to five times your Paladin level"                    -> a pool, LVL*5
 *   "You regain one expended use when you finish a Short Rest"              -> one back on a short rest
 */
export function usesFromText(name, text) {
  if (poolFromText(name, text)) return null;
  const t = String(text || '').replace(/’/g, "'").replace(/\bcannot\b/g, "can't").replace(/\buntil after you've finished\b/g, 'until you finish');
  const sents = t.split(/(?<=[.!?])\s+|\n+/).filter((x) => x && !NOT_USES.test(x));
  const restText = sents.filter((x) => /(short|long) rest|replenishes/i.test(x)).join(' ');
  if (!restText) return null;
  const all = sents.join(' ');
  // How it comes back: from the sentence that sets the limit, not one about something else done on a rest.
  const lim = /(?:until|before) you (?:can )?(?:use it again|do so again)?[^.]*?finish an? (Short or Long|Long|Short) Rest|regain all (?:of )?(?:its |your |their )?expended uses[^.]*?when you finish an? (Short or Long|Long|Short) Rest|replenishes when you finish an? (Short or Long|Long|Short) Rest/i.exec(all);
  const which = lim ? (lim[1] || lim[2] || lim[3]).toLowerCase() : (/short or long rest|finish a short rest/i.test(restText) ? 'short' : 'long');
  const reset = /regain one (?:of (?:its|your|their) )?expended uses? when you finish a Short Rest/i.test(all) ? 'short1' : which === 'long' ? 'long' : 'short';
  // The level it starts at, from the uses sentences, or the trait's own opening line ("Starting at character level 5, you can change
  // your size…": Large Form), which the NOT_USES filter can drop.
  const LVL_AT = /(?:when you reach|starting at|once you reach) character level (\d+)/i;
  const minLevel = +((LVL_AT.exec(all) || LVL_AT.exec(t.split(/(?<=[.!?])\s+|\n+/)[0] || '') || [])[1]) || null;
  const out = (o) => ({ label: name, max: 0, maxFormula: null, type: 'boxes', reset, minLevel, ...o });
  let m;
  if ((m = /[Yy]ou have a number of ([A-Z][A-Za-z' ]+?(?:Points|Dice)) equal to your Proficiency Bonus/.exec(all))) return out({ label: m[1], maxFormula: 'PROF' });
  if (/(?:number of times|uses?) equal to your Proficiency Bonus/i.test(all)) return out({ maxFormula: 'PROF' });
  if ((m = /number of times equal to (?:1|one) (?:\+|plus) your (\w+) modifier/i.exec(all)) && ABIL_SHORT[m[1].toLowerCase()]) return out({ maxFormula: `MAX(1, 1+${ABIL_SHORT[m[1].toLowerCase()]})` });
  if ((m = /(?:number of times|number of uses of this (?:feature|trait)) equal to your (\w+) modifier/i.exec(all)) && ABIL_SHORT[m[1].toLowerCase()]) return out({ maxFormula: `MAX(1, ${ABIL_SHORT[m[1].toLowerCase()]})` });
  // "a number of times equal to the ability modifier of the score increased by this feat" (Spell Subterfuge): the
  // ability the player raised, filled in by usesTracker from the feat's own bonus.
  if (/number of times equal to the (?:ability )?modifier of the (?:score|ability) (?:you )?increased (?:by|with) this feat/i.test(all)) return out({ maxFormula: 'MAX(1, FEAT_ABILITY)' });
  // One store you spend and get back: "You regain your expended Blood Well when you finish a Long Rest".
  if ((m = /\b[Yy]ou regain your expended ([A-Z][A-Za-z' ]+?) when you finish/.exec(all))) return out({ max: 1, label: name });
  if ((m = /pool of [^.]*?(?:replenishes|regain)[^.]*\.[^.]*?equal to (\w+) times your (?:\w+ )?level/i.exec(all)) || (m = /pool of [^.]*?equal to (\w+) times your (?:\w+ )?level/i.exec(all))) {
    const k = num(m[1]); if (k) return out({ maxFormula: `LVL*${k}`, type: 'pool' });
  }
  // A fixed number of uses, perhaps growing at later levels.
  let base = null;
  const flat = sents.filter((x) => !/\blevels? \d+|\d+(?:st|nd|rd|th) level/i.test(x)).join(' ');
  if ((m = /(?:use|cast) (?:this (?:feature|trait|benefit|ability)|it|the spell|this spell)[^.]*?\b(twice|three times|four times|five times|six times)\b/i.exec(flat))
    || (m = /\b(?:use|cast) (?:[A-Z][A-Za-z' ]{2,30}?) (twice|three times|four times|five times|six times)\b/.exec(flat))) base = TIMES[m[1].toLowerCase()];
  else if (/once you (?:use|cast)[^.]*?(?:can't|must)[^.]*?(?:until|before)[^.]*?finish/i.test(all)
    || /can't (?:use|do|gain) (?:this (?:feature|trait|benefit|ability)|it|so) (?:again )?(?:in this way )?(?:again )?until you finish/i.test(all)
    || /(?:cast|use) (?:it|the spell|this spell|this feature)[^.]*?\bonce\b[^.]*?without/i.test(all)
    || /must finish a (?:short or )?long rest before you can (?:use|cast)/i.test(all)) base = 1;
  if (!base) return null;
  const steps = [];
  for (const x of all.matchAll(/\b(twice|three times|four times|five times|six times)\b[^.;]*?(?:starting at|from|at) (?:level )?(\d+)/gi)) steps.push([+x[2], TIMES[x[1].toLowerCase()]]);
  for (const x of all.matchAll(/(?:starting at|at|from) (?:level )?(\d+)(?:th level)?,? you can use (?:it|this feature) (twice|three times)/gi)) steps.push([+x[1], TIMES[x[2].toLowerCase()]]);
  if (!steps.length) return out({ max: base });
  steps.sort((p, q) => q[0] - p[0]);
  return out({ max: base, maxFormula: steps.map(([lv, n]) => `LVL>=${lv}?${n}:`).join('') + base });
}

/** A later feature that changes how an earlier one comes back: "You now regain all your expended uses of Bardic Inspiration when you finish a Short or Long Rest". */
export function resetChange(text) {
  const t = String(text || '').replace(/’/g, "'");
  let m = /regain all (?:of )?(?:your )?expended uses of (?:your )?([A-Z][A-Za-z' ]+?)(?: feature)? when you finish a Short or Long Rest/.exec(t);
  if (m) return { target: m[1].trim(), reset: 'short' };
  m = /When you finish a Short Rest, you regain one expended use of (?:your )?([A-Z][A-Za-z' ]+?)(?: feature)?\./.exec(t);
  if (m) return { target: m[1].trim(), reset: 'short1' };
  return null;
}

/** Tracker from uses text, unless the character already tracks something with that name. */
export function usesTracker(c, name, text, tag = {}) {
  const u = usesFromText(name, text);
  if (!u) return null;
  const key = 'use:' + fold(u.label).replace(/[^a-z0-9]+/g, '-');
  if ((c.trackerDismissed || []).includes(key)) return null;
  if ((c.trackers || []).some((t) => t.key === key)) return null;
  if (freeCastOnSpell(c, name)) return null;
  // One the character already has for this feature, not made by this sheet (an old sheet's "Wild Resur: Regain Spell
  // Slot"): the feature's own tracker replaces it, keeping its uses and category.
  const old = (c.trackers || []).find((t) => !t.auto && (sameFeature(t, u.label) || sameFeature(t, name)));
  // The ability this feat raised (Spell Subterfuge): from the feat's own Ability Score Increase; none recorded, no tracker.
  if (/FEAT_ABILITY/.test(u.maxFormula || '')) {
    const ab = (c.abilities?.bonuses || []).find((b) => fold(b.source || '') === fold(name))?.ab;
    if (!ab) return null;
    u.maxFormula = u.maxFormula.replace('FEAT_ABILITY', ab);
  }
  const made = { key, label: u.label, type: u.type, max: u.max, maxFormula: u.maxFormula, reset: u.reset,
    minLevel: u.minLevel || null, maxLevel: null, levelFrom: null, category: null, auto: true, link: name, ...tag };
  if (old) return { ...made, category: old.category ?? null, replaces: old.key };
  if ((c.trackers || []).some((t) => bare(t.label).startsWith(bare(u.label)) || bare(u.label).startsWith(bare(t.label)))) return null;
  return made;
}

/** The feat's free cast is already counted on its spell (Magic Initiate's level 1 spell): no tracker for the feat. */
/**
 * A feat's spells each cast once without a spell slot, until a rest: "You can cast it once without a spell slot, and you
 * regain the ability… when you finish a Long Rest" (Magic Initiate), "You can cast each of these spells without expending
 * a spell slot. Once you cast either spell in this way, you can’t cast that spell in this way again until you finish a
 * Long Rest" (Fey Touched). { reset: 'long' | 'short' } or null (no rest named: Familiar Keeper casts it at will).
 */
export function freeCastRest(text) {
  const m = freeCastText(text);
  if (!m || /a number of times equal/i.test(m)) return null;
  if (!/finish a (?:Short (?:or Long )?|Long )Rest/i.test(m) && !/\bonce without (?:expending )?a spell slot/i.test(m)) return null;
  return { reset: /finish a Short (?:or Long )?Rest/i.test(m) ? 'short' : 'long' };
}
/**
 * How a feat's chosen spell is cast, read from its own line: once until a rest (Magic Initiate, Fey Touched), or at will
 * with no rest named ("Rote Casting… can cast it without a spell slot"). The whole text is the fallback for a line that
 * says nothing (a feat written over several lines).
 */
function spellPickCast(line, text) {
  const own = /without (?:expending )?a spell slot/i.test(line) ? line : text;
  const fr = freeCastRest(own);
  if (fr) return { freeCast: true, freeReset: fr.reset };
  if (own === line && !/\bonce\b|a number of times/i.test(line)) return { freeCast: false, atWill: true };
  return { freeCast: false };
}
/** The sentence that casts without a slot, and its "Once you cast the spell…" limit up to two sentences on (Familiar Keeper). */
function freeCastText(text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const m = /[^.]*without (?:expending )?a spell slot[^.]*\.((?:[^.]*\.){0,2})/i.exec(t);
  if (!m) return null;
  const once = /\s*Once you cast (?:it|the spell|that spell|either spell|this spell)[^.]*\./i.exec(m[1]);
  return m[0].slice(0, m[0].length - m[1].length) + (once ? once[0] : '');
}

export function freeCastOnSpell(c, name, entry = null) {
  const n = bare(name);
  if (!n) return false;
  if (entry && featChoices(entry).some((x) => x.kind === 'spellpick' && x.freeCast)) return true;
  // Its spells carry the free cast themselves (Fey Touched's Misty Step and the one chosen): no tracker for the feat.
  // Unless the feat also counts uses of something else (Familiar Keeper's Familiar Distraction): that keeps its tracker.
  if (entry && entry.type === 'feat' && freeCastRest(entry.text)) return !usesFromText(name, String(entry.text || '').replace(/\s+/g, ' ').replace(freeCastText(entry.text), ' '));
  return (c.spells || []).some((s) => s.free && bare(s.from || '').startsWith(n));
}

/** A tracker is for this feature: its link or label (before any ":") is the name, or the name cut short mid-word. */
function sameFeature(t, name) {
  const n = bare(name);
  if (!n) return false;
  return [t.link, t.actionLink, t.label].filter(Boolean).some((x) => {
    const h = bare(String(x).split(':')[0]);
    return h === n || (h.length >= 4 && n.startsWith(h) && /[a-z]/.test(n[h.length] || ''));
  });
}

/** Put trackers in, each one marked `replaces` taking the place (and the uses) of the one it replaces. */
export function addTrackers(next, list) {
  next.trackers = next.trackers || [];
  for (const t of list) {
    if (!t) continue;
    if (t.replaces) {
      const was = t.replaces; delete t.replaces;
      const used = next.play?.trackerUsed;
      if (used && used[was] != null) { used[t.key] = Math.min(+used[was] || 0, +t.max || +used[was] || 0); delete used[was]; }
      t.replaced = was;
      const at = next.trackers.findIndex((x) => x.key === was);   // in the same place in the list
      if (at >= 0) { next.trackers[at] = t; continue; }
    }
    next.trackers.push(t);
  }
  return next.trackers;
}

/** Trackers for class and subclass features with limited uses (Bardic Inspiration, Action Surge, Lay On Hands...). */
/* ---------- trackers of their own kind: dice you roll and record (Portent), a ward with Hit Points (Arcane Ward) ---------- */
const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const countOf = (w) => (w == null || w === '' ? 1 : NUMW[String(w).toLowerCase()] ?? (+w || 1));
/** "Whenever you finish a Long Rest, roll two d20s and record the numbers rolled" (Portent), "roll a d6 twice and record"
 * (Tailor the Skein), "roll 1d20 and record the number rolled": { n, die, reset, dieSteps }. later: the other features'
 * texts with their levels, for "Roll three d20s for your Portent feature rather than two" (Greater Portent). */
export function recordedDice(name, text, later = []) {
  const t = String(text || '');
  const m = /\broll (a|an|one|two|three|four|five|six|\d+)?\s*(d\d+)s?(?: (twice|three times))? and record the numbers? rolled/i.exec(t);
  if (!m) return null;
  const n = m[3] ? (/twice/i.test(m[3]) ? 2 : 3) : countOf(m[1]);
  const reset = /short or long rest/i.test(t) ? 'short' : /long rest/i.test(t) ? 'long' : /\bdawn\b/i.test(t) ? 'dawn' : 'long';
  // "Your die increases at higher level. At 7th level it becomes a d8; at 11th level, it becomes a d10."
  const dieSteps = [...t.matchAll(/\bat (\d+)(?:st|nd|rd|th) level,? it,? becomes an? (d\d+)/gi)].map((x) => [+x[1], x[2].toLowerCase()]);
  const more = later.map((l) => ({ level: +l.level, m: new RegExp(`\\broll (two|three|four|five|six|\\d+) (d\\d+)s? for your ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} feature`, 'i').exec(l.text || '') }))
    .filter((x) => x.m).map((x) => [x.level, countOf(x.m[1])]).sort((a, b) => a[0] - b[0]);
  return { n, die: m[2].toLowerCase(), reset, dieSteps, more };
}
/** "The ward has a Hit Point maximum equal to twice your Wizard level plus your Intelligence modifier": { formula, cls }. */
export function wardFromText(text) {
  const m = /\bward has (?:a )?Hit Points? maximum equal to (twice|three times|)\s*your (\w+) level plus your (\w+) modifier/i.exec(String(text || ''));
  if (!m) return null;
  const ab = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' }[m[3].toLowerCase()];
  if (!ab) return null;
  const mult = /twice/i.test(m[1]) ? 2 : /three/i.test(m[1]) ? 3 : 1;
  return { formula: `${mult > 1 ? mult + '*' : ''}LVL + ${ab}`, cls: m[2][0].toUpperCase() + m[2].slice(1).toLowerCase() };
}
/** The dice or ward tracker a feature's text describes, or null. */
export function specialTracker(c, name, text, later, tag = {}) {
  const dice = recordedDice(name, text, later), ward = dice ? null : wardFromText(text);
  if (!dice && !ward) return null;
  const key = (dice ? 'dice:' : 'ward:') + fold(name).replace(/[^a-z0-9]+/g, '-');
  if ((c.trackerDismissed || []).includes(key) || (c.trackers || []).some((t) => t.key === key)) return null;
  const made = dice
    ? { key, label: name, type: 'dice', die: dice.die, ...(dice.dieSteps.length ? { dieSteps: dice.dieSteps } : {}), max: dice.n,
      maxFormula: dice.more.length ? dice.more.reduceRight((f, [lv, n]) => `LVL >= ${lv} ? ${n} : ${f}`, String(dice.n)) : null, reset: dice.reset,
      note: `roll ${dice.n}${dice.die} after a ${dice.reset === 'short' ? 'Short or Long' : dice.reset === 'dawn' ? 'dawn' : 'Long'} Rest and record them; each is used once` }
    : { key, label: name, type: 'ward', max: 1, maxFormula: ward.formula, reset: 'long', wardClass: ward.cls,
      note: 'raised when you cast an Abjuration spell with a spell slot; takes your damage first; ends on a Long Rest' };
  const out = { minLevel: null, maxLevel: null, levelFrom: null, category: null, auto: true, link: name, ...made, ...tag, ...(ward ? { levelFrom: tag.levelFrom || ward.cls } : {}) };
  // A tracker the player made for it before (an old sheet's "Portent" boxes): this one takes its place.
  const old = (c.trackers || []).find((t) => !t.auto && (sameFeature(t, name)));
  return old ? { ...out, category: old.category ?? null, replaces: old.key } : out;
}

export function featureTrackers(c, lib, d, levelIndex = null) {
  const out = [];
  const have = () => ({ trackers: [...(c.trackers || []), ...out], trackerDismissed: c.trackerDismissed });
  for (const k of d.classes) {
    const entries = [resolve(c, lib, 'class', k.cls).entry, k.subclass ? resolve(c, lib, 'subclass', k.subclass).entry : null].filter(Boolean);
    // A feature with its own column in the class table (Wild Shape, Rage) is counted from the table, not its text.
    const cols = new Set(entries.flatMap((e) => (e.table?.headers || []).map((h) => bare(h))));
    const rep = replacedBy(entries.flatMap((e) => featuresUpTo(e, k.level)));   // replaced by another feature: no tracker
    for (const e of entries) for (const s of e.sections || []) for (const it of s.items || []) {
      if (!(+it.level) || +it.level > k.level || /^spellcasting$|^pact magic$/i.test(bare(it.name)) || rep(it.name)) continue;
      if (cols.has(bare(it.name.replace(/\s*\(.*\)\s*$/, '')))) continue;
      const tag = { levelFrom: k.cls, levelIndex: levelIndexFor(c, k.cls, +it.level, levelIndex), origin: e.type };
      const later = entries.flatMap((x) => (x.sections || []).flatMap((ss) => ss.items || [])).filter((x) => x !== it);
      const sp = specialTracker(have(), it.name.replace(/\s*\(.*\)\s*$/, ''), it.text, later, tag);
      if (sp) { out.push(sp); continue; }
      if (recordedDice(it.name, it.text) || wardFromText(it.text)) continue;   // has its own kind already
      const t = usesTracker(have(), it.name.replace(/\s*\(.*\)\s*$/, ''), it.text, tag);
      if (t) out.push(t);
    }
  }
  return out;
}
/** The index in c.levels at which a class reached a level (so a level down removes what that level brought). */
function levelIndexFor(c, cls, lv, fallback) {
  let n = 0;
  for (let i = 0; i < (c.levels || []).length; i++) if (c.levels[i].cls === cls && ++n === lv) return i;
  return fallback;
}

/** Reset changes from later features (Font of Inspiration, Advanced Artifice), as { trackerKey: { level, reset } }. */
export function resetChanges(c, lib, d, trackers) {
  const out = {};
  for (const k of d.classes) {
    const entries = [resolve(c, lib, 'class', k.cls).entry, k.subclass ? resolve(c, lib, 'subclass', k.subclass).entry : null].filter(Boolean);
    for (const e of entries) for (const s of e.sections || []) for (const it of s.items || []) {
      if (!(+it.level)) continue;
      const ch = resetChange(it.text);
      if (!ch) continue;
      const t = trackers.find((x) => bare(x.label).startsWith(bare(ch.target)) || bare(ch.target).startsWith(bare(x.label)));
      if (t) out[t.key] = { cls: k.cls, level: +it.level, reset: ch.reset };
    }
  }
  return out;
}

/* ---------- what a class gives at its first level ---------- */

const splitList = (t) => String(t || '').split(/,\s*(?:and\s+|or\s+)?|\s+and\s+/).map((x) => x.trim()).filter(Boolean);
/** "Light, Medium, and Heavy armor and Shields" -> ["Light armor", "Medium armor", "Heavy armor", "Shields"]. */
export function armorList(t) {
  if (!t || /^none$/i.test(t.trim())) return [];
  return splitList(String(t).replace(/\barmor\b/gi, '')).map((x) => (/shield/i.test(x) ? 'Shields' : `${cap1(x)} armor`));
}
/** "Simple and Martial weapons" -> ["Simple weapons", "Martial weapons"]; longer phrases are kept whole. */
export function weaponList(t) {
  if (!t || /^none$/i.test(t.trim())) return [];
  const m = /^(\w+) and (\w+) weapons$/i.exec(t.trim());
  if (m) return [`${cap1(m[1])} weapons`, `${cap1(m[2])} weapons`];
  return String(t).split(/\s+and\s+(?=[A-Z][a-z]+ weapons)/).map((x) => x.trim()).filter(Boolean);
}
const cap1 = (x) => x.charAt(0).toUpperCase() + x.slice(1);

/**
 * What a class's first level gives: as the character's first class, everything in its Core Traits (fields);
 * as a multiclass, only what its "As a Multiclass Character" text lists. Returns { armor, weapons, tools, pending }.
 */
export function classTraits(entry, multiclass) {
  const f = entry?.fields || {}, cls = entry?.name || '';
  const out = { armor: [], weapons: [], tools: [], pending: [] };
  const skillList = () => { const t = f['Skill Proficiencies'] || ''; const l = Object.keys(SKILLS).filter((s) => new RegExp('\\b' + s + '\\b', 'i').test(t)); return l.length ? l : Object.keys(SKILLS); };
  const toolPart = (part) => {
    const ch = /(?:choose\s+)?(one|two|three|\d+)\s+(?:type of |kind of |kinds of |different )?([A-Z][A-Za-z’' ]+?)(?:\s+of your choice)?$/i.exec(part.trim());
    if (/choose|of your choice|^one type/i.test(part) && ch) out.pending.push({ kind: 'tools', title: `${cls}: ${ch[1]} ${ch[2]}`, feature: multiclass ? 'Multiclassing' : 'Tool Proficiencies', text: part, count: num(ch[1]) || 1, what: ch[2] });
    else if (!/^none$/i.test(part.trim())) out.tools.push(part.trim().replace(/^proficiency with\s+/i, ''));
  };
  if (!multiclass) {
    out.armor = armorList(f['Armor Training']);
    out.weapons = weaponList(f['Weapon Proficiencies']);
    const tp = f['Tool Proficiencies'] || '';
    if (tp && !/^none$/i.test(tp)) (/^choose/i.test(tp) ? [tp] : tp.split(/,\s*(?:and\s+)?/)).forEach(toolPart);
    return out;
  }
  const m = /As a Multiclass [^\n]*\n([^\n]+)/.exec(entry?.text || entry?.raw || '');
  const line = m ? m[1] : '';
  const body = line.includes(':') ? line.slice(line.indexOf(':') + 1) : '';
  for (const raw of body.replace(/\.$/, '').split(/,\s*(?:and\s+)?|\s+and\s+(?=proficiency|training)/)) {
    const part = raw.trim();
    let x;
    if (!part || /hit point die/i.test(part)) continue;
    if ((x = /^training with (.+)$/i.exec(part))) out.armor.push(...armorList(x[1]));
    else if ((x = /^proficiency in (\w+) skills? of your choice(?: from the .+ skill list)?/i.exec(part))) out.pending.push({ kind: 'skills', title: `${cls} (multiclass): ${num(x[1]) || 1} skill`, feature: 'Multiclassing', text: line, count: num(x[1]) || 1, from: /skill list/i.test(part) ? skillList() : Object.keys(SKILLS) });
    else if ((x = /^proficiency with (.+ weapons?)$/i.exec(part))) out.weapons.push(...weaponList(x[1]));
    else if ((x = /^proficiency with (.+)$/i.exec(part))) toolPart(x[1]);
  }
  return out;
}

/* ---------- what a new level asks for ---------- */

const CHOICE_COLUMN = /(mastery|invocation|known|options)/i;
const SPELL_COLUMN = /^(cantrips( known)?|prepared spells|spells known)$/i;
const NOT_TRACKER = /^(magic items|rage damage|sneak attack|martial arts|unarmored movement|bardic die|slot level|spell slots)$/i;

/** The choices a level gives. `before` and `after` are derived sheets around the level. */
/**
 * Skill proficiency a class or subclass feature lets you choose: "proficiency in one of the following skills of your
 * choice: Animal Handling, Nature, or Survival", "two skills of your choice from the following list: …", "one skill of
 * your choice from the skills available to Fighters at level 1", "the Arcana skill or one skill of your choice from …".
 * Returns [{ count, from, sentence }] (none for choices made each time, or the DM's).
 */
export function skillChoices(text, classSkills = () => null) {
  const out = [];
  for (const s of String(text || '').split(/(?<=[.!?])\s+|\n/)) {
    if (!/proficien/i.test(s) || !/of your choice/i.test(s) || /DM[’']s choice/i.test(s) || /expertise/i.test(s)) continue;
    if (/^\s*(whenever|each time|when you|while)/i.test(s)) continue;
    // Only if you already have a skill ("you instead gain…", "or if you already have it"): not a free choice.
    if (/\binstead\b|if you already have/i.test(s)) continue;
    const m = /\b(one|two|three|another)\s+(?:other\s+)?(?:of the following\s+|of these\s+)?skills?\b/i.exec(s);
    if (!m) continue;
    const after = s.slice(m.index);
    const listed = /:\s*(.+)$/.exec(after);
    let from = listed ? Object.keys(SKILLS).filter((k) => new RegExp('\\b' + k + '\\b', 'i').test(listed[1])) : [];
    if (!from.length) {
      const cm = /skills? available to (\w+?)s? at level 1|skill list available to (\w+?)s? at level 1|from the (\w+?)[’']s? skill list/i.exec(after);
      from = (cm && classSkills(cm[1] || cm[2] || cm[3])) || Object.keys(SKILLS);
    }
    // "the Arcana skill or one skill of your choice", "the Performance skill, or if you already have it, …"
    const named = /proficiency in the ([A-Z][a-z]+(?: [A-Z][a-z]+)?) skill/.exec(s.slice(0, m.index));
    if (named && SKILLS[named[1]] && !from.includes(named[1])) from = [named[1], ...from];
    out.push({ count: num(m[1]) || 1, from, sentence: s.trim() });
  }
  return out;
}

/**
 * Sentences that look like a choice made once (when you gain the feature) that the sheet couldn't read into a
 * question: flagged for the player to check against the text. Not choices made each time you use something, nor
 * targets ("a creature of your choice").
 */
export function unreadChoices(text) {
  const out = [];
  for (const s of String(text || '').split(/(?<=[.!?])\s+|\n/)) {
    if (!/\bof your choice\b|^\s*(?:additionally,\s*|in addition,\s*)?choose (?:one|two|three|a|an)\b/i.test(s)) continue;
    if (/\byou can\b|choose a number|look like|\bchoose to\b|\beach time\b|\bwhenever\b|when you use|until you|finish(?:es)? a (?:short|long) rest|\bwithin\b|e\.g\.|appearance|\bsquare\b/i.test(s)) continue;
    if (/^\s*(?:when(?:ever)?|each time|as (?:a|an|part of)|while|if|once|until|after|before|on your turn|you can|as a bonus action|as a magic action|as an action|as a reaction)\b/i.test(s)) continue;
    if (/\b(creature|creatures|target|targets|ally|allies|enemy|enemies|point within|space|object|willing|you can see|that you can)\b/i.test(s)) continue;
    if (/\b(?:when|whenever|each time)\b[^,]*,/i.test(s) && /\b(?:when|whenever|each time)\b/i.test(s.split(',')[0])) continue;
    out.push(s.trim());
  }
  return out;
}

/**
 * Sentences that "check your choice" would otherwise ask about, read where their wording is one of the common shapes
 * in the 2024 books, so each class, subclass and feat with them is asked properly without being handled one by one:
 * - a list in the sentence: "Choose one of the following damage types: Acid, Cold, Fire, Lightning, or Thunder",
 *   "two of the following damage types of your choice: …", "one of the eight schools of magic: …" → a choice of those;
 * - "You know Thieves' Cant and one other language of your choice" → a language pick.
 * Returns { picks: [pending without id/base], rest: [sentences still to check] }.
 */
export function listedChoices(name, sentences) {
  const picks = [], rest = [];
  for (const s of sentences || []) {
    const m = /\b(one|two|three|four|\d+) of the (?:following|\w+) ([a-z][a-z ]*?)(?: of your choice)?:\s*([^.]+?)\.?$/i.exec(s)
      || /\bchoose (a|an|one|two|three) ([a-z][a-z ]*?):\s*([^.]+?)\.?$/i.exec(s);   // "Choose a damage type: Acid, Cold, Fire, or Lightning."

    if (m) {
      const items = m[3].split(/,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+/).map((x) => x.trim()).filter(Boolean);
      if (items.length >= 2 && items.every((x) => /^[A-Z][\w’' -]{1,30}$/.test(x))) {
        const n = num(m[1]) || 1, what = m[2].trim().replace(/s?$/, n > 1 ? 's' : '');
        picks.push({ kind: 'choice', title: `${name}: choose ${n} ${n > 1 ? what : what.replace(/(ies)$/, 'y').replace(/s$/, '')}`, feature: name, count: n, what, options: items.map((x) => ({ name: x, text: '' })), optionsFeature: null, text: s });
        continue;
      }
    }
    // "use the mastery property of one kind of Simple or Martial weapon of your choice" (Martial Training, Catastrophic Power)
    const ms = /mastery propert(?:y|ies) of (one|two|three|\d+) (?:kinds? of )?(?:Simple or Martial |Simple |Martial |melee )?weapons?/i.exec(s);
    if (ms) { const n = num(ms[1]) || 1; picks.push({ kind: 'choice', title: `${name}: Weapon Mastery (${n} kind${n > 1 ? 's' : ''} of weapon)`, feature: `Weapon Mastery (${name})`, count: n, what: 'weapon mastery', options: null, optionsFeature: null }); continue; }
    const lg = /\b(?:and|plus) (one|two|three) (?:other|additional|more|extra) languages? of your choice/i.exec(s) || /\b(?:learn|know|gain) (one|two|three) (?:other |additional |extra )?languages? of your choice/i.exec(s);
    if (lg) { const n = num(lg[1]) || 1; picks.push({ kind: 'languages', title: `${name}: choose ${n} language${n > 1 ? 's' : ''}`, feature: name, count: n }); continue; }
    rest.push(s);
  }
  return { picks, rest };
}
/** The pending for a feature's unread sentences: the shapes listedChoices reads, then one "check your choice" for the rest. */
export function unreadPending(base, name, text, sentences) {
  const { picks, rest } = listedChoices(name, sentences);
  return [...picks.map((x) => ({ ...base, text, ...x })), ...(rest.length ? [{ ...base, kind: 'confirm', title: `${name}: check your choice`, feature: name, text, sentences: rest }] : [])];
}

/** A Fighting Style that names its own options ("Choose one of the following options. … Dueling … Two-Weapon
    Fighting", as College of Swords does): only those, matched to the Fighting Style feats in the database. */
export function fightingStyleOnly(lib, text) {
  if (!/choose one of the following(?: options)?/i.test(text || '')) return {};
  const fs = (lib?.all?.('feat') || []).filter((e) => /fighting style/i.test(e.fields?.Category || ''));
  const after = String(text).split(/choose one of the following(?: options)?[^\n]*\n/i)[1] || '';
  const only = [...new Set(after.split('\n').map((l) => l.trim().replace(/[.:]$/, '')).map((l) => fs.find((e) => fold(e.name) === fold(l))?.name).filter(Boolean))];
  return only.length ? { only } : {};
}

export function choicesForLevel(c, lib, i, before, after) {
  const cls = c.levels[i].cls, lvl = classLevelAt(c, i);
  const ce = resolve(c, lib, 'class', cls).entry;
  const subName = (c.subclasses || {})[cls];
  const se = subName ? resolve(c, lib, 'subclass', subName).entry : null;
  const out = [];
  const base = { levelIndex: i, cls, classLevel: lvl };
  const has = (kind, extra = () => true) => out.some((p) => p.kind === kind && extra(p));
  const feats = levelFeatures(c, lib, i);

  // A class whose subclass feature isn't called "… Subclass" (Sojourner's Impulse): ask at the level its subclasses start.
  if (!subName && ce && !(ce.sections || []).some((s) => (s.items || []).some((it) => / subclass$/i.test(bare(it.name))))) {
    const subs = (lib.subclassesOf ? lib.subclassesOf(cls) : []) || [];
    const lows = subs.map((s) => Math.min(...(s.sections || []).flatMap((x) => x.items || []).map((it) => +it.level).filter((x) => x > 0))).filter(Number.isFinite);
    const at = lows.length ? Math.min(...lows) : null;
    if (at && lvl === at) {
      const f = feats.find((x) => x.kind === 'class' && /grants? you (?:features|a feature) at/i.test(x.text || '')) || null;
      out.push({ ...base, kind: 'subclass', title: `Choose your ${cls} ${f ? (/(\w+)$/.exec(f.name.replace(/[’']s\b/g, '')) || [])[1] || 'subclass' : 'subclass'}`.replace(/ (\w+)$/, (m0, w) => ' ' + w.toLowerCase()), feature: f ? f.name : `${cls} Subclass`, text: f ? f.text : '' });
    }
  }
  for (const f of feats) {
    const n = bare(f.name);
    if (/ subclass$/.test(n) && f.kind === 'class') {
      if (!subName) out.push({ ...base, kind: 'subclass', title: `Choose your ${cls} subclass`, feature: f.name, text: f.text });
    } else if (n === 'ability score improvement') {
      out.push({ ...base, kind: 'feat', title: 'Ability Score Improvement or a feat', feature: f.name, text: f.text, suggest: 'Ability Score Improvement', categories: ['General Feat', 'Origin Feat'] });
    } else if (n === 'epic boon') {
      out.push({ ...base, kind: 'feat', title: 'Epic Boon or a feat', feature: f.name, text: f.text, categories: ['Epic Boon Feat', 'General Feat', 'Origin Feat'] });
    } else if (n === 'fighting style' || /fighting style feat/i.test(f.text) && /gain (?:a|another) fighting style feat/i.test(f.text)) {
      out.push({ ...base, kind: 'feat', title: 'Fighting Style', feature: f.name, text: f.text, categories: ['Fighting Style Feat'], ...fightingStyleOnly(lib, f.text) });
    } else if (n === 'expertise' || /^you gain expertise in/i.test(f.text)) {
      const m = /expertise in\s+(\w+)/i.exec(f.text);
      out.push({ ...base, kind: 'expertise', title: 'Expertise', feature: f.name, text: f.text, count: num(m?.[1]) || 2 });
    } else if (/mastery properties of (\w+) kinds? of/i.test(f.text)) {
      const k = num(/mastery properties of (\w+) kinds? of/i.exec(f.text)[1]) || 1;
      out.push({ ...base, kind: 'choice', title: `${f.name}: choose ${k} kinds of weapon`, feature: f.name, text: f.text, count: k, what: 'weapon mastery', options: masteryOptions(lib), optionsFeature: null });
    } else if (bookPick(f.text)) {
      const bp = bookPick(f.text), what = bp.school || bp.lists[0];
      out.push({ ...base, kind: 'spellpick', title: `${f.name}: ${bp.count} ${what} spell${bp.count > 1 ? 's' : ''} for your spellbook (level ${bp.level} or lower)`, feature: f.name, text: f.text, ...bp });
    } else {
      let ch = readChoice(ownText(f.text));
      // "You have dedicated yourself to one of the following sacred roles of your choice." (Primal Order, Divine Order)
      const role = !ch && /\bone of the following ([a-z][a-z ]{1,30}?) of your choice/i.exec(f.text);
      const roleSentence = role ? f.text.slice(Math.max(f.text.lastIndexOf('.', role.index), f.text.lastIndexOf('\n', role.index)) + 1, role.index) : '';
      if (role && !/(whenever|each time|when you|while)/i.test(roleSentence) && inlineOptions(f.text)) ch = { count: 1, what: 'following ' + role[1] };
      const lc = !ch && !role ? listChoice(f.text) : null;
      if (lc) { out.push({ ...base, kind: 'choice', title: `${f.name}: choose a ${lc.what}`, feature: f.name, text: f.text, count: 1, what: lc.what, options: lc.options, optionsFeature: f.name }); continue; }
      const sp = ch && spellPick(f.text, ch, cls);
      if (sp) out.push({ ...base, kind: 'spellpick', title: `${f.name}: choose ${sp.count} ${sp.level === 0 ? 'cantrip' : 'spell'}${sp.count > 1 ? 's' : ''}`, feature: f.name, text: f.text, ...sp });
      else if (sectionChoice(ch, f.name)) {
        // "You learn two languages of your choice": that section's picker, and they go into that section.
        out.push({ ...base, ...sectionChoice(ch, f.name), feature: f.name, text: f.text });
      } else if (ch && /^spirits?$/i.test(ch.what) && fold(cls) === fold(SPIRIT_CLASS)) {
        // A Sojourner's Harmonic Spirits: picked from the spirits (they go on the Harmonic Spirits card).
        out.push({ ...base, kind: 'spirits', title: `${f.name}: choose ${ch.count} spirit${ch.count > 1 ? 's' : ''}`, feature: f.name, text: f.text, count: ch.count });
      } else if (ch) {
        const inline = /following/i.test(ch.what) ? inlineOptions(f.text) : null;
        const opts = inline ? { options: inline, feature: f.name } : optionsFor(f.kind === 'subclass' ? se : ce, ch.what, f.name) || optionsFor(f.kind === 'subclass' ? ce : se, ch.what) || libOptions(lib, ch.what, cls);
        out.push({ ...base, kind: 'choice', title: role ? `${f.name}: choose one of the ${role[1]}` : `${f.name}: choose ${ch.count} ${ch.what}`, feature: f.name, text: f.text, count: ch.count, what: ch.what, options: opts?.options || null, optionsFeature: opts?.feature || null });
      }
    }
  }

  // More of something at this level, promised in the text of a feature taken earlier.
  const owned = [...(ce?.sections || []).flatMap((s) => s.items || []).filter((it) => +it.level && +it.level < lvl).map((it) => ({ it, entry: ce })),
    ...(se?.sections || []).flatMap((s) => s.items || []).filter((it) => +it.level && +it.level < lvl).map((it) => ({ it, entry: se }))];
  for (const { it, entry } of owned) {
    // "Each time your proficiency bonus increases, you learn an additional language of your choice." (Song of the Spirits)
    if (after.pb > before.pb && /each time your proficiency bonus increases, you (?:learn|gain) (?:an additional|one|another) language/i.test(it.text || '') && !has('languages'))
      out.push({ ...base, kind: 'languages', title: `${it.name}: choose 1 language`, feature: it.name, text: it.text, count: 1 });
    for (const x of laterChoices(ownText(it.text), lvl)) {
      if (x.kind === 'expertise') { if (!has('expertise')) out.push({ ...base, kind: 'expertise', title: 'Expertise', feature: it.name, text: it.text, count: x.count }); continue; }
      if (has('choice', (p) => fold(p.what) === fold(x.what))) continue;
      const sc = sectionChoice(x, it.name);
      if (sc) { if (!has(sc.kind, (p) => p.feature === it.name)) out.push({ ...base, ...sc, title: `${it.name}: ${sc.title.split(': ')[1].replace(/^choose /, '')} more`, feature: it.name, text: it.text }); continue; }
      const opts = optionsFor(entry, x.what, it.name) || libOptions(lib, x.what, cls);
      out.push({ ...base, kind: 'choice', title: `${it.name}: ${x.count} more ${x.what}`, feature: it.name, text: it.text, count: x.count, what: x.what, options: opts?.options || null, optionsFeature: opts?.feature || null });
    }
  }

  // Columns that grow: new spells, and counted choices (Weapon Mastery, Eldritch Invocations, Plans Known).
  const bc = before.columns[cls] || {}, ac = after.columns[cls] || {};
  const diff = (h) => (parseInt(ac[h], 10) || 0) - (parseInt(bc[h], 10) || 0);
  const spells = {};
  for (const h of Object.keys(ac)) {
    const d = diff(h);
    if (d <= 0) continue;
    if (SPELL_COLUMN.test(h)) { spells[/cantrip/i.test(h) ? 'cantrips' : 'prepared'] = d; continue; }
    if (/^spirits$/i.test(h) && fold(cls) === fold(SPIRIT_CLASS)) {   // a Sojourner's Spirits column grows
      const ex = out.find((p) => p.kind === 'spirits');
      if (ex) ex.count = Math.max(ex.count, d);
      else { const it = (ce?.sections || []).flatMap((s) => s.items || []).find((x) => /harmonic spirits/i.test(x.name)); out.push({ ...base, kind: 'spirits', title: `Harmonic Spirits: ${d} more spirit${d > 1 ? 's' : ''}`, feature: it ? it.name : 'Harmonic Spirits', text: it ? it.text : '', count: d }); }
      continue;
    }
    if (!CHOICE_COLUMN.test(h)) continue;
    const word = fold(h).split(/\s+/)[0];
    const existing = out.find((p) => p.kind === 'choice' && (fold(p.feature).includes(word) || fold(p.what || '').includes(word)));
    if (existing) { existing.count = Math.max(existing.count, d); existing.title = `${existing.feature}: choose ${existing.count} ${existing.what === 'weapon mastery' ? 'kinds of weapon' : existing.what}`; continue; }
    const it = (ce?.sections || []).flatMap((s) => s.items || []).find((x) => fold(x.name).includes(word) || fold(h).includes(fold(x.name)));
    const opts = optionsFor(ce, h) || optionsFor(se, h) || libOptions(lib, h, cls);
    const isNew = feats.some((f) => fold(f.name).includes(word));
    out.push({ ...base, kind: 'choice', title: isNew ? `${h}: choose ${d}` : `${h}: ${d} more`, feature: it ? it.name : h, text: it ? it.text : '', count: d, what: h, options: opts?.options || (/mastery/i.test(h) ? masteryOptions(lib) : null), optionsFeature: opts?.feature || null });
  }
  if (spells.cantrips || spells.prepared) {
    const parts = [spells.cantrips ? `${spells.cantrips} cantrip${spells.cantrips > 1 ? 's' : ''}` : '', spells.prepared ? `${spells.prepared} spell${spells.prepared > 1 ? 's' : ''}` : ''].filter(Boolean);
    out.push({ ...base, kind: 'spells', title: `${cls} spells: ${parts.join(' and ')} more`, feature: 'Spellcasting', text: '', spells });
  }

  // Skills for the very first level of a character.
  if (i === 0) {
    const txt = ce?.fields?.['Skill Proficiencies'] || ce?.fields?.Skills || '';
    // "Choose 2: Athletics, Intimidation, …", "Choose any 3 skills", "Choose three from …".
    const m = /choose\s+(any\s+)?(\w+)\s*:?\s*(?:skills?\b)?\s*(?:from\s+)?(.*)$/i.exec(txt);
    if (m) {
      const named = Object.keys(SKILLS).filter((s) => new RegExp('\\b' + s + '\\b', 'i').test(m[3]));
      const anyOf = m[1] || !named.length ? Object.keys(SKILLS) : named;
      const n = num(m[2]) || 2;
      out.push({ ...base, kind: 'skills', title: `${cls} skill proficiencies: choose ${n}`, feature: 'Skill Proficiencies', text: txt, count: n, from: anyOf });
    }
  }
  // Skills a feature at this level lets you choose (subclass and class features; a feature with options to pick
  // from asks inside its option instead).
  const classSkills = (name) => {
    const e = resolve(c, lib, 'class', String(name).replace(/s$/, '')).entry || resolve(c, lib, 'class', name).entry;
    const t = e?.fields?.['Skill Proficiencies'] || e?.fields?.Skills || '';
    const l = Object.keys(SKILLS).filter((k) => new RegExp('\\b' + k + '\\b', 'i').test(t));
    return l.length ? l : null;
  };
  for (const f of feats) {
    if (inlineOptions(f.text)) continue;
    if (out.some((p) => p.kind === 'skills' && p.feature === f.name)) continue;
    for (const sc of skillChoices(f.text, classSkills)) {
      out.push({ ...base, kind: 'skills', featureSkill: true, title: `${f.name}: ${sc.count} skill${sc.count > 1 ? 's' : ''}`, feature: f.name, text: f.text, count: sc.count, from: sc.from });
    }
  }
  // Expertise in one skill from a list, or one you're proficient in (Scholar, Deft Explorer).
  for (const f of feats) {
    if (out.some((p) => p.feature === f.name) || !/expertise/i.test(f.text || '')) continue;
    const m = /choose (one|two) (?:of the following skills in which you have proficiency|of your skill proficiencies (?:with which|in which) you lack Expertise)(?::\s*([^.]+))?/i.exec(f.text || '');
    if (!m) continue;
    const from = m[2] ? Object.keys(SKILLS).filter((k) => new RegExp('\\b' + k + '\\b', 'i').test(m[2])) : null;
    out.push({ ...base, kind: 'expertise', title: `${f.name}: Expertise`, feature: f.name, text: f.text, count: num(m[1]) || 1, ...(from?.length ? { from } : {}) });
  }
  // A free spell for the book at each new level of spell slots, from a feature gained at an earlier level of this class
  // (not the level it's gained: its own first picks cover that).
  const newTop = tableSlots(ce, lvl).length, oldTop = lvl > 1 ? tableSlots(ce, lvl - 1).length : 0;
  if (newTop > oldTop && oldTop > 0) {
    for (const f of [...featuresUpTo(ce, lvl - 1), ...featuresUpTo(se, lvl - 1)]) {
      const bp = bookPickLater(f.text); if (!bp) continue;
      const what = bp.school || bp.lists[0];
      out.push({ ...base, kind: 'spellpick', title: `${f.name}: ${bp.count} free ${what} spell for your spellbook (level ${newTop} or lower)`, feature: f.name, text: f.text, ...bp, level: newTop, later: true });
    }
  }
  // A choice the sheet couldn't read: asked to check, rather than left out without a word.
  for (const f of feats) {
    if (out.some((p) => p.feature === f.name)) continue;
    if (/ subclass$/.test(bare(f.name)) || /^(ability score improvement|epic boon|fighting style|expertise|spellcasting|pact magic)$/.test(bare(f.name))) continue;
    const unread = unreadChoices(ownText(f.text));   // not an options list printed inside it (Eldritch Master's invocations)
    if (unread.length) out.push(...unreadPending(base, f.name, f.text, unread));
  }
  return out.map((p) => ({ id: newId(), ...p }));
}

/**
 * Languages, skills or tools that were typed into a choice's notes (before the sheet asked with the right picker)
 * move into their sections. Only notes for a feature whose text is a languages/skills/tools choice are touched.
 */
export function moveNotedChoices(c, lib) {
  const fs = c.custom?.features || [];
  const moved = [];
  let next = null;
  for (const f of fs) {
    const m = /^(.+) \(level (\d+) (.+)\)$/.exec(f.name || '');
    if (!m || f.group !== m[1]) continue;
    const ce = resolve(c, lib, 'class', m[3]).entry, se = c.subclasses?.[m[3]] ? resolve(c, lib, 'subclass', c.subclasses[m[3]]).entry : null;
    const it = [ce, se].flatMap((e) => (e?.sections || []).flatMap((x) => x.items || [])).find((x) => fold(x.name) === fold(m[1]));
    if (!it) continue;
    const sc = String(it.text || '').split('\n').map((l) => sectionChoice(readChoice(l), it.name)).find(Boolean);
    if (!sc) continue;
    const words = String(f.text || '').split(/\s*(?:,|;|\n|\band\b|&)\s*/).map((x) => x.replace(/[.]+$/, '').trim()).filter(Boolean);
    if (!words.length || words.some((x) => x.split(/\s+/).length > 4)) continue;   // looks like prose, not a list: leave it
    next = next || JSON.parse(JSON.stringify(c));
    next.proficiencies = next.proficiencies || {};
    if (sc.kind === 'languages') {
      const have = new Set((next.proficiencies.languages || []).map(fold));
      next.proficiencies.languages = [...(next.proficiencies.languages || []), ...words.map((x) => x.replace(/\b\w/g, (ch) => ch.toUpperCase())).filter((x) => !have.has(fold(x)))];
    } else if (sc.kind === 'skills') {
      const sk = words.map((x) => Object.keys(SKILLS).find((k) => fold(k) === fold(x)));
      if (sk.some((x) => !x)) { continue; }
      next.proficiencies.skills = { ...(next.proficiencies.skills || {}) };
      for (const k of sk) next.proficiencies.skills[k] = Math.max(1, next.proficiencies.skills[k] || 0);
    } else if (sc.kind === 'tools') addProficiencies(next, { tools: words });
    next.custom.features = next.custom.features.filter((x) => !(x.name === f.name && x.text === f.text));
    moved.push({ feature: m[1], kind: sc.kind, items: words });
  }
  return { character: next || c, moved };
}

/**
 * A column that counts things you choose, not uses you spend: the class text says so ("you gain additional spirits of
 * your choice, as shown in the Spirits column"). Never a tracker.
 */
export function choiceColumnText(items, h) {
  const w = bare(h).replace(/s$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b(?:gain|learn|choose|know)\\s+(?:an?\\s+)?(?:additional|more|new|another)\\s+${w}s?\\b[^.]*?\\bof your choice\\b[^.]*?\\bcolumn\\b`, 'i');
  return (items || []).some((x) => re.test(String(x.text || '').replace(/\s+/g, ' ')));
}

/** Trackers for counted class columns the character doesn't track yet (Rages, Second Wind, Wild Shape...). */
export function columnTrackers(c, lib, d, levelIndex = null) {
  const out = [];
  for (const k of d.classes) {
    const ce = resolve(c, lib, 'class', k.cls).entry;
    const items = (ce?.sections || []).flatMap((s) => s.items || []);
    for (const [h, v] of Object.entries(d.columns[k.cls] || {})) {
      if (!/^\d+$/.test(String(v).trim()) || SPELL_COLUMN.test(h) || CHOICE_COLUMN.test(h) || NOT_TRACKER.test(h.trim()) || choiceColumnText(items, h)) continue;
      const word = bare(h).replace(/s$/, '');
      if ((c.trackers || []).some((t) => (t.column && t.column.cls === k.cls && t.column.name === h) || bare(t.label).startsWith(word))) continue;
      const it = items.find((x) => bare(x.name) === bare(h) || bare(x.name) === word) || items.find((x) => new RegExp('\\b' + h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(x.text || ''));
      const txt = it?.text || '';
      const reset = /regain one (?:of (?:its|your|their) )?expended uses? when you finish a short rest/i.test(txt) ? 'short1'
        : /short or long rest|finish a short rest/i.test(txt) ? 'short' : 'long';
      out.push({ key: 'col:' + fold(k.cls) + ':' + fold(h), label: h, type: +v > 12 ? 'pool' : 'boxes', max: 0, maxFormula: null, column: { cls: k.cls, name: h },
        reset, minLevel: null, maxLevel: null, levelFrom: k.cls, category: null, levelIndex, auto: true });
    }
  }
  return out;
}

const ABW = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
/**
 * A table of dice inside a feature's text (Psi Warrior "Energy Dice", Couatl Herald "Mercy Dice"):
 *   Fighter Level	Die Size	Number
 *   3	D6	4 …
 * { label, rows: [[level, 'd6', 4]…] } or null. The label is the dice the text calls "your … Dice".
 */
export function diceTable(text) {
  const t = String(text || '');
  const lines = t.split('\n');
  const h = lines.findIndex((x) => /^\s*[A-Z][a-z]+ Level\s*\t\s*Die(?: Size)?\s*\t\s*(?:Number|Dice)/i.test(x) || /^\s*[A-Z][a-z]+ Level\s*\t\s*(?:Number|Dice)\s*\t\s*Die(?: Size)?/i.test(x));
  if (h < 0) return null;
  const dieFirst = /Die(?: Size)?\s*\t\s*(?:Number|Dice)/i.test(lines[h]);
  const rows = [];
  for (const x of lines.slice(h + 1)) {
    const c = x.split('\t').map((s) => s.trim());
    if (c.length < 3 || !/^\d+$/.test(c[0])) break;
    const die = (dieFirst ? c[1] : c[2]).toLowerCase(), n = +(dieFirst ? c[2] : c[1]);
    if (!/^d\d+$/.test(die) || !n) break;
    rows.push([+c[0], die, n]);
  }
  if (!rows.length) return null;
  const own = /\b(?:your|called|special dice called) ([A-Z][A-Za-z’' ]*? Dice)\b/.exec(t);
  const title = (lines[h - 1] || '').trim();
  const label = own ? own[1].trim() : /Dice$/.test(title) ? title : null;
  return label ? { label, rows } : null;
}
/** The die a feature's own dice table gives at a level: 'd8' or null. */
export function diceTableDie(text, level) {
  const dt = diceTable(text); if (!dt) return null;
  let die = null; for (const [lv, d] of dt.rows) if (level >= lv) die = d;
  return die;
}
const titleCase = (s) => String(s).replace(/\b[a-z]/g, (x) => x.toUpperCase());
/**
 * A pool a feature gives you, other than "You have four … Dice": { label, maxFormula, type, reset } or null.
 *  - a dice table (above);
 *  - "You have a pool of Divine Points equal to 1 + your Wisdom modifier (minimum of 1 point)";
 *  - "You have a pool of d6s … The number of dice in the pool equals 1 plus your Warlock level";
 *  - "you gain a number of soul fragments equal to your Wisdom modifier (minimum of one fragment)", rising
 *    "when you reach Ranger levels 13 (Wisdom modifier plus one soul fragment) and 17 (… plus two …)".
 */
export function poolFromText(name, text) {
  const t = String(text || '').replace(/’/g, "'");
  const flat = t.replace(/\s+/g, ' ');
  const reset = /regain one of (?:your|its|their) expended [^.]*? when you finish a Short Rest/i.test(flat) ? 'short1'
    : /(?:regains?|replenish\w*)[^.]*?(?:Short or Long Rest|finish a Short Rest)/i.test(flat) ? 'short' : 'long';
  const dt = diceTable(text);
  if (dt) {
    const steps = [...dt.rows].sort((a, b) => b[0] - a[0]);
    const formula = steps.map(([lv, , n]) => `LVL>=${lv}?${n}:`).join('') + '0';
    return { label: dt.label, maxFormula: formula, type: Math.max(...dt.rows.map((r) => r[2])) > 12 ? 'pool' : 'boxes', reset, minLevel: dt.rows[0][0] };
  }
  const amount = (s) => {
    let m;
    if ((m = /^(?:1|one) (?:\+|plus) your (\w+) modifier/i.exec(s)) && ABW[m[1].toLowerCase()]) return `MAX(1, 1+${ABW[m[1].toLowerCase()]})`;
    if ((m = /^your (\w+) modifier(?: plus half your \w+ level)?/i.exec(s)) && ABW[m[1].toLowerCase()]) return /plus half/i.test(m[0]) ? `MAX(1, ${ABW[m[1].toLowerCase()]}+FLOOR(LVL/2))` : `MAX(1, ${ABW[m[1].toLowerCase()]})`;
    if ((m = /^(?:1|one) (?:\+|plus) your (?:\w+ )?level/i.exec(s))) return '1+LVL';
    if ((m = /^your (?:\w+ )?level\b/i.exec(s))) return 'LVL';
    if ((m = /^your Proficiency Bonus/i.exec(s))) return 'PROF';
    return null;
  };
  let m, label = null, f = null;
  if ((m = /You have a pool of ([A-Z][A-Za-z' ]+?(?:Points|Dice)) equal to ([^.(]+)/.exec(flat))) { label = m[1].trim(); f = amount(m[2].trim()); }
  else if ((m = /You have a pool of (d\d+)s[^.]*\.[^.]*?number of dice in the pool equals ([^.(]+)/.exec(flat))) { label = name; f = amount(m[2].trim()); }
  else if ((m = /you gain a number of ((?:[a-z]+ )?(?:fragments|tokens|charges))\s+equal to ([^.(]+)/i.exec(flat))) {
    label = titleCase(m[1]); f = amount(m[2].trim());
    const up = [...flat.matchAll(/(\d+) \([^)]*?plus (one|two|three)\b[^)]*\)/g)].map((x) => [+x[1], { one: 1, two: 2, three: 3 }[x[2]]]).sort((a, b) => b[0] - a[0]);
    if (f && up.length) f = `${f}+(${up.map(([lv, n]) => `LVL>=${lv}?${n}:`).join('')}0)`;
  }
  if (!label || !f) return null;
  return { label, maxFormula: f, type: /LVL(?!>)/.test(f.replace(/LVL>=\d+/g, '')) ? 'pool' : 'boxes', reset, minLevel: null };
}

/**
 * Trackers read from feature text: "You have four Superiority Dice … regain all … when you finish a Short or Long Rest",
 * growing with "an additional Superiority Die when you reach Fighter levels 7 (five dice total) and 15 (six dice total)".
 */
export function textTrackers(c, lib, d, levelIndex = null) {
  const out = [];
  for (const k of d.classes) {
    const entries = [resolve(c, lib, 'class', k.cls).entry, k.subclass ? resolve(c, lib, 'subclass', k.subclass).entry : null].filter(Boolean);
    for (const e of entries) for (const s of e.sections || []) for (const it of s.items || []) {
      if (!(+it.level) || +it.level > k.level) continue;
      const m = /\b[Yy]ou have (one|two|three|four|five|six|\d+) ([A-Z][A-Za-z’' ]*?(?:Dice|Points))\b/.exec(it.text || '');
      if (!m) {
        const p = poolFromText(it.name.replace(/\s*\(.*?\)\s*$/, '').trim(), it.text);
        if (!p) continue;
        const pw = bare(p.label).replace(/(dice|points|fragments)$/, '').trim();
        if ((c.trackers || []).some((t) => bare(t.label).startsWith(pw) || (t.link && bare(t.link) === bare(it.name)))) continue;
        if (out.some((t) => t.label === p.label)) continue;
        out.push({ key: 'txt:' + fold(k.cls) + ':' + fold(p.label), label: p.label, type: p.type, max: 0, maxFormula: p.maxFormula, reset: p.reset, minLevel: null, maxLevel: null, levelFrom: k.cls, category: null, levelIndex, auto: true, link: it.name.replace(/\s*\(.*?\)\s*$/, '').trim() });
        continue;
      }
      const label = m[2].trim(), base = num(m[1]);
      if ((c.trackers || []).some((t) => bare(t.label).startsWith(bare(label).replace(/(dice|points)$/, '').trim()))) continue;
      if (out.some((t) => t.label === label)) continue;
      // Growth: "levels 7 (five dice total) and 15 (six dice total)".
      const steps = [...String(it.text).matchAll(/(\d+)\s*\((one|two|three|four|five|six|seven|eight|\d+)\s+[a-z ]*total\)/gi)].map((x) => [+x[1], num(x[2])]).sort((a, b) => b[0] - a[0]);
      const formula = steps.length ? steps.map(([lv, n]) => `LVL>=${lv}?${n}:`).join('') + base : null;
      const reset = /short or long rest|finish a short rest/i.test(it.text) ? 'short' : 'long';
      out.push({ key: 'txt:' + fold(k.cls) + ':' + fold(label), label, type: 'boxes', max: base, maxFormula: formula, reset, minLevel: null, maxLevel: null, levelFrom: k.cls, category: null, levelIndex, auto: true });
    }
  }
  return out;
}

const cap = (x) => String(x).charAt(0).toUpperCase() + String(x).slice(1).toLowerCase();

/* ---------- levelling ---------- */

/**
 * Level up in a class. hp: { method: 'avg' } or { method: 'roll', value }.
 * Returns { character, summary, features, pending, trackers } where pending are the new choices.
 */
export function levelUp(c, lib, cls, hp = { method: 'avg' }) {
  const before = derive(c, lib);
  const res = addLevel(c, lib, cls, hp);
  const next = res.character, i = next.levels.length - 1;
  const after = derive(next, lib);
  // Current HP rises with the maximum.
  if (next.play && next.play.hp !== null && next.play.hp !== undefined) next.play.hp = Math.min(after.hpMax, next.play.hp + Math.max(0, after.hpMax - before.hpMax));
  const pending = choicesForLevel(next, lib, i, before, after);
  if (classLevelAt(next, i) === 1) {
    const tr = classTraits(resolve(next, lib, 'class', cls).entry, i > 0);
    const grants = addProficiencies(next, tr);
    next.levels[i].choices = { ...(next.levels[i].choices || {}), grants };
    for (const p of tr.pending) if (!pending.some((q) => q.kind === p.kind && q.kind === 'skills')) pending.push({ id: newId(), levelIndex: i, cls, classLevel: 1, ...p });
    res.summary.grants = grants;
    // A new character's first class brings its starting equipment (a multiclass doesn't).
    if (i === 0 && equipmentText(lib, 'class', cls)) pending.push({ id: newId(), levelIndex: 0, cls, classLevel: 1, kind: 'equipment', source: 'class', title: `Class (${cls}): starting equipment`, feature: 'Starting Equipment', text: equipmentText(lib, 'class', cls) });
  }
  next.pending = [...(next.pending || []).filter((q) => !(q.build && q.kind === 'class0')), ...pending];
  const colT = columnTrackers(next, lib, after, i);
  next.trackers = [...(next.trackers || []), ...colT];
  const txtT = textTrackers(next, lib, after, i);
  next.trackers = [...next.trackers, ...txtT];
  const ftT = featureTrackers(next, lib, after, i);
  addTrackers(next, ftT);
  const rc = resetChanges(next, lib, after, next.trackers);
  for (const t of next.trackers) if (rc[t.key]) t.resetAt = rc[t.key];
  const trackers = [...colT, ...txtT, ...ftT];
  return { character: next, summary: res.summary, features: levelFeatures(next, lib, i), pending, trackers, levelIndex: i };
}

/**
 * Change a class for another (a Bard who should have been a Wizard): every level of `from` becomes `to`, and what
 * those levels brought (their choices, feats and ability increases taken at them, subclass, class spells, class
 * trackers, armour and weapon training) goes. Each level's choices for the new class are asked for again, as on a
 * level up. Kept: HP rolls, items (starting equipment too), background and species, everything from other classes.
 * Returns { character, pending, removed: [what went] }.
 */
export function changeClass(c, lib, from, to) {
  if (!from || !to || fold(from) === fold(to)) return { character: c, pending: [], removed: [] };
  const idx = (c.levels || []).map((l, i) => (l.cls === from ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return { character: c, pending: [], removed: [] };
  const next = clone(c);
  const inventory = clone(next.inventory || []), currency = clone(next.currency || {});
  const removed = [];
  const oldSub = (next.subclasses || {})[from];
  const entries = [resolve(c, lib, 'class', from).entry, oldSub ? resolve(c, lib, 'subclass', oldSub).entry : null].filter(Boolean);
  const featNames = new Set(entries.flatMap((e) => (e.sections || []).flatMap((s) => (s.items || []).map((it) => fold(String(it.name).replace(/\s*\(.*\)\s*$/, '')).trim()))));
  const mineName = (n) => n && featNames.has(fold(String(n).replace(/\s*\(.*\)\s*$/, '')).trim());
  for (const i of idx) {
    const ch = next.levels[i].choices || {};
    for (const f of (next.feats || []).filter((x) => x.levelIndex === i)) removed.push('Feat: ' + f.name);
    for (const b of (next.abilities?.bonuses || []).filter((x) => x.levelIndex === i)) removed.push(`${b.ab} +${b.value}`);
    for (const k of ch.expertise || []) removed.push('Expertise: ' + k);
    for (const k of ch.skills || []) removed.push('Skill: ' + k);
    undoLevelExtras(next, i, ch);
  }
  // Items stay: starting equipment is the player's now.
  next.inventory = inventory; next.currency = currency;
  if (oldSub) { removed.push('Subclass: ' + oldSub); delete next.subclasses[from]; }
  const fromCls = (x) => fold(x || '') === fold(from) || (oldSub && fold(x || '') === fold(oldSub));
  const keepS = (s) => !(fromCls(s.from) || fromCls(s.cls) || (s.auto === 'subclass' && fromCls(s.from)));
  for (const s of next.spells || []) if (!keepS(s)) removed.push('Spell: ' + s.name);
  next.spells = (next.spells || []).filter(keepS);
  const keepT = (t) => !(t.levelFrom === from || (t.auto && (mineName(t.link) || mineName(t.label))));
  for (const t of next.trackers || []) if (!keepT(t)) removed.push('Tracker: ' + t.label);
  next.trackers = (next.trackers || []).filter(keepT);
  if (next.custom?.features) next.custom.features = next.custom.features.filter((f) => !fromCls(f.group) && !(f.levelIndex != null && idx.includes(f.levelIndex)));
  next.pending = (next.pending || []).filter((q) => q.cls !== from && !idx.includes(q.levelIndex));
  // Training the old class gives by itself (a character from the old sheet has it without a record of where from): it
  // goes unless another class still gives it. The new class's own comes back just below.
  const first = idx[0];
  if (classLevelAt(c, first) === 1) {
    const oldTr = classTraits(entries[0], first > 0);
    const others = [...new Set(next.levels.filter((l, i) => !idx.includes(i)).map((l) => l.cls))].map((k, j) => classTraits(resolve(next, lib, 'class', k).entry, true));
    for (const k of ['armor', 'weapons', 'tools']) {
      const still = new Set(others.flatMap((t) => t[k] || []).map((x) => fold(x)));
      const drop = new Set((oldTr[k] || []).map((x) => fold(x)).filter((x) => !still.has(x)));
      if (!drop.size || !next.proficiencies?.[k]) continue;
      for (const x of next.proficiencies[k]) if (drop.has(fold(x))) removed.push('Training: ' + x);
      next.proficiencies[k] = next.proficiencies[k].filter((x) => !drop.has(fold(x)));
    }
  }
  for (const i of idx) next.levels[i] = { ...next.levels[i], cls: to, choices: {} };
  // Each changed level, in order: its choices as a level up would ask them.
  const pending = [];
  for (const i of idx) {
    const upTo = (n) => ({ ...next, levels: next.levels.slice(0, n) });
    const before = derive(upTo(i), lib), after = derive(upTo(i + 1), lib);
    const found = choicesForLevel(upTo(i + 1), lib, i, before, after);
    if (classLevelAt(next, i) === 1) {
      const tr = classTraits(resolve(next, lib, 'class', to).entry, i > 0);
      next.levels[i].choices.grants = addProficiencies(next, tr);
      for (const p of tr.pending) if (!found.some((q) => q.kind === p.kind && q.kind === 'skills')) found.push({ id: newId(), levelIndex: i, cls: to, classLevel: 1, ...p });
    }
    pending.push(...found);
  }
  next.pending = [...next.pending, ...pending];
  const d = derive(next, lib);
  addTrackers(next, [...columnTrackers(next, lib, d), ...textTrackers(next, lib, d), ...featureTrackers(next, lib, d)].filter((t) => t && !(next.trackers || []).some((x) => x.key === t.key)));
  return { character: next, pending, removed };
}

/** Add armour, weapon and tool proficiencies the character doesn't have yet; returns what was added. */
export function addProficiencies(c, tr) {
  c.proficiencies = c.proficiencies || {};
  const added = {};
  for (const k of ['armor', 'weapons', 'tools']) {
    const have = new Set((c.proficiencies[k] || []).map((x) => fold(x)));
    added[k] = (tr[k] || []).filter((x) => !have.has(fold(x)) && have.add(fold(x)));
    c.proficiencies[k] = [...(c.proficiencies[k] || []), ...added[k]];
  }
  return added;
}

/** Undo everything tagged with a level index (and that level's recorded choices) on a copy. */
function undoLevelExtras(next, i, choices = {}) {
  const keep = (x) => !x || x.levelIndex !== i;
  next.feats = (next.feats || []).filter(keep);
  next.abilities.bonuses = (next.abilities.bonuses || []).filter(keep);
  next.spells = (next.spells || []).filter(keep);
  next.trackers = (next.trackers || []).filter(keep);
  if (next.custom) next.custom.features = (next.custom.features || []).filter(keep);
  for (const s of choices.expertise || []) if ((next.proficiencies.skills || {})[s] === 2) next.proficiencies.skills[s] = 1;
  for (const s of choices.skills || []) delete next.proficiencies.skills[s];
  if ((choices.saves || []).length) next.proficiencies.saves = (next.proficiencies.saves || []).filter((x) => !choices.saves.includes(x));
  const g = { ...(choices.grants || {}) };
  g.tools = [...(g.tools || []), ...(choices.tools || [])];
  for (const k of ['armor', 'weapons', 'tools']) {
    const drop = new Set((g[k] || []).map((x) => fold(x)));
    if (drop.size) next.proficiencies[k] = (next.proficiencies[k] || []).filter((x) => !drop.has(fold(x)));
  }
  if (choices.subclass && next.subclasses[choices.subclass.cls] === choices.subclass.name) delete next.subclasses[choices.subclass.cls];
  if (next.inventory) {
    const gone = next.inventory.filter((x) => !keep(x)).map((x) => x.chargesKey).filter(Boolean);
    next.inventory = next.inventory.filter(keep);
    next.trackers = (next.trackers || []).filter((t) => !gone.includes(t.key));
  }
  if (choices.coins) next.currency = { ...(next.currency || {}), gp: Math.max(0, (+(next.currency || {}).gp || 0) - choices.coins) };
}

/** Level down: remove the last level and everything it brought (its choices, feats, ability increases, trackers). */
export function levelDown(c, lib) {
  if (!c.levels.length) return { character: c, summary: null, removed: null, undone: [] };
  const i = c.levels.length - 1, last = c.levels[i];
  const undone = [
    ...(c.feats || []).filter((f) => f.levelIndex === i).map((f) => 'Feat: ' + f.name),
    ...(c.abilities.bonuses || []).filter((b) => b.levelIndex === i).map((b) => `${b.ab} +${b.value} (${b.source})`),
    ...(c.spells || []).filter((s) => s.levelIndex === i).map((s) => 'Spell: ' + s.name),
    ...(c.trackers || []).filter((t) => t.levelIndex === i).map((t) => 'Tracker: ' + t.label),
    ...(c.custom?.features || []).filter((f) => f.levelIndex === i).map((f) => f.name),
    ...((last.choices || {}).expertise || []).map((s) => 'Expertise: ' + s),
    ...((last.choices || {}).skills || []).map((s) => 'Skill: ' + s),
    ...((last.choices || {}).saves || []).map((s) => 'Saving throw: ' + s),
    ...['armor', 'weapons', 'tools'].flatMap((k) => (((last.choices || {}).grants || {})[k] || []).map((x) => 'Proficiency: ' + x)),
    ...((c.inventory || []).some((x) => x.levelIndex === i) ? [`Starting equipment (${(c.inventory || []).filter((x) => x.levelIndex === i).length} items${(last.choices || {}).coins ? `, ${last.choices.coins} GP` : ''})`] : []),
    ...((last.choices || {}).tools || []).map((x) => 'Tool: ' + x),
    ...((last.choices || {}).subclass ? ['Subclass: ' + last.choices.subclass.name] : []),
  ];
  const pre = clone(c);
  undoLevelExtras(pre, i, last.choices || {});
  const res = removeLastLevel(pre, lib);
  // removeLastLevel compares against the trimmed copy; compare with the real starting point instead.
  const before = derive(c, lib), after = derive(res.character, lib);
  const next = res.character;
  if (next.play && next.play.hp !== null && next.play.hp !== undefined) next.play.hp = Math.min(after.hpMax, next.play.hp);
  const summary = { ...res.summary, hpMax: { from: before.hpMax, to: after.hpMax }, pb: before.pb !== after.pb ? { from: before.pb, to: after.pb } : null };
  return { character: next, summary, removed: res.removed, undone };
}

/* ---------- making choices ---------- */

function takePending(c, id) {
  const next = clone(c);
  const p = (next.pending || []).find((x) => x.id === id);
  if (!p) throw new Error('That choice is no longer waiting');
  next.pending = next.pending.filter((x) => x.id !== id);
  const lv = p.levelIndex === null || p.levelIndex === undefined ? null : next.levels[p.levelIndex];
  if (lv) lv.choices = lv.choices || {};
  return { next, p, lv };
}

/** Weapons to pick for Weapon Mastery, from the database's weapons table, with their mastery property. */
export function masteryOptions(lib) {
  const list = [...equipmentTables(lib).weapons.values()].filter((w) => w.mastery);
  return list.length ? list.map((w) => ({ name: w.name, text: `${w.category} ${w.ranged ? 'ranged' : 'melee'} weapon, ${w.damage} ${w.damageType}${w.properties.length ? ' · ' + w.properties.join(', ') : ''}`, cost: `Mastery: ${w.mastery}` })) : null;
}

/** Remember what a choice added: on its level (undone by a level down) or on its origin (background, species), so
    choosing another background or species takes it away again. */
function record(next, p, lv, key, values) {
  if (!values.length) return;
  if (lv) {
    lv.choices[key] = [...(lv.choices[key] || []), ...values];
    // Which feature's choice gave it, so that one choice can be changed alone (two features at one level, or a feat).
    if (p.feature && ['skills', 'expertise', 'tools'].includes(key)) { lv.choices.by = { ...(lv.choices.by || {}) }; const f = (lv.choices.by[p.feature] = { ...(lv.choices.by[p.feature] || {}) }); f[key] = [...(f[key] || []), ...values]; }
    return;
  }
  if (p.origin) {
    next.origins = next.origins || {};
    const o = (next.origins[p.origin] = next.origins[p.origin] || {});
    o[key] = [...(o[key] || []), ...values];
    // Which choice gave it (the background's tool, its Origin feat's instruments…), so one pick can be changed alone.
    if (p.feature) { o.by = { ...(o.by || {}) }; const f = (o.by[p.feature] = { ...(o.by[p.feature] || {}) }); f[key] = [...(f[key] || []), ...values]; }
  }
}

const PROF_KEYS = ['skills', 'expertise', 'tools'];
/** Takes back what one feature's choice at level i gave ({ skills, expertise, tools }): the proficiencies (a tool another
    choice also gave stays) and the level's record of them. Changes next in place; returns what went, for a note. */
export function takeBackProf(next, i, feature, rec) {
  const ch = next.levels[i].choices = next.levels[i].choices || {};
  const sk = (next.proficiencies.skills = { ...(next.proficiencies.skills || {}) });
  const went = [];
  for (const x of rec.expertise || []) if (sk[x] === 2) { sk[x] = 1; went.push(`${x} (Expertise)`); }
  for (const x of rec.skills || []) if (sk[x] === 1) { delete sk[x]; went.push(x); }
  const elsewhere = (t) => (next.levels || []).some((l, j) => (j !== i ? l.choices?.tools || [] : []).some((y) => fold(y) === fold(t))) || Object.values(next.origins || {}).some((o) => (o.tools || []).some((y) => fold(y) === fold(t)));
  const tools = rec.tools || [];
  next.proficiencies.tools = (next.proficiencies.tools || []).filter((t) => { const gone = tools.some((y) => fold(y) === fold(t)) && !elsewhere(t); if (gone) went.push(t); return !gone; });
  for (const k of PROF_KEYS) if (ch[k]) { const g = new Set((rec[k] || []).map(fold)); ch[k] = ch[k].filter((x) => !g.has(fold(x))); }
  if (ch.by) { delete ch.by[feature]; if (!Object.keys(ch.by).length) delete ch.by; }
  return went;
}

/** Choose a subclass. Its features up to the class level arrive, with any choices they bring. */
/** A "Choose your subclass" choice for a class that has reached its subclass level without one
    (for characters whose choice went missing, or was skipped and cleared). */
export function requestSubclass(c, lib, cls) {
  if ((c.subclasses || {})[cls]) return { character: c, pending: null };
  const open = (c.pending || []).find((q) => q.kind === 'subclass' && q.cls === cls);
  if (open) return { character: c, pending: open };
  const ce = resolve(c, lib, 'class', cls).entry;
  let subLv = Math.min(...(ce?.sections || []).flatMap((s) => s.items || []).filter((it) => /subclass$/i.test(it.name) && +it.level).map((it) => +it.level), 3);
  if (!(ce?.sections || []).some((s) => (s.items || []).some((it) => /subclass$/i.test(it.name)))) {
    const lows = ((lib.subclassesOf ? lib.subclassesOf(cls) : []) || []).map((s) => Math.min(...(s.sections || []).flatMap((x) => x.items || []).map((it) => +it.level).filter((x) => x > 0))).filter(Number.isFinite);
    if (lows.length) subLv = Math.min(...lows);
  }
  let idx = -1;
  for (let i = 0; i < (c.levels || []).length; i++) if (c.levels[i].cls === cls && classLevelAt(c, i) >= subLv) { idx = i; break; }
  if (idx < 0) return { character: c, pending: null, needLevel: subLv };
  const next = clone(c);
  const p = { id: newId(), levelIndex: idx, cls, classLevel: classLevelAt(c, idx), kind: 'subclass', title: `Choose your ${cls} subclass`, feature: `${cls} Subclass`, text: '' };
  next.pending = [...(next.pending || []), p];
  return { character: next, pending: p };
}

/**
 * Change subclass: take the old one off (its features' trackers, spells, picks and open choices, and features
 * brought from the old sheet) and ask for a new one, at the level the class reached its subclass.
 * Returns { character, pending, removed: [what went] }.
 */
export function changeSubclass(c, lib, cls) {
  const old = (c.subclasses || {})[cls];
  if (!old) return requestSubclass(c, lib, cls);
  const next = clone(c);
  const se = resolve(c, lib, 'subclass', old).entry;
  const feats = new Set([...(se?.sections || []).flatMap((s) => (s.items || []).map((it) => fold(String(it.name).replace(/\s*\(.*\)\s*$/, '')).trim())),
    ...(c.custom?.features || []).filter((f) => f.group === old).map((f) => fold(f.name).trim())]);
  // A feature the class has too (a subclass entry that repeats the class's own Expertise) stays: it isn't the subclass's.
  const ce = resolve(c, lib, 'class', cls).entry;
  const own = new Set((ce?.sections || []).flatMap((x) => (x.items || []).map((it) => fold(String(it.name).replace(/\s*\(.*\)\s*$/, '')).trim())));
  const base = (n) => fold(String(n).replace(/\s*\(.*\)\s*$/, '')).trim();
  const mine = (n) => n && ((feats.has(base(n)) && !own.has(base(n))) || fold(n).trim() === fold(old).trim());
  const removed = [];
  const keepT = (t) => !(t.origin === 'subclass' || t.auto) || !(mine(t.link) || mine(t.label));
  for (const t of next.trackers || []) if (!keepT(t)) removed.push('Tracker: ' + t.label);
  next.trackers = (next.trackers || []).filter(keepT);
  const keepS = (s) => !(s.auto === 'subclass' || mine(s.from) || mine(s.book));   // also a Savant's free spellbook spells
  for (const s of next.spells || []) if (!keepS(s)) removed.push('Spell: ' + s.name);
  next.spells = (next.spells || []).filter(keepS);
  if (next.custom?.features) {
    const keepF = (f) => !(f.group === old || mine(f.group));
    for (const f of next.custom.features) if (!keepF(f)) removed.push(f.name);
    next.custom.features = next.custom.features.filter(keepF);
  }
  next.pending = (next.pending || []).filter((q) => !mine(q.feature) && !(q.kind === 'subclass' && q.cls === cls));
  // Skills, Expertise and tools its features' choices gave (Blessings of Knowledge, Bonus Proficiencies…).
  (next.levels || []).forEach((l, i) => {
    const ch = l.choices || {};
    const by = Object.entries(ch.by || {}).filter(([f]) => mine(f));
    let recs = by.map(([f, r]) => [f, { skills: r.skills || [], expertise: r.expertise || [], tools: r.tools || [] }]);
    if (!recs.length && PROF_KEYS.some((k) => ch[k]?.length)) {
      // An older record says only what the level gave: the subclass's when every such choice that level was its own.
      const upTo = (n) => ({ ...c, levels: c.levels.slice(0, n), pending: [] });
      let specs = [];
      try { specs = choicesForLevel(upTo(i + 1), lib, i, derive(upTo(i), lib), derive(upTo(i + 1), lib)).filter((p) => PROF_KEYS.includes(p.kind)); } catch { specs = []; }
      const claimed = new Set(Object.values(ch.by || {}).flatMap((f) => PROF_KEYS.flatMap((k) => f[k] || [])).map(fold));
      if (specs.length && specs.every((p) => mine(p.feature))) {
        const gives = new Set(specs.flatMap((p) => p.kind === 'skills' ? ['skills', ...(p.expertIfHave ? ['expertise'] : []), ...(p.tools ? ['tools'] : [])] : [p.kind]));
        const left = (k) => gives.has(k) ? (ch[k] || []).filter((x) => !claimed.has(fold(x))) : [];
        recs = [[specs[0].feature, { skills: left('skills'), expertise: left('expertise'), tools: left('tools') }]];
      }
    }
    for (const [f, rec] of recs) {
      const got = takeBackProf(next, i, f, rec);
      if (got.length) removed.push(`${f}: ${got.join(', ')}`);
    }
  });
  for (const l of next.levels || []) {
    if (!l.choices) continue;
    if (l.choices.subclass?.cls === cls) delete l.choices.subclass;
    for (const k of Object.keys(l.choices)) if (mine(k)) delete l.choices[k];
  }
  delete next.subclasses[cls];
  const r = requestSubclass(next, lib, cls);
  return { ...r, removed };
}

export function chooseSubclass(c, lib, id, name) {
  const { next, p, lv } = takePending(c, id);
  const before = derive(next, lib);
  next.subclasses = { ...(next.subclasses || {}), [p.cls]: name };
  if (lv) lv.choices.subclass = { cls: p.cls, name };
  const after = derive(next, lib);
  // Choices from subclass features at levels up to now (normally just this level).
  const extra = [];
  for (let i = 0; i < next.levels.length; i++) {
    if (next.levels[i].cls !== p.cls) continue;
    const lvl = classLevelAt(next, i);
    const sub = resolve(next, lib, 'subclass', name).entry;
    if (!(sub?.sections || []).some((s) => (s.items || []).some((it) => +it.level === lvl))) continue;
    const nosub = clone(next); delete nosub.subclasses[p.cls];
    const found = choicesForLevel(next, lib, i, derive(nosub, lib), after).filter((x) => !(x.kind === 'spells' || (x.kind === 'skills' && !x.featureSkill)) && !(next.pending || []).some((q) => q.levelIndex === i && q.kind === x.kind && q.feature === x.feature))
      .filter((x) => (sub.sections || []).some((s) => (s.items || []).some((it) => it.name === x.feature)));
    extra.push(...found);
  }
  next.pending = [...next.pending, ...extra];
  const colT = columnTrackers(next, lib, after, p.levelIndex);
  next.trackers = [...(next.trackers || []), ...colT];
  const txtT = textTrackers(next, lib, after, p.levelIndex);
  next.trackers = [...next.trackers, ...txtT];
  const ftT = featureTrackers(next, lib, after, p.levelIndex);
  addTrackers(next, ftT);
  const rc = resetChanges(next, lib, after, next.trackers);
  for (const t of next.trackers) if (rc[t.key]) t.resetAt = rc[t.key];
  const trackers = [...colT, ...txtT, ...ftT];
  return { character: next, pending: extra, trackers, gained: after.features.filter((f) => f.from === name).map((f) => f.name), casting: after.casting.filter((x) => !before.casting.some((y) => y.cls === x.cls)) };
}

/** What a feat does to ability scores, read from its text. */
export function featAbilityRule(entry) {
  const t = String(entry?.text || '') + '\n' + (entry?.sections || []).flatMap((s) => (s.items || []).map((i) => i.text || '')).join('\n');
  const max = /maximum of 30/i.test(t) ? 30 : 20;
  if (/increase one ability score of your choice by 2,? or increase two ability scores of your choice by 1/i.test(t)) return { mode: 'asi', abilities: [...ABILITIES], max };
  // Resilient: "Choose one ability in which you lack saving throw proficiency. Increase the chosen ability score by 1".
  const lack = /Choose one ability in which you lack saving throw proficiency\. Increase the chosen ability score by (\d)/i.exec(t);
  if (lack) return { mode: 'one', amount: +lack[1], abilities: [...ABILITIES], max, saveProf: true };
  const any = /increase one ability score of your choice by (\d)/i.exec(t);
  if (any) return { mode: 'one', amount: +any[1], abilities: [...ABILITIES], max };
  const listed = /increase your ([A-Za-z, ]+?)(?: scores?)? by (\d)/i.exec(t);   // "…Strength or Dexterity score by 1", or without "score"
  if (listed) {
    const abilities = Object.entries(ABILITY_FROM_NAME).filter(([n]) => new RegExp('\\b' + n + '\\b', 'i').test(listed[1])).map(([, k]) => k);
    if (abilities.length) return { mode: 'one', amount: +listed[2], abilities, max };
  }
  return null;
}

/** A feat's name, folded, without the list or choice it was taken with: "Magic Initiate (Wizard)" → "magic initiate". */
export const featKey = (n) => fold(String(n || '').replace(/\s*\([^)]*\)\s*$/, '')).trim();
/** Feats that can be taken more than once: a Repeatable field, or the 2024 text "Repeatable. You can take this feat more than once". */
export const featRepeatable = (entry) => /^yes/i.test(entry?.fields?.Repeatable || '') || /\bRepeatable\b[^.]*\.\s*You can take this feat more than once|can take this feat more than once/i.test(entry?.text || '');

/** Whether the character meets a feat's prerequisite: { ok, reasons, unchecked }. */
export function featQualifies(c, lib, d, entry) {
  const pre = String(entry?.fields?.Prerequisite || '').trim();
  const reasons = [], unchecked = [];
  if ((c.feats || []).some((f) => featKey(f.name) === featKey(entry.name)) && !featRepeatable(entry)) reasons.push('already taken');
  if (!pre) return { ok: !reasons.length, reasons, unchecked };
  for (const part of pre.split(/,\s*(?![^()]*\))(?=[A-Z])/)) {
    const lv = /^level (\d+)\+?$/i.exec(part.trim());
    if (lv) { if (d.totalLevel < +lv[1]) reasons.push(`level ${lv[1]}+`); continue; }
    const ab = /^([A-Za-z, ]+?)\s+(\d+)\+$/.exec(part.trim());
    if (ab) {
      const list = Object.entries(ABILITY_FROM_NAME).filter(([n]) => new RegExp('\\b' + n + '\\b', 'i').test(ab[1])).map(([, k]) => k);
      if (list.length) { if (!list.some((k) => d.scores[k] >= +ab[2])) reasons.push(part.trim()); continue; }
    }
    const feat = /^(.+?)\s+feature$/i.exec(part.trim());
    if (feat) {
      const names = feat[1].split(/\s+or\s+/i).map((x) => fold(x).trim());
      const ok = d.features.some((f) => names.some((n) => fold(f.name).trim() === n || fold(f.name).includes(n)));
      if (!ok) reasons.push(part.trim());
      continue;
    }
    unchecked.push(part.trim());
  }
  return { ok: !reasons.length, reasons, unchecked };
}

/**
 * What a feat gives outright, read from its text: tool, weapon and armour proficiencies ("You gain proficiency with
 * the Poisoner's Kit", "with Martial weapons"), every skill (Boon of Skill), and the saving throw of the ability it
 * raised (Resilient). Recorded with the level (or origin) so levelling down takes them away again.
 */
function applyFeatGrants(next, p, lv, e, increases) {
  const t = [e.text || '', ...(e.sections || []).flatMap((s) => (s.items || []).map((i) => `${i.name}. ${i.text || ''}`))].join('\n');
  const tools = [...t.matchAll(/(?:gain|have) proficiency with (?:the )?([A-Z][\w’' ]*?(?:Tools|Kit|Utensils|Supplies|Set|Instrument))\b/g)].map((m) => m[1].trim());
  const weapons = [...t.matchAll(/(?:gain|have) proficiency with (Simple|Martial) weapons/gi)].map((m) => `${cap(m[1])} weapons`);
  const armor = [...t.matchAll(/(?:gain|have) training with (Light|Medium|Heavy) armor/gi)].map((m) => `${cap(m[1])} armor`)
    .concat(/(?:gain|have) training with Shields/i.test(t) ? ['Shields'] : []);
  const got = addProficiencies(next, { tools, weapons, armor });
  record(next, p, lv, 'tools', got.tools);
  if (got.weapons.length || got.armor.length) {
    const g = lv ? (lv.choices.grants || {}) : null;
    if (lv) lv.choices.grants = { ...g, weapons: [...(g.weapons || []), ...got.weapons], armor: [...(g.armor || []), ...got.armor] };
    else record(next, p, null, 'grants', [...got.weapons, ...got.armor]);
  }
  if (/proficiency in all skills/i.test(t)) {
    next.proficiencies.skills = { ...(next.proficiencies.skills || {}) };
    const added = Object.keys(SKILLS).filter((k) => !next.proficiencies.skills[k]);
    for (const k of added) next.proficiencies.skills[k] = 1;
    record(next, p, lv, 'skills', added);
  }
  if (/saving throw proficiency with the chosen ability/i.test(t)) {
    const saves = new Set(next.proficiencies.saves || []);
    const added = increases.map((x) => x.ab).filter((ab) => ab && !saves.has(ab));
    next.proficiencies.saves = [...saves, ...added];
    record(next, p, lv, 'saves', added);
  }
}

/** Choose a feat for a pending feat choice, with its ability increases: [{ ab, value }]. */
export function chooseFeat(c, lib, id, featName, increases = []) {
  const { next, p, lv } = takePending(c, id);
  const tag = p.origin ? { origin: p.origin, from: p.feature } : { levelIndex: p.levelIndex, from: `${p.cls} ${p.classLevel}` };
  const entryName = featName;
  featName = featInstanceName(next, featName);
  next.feats = [...(next.feats || []), { name: featName, ...tag }];
  for (const x of increases) if (x && x.ab && +x.value) next.abilities.bonuses.push({ ab: x.ab, value: +x.value, source: featName, ...tag });
  if (lv) lv.choices.feats = [...(lv.choices.feats || []), featName];
  const e = resolve(next, lib, 'feat', featBase(entryName)).entry || resolve(next, lib, 'feat', entryName).entry;
  if (e) applyFeatGrants(next, p, lv, e, increases);
  const pb = Math.ceil(Math.max(1, next.levels.length) / 4) + 1;
  const extra = e ? featChoicesAs(e, featName).map((x) => ({ id: newId(), levelIndex: p.levelIndex ?? null, origin: p.origin || null, cls: p.cls, classLevel: p.classLevel, ...x, ...(x.count === 'pb' ? { count: pb } : {}) })) : [];
  next.pending = [...next.pending, ...extra];
  const t = e && !freeCastOnSpell(next, e.name, e) ? usesTracker(next, e.name, e.text, p.origin ? { origin: p.origin } : { levelIndex: p.levelIndex }) : null;
  if (t) addTrackers(next, [t]);
  return { character: next, pending: extra, trackers: t ? [t] : [] };
}

/** Tool or instrument proficiencies typed or picked by the player. */
export function chooseTools(c, id, names) {
  const { next, lv, p } = takePending(c, id);
  addProficiencies(next, { tools: names });
  // All the picks are this choice's, also one the character already had with no record of where from (imported).
  record(next, p, lv, 'tools', [...new Map(names.map((n) => [fold(n), (next.proficiencies.tools || []).find((t) => fold(t) === fold(n)) || n])).values()]);
  return { character: next };
}

/** How a spell was picked, kept on the spell so the pick can be made again (to change it) the same way. */
export function pickSpec(p) {
  const keep = ['feature', 'lists', 'level', 'orLower', 'school', 'ritual', 'only', 'book', 'later', 'cls', 'classLevel', 'levelIndex', 'origin', 'always', 'freeCast', 'freeReset', 'extra'];
  const o = {};
  for (const k of keep) if (p[k] !== undefined && p[k] !== null) o[k] = p[k];
  return o;
}
/** Spells picked for a feature or feat: always prepared, removed again with the level (or the background or species). */
export function chooseSpells(c, id, names) {
  const { next, p, lv } = takePending(c, id);
  const tag = p.levelIndex !== null && p.levelIndex !== undefined ? { levelIndex: p.levelIndex } : {};
  if (p.book) {
    // Into the spellbook, as the class's own spells: not prepared (the Wizard prepares them as usual), removed with the level.
    for (const n of names) {
      // In the book already: the class's own spell (an imported one may say no source at all).
      const had = (next.spells || []).find((s) => fold(s.name) === fold(n) && !s.always && fold(s.from || p.cls || '') === fold(p.cls || ''));
      if (had) { if (!had.book) Object.assign(had, { book: p.feature, bookHad: true, pick: pickSpec(p) }); continue; }   // already in the book: marked as this free pick
      next.spells.push({ name: n, from: p.cls, prepared: false, always: false, book: p.feature, pick: pickSpec(p), ...tag });
    }
    record(next, p, lv, 'spells', names);
    return { character: next };
  }
  for (const n of names) {
    if ((next.spells || []).some((s) => fold(s.name) === fold(n) && s.from === p.feature)) continue;
    next.spells.push({ name: n, from: p.feature, pick: pickSpec(p), ...(p.extra && p.cls ? { cls: p.cls } : {}), prepared: true, always: !!p.always || (p.kind === 'spellpick' && !p.extra), ...(p.freeCast && p.level > 0 ? { free: { used: false, reset: p.freeReset || 'long' } } : {}), ...(p.atWill && p.level > 0 ? { grant: 'atWill' } : {}), ...(p.origin ? { origin: p.origin } : {}), ...tag });
  }
  record(next, p, lv, 'spells', names);
  return { character: next };
}

/** Expertise in skills the character is already proficient in. */
export function chooseExpertise(c, id, skills) {
  const { next, p, lv } = takePending(c, id);
  next.proficiencies.skills = { ...(next.proficiencies.skills || {}) };
  for (const s of skills) next.proficiencies.skills[s] = 2;
  record(next, p, lv, 'expertise', skills);
  return { character: next };
}

/** Skill proficiencies (first level). */
export function chooseSkills(c, id, skills, tools = []) {
  const { next, p, lv } = takePending(c, id);
  next.proficiencies.skills = { ...(next.proficiencies.skills || {}) };
  const added = skills.filter((s) => !next.proficiencies.skills[s]);
  for (const s of added) next.proficiencies.skills[s] = 1;
  record(next, p, lv, 'skills', added);
  if (p.expertIfHave) {   // Observant, Keen Mind: already proficient → Expertise instead
    const up = skills.filter((s) => next.proficiencies.skills[s] === 1 && !added.includes(s));
    for (const s of up) next.proficiencies.skills[s] = 2;
    record(next, p, lv, 'expertise', up);
  }
  if (tools.length) record(next, p, lv, 'tools', addProficiencies(next, { tools }).tools);
  return { character: next };
}

/** Options (maneuvers, invocations, masteries...): picked names and/or a free note. Kept as the character's own features. */
export function chooseOptions(c, id, picks = [], note = '') {
  const { next, p, lv } = takePending(c, id);
  const tag = p.origin ? { origin: p.origin } : { levelIndex: p.levelIndex };
  next.custom = next.custom || { features: [], actions: [], notes: '' };
  next.custom.features = next.custom.features || [];
  for (const o of picks) next.custom.features.push({ name: o.name, text: o.text || '', group: p.feature, ...tag });
  // What a picked role does to the sheet (Primal Order, Divine Order): weapon and armour training, an extra cantrip.
  for (const o of picks) {
    const t = String(o.text || '');
    const tr = { weapons: [], armor: [] };
    for (const m of t.matchAll(/proficiency with ([A-Z][a-z]+) weapons/g)) tr.weapons.push(`${m[1]} weapons`);
    for (const m of t.matchAll(/training with (Light|Medium|Heavy) armor/gi)) tr.armor.push(`${cap(m[1])} armor`);
    if (tr.weapons.length || tr.armor.length) {
      const got = addProficiencies(next, tr);
      if (lv) { const g = lv.choices.grants || {}; lv.choices.grants = { ...g, weapons: [...(g.weapons || []), ...got.weapons], armor: [...(g.armor || []), ...got.armor] }; }
    }
    const cm = /know (one|two) extra cantrips? from the ([A-Z][a-z]+) spell list/i.exec(t);
    if (cm) next.pending.push({ id: newId(), ...(p.levelIndex !== undefined ? { levelIndex: p.levelIndex } : {}), ...(p.origin ? { origin: p.origin } : {}), cls: p.cls, classLevel: p.classLevel, kind: 'spellpick', title: `${o.name}: ${num(cm[1]) || 1} extra ${cm[2]} cantrip${num(cm[1]) > 1 ? 's' : ''}`, feature: o.name, text: t, count: num(cm[1]) || 1, level: 0, lists: [cm[2]], always: false, extra: true });
  }
  if (note.trim()) next.custom.features.push({ name: `${p.feature} (level ${p.classLevel} ${p.cls})`, text: note.trim(), group: p.feature, ...tag });
  if (lv) lv.choices[p.feature] = [...picks.map((o) => o.name), ...(note.trim() ? [note.trim()] : [])];
  return { character: next };
}

/**
 * The spell list chosen for a feat that offers several ("Magic Initiate": Cleric, Druid or Wizard). Kept in
 * c.featLists, the feat is renamed "Magic Initiate (Druid)" as the 2024 rules write it, and its other spell
 * choices narrow to that list.
 */
export function chooseFeatList(c, feature, list) {
  const feats = c.feats || [];
  const f = feats.find((x) => x.name === feature) || feats.find((x) => fold(featBase(x.name)) === fold(feature) && !x.listChosen && !/\([A-Z][a-z]+\)\s*$/.test(x.name));
  const base = featBase(feature);
  // The same list again is allowed (the DM's call): that copy is "Magic Initiate (Wizard, 2nd)".
  let name = `${base} (${list})`;
  const taken = (n) => feats.some((x) => x !== f && fold(x.name) === fold(n));
  for (let k = 2; taken(name); k++) name = `${base} (${list}, ${['', '', '2nd', '3rd'][k] || k + 'th'})`;
  const next = JSON.parse(JSON.stringify(c));
  const old = f ? f.name : feature;
  const nf = f && next.feats[feats.indexOf(f)];
  if (nf) { nf.name = name; nf.listChosen = true; }
  next.featLists = { ...(next.featLists || {}) };
  delete next.featLists[old];
  next.featLists[name] = list;
  for (const p of next.pending || []) if (p.feature === old) {
    p.feature = name; p.title = String(p.title || '').replace(old, name);
    if (p.kind === 'spellpick' && p.chooseList) p.lists = [list];
  }
  // Spells already picked for this copy, its casting ability and ability increases follow the new name.
  if (old !== name) {
    for (const s of next.spells || []) if (s.from === old) s.from = name;
    if (next.castAbility && old in next.castAbility) { next.castAbility[name] = next.castAbility[old]; delete next.castAbility[old]; }
    for (const b of next.abilities?.bonuses || []) if (b.source === old) b.source = name;
    for (const l of next.levels || []) if (l.choices?.feats) l.choices.feats = l.choices.feats.map((x) => (x === old ? name : x));
  }
  return { character: next, events: [] };
}

/** The spellcasting ability for spells from a feat or species trait (they are listed under that name). */
export function chooseCastAbility(c, id, ab) {
  const { next, p, lv } = takePending(c, id);
  next.castAbility = { ...(next.castAbility || {}), [p.feature]: ab };
  if (lv) lv.choices[p.feature + ' ability'] = [ab];
  return { character: next };
}

/** Take one of the starting-equipment options (label 'A', 'B', 'C') of a class or background. */
export function chooseStartingEquipment(c, lib, id, label, picks = {}) {
  const { next, p } = takePending(c, id);
  const type = p.source === 'background' ? 'background' : 'class';
  const opts = equipmentChoices(lib, type, type === 'class' ? p.cls : next.background);
  const opt = opts.find((o) => o.label === label);
  if (!opt) throw new Error('No such option');
  const tag = p.origin ? { origin: p.origin } : { levelIndex: p.levelIndex };
  const r = takeStartingEquipment(next, lib, opt, tag, picks);
  const out = r.character;
  if (p.origin) { out.origins = out.origins || {}; out.origins[p.origin] = { ...(out.origins[p.origin] || {}), gp: ((out.origins[p.origin] || {}).gp || 0) + (opt.gp || 0) }; }
  else if (out.levels[p.levelIndex]) out.levels[p.levelIndex].choices = { ...(out.levels[p.levelIndex].choices || {}), coins: opt.gp || 0 };
  return { character: out, added: r.added, gp: opt.gp };
}

/** Mark a choice done without recording anything else (spells are added through the spell list). */
export function completePending(c, id) {
  const { next } = takePending(c, id);
  return { character: next };
}

/** 2024 multiclassing: at least 13 in the primary ability of every current class and the new one. */
export function multiclassCheck(c, lib, d, cls) {
  const classes = [...new Set([...d.classes.map((k) => k.cls), cls])];
  const problems = [];
  for (const k of classes) {
    const e = resolve(c, lib, 'class', k).entry;
    const txt = String(e?.fields?.['Primary Ability'] || '');
    const list = Object.entries(ABILITY_FROM_NAME).filter(([n]) => new RegExp('\\b' + n + '\\b', 'i').test(txt)).map(([, a]) => a);
    if (!list.length) continue;
    const ok = /\band\b/i.test(txt) ? list.every((a) => d.scores[a] >= 13) : list.some((a) => d.scores[a] >= 13);
    if (!ok) problems.push(`${k} needs ${txt} 13+`);
  }
  return { ok: !problems.length, problems };
}

/**
 * Take away any feat (from a level, your background, an old-sheet import, or added by hand): the feat, the ability
 * increases it gave, its spells, uses and waiting choices. A feat chosen at a level or for a background leaves that
 * choice open again, so another can be picked. Proficiencies it gave stay (they may come from elsewhere too): the
 * caller says so. Returns { character, reopened: pending id or null }.
 */
export function removeFeat(c, lib, name) {
  const f = (c.feats || []).find((x) => x.name === name);
  if (!f) return { character: c, reopened: null };
  const next = clone(c);
  const same = (x) => x && (x.source === name || x.from === name || x.link === name || x.feature === name);
  const tagOk = (x) => f.levelIndex != null ? x.levelIndex === f.levelIndex : f.origin ? x.origin === f.origin : true;
  next.feats = next.feats.filter((x) => x !== next.feats.find((y) => y.name === name));
  next.abilities.bonuses = (next.abilities.bonuses || []).filter((b) => !(b.source === name && tagOk(b)));
  next.spells = (next.spells || []).filter((s) => !(s.from === name));
  next.trackers = (next.trackers || []).filter((t) => !(same(t) || (t.auto && fold(t.label || '').startsWith(fold(name)))));
  next.pending = (next.pending || []).filter((p) => !(p.feature === name || fold(p.feature || '') === fold(featBase(name))) || p.kind === 'feat');
  if (next.featLists) delete next.featLists[name];
  if (next.castAbility) delete next.castAbility[name];
  const lv = f.levelIndex != null ? next.levels[f.levelIndex] : null;
  if (lv?.choices?.feats) lv.choices.feats = lv.choices.feats.filter((x) => x !== name);
  let reopened = null;
  if (String(f.origin || '').startsWith('manual:')) {
    if (next.origins) delete next.origins[f.origin];
  } else if (lv) {
    const cls = lv.cls, classLevel = classLevelAt(next, f.levelIndex);
    let epic = false; try { epic = levelFeatures(next, lib, f.levelIndex).some((x) => /^epic boon$/i.test(bare(x.name))); } catch { /* no library */ }
    reopened = newId();
    next.pending = [...next.pending, { id: reopened, kind: 'feat', levelIndex: f.levelIndex, cls, classLevel, title: epic ? 'Epic Boon or a feat' : 'Ability Score Improvement or a feat', feature: epic ? 'Epic Boon' : 'Ability Score Improvement', text: '', suggest: epic ? undefined : 'Ability Score Improvement', categories: epic ? ['Epic Boon Feat', 'General Feat', 'Origin Feat'] : ['General Feat', 'Origin Feat'] }];
  } else if (f.origin === 'background') {
    reopened = newId();
    next.pending = [...next.pending, { id: reopened, kind: 'feat', levelIndex: null, origin: 'background', title: `${f.from || 'Background'}: choose a feat`, feature: f.from || 'Background', categories: ['Origin Feat'] }];
  }
  return { character: next, reopened };
}

/** A level gives one feat choice: a second one asked for the same level, or one for a level that has its feat
    recorded already, goes. Returns the same character when nothing changes. */
export function tidyFeatPending(c) {
  const seen = new Set();
  const has = (i) => (c.feats || []).some((f) => f.levelIndex === i) || (c.levels?.[i]?.choices?.feats || []).length;
  const keep = (c.pending || []).filter((p) => {
    if (p.kind !== 'feat' || p.origin || p.levelIndex == null) return true;
    const k = p.levelIndex + ':' + (p.feature || '');
    if (seen.has(k) || has(p.levelIndex)) return false;
    seen.add(k); return true;
  });
  return keep.length === (c.pending || []).length ? c : { ...c, pending: keep };
}

/** A Wizard Savant's "check your choice" from before the sheet read it: now its pick of spells for the spellbook.
    Returns the same character when nothing changes. */
export function upgradeBookConfirm(c) {
  const list = c.pending || [];
  const i = list.findIndex((p) => p.kind === 'confirm' && (p.sentences || []).some((x) => bookPick(x)));
  if (i < 0) return c;
  const p = list[i], s = p.sentences.find((x) => bookPick(x)), bp = bookPick(s), what = bp.school || bp.lists[0];
  const rest = p.sentences.filter((x) => x !== s);
  const pending = [...list];
  pending.splice(i, 1, ...(rest.length ? [{ ...p, sentences: rest }] : []), { id: newId(), levelIndex: p.levelIndex ?? null, cls: p.cls, classLevel: p.classLevel, kind: 'spellpick', title: `${p.feature}: ${bp.count} ${what} spell${bp.count > 1 ? 's' : ''} for your spellbook (level ${bp.level} or lower)`, feature: p.feature, text: p.text, ...bp });
  return { ...c, pending };
}

/** A Weapon Master "check your choice" from before the sheet read it: now its Weapon Mastery pick, unless one is
    recorded already (brought from D&D Beyond). Returns the same character when nothing changes. */
export function upgradeMasteryConfirm(c) {
  const list = c.pending || [];
  const i = list.findIndex((p) => p.kind === 'confirm' && (p.sentences || []).some((x) => /mastery propert(?:y|ies) of (?:one|two|three|\d+) kinds? of /i.test(x)));
  if (i < 0) return c;
  const p = list[i], feature = `Weapon Mastery (${p.feature})`;
  const rest = (p.sentences || []).filter((x) => !/mastery propert/i.test(x));
  const has = (c.custom?.features || []).some((f) => f.group === feature || (/weapon mastery/i.test(f.group || '') && fold(f.group).includes(fold(p.feature))));
  const pending = [...list];
  pending.splice(i, 1, ...(rest.length ? [{ ...p, sentences: rest }] : []), ...(has ? [] : [{ id: newId(), levelIndex: p.levelIndex ?? null, origin: p.origin || null, cls: p.cls, classLevel: p.classLevel, kind: 'choice', title: `${p.feature}: Weapon Mastery (1 kind of weapon)`, feature, text: p.text, count: 1, what: 'weapon mastery', options: null, optionsFeature: null }]));
  return { ...c, pending };
}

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
import { tableRow } from './library.js';
import { fold, isTitleCaseName, leadIn } from './text.js';
import { ABILITIES, ABILITY_FROM_NAME, SKILLS } from './rules-data.js';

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
  const lvl = classLevelAt(c, i);
  const ce = resolve(c, lib, 'class', cls).entry;
  const subName = (c.subclasses || {})[cls];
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

/* ---------- reading choices from feature text ---------- */

/** Option names and text from an "… Options" feature (Maneuver Options): title-case lines followed by their text. */
export function parseOptions(text) {
  const L = String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (let k = 0; k < L.length; k++) {
    const l = L[k], isName = l.length <= 45 && !/[.:;!?,]$/.test(l) && isTitleCaseName(l) && k + 1 < L.length;
    if (isName) out.push({ name: l, text: '' });
    else if (out.length) out[out.length - 1].text += (out[out.length - 1].text ? '\n' : '') + l;
  }
  return out.filter((o) => o.text);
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

/** Options listed inside the feature itself ("one of the following options"): title lines or "Name. Text" lines. */
export function inlineOptions(text) {
  const lines = String(text || '').split('\n').slice(1);
  const titled = parseOptions(lines.join('\n'));
  if (titled.length >= 2) return titled;
  const led = lines.map((l) => leadIn(l.trim())).filter(Boolean);
  return led.length >= 2 ? led : null;
}

/** The "… Options" feature in an entry that goes with a choice of `what` (maneuvers -> Maneuver Options). */
function optionsFor(entry, what) {
  if (!entry || !what) return null;
  const sing = (x) => fold(x).replace(/\boptions?\b/g, '').replace(/s\b/g, '').replace(/\s+/g, ' ').trim();
  const w = sing(what), last = w.split(' ').pop();
  for (const s of entry.sections || []) for (const it of s.items || []) {
    if (!/options$/i.test(it.name)) continue;
    const n = sing(it.name);
    if (!(n && (w.includes(n) || n.includes(w) || n.split(' ').pop() === last))) continue;
    const titled = parseOptions(it.text);
    const opts = titled.length >= 2 ? titled : String(it.text || '').split('\n').map((l) => leadIn(l.trim())).filter(Boolean);
    if (opts.length >= 2) return { feature: it.name, options: opts };
  }
  return null;
}

/* ---------- what a new level asks for ---------- */

const CHOICE_COLUMN = /(mastery|invocation|known|options)/i;
const SPELL_COLUMN = /^(cantrips( known)?|prepared spells|spells known)$/i;
const NOT_TRACKER = /^(magic items|rage damage|sneak attack|martial arts|unarmored movement|bardic die|slot level|spell slots)$/i;

/** The choices a level gives. `before` and `after` are derived sheets around the level. */
export function choicesForLevel(c, lib, i, before, after) {
  const cls = c.levels[i].cls, lvl = classLevelAt(c, i);
  const ce = resolve(c, lib, 'class', cls).entry;
  const subName = (c.subclasses || {})[cls];
  const se = subName ? resolve(c, lib, 'subclass', subName).entry : null;
  const out = [];
  const base = { levelIndex: i, cls, classLevel: lvl };
  const has = (kind, extra = () => true) => out.some((p) => p.kind === kind && extra(p));
  const feats = levelFeatures(c, lib, i);

  for (const f of feats) {
    const n = bare(f.name);
    if (/ subclass$/.test(n) && f.kind === 'class') {
      if (!subName) out.push({ ...base, kind: 'subclass', title: `Choose your ${cls} subclass`, feature: f.name, text: f.text });
    } else if (n === 'ability score improvement') {
      out.push({ ...base, kind: 'feat', title: 'Ability Score Improvement or a feat', feature: f.name, text: f.text, suggest: 'Ability Score Improvement', categories: ['General Feat', 'Origin Feat'] });
    } else if (n === 'epic boon') {
      out.push({ ...base, kind: 'feat', title: 'Epic Boon or a feat', feature: f.name, text: f.text, categories: ['Epic Boon Feat', 'General Feat', 'Origin Feat'] });
    } else if (n === 'fighting style' || /fighting style feat/i.test(f.text) && /gain a fighting style feat/i.test(f.text)) {
      out.push({ ...base, kind: 'feat', title: 'Fighting Style', feature: f.name, text: f.text, categories: ['Fighting Style Feat'] });
    } else if (n === 'expertise' || /^you gain expertise in/i.test(f.text)) {
      const m = /expertise in\s+(\w+)/i.exec(f.text);
      out.push({ ...base, kind: 'expertise', title: 'Expertise', feature: f.name, text: f.text, count: num(m?.[1]) || 2 });
    } else if (/mastery properties of (\w+) kinds? of/i.test(f.text)) {
      const k = num(/mastery properties of (\w+) kinds? of/i.exec(f.text)[1]) || 1;
      out.push({ ...base, kind: 'choice', title: `${f.name}: choose ${k} kinds of weapon`, feature: f.name, text: f.text, count: k, what: 'weapon mastery', options: null, optionsFeature: null });
    } else {
      const ch = readChoice(f.text);
      if (ch) {
        const inline = /following/i.test(ch.what) ? inlineOptions(f.text) : null;
        const opts = inline ? { options: inline, feature: f.name } : optionsFor(f.kind === 'subclass' ? se : ce, ch.what) || optionsFor(f.kind === 'subclass' ? ce : se, ch.what);
        out.push({ ...base, kind: 'choice', title: `${f.name}: choose ${ch.count} ${ch.what}`, feature: f.name, text: f.text, count: ch.count, what: ch.what, options: opts?.options || null, optionsFeature: opts?.feature || null });
      }
    }
  }

  // More of something at this level, promised in the text of a feature taken earlier.
  const owned = [...(ce?.sections || []).flatMap((s) => s.items || []).filter((it) => +it.level && +it.level < lvl).map((it) => ({ it, entry: ce })),
    ...(se?.sections || []).flatMap((s) => s.items || []).filter((it) => +it.level && +it.level < lvl).map((it) => ({ it, entry: se }))];
  for (const { it, entry } of owned) {
    for (const x of laterChoices(it.text, lvl)) {
      if (x.kind === 'expertise') { if (!has('expertise')) out.push({ ...base, kind: 'expertise', title: 'Expertise', feature: it.name, text: it.text, count: x.count }); continue; }
      if (has('choice', (p) => fold(p.what) === fold(x.what))) continue;
      const opts = optionsFor(entry, x.what);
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
    if (!CHOICE_COLUMN.test(h)) continue;
    const word = fold(h).split(/\s+/)[0];
    const existing = out.find((p) => p.kind === 'choice' && (fold(p.feature).includes(word) || fold(p.what || '').includes(word)));
    if (existing) { existing.count = Math.max(existing.count, d); existing.title = `${existing.feature}: choose ${existing.count} ${existing.what === 'weapon mastery' ? 'kinds of weapon' : existing.what}`; continue; }
    const it = (ce?.sections || []).flatMap((s) => s.items || []).find((x) => fold(x.name).includes(word) || fold(h).includes(fold(x.name)));
    const opts = optionsFor(ce, h) || optionsFor(se, h);
    const isNew = feats.some((f) => fold(f.name).includes(word));
    out.push({ ...base, kind: 'choice', title: isNew ? `${h}: choose ${d}` : `${h}: ${d} more`, feature: it ? it.name : h, text: it ? it.text : '', count: d, what: h, options: opts?.options || null, optionsFeature: opts?.feature || null });
  }
  if (spells.cantrips || spells.prepared) {
    const parts = [spells.cantrips ? `${spells.cantrips} cantrip${spells.cantrips > 1 ? 's' : ''}` : '', spells.prepared ? `${spells.prepared} spell${spells.prepared > 1 ? 's' : ''}` : ''].filter(Boolean);
    out.push({ ...base, kind: 'spells', title: `${cls} spells: ${parts.join(' and ')} more`, feature: 'Spellcasting', text: '', spells });
  }

  // Skills for the very first level of a character.
  if (i === 0) {
    const txt = ce?.fields?.['Skill Proficiencies'] || ce?.fields?.Skills || '';
    const m = /choose\s+(\w+)\s*:?\s*(?:from\s+)?(.+)$/i.exec(txt);
    if (m) {
      const anyOf = /any/i.test(m[2]) && !/,/.test(m[2]) ? Object.keys(SKILLS) : Object.keys(SKILLS).filter((s) => new RegExp('\\b' + s + '\\b', 'i').test(m[2]));
      out.push({ ...base, kind: 'skills', title: `${cls} skill proficiencies: choose ${num(m[1]) || 2}`, feature: 'Skill Proficiencies', text: txt, count: num(m[1]) || 2, from: anyOf });
    }
  }
  return out.map((p) => ({ id: newId(), ...p }));
}

/** Trackers for counted class columns the character doesn't track yet (Rages, Second Wind, Wild Shape...). */
export function columnTrackers(c, lib, d, levelIndex = null) {
  const out = [];
  for (const k of d.classes) {
    const ce = resolve(c, lib, 'class', k.cls).entry;
    const items = (ce?.sections || []).flatMap((s) => s.items || []);
    for (const [h, v] of Object.entries(d.columns[k.cls] || {})) {
      if (!/^\d+$/.test(String(v).trim()) || SPELL_COLUMN.test(h) || CHOICE_COLUMN.test(h) || NOT_TRACKER.test(h.trim())) continue;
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
      if (!m) continue;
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
  next.pending = [...(next.pending || []), ...pending];
  const colT = columnTrackers(next, lib, after, i);
  next.trackers = [...(next.trackers || []), ...colT];
  const txtT = textTrackers(next, lib, after, i);
  next.trackers = [...next.trackers, ...txtT];
  const trackers = [...colT, ...txtT];
  return { character: next, summary: res.summary, features: levelFeatures(next, lib, i), pending, trackers, levelIndex: i };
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
  if (choices.subclass && next.subclasses[choices.subclass.cls] === choices.subclass.name) delete next.subclasses[choices.subclass.cls];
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
  const lv = next.levels[p.levelIndex];
  if (lv) lv.choices = lv.choices || {};
  return { next, p, lv };
}

/** Choose a subclass. Its features up to the class level arrive, with any choices they bring. */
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
    const found = choicesForLevel(next, lib, i, derive(nosub, lib), after).filter((x) => !['spells', 'skills'].includes(x.kind) && !(next.pending || []).some((q) => q.levelIndex === i && q.kind === x.kind && q.feature === x.feature))
      .filter((x) => (sub.sections || []).some((s) => (s.items || []).some((it) => it.name === x.feature)));
    extra.push(...found);
  }
  next.pending = [...next.pending, ...extra];
  const colT = columnTrackers(next, lib, after, p.levelIndex);
  next.trackers = [...(next.trackers || []), ...colT];
  const txtT = textTrackers(next, lib, after, p.levelIndex);
  next.trackers = [...next.trackers, ...txtT];
  const trackers = [...colT, ...txtT];
  return { character: next, pending: extra, trackers, gained: after.features.filter((f) => f.from === name).map((f) => f.name), casting: after.casting.filter((x) => !before.casting.some((y) => y.cls === x.cls)) };
}

/** What a feat does to ability scores, read from its text. */
export function featAbilityRule(entry) {
  const t = String(entry?.text || '') + '\n' + (entry?.sections || []).flatMap((s) => (s.items || []).map((i) => i.text || '')).join('\n');
  const max = /maximum of 30/i.test(t) ? 30 : 20;
  if (/increase one ability score of your choice by 2,? or increase two ability scores of your choice by 1/i.test(t)) return { mode: 'asi', abilities: [...ABILITIES], max };
  const any = /increase one ability score of your choice by (\d)/i.exec(t);
  if (any) return { mode: 'one', amount: +any[1], abilities: [...ABILITIES], max };
  const listed = /increase your ([A-Za-z, ]+?) score by (\d)/i.exec(t);
  if (listed) {
    const abilities = Object.entries(ABILITY_FROM_NAME).filter(([n]) => new RegExp('\\b' + n + '\\b', 'i').test(listed[1])).map(([, k]) => k);
    if (abilities.length) return { mode: 'one', amount: +listed[2], abilities, max };
  }
  return null;
}

/** Whether the character meets a feat's prerequisite: { ok, reasons, unchecked }. */
export function featQualifies(c, lib, d, entry) {
  const pre = String(entry?.fields?.Prerequisite || '').trim();
  const reasons = [], unchecked = [];
  if ((c.feats || []).some((f) => fold(f.name) === fold(entry.name)) && !/^yes/i.test(entry.fields?.Repeatable || '')) reasons.push('already taken');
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

/** Choose a feat for a pending feat choice, with its ability increases: [{ ab, value }]. */
export function chooseFeat(c, lib, id, featName, increases = []) {
  const { next, p, lv } = takePending(c, id);
  const tag = { levelIndex: p.levelIndex, from: `${p.cls} ${p.classLevel}` };
  next.feats = [...(next.feats || []), { name: featName, ...tag }];
  for (const x of increases) if (x && x.ab && +x.value) next.abilities.bonuses.push({ ab: x.ab, value: +x.value, source: featName, ...tag });
  if (lv) lv.choices.feats = [...(lv.choices.feats || []), featName];
  return { character: next };
}

/** Expertise in skills the character is already proficient in. */
export function chooseExpertise(c, id, skills) {
  const { next, lv } = takePending(c, id);
  next.proficiencies.skills = { ...(next.proficiencies.skills || {}) };
  for (const s of skills) next.proficiencies.skills[s] = 2;
  if (lv) lv.choices.expertise = [...(lv.choices.expertise || []), ...skills];
  return { character: next };
}

/** Skill proficiencies (first level). */
export function chooseSkills(c, id, skills) {
  const { next, lv } = takePending(c, id);
  next.proficiencies.skills = { ...(next.proficiencies.skills || {}) };
  for (const s of skills) if (!next.proficiencies.skills[s]) next.proficiencies.skills[s] = 1;
  if (lv) lv.choices.skills = [...(lv.choices.skills || []), ...skills];
  return { character: next };
}

/** Options (maneuvers, invocations, masteries...): picked names and/or a free note. Kept as the character's own features. */
export function chooseOptions(c, id, picks = [], note = '') {
  const { next, p, lv } = takePending(c, id);
  const tag = { levelIndex: p.levelIndex };
  next.custom = next.custom || { features: [], actions: [], notes: '' };
  next.custom.features = next.custom.features || [];
  for (const o of picks) next.custom.features.push({ name: o.name, text: o.text || '', group: p.feature, ...tag });
  if (note.trim()) next.custom.features.push({ name: `${p.feature} (level ${p.classLevel} ${p.cls})`, text: note.trim(), group: p.feature, ...tag });
  if (lv) lv.choices[p.feature] = [...picks.map((o) => o.name), ...(note.trim() ? [note.trim()] : [])];
  return { character: next };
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

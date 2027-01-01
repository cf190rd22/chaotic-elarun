/* Building a character from scratch (2024 rules): class, background, species, ability scores and
   languages, each a choice that waits on the Play screen until it is made, like level-up choices.
   Background and species are read from the DM database (fields and the traits in their text), and
   everything they give is tagged with where it came from, so choosing another one takes it away. */
import { newCharacter } from './character.js';
import { resolve, derive, ownedKey } from './engine.js';
import { usesFromText, readChoice, inlineOptions, featChoices, featChoicesAs, featInstanceName, usesTracker, freeCastOnSpell, freeCastRest, addTrackers, featureTrackers, columnTrackers, choiceColumnText, textTrackers, resetChanges, completePending, addProficiencies, castingChoice, unreadChoices, unreadPending , chooseFeatList } from './levelup.js';
import { fold, leadIn } from './text.js';
import { ABILITIES, ABILITY_FROM_NAME, SKILLS } from './rules-data.js';
import { arcanumLevels } from './spells.js';
import { featuresUpTo, replacedBy } from './library.js';
import { chargesTracker, onceTrackers } from './inventory.js';
import { equipmentTables, resolveItem } from './equipment.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const newId = () => 'b-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };
const num = (w) => WORDS[String(w).toLowerCase()] ?? (parseInt(w, 10) || null);

export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
export const POINT_COST = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
export const POINT_BUDGET = 27;
export const STANDARD_LANGUAGES = ['Common Sign Language', 'Draconic', 'Dwarvish', 'Elvish', 'Giant', 'Gnomish', 'Goblin', 'Halfling', 'Orc'];
export const RARE_LANGUAGES = ['Abyssal', 'Celestial', 'Deep Speech', 'Druidic', 'Infernal', 'Primordial', 'Sylvan', "Thieves' Cant", 'Undercommon'];

/** Points spent on a point-buy set (null if a score is outside 8-15). */
export function pointsSpent(base) {
  let t = 0;
  for (const ab of ABILITIES) { const v = POINT_COST[base[ab]]; if (v === undefined) return null; t += v; }
  return t;
}

/** 4d6, drop the lowest. */
export function roll4d6(rollDie) {
  const dice = [rollDie(6), rollDie(6), rollDie(6), rollDie(6)];
  const low = dice.indexOf(Math.min(...dice));
  return { dice, dropped: low, total: dice.reduce((a, b) => a + b, 0) - dice[low] };
}

/** A new character with the build steps waiting. */
export function startCharacter({ name, player = '', allowedSources = null } = {}) {
  const c = newCharacter({ name: name || 'New character', player, allowedSources });
  const step = (kind, title, extra = {}) => ({ id: newId(), kind, title, levelIndex: null, origin: 'build', build: true, ...extra });
  c.pending = [
    step('class0', 'Choose your class'),
    step('background', 'Choose your background'),
    step('species', 'Choose your species'),
    step('abilities', 'Set your ability scores'),
    step('languages', 'Choose two languages (you also know Common)', { count: 2 }),
  ];
  c.proficiencies.languages = ['Common'];
  return c;
}

/* ---------- reading backgrounds and species ---------- */

/** The three abilities a background can raise. */
export function backgroundAbilities(entry) {
  const t = String(entry?.fields?.['Ability Scores'] || '');
  return Object.entries(ABILITY_FROM_NAME).filter(([n]) => new RegExp('\\b' + n + '\\b', 'i').test(t)).map(([, k]) => k);
}

/** Species traits from "As a …, you have these special traits." onwards; options after a trait ending in ":" are kept with it. */
export function speciesTraits(entry) {
  const lines = String(entry?.text || '').split('\n').map((l) => l.trim());
  const start = lines.findIndex((l) => /you have (?:these|the following) special traits/i.test(l));
  const out = [];
  let opener = null;
  for (const l of start >= 0 ? lines.slice(start + 1) : []) {
    if (!l || /^\uFFFC$/.test(l)) continue;
    const li = leadIn(l);
    const last = out[out.length - 1];
    if (li && opener && (/\(/.test(li.name) || new RegExp('\\b' + li.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(opener.text) || (opener.options.length && li.name.split(' ').pop() === opener.options[0].name.split(' ').pop()) || new RegExp('\\b' + String(entry.name || '#').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(li.name))) {
      opener.options.push(li);
      continue;
    }
    if (li) {
      const t = { name: li.name, text: li.text, options: [] };
      out.push(t);
      opener = /:\s*$/.test(li.text) ? t : null;
    } else if (last) {
      // A later paragraph that opens a list ("Here are the transformation options:"): what follows are its options.
      const t = opener || last; t.text += '\n' + l; opener = /:\s*$/.test(l) && !opener ? t : null;
    }
  }
  // Its whole text with the options, for showing it (Celestial Revelation with its three transformations); options
  // you pick "each time" are not a choice made once when building.
  for (const t of out) { t.full = [t.text, ...t.options.map((o) => `${o.name}. ${o.text}`)].join('\n'); t.eachTime = /\beach time\b/i.test(t.text); }
  return out;
}

/** A table inside text: its name line, a header row and rows separated by tabs. */
export function textTable(text, name) {
  const L = String(text || '').split('\n');
  const i = L.findIndex((l) => fold(l.trim()) === fold(name));
  if (i < 0 || !L[i + 1] || !L[i + 1].includes('\t')) return null;
  const headers = L[i + 1].split('\t').map((x) => x.trim());
  const rows = [];
  for (let k = i + 2; k < L.length && L[k].includes('\t'); k++) rows.push(L[k].split('\t').map((x) => x.trim()));
  return { headers, rows };
}

/** Choices a species asks for, read from its traits and fields. */
export function speciesChoices(entry) {
  const out = [];
  const base = { levelIndex: null, origin: 'species' };
  if (/chosen when you select/i.test(entry?.fields?.Size || '')) {
    const sizes = (entry.fields.Size.match(/\b(Tiny|Small|Medium|Large)\b/g) || []).filter((v, i, a) => a.indexOf(v) === i);
    out.push({ ...base, kind: 'choice', title: `${entry.name}: size`, feature: 'Size', text: entry.fields.Size, count: 1, what: 'size', options: sizes.map((s) => ({ name: s, text: (new RegExp(s + '\\s*\\(([^)]*)\\)').exec(entry.fields.Size) || [])[1] || '' })) });
  }
  const traits = speciesTraits(entry);
  const cast = traits.map((t) => castingChoice(t.text, entry.name)).find(Boolean);
  if (cast) out.push({ ...base, ...cast });
  for (const t of traits) {
    const tbl = /choose (?:a|an|the|one) ([\w’' ]+?) from the ([A-Z][\w’' ]+?) table/i.exec(t.text);
    let m;
    if (tbl) {
      const table = textTable(entry.text, tbl[2]);
      if (table) out.push({ ...base, kind: 'choice', title: `${t.name}: choose a ${tbl[1]}`, feature: t.name, text: t.text, count: 1, what: tbl[1],
        options: table.rows.map((r) => ({ name: r[0], text: table.headers.slice(1).map((h, k) => `${h}: ${r[k + 1] || '—'}`).join('\n'), row: r, headers: table.headers })) });
    } else if (t.options.length >= 2 && !t.eachTime) {
      out.push({ ...base, kind: 'choice', title: `${t.name}: choose one`, feature: t.name, text: t.text, count: 1, what: t.name, options: t.options });
    } else if ((m = /proficiency in the ([A-Z][A-Za-z ]+(?:, [A-Z][A-Za-z ]+)*,? or [A-Z][A-Za-z ]+) skill/.exec(t.text))) {
      out.push({ ...base, kind: 'skills', title: `${t.name}: choose a skill`, feature: t.name, text: t.text, count: 1, from: Object.keys(SKILLS).filter((s) => new RegExp('\\b' + s + '\\b').test(m[1])) });
    } else if ((m = /proficiency in (one|two) skills? of your choice/i.exec(t.text))) {
      out.push({ ...base, kind: 'skills', title: `${t.name}: choose ${m[1]} skill${num(m[1]) > 1 ? 's' : ''}`, feature: t.name, text: t.text, count: num(m[1]) || 1, from: Object.keys(SKILLS) });
    } else if (/gain an? origin feat of your choice/i.test(t.text)) {
      out.push({ ...base, kind: 'feat', title: `${t.name}: an Origin feat`, feature: t.name, text: t.text, categories: ['Origin Feat'], suggest: (/(\w+) is recommended/.exec(t.text) || [])[1] || null });
    } else {
      const ch = readChoice(t.text);
      if (ch && !/cantrip|spell|abilit/i.test(ch.what)) out.push({ ...base, kind: 'choice', title: `${t.name}: choose ${ch.count} ${ch.what}`, feature: t.name, text: t.text, count: ch.count, what: ch.what, options: inlineOptions(t.text) });
      else { const u = unreadChoices(t.text).filter((x) => !/spellcasting ability|ability scores?/i.test(x)); if (u.length) out.push(...unreadPending(base, t.name, t.text, u)); }
    }
  }
  return out.map((p) => ({ id: newId(), ...p }));
}

/** Spells a species option gives (a lineage or legacy row): "You also know the X cantrip", and the Level 3 / Level 5 columns. */
export function lineageSpells(option, lib) {
  const out = [];
  const text = option.row ? option.row.slice(1).join('\n') : option.text;
  for (const m of String(text).matchAll(/know the ([A-Z][A-Za-z’' ]+?) cantrips?/g)) for (const n of m[1].split(/\s+and\s+/)) out.push({ name: n.trim(), level: 0 });
  if (option.row) option.headers.forEach((h, k) => {
    const lv = /^level (\d+)$/i.exec(h);
    if (lv && +lv[1] > 1 && option.row[k] && lib.find('spell', option.row[k])) out.push({ name: option.row[k], minLevel: +lv[1], level: null, free: true });
  });
  for (const m of String(option.text).matchAll(/always have the ([A-Z][A-Za-z’' ]+?) spell prepared/g)) out.push({ name: m[1], level: null, free: /without a spell slot/i.test(option.text) });
  return out;
}

/* ---------- removing what a background or species gave ---------- */

/** Take away everything tagged with an origin ('background' or 'species'), and its waiting choices. */
export function removeOrigin(c, origin) {
  const next = clone(c);
  const keep = (x) => !x || x.origin !== origin;
  next.feats = (next.feats || []).filter(keep);
  next.abilities.bonuses = (next.abilities.bonuses || []).filter(keep);
  next.spells = (next.spells || []).filter(keep);
  next.trackers = (next.trackers || []).filter(keep);
  if (next.custom) next.custom.features = (next.custom.features || []).filter(keep);
  if (next.inventory) {
    const gone = next.inventory.filter((x) => !keep(x)).map((x) => x.chargesKey).filter(Boolean);
    next.inventory = next.inventory.filter(keep);
    next.trackers = next.trackers.filter((t) => !gone.includes(t.key));
  }
  next.pending = (next.pending || []).filter((p) => p.origin !== origin || p.build);
  const o = (next.origins || {})[origin] || {};
  if (o.gp) next.currency = { ...(next.currency || {}), gp: Math.max(0, (+(next.currency || {}).gp || 0) - o.gp) };
  for (const s of o.expertise || []) if (next.proficiencies.skills[s] === 2) next.proficiencies.skills[s] = 1;
  for (const s of o.skills || []) if (next.proficiencies.skills[s] === 1) delete next.proficiencies.skills[s];
  if ((o.saves || []).length) next.proficiencies.saves = (next.proficiencies.saves || []).filter((x) => !o.saves.includes(x));
  for (const k of ['armor', 'weapons']) { const drop = new Set((o.grants || []).map(fold)); if (drop.size) next.proficiencies[k] = (next.proficiencies[k] || []).filter((x) => !drop.has(fold(x))); }
  for (const k of ['tools', 'languages']) {
    const drop = new Set((o[k] || []).map(fold));
    next.proficiencies[k] = (next.proficiencies[k] || []).filter((x) => !drop.has(fold(x)));
  }
  next.origins = { ...(next.origins || {}), [origin]: {} };
  // The spell list a removed feat was taken with goes with it ("Magic Initiate (Druid)").
  if (next.featLists) for (const k of Object.keys(next.featLists)) if (!next.feats.some((f) => f.name === k)) delete next.featLists[k];
  return next;
}

const lvOf = (e) => { const v = String(e?.fields?.Level ?? e?.level ?? ''); return /cantrip|^0$/i.test(v) ? 0 : parseInt(v, 10) || 0; };
const remember = (c, origin, key, values) => {
  if (!values.length) return;
  c.origins = c.origins || {};
  const o = (c.origins[origin] = c.origins[origin] || {});
  o[key] = [...(o[key] || []), ...values];
};
/** Brought in from D&D Beyond or the old sheet (not built here; an Import check from a library update doesn't count). */
const isImported = (c) => !!(c.importedFrom || c.importedAs || /^(D&D Beyond|the old sheet)$/.test(c.importCheck?.from || ''));
/**
 * Its ability scores are still the totals the import brought: nothing yet records where any increase came from (no
 * Creation check, no increase on the sheet). Increases chosen now are already in those totals.
 */
export const scoresAreTotals = (c) => isImported(c) && !c.creationChecked && !(c.abilities?.bonuses || []).length;
/**
 * Mends an imported character that an earlier version got wrong, once:
 *  - the background's increases added on top of totals that already held them (scores 1 or 2 too high);
 *  - its Origin feat added a second time ("Lucky (2nd)") next to the one the import listed;
 *  - D&D Beyond's AC kept in place of the sheet's own (now worked out, with the difference on the Import check),
 *    after putting on the armour that gives D&D Beyond's AC, as a new import does;
 *  - D&D Beyond's HP kept as a hidden adjustment (now the sheet's own, the difference on the Import check).
 * Returns { character, notes }.
 */
export function mendImport(c, lib, { wear = null } = {}) {
  if (!isImported(c) || c.importMended) return { character: c, notes: [] };
  const next = clone(c), notes = [];
  next.importMended = 1;
  if (!next.creationChecked) {
    const bg = (next.abilities?.bonuses || []).filter((b) => b.origin === 'background');
    if (bg.length) {
      for (const b of bg) next.abilities.base[b.ab] = (+next.abilities.base[b.ab] || 0) - (+b.value || 0);
      notes.push(`Ability scores: your background's ${bg.map((b) => `${b.ab} +${b.value}`).join(', ')} had been added on top of the imported scores, which already included ${bg.length > 1 ? 'them' : 'it'}. Taken back off, so ${bg.map((b) => `${b.ab} ${(+next.abilities.base[b.ab]) + (+b.value)}`).join(' and ')} as imported.`);
    }
  }
  // A feat twice: the import's and the background's "(2nd)": one feat, the background's, under its own name.
  for (const f of [...(next.feats || [])]) {
    const m = /^(.*) \(2nd\)$/.exec(f.name || ''); if (!m || f.origin !== 'background') continue;
    const twin = next.feats.find((x) => x !== f && !x.origin && x.levelIndex == null && !x.from && fold(x.name) === fold(m[1]));
    if (!twin) continue;
    next.feats = next.feats.filter((x) => x !== twin);
    const old = f.name; f.name = twin.name;
    const swap = (o) => { for (const k of Object.keys(o || {})) { if (o[k] === old) o[k] = twin.name; } };
    for (const x of next.spells || []) swap(x);
    for (const x of next.trackers || []) swap(x);
    for (const x of next.custom?.features || []) swap(x);
    for (const x of next.pending || []) swap(x);
    notes.push(`${twin.name} was on the sheet twice (from the import, and again from your background): now once, as your background's Origin feat.`);
  }
  const ic = next.importCheck;
  if (ic && next.importedFrom === 'D&D Beyond') {
    ic.ddb = ic.ddb || {};
    // D&D Beyond's AC, kept as the AC: the sheet's own from now on; first, put on what gives D&D Beyond's AC.
    if (next.acBase && next.acSource !== 'calc' && next.acSource !== 'old') {
      if (ic.ddb.ac == null) ic.ddb.ac = +next.acBase;
      next.acSource = 'calc';
      if (wear) { const w = wear(next, lib, ic.ddb.ac); if (w.note) { next.inventory = w.character.inventory; notes.push(w.note); } }
    }
    // D&D Beyond's HP, kept as a hidden adjustment: the sheet's own from now on.
    const hpi = (ic.items || []).findIndex((x) => /^HP max: average per level gives \d+; D&D Beyond says \d+; difference/.test(x.text));
    if (hpi >= 0) {
      const m = /D&D Beyond says (\d+); difference ([+-]?\d+)/.exec(ic.items[hpi].text);
      if (m) { if (ic.ddb.hpMax == null) ic.ddb.hpMax = +m[1]; next.adjust = { ...(next.adjust || {}) }; next.adjust.hpMax = (+next.adjust.hpMax || 0) - +m[2]; if (!next.adjust.hpMax) delete next.adjust.hpMax; }
    }
    // The old one-off notes about AC and HP: the live comparison on the Import check replaces them.
    ic.items = (ic.items || []).filter((x) => !/^AC: D&D Beyond says \d+; worked out from your items/.test(x.text) && !/^HP max: average per level gives/.test(x.text));
  }
  if (notes.length && ic) ic.items = [...(ic.items || []), ...notes.map((text) => ({ text, done: false }))];
  return { character: next, notes };
}

/** The skills a background lists ("Sleight of Hand and Stealth"). */
const listedSkills = (e) => Object.keys(SKILLS).filter((s) => new RegExp('\\b' + s + '\\b', 'i').test(e?.fields?.['Skill Proficiencies'] || ''));
/**
 * Skills the current background lists that the character has but nothing recorded as the background's (an import that
 * gave them without saying where from), and that no species, feat or other origin claims. They are the background's.
 */
function unrecordedBackgroundSkills(c, lib) {
  const e = c.background ? resolve(c, lib, 'background', c.background).entry : null; if (!e) return [];
  const claimed = new Set(Object.values(c.origins || {}).flatMap((o) => o?.skills || []));
  return listedSkills(e).filter((s) => c.proficiencies?.skills?.[s] && !claimed.has(s));
}
/**
 * Mends a background that asked "you already had X; choose another" when X was only there because of that same
 * background (imported without a record of where its skills came from): the question goes, and X is recorded as the
 * background's, so changing the background later takes it away again. A question about a skill truly had from elsewhere stays.
 */
export function tidyBackgroundSkills(c, lib) {
  const pend = (c.pending || []).filter((p) => p.origin === 'background' && p.kind === 'skills' && /: you already had /.test(p.title || ''));
  if (!pend.length) return c;
  const stray = new Set(unrecordedBackgroundSkills(c, lib));
  let next = c;
  for (const p of pend) {
    const had = String(p.title).replace(/^.*?: you already had /, '').replace(/; choose another.*$/, '').split(/,\s*/).filter(Boolean);
    if (!had.length || !had.every((s) => stray.has(s))) continue;
    if (next === c) next = clone(c);
    next.pending = next.pending.filter((q) => q !== p && !(q.origin === p.origin && q.kind === p.kind && q.title === p.title));
    remember(next, 'background', 'skills', had);
  }
  return next;
}
const LIST_IN_NAME = /\s*\(([A-Z][a-z]+)\)\s*$/;
/**
 * A background's Origin feat recorded without the list the background names ("Magic Initiate" from Sage, whose
 * feat is "Magic Initiate (Wizard)"): given that list, renamed, its spells following. Runs on every visit; no-op otherwise.
 */
export function tidyBackgroundFeat(c, lib) {
  if (!c?.background) return c;
  let bg = null; try { bg = resolve(c, lib, 'background', c.background).entry; } catch { bg = null; }
  const want = String(bg?.fields?.Feat || '').trim(), m = want.match(LIST_IN_NAME);
  if (!m) return c;
  const base = want.replace(LIST_IN_NAME, '');
  const f = (c.feats || []).find((x) => x.origin === 'background' && !x.listChosen && fold(x.name) === fold(base));
  return f ? chooseFeatList(c, f.name, m[1]).character : c;
}
const dropBuildStep = (c, kind) => { c.pending = (c.pending || []).filter((p) => !(p.build && p.kind === kind)); };

/**
 * Choose (or change) the background: ability increases ([{ ab, value }], +2/+1 or +1/+1/+1 among its three),
 * its Origin feat (and what that feat asks for), its two skills and its tool.
 */
export function chooseBackground(c, lib, name, increases = [], custom = null) {
  const e = custom || resolve(c, lib, 'background', name).entry;
  if (!e) throw new Error(`${name} is not in your database`);
  // The old background's own skills go with it, even ones nothing recorded as its (a character imported from D&D Beyond).
  const stray = unrecordedBackgroundSkills(c, lib);
  // Scores still the totals an import brought (they already hold the background's increases): those come off the base.
  const inTotals = scoresAreTotals(c);
  const next = removeOrigin(c, 'background');
  for (const s of stray) if (next.proficiencies.skills?.[s] === 1) delete next.proficiencies.skills[s];
  // A background the player made (with the DM's agreement) is kept with the character, as homebrew is.
  if (custom) next.owned = { ...(next.owned || {}), [ownedKey('background', custom.name)]: custom };
  dropBuildStep(next, 'background');
  next.background = e.name;
  const allowedAb = backgroundAbilities(e);
  for (const x of increases) if (allowedAb.includes(x.ab) && +x.value) {
    next.abilities.bonuses.push({ ab: x.ab, value: +x.value, source: e.name, origin: 'background' });
    if (inTotals) next.abilities.base[x.ab] = (+next.abilities.base[x.ab] || 0) - +x.value;
  }
  const f = e.fields || {}, pending = [], base = { levelIndex: null, origin: 'background' };
  // Skills: the two listed; one the character already has is replaced by a choice.
  const listed = listedSkills(e);
  next.proficiencies.skills = { ...(next.proficiencies.skills || {}) };
  const got = listed.filter((s) => !next.proficiencies.skills[s]);
  for (const s of got) next.proficiencies.skills[s] = 1;
  remember(next, 'background', 'skills', got);
  if (got.length < listed.length) pending.push({ ...base, kind: 'skills', title: `${e.name}: you already had ${listed.filter((s) => !got.includes(s)).join(', ')}; choose another`, feature: 'Skill Proficiencies', text: f['Skill Proficiencies'], count: listed.length - got.length, from: Object.keys(SKILLS) });
  // Tool.
  const tp = String(f['Tool Proficiencies'] || '').trim();
  const tch = /choose (one|two) (?:kind|type)s? of ([A-Z][A-Za-z’' ]+)/i.exec(tp) || /\b(one|two) (?:kind|type)s? of ([A-Z][A-Za-z’' ]+?) of your choice/i.exec(tp);
  if (tch) pending.push({ ...base, kind: 'tools', title: `${e.name}: ${tch[1]} ${tch[2]}`, feature: 'Tool Proficiencies', text: tp, count: num(tch[1]) || 1, what: tch[2] });
  else if (/\bchoose\b|of your choice/i.test(tp)) pending.push({ ...base, kind: 'confirm', title: `${e.name}: check your tool choice`, feature: 'Tool Proficiencies', text: tp, sentences: [tp] });
  else if (tp && !/^none$/i.test(tp)) remember(next, 'background', 'tools', addProficiencies(next, { tools: [tp] }).tools);
  // Origin feat, with its own choices and uses.
  const featEntryName = String(f.Feat || '').trim();
  const featName = featEntryName && featInstanceName(next, featEntryName);
  // An imported character's feat list already has it (D&D Beyond lists every feat, the Origin feat too): that one is it.
  // D&D Beyond may list it without the list the background names ("Magic Initiate" for Sage's "Magic Initiate (Wizard)").
  const featBaseName = featEntryName.replace(LIST_IN_NAME, '');
  const imported = featEntryName && isImported(c) && next.feats.find((x) => !x.origin && x.levelIndex == null && !x.from && (fold(x.name) === fold(featEntryName) || fold(x.name) === fold(featBaseName)));
  if (imported) {
    imported.origin = 'background'; imported.from = e.name;
    const list = featEntryName.match(LIST_IN_NAME)?.[1];
    if (list && !LIST_IN_NAME.test(imported.name)) Object.assign(next, chooseFeatList(next, imported.name, list).character);
  }
  else if (featName) {
    next.feats.push({ name: featName, origin: 'background', from: e.name });
    const fe = lib.find('feat', featEntryName.replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', featEntryName);
    if (fe) {
      pending.push(...featChoicesAs(fe, featName).map((x) => ({ ...base, ...x })));
      const t = freeCastOnSpell(next, fe.name, fe) ? null : usesTracker(next, fe.name, fe.text, { origin: 'background' });
      if (t) next.trackers.push(t);
    }
  }
  // Choices in the background's own text (homebrew backgrounds with features): flagged to check.
  for (const t of [{ name: e.name, text: e.text || '' }, ...(e.sections || []).flatMap((x) => x.items || [])]) {
    const u = unreadChoices(t.text).filter((x) => !/ability scores?|\bincrease\b|starting equipment|\bgp\b/i.test(x));
    if (u.length) pending.push(...unreadPending(base, t.name, t.text, u));
  }
  if (custom) {   // 50 GP to buy equipment with
    next.currency = { ...(next.currency || {}), gp: (+(next.currency || {}).gp || 0) + 50 };
    next.origins = next.origins || {}; next.origins.background = { ...(next.origins.background || {}), gp: ((next.origins.background || {}).gp || 0) + 50 };
  } else if (f.Equipment) pending.push({ ...base, kind: 'equipment', source: 'background', title: `Background (${e.name}): starting equipment`, feature: 'Equipment', text: f.Equipment });
  const withIds = pending.map((p) => ({ id: newId(), ...p }));
  next.pending = [...next.pending, ...withIds];
  return { character: next, pending: withIds, feat: featName || null };
}

/** Choose (or change) the species: its choices (lineage, size, skills, Origin feat) and limited-use traits. */
export function chooseSpecies(c, lib, name) {
  const e = lib.find('species', name);
  if (!e) throw new Error(`${name} is not in your database`);
  const next = removeOrigin(c, 'species');
  if (next.castAbility) delete next.castAbility[c.species];
  dropBuildStep(next, 'species');
  next.species = e.name;
  const pending = speciesChoices(e);
  const trackers = [];
  // Cantrips a trait gives outright ("You know the Thaumaturgy cantrip").
  for (const t of speciesTraits(e)) for (const m of t.text.matchAll(/^You know the ([A-Z][A-Za-z’' ]+?) cantrips?/g)) {
    for (const n of m[1].split(/\s+and\s+/)) next.spells.push({ name: n.trim(), from: e.name, prepared: true, always: true, origin: 'species' });
    // "Charisma is your spellcasting ability for it": one ability, nothing to choose.
    const one = /^(?:[^.]*\.\s*)*?(Intelligence|Wisdom|Charisma) is your spellcasting ability for (?:it|them)/.exec(t.text);
    if (one) next.castAbility = { ...(next.castAbility || {}), [e.name]: ABILITY_FROM_NAME[one[1].toLowerCase()] };
  }
  for (const t of speciesTraits(e)) {
    // A lineage's or legacy's "cast it once without a spell slot" is counted on the spell (its Free tag), not a tracker.
    if (/lineage|legacy/i.test(t.name)) continue;
    const tr = usesTracker({ trackers: [...next.trackers, ...trackers] }, t.name, t.text, { origin: 'species' });
    if (tr) trackers.push(tr);
  }
  next.trackers = [...next.trackers, ...trackers];
  next.pending = [...next.pending, ...pending];
  return { character: next, pending, trackers };
}

/** A species option was picked (lineage, legacy, ancestry): add its spells and uses. Called after chooseOptions. */
export function applySpeciesOption(c, lib, option) {
  const next = clone(c);
  const tr = usesTracker(next, option.name, option.text, { origin: 'species' });
  if (tr) next.trackers.push(tr);
  const spells = lineageSpells(option, lib);
  // "Cast it without a spell slot a number of times equal to your Proficiency Bonus" (Forest Gnome): the one free spell's casts are the tracker's uses.
  const shared = tr && spells.filter((s) => s.free).length === 1 && /number of times/i.test(option.text || '') ? tr.key : null;
  for (const s of spells) {
    if ((next.spells || []).some((x) => fold(x.name) === fold(s.name))) continue;
    next.spells.push({ name: s.name, from: next.species, prepared: true, always: true, origin: 'species', ...(s.minLevel ? { minLevel: s.minLevel } : {}), ...(s.free ? { free: { used: false, reset: 'long', ...(shared ? { tracker: shared } : {}) } } : {}) });
  }
  return next;
}

/** Set the base ability scores. method: 'standard' | 'pointbuy' | 'roll' | 'manual'. */
export function setAbilities(c, method, base, rolledSets = null) {
  const next = clone(c);
  next.abilities = { ...next.abilities, method, base: Object.fromEntries(ABILITIES.map((a) => [a, Math.max(1, Math.min(30, Math.floor(+base[a] || 10)))])) };
  if (rolledSets) next.abilities.rolledSets = rolledSets;
  dropBuildStep(next, 'abilities');
  return { character: next };
}

/** Languages beyond Common. */
export function chooseLanguages(c, names) {
  const next = clone(c);
  const have = new Set((next.proficiencies.languages || []).map(fold));
  const added = names.map((x) => x.trim()).filter((x) => x && !have.has(fold(x)) && have.add(fold(x)));
  next.proficiencies.languages = [...(next.proficiencies.languages || []), ...added];
  dropBuildStep(next, 'languages');
  return { character: next };
}

export { completePending };

/**
 * One item's trackers (its charges, its once-a-dawn uses), made where missing, as adding it here would have made them.
 * force: also brings back ones the player took away (they asked for this item to be checked). Changes next in place.
 */
function itemTrackerPass(next, lib, tables, it, { gone = new Set(), added = [], force = false } = {}) {
  const r = resolveItem(lib, tables, it);
  if (!r.magic) return r;
  const has = (k) => next.trackers.some((x) => x.key === k);
  const back = (k) => { if (force && gone.has(k)) { gone.delete(k); next.trackerDismissed = (next.trackerDismissed || []).filter((x) => x !== k); } };
  const tr = chargesTracker(it, r.magic);
  if (tr && (!it.chargesKey || (force && !has(it.chargesKey)))) {
    // Charges on an item that came in some other way (a D&D Beyond import, an old sheet). Shown only while the item is in
    // use (attuned where it needs it), as any item tracker. A build-up tracker starts empty.
    back(tr.key);
    if (!gone.has(tr.key) && !has(tr.key)) {
      addTrackers(next, [tr]); added.push(tr); it.chargesKey = tr.key;
      if (tr.buildUp) { next.play = next.play || {}; next.play.trackerUsed = { ...(next.play.trackerUsed || {}), [tr.key]: tr.max }; }
    }
  }
  const once = onceTrackers(it, r.magic);
  // The sheet's own "Name: Once a dawn" label from before: the item's name alone now. A label the player typed stays.
  for (const w of once) { const t = next.trackers.find((x) => x.key === w.key && x.auto); if (t && t.label !== w.label && t.label === `${it.name}: Once a ${t.reset || w.reset}`) t.label = w.label; }
  for (const t of once) { back(t.key); if (!gone.has(t.key) && !has(t.key)) { addTrackers(next, [t]); added.push(t); } }
  return r;
}

/**
 * A tracker made by hand for an item that has its own (named after it, not tied to it): one tracker, not two. The item's
 * own stays (it shows only while the item is equipped, or attuned where it needs it), keeping the uses spent on either and
 * the hand-made one's category and place. Returns the labels merged.
 */
function mergeItemTwins(next, only = null) {
  const merged = [];
  const used0 = (next.play && next.play.trackerUsed) || {};
  for (const it of next.inventory || []) {
    if (only && it.id !== only) continue;
    const own = next.trackers.filter((t) => t.auto && t.item === it.id);
    if (!own.length) continue;
    const nm = fold(it.name).trim();
    const dup = next.trackers.filter((t) => !t.auto && !t.item && !t.column && fold(t.label || '').trim().replace(/\s*:\s*(?:once a \w+|charges)$/, '') === nm);
    for (const h of dup) {
      // Matched to the item's tracker of the same kind: one use a day to a once tracker, charges to the charges one.
      const mine = own.find((t) => (+t.max || 0) === (+h.max || 0) && (!h.reset || !t.reset || t.reset === h.reset)) || (own.length === 1 ? own[0] : null);
      if (!mine) continue;
      const u = Math.max(+used0[h.key] || 0, +used0[mine.key] || 0);
      if (!mine.category && h.category) mine.category = h.category;
      next.trackers = next.trackers.filter((t) => t !== mine);
      next.trackers.splice(next.trackers.indexOf(h), 1, mine);
      next.play = next.play || {}; next.play.trackerUsed = { ...(next.play.trackerUsed || {}) };
      delete next.play.trackerUsed[h.key]; if (u) next.play.trackerUsed[mine.key] = u;
      merged.push(h.label);
    }
  }
  return merged;
}

/**
 * Items → Check: one item read again from the library on the spot. Its trackers made where missing (even ones taken
 * away), a hand-made twin merged in. Returns { character, added, had, merged, resolved }.
 */
export function checkItem(c, lib, id) {
  const next = clone(c);
  next.trackers = next.trackers || [];
  const it = (next.inventory || []).find((x) => x.id === id);
  if (!it) return { character: c, added: [], had: [], merged: [], resolved: null };
  const added = [];
  const resolved = itemTrackerPass(next, lib, equipmentTables(lib), it, { gone: new Set(next.trackerDismissed || []), added, force: true });
  const merged = mergeItemTwins(next, id);
  const had = next.trackers.filter((t) => t.item === id && !added.includes(t)).map((t) => t.label);
  return { character: next, added, had, merged, resolved };
}

/**
 * Add the trackers a character should have but doesn't (from its classes, subclasses, species and feats),
 * and keep "comes back on a short rest from level 5" style changes up to date. Trackers the player
 * deleted stay deleted. Returns { character, added }.
 */
export function syncTrackers(c, lib) {
  const next = clone(c);
  next.trackers = next.trackers || [];
  const gone = new Set(next.trackerDismissed || []);
  const d = derive(next, lib);
  const added = [];
  const push = (list) => { for (const t of list) if (t && !gone.has(t.key) && !next.trackers.some((x) => x.key === t.key)) { addTrackers(next, [t]); added.push(t); } };
  // An item's charges tracker made before its text was read in full: charges that come back at dusk or midday (not dawn),
  // or never by themselves, and a maximum that's a roll ("has 1d3 charges"). Only the sheet's own reading is put right:
  // a reset the player changed, and the number of charges, stay as they are.
  const tables = equipmentTables(lib);
  for (const t of next.trackers) {
    if (!t.auto || !t.item || t.reset !== 'dawn') continue;
    const it = (next.inventory || []).find((x) => x.id === t.item);
    if (it && it.chargesKey !== t.key) continue;
    const want = it && chargesTracker(it, resolveItem(lib, tables, it).magic);
    if (!want || want.reset === 'dawn') continue;
    t.reset = want.reset; t.note = want.note; if (want.roll) t.roll = want.roll;
  }
  // Items carried before the sheet read their charges and once-a-dawn properties: their trackers now.
  for (const it of next.inventory || []) itemTrackerPass(next, lib, tables, it, { gone, added });
  mergeItemTwins(next);
  // A column this sheet once tracked that counts choices, not uses (the Sojourner's Spirits): taken away.
  next.trackers = next.trackers.filter((t) => {
    if (!t.auto || !t.column) return true;
    const ce = resolve(next, lib, 'class', t.column.cls).entry;
    return !choiceColumnText((ce?.sections || []).flatMap((x) => x.items || []), t.column.name);
  });
  push(columnTrackers(next, lib, d));
  push(textTrackers(next, lib, d));
  // Mystic Arcanum: each arcanum spell has its own once-a-Long-Rest cast (on the spell), so no shared tracker.
  const arc = new Set(arcanumLevels(next, lib).map((a) => fold(a.feature)));
  const notArc = (t) => !(t && [t.link, t.label].some((x) => arc.has(fold(x || ''))));
  push(featureTrackers(next, lib, d).filter(notArc));
  // A feature another replaces (Ebon Blade's Death Coil for Lay On Hands): its tracker, made before, taken away.
  const rep = replacedBy(d.classes.flatMap((k) => [resolve(next, lib, 'class', k.cls).entry, k.subclass ? resolve(next, lib, 'subclass', k.subclass).entry : null].flatMap((e) => featuresUpTo(e, k.level))));
  next.trackers = next.trackers.filter((t) => !(t.auto && [t.link, t.label].some((x) => x && rep(x))));
  next.trackers = next.trackers.filter((t) => !t.auto || notArc(t));
  const sp = next.species ? lib.find('species', next.species) : null;
  if (sp) for (const t of speciesTraits(sp)) {
    if (/lineage|legacy/i.test(t.name)) continue;
    push([usesTracker(next, t.name, t.text, { origin: 'species' })]);
    // Made before the sheet read its starting level (Goliath's Large Form: "Starting at character level 5"): add the level.
    const u = usesFromText(t.name, t.text), key = u && 'use:' + fold(u.label).replace(/[^a-z0-9]+/g, '-');
    const had = u && u.minLevel && next.trackers.find((x) => x.key === key && x.auto && x.origin === 'species' && !x.minLevel);
    if (had) had.minLevel = u.minLevel;
  }
  for (const f of next.feats || []) {
    const fe = lib.find('feat', String(f.name).replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', f.name);
    if (fe && !freeCastOnSpell(next, fe.name, fe)) push([usesTracker(next, fe.name, fe.text, f.levelIndex !== undefined && f.levelIndex !== null ? { levelIndex: f.levelIndex } : { origin: f.origin || 'feat' })]);
  }
  // A tracker this sheet made for a feat whose free cast is counted on its spell (Magic Initiate): taken away again.
  for (const f of next.feats || []) {
    const fe = lib.find('feat', String(f.name).replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', f.name);
    if (!fe || !freeCastOnSpell(next, fe.name, fe)) continue;
    const mine = (t) => t.auto && [fe.name, f.name].some((n) => fold(t.link || '') === fold(n));
    next.trackers = next.trackers.filter((t) => !mine(t));
    // Its levelled spell gets the once-a-Long-Rest free cast instead (a character brought over from the old sheet).
    const fr = freeCastRest(fe.text) || (/without (?:expending )?a spell slot/i.test(fe.text || '') ? { reset: 'long' } : null);
    for (const sp of next.spells || []) if (fold(sp.from || '') === fold(f.name) && lvOf(lib.find('spell', sp.name)) > 0 && !sp.free && fr) sp.free = { used: false, reset: fr.reset };
  }
  // Made by an earlier version for a lineage or legacy trait: its free casts are on the spells (Free tag).
  next.trackers = next.trackers.filter((t) => !(t.auto && t.origin === 'species' && /lineage|legacy/i.test(t.link || t.label || '')));
  const rc = resetChanges(next, lib, d, next.trackers);
  for (const t of next.trackers) { if (rc[t.key]) t.resetAt = rc[t.key]; }
  // An imported tracker the database's own one has replaced (an old sheet's "Bardic Inspiration (!)"): the import note
  // about fixing that old tracker no longer applies, so it is ticked off.
  const bareN = (s) => fold(String(s || '').replace(/\([^)]*\)/g, '')).trim();
  const auto = new Set(next.trackers.filter((t) => t.auto).flatMap((t) => [bareN(t.label), bareN(t.link)]).filter(Boolean));
  const own = new Set(next.trackers.filter((t) => !t.auto).map((t) => fold(t.label || '').trim()));
  for (const n of next.importCheck?.items || []) {
    if (n.done) continue;
    const m = /^([^:]{3,60}):\s.*\b(uses|rest)\b/i.exec(n.text || '');
    if (m && !own.has(fold(m[1]).trim()) && auto.has(bareN(m[1]))) { n.done = true; n.auto = 'replaced by the database tracker'; }
  }
  return { character: next, added };
}

/**
 * A custom background built the way every 2024 background is: three ability scores, an Origin feat, two
 * skills, one tool and 50 GP of equipment. (The database has no rule for this: it's for the DM to allow.)
 */
export function customBackground({ name, abilities, feat, skills, tool, text = '' }) {
  const full = { STR: 'Strength', DEX: 'Dexterity', CON: 'Constitution', INT: 'Intelligence', WIS: 'Wisdom', CHA: 'Charisma' };
  return { id: 'custom-bg-' + fold(name).replace(/[^a-z0-9]+/g, '-'), type: 'background', name, source: 'Custom (DM approved)', tags: ['custom'],
    fields: { 'Ability Scores': abilities.map((a) => full[a] || a).join(', '), Feat: feat, 'Skill Proficiencies': skills.join(' and '), 'Tool Proficiencies': tool || 'None', Equipment: '50 GP' },
    sections: [], text: text || `A custom background: ${abilities.join(', ')}; ${feat}; ${skills.join(' and ')}; ${tool || 'no tool'}; 50 GP.` };
}

/* ----- Adding a feat by hand (with the DM's say-so), outside a level-up or a background ----- */
/** A waiting feat choice whose feat, ability increases, spells and trackers can all be taken away again. */
export function addFeatByHand(c) {
  const next = clone(c);
  const id = newId(), origin = 'manual:' + id;
  next.pending = [...(next.pending || []), { id, kind: 'feat', origin, title: 'Add a feat', feature: 'Added by hand', categories: [], levelIndex: null }];
  return { character: next, id };
}
/** A feat the database doesn't have: a name and its text, kept on the character. */
export function addOwnFeat(c, name, text = '') {
  const next = clone(c);
  name = String(name || '').trim();
  if (!name) return next;
  next.feats = [...(next.feats || []), { name: featInstanceName(next, name), origin: 'manual:' + newId(), from: 'Added by hand', text: String(text || '') }];
  return next;
}
/** Takes away a feat added by hand, with everything it gave. */
export function removeHandFeat(c, name) {
  const f = (c.feats || []).find((x) => x.name === name && String(x.origin || '').startsWith('manual:'));
  if (!f) return c;
  const next = removeOrigin(c, f.origin);
  delete next.origins[f.origin];
  if (next.featLists) delete next.featLists[f.name];
  if (next.castAbility) delete next.castAbility[f.name];
  next.trackers = (next.trackers || []).filter((t) => !(t.auto && t.link === f.name));
  next.spells = (next.spells || []).filter((s) => s.from !== f.name);
  return next;
}
/** A waiting choice made by hand that was cancelled: removed, with its record. */
export function dropHandPending(c, id) {
  const p = (c.pending || []).find((x) => x.id === id);
  if (!p || !String(p.origin || '').startsWith('manual:')) return c;
  const next = clone(c);
  next.pending = next.pending.filter((x) => x.id !== id);
  if (next.origins) delete next.origins[p.origin];
  return next;
}

/**
 * Take back a choice made for a feature with options (Primal Order: Magician or Warden; Elven Lineage; Giant
 * Ancestry): the picked option, the weapon and armour training and the extra cantrip it gave, and a species
 * option's spells and uses. A class's own training stays. The caller then offers the choice again.
 */
export function clearOption(c, lib, feature, optionNames = []) {
  const next = clone(c);
  // The feature's picks, and any of its options kept under another heading (an older save, an import): picking
  // again must leave none behind, or the old one keeps working (Magician's Wisdom bonus after choosing Warden).
  const names = new Set(optionNames.map((n) => fold(n)));
  const isOld = (f) => f.group === feature || (names.size && names.has(fold(String(f.name || '').replace(/^.*:\s*/, ''))));
  const old = (next.custom?.features || []).filter(isOld);
  if (!old.length) return next;
  next.custom.features = next.custom.features.filter((f) => !isOld(f));
  undoOptions(next, lib, feature, old);
  for (const l of next.levels || []) if (l.choices && feature in l.choices) delete l.choices[feature];
  return next;
}

/** What picked options gave goes with them (already taken off the character's features): training, an extra
    cantrip's spells and its open choice, a lineage's spells and uses. Changes next in place. */
export function undoOptions(next, lib, feature, old) {
  // Training a class gives by itself (its fields) is kept: a Fighter/Druid keeps Martial weapons.
  const classFields = [...new Set((next.levels || []).map((l) => l.cls))].map((n) => lib.find('class', n)?.fields || {});
  const fromClass = (kind, name) => { const w = fold(name).split(' ')[0]; return classFields.some((f) => Object.entries(f).some(([k, v]) => new RegExp(kind, 'i').test(k) && fold(String(v)).includes(w))); };
  for (const o of old) {
    const t = String(o.text || '');
    const pr = next.proficiencies || {};
    for (const m of t.matchAll(/proficiency with ([A-Z][a-z]+) weapons/g)) if (!fromClass('weapon', m[1])) pr.weapons = (pr.weapons || []).filter((x) => fold(x) !== fold(`${m[1]} weapons`));
    for (const m of t.matchAll(/training with (Light|Medium|Heavy) armor/gi)) if (!fromClass('armor', m[1])) pr.armor = (pr.armor || []).filter((x) => fold(x) !== fold(`${m[1]} armor`));
    next.spells = (next.spells || []).filter((s) => fold(s.from || '') !== fold(o.name));
    next.pending = (next.pending || []).filter((p) => p.feature !== o.name);
    if (o.origin === 'species') {
      const gone = new Set(lineageSpells(o, lib).map((s) => fold(s.name)));
      next.spells = next.spells.filter((s) => !(gone.has(fold(s.name)) && (s.origin === 'species' || [feature, next.species].some((n) => n && fold(s.from || '') === fold(n)))));
      const u = usesFromText(o.name, o.text);
      if (u) { const key = 'use:' + fold(u.label).replace(/[^a-z0-9]+/g, '-'); next.trackers = (next.trackers || []).filter((x) => x.key !== key); }
    }
  }
}

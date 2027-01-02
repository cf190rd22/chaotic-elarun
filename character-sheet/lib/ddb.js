/* Reads a character sheet PDF exported from D&D Beyond into the new character record.
   The PDF is a fillable form: every value sits in a named field (CharacterName, AcrobaticsProf, spellName12...).
   pdfFields() reads those without a PDF library; fromDdb() turns them into a character, with the DM database's
   help where it has the class, species, items and spells. Nothing is written anywhere. */
import { matchImported } from './importmatch.js';
import { newCharacter } from './character.js';
import { fold } from './text.js';
import { derive } from './engine.js';
import { SKILLS, ABILITY_FROM_NAME } from './rules-data.js';
import { equipmentTables, mundane, resolveItem } from './equipment.js';
import { speciesChoices } from './build.js';
import { defences, parseDdbDefences } from './defences.js';
import { matchItem } from './inventory.js';

/* ---------------- reading the PDF's form fields ---------------- */

const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return s; };

/** A PDF string's text: UTF-16BE with a byte-order mark, else PDFDocEncoding (close enough to Latin-1). */
function decodeText(bin) {
  if (bin.charCodeAt(0) === 0xfe && bin.charCodeAt(1) === 0xff) {
    let s = '';
    for (let i = 2; i + 1 < bin.length; i += 2) s += String.fromCharCode((bin.charCodeAt(i) << 8) | bin.charCodeAt(i + 1));
    return s;
  }
  return bin;
}

/** The string token starting at s[i] ('(' literal or '<' hex): { text, end }. */
function readString(s, i) {
  if (s[i] === '<') {
    const j = s.indexOf('>', i);
    const hex = s.slice(i + 1, j).replace(/\s+/g, '');
    let bin = '';
    for (let k = 0; k < hex.length; k += 2) bin += String.fromCharCode(parseInt(hex.substr(k, 2).padEnd(2, '0'), 16));
    return { text: decodeText(bin), end: j + 1 };
  }
  let depth = 0, out = '', k = i;
  for (; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\') {
      const n = s[++k];
      const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
      if (n in map) out += map[n];
      else if (/[0-7]/.test(n)) { let o = n; while (o.length < 3 && /[0-7]/.test(s[k + 1])) o += s[++k]; out += String.fromCharCode(parseInt(o, 8)); }
      else if (n === '\r') { if (s[k + 1] === '\n') k++; }
      else if (n !== '\n') out += n;
      continue;
    }
    if (ch === '(') { if (depth++ > 0) out += ch; continue; }
    if (ch === ')') { if (--depth === 0) break; out += ch; continue; }
    out += ch;
  }
  return { text: decodeText(out), end: k + 1 };
}

/** Every /T (name) and /V (value) pair in a run of PDF objects. Strings are skipped whole, so "(/V)" in text is not read as a key. */
function fieldsIn(body, out) {
  const objRe = /\d+\s+\d+\s+obj\b/g;
  let m;
  while ((m = objRe.exec(body))) {
    const start = m.index + m[0].length, stop = body.indexOf('endobj', start);
    if (stop < 0) break;
    let t = null, v = null;
    for (let i = start; i < stop; i++) {
      const ch = body[i];
      if ((ch === '<' && body[i + 1] === '<') || (ch === '>' && body[i + 1] === '>')) { i++; continue; }   // a dictionary's << >>, not a hex string
      if (ch === '(' || ch === '<') { const r = readString(body, i); i = r.end - 1; continue; }
      if (ch === 's' && body.startsWith('stream', i) && /[\r\n]/.test(body[i + 6] || '')) break;   // stream data: not a dictionary
      if (ch !== '/' || !/[TV]/.test(body[i + 1]) || /[A-Za-z0-9]/.test(body[i + 2] || '')) continue;
      let j = i + 2; while (/\s/.test(body[j])) j++;
      if (body[j] !== '(' && !(body[j] === '<' && body[j + 1] !== '<')) continue;
      const r = readString(body, j);
      if (body[i + 1] === 'T') t = r.text; else v = r.text;
      i = r.end - 1;
    }
    if (t != null && v != null && !(t in out)) out[t] = v;
    objRe.lastIndex = stop;
  }
  return out;
}

/** The PDF's filled-in form fields: { fieldName: text }. Object streams (compressed) are opened where the browser can. */
export async function pdfFields(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const body = latin1(u8);
  if (!body.startsWith('%PDF')) throw new Error('Not a PDF file');
  const out = fieldsIn(body, {});
  if (Object.keys(out).length < 5 && /\/ObjStm/.test(body) && typeof DecompressionStream === 'function') {
    // Fields packed in compressed object streams: inflate each, then read its objects.
    const re = /\/Type\s*\/ObjStm[\s\S]*?\/First\s+(\d+)[\s\S]*?stream\r?\n/g;
    let m;
    while ((m = re.exec(body))) {
      const from = m.index + m[0].length, to = body.indexOf('endstream', from);
      try {
        const ds = new Blob([u8.subarray(from, to)]).stream().pipeThrough(new DecompressionStream('deflate'));
        const txt = latin1(new Uint8Array(await new Response(ds).arrayBuffer()));
        const first = +m[1], head = txt.slice(0, first).trim().split(/\s+/).map(Number);
        let objs = '';
        for (let k = 0; k < head.length; k += 2) { const a = first + head[k + 1], b = k + 3 < head.length ? first + head[k + 3] : txt.length; objs += `${head[k]} 0 obj ${txt.slice(a, b)} endobj\n`; }
        fieldsIn(objs, out);
      } catch { /* a stream we can't open: skip it */ }
    }
  }
  return out;
}

/** True when the fields look like a D&D Beyond character sheet. */
export const isDdbSheet = (f) => !!(f && f.CharacterName && (f['CLASS  LEVEL'] || f['CLASS LEVEL']));

/* ---------------- fields to a character ---------------- */

const tidy = (s) => String(s ?? '').replace(/\u2019/g, '’').trim();
const num = (s) => { const m = /-?[\d,]+(?:\.\d+)?/.exec(String(s ?? '')); return m ? +m[0].replace(/,/g, '') : null; };
const SKILL_FIELD = { 'Animal Handling': 'AnimalHandling', 'Sleight of Hand': 'SleightOfHand' };
const ABIL = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
const SAVE_FIELD = { STR: 'Str', DEX: 'Dex', CON: 'Con', INT: 'Int', WIS: 'Wis', CHA: 'Cha' };

/** "=== ARMOR === \nLight Armor, Medium Armor \n\n=== WEAPONS === ..." → { ARMOR: [...], ... } */
function sections(text) {
  const out = {};
  for (const m of String(text || '').matchAll(/===\s*([^=]+?)\s*===\s*([\s\S]*?)(?====|$)/g)) out[m[1].trim().toUpperCase()] = m[2].split(/\s*,\s*|\n+/).map((x) => x.trim()).filter(Boolean);
  return out;
}

/** "Bard 5 / Wizard 3" → [['Bard', 5], ['Wizard', 3]] */
export function classLevels(s) {
  return String(s || '').split(/\s*\/\s*/).map((x) => /^(.*?)\s+(\d+)$/.exec(x.trim())).filter(Boolean).map((m) => [m[1].trim(), +m[2]]);
}

/** The spell rows of the Spells page(s): [{ name, source, level, saveHit, time, range, comp, duration, notes, cls }] */
export function spellRows(f) {
  const rows = [];
  let level = 0;
  const headers = Object.keys(f).filter((k) => /^spellHeader\d+$/.test(k));
  // Which header each spell falls under: headers and rows share one running order on the form; the header text says the level.
  const order = [];
  for (const k of Object.keys(f)) {
    let m;
    if ((m = /^spellHeader(\d+)$/.exec(k))) order.push({ kind: 'h', text: f[k] });
    else if ((m = /^spellName(\d+)$/.exec(k))) order.push({ kind: 's', i: m[1] });
  }
  if (!headers.length) level = null;
  for (const o of order) {
    if (o.kind === 'h') { level = /cantrip/i.test(o.text) ? 0 : num(o.text); continue; }
    const g = (n) => tidy(f[`spell${n}${o.i}`]);
    const raw = g('Name'); if (!raw) continue;
    rows.push({
      name: raw.replace(/\s*\[R\]\s*$/i, '').trim(), ritual: /\[R\]/i.test(raw), source: g('Source'), level,
      saveHit: g('SaveHit'), time: g('CastingTime'), range: g('Range'), comp: g('Components'), duration: g('Duration'), notes: g('Notes'),
    });
  }
  return rows;
}

/**
 * The character: { character, notes }. lib is the DM database (createLibrary); without it the names are taken as written.
 */
/** What D&D Beyond lists under each feature of the PDF's (or pasted page's) features text, in order:
    [{ name: 'Expertise', picks: ['Persuasion', 'Performance'] }]. */
export function featurePicks(f) {
  const features = [f?.FeaturesTraits1, f?.FeaturesTraits2, f?.FeaturesTraits3, f?.FeaturesTraits4, f?.FeaturesTraits5, f?.FeaturesTraits6].filter(Boolean).join('\n');
  return [...features.matchAll(/^\s*\*\s*(?:\d+:\s*)?(.+?)\s*•[^\n]*\n((?:[ \t]*\|[^\n]*(?:\n|$))*)/gm)]
    .map((m) => ({ name: m[1].trim(), picks: [...m[2].matchAll(/^\s*\|\s*(.+?)\s*(?:•.*)?$/gm)].map((x) => x[1].trim()) }))
    .filter((x) => x.picks.length);
}
export function fromDdb(f, lib = null) {
  const notes = [], autoMatched = [];   // autoMatched: the sheet's own guesses, to say right or wrong on the Import check
  const find = (type, name) => (lib && name ? lib.find(type, name) : null);
  let c = newCharacter({ name: tidy(f.CharacterName) || 'Imported character', player: tidy(f['PLAYER NAME']) });
  c.importedFrom = 'D&D Beyond';

  // Classes and levels (D&D Beyond doesn't say in which order a multiclass took them: first class first).
  const cls = classLevels(f['CLASS  LEVEL'] || f['CLASS LEVEL']);
  for (const [name, n] of cls) {
    const e = find('class', name);
    const nm = e ? e.name : name;
    if (!e) notes.push(`${name} isn't in your database: its levels are recorded, its features will show once the DM adds it.`);
    for (let i = 0; i < n; i++) c.levels.push({ cls: nm, hp: { method: c.levels.length === 0 ? 'max' : 'avg' }, choices: {}, at: null });
  }
  if (cls.length > 1) notes.push(`Level order unknown: recorded as ${cls.map(([a, b]) => `${b} ${a}`).join(' then ')}.`);

  const features = [f.FeaturesTraits1, f.FeaturesTraits2, f.FeaturesTraits3, f.FeaturesTraits4, f.FeaturesTraits5, f.FeaturesTraits6].filter(Boolean).join('\n');
  const picked = [...features.matchAll(/^\s*\|\s*(.+?)\s*(?:•.*)?$/gm)].map((m) => m[1].replace(/\s*\([A-Za-z]+\)\s*$/, '').trim());
  // What D&D Beyond lists under each feature, in page order ("* Expertise" then "| Persuasion", "| Performance"):
  // the skills each one gave, so the sheet records them instead of asking.
  const statedPicks = featurePicks(f);
  const said = (name) => picked.some((p) => fold(p) === fold(name)) || new RegExp(`\\|\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(features);

  // Subclasses: the one of each class's (from the database) that the features name.
  for (const [name] of cls) {
    const k = c.levels.find((l) => fold(l.cls) === fold(name))?.cls || name;
    const sub = (lib?.subclassesOf?.(k) || []).find((s) => said(s.name));
    if (sub) { c.subclasses[k] = sub.name; continue; }
    const m = new RegExp(`\\*\\s*${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+Subclass[^\\n]*\\n+\\s*\\|\\s*([^\\n•(]+)`, 'i').exec(features);
    if (m) { c.subclasses[k] = m[1].trim(); notes.push(`Subclass ${m[1].trim()} isn't in your database: its features will show once the DM adds it.`); }
  }

  // Species, and its lineage / ancestry where the features name one of the database's options.
  const sp = find('species', tidy(f.RACE));
  c.species = sp ? sp.name : (tidy(f.RACE) || null);
  if (sp) {
    for (const p of speciesChoices(sp)) {
      if (p.kind !== 'choice') continue;   // the spellcasting ability is read separately below
      const o = (p.options || []).find((x) => said(x.name) || said(x.name.replace(/\s+(Lineage|Legacy|Ancestry)$/i, '')));
      if (!o) continue;
      c.custom.features.push({ name: o.name, text: o.text || '', group: p.feature, origin: 'species' });
    }
  }
  // The species' spellcasting ability ("High Elf - Charisma").
  const castAb = /Lineage Spells[^\n]*\n+\s*\|[^\n]*?-\s*(Intelligence|Wisdom|Charisma)\b/i.exec(features);
  if (castAb && c.species) c.castAbility = { ...(c.castAbility || {}), [c.species]: ABILITY_FROM_NAME[castAb[1].toLowerCase()] };
  const bg = tidy(f.BACKGROUND);
  const bge = find('background', bg);
  c.background = bge ? bge.name : null;

  // Ability scores: D&D Beyond's totals (they already include species, background and feat increases).
  c.abilities.method = 'manual';
  for (const a of ABIL) { const v = num(f[a]); if (v) c.abilities.base[a] = v; }
  // These are totals: the background's and feats' increases are in them. Choosing the background (or running the
  // Creation check) later takes those increases back off the base, so they're never counted twice.

  // Feats: the FEATS section of the features, plus feats chosen through a feature (Fighting Style).
  const featSec = /===\s*FEATS\s*===([\s\S]*?)(?====|$)/.exec(features)?.[1] || '';
  for (const m of featSec.matchAll(/^\s*\*\s*([^•\n]+?)\s*(?:•|$)/gm)) {
    if (/^attunement$/i.test(m[1].trim())) continue;   // D&D Beyond lists attunement slots here: not a feat
    const e = find('feat', m[1].trim());
    c.feats.push({ name: e ? e.name : m[1].trim() });   // kept by name when missing: the sheet finds it once the DM adds it
  }
  for (const p of picked) {
    const e = find('feat', p);
    if (e && !c.feats.some((x) => fold(x.name) === fold(e.name)) && /fighting style/i.test(e.fields?.Category || e.text || '')) c.feats.push({ name: e.name, from: 'Fighting Style' });
  }

  // Proficiencies: skills (P proficient, E expertise; H is Jack of All Trades, which the sheet works out), saves.
  for (const sk of Object.keys(SKILLS)) {
    const p = tidy(f[`${SKILL_FIELD[sk] || sk.replace(/\s+/g, '')}Prof`]).toUpperCase();
    if (p === 'P') c.proficiencies.skills[sk] = 1; else if (p === 'E') c.proficiencies.skills[sk] = 2;
  }
  const sec = sections(f.ProficienciesLang);
  c.proficiencies.armor = sec.ARMOR || [];
  c.proficiencies.weapons = sec.WEAPONS || [];
  c.proficiencies.tools = sec.TOOLS || [];
  c.proficiencies.languages = sec.LANGUAGES || [];
  if (lib) {
    const d0 = derive(c, lib);
    for (const a of ABIL) if (tidy(f[`${SAVE_FIELD[a]}Prof`]) && !d0.saves?.[a]?.prof) c.proficiencies.saves.push(a);
  }

  // Items: both equipment lists, the same item named twice counted together; attuned ones marked.
  const attuned = new Set(Object.keys(f).filter((k) => /^Attuned ?Name\d+$/.test(k)).map((k) => fold(tidy(f[k]))));
  const weapons = new Set(Object.keys(f).filter((k) => /^Wpn Name/.test(k)).map((k) => fold(tidy(f[k]))));
  const tables = lib ? equipmentTables(lib) : null;
  const byName = new Map();
  const eqKeys = Object.keys(f).filter((k) => /^Eq Name\d+$/.test(k)).sort((a, b) => num(a) - num(b));
  for (const k of eqKeys) {
    const name = tidy(f[k]); if (!name) continue;
    const i = num(k), qty = Math.max(1, num(f[`Eq Qty${i}`]) || 1), w = num(f[`Eq Weight${i}`]);
    const key = fold(name);
    if (byName.has(key)) { byName.get(key).qty += qty; continue; }
    // Matched by name, as gear ("Rations (1 day)"), as "Item (Scimitar)", as a magic item on a weapon ("Vorpal
    // Scimitar": Vorpal Sword), or as the one item whose text names it ("Mac-Fuirmidh Cittern": Instrument of the Bards).
    const plusless = name.replace(/,?\s*\+\d+\s*$/, '');
    let mt = lib ? matchItem(lib, name, tables) || (plusless !== name ? matchItem(lib, plusless, tables) : null) : null;
    // D&D Beyond writes a magic weapon or armour as "Item, Base" ("Moon-Touched Sword, Scimitar"): the database may have it
    // as "Moon-Touched Scimitar" or "Moonblade (Scimitar)". Listed on the Import check to say right or wrong.
    const cm = !mt && lib ? /^(.+?),\s*([^,+]+?)$/.exec(plusless) : null;
    if (cm) for (const cand of [`${cm[1]} (${cm[2]})`, cm[1].replace(/\b(Sword|Weapon|Armor|Armour|Axe|Bow|Blade|Hammer)$/i, cm[2]), cm[1]]) {
      const hit = cand !== plusless ? matchItem(lib, cand, tables) : null;
      if (hit?.entry) { mt = { ...hit, how: 'variant' }; if (!mt.base && tables && mundane(tables, cm[2])) mt.base = cm[2]; break; }
    }
    const it = { id: 'ddb-' + i, name, qty, equipped: attuned.has(key) || weapons.has(key), attuned: attuned.has(key) };
    if (mt?.entry && mt.entry !== name) it.entry = mt.entry;
    if (mt?.base && fold(mt.base) !== key) it.base = mt.base;
    const baseRec = mt?.base && tables ? mundane(tables, mt.base) : null;
    const plus = /,?\s*\+(\d)\s*$/.exec(name);
    if (plus && baseRec && ['weapon', 'armor', 'shield'].includes(baseRec.kind)) it.bonus = +plus[1];
    if (!mt) { it.custom = true; if (w) it.weight = w / qty; }
    else if (mt.how === 'variant' || mt.how === 'text') autoMatched.push({ kind: 'item', ref: it.id, from: name, to: mt.entry, ...(mt.base ? { base: mt.base } : {}), how: mt.how, ok: false });
    byName.set(key, it);
  }
  c.inventory = [...byName.values()];
  c.currency = Object.fromEntries(['pp', 'gp', 'ep', 'sp', 'cp'].map((k) => [k, num(f[k.toUpperCase()]) || 0]).filter(([, v]) => v));

  // Weapon mastery picks (a class's Weapon Mastery, the Weapon Master feat): D&D Beyond lists them as "| Scimitar (Nick)".
  if (tables) {
    const seen = new Set();
    for (const block of features.split(/\n(?=\* )/)) {
      if (!/mastery propert/i.test(block)) continue;
      const head = (/^\*?\s*([^•\n]+?)\s*•/.exec(block.trim()) || [])[1] || 'Weapon Mastery';
      for (const m of block.matchAll(/^\s*\|\s*([^|(\n•]+?)\s*\(([A-Za-z]+)\)\s*•/gm)) {
        const w = tables.weapons.get(fold(m[1])) || [...tables.weapons.values()].find((x) => fold(x.name) === fold(m[1]));
        if (!w || seen.has(fold(w.name))) continue;
        seen.add(fold(w.name));
        c.custom.features.push({ name: w.name, text: `Mastery: ${w.mastery || m[2]}`, group: /mastery/i.test(head) ? head : `Weapon Mastery (${head})`, origin: c.feats.some((x) => fold(x.name) === fold(head)) ? 'feat' : 'class' });
      }
    }
  }

  // Spells: class spells prepared for their class; spells from an item, the species or a feat always prepared, from that source.
  const items = new Set(c.inventory.map((x) => fold(x.name)));
  const classOf = (src) => c.levels.find((l) => fold(l.cls) === fold(src))?.cls || null;
  const spells = new Map();
  for (const r of spellRows(f)) {
    const kcls = classOf(r.source);
    const from = kcls || (items.has(fold(r.source)) ? (c.inventory.find((x) => fold(x.name) === fold(r.source))?.name) : /lineage|legacy|ancestry|species|racial/i.test(r.source) ? c.species || r.source : r.source);
    const key = fold(r.name) + '|' + fold(from || '');
    const once = /\b1\s*\/\s*(LR|SR|long rest|short rest)\b/i.exec(r.notes);
    if (spells.has(key)) {   // the same spell twice: once with slots, once "1/LR" free
      const s = spells.get(key);
      if (once && !s.free) s.free = { used: false, reset: /S/i.test(once[1][0]) ? 'short' : 'long' };
      continue;
    }
    const s = { name: (find('spell', r.name)?.name) || r.name, from: from || '', prepared: true, always: !kcls };
    if (!kcls) s.origin = items.has(fold(r.source)) ? 'item' : /lineage|legacy|ancestry|species|racial/i.test(r.source) ? 'species' : 'feat';
    if (once) s[s.origin === 'item' ? 'single' : 'free'] = { used: false, reset: /^s/i.test(once[1]) ? 'short' : 'long' };
    const keepNote = r.notes.split(/\s*,\s*/).filter((x) => /charge|\d+\/(LR|SR)/i.test(x)).join(', ');
    if (keepNote && !(s.free || s.single)) s.notes = keepNote;
    // A fixed DC (an item's own) differs from the class's: kept on the spell.
    if (s.origin === 'item' && /\b[A-Z]{3}\s+\d+/.test(r.saveHit)) s.notes = [s.notes, `Save ${r.saveHit}`].filter(Boolean).join(' · ');
    if (lib && !find('spell', r.name)) s.data = { name: r.name, level: r.level ?? 0, fields: { Level: String(r.level ?? 0), 'Casting Time': r.time, Range: r.range, Components: r.comp, Duration: r.duration }, text: r.notes };
    spells.set(key, s);
  }
  c.spells = [...spells.values()];

  // Items with charges get a charges tracker: from the database item's text, or (an item not in the database)
  // from D&D Beyond's "1 Charge (7/7)" on its spells. A Charges count comes back at dawn unless the item says otherwise.
  c.trackers = c.trackers || [];
  for (const it of c.inventory) {
    let max = null, reset = 'dawn', regain = '';
    const r = lib && tables ? resolveItem(lib, tables, it) : null;
    if (r?.magic?.charges?.max) ({ max } = r.magic.charges), reset = r.magic.charges.reset ?? 'dawn', regain = r.magic.charges.regain || '';
    else for (const row of spellRows(f)) { const m = fold(row.source) === fold(it.name) && /\(\s*\d+\s*\/\s*(\d+)\s*\)/.exec(row.notes); if (m && /charge/i.test(row.notes)) { max = Math.max(max || 0, +m[1]); } }
    if (!max) continue;
    const key = 'item:' + it.id;
    c.trackers.push({ key, label: `${it.name}: charges`, type: max > 12 ? 'pool' : 'boxes', max, maxFormula: null, reset, minLevel: null, maxLevel: null, levelFrom: null, category: null, auto: true, item: it.id,
      note: regain ? `regains ${regain} at ${reset === 'long' ? 'a long rest' : reset || 'dawn'}` : r?.magic?.charges?.max ? '' : 'from D&D Beyond: check when it recharges' });
    it.chargesKey = key;
  }

  // HP: worked out by the sheet (2024 average per level). D&D Beyond's figure is kept to compare: any difference is
  // flagged on the Import check, where its number can be used instead.
  const hpMax = num(f.MaxHP);
  // Armour: D&D Beyond doesn't say what's worn; its AC does.
  const ac = num(f.AC);
  if (lib && ac) { const w = wearForAc(c, lib, ac); if (w.note) { c.inventory = w.character.inventory; notes.push(w.note); } }

  // What D&D Beyond says that the sheet has no box for: kept in Notes.
  const extra = [
    f.Defenses && `Defences: ${tidy(f.Defenses)}`,
    f.SaveModifiers && `Saving throw modifiers: ${tidy(f.SaveModifiers).replace(/\s*\n\s*/g, ' ')}`,
    f.AdditionalSenses && `Senses: ${tidy(f.AdditionalSenses)}`,
    f.Speed && !/^30 ft\.?(\s*\(Walking\))?$/i.test(tidy(f.Speed)) && `Speed: ${tidy(f.Speed)}`,
  ].filter(Boolean);
  c.custom.notes = [`Imported from D&D Beyond${f['EXPERIENCE POINTS'] ? ` (${tidy(f['EXPERIENCE POINTS']).replace(/[()]/g, '')})` : ''}.`, ...extra].join('\n');

  // Things the sheet doesn't apply by itself: listed so they get sorted.
  // Defences: what the sheet finds itself from your features and items; anything else D&D Beyond lists is added (and said).
  if (lib && f.Defenses && tidy(f.Defenses)) {
    const DF = defences(c, lib), key = (w) => fold(String(w).replace(/\s*\(condition\)$/i, ''));
    const have = (k, w) => DF[k].some((e) => key(e.what) === key(w));
    const theirs = parseDdbDefences(f.Defenses.replace(/\s*•\s*/g, ', ').replace(/^(\w+),\s*/gm, '$1 - '));
    const found = theirs.filter((x) => have(x.kind, x.what)), extra = theirs.filter((x) => !have(x.kind, x.what));
    c.defences = extra.map((x, i) => ({ id: `ddb${i}`, kind: x.kind, what: x.what, why: 'D&D Beyond' }));
    if (found.length) notes.push(`Defences from D&D Beyond found by the sheet with their reasons: ${found.map((x) => x.what).join(', ')} (Stats → Defences).`);
    if (extra.length) notes.push(`Defences from D&D Beyond the sheet couldn't find a reason for, added as "D&D Beyond": ${extra.map((x) => x.what).join(', ')}. Check where each comes from.`);
    if (!theirs.length) notes.push(`D&D Beyond's defences weren't in a form the sheet reads: "${tidy(f.Defenses)}". Add them on Stats → Defences.`);
  }
  if (f.SaveModifiers && tidy(f.SaveModifiers)) {
    const mine = lib ? defences(c, lib).saves.map((e) => `${e.what} (${e.why})`) : [];
    notes.push(`Saving throw notes on D&D Beyond: "${tidy(f.SaveModifiers).replace(/\s*\n\s*/g, ' ')}" (the PDF cuts this short). The sheet shows${mine.length ? `: ${mine.join('; ')}` : ' none'}. Check they match.`);
  }
  const guessed = (c.trackers || []).filter((t) => /from D&D Beyond/.test(t.note || '')).map((t) => t.label.replace(/: charges$/, ''));
  if (guessed.length) notes.push(`Charges taken from D&D Beyond, recharge set to dawn as a guess: ${guessed.join(', ')}. Check each item's rules.`);
  const masteries = c.custom.features.filter((x) => /weapon mastery/i.test(x.group || ''));
  if (masteries.length) notes.push(`Weapon mastery picks brought across: ${masteries.map((x) => x.name).join(', ')}.`);
  else if (/mastery propert/i.test(features)) notes.push('Weapon mastery: your feature or feat gives it, but no weapon pick was found in the PDF. Choose it on Features.');

  c.legacy = { from: 'ddb', fields: f };
  // Matched to the way the sheet records a character built here (feats' lists, a Savant's spellbook, where each skill came from).
  if (statedPicks.length) c.importPicks = statedPicks;
  if (lib) { const m = matchImported(c, lib); c = m.character; notes.push(...m.notes); }
  c.migrationNotes = notes;
  // Anything not in the database (items, spells, feats, background) is listed by the Import check itself, with a search to match it.
  c.importCheck = { from: 'D&D Beyond', at: new Date().toISOString().slice(0, 10), items: notes.map((text) => ({ text, done: false })), matches: autoMatched, ddb: ddbNumbers(f) };
  return { character: c, notes };
}

export const DDB_ABILITY = ABILITY_FROM_NAME;

/**
 * D&D Beyond doesn't say what's worn, nor what a named suit is made of ("Silver Eagle Studded Cuirass"); its AC does.
 * The armour (and Shield) you carry that gives that AC is put on: { character, note } (note empty when nothing fitted
 * or the sheet already agrees). Only what's worn is decided this way: the AC itself is always the sheet's own.
 */
export function wearForAc(c, lib, ac) {
  const tables = equipmentTables(lib);

    const kinds = [...tables.armor.values()];
    const madeOf = (name) => {
      const n = fold(name);
      return kinds.filter((a) => a.kind === 'armor' && n.includes(fold(a.name).replace(/\s*armou?r$/, '').split(' ')[0])).sort((a, b) => b.name.length - a.name.length)[0] || null;
    };
    const shieldOf = (name) => /\bshield\b/i.test(name) ? kinds.find((a) => a.kind === 'shield') : null;
    // What a piece is: its base, or (a magic suit from the database, "Silver Eagle Studded Cuirass") what the database
    // makes of it, or (one of your own) the armour its name names.
    const kindOf = (x, want) => {
      if (x.base) return kinds.find((k) => k.name === x.base && k.kind === want) || null;
      if (!x.custom) { const r = resolveItem(lib, tables, x); if (r?.kind === want) return r.rec || { name: x.name, kind: want }; }
      return want === 'armor' ? (x.custom ? madeOf(x.name) : null) : (x.custom ? shieldOf(x.name) : null);
    };
    const suits = c.inventory.map((x) => ({ x, a: kindOf(x, 'armor') })).filter((y) => y.a);
    const shields = c.inventory.map((x) => ({ x, a: kindOf(x, 'shield') })).filter((y) => y.a);
    const acWith = (suit, shield) => {
      const t = JSON.parse(JSON.stringify(c)); t.acSource = 'calc';
      for (const it of t.inventory) {
        if (suit && it.id === suit.x.id) { it.equipped = true; if (it.custom) { it.base = suit.a.name; delete it.custom; } }
        if (shield && it.id === shield.x.id) { it.equipped = true; if (it.custom) { it.base = shield.a.name; delete it.custom; } }
      }
      return { t, ac: derive(t, lib).ac };
    };
    if (derive({ ...c, acSource: 'calc' }, lib).ac !== ac) {
      // Body armour first (alone, then with a Shield), a Shield alone last.
      const tries = [...suits.map((a) => [a, null]), ...suits.flatMap((a) => shields.map((b) => [a, b])), ...shields.map((b) => [null, b])];
      for (const [suit, shield] of tries) {
        const r = acWith(suit, shield);
        if (r.ac === ac) {
          return { character: { ...c, inventory: r.t.inventory }, note: `Wearing ${[suit && `${suit.x.name} (${suit.a.name})`, shield && shield.x.name].filter(Boolean).join(' and ')}: that gives D&D Beyond's AC ${ac}.` };
        }
      }
    }
  return { character: c, note: '' };
}

/* ---------------- D&D Beyond's numbers, kept to compare ---------------- */

const FULL = { STR: 'Strength', DEX: 'Dexterity', CON: 'Constitution', INT: 'Intelligence', WIS: 'Wisdom', CHA: 'Charisma' };
const SKILL_BOX = { 'Animal Handling': 'Animal', 'Sleight of Hand': 'SleightofHand' };
/** Every number the PDF prints that the sheet also works out: { ac, hpMax, pb, init, speed, scores, saves, skills, passives, casting }. */
export function ddbNumbers(f) {
  const v = (k) => { const key = Object.keys(f).find((x) => x.trim() === k); return key ? num(f[key]) : null; };
  const out = { ac: v('AC'), hpMax: v('MaxHP'), pb: v('ProfBonus'), init: v('Init'), speed: v('Speed'), scores: {}, saves: {}, skills: {}, passives: {}, casting: [] };
  for (const a of ABIL) { out.scores[a] = v(a); out.saves[a] = v(`ST ${FULL[a]}`); }
  for (const n of Object.keys(SKILLS)) out.skills[n] = v(SKILL_BOX[n] || n.replace(/\s+/g, ''));
  [['Perception', 'Passive1'], ['Insight', 'Passive2'], ['Investigation', 'Passive3']].forEach(([n, k]) => { out.passives[n] = v(k); });
  for (let i = 0; f[`spellCastingClass${i}`] !== undefined; i++) { const cls = tidy(f[`spellCastingClass${i}`]); if (cls) out.casting.push({ cls, dc: num(f[`spellSaveDC${i}`]), attack: num(f[`spellAtkBonus${i}`]) }); }
  return out;
}

/**
 * Where the sheet's own numbers differ from D&D Beyond's, worked out now (so fixing an item or a choice clears it):
 * [{ key, label, ours, theirs, signed, use?: 'ac' | 'hp', using? }]. ours is always the sheet's calculation; using says
 * D&D Beyond's number is in use instead (the player chose it).
 */
export function ddbDiffs(c, lib) {
  const t = c?.importCheck?.ddb; if (!t || !lib) return [];
  const useAc = !!(c.acBase && c.acSource === 'old'), useHp = +(c.importCheck.useDdb?.hp || 0);
  // The sheet's own figures: without D&D Beyond's AC or HP put in.
  const calc = JSON.parse(JSON.stringify(c));
  calc.acSource = 'calc';
  if (useHp) calc.adjust = { ...(calc.adjust || {}), hpMax: (+calc.adjust?.hpMax || 0) - useHp };
  const d = derive(calc, lib), out = [];
  const add = (key, label, ours, theirs, signed = true, extra = {}) => { if (theirs == null || ours == null) return; if (theirs !== ours || extra.using) out.push({ key, label, ours, theirs, signed, ...extra }); };
  add('ac', 'Armor Class', d.ac, t.ac, false, { use: 'ac', using: useAc });
  add('hp', 'Hit Point maximum', d.hpMax, t.hpMax, false, { use: 'hp', using: !!useHp });
  for (const a of ABIL) add('score:' + a, FULL[a], d.scores?.[a], t.scores?.[a], false);
  add('pb', 'Proficiency bonus', d.pb, t.pb);
  add('init', 'Initiative', d.initiative, t.init);
  add('speed', 'Speed', d.speed, t.speed, false);
  for (const a of ABIL) add('save:' + a, `${FULL[a]} save`, d.saves?.[a]?.bonus, t.saves?.[a]);
  for (const n of Object.keys(SKILLS)) add('skill:' + n, n, d.skills?.[n]?.bonus, t.skills?.[n]);
  for (const n of ['Perception', 'Insight', 'Investigation']) add('passive:' + n, `Passive ${n}`, d.passives?.[n], t.passives?.[n], false);
  for (const x of t.casting || []) {
    const cs = (d.casting || []).find((y) => fold(y.cls) === fold(x.cls));
    if (!cs) { out.push({ key: 'cast:' + x.cls, label: `${x.cls} spellcasting`, ours: null, theirs: null, text: `${x.cls} spellcasting isn't worked out by this sheet` }); continue; }
    add('dc:' + x.cls, `${x.cls} spell save DC`, cs.dc, x.dc, false);
    add('atk:' + x.cls, `${x.cls} spell attack`, cs.attack, x.attack);
  }
  // Ticked as checked: hidden until either number changes.
  const seen = c.importCheck.seen || {};
  return out.filter((x) => x.using || seen[x.key] !== `${x.ours}|${x.theirs}`);
}

/** Use D&D Beyond's AC or HP instead of the sheet's (on), or go back to the sheet's own (off). */
export function useDdbNumber(c, lib, which, on) {
  const t = c?.importCheck?.ddb; if (!t) return c;
  const next = JSON.parse(JSON.stringify(c));
  next.importCheck.useDdb = { ...(next.importCheck.useDdb || {}) };
  if (which === 'ac') {
    if (on) { next.acBase = t.ac; next.acBonuses = (next.acBonuses || []).filter((b) => b.manual); next.acSource = 'old'; } else next.acSource = 'calc';
  } else if (which === 'hp') {
    const had = +(next.importCheck.useDdb.hp || 0);
    next.adjust = { ...(next.adjust || {}) };
    const base = (+next.adjust.hpMax || 0) - had;
    if (on) {
      const calc = JSON.parse(JSON.stringify(next)); calc.adjust.hpMax = base;
      const delta = t.hpMax - derive(calc, lib).hpMax;
      next.adjust.hpMax = base + delta; next.importCheck.useDdb.hp = delta;
    } else { next.adjust.hpMax = base; delete next.importCheck.useDdb.hp; }
    if (!next.adjust.hpMax) delete next.adjust.hpMax;
  }
  return next;
}


/* The DM's export for one player: their character and a cut-down library with only what they can use
   or pick later. Nothing in the DM database is changed; this only chooses which entries go in the file.

   What goes in:
   - every class, subclass, species, background, feat, spell and magic item from the books the DM ticks;
   - the equipment chapters (Weapons, Armor, Adventuring Gear, Tools);
   - every entry the character already uses, whatever its book, so their sheet never breaks;
   - monsters only for three reasons: a Druid's Wild Shape Beasts (up to the highest Challenge Rating
     the Druid can ever reach, for their subclass), stat blocks their features and spells name
     ("the Bestial Spirit stat block", Find Familiar's forms) and their companions use, and stat blocks
     the DM adds by hand (a Hell Hound for Raggy).
   The character goes without its old-sheet record, the DM's export settings and anything token-like. */
import { EQUIPMENT_TABLES } from './library.js';
import { blockFromEntry, crValue, isBeast } from './statblock.js';
import { fold } from './text.js';

export const EXPORT_FORMAT = 'elarun-character-export';
const PLAYER_TYPES = ['class', 'subclass', 'species', 'background', 'feat', 'spell', 'item'];
const SECRET = /token|secret|password|passphrase|^pat$|apikey|api_key/i;
const sameSource = (a, b) => fold(a).replace(/[^a-z0-9]/g, '') === fold(b).replace(/[^a-z0-9]/g, '');

/** Books in the library with how many player entries each has (monster-only books are listed apart). */
export function librarySources(lib) {
  const map = new Map();
  for (const e of lib.all()) {
    // One book however its name is spelt (Player's / Player’s Handbook), under its commonest spelling.
    const name = e.source || '(no book)', k = fold(name).replace(/[^a-z0-9]/g, '');
    if (!map.has(k)) map.set(k, { source: name, player: 0, monsters: 0, names: {} });
    const s = map.get(k);
    s.names[name] = (s.names[name] || 0) + 1;
    if (PLAYER_TYPES.includes(e.type)) s.player++; else if (e.type === 'monster') s.monsters++;
  }
  for (const s of map.values()) { s.source = Object.entries(s.names).sort((a, b) => b[1] - a[1])[0][0]; delete s.names; }
  return [...map.values()].sort((a, b) => b.player - a.player || a.source.localeCompare(b.source));
}

/** Entries the character uses now: its classes, subclasses, species, background, feats, spells, items and companions' stat blocks. */
export function usedEntries(c, lib) {
  const out = new Map();
  const add = (e) => { if (e) out.set(e.id, e); };
  const find = (type, name) => (name ? lib.find(type, name) || (type === 'feat' ? lib.find(type, String(name).replace(/\s*\([^)]*\)\s*$/, '')) : null) : null);
  for (const l of c.levels || []) add(find('class', l.cls));
  for (const s of Object.values(c.subclasses || {})) add(find('subclass', s));
  add(find('species', c.species)); add(find('background', c.background));
  for (const f of c.feats || []) add(find('feat', f.name));
  for (const s of c.spells || []) add(find('spell', s.name));
  for (const it of c.inventory || []) add(find('item', it.entry || it.name));
  for (const m of c.companions || []) {
    if (m.ref?.type === 'monster') add(lib.find('monster', m.ref.name, m.ref.source));
    if (m.ref?.type === 'feature') add(find(m.ref.entryType, m.ref.entryName));
  }
  for (const t of EQUIPMENT_TABLES) add(lib.find('other', t));
  return [...out.values()];
}

/** Default books: those the character's entries come from, plus the Player's Handbook. */
export function defaultSources(c, lib) {
  const set = new Set(usedEntries(c, lib).filter((e) => e.type !== 'monster' && e.type !== 'other').map((e) => e.source));
  for (const s of librarySources(lib)) if (/^player.s handbook$/i.test(s.source)) set.add(s.source);
  return [...set];
}

/** The Druid's Wild Shape ceiling for the whole of their career: the Beast Shapes table at level 20, or
    a subclass rule such as "maximum Challenge Rating … equals your Druid level divided by 3". A Druid
    without a subclass yet gets the highest of the subclasses in the export. */
export function wildShapeCap(c, lib, subclassEntries) {
  if (!(c.levels || []).some((l) => /^druid$/i.test(l.cls))) return null;
  const druid = lib.find('class', 'Druid');
  const ws = (druid?.sections || []).flatMap((s) => s.items || []).find((it) => /^wild shape$/i.test(it.name));
  let cap = 0;
  for (const line of String(ws?.text || '').split('\n')) {
    const m = /^(\d+)\t\d+\t([\d/]+)\t/.exec(line);
    if (m) cap = Math.max(cap, m[2].includes('/') ? +m[2].split('/')[0] / +m[2].split('/')[1] : +m[2]);
  }
  const chosen = c.subclasses?.Druid || Object.entries(c.subclasses || {}).find(([k]) => /^druid$/i.test(k))?.[1];
  const subs = chosen ? [lib.find('subclass', chosen)].filter(Boolean) : subclassEntries.filter((e) => /^druid$/i.test(e.fields?.Class || ''));
  for (const s of subs) {
    const t = (s.sections || []).flatMap((x) => x.items || []).map((x) => x.text).join('\n') + (s.text || '');
    const m = /maximum Challenge Rating for the form equals your Druid level divided by (\d)/i.exec(t);
    if (m) cap = Math.max(cap, Math.floor(20 / +m[1]));
  }
  return cap || null;
}

/** Monster names a text points at: "uses the Bestial Spirit stat block", Find Familiar's "form you choose: Bat, Cat, …". */
function namedMonsters(text, byName) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/([A-Z][\w’'-]+(?: [A-Z][\w’'-]+){0,3}) stat block/g)) if (byName.has(fold(m[1]))) out.add(byName.get(fold(m[1])));
  if (/familiar/i.test(text)) {
    for (const list of String(text).matchAll(/(?:form you choose|special forms?|following forms?)[^:]*:\s*([^.]+)/gi))
      for (const w of list[1].split(/,\s*(?:or\s+)?|\s+or\s+/)) { const e = byName.get(fold(w.trim())); if (e) out.add(e); }
  }
  return out;
}
const entryText = (e) => [e.text || '', ...(e.sections || []).flatMap((s) => [s.intro || '', ...(s.items || []).map((i) => i.text || '')])].join('\n');

/**
 * Build the file for one player.
 * opts: { sources: [book], includeCharacter = true, formsFrom: 'all' | 'mm', monsters: [{ name, source }] }
 * Returns { file, summary: { byType, wildShape: { cap, count }, autoMonsters, extraMonsters, bytes } }.
 */
export function buildExport(c, lib, opts = {}) {
  const sources = opts.sources || defaultSources(c, lib);
  const picked = new Map();
  const add = (e, why) => { if (e && !picked.has(e.id)) picked.set(e.id, { e, why }); };
  for (const e of lib.all()) if (PLAYER_TYPES.includes(e.type) && sources.some((s) => sameSource(s, e.source || ''))) add(e, 'book');
  for (const e of usedEntries(c, lib)) add(e, 'used');
  for (const e of lib.all('rule')) add(e, 'rules');   // the conditions, for the info buttons

  const monsters = lib.all('monster');
  const byName = new Map(monsters.map((m) => [fold(m.name), m]));
  // Wild Shape (Druids only).
  const subclassEntries = [...picked.values()].map((x) => x.e).filter((e) => e.type === 'subclass');
  const cap = wildShapeCap(c, lib, subclassEntries);
  let wildCount = 0;
  if (cap != null) {
    for (const m of monsters) {
      if (opts.formsFrom === 'mm' && !/^monster manual$/i.test(m.source || '')) continue;
      const b = blockFromEntry(m);
      if (!b || !isBeast(b) || (crValue(b) ?? 99) > cap) continue;
      if (!picked.has(m.id)) { add(m, 'wild shape'); wildCount++; }
    }
  }
  // Stat blocks named by what goes in.
  const auto = new Set();
  for (const { e } of [...picked.values()]) if (['class', 'subclass', 'feat', 'spell', 'species'].includes(e.type)) for (const m of namedMonsters(entryText(e), byName)) if (!picked.has(m.id)) { add(m, 'named'); auto.add(m.name); }
  // Hand-picked by the DM.
  const extra = [];
  for (const x of opts.monsters || []) { const m = lib.find('monster', x.name, x.source); if (m) { if (!picked.has(m.id)) add(m, 'dm'); extra.push(m.name); } }

  const entries = [...picked.values()].map((x) => x.e);
  const byType = {};
  for (const e of entries) byType[e.type] = (byType[e.type] || 0) + 1;
  const file = {
    format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(),
    for: c.name, sources,
    character: opts.includeCharacter === false ? null : playerCopy(c),
    library: { entries },
  };
  const bytes = JSON.stringify(file).length;
  return { file, summary: { byType, wildShape: cap == null ? null : { cap, count: [...picked.values()].filter((x) => x.why === 'wild shape').length }, autoMonsters: [...auto], extraMonsters: extra, bytes } };
}

/** The character as the player gets it: no old-sheet record, no DM settings, nothing that looks like a key or token. */
export function playerCopy(c) {
  const copy = JSON.parse(JSON.stringify(c));
  delete copy.legacy; delete copy.dmExport;
  const scrub = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) { if (SECRET.test(k)) delete o[k]; else scrub(o[k]); }
  };
  scrub(copy);
  return copy;
}

/**
 * On the player's device: add a DM export's entries to the library already there (same id: the file's
 * copy wins). Returns the merged entry list.
 */
export function mergeLibrary(existing, incoming) {
  const map = new Map((existing || []).map((e) => [e.id, e]));
  for (const e of incoming || []) map.set(e.id, e);
  return [...map.values()];
}

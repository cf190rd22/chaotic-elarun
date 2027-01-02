/* Changing a character's inventory and coins. Like the other modules, every function returns a new
   character ({ character, events }) and never changes the one it was given. Items name what they
   are; their numbers come from the DM database (see equipment.js). */
import { attuneLimit, equipmentTables, resolveItem, magicInfo, mundane, startingOptions, equipmentText, listItems, wealthGp, COIN } from './equipment.js';
import { fold } from './text.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const newId = () => 'i-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const COINS = ['pp', 'gp', 'ep', 'sp', 'cp'];

/** A new inventory item. fields: { name, entry?, base?, bonus?, qty?, equipped?, attuned?, weight?, notes?, custom?, from?, origin?, levelIndex? } */
export function makeItem(fields) {
  const it = { id: newId(), name: String(fields.name || 'Item').trim(), qty: Math.max(1, +fields.qty || 1), equipped: !!fields.equipped, attuned: !!fields.attuned };
  for (const k of ['entry', 'base', 'bonus', 'weight', 'notes', 'desc', 'proficient', 'mastery', 'grip', 'attune', 'custom', 'from', 'origin', 'levelIndex', 'pack', 'chargesKey', 'ownOk', 'effects', 'nick']) if (fields[k] !== undefined && fields[k] !== null && fields[k] !== '') it[k] = fields[k];
  return it;
}

/** When an item's charges come back, for its note: 'dawn', 'dusk', 'midday' or 'a long rest'. */
export const regainWhen = (r) => (r === 'long' ? 'a long rest' : r || 'dawn');
/** A charges tracker for a magic item that has charges ("This wand has 7 charges… regains 1d6 + 1 expended charges daily at dawn"). */
export function chargesTracker(it, magic) {
  if (!magic?.charges?.max) return null;
  const ch = magic.charges;
  // Charges that build up (Scarlet Scourge, Timber): counts up from empty; + when it gains one, − when you spend one.
  if (ch.buildUp) return { key: 'item:' + it.id, label: `${it.name}: charges`, type: 'pool', max: ch.max, maxFormula: null, reset: '', minLevel: null, maxLevel: null, levelFrom: null, category: null,
    auto: true, item: it.id, buildUp: true, ...(ch.emptyOn ? { emptyOn: ch.emptyOn } : {}), ...(ch.roll ? { roll: ch.roll, rollStart: true } : {}),
    note: [`builds up to ${ch.max} charges: + when it gains one, − when you spend one`, ch.emptyOn ? `loses them all when you finish a ${ch.emptyOn === 'short' ? 'Short or Long' : 'Long'} Rest` : '', ch.roll ? `starts with ${ch.roll} charges: roll and set them` : ''].filter(Boolean).join('; ') };
  return { key: 'item:' + it.id, label: `${it.name}: charges`, type: magic.charges.max > 12 ? 'pool' : 'boxes', max: magic.charges.max, maxFormula: null,
    reset: magic.charges.reset ?? 'dawn', minLevel: null, maxLevel: null, levelFrom: null, category: null, auto: true, item: it.id,
    ...(magic.charges.roll ? { roll: magic.charges.roll } : {}),
    note: [magic.charges.regain ? `regains ${magic.charges.regain} at ${regainWhen(magic.charges.reset)}` : magic.charges.reset === '' ? "doesn't regain charges by itself" : '',
      magic.charges.roll ? `starts with ${magic.charges.roll} charges: roll and set them` : ''].filter(Boolean).join('; ') };
}

/** An item's once-a-dawn properties ("Luck", "Tree Form", or "Once a dawn" when unnamed): a one-use tracker each,
 * shown while the item is attuned (where it needs to be), back at dawn or dusk. */
export function onceTrackers(it, magic) {
  const list = magic?.once || [];
  // Named after the item alone when it has one such property and the book gives it no name ("Once a dawn" says nothing
  // the Dawn tag doesn't); a named property, or one of several, keeps its own name.
  const lab = (o) => (list.length === 1 && /^Once a /i.test(o.name) ? it.name : `${it.name}: ${o.name}`);
  return list.map((o, i) => ({ key: `item:${it.id}:once${i}`, label: lab(o), type: 'boxes', max: 1, maxFormula: null, reset: o.reset,
    minLevel: null, maxLevel: null, levelFrom: null, category: null, auto: true, item: it.id, note: `once, then not again until the next ${o.reset}` }));
}

/** Add an item (several when qty is given for a stack). Magic items with charges get a tracker. */
export function addItem(c, lib, fields) {
  const next = clone(c);
  next.inventory = next.inventory || [];
  const tables = equipmentTables(lib);
  // Same plain item already carried (and not magic, not equipped): add to the stack.
  const same = !fields.entry && !fields.custom && !fields.base && !fields.bonus && !fields.pack && next.inventory.find((x) => fold(x.name) === fold(fields.name) && !x.entry && !x.custom && !x.pack && x.origin === fields.origin && x.levelIndex === fields.levelIndex);
  const r0 = resolveItem(lib, tables, fields);
  if (same && r0.kind !== 'weapon' && r0.kind !== 'armor' && r0.kind !== 'shield') { same.qty += Math.max(1, +fields.qty || 1); return { character: next, item: same, events: [] }; }
  const it = makeItem(fields);
  next.inventory.push(it);
  const r = resolveItem(lib, tables, it);
  const events = [];
  const tr = chargesTracker(it, r.magic);
  if (tr) {
    next.trackers = [...(next.trackers || []), { ...tr, ...(it.origin ? { origin: it.origin } : {}), ...(it.levelIndex !== undefined ? { levelIndex: it.levelIndex } : {}) }];
    it.chargesKey = tr.key;
    // A build-up tracker starts empty: all of it "used" until it gains charges.
    if (tr.buildUp) { next.play = { ...(next.play || {}) }; next.play.trackerUsed = { ...(next.play.trackerUsed || {}), [tr.key]: tr.max }; next.stamps = { ...(next.stamps || {}), trackerUsed: new Date().toISOString() }; }
    events.push({ type: 'tracker', label: tr.label });
    if (tr.roll) events.push({ type: 'chargesRoll', key: tr.key, label: it.name, dice: tr.roll, ...(tr.rollStart ? { start: true, max: tr.max } : {}) });
  }
  const once = onceTrackers(it, r.magic).map((t) => ({ ...t, ...(it.origin ? { origin: it.origin } : {}) }));
  if (once.length) { next.trackers = [...(next.trackers || []), ...once]; for (const t of once) events.push({ type: 'tracker', label: t.label }); }
  return { character: next, item: it, events };
}

/** Remove an item, its charges tracker with it. */
export function removeItem(c, id) {
  const next = clone(c);
  const it = (next.inventory || []).find((x) => x.id === id);
  if (!it) return { character: c, events: [] };
  next.inventory = next.inventory.filter((x) => x.id !== id);
  if (it.chargesKey && String(it.chargesKey).startsWith('item:')) {
    next.trackers = (next.trackers || []).filter((t) => t.key !== it.chargesKey);
    if (next.play?.trackerUsed) delete next.play.trackerUsed[it.chargesKey];
  }
  // Its once-a-dawn trackers go with it.
  const own = (next.trackers || []).filter((t) => t.auto && t.item === id && String(t.key).startsWith(`item:${id}:`));
  if (own.length) { next.trackers = next.trackers.filter((t) => !own.includes(t)); for (const t of own) if (next.play?.trackerUsed) delete next.play.trackerUsed[t.key]; }
  return { character: dropItemSpells(next, c), events: [] };
}

/**
 * Spells cast from items that are no longer carried, taken off: when the last item of a name leaves Items (removed,
 * used up, given away), the spells "from" it go too. Spells from a class, feat or species are never touched.
 */
export function dropItemSpells(next, prev) {
  const key = (x) => fold(String(x || '')).trim();
  // Gone means taken out of Items (its id is no longer there), not renamed; and no other item of that name is left.
  const ids = new Set((next.inventory || []).map((x) => x.id)), still = new Set((next.inventory || []).map((x) => key(x.name)));
  const gone = new Set((prev.inventory || []).filter((x) => !ids.has(x.id)).map((x) => key(x.name)).filter((n) => !still.has(n)));
  if (!gone.size || !(next.spells || []).some((s) => s.from && gone.has(key(s.from)))) return next;
  return { ...next, spells: next.spells.filter((s) => !(s.from && gone.has(key(s.from)))) };
}

/**
 * Change an item: { qty, equipped, attuned, notes, name, base, bonus, weight }. Putting on armour takes off other
 * armour; taking up a Shield puts down another. Attuning past the limit of three is allowed but reported.
 */
export function updateItem(c, lib, id, patch) {
  const next = clone(c);
  const it = (next.inventory || []).find((x) => x.id === id);
  if (!it) return { character: c, events: [] };
  const events = [];
  const tables = equipmentTables(lib);
  if (patch.equipped === true) {
    const kind = resolveItem(lib, tables, it).kind;
    if (kind === 'armor' || kind === 'shield') for (const o of next.inventory) if (o !== it && o.equipped && resolveItem(lib, tables, o).kind === kind) { o.equipped = false; events.push({ type: 'unequipped', name: o.name }); }
  }
  // Putting on or taking off armour or a Shield makes an Armor Class kept from the old sheet wrong: work it out from now on.
  if (patch.equipped !== undefined && !!patch.equipped !== !!it.equipped && next.acBase && next.acSource !== 'calc'
    && ['armor', 'shield'].includes(resolveItem(lib, tables, it).kind)) {
    next.acSource = 'calc'; events.push({ type: 'acCalc' });
  }
  if (patch.attuned === true) {
    const count = next.inventory.filter((o) => o !== it && o.attuned && resolveItem(lib, tables, o).needsAttunement).length;
    const lim = attuneLimit(next);
    if (count >= lim) events.push({ type: 'blocked', reason: `that makes more than ${lim} attuned item${lim === 1 ? '' : 's'} (${next.attuneSlots ? 'the limit your DM set' : 'the usual limit'})` });
  }
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'qty') it.qty = Math.max(0, Math.floor(+v || 0));
    else if (v === '' || v === null || v === undefined) delete it[k];
    else it[k] = v;
  }
  if (it.qty === 0) return { ...removeItem(next, id), events: [...events, { type: 'usedUp', name: it.name }] };
  return { character: next, events };
}

/** Set coins: { pp, gp, ep, sp, cp } (only those given change). */
export function setCurrency(c, coins) {
  const next = clone(c);
  next.currency = { ...(next.currency || {}) };
  for (const k of COINS) if (coins[k] !== undefined) next.currency[k] = Math.max(0, Math.floor(+coins[k] || 0));
  return { character: next, events: [] };
}

/** Add (or with a negative amount, spend) gold pieces; spending breaks larger coins only as far as needed. */
export function addGold(c, gp) {
  const next = clone(c);
  const cur = { ...(next.currency || {}) };
  if (gp >= 0) cur.gp = (+cur.gp || 0) + gp;
  else {
    let owe = Math.round(-gp * 100);   // in copper
    const total = Math.round(wealthGp(cur) * 100);
    if (owe > total) return { character: c, events: [{ type: 'blocked', reason: 'not enough money' }] };
    for (const k of ['cp', 'sp', 'ep', 'gp', 'pp']) {
      const v = Math.round(COIN[k] * 100), have = +cur[k] || 0;
      const use = Math.min(have, Math.ceil(owe / v));
      cur[k] = have - use; owe -= use * v;
      if (owe <= 0) break;
    }
    // Change comes back in copper, silver and gold.
    let change = -owe;
    for (const k of ['gp', 'sp', 'cp']) { const v = Math.round(COIN[k] * 100); const n = Math.floor(change / v); if (n) { cur[k] = (+cur[k] || 0) + n; change -= n * v; } }
  }
  next.currency = cur;
  return { character: next, events: [] };
}

/* ---------- starting equipment ---------- */

/** The A / B (/ C) choices of a class or background. */
/** The table's name ("Arrows" for "Arrow"), but not a table-style inversion ("Clothes, Traveler’s"): keep what the kit says then. */
const shownName = (rec, listed) => (rec && !rec.name.includes(',') ? rec.name : listed);

export function equipmentChoices(lib, type, name) {
  return startingOptions(equipmentText(lib, type, name));
}

/**
 * Take one starting-equipment option: its items (packs opened into their contents, "Gaming Set (same as
 * above)" read from the tool the character chose) and its gold. tag: { origin } or { levelIndex }.
 */
export function takeStartingEquipment(c, lib, option, tag = {}, picks = {}) {
  let next = clone(c);
  const tables = equipmentTables(lib);
  const added = [];
  const tools = next.proficiencies?.tools || [];
  for (const it of option.items) {
    let name = it.name, detail = it.detail, qty = it.qty;
    // "Gaming Set (same as above)", "Musical Instrument of your choice", "Artisan’s Tools or Musical Instrument chosen for the tool proficiency above"
    const generic = /^(gaming set|musical instrument|artisan[’']s tools)/i.exec(name);
    if (generic) {
      const chosen = picks[name] || tools.find((t) => { const r = mundane(tables, t); return r && r.kind === 'tool' && (r.group ? fold(r.group).startsWith(fold(generic[1]).slice(0, 6)) : /artisan/i.test(generic[1]) && /(tools|supplies|utensils)$/i.test(t)); });
      if (chosen) { name = chosen; detail = ''; } else { name = name.replace(/\s+(of your choice|or .*|chosen .*)$/i, ''); detail = detail || 'your choice'; }
    }
    // "Druidic Focus (Quarterstaff)", "Arcane Focus (Quarterstaff)": the focus is that weapon.
    if (detail && mundane(tables, detail)?.kind === 'weapon') { name = mundane(tables, detail).name; detail = it.name + ' focus'; }
    else if (detail && /focus|symbol/i.test(name) && mundane(tables, `${name} (${detail})`)) { name = mundane(tables, `${name} (${detail})`).name; detail = ''; }
    const pack = tables.packs.get(fold(name).replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim());
    if (pack) {
      for (const p of pack) {
        const nm = shownName(mundane(tables, p.name), p.name);
        const r = addItem(next, lib, { name: nm, qty: p.qty * qty, pack: name, ...tag });
        next = r.character; added.push(`${p.qty * qty > 1 ? p.qty * qty + ' × ' : ''}${nm}`);
      }
      continue;
    }
    const plainName = shownName(mundane(tables, name), name);
    const r = addItem(next, lib, { name: plainName, qty, notes: detail || undefined, ...tag });
    next = r.character; added.push(`${qty > 1 ? qty + ' × ' : ''}${plainName}${detail ? ` (${detail})` : ''}`);
  }
  if (option.gp) next = addGold(next, option.gp).character;
  // Put on the first armour, Shield and weapons from the class kit.
  for (const kind of ['armor', 'shield']) {
    const first = next.inventory.find((x) => !x.equipped && Object.entries(tag).every(([k, v]) => x[k] === v) && resolveItem(lib, tables, x).kind === kind);
    if (first && !next.inventory.some((x) => x.equipped && resolveItem(lib, tables, x).kind === kind)) first.equipped = true;
  }
  // Weapons from the class kit go in hand; a background's only when nothing else is.
  const isWeapon = (x) => resolveItem(lib, tables, x).kind === 'weapon';
  if (tag.origin === undefined || !next.inventory.some((x) => x.equipped && isWeapon(x)))
    for (const x of next.inventory) if (Object.entries(tag).every(([k, v]) => x[k] === v) && isWeapon(x)) x.equipped = true;
  return { character: next, added, gp: option.gp };
}

/* ---------- consumables ---------- */

/** Healing a potion gives: "regain 2d4 + 2 Hit Points". */
export function potionHealing(lib, it) {
  const r = resolveItem(lib, equipmentTables(lib), it);
  const m = /regains? (\d+d\d+(?:\s*\+\s*\d+)?) Hit Points/i.exec(r.text || '');
  if (m) return m[1].replace(/\s+/g, '');
  // Greater, Superior, Supreme: the database keeps it in a field ("Hp Regained: 4d4 + 4"), the text points to a table.
  const e = it.custom ? null : (it.entry ? lib.find('item', it.entry) : lib.find('item', it.name));
  const f = Object.entries(e?.fields || {}).find(([k, v]) => /^(hp|hit points?) regained$|^healing$/i.test(k.trim()) && /^\s*\d+d\d+(\s*\+\s*\d+)?\s*$/.test(String(v)));
  return f ? String(f[1]).replace(/\s+/g, '') : null;
}

export { magicInfo, listItems };

/* ----- Matching an item's name to the DM database (D&D Beyond imports, items added before the DM added them) ----- */
const wordsRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * What an item called `name` is in the database: { entry?, base?, how } or null.
 *  - "Bag of Holding": the item itself;  "Rations (1 day)": the gear "Rations";
 *  - "Gentleman's Saber (Scimitar)": the item (if any) on a Scimitar;
 *  - "Vorpal Scimitar": Vorpal Sword, whose type lets it be a Scimitar;
 *  - "Mac-Fuirmidh Cittern": Instrument of the Bards, the one item whose text names it.
 */
/** "Potions of Healing" → ["Potion of Healing"]; "Javelins" → ["Javelin"]: each word made singular, one at a time. */
function singulars(n) {
  const w = n.split(/\s+/), out = [];
  w.forEach((x, i) => {
    const s = /[^aeiou]ies$/i.test(x) ? x.slice(0, -3) + 'y' : /(ss|us|is)$/i.test(x) ? '' : /s$/i.test(x) && x.length > 3 ? x.slice(0, -1) : '';
    if (s) out.push([...w.slice(0, i), s, ...w.slice(i + 1)].join(' '));
  });
  return out;
}
export function matchItem(lib, name, tables = equipmentTables(lib)) {
  const n = String(name || '').trim(); if (!n || !lib) return null;
  const e = lib.find('item', n);
  if (e) return { entry: e.name, how: 'name' };
  // A variant kept as its own entry: "Mac-Fuirmidh Cittern (Instrument of the Bards)".
  const variants = [...new Map(lib.all('item').filter((x) => /\)\s*$/.test(x.name) && fold(x.name.replace(/\s*\([^)]*\)\s*$/, '')) === fold(n)).map((x) => [fold(x.name), x])).values()];
  if (variants.length === 1) return { entry: variants[0].name, how: 'name' };
  const plain = n.replace(/\s*\([^)]*\)\s*$/, '').trim(), inner = (/\(([^)]+)\)\s*$/.exec(n) || [])[1];
  const m0 = mundane(tables, n) || (plain !== n ? mundane(tables, plain) : null);
  if (m0) return { base: m0.name, how: 'gear' };
  if (inner) {
    const w = tables.weapons.get(fold(inner)) || tables.armor.get(fold(inner)) || mundane(tables, inner);
    const pe = lib.find('item', plain);
    if (pe) return { entry: pe.name, ...(w ? { base: w.name } : {}), how: 'name' };
    if (w) return { base: w.name, how: 'base' };
  }
  // "<magic item> <weapon or armour>": "Vorpal Scimitar" is a Vorpal Sword, which may be a Scimitar.
  const kinds = [...tables.weapons.values(), ...tables.armor.values()].sort((a, b) => b.name.length - a.name.length);
  const k = kinds.find((w) => new RegExp(`\\b${wordsRe(w.name)}$`, 'i').test(plain));
  if (k) {
    const pre = fold(plain.slice(0, plain.length - k.name.length).replace(/[,\s]+$/, ''));
    if (pre.length >= 3) {
      const hits = [...new Map(lib.all('item').filter((x) => fold(x.name).startsWith(pre + ' ') || fold(x.name) === pre)
        .filter((x) => { const t = fold(x.fields?.Type || x.fields?.['Item Type'] || ''); return t.includes(fold(k.name)) || /\bany\b/.test(t); }).map((x) => [fold(x.name), x])).values()];   // one per name (two books)
      if (hits.length === 1) return { entry: hits[0].name, base: k.name, how: 'variant' };
    }
  }
  // A plural ("Potions of Healing (varies)", "Scrolls of Fireball"): the database's entry under the singular name.
  for (const s of singulars(plain)) { const se = lib.find('item', s); if (se) return { entry: se.name, how: 'name' }; }
  // Named inside exactly one item's text (a variant in its table).
  if (plain.length >= 8) {
    const re = new RegExp(`(^|[^\\w])${wordsRe(plain)}([^\\w]|$)`, 'i');
    const hits = [...new Map(lib.all('item').filter((x) => re.test(x.text || '') || (x.sections || []).some((s) => re.test(JSON.stringify(s)))).map((x) => [x.name, x])).values()];
    if (hits.length === 1) return { entry: hits[0].name, how: 'text' };
  }
  return null;
}

/**
 * After the DM's library changes: items kept as "your own" and spells kept with imported details that the database
 * now has are linked to it (an item's charges tracker added). A D&D Beyond background found now is set.
 * Returns { character, matched: ['Vorpal Scimitar → Vorpal Sword (Scimitar)', …] } (the same character when none).
 */
export function relinkToLibrary(c, lib) {
  if (!c || !lib) return { character: c, matched: [] };
  const tables = equipmentTables(lib);
  const next = JSON.parse(JSON.stringify(c)), matched = [], recs = [];
  for (const it of next.inventory || []) {
    if (!it.custom || it.noAuto || it.ownOk) continue;
    const m = matchItem(lib, it.name, tables); if (!m) continue;
    delete it.custom;
    if (m.entry && m.entry !== it.name) it.entry = m.entry;
    if (m.base && fold(m.base) !== fold(it.name)) it.base = m.base;
    matched.push(`${it.name}${m.entry && m.entry !== it.name ? ` → ${m.entry}` : m.base && fold(m.base) !== fold(it.name) ? ` → ${m.base}` : ''}${m.entry && m.base ? ` (${m.base})` : ''}`);
    const rec = { kind: 'item', ref: it.id, from: it.name, to: m.entry || m.base || it.name, ...(m.entry && m.base ? { base: m.base } : {}), how: m.how, ok: false };
    if (!it.chargesKey) {
      const tr = chargesTracker(it, resolveItem(lib, tables, it).magic);
      if (tr) { next.trackers = [...(next.trackers || []), tr]; it.chargesKey = tr.key; rec.tracker = tr.key; }
    }
    recs.push(rec);
  }
  // A guess from an item's description, not yet said right or wrong, that a better rule now places elsewhere
  // ("Potions of Healing" once went to Robe of Useful Items, which mentions them): moved to the better match.
  for (const m of next.importCheck?.matches || []) {
    if (m.ok || m.kind !== 'item' || m.how !== 'text') continue;
    const it = (next.inventory || []).find((x) => x.id === m.ref); if (!it || fold(it.entry || '') !== fold(m.to || '')) continue;
    const b = matchItem(lib, it.name, tables); if (!b || b.how === 'text' || fold(b.entry || '') === fold(m.to || '')) continue;
    if (m.tracker && it.chargesKey === m.tracker) { next.trackers = (next.trackers || []).filter((t) => t.key !== m.tracker); delete it.chargesKey; delete m.tracker; }
    delete it.entry; delete it.base;
    if (b.entry && b.entry !== it.name) it.entry = b.entry;
    if (b.base && fold(b.base) !== fold(it.name)) it.base = b.base;
    m.to = b.entry || b.base || it.name; m.how = b.how; if (b.entry && b.base) m.base = b.base; else delete m.base;
    if (!it.chargesKey) { const tr = chargesTracker(it, resolveItem(lib, tables, it).magic); if (tr) { next.trackers = [...(next.trackers || []), tr]; it.chargesKey = tr.key; m.tracker = tr.key; } }
    matched.push(`${it.name} → ${m.to}`);
  }
  // Linked to a family entry ("Instrument of the Bards") that now has this one as its own entry: use that.
  for (const it of next.inventory || []) {
    if (it.custom || !it.entry || fold(it.entry) === fold(it.name)) continue;
    const v = lib.find('item', `${it.name} (${it.entry})`);
    if (!v || v.name === it.entry) continue;
    recs.push({ kind: 'item', ref: it.id, from: it.name, to: v.name, how: 'name', ok: false });
    matched.push(`${it.name} → ${v.name}`); it.entry = v.name;
  }
  for (const s of next.spells || []) {
    if (!s.data) continue;
    const e = lib.find('spell', s.name); if (!e) continue;
    recs.push({ kind: 'spell', from: s.name, to: e.name, data: s.data, how: 'name', ok: false });
    delete s.data; if (e.name !== s.name) s.name = e.name;
    matched.push(`${s.name} (spell)`);
  }
  const bg = c.legacy?.from === 'ddb' && !c.background ? String(c.legacy.fields?.BACKGROUND || '').trim() : '';
  const bge = bg ? lib.find('background', bg) : null;
  if (bge) { next.background = bge.name; matched.push(`${bge.name} (background)`); recs.push({ kind: 'background', from: bg, to: bge.name, how: 'name', ok: false }); }
  // Feats kept by name that the database has now (a different spelling): linked to its name.
  for (const f of next.feats || []) {
    if (f.ownOk || lib.find('feat', f.name)?.name === f.name) continue;
    const e = lib.find('feat', f.name); if (!e) continue;
    recs.push({ kind: 'feat', from: f.name, to: e.name, how: 'name', ok: false }); matched.push(`${e.name} (feat)`); f.name = e.name;
  }
  if (!matched.length) return { character: c, matched };
  // Each one to check, on the Import check (created if this character never had one).
  next.importCheck = next.importCheck || { from: 'a library update', at: new Date().toISOString().slice(0, 10), items: [] };
  next.importCheck.matches = [...(next.importCheck.matches || []), ...recs];
  return { character: next, matched };
}

/**
 * A list pasted from somewhere (D&D Beyond, a note, a message): one item per line, or a line of items with commas.
 * Each becomes { line, name, qty, match } where match is from matchItem (a database item or mundane gear) with a
 * "+1" read as the bonus, or null when the database has nothing by that name. Headings and blank lines are skipped.
 */
export function parseItemList(lib, text) {
  const tables = lib ? equipmentTables(lib) : null;
  const HEAD = /^(name|item|items|equipment|inventory|other possessions|gear|qty|quantity|weight|cost|notes?|attuned|attunement)$/i;
  const rows = [];
  const one = (raw, line) => {
    let s = String(raw || '').replace(/^\s*(?:[-–•*·▪◦]+|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim();
    if (!s || HEAD.test(s) || /^[\d\s.,]+(?:lb\.?|lbs\.?|gp|sp|cp)?$/i.test(s)) return;
    let qty = 1;
    let m;
    if ((m = /^(\d+)\s*[x×]?\s+(.+)$/i.exec(s)) && !/^\d+\s*(?:ft|feet|gp|lb)/i.test(s)) { qty = +m[1]; s = m[2]; }
    else if ((m = /^[x×](\d+)\s+(.+)$/i.exec(s))) { qty = +m[1]; s = m[2]; }
    if ((m = /^(.+?)\s*(?:[x×]\s*(\d+)|\((\d+)\))$/i.exec(s))) { qty = +(m[2] || m[3]); s = m[1]; }
    s = s.replace(/[.;:]$/, '').trim();
    if (!s) return;
    const plusless = s.replace(/,?\s*\+\d\s*$/, '').replace(/^\+\d\s+/, '');
    let match = lib ? matchItem(lib, s, tables) || (plusless !== s ? matchItem(lib, plusless, tables) : null) : null;
    const plus = /(?:^|,?\s)\+(\d)(?:\s|$)/.exec(s);
    if (match && plus) match = { ...match, bonus: +plus[1] };
    rows.push({ line, name: s, qty: Math.max(1, qty || 1), match });
  };
  for (const [i, raw] of String(text || '').split(/\r?\n/).entries()) {
    const line = raw.trim(); if (!line) continue;
    // A table row (copied from a sheet or D&D Beyond): the name is the first cell, a whole number later is the quantity.
    if (/\t/.test(line)) {
      const cells = line.split('\t').map((x) => x.trim());
      const q = cells.slice(1).find((x) => /^\d+$/.test(x));
      one(q && !/^\d+\s/.test(cells[0]) ? `${q} ${cells[0]}` : cells[0], i + 1);
      continue;
    }
    // A line of items with commas ("Backpack, 10 Torches, Rope"), unless a comma belongs to the name ("Longsword, +1").
    const parts = /,/.test(line) && !/,\s*\+\d/.test(line) ? listItems(line).map((x) => (x.qty > 1 ? `${x.qty} ${x.name}` : x.name) + (x.detail ? ` (${x.detail})` : '')) : [line];
    for (const p of parts) one(p, i + 1);
  }
  return rows;
}

/** Database items a name could be, best first, for a pasted line that didn't match: shared words, then A-Z. */
export function itemSuggestions(lib, name, max = 6) {
  const tables = equipmentTables(lib);
  const words = fold(name).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^(of|the|and|with)$/.test(w));
  if (!words.length) return [];
  const pool = [...new Map([...lib.all('item').map((e) => e.name), ...[tables.weapons, tables.armor, tables.gear, tables.tools].flatMap((m) => [...m.values()].map((r) => r.name))].map((n) => [fold(n), n])).values()];
  return pool.map((n) => ({ n, score: words.filter((w) => fold(n).includes(w)).length }))
    .filter((x) => x.score).sort((a, b) => b.score - a.score || a.n.length - b.n.length || a.n.localeCompare(b.n)).slice(0, max).map((x) => x.n);
}

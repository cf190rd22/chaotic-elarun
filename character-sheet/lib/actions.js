/* The Actions tab, as the old sheet: everything the character can do in a turn in one list, grouped by
   Action, Bonus Action, Reaction, Other and Additional features. Built from what the sheet already
   knows (weapons, prepared spells, features, magic items, trackers), plus the player's own choices in
   c.actionPrefs: starred for Quick ref, moved to another group, hidden, made into a mode, or added. */
import { resolve } from './engine.js';
import { featuresUpTo } from './library.js';
import { characterSpells } from './spells.js';
import { fold } from './text.js';
import { spellDamageBonus } from './bonuses.js';

export const GROUPS = [['action', 'Action'], ['bonus', 'Bonus action'], ['reaction', 'Reaction'], ['other', 'Other'], ['additional', 'Additional features']];
const ABIL = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
const ORD = ['Cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

/** Which part of a turn a text describes: 'action' | 'bonus' | 'reaction' | null (the earliest mention wins). */
export function economyOf(text, castingTime = '') {
  const ct = String(castingTime || '').trim();
  if (ct) return /^bonus/i.test(ct) ? 'bonus' : /^reaction/i.test(ct) ? 'reaction' : /^action/i.test(ct) ? 'action' : 'other';
  const t = String(text || '');
  const hits = [
    ['bonus', /\bbonus action\b/i],
    ['reaction', /\breaction\b/i],
    ['action', /\b(?:magic|utilize|attack|dash|disengage|dodge|help|hide|search|study|influence) action\b|\bas an action\b|\btake an action\b|\buse (?:an|your) action\b/i],
  ].map(([k, re]) => { const m = re.exec(t); return m ? [k, m.index] : null; }).filter(Boolean).sort((a, b) => a[1] - b[1]);
  return hits.length ? hits[0][0] : null;
}

/** Damage, healing and conditions in a spell's text, cantrips scaled to the character's level. */
export function spellEffect(entry, level, mod, bonus = null) {
  const text = String(entry?.text || ''), higher = String(entry?.fields?.['At Higher Levels'] || '');
  const tier = level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
  const cantrip = /^cantrip$/i.test(entry?.fields?.Level || '') || /levels 5 \(/i.test(higher);
  const scale = (dice) => cantrip && /levels 5 \(/i.test(higher) ? dice.replace(/^(\d+)d/, (_, n) => `${+n * tier}d`) : dice;
  const out = [];
  const heal = /regains?\s+(?:a number of\s+)?Hit Points equal to (\d+d\d+)(?: plus your spellcasting ability modifier)?/i.exec(text);
  if (heal) out.push({ dice: heal[1] + (/plus your spellcasting ability modifier/i.test(heal[0]) && mod ? (mod > 0 ? `+${mod}` : `${mod}`) : ''), type: 'heal' });
  const seen = new Set();
  for (const m of text.matchAll(/(\d+d\d+(?:\s*\+\s*\d+)?)\s+([A-Z][a-z]+)\s+damage/g)) {
    const k = m[2];
    if (seen.has(k) || out.length >= 2) continue;
    seen.add(k); out.push({ dice: scale(m[1].replace(/\s+/g, '')), type: k });
  }
  // A feature's bonus to this spell's damage (Potent Spellcasting: + Wisdom modifier to Druid cantrips).
  // Each bonus goes on the first damage it fits ("Radiant or Fire damage" only on those), all as one + number.
  // A maybe (a type or cantrip not chosen yet) is listed with the damage, not added: "+3 if Fire is your type".
  for (const p of bonus?.parts || []) {
    const x = out.find((o) => o.type !== 'heal' && o.dice && (!p.types || p.types.includes(o.type)));
    if (!x || !p.value) continue;
    if (p.maybe) { x.maybe = [...(x.maybe || []), { value: p.value, source: p.source, type: x.type, pick: p.pick }]; continue; }
    x.add = (x.add || 0) + p.value; x.bonus = [x.bonus, p.label].filter(Boolean).join(', ');
  }
  for (const x of out) if (x.add) x.dice += x.add > 0 ? `+${x.add}` : `${x.add}`;
  const beams = cantrip && /beams/i.test(higher) ? tier : 0;
  if (beams > 1 && out[0]) out[0].note = `${beams} beams`;
  const conds = [...new Set([...text.matchAll(/\bthe ([A-Z][a-z]+)(?: and ([A-Z][a-z]+))? conditions?\b/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean))];
  if (!out.length && conds.length) out.push({ text: conds.join('/') });
  return { effects: out, upcast: !!higher && !cantrip };
}

export function spellHit(entry, cast) {
  const text = String(entry?.text || '');
  if (/\b(?:ranged|melee) spell attack\b/i.test(text)) return cast ? { attack: cast.attack } : { attack: null };
  const sv = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i.exec(text);
  if (sv) return { save: ABIL[sv[1].toLowerCase()], dc: cast ? cast.dc : null };
  return null;
}

export const comps = (s) => String(s || '').split(/\s*,\s*/).map((x) => x.trim().charAt(0).toUpperCase()).filter((x) => /[VSM]/.test(x)).join(' ');
const keyOf = (kind, name) => `${kind}:${fold(name).replace(/[^a-z0-9]+/g, '-')}`;
const cleanName = (n) => String(n || '').replace(/\s*\((?:!|\d+|[^)]*uses?[^)]*)\)\s*$/i, '').trim();

/** Trackers tied to a name: same name, or the label begins with it ("Frostfell Cloak Charges"). */
function trackerFor(trackers, name) {
  const n = fold(cleanName(name));
  if (n.length < 3) return null;
  return trackers.find((t) => t.active && (fold(cleanName(t.label)) === n || fold(t.label).startsWith(n + ' ') || fold(t.label).startsWith(n + ':'))) || null;
}

/** The player's choices, starting from the old sheet's when there are none yet. */
export function actionPrefs(c) {
  // Before the star and the Quick ref dot were separate, a star put a row in Quick ref: keep those there.
  if (c.actionPrefs) return c.actionPrefs.quick ? c.actionPrefs : { ...c.actionPrefs, quick: [...(c.actionPrefs.starred || [])] };
  const p = { starred: [], quick: [], group: {}, hidden: [], modes: {}, custom: [] };
  for (const a of c.legacy?.actions || []) {
    const kind = a.kind === 'spell' ? 's' : a.kind === 'item' ? 'i' : a.kind === 'weapon' ? 'w' : 'f';
    const key = keyOf(kind, cleanName(a._libName || a.name));
    if (a.fav === true || a.fav === 'True') p.starred.push(key);        // old ★: sorted first
    if (a._flag === true || a._flag === 'True') p.quick.push(key);     // old red dot: Quick ref
    if (kind === 'f' && a.atype) p.group[key] = a.atype === 'feature' ? 'additional' : a.atype;
    if (a._modeLabel) p.modes[key] = { label: a._modeLabel, ac: +a._modeAcBonus || 0, attack: +a._modeAttackBonus || 0, damage: +a._modeDmgBonus || 0, saveDc: +a._modeDcBonus || 0, notes: a._modeNotes || '', ...(a._modeDuration === 'turn' ? { duration: 'turn' } : {}) };
  }
  return p;
}

/** Adjustments from the modes switched on (added to the character's numbers by the engine). */
export function modeAdjust(c) {
  const p = actionPrefs(c), on = c.play?.activeModes || [], out = {};
  for (const k of on) {
    const m = p.modes[k];
    if (!m) continue;
    // A number set on the mode, or (for a die such as "1d8") the number rolled when it was switched on.
    const got = c.play?.modeValues?.[k] || {};
    const val = (f) => (got[f] != null ? +got[f] : isModeDie(m[f]) ? 0 : +m[f]) || 0;
    for (const f of ['ac', 'attack', 'damage', 'saveDc']) if (val(f)) out[f] = (out[f] || 0) + val(f);
    if (val('attack')) out.spellAttack = (out.spellAttack || 0) + val('attack');   // an attack bonus counts for spell attacks too
  }
  return out;
}

/**
 * Every row of the Actions tab. d is the derived sheet.
 * Row: { key, kind, tag, name, group, range, hit, effects, comp, text, from, spellIndex?, attackKey?, tracker?, mode?, starred, hidden, conc, ritual, upcast, dim }
 */
/**
 * Extra weapon dice whose type is picked each time ("an extra 1d8 Cold, Fire, Lightning, or Thunder damage (choose
 * when you hit)": Primal Strike; Divine Strike): a damage of its own, with the type last picked, and a pick button.
 */
export function extraWeaponDice(c, d) {
  return (d.dmgBonus?.weapon || []).map((w) => {
    const types = String(w.type).split(/,\s*(?:or\s+)?|\s+or\s+/).map((x) => x.trim()).filter(Boolean);
    const got = c.play?.dmgPick?.[w.source];
    const type = types.length > 1 ? (types.includes(got) ? got : null) : types[0];
    return { dice: w.dice, type: type || types.join('/'), note: `${w.source}, once a turn`, pick: types.length > 1 ? { source: w.source, types, type } : null };
  });
}

export function actionRows(c, lib, d) {
  const prefs = actionPrefs(c), rows = [], seen = new Set();
  const castFor = (from) => d.casting.find((x) => fold(x.cls) === fold(from || '')) || d.casting[0] || null;
  const add = (r) => {
    if (seen.has(r.key)) return;
    seen.add(r.key);
    const group = prefs.group[r.key] || r.group || 'other';
    rows.push({ ...r, group, starred: prefs.starred.includes(r.key), quick: prefs.quick.includes(r.key), hidden: prefs.hidden.includes(r.key), mode: prefs.modes[r.key] || null, modeOn: (c.play?.activeModes || []).includes(r.key) });
  };

  // Weapons.
  for (const a of d.attacks) add({ key: keyOf('w', a.name + (a.key === 'unarmed' ? '' : '-' + a.key)), kind: 'weapon', tag: 'Weapon', name: a.name, group: 'action', range: a.range,
    hit: { attack: a.attack }, effects: [{ dice: a.damage, type: a.damageType + (a.gripChoice ? (a.grip === 'two' ? ' (two hands)' : ' (one hand)') : ''), attackKey: a.key }, ...(a.key === 'unarmed' ? [] : extraWeaponDice(c, d))],
    comp: '', text: [a.properties.join(', '), a.mastery ? `Mastery: ${a.mastery}` : '', ...a.notes].filter(Boolean).join('\n'), attackKey: a.key });

  // Spells: cantrips and prepared ones (always-prepared and free casts too).
  const spellList = characterSpells(c, lib);
  for (const s of spellList) {
    if (!(s.level === 0 || s.prepared || s.always || s.free || s.single)) continue;
    const e = s.entry || {}, f = e.fields || {}, cast = castFor(s.cls || s.from);
    const { effects, upcast } = spellEffect(e, d.totalLevel, cast ? d.mods[cast.ability] : 0, spellDamageBonus(d, s, e, spellList));
    add({ key: keyOf('s', s.name), kind: 'spell', tag: ORD[s.level] || `L${s.level}`, name: s.name, group: economyOf('', f['Casting Time']) || 'action',
      range: f.Range || '', hit: spellHit(e, cast), effects, comp: comps(f.Components), text: e.text || s.notes || '', from: s.from, spellIndex: s.index,
      conc: s.concentration, ritual: s.ritual, upcast, uses: s.free ? { label: 'free', used: !!s.free.used } : s.single ? { label: '1×', used: !!s.single.used } : null, missing: s.missing });
  }

  // Features from classes, subclasses, species, feats and the player's own choices (Invocations, Metamagic…).
  const feats = [];
  for (const k of c.levels?.length ? d.classes : []) {
    const ce = resolve(c, lib, 'class', k.cls).entry;
    for (const f of featuresUpTo(ce, k.level)) feats.push({ ...f, from: k.cls });
    if (k.subclass) { const se = resolve(c, lib, 'subclass', k.subclass).entry; for (const f of featuresUpTo(se, k.level)) feats.push({ ...f, from: k.subclass }); }
  }
  if (c.species) { const e = resolve(c, lib, 'species', c.species).entry; for (const s of e?.sections || []) for (const i of s.items || []) feats.push({ name: i.name, text: i.text || '', from: c.species }); }
  for (const f of c.feats || []) {
    const e = resolve(c, lib, 'feat', f.name).entry || resolve(c, lib, 'feat', f.name.replace(/\s*\([^)]*\)\s*$/, '')).entry;
    feats.push({ name: f.name, text: e ? [e.text, ...(e.sections || []).flatMap((s) => (s.items || []).map((i) => `${i.name}. ${i.text}`))].filter(Boolean).join('\n') : '', from: 'Feat' });
  }
  for (const f of c.custom?.features || []) feats.push({ name: f.name, text: f.text || f.description || '', from: f.group || 'Your own' });
  for (const f of feats) {
    const key = keyOf('f', cleanName(f.name));
    const tr = trackerFor(d.trackers, f.name);
    const eco = economyOf(f.text);
    const wanted = eco || tr || prefs.group[key] || prefs.starred.includes(key) || prefs.quick.includes(key) || prefs.modes[key];
    if (!wanted || /^(spellcasting|pact magic|ability score improvement|epic boon)$/i.test(cleanName(f.name))) continue;
    add({ key, kind: 'feature', tag: 'Feature', name: cleanName(f.name), group: eco || 'other', range: '', hit: null, effects: [], comp: '', text: f.text, from: f.from, tracker: tr });
  }

  // Magic items that are used (charges, or an action in their description), unless they're a weapon already listed.
  const weaponIds = new Set(d.attacks.map((a) => a.key));
  for (const it of c.inventory || []) {
    if (weaponIds.has(it.id)) continue;
    const e = it.ref ? resolve(c, lib, 'item', it.ref.name || it.name).entry : resolve(c, lib, 'item', it.name).entry;
    const text = [e?.text, it.notes].filter(Boolean).join('\n');
    const tr = trackerFor(d.trackers, it.name);
    const eco = economyOf(text);
    if (!tr && !(eco && (it.equipped || it.attuned))) continue;
    add({ key: keyOf('i', it.name), kind: 'item', tag: 'Item', name: it.name, group: eco || 'action', range: '', hit: null, effects: [], comp: '', text, tracker: tr, itemId: it.id });
  }

  // The player's own.
  for (const a of prefs.custom || []) add({ key: a.key, kind: 'custom', tag: a.tag || 'Custom', name: a.name, group: a.group || 'action', range: a.range || '', hit: a.hit ? (/^[+-]?\d+$/.test(a.hit) ? { attack: +a.hit } : { text: a.hit }) : null,
    effects: a.effect ? [/^[\dd+\- ]+$/i.test(a.effect.split(/\s+(?=[A-Za-z])/)[0]) ? { dice: a.effect.split(/\s+(?=[A-Za-z])/)[0].replace(/\s+/g, ''), type: a.effect.split(/\s+(?=[A-Za-z])/).slice(1).join(' ') } : { text: a.effect }] : [],
    comp: '', text: a.notes || '', custom: true });

  // Old-sheet extras the database doesn't describe (homebrew features): keep the ones the player had.
  for (const a of c.legacy?.actions || []) {
    if (a.kind === 'spell' || a.kind === 'item' || a.kind === 'weapon') continue;
    const key = keyOf('f', cleanName(a._libName || a.name));
    if (seen.has(key)) continue;
    const tr = trackerFor(d.trackers, a._linkedTrackerLabel || a.name);
    add({ key, kind: 'feature', tag: 'Feature', name: cleanName(a.name), group: a.atype === 'feature' ? 'additional' : a.atype || 'other', range: a.range || '', hit: null, effects: a.damage ? [{ text: a.damage }] : [], comp: '', text: a.desc || a.notes || '', from: a.source || '', tracker: tr, legacy: true });
  }
  return rows;
}

/* ----- the player's choices (each returns { character, events }) ----- */
const withPrefs = (c, fn) => { const next = JSON.parse(JSON.stringify(c)); next.actionPrefs = JSON.parse(JSON.stringify(actionPrefs(c))); fn(next.actionPrefs, next); return { character: next, events: [] }; };
export const toggleStar = (c, key) => withPrefs(c, (p) => { p.starred = p.starred.includes(key) ? p.starred.filter((k) => k !== key) : [...p.starred, key]; });
export const toggleQuick = (c, key) => withPrefs(c, (p) => { p.quick = p.quick.includes(key) ? p.quick.filter((k) => k !== key) : [...p.quick, key]; });
export const setGroup = (c, key, group) => withPrefs(c, (p) => { if (group === 'hidden') { if (!p.hidden.includes(key)) p.hidden.push(key); } else { p.hidden = p.hidden.filter((k) => k !== key); if (group) p.group[key] = group; else delete p.group[key]; } });
export const setMode = (c, key, mode) => withPrefs(c, (p, next) => { if (mode) p.modes[key] = mode; else { delete p.modes[key]; if (next.play) next.play.activeModes = (next.play.activeModes || []).filter((k) => k !== key); } });
/** A mode's number that is a die to roll each time it's switched on ("1d8", "d6+1"). */
export const isModeDie = (v) => /^\s*\d*d\d+(\s*[+-]\s*\d+)?\s*$/i.test(String(v ?? ''));
/** Switch a mode on or off. values: the numbers rolled for its dice ({ ac: 5 }), kept while it's on. */
export function toggleMode(c, key, values = null) {
  const next = JSON.parse(JSON.stringify(c));
  next.play = next.play || {};
  const on = next.play.activeModes || [];
  const turningOn = !on.includes(key);
  next.play.activeModes = turningOn ? [...on, key] : on.filter((k) => k !== key);
  const mv = { ...(next.play.modeValues || {}) };
  if (turningOn && values) mv[key] = values; else delete mv[key];
  next.play.modeValues = mv;
  next.stamps = { ...(next.stamps || {}), activeModes: new Date().toISOString(), modeValues: new Date().toISOString() };
  return { character: next, events: [] };
}
export const addCustom = (c, a) => withPrefs(c, (p) => { p.custom = [...(p.custom || []), { ...a, key: a.key || `c:${Date.now().toString(36)}` }]; });
export const removeCustom = (c, key) => withPrefs(c, (p) => { p.custom = (p.custom || []).filter((a) => a.key !== key); p.starred = p.starred.filter((k) => k !== key); p.quick = p.quick.filter((k) => k !== key); });

/** Keys of modes set to last one turn (switched off by the Turn button). */
export const turnModeKeys = (c) => Object.entries(actionPrefs(c).modes).filter(([, m]) => m && m.duration === 'turn').map(([k]) => k);

/* The Actions tab, as the old sheet: everything the character can do in a turn in one list, grouped by
   Action, Bonus Action, Reaction, Other and Additional features. Built from what the sheet already
   knows (weapons, prepared spells, features, magic items, trackers), plus the player's own choices in
   c.actionPrefs: starred for Quick ref, moved to another group, hidden, made into a mode, or added. */
import { resolve } from './engine.js';
import { featuresUpTo } from './library.js';
import { characterSpells } from './spells.js';
import { fold } from './text.js';
import { speciesTraits } from './build.js';
import { bonusOf } from './formula.js';
import { spellDamageBonus, chosenDamage } from './bonuses.js';
import { SKILLS } from './rules-data.js';

export const GROUPS = [['action', 'Action'], ['bonus', 'Bonus action'], ['reaction', 'Reaction'], ['other', 'Other'], ['additional', 'Additional features']];
const ABIL = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
const ORD = ['Cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

/** Which part of a turn a text describes: 'action' | 'bonus' | 'reaction' | null (the earliest mention wins). */
/** prefer 'action': an item whose powers are Magic actions keeps them there, even if a rider mentions a Bonus Action
    or Reaction first (Staff of Thunder and Lightning). */
export function economyOf(text, castingTime = '', { prefer = null } = {}) {
  const ct = String(castingTime || '').trim();
  if (ct) return /^bonus/i.test(ct) ? 'bonus' : /^reaction/i.test(ct) ? 'reaction' : /^action/i.test(ct) ? 'action' : 'other';
  const t = String(text || '');
  const hits = [
    ['bonus', /\bbonus action\b/i],
    ['reaction', /\breaction\b/i],
    ['action', /\b(?:magic|utilize|attack|dash|disengage|dodge|help|hide|search|study|influence) action\b|\bas an action\b|\btake an action\b|\buse (?:an|your) action\b/i],
  ].map(([k, re]) => { const m = re.exec(t); return m ? [k, m.index] : null; }).filter(Boolean).sort((a, b) => a[1] - b[1]);
  if (prefer && hits.some((h) => h[0] === prefer)) return prefer;
  return hits.length ? hits[0][0] : null;
}

/** Damage, healing and conditions in a spell's text, cantrips scaled to the character's level. */
/** picks: { [spell name]: type } the player last chose for a spell whose damage type they pick. */
export function spellEffect(entry, level, mod, bonus = null, picks = null) {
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
  // Damage of a type you choose: one damage with a pick button; the type last picked stays.
  for (const ch of chosenDamage(text)) {
    if (out.length >= 2) break;
    const got = picks?.[entry?.name];
    out.push({ dice: scale(ch.dice), type: ch.types.includes(got) ? got : 'damage', pick: { source: entry?.name || '', types: ch.types, type: ch.types.includes(got) ? got : null } });
  }
  // The player's own numbers (Edit on the spell): its main damage dice and type, then an extra die.
  const own = entry?.own || {};
  if (/^\d*d\d+(\+\d+)?$/i.test(String(own.dice || ''))) {
    const i = out.findIndex((o) => o.type !== 'heal');
    const x = { dice: String(own.dice).toLowerCase(), type: own.type || (i >= 0 ? out[i].type : 'damage') };
    if (i >= 0) out[i] = x; else out.push(x);
  } else if (own.type) { const o = out.find((y) => y.type !== 'heal' && y.dice); if (o) { o.type = own.type; delete o.pick; } }
  if (/^\d*d\d+$/i.test(String(own.xDice || ''))) out.push({ dice: String(own.xDice).toLowerCase(), type: own.xType || 'damage', note: 'your own' });
  // A feature's bonus to this spell's damage (Potent Spellcasting: + Wisdom modifier to Druid cantrips).
  // Each bonus goes on the first damage it fits ("Radiant or Fire damage" only on those), all as one + number.
  // A maybe (a type or cantrip not chosen yet) is listed with the damage, not added: "+3 if Fire is your type".
  for (const p of bonus?.parts || []) {
    // A damage whose type is picked each cast counts as the picked type; not picked yet, a typed bonus is a maybe.
    const fits = (o) => !p.types || p.types.includes(o.type) || (o.pick && !o.pick.type && o.pick.types.some((t) => p.types.includes(t)));
    const x = out.find((o) => o.type !== 'heal' && o.dice && fits(o));
    if (!x || !p.value) continue;
    if (p.maybe || (p.types && x.pick && !x.pick.type)) { x.maybe = [...(x.maybe || []), { value: p.value, source: p.source, type: x.type, pick: p.pick }]; continue; }
    x.add = (x.add || 0) + p.value; x.bonus = [x.bonus, p.label].filter(Boolean).join(', ');
  }
  for (const x of out) if (x.add) x.dice += x.add > 0 ? `+${x.add}` : `${x.add}`;
  const beams = cantrip && /beams/i.test(higher) ? tier : 0;
  if (beams > 1 && out[0]) out[0].note = `${beams} beams`;
  const conds = [...new Set([...text.matchAll(/\bthe ([A-Z][a-z]+)(?: and ([A-Z][a-z]+))? conditions?\b/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean))];
  if (!out.length && conds.length) out.push({ text: conds.join('/') });
  return { effects: out, upcast: !!higher && !cantrip };
}

export function spellHit(entry, cast, vars = {}) {
  const text = String(entry?.text || ''), own = entry?.own || {};
  const hitAdj = bonusOf(own.hitAdj, vars), dcAdj = bonusOf(own.dcAdj, vars);   // "+PROF", "-CHA"…
  const sv = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i.exec(text);
  // The player's fix when the text reads wrong: attack roll, saving throw (which one) or neither, and + / − to them.
  const kind = own.hit || (/\b(?:ranged|melee) spell attack\b/i.test(text) ? 'attack' : sv ? 'save' : '');
  if (kind === 'attack') return cast ? { attack: cast.attack + hitAdj } : { attack: null };
  if (kind === 'save') return { save: own.save || (sv ? ABIL[sv[1].toLowerCase()] : 'DEX'), dc: cast ? cast.dc + dcAdj : null };
  return null;
}

/**
 * A spell's area of effect, read exactly as your database reads it (its spellArea): the Range field, then the
 * Damage/Effect field, then the text; the first "<n>-foot[ radius|long|wide…] <Shape>" wins, else a bare shape word.
 * { shape: 'Sphere', size: '20-ft radius', label: '20-ft radius Sphere', short: '20 ft' } or null.
 */
export function spellArea(text, fields = {}) {
  const hay = (fields.Range || '') + ' ' + (fields['Damage/Effect'] || '') + ' ' + String(text || '');
  let shape = null, size = '';
  let m = /(\d+)(?:-foot|-ft\.?|\s*ft\.?|\s*feet)((?:[- ](?:radius|long|wide|tall|high|diameter|square|thick))*)\s+(sphere|cone|cube|cylinder|line|emanation|wall)\b/i.exec(hay);
  if (m) { size = `${m[1]}-ft${m[2] ? m[2].replace(/^[- ]/, ' ').replace(/-/g, ' ') : ''}`; shape = m[3]; }
  else { m = /\b(Sphere|Cone|Cube|Cylinder|Line|Emanation|Wall)\b/.exec(hay); if (m) shape = m[1]; }
  if (!shape) return null;
  shape = shape.charAt(0).toUpperCase() + shape.slice(1).toLowerCase();
  return { shape, size, label: `${size ? size + ' ' : ''}${shape}`, short: size.replace(/-ft\b/, ' ft') };
}
export const comps = (s) => String(s || '').split(/\s*,\s*/).map((x) => x.trim().charAt(0).toUpperCase()).filter((x) => /[VSM]/.test(x)).join(' ');
const keyOf = (kind, name) => `${kind}:${fold(name).replace(/[^a-z0-9]+/g, '-')}`;
const cleanName = (n) => String(n || '').replace(/\s*\((?:!|\d+|[^)]*uses?[^)]*)\)\s*$/i, '').trim();

/** Trackers tied to a name: same name, or the label begins with it ("Frostfell Cloak Charges"). */
/** How rare an item is, as a number to sort by (Artifact 6 … Common 1, mundane 0). "Uncommon (+1), Rare (+2)…" by its bonus. */
export function rarityRank(c, lib, it) {
  if (!it) return 0;
  const e = resolve(c, lib, 'item', it.entry || it.name).entry;
  let r = String(e?.fields?.Rarity || it.rarity || '');
  const byBonus = r.split(/\s*,\s*(?:or\s+)?|\s+or\s+/).find((x) => it.bonus && new RegExp(`\\(\\+${it.bonus}\\)`).test(x));
  if (byBonus) r = byBonus;
  // "Rarity Varies": the row of its table naming this one ("Mac-Fuirmidh Cittern … Uncommon").
  if (/varies/i.test(r) && e?.text) { const row = String(e.text).split('\n').find((l) => fold(l).includes(fold(it.name))); if (row) r = row.replace(new RegExp(it.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ''); }
  // A +1 / +2 / +3 weapon or armour with no rarity of its own: Uncommon, Rare, Very Rare.
  if (!e && it.bonus && !it.rarity) return { 1: 2, 2: 3, 3: 4 }[+it.bonus] || 0;
  const order = [['artifact', 6], ['legendary', 5], ['very rare', 4], ['rare', 3], ['uncommon', 2], ['common', 1]];
  const f = fold(r);
  for (const [k, v] of order) if (f.startsWith(k)) return v;
  for (const [k, v] of order) if (new RegExp(`\\b${k}\\b`).test(f)) return v;
  return 0;
}
function trackerFor(trackers, name) {
  const n = fold(cleanName(name));
  if (n.length < 3) return null;
  return trackers.find((t) => t.active && (fold(cleanName(t.label)) === n || fold(t.label).startsWith(n + ' ') || fold(t.label).startsWith(n + ':'))) || null;
}

/** The player's choices, starting from the old sheet's when there are none yet. */
/* Modes the DM set up for everyone (from the shared library's rulings): used where a character has none of its own. */
let sharedModes = {};
export function setSharedModes(m) { sharedModes = m && typeof m === 'object' ? m : {}; }
export const sharedModeFor = (key) => sharedModes[key] || null;
/** The character's action settings, with the DM's shared modes filling in where it has none of its own. */
/** A feature's or item's numbers the player adds (the sheet reads none from their text): saved on the row's key. */
export function setOwnNumbers(c, key, o) {
  const prefs = JSON.parse(JSON.stringify(ownPrefs(c))), own = { ...(prefs.own || {}) };
  if (o && Object.keys(o).length) own[key] = o; else delete own[key];
  return { character: { ...c, actionPrefs: { ...prefs, own } } };
}
/** Fill a row from the player's numbers: DC / attack and damage written from the character's own (8+CON+PROF, +CHA). */
export function ownNumbers(o, vars) {
  const out = {};
  if (o.range) out.range = o.range;
  if (o.hit === 'save') out.hit = { save: o.save || 'DEX', dc: o.dc ? bonusOf(o.dc, vars) : vars.SPELLDC ?? null };
  else if (o.hit === 'attack') out.hit = { attack: o.atk ? bonusOf(o.atk, vars) : vars.SPELLATK ?? null };
  const fx = [];
  if (/^\d*d\d+$/i.test(o.dice || '')) {
    const add = o.dmgAdd ? bonusOf(o.dmgAdd, vars) : 0;
    fx.push({ dice: o.dice.toLowerCase() + (add ? (add > 0 ? `+${add}` : `${add}`) : ''), type: o.type || (o.heal ? 'heal' : 'damage') });
  }
  if (/^\d*d\d+$/i.test(o.xDice || '')) fx.push({ dice: o.xDice.toLowerCase(), type: o.xType || 'damage' });
  if (fx.length) out.effects = fx;
  return out;
}
/** What the text of a feature suggests: its save, a DC "8 plus your X modifier and Proficiency Bonus", its dice and range. */
export function suggestOwnNumbers(text) {
  const t = String(text || ''), o = {};
  const sv = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i.exec(t);
  if (sv) { o.hit = 'save'; o.save = ABIL[sv[1].toLowerCase()]; }
  else if (/\b(?:melee|ranged)(?: weapon| spell)? attack\b/i.test(t)) o.hit = 'attack';
  const dc = /DC (?:equals |is |of )?8 plus your (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier and (?:your )?Proficiency Bonus/i.exec(t);
  if (dc) o.dc = `8+${ABIL[dc[1].toLowerCase()]}+PROF`; else if (o.hit === 'save' && /spell save DC/i.test(t)) o.dc = 'SPELLDC';
  const dm = /(\d+d\d+)(?:\s*\+\s*your (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier)?\s+(?:([A-Z][a-z]+) damage|damage)/.exec(t);
  if (dm) { o.dice = dm[1]; if (dm[2]) o.dmgAdd = '+' + ABIL[dm[2].toLowerCase()]; if (dm[3]) o.type = dm[3]; }
  const rg = /(\d+)-foot(?:-long)? (Cone|Line|Sphere|Cube|Emanation|radius)/i.exec(t) || /within (\d+) feet/i.exec(t);
  if (rg) o.range = `${rg[1]} ft${rg[2] ? ' ' + rg[2].toLowerCase() : ''}`;
  return o;
}

/**
 * A feature's numbers read from its text, only when it is clearly a use of its own: a saving throw, with the damage
 * falling on the creatures that fail it ("On a failed save, a creature takes 1d10…", "Failure: 2d6…"). Damage added
 * to a hit, damage you take, and dice from a class table (Sneak Attack) are left alone.
 * Reads: the save; its DC ("8 plus your X modifier and Proficiency Bonus", or your spell save DC); the dice and how
 * they grow ("increases by 1d10 when you reach character levels 5 (2d10), 11 (3d10), and 17 (4d10)"); the type, also
 * one "determined by your Draconic Ancestry trait" from the option you chose; the area or range.
 * ctx: { level (character), classLevel, chosen: [{ group, name, text }], vars (mods, PROF), cast }
 */
export function featureNumbers(text, ctx = {}) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const AB = 'Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma';
  const fail = /(?:On a failed save|on a failure|Failure:|saving throw or take)/i.exec(t);
  if (!fail) return null;
  // The save it belongs to: the last one named before the damage, and close to it (one feature, not the next).
  const before = t.slice(Math.max(0, fail.index - 450), fail.index + 40);
  const svs = [...before.matchAll(new RegExp(`\\b(${AB}) saving throw`, 'gi'))];
  if (!svs.length) return null;
  const sv = svs[svs.length - 1];
  const end = t.indexOf('.', fail.index + 12);
  const sentence = t.slice(fail.index, end < 0 ? undefined : end + 1);
  if (/\byou take\b|\byour Hit Points?\b|\bper\b|\bfor each\b/i.test(sentence)) return null;
  const v = ctx.vars || {}, pb = v.PROF || 0;
  const level = ctx.level || 1, clsLevel = ctx.classLevel ?? level;
  // Damage in the sentence: "1d10 Fire damage", "Bludgeoning damage equal to 3d6 plus your Strength modifier",
  // "1d8 plus your Cleric level". A number that is not fixed ("1d8 per Pressure Point", "per level of the slot"): leave it.
  const dmg = [];
  const re = new RegExp(`(?:([A-Z][a-z]+) damage equal to )?(\\d+d\\d+)(?: plus your (${AB}) modifier| plus your ([A-Z][a-z]+) level| \\+ (\\d+))?(?: ([A-Z][a-z]+))? damage|([A-Z][a-z]+) damage equal to (\\d+d\\d+)(?: plus your (${AB}) modifier| plus your ([A-Z][a-z]+) level)?`, 'g');
  for (const m of sentence.matchAll(re)) {
    const tail = sentence.slice(m.index + m[0].length, m.index + m[0].length + 30);
    if (/^\s*(?:per|for each)\b/i.test(tail) || /\bper\b/.test(m[0])) return null;
    const dice = m[2] || m[8], type = m[1] || m[6] || m[7] || null, ab = m[3] || m[9], lv = m[4] || m[10];
    let add = m[5] ? +m[5] : 0;
    if (ab) add += v[ABIL[ab.toLowerCase()]] || 0;
    if (lv) add += /^character$/i.test(lv) ? level : clsLevel;
    dmg.push({ dice, type, add });
  }
  if (!dmg.length) {
    const m = /(\d+d\d+)/.exec(sentence);
    if (!m || /^\s*(?:per|for each)\b/i.test(sentence.slice(m.index + m[0].length, m.index + m[0].length + 20))) return null;
    dmg.push({ dice: m[1], type: null, add: 0 });
  }
  // How the dice grow: "when you reach character levels 5 (2d10), 11 (3d10)…" or "<Class> level 6 (2d8)".
  const grow = /increases? (?:by \d+d\d+ )?when you reach ((?:character|[A-Z][a-z]+) )?levels? ([^.]*)/i.exec(t);
  if (grow) {
    const lvl = /character/i.test(grow[1] || '') || ctx.classLevel == null ? level : clsLevel;
    for (const m of grow[2].matchAll(/(\d+) \((\d+d\d+)\)/g)) if (lvl >= +m[1]) dmg[0].dice = m[2];
  }
  const out = { hit: { save: ABIL[sv[1].toLowerCase()], dc: null }, effects: [], range: '', from: 'text' };
  const dc = new RegExp(`DC (?:equals |is |of )?8 (?:plus|\\+) (?:your )?(${AB}|spellcasting ability) modifier[^.)]{0,40}? (?:and|\\+|plus) (?:your )?Proficiency Bonus`, 'i').exec(t);
  if (dc && /spellcasting/i.test(dc[1])) out.hit.dc = ctx.cast ? ctx.cast.dc : null;
  else if (dc) out.hit.dc = 8 + (v[ABIL[dc[1].toLowerCase()]] || 0) + pb;
  else if (/spell save DC/i.test(t) && ctx.cast) out.hit.dc = ctx.cast.dc;
  // A type set by an option you chose ("of the type determined by your Draconic Ancestry trait").
  const by = /type (?:is )?determined by your ([A-Z][\w’' ]+?)(?: trait| option| choice)?[.,)]/.exec(t);
  let chosenType = null;
  if (by) {
    const want = fold(by[1]).trim(), pick = (ctx.chosen || []).find((x) => fold(x.group || '').trim() === want || fold(x.group || '').includes(want));
    chosenType = pick ? ((/Damage Type:\s*([A-Z][a-z]+)/i.exec(pick.text || '') || [])[1] || (/\b(Acid|Cold|Fire|Lightning|Poison|Necrotic|Radiant|Thunder|Force|Psychic)\b/.exec(pick.text || '') || [])[1] || null) : null;
  }
  const TYPES = ['Acid', 'Bludgeoning', 'Cold', 'Fire', 'Force', 'Lightning', 'Necrotic', 'Piercing', 'Poison', 'Psychic', 'Radiant', 'Slashing', 'Thunder'];
  for (const x of dmg) {   // only real damage types; lower-case ones too ("10d4 acid damage")
    if (x.type && !TYPES.includes(x.type)) x.type = null;
    if (!x.type) { const m = new RegExp(`${x.dice}\\s+(${TYPES.join('|')}) damage`, 'i').exec(sentence); if (m) x.type = TYPES.find((y) => y.toLowerCase() === m[1].toLowerCase()); }
  }
  for (const x of dmg.slice(0, 2)) out.effects.push({ dice: x.dice + (x.add ? (x.add > 0 ? `+${x.add}` : `${x.add}`) : ''), type: x.type || chosenType || 'damage' });
  const areas = [...t.matchAll(/(\d+)-foot(?:-long|-radius)? (Cone|Line|Sphere|Cube|Emanation|Cylinder|radius)/g)].map((m) => `${m[1]} ft ${m[2].toLowerCase()}`);
  const near = /within (\d+) feet of (?:you|yourself)/i.exec(t);
  out.range = [...new Set(areas)].slice(0, 2).join(' / ') || (near ? `${near[1]} ft` : '');
  return out;
}

/**
 * A feature's own die, growing as you level:
 *  - a class table column named like it (Rogue "Sneak Attack" 1d6…10d6, Monk "Martial Arts", Bard "Bardic Die");
 *  - its text ("The die becomes a d8 at level 5, a d10 at level 10…", "At 7th level it becomes a d8",
 *    "when you reach Wizard levels 5 (d8), 11 (d10)", "an additional d8 when you reach Cleric levels 7 (2d8)…").
 * tables: [{ headers, rows }] of the feature's class and subclass; level: that class's level. '1d8' or null.
 */
export function featureDie(f, tables = [], level = 1) {
  const name = fold(cleanName(f.name || '')).trim();
  const norm = (x) => (/^d\d+$/i.test(x) ? '1' + x : x).toLowerCase();
  for (const t of tables) {
    const hs = t?.headers || [];
    hs.forEach((h, i) => {
      if (i === 0 || f._die) return;
      const base = fold(String(h)).replace(/\b(?:die|dice)\b/g, '').trim();
      if (!base || !(name === base || name.startsWith(base + ' ') || name.startsWith(base))) return;
      let v = null;
      for (const r of t.rows || []) if (+r[0] <= level && /^\d*d\d+$/i.test(String(r[i] || '').trim())) v = String(r[i]).trim();
      if (v) f._die = norm(v);
    });
    if (f._die) { const d = f._die; delete f._die; return d; }
  }
  const t = String(f.text || '').replace(/\s+/g, ' ');
  let die = null, grew = false;
  const steps = [
    // "The die becomes a d8 at level 10, a d10 at level 15, and a d12 at level 18": every step of that sentence.
    ...(/becomes? an? d\d+ at (?:\w+ )?level \d+[^.]*/i.exec(t) || [''])[0].split(/,|\band\b/).map((x) => /an? (d\d+) at (?:\w+ )?level (\d+)/i.exec(x)).filter(Boolean).map((m) => [+m[2], m[1]]),
    ...[...t.matchAll(/at (\d+)(?:st|nd|rd|th) level,? (?:it,? )?becomes an? (d\d+)/gi)].map((m) => [+m[1], m[2]]),
  ];
  const reach = /when you reach (?:character |[A-Z][a-z]+ )?levels? ((?:\d+ \((?:\d*d\d+|\d+ dice)\),? ?(?:and )?)+)/i.exec(t);
  if (reach) for (const m of reach[1].matchAll(/(\d+) \((\d*d\d+)\)/g)) steps.push([+m[1], m[2]]);
  if (steps.length) {
    const first = /\b(?:an? |one |roll (?:an? )?)?(\d*d(?:4|6|8|10|12))\b/i.exec(t);
    die = first ? first[1] : null;
    for (const [lv, d] of steps.sort((a, b) => a[0] - b[0])) if (level >= lv) { die = d; grew = true; }
  }
  return die && (grew || steps.length) ? norm(die) : null;
}

/** Names a die goes by in a feature's text ("Bardic Inspiration die", "Superiority Dice"). */
export function dieNames(text) {
  return [...new Set([...String(text || '').matchAll(/\b([A-Z][a-z]+(?: [A-Z][a-z]+)?) (?:Die|Dice|die|dice)\b/g)].map((m) => fold(m[1]).trim()))]
    .filter((n) => !/^(?:hit point|hit|the|your|a|one|this|that|death|each|roll|these)$/.test(n));
}

export function actionPrefs(c) {
  const p = ownPrefs(c);
  if (!Object.keys(sharedModes).length) return p;
  return { ...p, modes: { ...sharedModes, ...p.modes } };
}
function ownPrefs(c) {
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

/** What a mode can change: stat key -> label. save:/check:/skill:/passive: keys take an ability or skill after the colon. */
export const MODE_STATS = [['ac', 'AC'], ['attack', 'Attack rolls (weapons and spells)'], ['spellAttack', 'Spell attack only'], ['damage', 'Weapon damage'], ['saveDc', 'Spell save DC'],
  ['initiative', 'Initiative'], ['speed', 'Speed'], ['hpMax', 'Hit Point maximum'], ['tempHp', 'Temporary HP when it comes on'], ['allSaves', 'All saving throws'], ['save', 'One saving throw'],
  ['conc', 'Concentration saves'], ['check', 'Ability checks of one ability'], ['skill', 'One skill'], ['passive', 'One passive score'],
  ['d20', 'Every d20 Test (attacks, checks, saves)']];
/** What a mode can give Advantage / Disadvantage on. */
export const MODE_AD = [['attack', 'Attack rolls'], ['spellAttack', 'Spell attack rolls'], ['against', 'Attack rolls against you'], ['initiative', 'Initiative'], ['allSaves', 'All saving throws'],
  ['save', 'One saving throw'], ['conc', 'Concentration saves'], ['check', 'Ability checks of one ability'], ['skill', 'One skill']];
const LEGACY_F = ['ac', 'attack', 'damage', 'saveDc'];
/** A mode's value taken from the sheet: an ability modifier or the Proficiency Bonus ("INT", "-PB", "INT min 1"). */
export const isModeRef = (v) => /^\s*[+-]?\s*(STR|DEX|CON|INT|WIS|CHA|PB)(\s*\(?\s*min(?:imum)?\s*(?:of\s*)?[+-]?\d+\s*\)?)?\s*$/i.test(String(v ?? ''));
/** What an "Only for" says, as the sheet can apply it: an ability ('STR'), 'melee' / 'ranged', or a class's spells ('cls:Sorcerer'); null if it can't tell. */
export function onlyKey(only) {
  const t = String(only || '').trim(); if (!t) return null;
  const AB = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA', str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA' };
  let m;
  if ((m = /^(strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha)\b/i.exec(t))) return AB[m[1].toLowerCase()];
  if (/^melee\b/i.test(t)) return 'melee';
  if (/^ranged\b/i.test(t)) return 'ranged';
  if ((m = /^(.+?) spells?$/i.exec(t))) return 'cls:' + m[1].trim();
  return null;
}
/** The number a reference stands for now. ctx: { mods, pb }. */
export function modeRefValue(v, ctx = {}) {
  const m = /^\s*([+-])?\s*(STR|DEX|CON|INT|WIS|CHA|PB)(?:\s*\(?\s*min(?:imum)?\s*(?:of\s*)?([+-]?\d+)\s*\)?)?\s*$/i.exec(String(v ?? ''));
  if (!m) return 0;
  const k = m[2].toUpperCase();
  let n = k === 'PB' ? +ctx.pb || 0 : +(ctx.mods || {})[k] || 0;
  if (m[3] != null) n = Math.max(+m[3], n);
  return m[1] === '-' ? -n : n;
}
const valueOk = (v) => isModeDie(v) || isModeRef(v) || !!+v;
/** A mode's number changes as one list ({ id, stat, value }); the old ac / attack / damage / saveDc fields count too. */
export function modeEffects(m) {
  if (!m) return [];
  const out = LEGACY_F.filter((f) => m[f] && valueOk(m[f])).map((f) => ({ id: f, stat: f, value: m[f] }));
  (m.effects || []).forEach((e, i) => { if (e && e.stat && valueOk(e.value)) out.push({ id: 'e' + i, stat: e.stat, value: e.value, ...(e.only ? { only: e.only } : {}) }); });
  return out;
}
/** The number an effect adds now: set on the mode, an ability modifier or PB, or (a die such as "1d8") rolled when it came on. */
export const effNow = (e, got = {}, ctx = {}) => (got[e.id] != null ? +got[e.id] : isModeDie(e.value) ? 0 : isModeRef(e.value) ? modeRefValue(e.value, ctx) : +e.value) || 0;
/** Adjustments from the modes switched on (added to the character's numbers by the engine). ctx: { mods, pb }. */
export function modeAdjust(c, ctx = {}) {
  const p = actionPrefs(c), on = c.play?.activeModes || [], out = {};
  const add = (k, n) => { out[k] = (out[k] || 0) + n; };
  const addIn = (g, k, n) => { out[g] = out[g] || {}; out[g][k] = (out[g][k] || 0) + n; };
  for (const k of on) {
    const m = p.modes[k];
    if (!m) continue;
    const got = c.play?.modeValues?.[k] || {};
    for (const e of modeEffects(m)) {
      const n = effNow(e, got, ctx);
      if (!n) continue;
      const [st, arg] = String(e.stat).split(':');
      const ok = onlyKey(e.only);
      if (st === 'saveDc' && (arg || ok?.startsWith('cls:'))) addIn('saveDcBy', arg || ok.slice(4), n);   // one class's spells only (Innate Sorcery: Sorcerer spells)
      else if ((st === 'attack' || st === 'spellAttack') && ok?.startsWith('cls:')) addIn('spellAttackBy', ok.slice(4), n);
      else if ((st === 'attack' || st === 'damage') && ok && !ok.startsWith('cls:')) addIn(st + 'By', ok, n);   // Rage: Strength attacks only
      else if (st === 'attack') { add('attack', n); add('spellAttack', n); }   // an attack bonus counts for spell attacks too
      else if (['ac', 'spellAttack', 'damage', 'saveDc', 'initiative', 'speed', 'hpMax', 'allSaves', 'conc'].includes(st)) add(st, n);
      else if (st === 'd20') {   // a die or bonus on every d20 Test (Bless counts attacks and saves only: use those)
        add('attack', n); add('spellAttack', n); add('allSaves', n); add('initiative', n);
        for (const ab of ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA']) addIn('checks', ab, n);
        for (const sk of Object.keys(SKILLS)) addIn('skills', sk, n);
      }
      else if (st === 'save' && arg) addIn('saves', arg, n);
      else if (st === 'skill' && arg) addIn('skills', arg, n);
      else if (st === 'passive' && arg) addIn('passives', arg, n);
      else if (st === 'check' && arg) { addIn('checks', arg, n); for (const [sk, ab] of Object.entries(SKILLS)) if (ab === arg) addIn('skills', sk, n); if (arg === 'DEX') add('initiative', n); }
    }
  }
  return out;
}
/** Lines for the effects list while modes are on: resistances, and the notes kept on the mode. */
export function modeNotes(c) {
  const p = actionPrefs(c), out = [];
  for (const k of c.play?.activeModes || []) {
    const m = p.modes[k]; if (!m) continue;
    const label = m.label || k;
    if (m.resist?.length) out.push(`${label}: Resistance to ${m.resist.join(', ')} damage.`);
    if (m.notes) out.push(`${label}: ${m.notes}`);
  }
  return out;
}
/** Advantage / Disadvantage from the modes switched on: [{ target: 'save:STR' | 'check:STR' | 'skill:Stealth' | 'allSaves' | 'attack' | 'initiative', x: 'adv' | 'dis', why }]. */
export function modeMarks(c) {
  const p = actionPrefs(c), out = [];
  for (const k of c.play?.activeModes || []) { const m = p.modes[k]; if (!m) continue; for (const a of m.adv || []) if (a && a.target && (a.x === 'adv' || a.x === 'dis')) out.push({ target: a.target, x: a.x, why: (m.label || k) + (a.only ? ` (${a.only} only)` : ''), ...(a.only ? { only: a.only } : {}) }); }
  return out;
}
/** Short text of what a switched-on mode is doing now ("AC +2, STR saves Adv"). */
export function modeNowText(m, got = {}, ctx = {}) {
  const lab = (st) => { const [s, a] = String(st).split(':'); return a ? `${a}${s === 'save' ? ' saves' : s === 'check' ? ' checks' : s === 'passive' ? ' passive' : s === 'saveDc' ? ' save DC' : ''}` : ({ ac: 'AC', attack: 'Attack', spellAttack: 'Spell attack', damage: 'Damage', saveDc: 'Save DC', initiative: 'Init', speed: 'Speed', hpMax: 'Max HP', allSaves: 'Saves', conc: 'Concentration', tempHp: 'Temp HP' }[s] || s); };
  const nums = modeEffects(m).map((e) => { const n = effNow(e, got, ctx); return n ? `${lab(e.stat)} ${n > 0 ? '+' : ''}${n}${e.only ? ` (${e.only} only)` : ''}` : ''; }).filter(Boolean);
  const ads = (m.adv || []).filter((a) => a && a.target).map((a) => (a.target === 'against' ? `attacks against you ${a.x === 'dis' ? 'Dis' : 'Adv'}` : `${lab(a.target)} ${a.x === 'dis' ? 'Dis' : 'Adv'}`) + (a.only ? ` (${a.only} only)` : ''));
  return [...nums, ...ads, ...(m.resist?.length ? [`Resistance: ${m.resist.join(', ')}`] : [])].join(', ');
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
    // Picked each time you hit: the sheet lists the types and doesn't choose one.
    const type = types.length > 1 ? null : types[0];
    return { dice: w.dice, type: type || types.join('/'), note: `${w.source}, once a turn`, pick: types.length > 1 ? { source: w.source, types, type } : null };
  });
}

export function actionRows(c, lib, d) {
  const prefs = actionPrefs(c), rows = [], seen = new Set();
  const castFor = (from) => d.casting.find((x) => fold(x.cls) === fold(from || '')) || d.casting[0] || null;
  const ownVars = { ...d.mods, PROF: d.pb, LVL: d.totalLevel, SPELLDC: d.casting[0]?.dc ?? 0, SPELLATK: d.casting[0]?.attack ?? 0 };
  const add = (r) => {
    if (seen.has(r.key)) return;
    seen.add(r.key);
    const group = prefs.group[r.key] || r.group || 'other';
    // Numbers the player added to a feature or item use (Adjust numbers on its ✎).
    const own = (r.kind === 'feature' || r.kind === 'item') && prefs.own?.[r.key];
    if (own) Object.assign(r, ownNumbers(own, ownVars), { own: true });
    rows.push({ ...r, group, starred: prefs.starred.includes(r.key), quick: prefs.quick.includes(r.key), hidden: prefs.hidden.includes(r.key), mode: prefs.modes[r.key] || null, modeOn: (c.play?.activeModes || []).includes(r.key) });
  };

  // Weapons.
  for (const a of d.attacks) add({ key: keyOf('w', a.name + (a.key === 'unarmed' ? '' : '-' + a.key)), kind: 'weapon', tag: 'Weapon', name: a.name, group: 'action', range: a.range,
    hit: { attack: a.attack }, effects: [{ dice: a.damage, type: a.damageType, attackKey: a.key }, ...(a.key === 'unarmed' ? [] : extraWeaponDice(c, d))],
    comp: '', text: [a.properties.join(', '), a.mastery ? `Mastery: ${a.mastery}` : '', ...a.notes].filter(Boolean).join('\n'), attackKey: a.key, mastery: a.mastery || '', rarity: rarityRank(c, lib, (c.inventory || []).find((it) => it.id === a.key)) });

  // Spells: cantrips and prepared ones (always-prepared and free casts too).
  const spellList = characterSpells(c, lib);
  for (const s of spellList) {
    if (!(s.level === 0 || s.prepared || s.always || s.free || s.single)) continue;
    const e = s.entry || {}, f = e.fields || {}, cast = castFor(s.cls || s.from);
    const { effects, upcast } = spellEffect(e, d.totalLevel, cast ? d.mods[cast.ability] : 0, spellDamageBonus(d, s, e, spellList), null);
    add({ key: keyOf('s', s.name), kind: 'spell', tag: ORD[s.level] || `L${s.level}`, name: s.name, group: economyOf('', f['Casting Time']) || 'action',
      range: f.Range || '', area: spellArea(e.text, f), hit: spellHit(e, cast, { ...d.mods, PROF: d.pb, LVL: d.totalLevel }), effects, comp: comps(f.Components), text: e.text || s.notes || '', from: s.from, spellIndex: s.index,
      conc: s.concentration, ritual: s.ritual, upcast, uses: s.free ? { label: 'free', used: !!s.free.used } : s.single ? { label: '1×', used: !!s.single.used } : null, missing: s.missing });
  }

  // Features from classes, subclasses, species, feats and the player's own choices (Invocations, Metamagic…).
  const feats = [];
  for (const k of c.levels?.length ? d.classes : []) {
    const ce = resolve(c, lib, 'class', k.cls).entry;
    for (const f of featuresUpTo(ce, k.level)) feats.push({ ...f, from: k.cls });
    if (k.subclass) { const se = resolve(c, lib, 'subclass', k.subclass).entry; for (const f of featuresUpTo(se, k.level)) feats.push({ ...f, from: k.subclass }); }
  }
  if (c.species) {
    const e = resolve(c, lib, 'species', c.species).entry, items = (e?.sections || []).flatMap((s) => s.items || []);
    // Species written as text (the 2024 entries: "You have these special traits."), read the same way as for its trackers.
    for (const i of items.length ? items : speciesTraits(e)) feats.push({ name: i.name, text: i.text || '', from: c.species });
  }
  for (const f of c.feats || []) {
    const e = resolve(c, lib, 'feat', f.name).entry || resolve(c, lib, 'feat', f.name.replace(/\s*\([^)]*\)\s*$/, '')).entry;
    feats.push({ name: f.name, text: e ? [e.text, ...(e.sections || []).flatMap((s) => (s.items || []).map((i) => `${i.name}. ${i.text}`))].filter(Boolean).join('\n') : '', from: 'Feat' });
  }
  for (const f of c.custom?.features || []) feats.push({ name: f.name, text: f.text || f.description || '', from: f.group || 'Your own' });
  // Dice that grow: from the class table or the text; a named die ("Superiority Die") is passed on to every feature
  // that rolls it (Blade Flourish rolls your Bardic Inspiration die), and "Your Superiority Die becomes a d10" upgrades it.
  const levelOf = (from) => (d.classes || []).find((k) => fold(k.cls) === fold(from || '') || fold(k.subclass || '') === fold(from || ''))?.level ?? null;
  const tablesOf = (from) => { const k = (d.classes || []).find((x) => fold(x.cls) === fold(from || '') || fold(x.subclass || '') === fold(from || '')); if (!k) return [];
    return [resolve(c, lib, 'class', k.cls).entry?.table, k.subclass ? resolve(c, lib, 'subclass', k.subclass).entry?.table : null].filter(Boolean); };
  const ownDie = new Map(), named = new Map();
  for (const f of feats) {
    const lv = levelOf(f.from); if (lv == null && !c.species) continue;
    const die = featureDie(f, tablesOf(f.from), lv ?? d.totalLevel);
    if (die) { ownDie.set(f, die); for (const n of [fold(cleanName(f.name)).trim(), ...dieNames(f.text)]) if (!named.has(n)) named.set(n, die); }
  }
  for (const f of feats) for (const m of String(f.text || '').matchAll(/Your ([A-Z][a-z]+(?: [A-Z][a-z]+)?) (?:Die|Dice) (?:becomes?|turns? into|are now) an? (d\d+)/g)) {
    const n = fold(m[1]).trim(), cur = named.get(n);
    if (cur && +cur.split('d')[1] < +m[2].slice(1)) { named.set(n, '1' + m[2]); for (const [g, dd] of ownDie) if (dd === cur && dieNames(g.text).includes(n)) ownDie.set(g, '1' + m[2]); }
  }
  const dieFor = (f) => ownDie.get(f) || (() => { for (const n of dieNames(f.text)) if (named.has(n)) return named.get(n); return null; })();
  for (const f of feats) {
    const key = keyOf('f', cleanName(f.name));
    const tr = trackerFor(d.trackers, f.name);
    const eco = economyOf(f.text);
    const wanted = eco || tr || ownDie.has(f) || prefs.group[key] || prefs.starred.includes(key) || prefs.quick.includes(key) || prefs.modes[key];
    if (!wanted || /^(spellcasting|pact magic|ability score improvement|epic boon)$/i.test(cleanName(f.name))) continue;
    const fn = featureNumbers(f.text, { level: d.totalLevel, classLevel: d.classes?.find((k) => fold(k.cls) === fold(f.from || ''))?.level ?? null, chosen: (c.custom?.features || []), vars: ownVars, cast: castFor(f.from) });
    const die = fn ? null : dieFor(f);
    const dieFx = die ? [{ dice: die, type: /extra[^.]{0,40}damage|damage[^.]{0,20}extra/i.test(f.text) ? 'extra' : '' }] : [];   // added to a hit (Sneak Attack): "5d6 extra"
    add({ key, kind: 'feature', tag: 'Feature', name: cleanName(f.name), group: eco || 'other', range: fn?.range || '', hit: fn?.hit || null, effects: fn?.effects || dieFx, comp: '', text: f.text, from: f.from, tracker: tr, ...(fn ? { auto: true } : {}) });
  }

  // Magic items that are used (charges, or an action in their description), unless they're a weapon already listed.
  const weaponIds = new Set(d.attacks.map((a) => a.key));
  for (const it of c.inventory || []) {
    if (weaponIds.has(it.id)) continue;
    const e = it.ref ? resolve(c, lib, 'item', it.ref.name || it.name).entry : resolve(c, lib, 'item', it.name).entry;
    const text = [e?.text, it.notes].filter(Boolean).join('\n');
    // Its own charges tracker; never another item's whose name starts the same ("Horn" and "Horn of Silent Alarm").
    const tr = (it.chargesKey && d.trackers.find((t) => t.key === it.chargesKey && t.active))
      || trackerFor(d.trackers.filter((t) => !t.item || t.item === it.id), it.name);
    const eco = economyOf(text, '', { prefer: 'action' });
    if (!tr && !(eco && (it.equipped || it.attuned))) continue;
    add({ key: keyOf('i', it.name), kind: 'item', tag: 'Item', name: it.name, group: eco || 'action', range: '', hit: null, effects: [], comp: '', text, tracker: tr, itemId: it.id, rarity: rarityRank(c, lib, it) });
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
const withPrefs = (c, fn) => { const next = JSON.parse(JSON.stringify(c)); next.actionPrefs = JSON.parse(JSON.stringify(ownPrefs(c))); fn(next.actionPrefs, next); return { character: next, events: [] }; };
export const toggleStar = (c, key) => withPrefs(c, (p) => { p.starred = p.starred.includes(key) ? p.starred.filter((k) => k !== key) : [...p.starred, key]; });
export const toggleQuick = (c, key) => withPrefs(c, (p) => { p.quick = p.quick.includes(key) ? p.quick.filter((k) => k !== key) : [...p.quick, key]; });
export const setGroup = (c, key, group) => withPrefs(c, (p) => { if (group === 'hidden') { if (!p.hidden.includes(key)) p.hidden.push(key); } else { p.hidden = p.hidden.filter((k) => k !== key); if (group) p.group[key] = group; else delete p.group[key]; } });
export const setMode = (c, key, mode) => withPrefs(c, (p, next) => { if (mode) p.modes[key] = mode; else { delete p.modes[key]; if (next.play) next.play.activeModes = (next.play.activeModes || []).filter((k) => k !== key); } });
/** A mode's number that is a die to roll each time it's switched on ("1d8", "d6+1"). */
export const isModeDie = (v) => /^\s*(?:\d*d\d+(\s*[+-]\s*\d+)?|die)\s*$/i.test(String(v ?? ''));   // "die": the feature's own die, as it is now
/** Switch a mode on or off. values: the numbers rolled for its dice ({ ac: 5 }), kept while it's on. */
export function toggleMode(c, key, values = null, until = null) {
  const next = JSON.parse(JSON.stringify(c));
  next.play = next.play || {};
  const on = next.play.activeModes || [];
  const turningOn = !on.includes(key);
  next.play.activeModes = turningOn ? [...on, key] : on.filter((k) => k !== key);
  const mv = { ...(next.play.modeValues || {}) };
  if (turningOn && values) mv[key] = values; else delete mv[key];
  next.play.modeValues = mv;
  // How long this time (chosen as it came on): 'turn' (start of my next turn), 'battle', '' (until I switch it off).
  const mu = { ...(next.play.modeUntil || {}) };
  if (turningOn && until != null) mu[key] = until; else delete mu[key];
  next.play.modeUntil = mu;
  next.stamps = { ...(next.stamps || {}), activeModes: new Date().toISOString(), modeValues: new Date().toISOString() };
  return { character: next, events: [] };
}
export const addCustom = (c, a) => withPrefs(c, (p) => { p.custom = [...(p.custom || []), { ...a, key: a.key || `c:${Date.now().toString(36)}` }]; });
export const removeCustom = (c, key) => withPrefs(c, (p) => { p.custom = (p.custom || []).filter((a) => a.key !== key); p.starred = p.starred.filter((k) => k !== key); p.quick = p.quick.filter((k) => k !== key); });

/** Keys of modes set to last one turn (switched off by the Turn button). */
export const turnModeKeys = (c) => Object.entries(actionPrefs(c).modes).filter(([k, m]) => m && (c.play?.modeUntil?.[k] ?? m.duration) === 'turn').map(([k]) => k);

/** A spell's effects cast with a higher slot ("The damage increases by 1d8 for each spell slot level above 1"):
 *  the dice added to the damage (or the healing). Same die: counted together (8d6 → 10d6); else added (+2d8).
 *  Wording it can't read: the effects as they are. */
export function upcastEffects(entry, effects, baseLevel, slotLevel) {
  const up = Math.max(0, (+slotLevel || 0) - (+baseLevel || 0));
  const list = (effects || []).map((x) => ({ ...x }));
  if (!up) return list;
  const t = `${entry?.fields?.['At Higher Levels'] || ''} ${entry?.text || ''}`;
  for (const m of t.matchAll(/\b(damage|healing)\b[^.]*?increases by (\d+)d(\d+) for each (?:spell )?slot level above (\d+)/gi)) {
    const x = list.find((o) => o.dice && (/heal/i.test(m[1]) ? o.type === 'heal' : o.type !== 'heal'));
    if (!x || x.upcast) continue;
    const n = +m[2] * up, die = +m[3];
    const mm = /^(\d+)d(\d+)(.*)$/.exec(x.dice);
    x.dice = mm && +mm[2] === die ? `${+mm[1] + n}d${die}${mm[3]}` : `${x.dice}+${n}d${die}`;
    x.upcast = true;
  }
  return list;
}

/* The Actions tab, as the old sheet: everything the character can do in a turn in one list, grouped by
   Action, Bonus Action, Reaction, Other and Additional features. Built from what the sheet already
   knows (weapons, prepared spells, features, magic items, trackers), plus the player's own choices in
   c.actionPrefs: starred for Quick ref, moved to another group, hidden, made into a mode, or added. */
import { resolve } from './engine.js';
import { costTracker, usesLeft, usesMax } from './play.js';
import { featuresUpTo, replacedBy } from './library.js';
import { characterSpells } from './spells.js';
import { fold, htmlToText } from './text.js';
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
  // "take the Disengage action as a Bonus Action" is a Bonus Action, not an action.
  if (/\b(?:the )?[A-Z]?[a-z]+ action as a Bonus Action\b/i.test(t) && !/\b(?:magic|utilize|attack) action\b(?! as a Bonus)/i.test(t.split(/as a Bonus Action/i)[0].replace(/\b\w+ action$/i, ''))) return 'bonus';
  // "...the target you hit... you can then use your Reaction to move" (Mobile Flourish): the Reaction is a follow-on to a
  // hit or the Attack action, not what sets it off, so it isn't a Reaction row (Chaos: Gust, "when hit by an Attack, you can
  // use your Reaction", still is).
  const follow = /\bthen\s+(?:you\s+can\s+)?(?:also\s+|immediately\s+)*use\s+your\s+reaction\b/i.exec(t);
  const t2 = follow && /\b(?:target|creature) you hit\b|\bwhen you hit\b|\bthe attack action\b|\bhit (?:a|the) (?:target|creature)\b/i.test(t.slice(0, follow.index)) ? t.slice(0, follow.index) + ' '.repeat(follow[0].length) + t.slice(follow.index + follow[0].length) : t;
  const hits = [
    ['bonus', /\bbonus action\b/i],
    ['reaction', /\breaction\b/i],
    ['action', /\b(?:magic|utilize|attack|dash|disengage|dodge|help|hide|search|study|influence) action\b|\bas an action\b|\btake an action\b|\buse (?:an|your) action\b/i],
  ].map(([k, re]) => { const m = re.exec(t2); return m ? [k, m.index] : null; }).filter(Boolean).sort((a, b) => a[1] - b[1]);
  if (prefer && hits.some((h) => h[0] === prefer)) return prefer;
  return hits.length ? hits[0][0] : null;
}

/** Damage, healing and conditions in a spell's text, cantrips scaled to the character's level. */
/** picks: { [spell name]: type } the player last chose for a spell whose damage type they pick. */
const DAMAGE_TYPES = 'Acid|Bludgeoning|Cold|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder';
export function spellEffect(entry, level, mod, bonus = null, picks = null) {
  const text = String(entry?.text || ''), higher = String(entry?.fields?.['At Higher Levels'] || '');
  const tier = level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
  // A cantrip's damage goes up at levels 5, 11 and 17: "levels 5 (2d10)" (2024) or "when you reach 5th level (2d6)" (older books).
  const scales = /levels 5 \(|5th level \(/i.test(higher + ' ' + text);
  const cantrip = /^cantrip$/i.test(entry?.fields?.Level || '') || /levels 5 \(/i.test(higher);
  const scale = (dice) => cantrip && scales ? dice.replace(/^(\d+)d/, (_, n) => `${+n * tier}d`) : dice;
  const out = [];
  const heal = /regains?\s+(?:a number of\s+)?Hit Points equal to (\d+d\d+)(?: plus your spellcasting ability modifier)?/i.exec(text);
  if (heal) out.push({ dice: heal[1] + (/plus your spellcasting ability modifier/i.test(heal[0]) && mod ? (mod > 0 ? `+${mod}` : `${mod}`) : ''), type: 'heal' });
  // "regains 4d8 + 15 Hit Points" (Regenerate), "regain 2d8 Hit Points" (Prayer of Healing).
  const heal2 = !heal && /\bregains? (\d+d\d+(?:\s*\+\s*\d+)?) Hit Points/i.exec(text);
  if (heal2) out.push({ dice: heal2[1].replace(/\s+/g, ''), type: 'heal' });
  const seen = new Set();
  const plusMod = (x) => (x && mod ? (mod > 0 ? `+${mod}` : `${mod}`) : '');
  // "3d10 Thunder damage"; older books write the type in lower case ("3d10 thunder damage"); "Psychic damage equal to
  // 3d12 plus your spellcasting ability modifier" (Conjure Fey).
  const found = [];
  for (const m of text.matchAll(new RegExp(`(\\d+d\\d+(?:\\s*\\+\\s*\\d+)?)\\s+(${DAMAGE_TYPES})\\s+damage`, 'gi'))) found.push({ at: m.index, dice: m[1].replace(/\s+/g, ''), type: m[2] });
  for (const m of text.matchAll(new RegExp(`\\b(${DAMAGE_TYPES}) damage equal to (\\d+d\\d+)( plus your spellcasting ability modifier)?`, 'gi'))) found.push({ at: m.index, dice: m[2] + plusMod(m[3]), type: m[1] });
  for (const f of found.sort((a, b) => a.at - b.at)) {
    const k = f.type.charAt(0).toUpperCase() + f.type.slice(1).toLowerCase();
    if (seen.has(k) || out.length >= 2) continue;
    seen.add(k); out.push({ dice: scale(f.dice), type: k });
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
  // Range Self and no shape, but its text gives a reach around you (Detect Magic: "within 30 feet of yourself").
  if (!shape && /^\s*Self\b/i.test(fields.Range || '')) {
    const w = /\bwithin (\d+) (?:feet|foot|ft\.?) of (?:yourself|you)\b/i.exec(String(text || ''));
    if (w) return { shape: 'Emanation', size: `${w[1]}-ft`, label: `Within ${w[1]} ft of you`, short: `${w[1]} ft` };
  }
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
  // "Rage" spends the "Rages" column's tracker: a name and its plural are the same tracker.
  const one = (s) => s.replace(/s$/, '');
  return trackers.find((t) => t.active && (fold(cleanName(t.label)) === n || one(fold(cleanName(t.label))) === one(n) || fold(t.label).startsWith(n + ' ') || fold(t.label).startsWith(n + ':'))) || null;
}

const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** The words a tracker goes by in rules text: "Focus Points" also as "Focus Point", "Superiority Dice" as "Superiority Die". */
function trackerWords(label) {
  const w = cleanName(String(label || '').replace(/\s*:\s*charges$/i, '')).split(/\s+/).filter(Boolean);
  if (!w.length) return null;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[’']/g, "[’']");
  const last = w[w.length - 1];
  const tail = /^points?$/i.test(last) ? 'points?' : /^(?:dice|die)$/i.test(last) ? '(?:dice|die)' : /^uses?$/i.test(last) ? 'uses?' : esc(last.replace(/s$/i, '')) + 's?';
  return [...w.slice(0, -1).map(esc), tail].join('\\s+');
}
/**
 * What a feature spends from one of your trackers: "expend 1 Focus Point", "spend 2 Sorcery Points",
 * "expend one use of your Channel Divinity", "expend a Superiority Die". { tracker, n } or null.
 */
export function spendFor(trackers, text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  let best = null;
  for (const tr of trackers || []) {
    if (!tr.active) continue;
    const words = trackerWords(tr.label); if (!words) continue;
    const re = new RegExp(`\\b(?:expend|expends|expending|spend|spends|spending)(?:\\s+and\\s+roll)?\\s+(?:(\\d+|a|an|one|two|three|four|five|six)\\s+)?(?:or more\\s+)?(?:single\\s+)?(?:(?:use|uses|charge|charges|die|dice|point|points)\\s+(?:of|from)\\s+)?(?:your\\s+|the\\s+|those\\s+|this class[’']s\\s+|your\\s+[A-Z][a-z]+[’']s\\s+)?${words}\\b`, 'i');
    let m = re.exec(t);
    // "When you expend a Focus Point, you can also gain …" (Bruised Ego): what happens when you spend one, not a cost.
    if (m && /\b(?:When|Whenever|Each time|If) you\s*$/i.test(t.slice(Math.max(0, m.index - 20), m.index))) m = null;
    if (m && (!best || m.index < best.at)) best = { tracker: tr, n: m[1] ? (+m[1] || NUMW[m[1].toLowerCase()] || 1) : 1, at: m.index };
    // A cost you choose: "spend the number of Sorcery Points that it costs", "expend 1 to 5 Sorcery Points", "spend at least 1 Sorcery Point".
    const v = new RegExp(`\\b(?:expend|spend)s?\\s+(?:the number of|any number of|a number of|at least \\d+|\\d+ to \\d+|one or more|(?:\\d+|one) or more)\\s+(?:of\\s+)?(?:your\\s+)?${words}\\b`, 'i').exec(t);
    if (v && (!best || v.index < best.at)) best = { tracker: tr, n: 1, at: v.index, vary: true };
    // "expend 5 Hit Points from the healing pool of Lay On Hands"
    const hp = new RegExp(`\\bexpend\\s+(\\d+)\\s+Hit Points from (?:the )?(?:healing )?pool of (?:your )?${words}\\b`, 'i').exec(t);
    if (hp && (!best || hp.index < best.at)) best = { tracker: tr, n: +hp[1], at: hp.index };
  }
  return best ? { tracker: best.tracker, n: best.n, ...(best.vary ? { vary: true } : {}) } : null;
}
/**
 * The named uses inside a feature's text, each on its own line: "Flurry of Blows. You can expend 1 Focus Point to make
 * two Unarmed Strikes as a Bonus Action." Only ones you take (an action, Bonus Action or Reaction) or that spend
 * from a tracker. [{ name, text }], and the text left over for the feature itself.
 */
/** A feature whose named parts are options to choose between, not separate uses. */
export function isChoiceOfOptions(text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  if (/\bgains? the following options\b/i.test(t)) return false;   // new uses added to another feature (Magic Item Tinker)
  return /\b(?:choose one of the following|(?:do|gain|create|radiates?|take) one of the following|one of the following (?:benefits|effects|options|auras|armor models|forms)|options? of your choice|with the following options|choose (?:one|the option|an option)[^.]{0,60}each time|(?:based on|depends on) the [\w ]{3,30}? (?:you chose|chosen|you have))\b/i.test(t);
}
export function featureParts(text, trackers = [], parent = '') {
  const parts = [], rest = [];
  // A lead-in that is the feature itself ("Using Bardic Inspiration." in Bardic Inspiration, "Dual Shot." in Dual Shot) stays in it: the feature's own row takes its action.
  const self = (n) => { const a = fold(n), p = fold(String(parent).replace(/^level \d+:\s*/i, '')); return !!p && (a === p || a === 'using ' + p); };
  for (const line of String(text || '').split('\n')) {
    const m = /^\s*([A-Z][\w’'-]*(?:\s+(?:of|the|and|to|a|[A-Z][\w’'-]*)){0,5})\.\s+(\S.*)$/.exec(line);
    if (m && m[1].length <= 40 && !/^(?:Prerequisite|Note|Example|Level|Cantrips|Spells?|Spellcasting Focus|Spell Slots|Repeatable)$/i.test(m[1]) && !self(m[1]) && (economyOf(m[2]) || spendFor(trackers, m[2]))) parts.push({ name: m[1].trim(), text: m[2].trim() });
    else rest.push(line);
  }
  return { parts, rest: rest.join('\n') };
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
  const fail = /(?:On a failed save|on a failure|If the save fails|Failure:|saving throw[^.,]{0,50}? or (?:take|have|be|become|fall|drop)\b|saving throw[^.]{0,60}?, or (?:the target|it|they)\b)/i.exec(t);
  if (!fail) return null;   // extra damage on a hit is added to the attack, not a row of its own
  // The save it belongs to: the last one named before the damage, and close to it (one feature, not the next).
  const before = t.slice(Math.max(0, fail.index - 450), fail.index + 40);
  const svs = [...before.matchAll(new RegExp(`\\b(${AB}) saving throw`, 'gi'))];
  if (!svs.length) return null;
  const sv = svs[svs.length - 1];
  const end = t.indexOf('.', fail.index + 12);
  // The sentence from the save it names: "make a Constitution saving throw, taking 10d12 Force damage on a failed save".
  const svAt = Math.max(0, fail.index - 450) + sv.index, dot = t.lastIndexOf('. ', fail.index);
  const from = svAt > dot && /taking|takes?/i.test(t.slice(svAt, fail.index)) ? svAt : fail.index;
  let sentence = t.slice(from, end < 0 ? undefined : end + 1);
  // "…, or the target disappears… The target takes 8d10 Psychic damage": the damage is in the next sentence.
  if (!/\d+d\d+|condition\b/.test(sentence) && end > 0) { const e2 = t.indexOf('.', end + 2); sentence += t.slice(end + 1, e2 < 0 ? undefined : e2 + 1); }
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
    if (!m || /^\s*(?:per|for each)\b/i.test(sentence.slice(m.index + m[0].length, m.index + m[0].length + 20))) {
      // No damage: a save against a condition ("On a failed save, the target has the Stunned condition").
      const cond = /(?:has|have) the ([A-Z][a-z]+(?: or [A-Z][a-z]+)?) condition|(?:is|be) (Blinded|Charmed|Deafened|Frightened|Grappled|Incapacitated|Paralyzed|Petrified|Poisoned|Prone|Restrained|Stunned|Unconscious)\b/.exec(sentence);
      if (!cond || m) return null;
      return { hit: { save: ABIL[sv[1].toLowerCase()], dc: saveDc(t, ctx) }, effects: [{ text: cond[1] || cond[2] }], range: rangeOf(t), from: 'text' };
    }
    dmg.push({ dice: m[1], type: null, add: 0 });
  }
  // How the dice grow: "when you reach character levels 5 (2d10), 11 (3d10)…" or "<Class> level 6 (2d8)".
  const grow = /increases? (?:by \d+d\d+ )?when you reach ((?:character|[A-Z][a-z]+) )?levels? ([^.]*)/i.exec(t);
  if (grow) {
    const lvl = /character/i.test(grow[1] || '') || ctx.classLevel == null ? level : clsLevel;
    for (const m of grow[2].matchAll(/(\d+) \((\d+d\d+)\)/g)) if (lvl >= +m[1]) dmg[0].dice = m[2];
  }
  const out = { hit: { save: ABIL[sv[1].toLowerCase()], dc: saveDc(t, ctx) }, effects: [], range: '', from: 'text' };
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
  out.range = rangeOf(t);
  return out;
}
const ABN = 'Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma';
/** "DC equals 8 plus your Wisdom modifier and Proficiency Bonus", else your spell save DC, else the class's own DC (ctx.classDc). */
export function dcFormula(t, vars = {}) {
  const dc = new RegExp(`DC (?:equals |is |of )?8 (?:plus|\\+) (?:your )?(${ABN}|spellcasting ability) modifier[^.)]{0,40}? (?:and|\\+|plus) (?:your )?Proficiency Bonus`, 'i').exec(String(t || '').replace(/\s+/g, ' '));
  if (!dc) return null;
  if (/spellcasting/i.test(dc[1])) return 'cast';
  return 8 + (vars[ABIL[dc[1].toLowerCase()]] || 0) + (vars.PROF || 0);
}
function saveDc(t, ctx = {}) {
  const f = dcFormula(t, ctx.vars || {});
  if (f === 'cast') return ctx.cast ? ctx.cast.dc : null;
  if (f != null) return f;
  if (/spell save DC/i.test(t) && ctx.cast) return ctx.cast.dc;
  return ctx.classDc ?? (ctx.cast ? ctx.cast.dc : null);
}
function rangeOf(t) {
  const areas = [...t.matchAll(/(\d+)-foot(?:-long|-radius)? (Cone|Line|Sphere|Cube|Emanation|Cylinder|radius)/g)].map((m) => `${m[1]} ft ${m[2].toLowerCase()}`);
  const near = /within (\d+) feet of (?:you|yourself)/i.exec(t);
  return [...new Set(areas)].slice(0, 2).join(' / ') || (near ? `${near[1]} ft` : '');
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
  // Every part filled in, so a partly saved set (an older sheet) never breaks the Actions page.
  if (c.actionPrefs) return { starred: [], group: {}, hidden: [], modes: {}, custom: [], ...c.actionPrefs, quick: c.actionPrefs.quick || [...(c.actionPrefs.starred || [])] };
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
  ['initiative', 'Initiative'], ['speed', 'Speed'], ['speedMul', 'Speed multiplied (2 = doubled)'], ['flySpeed', 'Fly Speed'], ['swimSpeed', 'Swim Speed'], ['climbSpeed', 'Climb Speed'], ['burrowSpeed', 'Burrow Speed'], ['hpMax', 'Hit Point maximum'], ['tempHp', 'Temporary HP when it comes on'], ['allSaves', 'All saving throws'], ['save', 'One saving throw'],
  ['conc', 'Concentration saves'], ['check', 'Ability checks of one ability'], ['skill', 'One skill'], ['passive', 'One passive score'],
  ['d20', 'Every d20 Test (attacks, checks, saves)'], ['trackerMax', 'A tracker’s total (more or fewer uses)']];
/** What a mode can give Advantage / Disadvantage on. */
export const MODE_AD = [['attack', 'Attack rolls'], ['spellAttack', 'Spell attack rolls'], ['against', 'Attack rolls against you'], ['againstOA', 'Opportunity Attacks against you'], ['initiative', 'Initiative'], ['allSaves', 'All saving throws'],
  ['save', 'One saving throw'], ['conc', 'Concentration saves'], ['check', 'Ability checks of one ability'], ['skill', 'One skill']];
const LEGACY_F = ['ac', 'attack', 'damage', 'saveDc'];
/** A mode's value taken from the sheet: an ability modifier or the Proficiency Bonus ("INT", "-PB", "INT min 1"). */
export const isModeRef = (v) => /^\s*[+-]?\s*(?:\d+\s*[x×]\s*)?(STR|DEX|CON|INT|WIS|CHA|PB)(\s*\(?\s*min(?:imum)?\s*(?:of\s*)?[+-]?\d+\s*\)?)?\s*$/i.test(String(v ?? ''));
/** What an "Only for" says, as the sheet can apply it: an ability ('STR'), 'melee' / 'ranged', or a class's spells ('cls:Sorcerer'); null if it can't tell. */
export function onlyKey(only) {
  const t = String(only || '').trim(); if (!t) return null;
  const AB = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA', str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA' };
  let m;
  if ((m = /^(strength|dexterity|constitution|intelligence|wisdom|charisma|str|dex|con|int|wis|cha)\b/i.exec(t))) return AB[m[1].toLowerCase()];
  if (/^melee\b/i.test(t)) return 'melee';
  if (/^unarmed(?: strikes?)?$/i.test(t)) return 'unarmed';
  if (/^monk(?: weapons?)?$/i.test(t)) return 'monk';
  if (/^ranged\b/i.test(t)) return 'ranged';
  if ((m = /^(.+?) spells?$/i.exec(t))) return 'cls:' + m[1].trim();
  return null;
}
/** The number a reference stands for now. ctx: { mods, pb }. */
export function modeRefValue(v, ctx = {}) {
  const m = /^\s*([+-])?\s*(?:(\d+)\s*[x×]\s*)?(STR|DEX|CON|INT|WIS|CHA|PB)(?:\s*\(?\s*min(?:imum)?\s*(?:of\s*)?([+-]?\d+)\s*\)?)?\s*$/i.exec(String(v ?? ''));
  if (!m) return 0;
  const k = m[3].toUpperCase();
  let n = k === 'PB' ? +ctx.pb || 0 : +(ctx.mods || {})[k] || 0;
  if (m[4] != null) n = Math.max(+m[4], n);   // "at least 1", then doubled ("twice your Wisdom modifier, minimum 1")
  if (m[2]) n *= +m[2];
  return m[1] === '-' ? -n : n;
}
/** "SPD": as much as your Speed (a Fly Speed equal to your Speed). */
export const isSpeedRef = (v) => /^\s*(?:spd|speed|your speed)\s*$/i.test(String(v ?? ''));
export const OTHER_SPEED = { flySpeed: 'Fly', swimSpeed: 'Swim', climbSpeed: 'Climb', burrowSpeed: 'Burrow' };
const valueOk = (v) => isModeDie(v) || isModeRef(v) || isSpeedRef(v) || !!+v;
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
  for (const k of on) {
    const m = p.modes[k];
    if (!m) continue;
    const got = c.play?.modeValues?.[k] || {};
    for (const e of modeEffects(m)) {
      // A Fly, Swim, Climb or Burrow Speed while it's on: so many feet, or your Speed (worked out once your Speed is known).
      const kind = OTHER_SPEED[e.stat];
      if (kind) { const v = isSpeedRef(e.value) ? { mult: 1 } : { ft: effNow(e, got, ctx) }; const had = out.modeSpeeds?.[kind]; if (v.mult || v.ft > 0) { out.modeSpeeds = out.modeSpeeds || {}; if (!had || (v.mult && !had.mult) || (v.ft || 0) > (had.ft || 0)) out.modeSpeeds[kind] = { ...v, why: m.label || k }; } continue; }
      addEffect(out, e, effNow(e, got, ctx));
    }
  }
  return out;
}
/** Adjustments from items' own changes (Speed +10, AC +1, Stealth +2...), set in the item's Edit: while it is equipped,
    and attuned when it needs attunement. `active(it)` says whether an item counts. ctx: { mods, pb }. */
export function itemAdjust(c, active, ctx = {}) {
  const out = {};
  for (const it of c.inventory || []) {
    if (!(it.effects || []).length || !active(it)) continue;
    for (const e of modeEffects({ effects: it.effects })) if (e.stat !== 'tempHp' && !isModeDie(e.value)) addEffect(out, e, effNow(e, {}, ctx));
  }
  return out;
}
/** One change added into an adjustments object (the shape the engine reads). */
export function addEffect(out, e, n) {
  if (!n) return;
  const add = (k, v) => { out[k] = (out[k] || 0) + v; };
  const addIn = (g, k, v) => { out[g] = out[g] || {}; out[g][k] = (out[g][k] || 0) + v; };
  const i0 = String(e.stat).indexOf(':'), st = i0 < 0 ? String(e.stat) : String(e.stat).slice(0, i0), arg = i0 < 0 ? undefined : String(e.stat).slice(i0 + 1);   // a tracker's key has colons
  const ok = onlyKey(e.only);
  if (st === 'trackerMax' && arg) return addIn('trackerMax', arg, n);
  if (st === 'saveDc' && (arg || ok?.startsWith('cls:'))) addIn('saveDcBy', arg || ok.slice(4), n);   // one class's spells only (Innate Sorcery: Sorcerer spells)
  else if ((st === 'attack' || st === 'spellAttack') && ok?.startsWith('cls:')) addIn('spellAttackBy', ok.slice(4), n);
  else if ((st === 'attack' || st === 'damage') && ok && !ok.startsWith('cls:')) addIn(st + 'By', ok, n);   // Rage: Strength attacks only
  else if (st === 'attack') { add('attack', n); add('spellAttack', n); }   // an attack bonus counts for spell attacks too
  else if (st === 'speedMul') out.speedMul = Math.max(out.speedMul || 1, n);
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
  const lab = (st) => { const i0 = String(st).indexOf(':'), s = i0 < 0 ? String(st) : String(st).slice(0, i0), a = i0 < 0 ? '' : String(st).slice(i0 + 1); if (s === 'trackerMax') return `${String(a).replace(/^use:/, '').replace(/-/g, ' ')} uses`; return a ? `${a}${s === 'save' ? ' saves' : s === 'check' ? ' checks' : s === 'passive' ? ' passive' : s === 'saveDc' ? ' save DC' : ''}` : ({ ac: 'AC', attack: 'Attack', spellAttack: 'Spell attack', damage: 'Damage', saveDc: 'Save DC', initiative: 'Init', speed: 'Speed', hpMax: 'Max HP', allSaves: 'Saves', conc: 'Concentration', tempHp: 'Temp HP' }[s] || s); };
  const nums = modeEffects(m).map((e) => { if (OTHER_SPEED[e.stat]) { if (isSpeedRef(e.value)) return `${OTHER_SPEED[e.stat]} Speed = your Speed`; const f = effNow(e, got, ctx); return f > 0 ? `${OTHER_SPEED[e.stat]} Speed ${f} ft.` : ''; } const n = effNow(e, got, ctx); if (e.stat === 'speedMul') return n > 1 ? `Speed ×${n}` : ''; return n ? `${lab(e.stat)} ${n > 0 ? '+' : ''}${n}${e.only ? ` (${e.only} only)` : ''}` : ''; }).filter(Boolean);
  const ads = (m.adv || []).filter((a) => a && a.target).map((a) => (a.target === 'against' ? `attacks against you ${a.x === 'dis' ? 'Dis' : 'Adv'}` : a.target === 'againstOA' ? `Opportunity Attacks against you ${a.x === 'dis' ? 'Dis' : 'Adv'}` : `${lab(a.target)} ${a.x === 'dis' ? 'Dis' : 'Adv'}`) + (a.only ? ` (${a.only} only)` : ''));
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

/* A player's own action: Hit / DC and Effect as typed, worked out from the sheet's numbers where they name them
   ("STR+PROF" → +7, "DC 8+WIS+PROF" → DC 14, "1d8+STR Slashing" → 1d8+3 Slashing). Anything else stays as text. */
const TERM = '(?:\\d*d\\d+|\\d+|STR|DEX|CON|INT|WIS|CHA|PROF|PB)';
export function customHit(hit, vars) {
  const s = String(hit || '').replace(/[\u2212\u2013]/g, '-').trim();
  if (!s) return null;
  if (/^[+-]?\d+$/.test(s)) return { attack: +s };
  const dc = /^DC\s*(.+?)(?:\s+(STR|DEX|CON|INT|WIS|CHA)(?:\s+save)?)?$/i.exec(s);
  if (dc) { const n = /^\d+$/.test(dc[1].trim()) ? +dc[1] : bonusOf(dc[1], vars); if (n) return dc[2] ? { save: dc[2].toUpperCase(), dc: n } : { text: `DC ${n}` }; }
  if (new RegExp(`^[+-]?\\s*${TERM}(?:\\s*[+-]\\s*${TERM})*$`, 'i').test(s) && !/d\d/i.test(s)) return { attack: bonusOf(s, vars) };
  return { text: s };
}
export function customEffect(effect, vars) {
  const s = String(effect || '').replace(/[\u2212\u2013]/g, '-').trim();
  const m = new RegExp(`^(${TERM}(?:\\s*[+-]\\s*${TERM})*)(?:\\s+(.*))?$`, 'i').exec(s);
  if (!m || !/d\d/i.test(m[1])) return { text: s };
  // The dice stay dice; the sheet's numbers (STR, PROF…) become one number after them.
  const parts = m[1].replace(/\s+/g, '').match(/[+-]?[^+-]+/g) || [];
  let dice = '', n = 0;
  for (const p of parts) { if (/d\d/i.test(p)) dice += (dice && !/^[+-]/.test(p) ? '+' : '') + p; else n += /^[+-]?\d+$/.test(p) ? +p : bonusOf(p, vars); }
  return { dice: dice.replace(/^\+/, '') + (n ? (n > 0 ? `+${n}` : `${n}`) : ''), type: (m[2] || '').trim() };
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
    rows.push({ ...r, group, starred: prefs.starred.includes(r.key), quick: prefs.quick.includes(r.key), hidden: prefs.hidden.includes(r.key), ownHidden: prefs.hidden.includes(r.key), mode: prefs.modes[r.key] || null, modeOn: (c.play?.activeModes || []).some((k) => k === r.key || k.startsWith(`${r.key}#opt:`)) });
  };

  // Weapons.
  for (const a of d.attacks) add({ key: keyOf('w', a.name + (a.key === 'unarmed' ? '' : '-' + a.key)), kind: 'weapon', tag: 'Weapon', name: a.name, group: 'action', range: a.range,
    hit: { attack: a.attack }, effects: [{ dice: a.damage, type: a.damageType, attackKey: a.key }, ...(a.key === 'unarmed' ? [] : extraWeaponDice(c, d))],
    comp: '', text: [a.properties.join(', '), a.mastery ? `Mastery: ${a.mastery}` : '', ...a.notes].filter(Boolean).join('\n'), attackKey: a.key, mastery: a.mastery || '', rarity: rarityRank(c, lib, (c.inventory || []).find((it) => it.id === (a.ammo || a.itemId || a.key))) });

  // Spells: cantrips and prepared ones (always-prepared and free casts too).
  const spellList = characterSpells(c, lib);
  for (const s of spellList) {
    if (!(s.level === 0 || s.prepared || s.always || s.free || s.single || s.grant)) continue;
    const e = s.entry || {}, f = e.fields || {};
    const own = s.ability ? { ability: s.ability, dc: 8 + (d.mods[s.ability] || 0) + d.pb, attack: (d.mods[s.ability] || 0) + d.pb } : null;
    const cast = own && !d.casting.some((x) => fold(x.cls) === fold(s.cls || s.from || '')) ? own : castFor(s.cls || s.from);
    const se = spellEffect(e, d.totalLevel, cast ? d.mods[cast.ability] : 0, spellDamageBonus(d, s, e, spellList), null);
    // Cast from an item at a set level ("Cure Wounds (level 3)"): its dice at that level, and that level as its tag.
    const effects = s.fixedLevel > s.level ? upcastEffects(e, se.effects, s.level, s.fixedLevel) : se.effects, upcast = se.upcast;
    add({ key: keyOf('s', s.name), kind: 'spell', tag: ORD[s.fixedLevel || s.level] || `L${s.level}`, name: s.name, group: economyOf('', f['Casting Time']) || 'action',
      range: f.Range || '', area: spellArea(e.text, f), hit: spellHit(e, cast, { ...d.mods, PROF: d.pb, LVL: d.totalLevel }), effects, comp: comps(f.Components), text: e.text || s.notes || '', from: s.from, spellIndex: s.index,
      conc: s.concentration, ritual: s.ritual, upcast, uses: s.free ? { label: 'Free', used: !usesLeft(s.free), ...(usesMax(s.free) > 1 ? { left: usesLeft(s.free), max: usesMax(s.free) } : {}) } : s.grant === 'atWill' && s.level > 0 ? { label: 'No slot', used: false } : s.grant === 'ritual' ? { label: 'Ritual', used: false } : s.single ? { label: '1×', used: !usesLeft(s.single), ...(usesMax(s.single) > 1 ? { left: usesLeft(s.single), max: usesMax(s.single) } : {}) } : null, missing: s.missing , ...(s.cost ? (() => { const tr = costTracker(d, s.cost); return tr ? { tracker: tr, spendN: s.cost.n, castCost: true } : {}; })() : {}) });
  }

  // Features from classes, subclasses, species, feats and the player's own choices (Invocations, Metamagic…).
  const feats = [];
  for (const k of c.levels?.length ? d.classes : []) {
    const ce = resolve(c, lib, 'class', k.cls).entry;
    for (const f of featuresUpTo(ce, k.level)) feats.push({ ...f, from: k.cls });
    if (k.subclass) { const se = resolve(c, lib, 'subclass', k.subclass).entry; for (const f of featuresUpTo(se, k.level)) feats.push({ ...f, from: k.subclass }); }
  }
  { const rep = replacedBy(feats); for (let i = feats.length - 1; i >= 0; i--) if (rep(feats[i].name)) feats.splice(i, 1); }
  if (c.species) {
    const e = resolve(c, lib, 'species', c.species).entry, items = (e?.sections || []).flatMap((s) => s.items || []);
    // Species written as text (the 2024 entries: "You have these special traits."), read the same way as for its trackers.
    // A trait that starts later ("Starting at character level 5…": Large Form, Draconic Flight) isn't an action before then.
    const lvl = (c.levels || []).length;
    const startsAt = (t) => +((/^\s*(?:when you reach|starting at|once you reach) character level (\d+)/i.exec(t || '') || [])[1]) || 0;
    for (const i of items.length ? items : speciesTraits(e)) if (!(lvl && startsAt(i.text) > lvl)) feats.push({ name: i.name, text: i.full || i.text || '', from: c.species });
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
  // What your features change on your weapons: a damage type you can choose instead (Empowered Strikes: "your choice of
  // Force damage or its normal damage type"), or a longer reach ("your reach increases by 5 feet"). Shown on the row.
  for (const f of feats) {
    const t = String(f.text || '').replace(/\s+/g, ' '), nm = cleanName(f.name);
    for (const m of t.matchAll(/[^.]*?your choice of ([A-Z][a-z]+(?:,? (?:or )?[A-Z][a-z]+)*) damage or (?:its|the weapon's|their) normal damage type/g)) {
      const s = m[0];
      if (!/\byou (?:deal|hit|make)\b|\byour (?:Unarmed Strike|weapon|pact weapon)/i.test(s) || /\bwhenever it\b|\bit hits\b|\bspell\b/i.test(s)) continue;   // the beast's attacks, a spell's damage
      const onUnarmed = /unarmed/i.test(s), onWeapon = /\bweapons?\b/i.test(s), types = m[1].split(/,\s*|\s+or\s+/).filter(Boolean).join(' or ');
      for (const r of rows) if (r.kind === 'weapon' && (r.attackKey === 'unarmed' ? onUnarmed : onWeapon) && r.effects[0]) {
        r.effects[0] = { ...r.effects[0], note: [r.effects[0].note, `or ${types}`].filter(Boolean).join(' · ') };
        r.text = [r.text, `${nm}: can deal ${types} damage instead${/while your Rage/i.test(s) ? ' while raging' : ''}.`].filter(Boolean).join('\n');
      }
    }
    const reach = /\byour reach (?:increases|is increased|extends) by (\d+) feet|\breach (?:for|of) [^.]*? increases by (\d+) feet/i.exec(t);
    if (reach) {
      const when = (/\b(while|when) ([^,.]{4,60})/i.exec(t.slice(Math.max(0, reach.index - 120), reach.index + 80)) || [])[0] || '';
      for (const r of rows) if (r.kind === 'weapon' && !/ft\.? \//.test(r.range || '') && !/range|thrown|ammunition/i.test(r.text || '') )
        r.text = [r.text, `${nm}: reach +${reach[1] || reach[2]} ft${when ? ' ' + when.trim() : ''}.`].filter(Boolean).join('\n');
    }
  }
  // A class's own save DC, said once in one feature (Monk's Focus: 8 + Wisdom + Proficiency Bonus), for its other features.
  const classDc = {};
  for (const f of feats) { const v = dcFormula(f.text, ownVars); if (typeof v === 'number' && classDc[fold(f.from || '')] == null) classDc[fold(f.from || '')] = v; }
  const dcOf = (from) => { const k = (d.classes || []).find((x) => fold(x.subclass || '') === fold(from || '')); return classDc[fold(from || '')] ?? (k ? classDc[fold(k.cls)] : null) ?? null; };
  const numbersOf = (text, from) => featureNumbers(text, { level: d.totalLevel, classLevel: d.classes?.find((k) => fold(k.cls) === fold(from || ''))?.level ?? null, chosen: (c.custom?.features || []), vars: ownVars, cast: castFor(from), classDc: dcOf(from) });
  for (const f of feats) {
    if (/^(spellcasting|pact magic|ability score improvement|epic boon)$/i.test(cleanName(f.name))) continue;
    // The named uses inside it (Monk's Focus: Flurry of Blows, Patient Defense, Step of the Wind): each its own row.
    // Options you choose between (Armor Model, Charger, Final Night Catharsis): one row with all of them, never a row each as
    // if you had them all. Uses you pick as you go, each its own action (Monk's Focus, Channel Divinity), stay apart.
    const { parts, rest } = isChoiceOfOptions(f.text) ? { parts: [], rest: f.text } : featureParts(f.text, d.trackers, cleanName(f.name));
    for (const p of parts) {
      const sp = spendFor(d.trackers, p.text), tr = trackerFor(d.trackers, p.name) || sp?.tracker || null;
      // A use headed with a bare rules word (Lucky's "Advantage." and "Disadvantage."): not a name to show. Uses like that
      // which spend the same points are one row named after them ("Luck Points"), each use in its text; without points,
      // the feature's name with the use's.
      const bare = /^(?:Advantage|Disadvantage|Reroll|Bonus|Reaction|Attack|Damage|Defen[cs]e|Healing)$/i.test(p.name);
      if (bare) {
        const nm = tr ? cleanName(tr.label) : `${cleanName(f.name)}: ${p.name}`, bk = keyOf('f', nm);
        const got = rows.find((r) => r.key === bk && r.part);
        if (got) { got.text += `\n${p.name}. ${p.text}`; continue; }
        p.head = p.name; p.name = nm;
      }
      const key = keyOf('f', p.name);
      // A later feature that improves it (Heightened Focus: Flurry of Blows makes three strikes): added to its text.
      const had = rows.find((r) => r.key === key && r.part);
      if (had) { had.text += `\n\n${cleanName(f.name)}: ${p.text}`; continue; }
      let fn = numbersOf(p.text, f.from);
      // "make one Unarmed Strike as a Bonus Action", "make two Unarmed Strikes": your Unarmed Strike's hit and damage.
      const ua = !fn?.effects?.length && /\bUnarmed Strikes?\b/.test(p.text) && !/Temporary Hit Points|Disengage|Dodge/i.test(p.text) ? rows.find((r) => r.attackKey === 'unarmed') : null;
      if (ua) fn = { hit: ua.hit, effects: ua.effects.map((e) => ({ ...e })), range: ua.range };
      const die = fn?.effects?.length ? null : dieFor({ ...f, text: p.text }) || (/\bMartial Arts die\b|\byour [A-Z][a-z]+ (?:Die|die)\b/.test(p.text) ? dieFor(f) : null);
      add({ key, kind: 'feature', tag: 'Feature', name: p.name, group: economyOf(p.text) || 'other', range: fn?.range || '', hit: fn?.hit || null,
        effects: fn?.effects?.length ? fn.effects : (die ? [{ dice: die, type: /temporary hit points/i.test(p.text) ? 'temp HP' : '' }] : []), comp: '', text: `${p.head || p.name}. ${p.text}`, from: f.from, part: cleanName(f.name), tracker: tr, spendN: !trackerFor(d.trackers, p.name) && sp ? sp.n : null, ...(sp?.vary && !trackerFor(d.trackers, p.name) ? { vary: true } : {}), ...(fn ? { auto: true } : {}) });
    }
    const key = keyOf('f', cleanName(f.name));
    const own = parts.length ? rest : f.text;
    const sp = spendFor(d.trackers, own);
    const tr = trackerFor(d.trackers, f.name) || sp?.tracker || null;
    const eco = economyOf(own);
    const wanted = eco || tr || ownDie.has(f) || prefs.group[key] || prefs.starred.includes(key) || prefs.quick.includes(key) || prefs.modes[key];
    if (!wanted) continue;
    const fn = numbersOf(own, f.from);
    const die = fn?.effects?.length ? null : dieFor(f);
    const dieFx = die ? [{ dice: die, type: /extra[^.]{0,40}damage|damage[^.]{0,20}extra/i.test(f.text) ? 'extra' : '' }] : [];   // added to a hit (Sneak Attack): "5d6 extra"
    add({ key, kind: 'feature', tag: 'Feature', name: cleanName(f.name), group: eco || economyOf(f.text) || 'other', range: fn?.range || '', hit: fn?.hit || null, effects: fn?.effects?.length ? fn.effects : dieFx, comp: '', text: f.text, from: f.from, tracker: tr, spendN: !trackerFor(d.trackers, f.name) && sp ? sp.n : null, ...(sp?.vary && !trackerFor(d.trackers, f.name) ? { vary: true } : {}), ...(fn ? { auto: true } : {}) });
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
    const ik = keyOf('i', it.name);
    if (!tr && !(eco && (it.equipped || it.attuned)) && !prefs.modes[ik] && !prefs.starred.includes(ik) && !prefs.quick.includes(ik)) continue;   // or made a mode (Boots of Speed)
    add({ key: ik, kind: 'item', tag: 'Item', name: it.name, group: eco || 'action', range: '', hit: null, effects: [], comp: '', text, tracker: tr, itemId: it.id, rarity: rarityRank(c, lib, it) });
  }

  // The player's own.
  for (const a of prefs.custom || []) add({ key: a.key, kind: 'custom', tag: a.tag || 'Custom', name: a.name, group: a.group || 'action', range: a.range || '', hit: customHit(a.hit, ownVars),
    effects: a.effect ? [customEffect(a.effect, ownVars)] : [],
    comp: '', text: a.notes || '', custom: true, ...(a.modeOnly ? { modeOnly: true } : {}),
    // A tracker it uses, chosen when it was added (a ward, rolled dice, uses): its controls on the row.
    ...(a.tracker ? { tracker: (d.trackers || []).find((t) => t.key === a.tracker && t.active) || undefined } : {}) });

  // Old-sheet extras the database doesn't describe (homebrew features): keep the ones the player had.
  // Treated as a rebuild: an old row the sheet already builds under another word order or punctuation ("Flourish -
  // Defensive" for Defensive Flourish) is that row, not a second one; a star or Quick ref mark on it carries over.
  const words = (n) => fold(cleanName(n)).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !/^(?:the|of|a)$/.test(w)).sort().join(' ');
  const built = new Map(rows.map((r) => [words(r.name), r]));
  for (const a of c.legacy?.actions || []) {
    if (a.kind === 'spell' || a.kind === 'item' || a.kind === 'weapon') continue;
    const key = keyOf('f', cleanName(a._libName || a.name));
    if (seen.has(key)) continue;
    const same = built.get(words(a._libName || a.name));
    if (same) { if (prefs.starred.includes(key)) same.starred = true; if (prefs.quick.includes(key)) same.quick = true; continue; }
    const tr = trackerFor(d.trackers, a._linkedTrackerLabel || a.name);
    add({ key, kind: 'feature', tag: 'Feature', name: cleanName(a.name), group: a.atype === 'feature' ? 'additional' : a.atype || 'other', range: a.range || '', hit: null, effects: a.damage ? [{ text: a.damage }] : [], comp: '', text: htmlToText(a.desc || a.notes || ''), from: a.source || '', tracker: tr, legacy: true });
  }
  // Rows a mode shows: only there while that mode is on (Rage's attacks, a form's own actions); hidden otherwise.
  const on = new Set(c.play?.activeModes || []), gate = new Map();
  for (const [mk, m] of Object.entries(prefs.modes || {})) for (const k of m?.shows || []) if (k !== mk) { const g = gate.get(k) || []; g.push([mk, m.label || mk]); gate.set(k, g); }
  for (const r of rows) {
    const g = gate.get(r.key); if (!g) continue;
    const by = g.filter(([mk]) => on.has(mk));
    r.withMode = g.map(([, l]) => l);
    if (!by.length) { r.modeOff = true; r.hidden = true; }
  }
  return rows;
}

/* ----- the player's choices (each returns { character, events }) ----- */
const withPrefs = (c, fn) => { const next = JSON.parse(JSON.stringify(c)); next.actionPrefs = JSON.parse(JSON.stringify(ownPrefs(c))); fn(next.actionPrefs, next); return { character: next, events: [] }; };
/** A feature the player put in Actions themselves (Evasion as a Reaction): shown there from then on, and taken out again. */
export const featureKey = (name) => keyOf('f', cleanName(name));
export const addFeatureRow = (c, name, group) => withPrefs(c, (p) => { const k = featureKey(name); p.group[k] = group || 'other'; p.hidden = p.hidden.filter((x) => x !== k); p.added = [...new Set([...(p.added || []), k])]; });
export const removeFeatureRow = (c, name) => withPrefs(c, (p) => { const k = featureKey(name); delete p.group[k]; p.added = (p.added || []).filter((x) => x !== k); });
export const isAddedRow = (c, key) => (ownPrefs(c).added || []).includes(key);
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
export const updateCustom = (c, key, patch) => withPrefs(c, (p) => { p.custom = (p.custom || []).map((a) => (a.key === key ? { ...a, ...patch } : a)); });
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

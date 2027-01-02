/* The rules engine. derive(character, library) works out every number on the sheet from
   what the player decided (scores, levels taken, choices, adjustments) and the DM database's
   entries. Nothing it returns is stored: it is recalculated whenever the character changes.

   Entries are read from the character's own copies first (character.owned), then the
   database. Anything found in neither is reported in `missing`, never guessed. */
import { fxAdjust, fxMarks, fxNeedsState } from './ownfx.js';
import { modeAdjust, itemAdjust, modeMarks, modeNotes, onlyKey } from './actions.js';
import { heldValue } from './hold.js';
/** Advantage and Disadvantage from a list of [x, why]: both cancel out ('none'). */
export const netAd = (list) => { const a = list.some(([x]) => x === 'adv'), d = list.some(([x]) => x === 'dis'); return list.length ? { x: a && d ? 'none' : a ? 'adv' : 'dis', why: list.map(([, w]) => w) } : null; };
import { readDamageBonuses } from './bonuses.js';
import { fold } from './text.js';
import { textMarks, ruleNumbers, defences, chosenOnly } from './defences.js';
import { spiritNumbers } from './spirits.js';
import { ABILITIES, SKILLS, MULTICLASS_SLOTS, proficiencyBonus, abilityMod, ABILITY_FROM_NAME } from './rules-data.js';
import {
  hitDie, classSaves, featuresUpTo, replacedBy, casterType, subclassCasterType, spellcastingAbility,
  tableSlots, pactSlots, classColumns, speciesSpeed,
} from './library.js';
import { evaluate } from './formula.js';
import { featureGrants, withGrants } from './grants.js';
import { equipmentTables, itemScoreEffects, armorClass, weaponAttacks, encumbrance, attunement, attuneLimit, itemOff } from './equipment.js';

export const ownedKey = (type, name) => type + '|' + fold(name).trim();

/** Find an entry: the character's own copy first, then the database. */
export function resolve(c, lib, type, name) {
  if (!name) return { entry: null, from: null };
  const own = c.owned && c.owned[ownedKey(type, name)];
  if (own) return { entry: own, from: 'owned' };
  // "Magic Initiate (Wizard)" is the Magic Initiate feat taken with the Wizard list.
  const hit = lib ? lib.find(type, name) || (type === 'feat' && /\([^)]*\)\s*$/.test(name) ? lib.find(type, name.replace(/\s*\([^)]*\)\s*$/, '')) : null) : null;
  return hit ? { entry: hit, from: 'library' } : { entry: null, from: null };
}

/** Levels per class, in the order the classes were first taken: [{ cls, level }]. */
export function classLevels(c) {
  const order = [], count = new Map();
  for (const l of c.levels || []) {
    if (!count.has(l.cls)) { order.push(l.cls); count.set(l.cls, 0); }
    count.set(l.cls, count.get(l.cls) + 1);
  }
  return order.map((cls) => ({ cls, level: count.get(cls) }));
}

const sum = (list) => list.reduce((a, b) => a + (+b || 0), 0);

/** Add two adjustment objects key by key (nested objects such as saves / skills too). */
function mergeAdjust(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (v && typeof v === 'object') out[k] = mergeAdjust(out[k] || {}, v);
    else if (k === 'speedMul') out[k] = Math.max(+out[k] || 1, +v || 1);   // doubling twice still doubles
    else if (k === 'why') out[k] = v;
    else out[k] = (+out[k] || 0) + (+v || 0);
  }
  return out;
}

export function derive(c, lib) {
  const missing = [];
  const need = (type, name) => {
    const r = resolve(c, lib, type, name);
    if (name && !r.entry) missing.push({ type, name });
    return r.entry;
  };
  const exhaustion = Math.max(0, Math.min(6, +((c.play || {}).exhaustion) || 0));
  const d20 = -2 * exhaustion;   // 2024: each level of Exhaustion is -2 to every d20 Test

  /* ----- levels and classes ----- */
  const classes = classLevels(c).map(({ cls, level }) => {
    const entry = need('class', cls);
    const subName = (c.subclasses || {})[cls] || null;
    const sub = subName ? need('subclass', subName) : null;
    return { cls, level, entry, subclass: subName, subEntry: sub };
  });
  const totalLevel = (c.levels || []).length;
  const pb = proficiencyBonus(totalLevel);

  /* ----- ability scores ----- */
  const scores = {}, mods = {}, scoreParts = {};
  const gear = itemScoreEffects(c, lib);   // items that set a score (Gauntlets of Ogre Power) or add to saves
  for (const ab of ABILITIES) {
    const base = +((c.abilities?.base || {})[ab]) || 10;
    const bonuses = (c.abilities?.bonuses || []).filter((b) => b.ab === ab);
    scores[ab] = base + sum(bonuses.map((b) => b.value));
    if (gear.set[ab] && gear.set[ab] > scores[ab]) scores[ab] = gear.set[ab];
    mods[ab] = abilityMod(scores[ab]);
    scoreParts[ab] = { base, bonuses, setBy: gear.set[ab] && gear.set[ab] === scores[ab] ? gear.set[ab] : null };
  }

  // Permanent adjustments plus temporary ones from play (cleared by a long rest or "end battle"), and the modes switched
  // on in Actions (worked out here, after the ability modifiers, as a mode can add one: Bladesong's AC +INT).
  const itemActive = (it) => !!it.equipped && (gear.resolved.find((r) => r.item === it)?.active ?? true);
  // Effects the player set up for a feature or item; those that hold while Bloodied need the HP worked out first.
  const fxStates = { ...(fxNeedsState(c) && !c.__fxPre ? (derive({ ...c, __fxPre: true }, lib).states || {}) : {}), modes: c.play?.activeModes || [] };
  const fxItemOn = (n) => (c.inventory || []).some((it) => it.name === n && itemActive(it));
  const adj = mergeAdjust(mergeAdjust(mergeAdjust(mergeAdjust(c.adjust || {}, (c.play && c.play.tempAdjust) || {}), modeAdjust(c, { mods, pb })), itemAdjust(c, itemActive, { mods, pb })), fxAdjust(c, { mods, pb }, fxStates, fxItemOn));

  /* ----- features (names used for rules such as Jack of All Trades) ----- */
  const features = [];
  for (const k of classes) {
    for (const f of featuresUpTo(k.entry, k.level)) features.push({ ...f, from: k.cls });
    for (const f of featuresUpTo(k.subEntry, k.level)) features.push({ ...f, from: k.subclass });
  }
  // A feature another replaces (Oath of the Ebon Blade's Death Coil for Lay On Hands) is gone.
  { const rep = replacedBy(features); for (let i = features.length - 1; i >= 0; i--) if (rep(features[i].name)) features.splice(i, 1); }
  const species = c.species ? need('species', c.species) : null;
  const background = c.background ? need('background', c.background) : null;
  const feats = (c.feats || []).map((f) => ({ name: f.name, entry: need('feat', f.name) }));
  // Proficiencies features give outright (College of Swords: Medium armor and the Scimitar), read from the database
  // text each time and added to the stored ones, never saved, so a level down or a subclass change takes them away.
  const subTexts = classes.filter((k) => k.subEntry?.text).map((k) => {
    const inItems = new Set((k.subEntry.sections || []).flatMap((s) => (s.items || []).map((i) => i.text || '')).join('\n').split(/(?<=[.!?])\s+|\n/).map((x) => x.trim()));
    return { name: k.subclass, from: k.subclass, level: k.level, text: String(k.subEntry.text).split(/(?<=[.!?])\s+|\n/).filter((x) => !inItems.has(x.trim())).join('\n') };
  });
  // A feature with options you picked one of (Fighting Style) grants only what the pick does.
  const grants = featureGrants([...features.map((f) => ({ ...f, text: chosenOnly(c, f) })), ...subTexts], { weaponNames: [...(equipmentTables(lib)?.weapons?.values() || [])].map((w) => w.name) });
  const profs = withGrants(c.proficiencies, grants);
  const hasFeature = (re) => features.some((f) => re.test(f.name));
  const hasFeat = (re) => feats.some((f) => re.test(f.name));
  const speciesText = species ? JSON.stringify(species.sections || []) + ' ' + (species.text || '') : '';

  /* ----- saves ----- */
  const saveProfs = new Set([...(classes[0] ? classSaves(classes[0].entry) : []), ...((c.proficiencies?.saves) || [])]);
  const saves = {};
  for (const ab of ABILITIES) {
    const prof = saveProfs.has(ab);
    saves[ab] = { prof, bonus: mods[ab] + (prof ? pb : 0) + (+((adj.saves || {})[ab]) || 0) + (+adj.allSaves || 0) + sum(gear.saveBonus.map((b) => b.value)) + d20 };
  }

  /* ----- skills and passives ----- */
  const jack = hasFeature(/^jack of all trades$/i);
  const skills = {};
  for (const [name, ab] of Object.entries(SKILLS)) {
    const p = +((profs.skills || {})[name]) || 0;   // 0 none, 1 proficient, 2 expertise
    const profPart = p ? pb * p : (jack ? Math.floor(pb / 2) : 0);
    skills[name] = { ab, prof: p, half: !p && jack, bonus: mods[ab] + profPart + (+((adj.skills || {})[name]) || 0) + sum(gear.checkBonus.map((b) => b.value)) + d20 };
  }
  // A picked option that adds to some checks: Magician ("a bonus to your Intelligence (Arcana or Nature) checks.
  // The bonus equals your Wisdom modifier (minimum bonus of +1)"), Thaumaturge ("add your Wisdom modifier … to your
  // Intelligence (Arcana or Religion) checks").
  for (const f of c.custom?.features || []) {
    const t = String(f.text || '');
    const m = /bonus to your \w+ \(([^)]+)\) checks\.?\s*The bonus equals your (\w+) modifier(?: \(minimum (?:bonus )?of \+(\d)\))?/i.exec(t)
      || ((x) => x && [x[0], x[3], x[1], x[2]])(/add your (\w+) modifier(?: \(minimum (?:bonus )?of \+(\d)\))? to (?:your |any )?\w+ \(([^)]+)\) checks/i.exec(t));
    if (!m) continue;
    const ab = ABILITY_FROM_NAME[String(m[2]).toLowerCase()]; if (!ab) continue;
    const v = Math.max(+m[3] || -99, mods[ab]);
    for (const sk of String(m[1]).split(/\s*,\s*|\s+or\s+|\s+and\s+/)) { const k = Object.keys(skills).find((x) => x.toLowerCase() === sk.trim().toLowerCase()); if (k) { skills[k].bonus += v; skills[k].extra = [...(skills[k].extra || []), `${f.name} ${v >= 0 ? '+' : ''}${v}`]; } }
  }
  const passives = {
    Perception: 10 + skills.Perception.bonus + (+((adj.passives || {}).Perception) || 0),
    Insight: 10 + skills.Insight.bonus + (+((adj.passives || {}).Insight) || 0),
    Investigation: 10 + skills.Investigation.bonus + (+((adj.passives || {}).Investigation) || 0),
  };

  /* ----- hit points and hit dice ----- */
  const dieOf = new Map(classes.map((k) => [k.cls, hitDie(k.entry)]));
  const hpLevels = (c.levels || []).map((l, i) => {
    const die = dieOf.get(l.cls);
    if (!die) return { cls: l.cls, value: 0, note: 'hit die unknown' };
    if (i === 0) return { cls: l.cls, value: die, method: 'max' };
    const m = l.hp?.method || 'avg';
    return { cls: l.cls, method: m, value: m === 'roll' ? Math.max(1, Math.min(die, +l.hp.value || 1)) : m === 'max' ? die : Math.floor(die / 2) + 1 };
  });
  const perLevelExtra = (hasFeat(/^tough$/i) ? 2 : 0) + (/dwarven toughness/i.test(speciesText) ? 1 : 0);
  // What a feature adds to the Hit Point maximum (Draconic Resilience, Boon of Fortitude), read from its text.
  const rnAll = ruleNumbers(c, lib);
  const hpFeat = sum(rnAll.hp.map((h) => h.n));
  const hpCalc = Math.max(1, sum(hpLevels.map((h) => h.value)) + (mods.CON + perLevelExtra) * totalLevel + hpFeat + (+adj.hpMax || 0));
  // A character brought over from the old sheet with a class not yet in the database keeps the old sheet's
  // HP total until that class arrives; then the sheet asks the player which number to keep (hpCheck).
  const classUnknown = hpLevels.some((h) => h.note);
  const oldHp = +c.hpFromOldSheet || 0;
  // A maximum an update changed is held at the old number until the next long rest (lib/hold.js).
  const held = c.play?.held || null;
  const hpMax = heldValue(held, 'hpMax', null, oldHp && classUnknown ? oldHp : hpCalc);
  // Bloodied (half your Hit Points or lower; below your maximum with Egotistical) and 0 HP: what a feature gives
  // "while you are Bloodied" holds only then.
  const hpNow = c.play?.hp == null ? hpMax : Math.min(+c.play.hp, hpMax);
  const states = { bloodied: hpNow > 0 && (rnAll.bloodiedBelowMax ? hpNow < hpMax : hpNow <= hpMax / 2), zeroHp: hpNow <= 0, modes: c.play?.activeModes || [] };
  let DFx = null; try { DFx = defences(c, lib, { pb, mods, totalLevel, states }); } catch { DFx = null; }
  // Damage a feature adds to weapon attacks and Unarmed Strikes (Assertive Attacker: + Wisdom while Bloodied).
  const featDmg = (DFx?.dmg || []).filter((e) => !e.state || e.on).map((e) => ({ v: e.ab ? Math.max(e.min ?? -99, mods[e.ab]) : e.n, tg: e.tg || {}, why: e.why, review: !!e.review, state: e.stateLabel || '' }));
  const hpCheck = oldHp && !classUnknown ? { oldSheet: oldHp, calculated: hpCalc } : null;
  const hitDice = {};
  for (const k of classes) { const d = dieOf.get(k.cls); if (d) hitDice[d] = (hitDice[d] || 0) + k.level; }
  if (c.play?.held?.hitDice) for (const d of Object.keys(hitDice)) hitDice[d] = heldValue(c.play.held, 'hitDice', d, hitDice[d]);

  /* ----- spellcasting ----- */
  const casting = classes.map((k) => {
    let type = casterType(k.entry);
    if (type === 'none' && k.subEntry) type = subclassCasterType(k.subEntry);
    const ab = type === 'none' ? null : spellcastingAbility(k.entry, k.subEntry);
    return {
      cls: k.cls, type, ability: ab,
      dc: ab ? 8 + pb + mods[ab] + (+adj.saveDc || 0) + (+(adj.saveDcBy || {})[k.cls] || 0) : null,
      attack: ab ? pb + mods[ab] + (+adj.spellAttack || 0) + (+(adj.spellAttackBy || {})[k.cls] || 0) + d20 : null,
    };
  }).filter((x) => x.type !== 'none');
  // Spells from a feat or species trait, cast with the ability chosen for them (Magic Initiate, Fiendish Legacy).
  for (const [from, ab] of Object.entries(c.castAbility || {})) {
    if (!mods[ab] && mods[ab] !== 0) continue;
    if (casting.some((x) => x.cls === from) || !(c.spells || []).some((s) => s.from === from)) continue;
    casting.push({ cls: from, type: 'other', ability: ab, dc: 8 + pb + mods[ab] + (+adj.saveDc || 0), attack: pb + mods[ab] + (+adj.spellAttack || 0) + d20 });
  }

  // Items held that add to spell attacks (and some to save DCs): Wand of the War Mage, Rod of the Pact Keeper.
  for (const x of casting) for (const b of gear.spell) {
    if (b.only && String(b.only).toLowerCase() !== String(x.cls).toLowerCase()) continue;
    x.attack += b.value; if (b.dc) x.dc += b.value;
  }
  const slotCasters = classes.filter((k) => ['full', 'half', 'third'].includes((casting.find((x) => x.cls === k.cls) || {}).type));
  let slots = [];
  if (slotCasters.length === 1) {
    const k = slotCasters[0], t = casting.find((x) => x.cls === k.cls).type;
    slots = t === 'third' ? [...(MULTICLASS_SLOTS[Math.ceil(k.level / 3)] || [])] : tableSlots(k.entry, k.level);
  } else if (slotCasters.length > 1) {
    const casterLevel = sum(slotCasters.map((k) => {
      const t = casting.find((x) => x.cls === k.cls).type;
      return t === 'full' ? k.level : t === 'half' ? Math.ceil(k.level / 2) : Math.floor(k.level / 3);
    }));
    slots = [...(MULTICLASS_SLOTS[Math.min(20, casterLevel)] || [])];
  }
  if (held?.slots) slots = slots.map((n, i) => heldValue(held, 'slots', i + 1, n));
  const pact0 = classes.filter((k) => (casting.find((x) => x.cls === k.cls) || {}).type === 'pact').map((k) => pactSlots(k.entry, k.level)).find(Boolean) || null;
  const pact = pact0 && held?.pact ? { ...pact0, count: heldValue(held, 'pact', null, pact0.count) } : pact0;

  /* ----- other numbers ----- */
  const spiritFx = lib ? spiritNumbers(c, lib, pb) : { initiative: 0, speed: 0, why: [] };   // a Sojourner's spirits
  const initiative = mods.DEX + (hasFeat(/^alert$/i) ? pb : 0) + (+adj.initiative || 0) + spiritFx.initiative + sum(gear.checkBonus.map((b) => b.value)) + d20;
  const columns = Object.fromEntries(classes.map((k) => [k.cls, classColumns(k.entry, k.level)]));

  /* ----- equipment: Armor Class, attacks, weight, attunement ----- */
  const featNames = feats.map((f) => f.name.replace(/\s*\([^)]*\)\s*$/, ''));
  const gctx = { featDmg, mods, scores, pb, d20, adj, resolved: gear.resolved, featureTexts: features, featNames, proficiencies: profs,
    masteries: (c.custom?.features || []).filter((f) => /weapon mastery/i.test(f.group || '')).map((f) => f.name),
    martialArtsDie: Object.values(columns).map((cols) => Object.entries(cols).find(([h]) => /martial arts/i.test(h))?.[1]).find(Boolean) || null };
  const acCalc = armorClass(c, lib, gctx);
  const manualAc = sum((c.acBonuses || []).filter((b) => b.manual).map((b) => b.value));
  // A character from the old sheet keeps its old Armor Class until the player picks which number is right.
  const acOld = c.acBase ? +c.acBase + sum((c.acBonuses || []).filter((b) => !b.manual).map((b) => b.value)) : null;
  const useOld = acOld !== null && c.acSource !== 'calc';
  const ac = (useOld ? acOld : acCalc.ac) + manualAc + (+adj.ac || 0);
  const acCheck = useOld && c.acSource !== 'old' && acOld !== acCalc.ac ? { oldSheet: acOld, calculated: acCalc.ac } : null;
  const attacks = weaponAttacks(c, lib, gctx);
  // Damage bonuses from features, the options picked for them, and feats (Potent Spellcasting, Primal Strike…).
  const dmgBonus = readDamageBonuses([
    ...features.map((f) => ({ name: f.name, text: f.text, picked: (c.custom?.features || []).filter((x) => x.group === f.name).map((x) => x.name) })),
    ...(c.custom?.features || []).map((f) => ({ name: f.name, text: f.text, option: true, note: f.note || null })),
    ...feats.map((f) => ({ name: f.name, text: f.entry?.text || '', option: true })),
  ]);
  const carry = encumbrance(c, gear.resolved, scores, rnAll.sizeUp);
  const attune = { ...attunement(gear.resolved, attuneLimit(c)), byDm: !!c.attuneSlots };
  // Armour rules hold whichever Armor Class number the player keeps (an old sheet's or the worked-out one).
  const fx = rulesEffects(c, acCalc.flags, [...modeMarks(c), ...fxMarks(c, states, fxItemOn), ...textMarks(c, lib, SKILLS, DFx)]);
  fx.notes.push(...modeNotes(c));
  // 2024: Advantage on the check is +5 to its passive score, Disadvantage -5 (your own A / D marks first).
  for (const k of Object.keys(passives)) { const x = (c.adMarks || {})['skill:' + k] || fx.marks['skill:' + k]?.x; if (x === 'adv') passives[k] += 5; else if (x === 'dis') passives[k] -= 5; }
  if (+adj.conc) fx.notes.push(`Concentration saves ${adj.conc > 0 ? '+' : ''}${adj.conc} (Constitution save ${(() => { const n = saves.CON.bonus + +adj.conc; return n >= 0 ? '+' + n : n; })()} to keep Concentration).`);
  // Attacks per Attack action: Extra Attack (2), Two / Three Extra Attacks (Fighter 11 / 20), unless the player set it.
  const featNamesAll = [...features.map((f) => f.name), ...(c.custom?.features || []).map((f) => f.name)];
  const autoAttacks = featNamesAll.reduce((n, f) => Math.max(n, /^three extra attacks/i.test(f) ? 4 : /^two extra attacks/i.test(f) ? 3 : /^extra attack\b/i.test(f) ? 2 : 1), 1);
  const attacksPerAction = +c.attacksPerAction > 0 ? +c.attacksPerAction : autoAttacks;
  // A species option can raise it ("Your Speed increases to 35 feet": Wood Elf).
  const optSpeed = Math.max(0, ...(c.custom?.features || []).filter((f) => f.origin === 'species').map((f) => +(/Speed increases to (\d+) feet/i.exec(f.text || '') || [])[1] || 0));
  // A mode or item that multiplies Speed (Boots of Speed: doubled) works on the Speed worked out with everything else.
  // A feature that raises it ("Your speed increases by 10 feet while you aren't wearing Heavy armor"; the Monk's by its table).
  const rnGear = ruleNumbers(c, lib, { armorCategory: acCalc.armorCategory, shield: acCalc.shield }, columns);
  const speedFeat = sum(rnGear.speed.map((x) => x.n));
  const speed = fx.speedZero ? 0 : Math.max(0, (Math.max(speciesSpeed(species) || +c.speedBase || 30, optSpeed)) + speedFeat + (+adj.speed || 0) + spiritFx.speed - 5 * exhaustion - (acCalc.heavySpeedPenalty ? 10 : 0)) * Math.max(1, +adj.speedMul || 1);

  /* ----- trackers ----- */
  const levelOf = Object.fromEntries(classes.map((k) => [k.cls, k.level]));
  const baseVars = { LVL: totalLevel, PROF: pb, ...mods };
  const trackers = (c.trackers || []).map((t) => {
    const vars = t.levelFrom && levelOf[t.levelFrom] !== undefined ? { ...baseVars, LVL: levelOf[t.levelFrom] } : baseVars;
    // A tracker tied to a class table column (Rages, Second Wind, Wild Shape...) follows that column.
    const colVal = t.column ? parseInt(((columns[t.column.cls] || {})[t.column.name]), 10) || 0 : null;
    // A feature's set-up can add uses ("A tracker's total" in Set up effects).
    const max = Math.max(0, heldValue(held, 'trackers', t.key, t.column ? colVal : t.maxFormula ? evaluate(t.maxFormula, vars) : Math.max(0, +t.max || 0)) + (+(adj.trackerMax || {})[t.key] || 0));
    const lvlForRange = t.levelFrom && levelOf[t.levelFrom] !== undefined ? levelOf[t.levelFrom] : totalLevel;
    // An item's tracker (its charges) is there only while the item is in use: attuned if it needs it, otherwise equipped.
    const ofItem = (c.inventory || []).find((it) => (t.item && it.id === t.item) || (it.chargesKey && it.chargesKey === t.key));
    const itemReady = !ofItem || !itemOff(lib, ofItem);
    const active = itemReady && !(t.minLevel && lvlForRange < t.minLevel) && !(t.maxLevel && lvlForRange > t.maxLevel) && !(t.column && !colVal);
    let used = Math.min(max, Math.max(0, +((c.play?.trackerUsed || {})[t.key]) || 0));
    // A later feature can change how it comes back (Font of Inspiration: short rest from Bard level 5).
    const ra = t.resetAt && (levelOf[t.resetAt.cls] ?? 0) >= t.resetAt.level ? t.resetAt.reset : null;
    const extra = {};
    if (t.type === 'dice') {
      // Rolled and recorded (Portent): what's left is the rolls not used yet; none recorded yet, none left.
      const rolls = ((c.play?.trackerRolls || {})[t.key] || []).slice(0, max);
      extra.rolls = rolls; extra.recorded = rolls.length > 0;
      extra.die = (t.dieSteps || []).reduce((dd, [lv, x]) => (lvlForRange >= lv ? x : dd), t.die || 'd20');
      used = max - rolls.filter((r) => !r.used).length;
    } else if (t.type === 'ward') {
      // A ward (Arcane Ward): no Hit Points until it's raised; then its maximum less the damage it has taken.
      extra.up = !!(c.play?.wardUp || {})[t.key];
      if (!extra.up) used = max;
    }
    return { ...t, ...extra, reset: ra || t.reset, max, used, left: max - used, active };
  });

  return {
    proficiencies: profs, featureGrants: grants.list,
    totalLevel, pb, classes: classes.map(({ entry, subEntry, ...rest }) => rest),
    scores, mods, scoreParts, saves, skills, passives,
    hpMax, featSenses: rnAll.senses, states, bloodiedWhy: rnAll.bloodiedBelowMax, featDmg, onSpend: DFx?.onSpend || [], hpLevels, hpCheck, hpFeat: rnAll.hp, otherSpeeds: (() => { const m = new Map(Object.entries(rnAll.speeds).map(([kind, v]) => [kind, { kind, ft: v.ft || speed * (v.mult || 1), why: v.why }]));
      // A mode that's on (Heavenly Wings): its Fly Speed while it lasts, if more than you have anyway.
      for (const [kind, v] of Object.entries(adj.modeSpeeds || {})) { const ft = v.mult ? speed * v.mult : +v.ft || 0; if (ft > (m.get(kind)?.ft || 0)) m.set(kind, { kind, ft, why: v.why || 'Mode', mode: true }); }
      return [...m.values()]; })(), speedFeat: rnGear.speed, critOn: rnAll.critOn, critWhy: rnAll.critWhy, carrySize: rnAll.sizeWhy, hitDice, exhaustion, d20Penalty: d20, spiritFx, casting, slots, pact, initiative, speed, ac, columns,
    acParts: useOld ? [{ source: 'From the old sheet', value: acOld }] : acCalc.parts, acNotes: acCalc.notes, attacksPerAction, autoAttacks, autoAd: fx.marks, effects: fx.notes, attackAd: fx.attack, attackAdLists: fx.attackLists, checkBonus: Object.fromEntries(ABILITIES.map((ab) => [ab, mods[ab] + d20 + (+((adj.checks || {})[ab]) || 0)])), spellAttackAd: fx.spellAttack, spellAttackAdBy: fx.spellAttackBy, concBonus: saves.CON.bonus + (+adj.conc || 0), concAd: (() => { const x = fx.marks['save:CON']?.x; const a = [fx.conc?.x, x].filter((v) => v === 'adv' || v === 'dis'); return a.includes('adv') && a.includes('dis') ? null : a[0] || null; })(), initAd: fx.init, cantCast: fx.cantCast, incapacitated: fx.incapacitated, acCheck, armor: acCalc.armor, shield: acCalc.shield,
    attacks, dmgBonus, carry, attune, itemSaves: gear.saveBonus, itemChecks: gear.checkBonus, itemSpell: gear.spell,
    features: features.map(({ text, ...f }) => f), trackers, missing, martialArtsDie: gctx.martialArtsDie,
  };
}

/* ---------- what armour and conditions do to rolls (2024) ---------- */
const ABILITY_NAMES_LONG = { STR: 'Strength', DEX: 'Dexterity', CON: 'Constitution', INT: 'Intelligence', WIS: 'Wisdom', CHA: 'Charisma' };
const STR_DEX_SKILLS = ['Athletics', 'Acrobatics', 'Sleight of Hand', 'Stealth'];
const ALL_SKILLS = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation', 'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];
const INCAP = ['Incapacitated', 'Paralyzed', 'Petrified', 'Stunned', 'Unconscious'];
/**
 * Automatic Advantage / Disadvantage marks ({ 'skill:Stealth': { x: 'dis', why } }, x 'fail' for an automatic
 * failure), what attack rolls and Initiative get, Speed 0, and short notes, from worn armour and conditions.
 */
export function rulesEffects(c, armour = {}, extra = []) {
  const conds = new Set((c.play?.conditions || []).map((x) => (typeof x === 'string' ? x : x.name)));
  const marks = {}, notes = [], atk = [], atkBy = {}, spAtk = [], spAtkBy = {}, init = [], conc = [];
  const mark = (k, x, why) => {
    const m = marks[k];
    if (!m) { marks[k] = { x, why: [why] }; return; }
    m.why.push(why);
    if (m.x === 'fail' || x === 'fail') m.x = 'fail';
    else if (m.x !== x) m.x = 'none';   // Advantage and Disadvantage cancel out
  };
  if (armour.stealthDis) mark('skill:Stealth', 'dis', armour.stealthDis);
  if (armour.untrained) {
    const why = `untrained with ${armour.untrained}`;
    for (const ab of ['STR', 'DEX']) mark('save:' + ab, 'dis', why);
    for (const sk of STR_DEX_SKILLS) mark('skill:' + sk, 'dis', why);
    for (const ab of ['STR', 'DEX']) mark('check:' + ab, 'dis', why);
    atk.push(['dis', why]);
    notes.push(`Untrained with ${armour.untrained}: Disadvantage on Strength and Dexterity tests and attacks, and you can’t cast spells.`);
  }
  const has = (n) => conds.has(n);
  if (has('Blinded')) { atk.push(['dis', 'Blinded']); notes.push('Blinded: attacks against you have Advantage; you fail checks that need sight.'); }
  for (const n of ['Frightened', 'Poisoned']) if (has(n)) { atk.push(['dis', n]); for (const sk of ALL_SKILLS) mark('skill:' + sk, 'dis', n); for (const ab of ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA']) mark('check:' + ab, 'dis', n); }
  if (has('Frightened')) notes.push('Frightened: Disadvantage only while the source is in sight; you can’t move closer to it.');
  if (has('Prone')) { atk.push(['dis', 'Prone']); notes.push('Prone: attacks within 5 ft against you have Advantage, from farther away Disadvantage. Standing up costs half your Speed.'); }
  if (has('Restrained')) { atk.push(['dis', 'Restrained']); mark('save:DEX', 'dis', 'Restrained'); notes.push('Restrained: attacks against you have Advantage.'); }
  if (has('Grappled')) notes.push('Grappled: Disadvantage on attacks against anyone but the grappler.');
  if (has('Invisible')) { atk.push(['adv', 'Invisible']); init.push(['adv', 'Invisible']); notes.push('Invisible: attacks against you have Disadvantage.'); }
  if (has('Charmed')) notes.push('Charmed: you can’t attack the charmer, and it has Advantage on social checks with you.');
  if (has('Deafened')) notes.push('Deafened: you fail checks that need hearing.');
  // Modes switched on (Rage: Advantage on Strength checks and saves; a reckless turn: Advantage on attacks).
  for (const { target, x, why, only } of extra) {
    const [t, a] = String(target).split(':');
    if (t === 'check' && a) notes.push(`${why}: ${x === 'adv' ? 'Advantage' : 'Disadvantage'} on ${ABILITY_NAMES_LONG[a] || a} checks.`);
    if (t === 'conc') conc.push([x, why]);
    if (t === 'conc') notes.push(`${why}: ${x === 'adv' ? 'Advantage' : 'Disadvantage'} on Constitution saves to keep Concentration.`);
    if (t === 'againstOA') notes.push(`${why}: Opportunity Attacks against you have ${x === 'adv' ? 'Advantage' : 'Disadvantage'}.`);
    if (t === 'against') notes.push(`${why}: attack rolls against you have ${x === 'adv' ? 'Advantage' : 'Disadvantage'}.`);
    // "Sorcerer spells" only: rolled that way for that class's spells alone.
    const ok = onlyKey(only), onlyCls = (t === 'spellAttack' || t === 'attack') && ok?.startsWith('cls:') ? ok.slice(4) : null;
    if (t === 'spellAttack') { if (onlyCls) (spAtkBy[onlyCls] = spAtkBy[onlyCls] || []).push([x, why]); else spAtk.push([x, why]); notes.push(`${why}: ${x === 'adv' ? 'Advantage' : 'Disadvantage'} on spell attack rolls (rolled that way).`); }
    if (t === 'attack' && onlyCls) (spAtkBy[onlyCls] = spAtkBy[onlyCls] || []).push([x, why]);
    else if (t === 'attack' && ok) { (atkBy[ok] = atkBy[ok] || []).push([x, why]); notes.push(`${why}: ${x === 'adv' ? 'Advantage' : 'Disadvantage'} on those attack rolls (rolled that way).`); }
    else if (t === 'attack') atk.push([x, why]);
    else if (t === 'initiative') init.push([x, why]);
    else if (t === 'allSaves') for (const ab of ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA']) mark('save:' + ab, x, why);
    else if (t === 'save' && a) mark('save:' + a, x, why);
    else if (t === 'skill' && a) mark('skill:' + a, x, why);
    else if (t === 'check' && a) { mark('check:' + a, x, why); for (const [sk, ab] of Object.entries(SKILLS)) if (ab === a) mark('skill:' + sk, x, why); if (a === 'DEX') init.push([x, why]); }
  }
  const incap = INCAP.filter(has);
  if (incap.length) { init.push(['dis', incap[0]]); notes.push(`${incap.join(', ')}: no actions, Bonus Actions or Reactions; Concentration ends; you can’t speak.`); }
  for (const n of ['Paralyzed', 'Petrified', 'Stunned', 'Unconscious']) if (has(n)) { mark('save:STR', 'fail', n); mark('save:DEX', 'fail', n); }
  if (['Paralyzed', 'Petrified', 'Stunned', 'Unconscious'].some(has)) notes.push('Attacks against you have Advantage' + (['Paralyzed', 'Unconscious'].some(has) ? '; a hit from within 5 ft is a Critical Hit.' : '.'));
  const speedZero = ['Grappled', 'Restrained', 'Paralyzed', 'Petrified', 'Unconscious'].filter(has);
  if (speedZero.length) notes.push(`Speed 0 (${speedZero.join(', ')}).`);
  const net = netAd;
  return { marks, notes, attack: net(atk), attackLists: { all: atk, by: atkBy }, spellAttack: net([...atk, ...spAtk]), spellAttackBy: Object.fromEntries(Object.entries(spAtkBy).map(([k, l]) => [k, net([...atk, ...spAtk, ...l])])), conc: net(conc), init: net(init), speedZero: speedZero.length > 0, cantCast: !!armour.untrained, incapacitated: incap.length > 0 };
}

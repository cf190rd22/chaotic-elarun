/* The rules engine. derive(character, library) works out every number on the sheet from
   what the player decided (scores, levels taken, choices, adjustments) and the DM database's
   entries. Nothing it returns is stored: it is recalculated whenever the character changes.

   Entries are read from the character's own copies first (character.owned), then the
   database. Anything found in neither is reported in `missing`, never guessed. */
import { modeAdjust } from './actions.js';
import { fold } from './text.js';
import { ABILITIES, SKILLS, MULTICLASS_SLOTS, proficiencyBonus, abilityMod } from './rules-data.js';
import {
  hitDie, classSaves, featuresUpTo, casterType, subclassCasterType, spellcastingAbility,
  tableSlots, pactSlots, classColumns, speciesSpeed,
} from './library.js';
import { evaluate } from './formula.js';
import { itemScoreEffects, armorClass, weaponAttacks, encumbrance, attunement } from './equipment.js';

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
  // Permanent adjustments plus temporary ones from play (cleared by a long rest or "end battle").
  const adj = mergeAdjust(mergeAdjust(c.adjust || {}, (c.play && c.play.tempAdjust) || {}), modeAdjust(c));   // modes switched on in Actions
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

  /* ----- features (names used for rules such as Jack of All Trades) ----- */
  const features = [];
  for (const k of classes) {
    for (const f of featuresUpTo(k.entry, k.level)) features.push({ ...f, from: k.cls });
    for (const f of featuresUpTo(k.subEntry, k.level)) features.push({ ...f, from: k.subclass });
  }
  const species = c.species ? need('species', c.species) : null;
  const background = c.background ? need('background', c.background) : null;
  const feats = (c.feats || []).map((f) => ({ name: f.name, entry: need('feat', f.name) }));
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
    const p = +((c.proficiencies?.skills || {})[name]) || 0;   // 0 none, 1 proficient, 2 expertise
    const profPart = p ? pb * p : (jack ? Math.floor(pb / 2) : 0);
    skills[name] = { ab, prof: p, half: !p && jack, bonus: mods[ab] + profPart + (+((adj.skills || {})[name]) || 0) + d20 };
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
  const hpCalc = Math.max(1, sum(hpLevels.map((h) => h.value)) + (mods.CON + perLevelExtra) * totalLevel + (+adj.hpMax || 0));
  // A character brought over from the old sheet with a class not yet in the database keeps the old sheet's
  // HP total until that class arrives; then the sheet asks the player which number to keep (hpCheck).
  const classUnknown = hpLevels.some((h) => h.note);
  const oldHp = +c.hpFromOldSheet || 0;
  const hpMax = oldHp && classUnknown ? oldHp : hpCalc;
  const hpCheck = oldHp && !classUnknown ? { oldSheet: oldHp, calculated: hpCalc } : null;
  const hitDice = {};
  for (const k of classes) { const d = dieOf.get(k.cls); if (d) hitDice[d] = (hitDice[d] || 0) + k.level; }

  /* ----- spellcasting ----- */
  const casting = classes.map((k) => {
    let type = casterType(k.entry);
    if (type === 'none' && k.subEntry) type = subclassCasterType(k.subEntry);
    const ab = type === 'none' ? null : spellcastingAbility(k.entry, k.subEntry);
    return {
      cls: k.cls, type, ability: ab,
      dc: ab ? 8 + pb + mods[ab] + (+adj.saveDc || 0) : null,
      attack: ab ? pb + mods[ab] + (+adj.spellAttack || 0) + d20 : null,
    };
  }).filter((x) => x.type !== 'none');
  // Spells from a feat or species trait, cast with the ability chosen for them (Magic Initiate, Fiendish Legacy).
  for (const [from, ab] of Object.entries(c.castAbility || {})) {
    if (!mods[ab] && mods[ab] !== 0) continue;
    if (casting.some((x) => x.cls === from) || !(c.spells || []).some((s) => s.from === from)) continue;
    casting.push({ cls: from, type: 'other', ability: ab, dc: 8 + pb + mods[ab] + (+adj.saveDc || 0), attack: pb + mods[ab] + (+adj.spellAttack || 0) + d20 });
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
  const pact = classes.filter((k) => (casting.find((x) => x.cls === k.cls) || {}).type === 'pact').map((k) => pactSlots(k.entry, k.level)).find(Boolean) || null;

  /* ----- other numbers ----- */
  const initiative = mods.DEX + (hasFeat(/^alert$/i) ? pb : 0) + (+adj.initiative || 0) + d20;
  const columns = Object.fromEntries(classes.map((k) => [k.cls, classColumns(k.entry, k.level)]));

  /* ----- equipment: Armor Class, attacks, weight, attunement ----- */
  const featNames = feats.map((f) => f.name.replace(/\s*\([^)]*\)\s*$/, ''));
  const gctx = { mods, scores, pb, d20, adj, resolved: gear.resolved, featureTexts: features, featNames, proficiencies: c.proficiencies || {},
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
  const carry = encumbrance(c, gear.resolved, scores);
  const attune = attunement(gear.resolved);
  const speed = Math.max(0, (speciesSpeed(species) || +c.speedBase || 30) + (+adj.speed || 0) - 5 * exhaustion - (acCalc.heavySpeedPenalty && !useOld ? 10 : 0));

  /* ----- trackers ----- */
  const levelOf = Object.fromEntries(classes.map((k) => [k.cls, k.level]));
  const baseVars = { LVL: totalLevel, PROF: pb, ...mods };
  const trackers = (c.trackers || []).map((t) => {
    const vars = t.levelFrom && levelOf[t.levelFrom] !== undefined ? { ...baseVars, LVL: levelOf[t.levelFrom] } : baseVars;
    // A tracker tied to a class table column (Rages, Second Wind, Wild Shape...) follows that column.
    const colVal = t.column ? parseInt(((columns[t.column.cls] || {})[t.column.name]), 10) || 0 : null;
    const max = t.column ? colVal : t.maxFormula ? evaluate(t.maxFormula, vars) : Math.max(0, +t.max || 0);
    const lvlForRange = t.levelFrom && levelOf[t.levelFrom] !== undefined ? levelOf[t.levelFrom] : totalLevel;
    const active = !(t.minLevel && lvlForRange < t.minLevel) && !(t.maxLevel && lvlForRange > t.maxLevel) && !(t.column && !colVal);
    const used = Math.min(max, Math.max(0, +((c.play?.trackerUsed || {})[t.key]) || 0));
    // A later feature can change how it comes back (Font of Inspiration: short rest from Bard level 5).
    const ra = t.resetAt && (levelOf[t.resetAt.cls] ?? 0) >= t.resetAt.level ? t.resetAt.reset : null;
    return { ...t, reset: ra || t.reset, max, used, left: max - used, active };
  });

  return {
    totalLevel, pb, classes: classes.map(({ entry, subEntry, ...rest }) => rest),
    scores, mods, scoreParts, saves, skills, passives,
    hpMax, hpLevels, hpCheck, hitDice, exhaustion, d20Penalty: d20, casting, slots, pact, initiative, speed, ac, columns,
    acParts: useOld ? [{ source: 'From the old sheet', value: acOld }] : acCalc.parts, acNotes: useOld ? [] : acCalc.notes, acCheck, armor: acCalc.armor, shield: acCalc.shield,
    attacks, carry, attune, itemSaves: gear.saveBonus,
    features: features.map(({ text, ...f }) => f), trackers, missing,
  };
}

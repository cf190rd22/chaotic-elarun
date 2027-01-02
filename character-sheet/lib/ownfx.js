/*
 * Effects the player sets up for a feature, feat, trait, item or action ("Set up effects"), and which ones they've
 * checked. Stored with the character:
 *   c.fx       = { [source]: { rows: [{ what, sub, value, only, when, spend, note }] } }
 *   c.reviewed = { [source]: ISO date }
 * source is the name the sheet gives it: "Warrior of Pride: Bruised Ego", "Feat: Survivor", "Item: Cloak of Protection".
 * A source the player has set up replaces the sheet's own reading of it (so nothing counts twice).
 */
import { addEffect, modeRefValue, isModeRef } from './actions.js';

/** What a row can change. Numbers use the same keys as Modes (AC, saves, damage…). */
export const FX_WHAT = [
  ['ac', 'AC'], ['attack', 'Attack rolls'], ['damage', 'Weapon damage'], ['saveDc', 'Spell save DC'], ['spellAttack', 'Spell attack rolls'],
  ['initiative', 'Initiative'], ['speed', 'Speed'], ['speedMul', 'Speed multiplied (2 = doubled)'], ['hpMax', 'Hit Point maximum'], ['allSaves', 'All saving throws'], ['save', 'One saving throw'],
  ['conc', 'Concentration saves'], ['check', 'Ability checks of one ability'], ['skill', 'One skill'], ['passive', 'One passive score'],
  ['d20', 'Every d20 Test'], ['tempHp', 'Temporary Hit Points'], ['adv', 'Advantage'], ['dis', 'Disadvantage'], ['resist', 'Resistance to a damage type'],
  ['trackerMax', 'A tracker’s total (more or fewer uses)'], ['regain', 'Regain uses of a tracker'], ['heal', 'Regain Hit Points'],
  ['insp', 'Heroic Inspiration'], ['cond', 'A condition'], ['exh', 'Exhaustion levels'],
  ['note', 'Nothing: just a reminder'],
];
/** What Advantage / Disadvantage can be on. */
export const FX_AD = [['attack', 'Attack rolls'], ['spellAttack', 'Spell attack rolls'], ['against', 'Attack rolls against you'], ['againstOA', 'Opportunity Attacks against you'],
  ['initiative', 'Initiative'], ['allSaves', 'All saving throws'], ['save', 'One saving throw'], ['conc', 'Concentration saves'], ['check', 'Ability checks of one ability'], ['skill', 'One skill']];
/** When a row counts. */
/** When a row counts, grouped so the choice reads plainly: [key, label, group]. Moments ('turn' … 'long') are reminders
 *  only: the sheet shows them at that moment, as your own reminders are. */
export const FX_WHEN = [
  ['always', 'All the time', 'all'],
  ['bloodied', 'While I’m Bloodied (half my Hit Points or fewer)', 'state'], ['zeroHp', 'While I’m at 0 Hit Points', 'state'],
  ['mode', 'While one of my modes is on (choose which below)', 'state'],
  ['turn', 'At the start of my turn', 'moment'], ['turnEnd', 'At the end of my turn', 'moment'], ['hurt', 'When I take damage', 'moment'],
  ['down', 'When I drop to 0 Hit Points', 'moment'], ['short', 'When I finish a Short Rest', 'moment'], ['long', 'When I finish a Long Rest', 'moment'],
  ['spend', 'Each time I spend one of my… (choose which below)', 'do'], ['spendBloodied', 'Each time I spend one of my… while I’m Bloodied', 'do'],
  ['use', 'When I press its Use button (in Actions)', 'do'], ['button', 'Only when I press ▶ Do it now (on its panel)', 'do'],
  ['modeOn', 'When one of my modes comes on (choose which below)', 'do'], ['modeOff', 'When one of my modes goes off (choose which below)', 'do']];
/** The "When"s that name one of your modes. */
export const FX_MODE_WHENS = ['mode', 'modeOn', 'modeOff'];
export const FX_WHEN_GROUPS = { all: 'On all the time', state: 'While something is true: switches on and off by itself', moment: 'At a moment: the sheet reminds you then', do: 'When I do something' };
export const FX_MOMENTS = ['turn', 'turnEnd', 'hurt', 'down', 'short', 'long'];
/** "Only for" choices for attacks and damage. */
export const FX_ONLY = [['', 'All weapons'], ['melee', 'Melee attacks'], ['ranged', 'Ranged attacks'], ['unarmed', 'Unarmed Strikes'], ['monk', 'Monk weapons'],
  ['STR', 'Strength attacks'], ['DEX', 'Dexterity attacks']];

/** "Only for" choices for saves: every save, or those against a condition or spells (listed under saving throws). */
export const FX_CONDS = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Grappled', 'Incapacitated', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious', 'Exhaustion'];
export const FX_AGAINST = [['', 'Every save'], ...FX_CONDS.map((c) => [`against:${c}`, `Saves against the ${c} condition`]), ['against:spells', 'Saves against spells'], ['against:magic', 'Saves against magical effects'], ['against:traps', 'Saves against traps']];
const againstText = (o) => (FX_AGAINST.find(([k]) => k === o) || [0, String(o).replace(/^against:/, 'against ')])[1];
/** A row that counts only for some saves: not added to the number, listed under your saving throws. */
export const fxIsAgainst = (r) => /^against:/.test(r.only || '');
const AB = { STR: 'Strength', DEX: 'Dexterity', CON: 'Constitution', INT: 'Intelligence', WIS: 'Wisdom', CHA: 'Charisma' };
const NUMERIC = new Set(['speedMul', 'trackerMax', 'ac', 'attack', 'damage', 'saveDc', 'spellAttack', 'initiative', 'speed', 'hpMax', 'allSaves', 'save', 'conc', 'check', 'skill', 'passive', 'd20']);

/** Every row the player set up, with its source. */
export function fxRows(c) {
  return Object.entries(c?.fx || {}).flatMap(([src, v]) => (v?.rows || []).map((r) => ({ ...r, src })));
}
/** Sources the player set up: the sheet doesn't read these itself. */
export const fxSources = (c) => new Set(Object.keys(c?.fx || {}).filter((k) => (c.fx[k]?.rows || []).length || c.fx[k]?.none));
/** Whether any row needs to know if you're Bloodied (or at 0 HP). */
export const fxNeedsState = (c) => fxRows(c).some((r) => r.when === 'bloodied' || r.when === 'zeroHp');
/** The item a source names is worn (and attuned when it needs it), or it isn't an item. */
const itemOk = (r, itemOn) => !/^Item: /.test(r.src) || !itemOn || itemOn(r.src.slice(6));
/** A row counts now: Always, or while Bloodied / at 0 HP when you are. */
export function fxOn(r, states = {}, itemOn = null) {
  if (!itemOk(r, itemOn)) return false;
  return r.when === 'always' || !r.when ? true : r.when === 'bloodied' ? !!states.bloodied : r.when === 'zeroHp' ? !!states.zeroHp
    : r.when === 'mode' ? !!r.mode && (states.modes || []).includes(r.mode) : false;
}
/** The number a value stands for now: "+2", "WIS", "2xWIS min 1", "PB". */
export const fxValue = (v, ctx) => (isModeRef(v) ? modeRefValue(v, ctx) : +v || 0);
/** Number changes from the rows on now, in the shape the engine adds up. */
export function fxAdjust(c, ctx = {}, states = {}, itemOn = null) {
  const out = {};
  for (const r of fxRows(c)) {
    if (!NUMERIC.has(r.what) || fxIsAgainst(r) || !fxOn(r, states, itemOn)) continue;
    addEffect(out, { stat: r.sub ? `${r.what}:${r.sub}` : r.what, only: r.only || '' }, fxValue(r.value, ctx));
  }
  return out;
}
/** Advantage / Disadvantage from the rows on now, as Modes give them: [{ target, x, why }]. */
export function fxMarks(c, states = {}, itemOn = null) {
  return fxRows(c).filter((r) => (r.what === 'adv' || r.what === 'dis') && r.sub && !fxIsAgainst(r) && fxOn(r, states, itemOn))
    .map((r) => ({ target: r.sub, x: r.what, why: r.src, ...(r.only ? { only: r.only } : {}) }));
}
/** Resistances from the rows: [{ what, why, on, when }]. */
export function fxResist(c, states = {}, itemOn = null) {
  return fxRows(c).filter((r) => r.what === 'resist' && r.sub).map((r) => ({ what: r.sub, why: r.src, on: fxOn(r, states, itemOn), when: fxWhenText(r) }));
}
/** Temporary Hit Points given on a spend, in the shape the sheet's own readings take (onSpend). */
export function fxSpend(c) {
  return fxRows(c).filter((r) => r.what === 'tempHp' && (r.when === 'spend' || r.when === 'spendBloodied') && r.spend)
    .map((r) => ({ spend: r.spend, value: r.value, own: true, why: r.src, rk: `own|${r.src}`, ...(r.when === 'spendBloodied' ? { state: 'bloodied' } : {}), label: fxText(r) }));
}
/** Save extras for one ability, offered when you roll it: [{ label, n, x, why }]. */
export function fxSaveExtras(c, ab, ctx = {}, states = {}, itemOn = null) {
  return fxRows(c).filter((r) => fxIsAgainst(r) && fxOn(r, states, itemOn) && (
    ((r.what === 'save' && r.sub === ab) || r.what === 'allSaves' || (r.what === 'conc' && ab === 'CON')) ||
    ((r.what === 'adv' || r.what === 'dis') && (r.sub === `save:${ab}` || r.sub === 'allSaves'))))
    .map((r) => ({ label: againstText(r.only), why: r.src, ...(r.what === 'adv' || r.what === 'dis' ? { x: r.what } : { n: fxValue(r.value, ctx) }) }));
}
/** A player's own rows about d20 rolls, in the shape the sheet's notes under Saving throws and Skills use, so a player who
    rolls real dice sees every one: { saves: [{ what, x, why, stateLabel, own }], rolls: [...] }. */
export function fxRollNotes(c, ctx = {}) {
  const out = { saves: [], rolls: [] };
  const AD = Object.fromEntries(FX_AD);
  const target = (what, sub) => {
    if (what === 'save') return ['saves', `${AB[sub] || sub} saves`];
    if (what === 'allSaves') return ['saves', 'saves'];
    if (what === 'conc') return ['saves', 'Concentration saves'];
    if (what === 'check') return ['rolls', `${AB[sub] || sub} checks`];
    if (what === 'skill') return ['rolls', `${sub} checks`];
    if (what === 'initiative') return ['rolls', 'Initiative'];
    if (what === 'attack') return ['rolls', 'attack rolls'];
    if (what === 'spellAttack') return ['rolls', 'spell attack rolls'];
    if (what === 'd20') return ['rolls', 'd20 Tests'];
    return null;
  };
  for (const r of fxRows(c)) {
    let t;
    if (r.what === 'note') {   // a reminder about a roll ("Advantage on Wisdom (Survival) checks made to forage…") is listed there too
      const m = /^\s*(Advantage|Disadvantage|[+-]\d+)\b[^.]*?\b(saves?|saving throws?|checks?|Initiative|attack rolls?|d20 Tests?)\b/i.exec(r.note || '');
      if (m) out[/^sav/i.test(m[2]) ? 'saves' : 'rolls'].push({ what: r.note.trim().replace(/\.$/, ''), ...(/^[+-]/.test(m[1]) ? {} : { x: /^a/i.test(m[1]) ? 'adv' : 'dis' }), why: r.src, own: true, fx: true, ...(r.when && r.when !== 'always' ? { stateLabel: fxWhenText(r) } : {}) });
      continue;
    }
    if (r.what === 'adv' || r.what === 'dis') {
      const [k, rest] = String(r.sub || '').split(':');
      t = target(k, rest) || (AD[k] ? ['rolls', AD[k].replace(/^./, (x) => x.toLowerCase())] : null);
    } else if (NUMERIC.has(r.what)) t = target(r.what, r.sub);
    if (!t) continue;
    const onlyT = fxIsAgainst(r) ? ` ${againstText(r.only).replace(/^Saves /, '')}` : r.only ? ` (${((FX_ONLY.find(([k]) => k === r.only) || [0, r.only])[1]).toLowerCase()})` : '';
    const n = r.what === 'adv' || r.what === 'dis' ? null : fxValue(r.value, ctx), how = isModeRef(r.value) ? ` (${fxValueText(r.value)})` : '';
    const what = n == null ? `${r.what === 'adv' ? 'Advantage' : 'Disadvantage'} on ${t[1]}${onlyT}` : `${n < 0 ? '' : '+'}${n} on ${t[1]}${onlyT}${how}`;
    out[t[0]].push({ what, ...(n == null ? { x: r.what } : {}), why: r.src, own: true, fx: true, ...(r.when && r.when !== 'always' ? { stateLabel: fxWhenText(r) } : {}) });
  }
  return out;
}
/** Reminders: [{ why, s, when }]. */
export const fxNotes = (c) => fxRows(c).filter((r) => r.what === 'note' && r.note).map((r) => ({ why: r.src, s: r.note, when: r.when || 'always' }));
/** Temporary Hit Points taken by a button: [{ why, value, label }]. */
export const fxButtons = (c) => fxRows(c).filter((r) => r.what === 'tempHp' && (r.when === 'button' || r.when === 'always')).map((r) => ({ why: r.src, value: r.value, rk: `own|${r.src}`, label: fxText(r) }));

/** "your Wisdom modifier (minimum 1)", "twice your Proficiency Bonus", "2". */
export function fxValueText(v) {
  const m = /^\s*([+-])?\s*(?:(\d+)\s*[x×]\s*)?(STR|DEX|CON|INT|WIS|CHA|PB)(?:\s*min(?:imum)?\s*(?:of\s*)?([+-]?\d+))?\s*$/i.exec(String(v ?? ''));
  if (!m) return String(+v || 0);
  const k = m[3].toUpperCase(), name = k === 'PB' ? 'your Proficiency Bonus' : `your ${AB[k]} modifier`;
  const mult = m[2] ? ({ 2: 'twice ', 3: 'three times ' }[m[2]] || `${m[2]} × `) : '';
  return `${m[1] === '-' ? 'minus ' : ''}${mult}${name}${m[4] != null ? ` (minimum ${m[4]})` : ''}`;
}
export function fxWhenText(r) {
  const sp = r.spend || 'one';
  return { always: 'always', bloodied: 'while you’re Bloodied', zeroHp: 'while you’re at 0 Hit Points', spend: `when you spend ${/^[aeiou]/i.test(sp) ? 'an' : 'a'} ${sp.replace(/s$/, '')}`,
    spendBloodied: `when you spend ${/^[aeiou]/i.test(sp) ? 'an' : 'a'} ${sp.replace(/s$/, '')} while you’re Bloodied`, button: 'when you press its button', use: 'when you use it', turn: 'at the start of your turn', turnEnd: 'at the end of your turn',
    hurt: 'when you take damage', down: 'when you drop to 0 Hit Points', short: 'when you finish a Short Rest', long: 'when you finish a Long Rest',
    mode: `while ${r.modeLabel || 'the mode'} is on`, modeOn: `when ${r.modeLabel || 'the mode'} comes on`, modeOff: `when ${r.modeLabel || 'the mode'} goes off` }[r.when || 'always'] || 'always';
}
const subText = (what, sub) => (!sub ? '' : what === 'save' ? `${AB[sub] || sub} saving throws` : what === 'check' ? `${AB[sub] || sub} checks` : what === 'passive' ? `Passive ${sub}` : sub);
/** A healing formula in words: "MA + LVL:Monk" → "your Martial Arts die + your Monk level". */
export function fxFormulaText(v) {
  return String(v || '…').replace(/\bMA\b/g, 'your Martial Arts die').replace(/\bLVL:([A-Za-z]+)/g, 'your $1 level').replace(/\bLVL\b/g, 'your level')
    .replace(/\bPB\b/g, 'your Proficiency Bonus').replace(/\b(STR|DEX|CON|INT|WIS|CHA)\b/g, (m) => `your ${AB[m]} modifier`).replace(/\s*\+\s*/g, ' + ');
}
/** The formula made a dice expression: { expr, words } ("MA + LVL:Monk" at Monk 7 with a d8 → "1d8+7"). */
export function fxFormula(v, ctx = {}) {
  let bad = '';
  const expr = String(v || '').replace(/\s+/g, '').replace(/\bMA\b/g, () => { const d = String(ctx.ma || ''); if (!d) bad = 'no Martial Arts die'; return /^d/.test(d) ? '1' + d : d || '0'; })
    .replace(/\bLVL:([A-Za-z]+)/g, (m, k) => String((ctx.classLevels || {})[Object.keys(ctx.classLevels || {}).find((x) => x.toLowerCase() === k.toLowerCase())] || 0))
    .replace(/\bLVL\b/g, String(ctx.level || 0)).replace(/\bPB\b/g, String(ctx.pb || 0))
    .replace(/\b(STR|DEX|CON|INT|WIS|CHA)\b/g, (m) => String((ctx.mods || {})[m] || 0)).replace(/\+-/g, '-');
  return { expr, bad };
}
/** What a source does when used or its button is pressed: [{ src, what, tracker?, n?, all?, formula? }]. */
export function fxOnUse(c, src, when = 'use') {
  return fxRows(c).filter((r) => r.src === src && r.when === when && DOES.includes(r.what));
}
const DOES = ['regain', 'heal', 'tempHp', 'insp', 'cond', 'exh'];
/** Rows (any source) that happen as a mode comes on ('modeOn') or goes off ('modeOff'). */
export const fxOnMode = (c, modeKey, when) => fxRows(c).filter((r) => r.when === when && r.mode === modeKey && DOES.includes(r.what));
/** One row in plain words: "Weapon damage + your Wisdom modifier on Unarmed Strikes, while you’re Bloodied." */
export function fxText(r) {
  const when = fxWhenText(r);
  if (r.what === 'note') return `Reminder (${when}): ${r.note || '…'}`;
  if (r.what === 'resist') return `Resistance to ${r.sub || '…'} damage, ${when}.`;
  if (r.what === 'adv' || r.what === 'dis') {
    const on = (FX_AD.find(([k]) => k === r.sub) || [r.sub, r.sub || '…'])[1];
    if (fxIsAgainst(r)) return `${r.what === 'adv' ? 'Advantage' : 'Disadvantage'} on ${r.sub === 'allSaves' ? 'saves' : subText('save', String(r.sub).split(':')[1])} ${againstText(r.only).replace(/^Saves /, '')}, ${when} (shown under your saving throws).`;
    return `${r.what === 'adv' ? 'Advantage' : 'Disadvantage'} on ${/^(save|check|skill)$/.test(String(r.sub).split(':')[0]) ? subText(String(r.sub).split(':')[0], String(r.sub).split(':')[1]) || on : on}${r.only ? ` (${(FX_ONLY.find(([k]) => k === r.only) || [0, r.only])[1]} only)` : ''}, ${when}.`;
  }
  if (r.what === 'tempHp') return `Temporary Hit Points equal to ${fxValueText(r.value)}, ${when}.`;
  if (r.what === 'regain') return `Regain ${String(r.value) === 'all' ? 'all' : +r.value || 1} ${r.subLabel || 'uses'}${String(r.value) === 'all' ? '' : ' (uses)'}, ${when}.`;
  if (r.what === 'heal') return `Regain Hit Points: ${fxFormulaText(r.value)}, ${when}.`;
  if (r.what === 'insp') return `Heroic Inspiration, ${when}.`;
  if (r.what === 'cond') return `The ${r.sub || '…'} condition, ${when}.`;
  if (r.what === 'exh') { const n = Math.max(1, +r.value || 1); return `${n} level${n > 1 ? 's' : ''} of Exhaustion, ${when}.`; }
  if (r.what === 'speedMul') return `Speed ×${+r.value || 1}, ${when}.`;
  if (r.what === 'trackerMax') { const n = +r.value || 0; return `${r.subLabel || 'Tracker'}: ${n < 0 ? '−' : '+'}${Math.abs(n)} to its total, ${when}.`; }
  const name = subText(r.what, r.sub) || (FX_WHAT.find(([k]) => k === r.what) || [0, r.what])[1];
  const v = String(r.value ?? '').trim(), ref = isModeRef(v), n = ref ? null : +v || 0;
  const amt = ref ? `${/^\s*-/.test(v) ? '−' : '+'} ${fxValueText(v.replace(/^\s*[+-]\s*/, ''))}` : `${n < 0 ? '−' : '+'}${Math.abs(n)}${r.what === 'speed' ? ' ft.' : ''}`;
  if (fxIsAgainst(r)) return `${r.what === 'allSaves' ? 'Saving throws' : name} ${amt} ${againstText(r.only).replace(/^Saves /, '')}, ${when} (shown under your saving throws).`;
  return `${name} ${amt}${r.only ? ` (${(FX_ONLY.find(([k]) => k === r.only) || [0, r.only])[1]} only)` : ''}, ${when}.`;
}

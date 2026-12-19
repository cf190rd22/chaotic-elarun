/* Reads a character from the old sheet (the { db: { characters, classes, subclasses, feats } } files
   the old sheet pushes) into the new character record. Only the character's own decisions and play
   state come across; numbers the old sheet stored (bonuses, PB, HP max) are recalculated by the engine.
   The old record is kept whole under `legacy`, so nothing is lost. Nothing is written anywhere. */
import { newCharacter } from './character.js';
import { derive } from './engine.js';
import { ABILITY_FROM_NAME } from './rules-data.js';

const AB = (name) => ABILITY_FROM_NAME[String(name).toLowerCase()];
const byId = (list, id) => (id === null || id === undefined) ? null : (list || []).find((x) => String(x.id) === String(id)) || null;

/**
 * @param old      one character from the old file
 * @param oldDb    the old file's db (for class / subclass / feat names by id); `extraDb` can fill gaps
 * @param lib      the DM database library (createLibrary), used only to work out the HP difference
 */
export function migrateOldCharacter(old, oldDb = {}, lib = null, extraDb = {}) {
  const pick = (k, id) => byId(oldDb[k], id) || byId(extraDb[k], id);
  const notes = [];
  const c = newCharacter({ id: 'migrated-' + old.id, name: old.name, player: old.player || '' });

  // Ability scores: the old scores already include species / background increases; kept as the base.
  c.abilities.method = 'manual';
  for (const [name, v] of Object.entries(old.abilities || {})) { const k = AB(name); if (k) c.abilities.base[k] = +v.score || 10; }

  // Levels: first class, then second class (the old sheet doesn't record the order levels were taken).
  const cls1 = old.cls || pick('classes', old.classId)?.name;
  const cls2 = old.cls2 || pick('classes', old.classId2)?.name;
  const lv2 = parseInt(old.level2, 10) || 0;
  const lv1 = parseInt(old.level1, 10) || ((parseInt(old.level, 10) || 1) - lv2);
  for (let i = 0; i < lv1; i++) c.levels.push({ cls: cls1, hp: { method: i === 0 ? 'max' : 'avg' }, choices: {}, at: null });
  for (let i = 0; i < lv2; i++) c.levels.push({ cls: cls2, hp: { method: 'avg' }, choices: {}, at: null });
  if (lv2) notes.push(`Level order unknown: recorded as ${lv1} ${cls1} then ${lv2} ${cls2}.`);
  const sub1 = pick('subclasses', old.subclassId)?.name, sub2 = pick('subclasses', old.subclassId2)?.name;
  if (sub1) c.subclasses[cls1] = sub1;
  if (sub2 && cls2) c.subclasses[cls2] = sub2;

  c.species = old.race || null;
  c.feats = (old.featIds || []).map((id) => pick('feats', id)).filter(Boolean).map((f) => ({ name: f.name }));

  // Proficiencies the player chose (the engine adds the first class's saving throws itself).
  for (const [name, f] of Object.entries(old.saveFlags || {})) if (f && f.state === 'prof') c.proficiencies.saves.push(AB(name));
  for (const [name, s] of Object.entries(old.skills || {})) {
    if (s && s.state === 'prof') c.proficiencies.skills[name] = 1;
    else if (s && (s.state === 'exp' || s.state === 'expertise')) c.proficiencies.skills[name] = 2;
  }
  c.proficiencies.armor = splitList(old.armorProfs);
  c.proficiencies.weapons = splitList(old.weaponProfs);
  c.proficiencies.tools = splitList(old.toolProfs);
  c.proficiencies.languages = splitList(old.languages);

  // Flat bonuses the old sheet applied from items and grants.
  const allSaves = Object.values(old._grantFlatBonusSaves || {});
  if (allSaves.length === 6 && allSaves.every((v) => v === allSaves[0]) && allSaves[0]) c.adjust.allSaves = allSaves[0];
  else if (allSaves.some(Boolean)) c.adjust.saves = Object.fromEntries(Object.entries(old._grantFlatBonusSaves).map(([k, v]) => [AB(k), v]));
  if (+old._grantFlatBonusInit) c.adjust.initiative = +old._grantFlatBonusInit;
  if (+old._grantFlatBonusDC || +old.saveDcAdjust) c.adjust.saveDc = (+old._grantFlatBonusDC || 0) + (+old.saveDcAdjust || 0);
  if (+old.speedAdjust) c.adjust.speed = +old.speedAdjust;

  // Armour class: the old base, plus item bonuses as named parts.
  c.acBase = parseInt(old.ac, 10) || null;
  for (const s of old._grantSourcesAC || []) c.acBonuses.push({ source: s.src, value: +s.val || 0 });
  if (!c.acBonuses.length && old._passiveItemAdj && +old._passiveItemAdj.ac) c.acBonuses.push({ source: 'Items (from old sheet)', value: +old._passiveItemAdj.ac });
  if (+old._grantFlatBonusAC) c.acBonuses.push({ source: 'Grants (from old sheet)', value: +old._grantFlatBonusAC });
  if (+old.acAdjust) c.adjust.ac = +old.acAdjust;

  // Trackers keep their keys, labels, formulas and resets; "cur" on the old sheet is the number of boxes ticked (used).
  const levelFromOf = (t) => {
    if (!(t._classSync || t._subclassSync) || t._syncSourceId === undefined) return null;
    const id = String(t._syncSourceId);
    if (cls2 && (id === String(old.classId2) || id === String(old.subclassId2))) return cls2;
    return cls1;
  };
  c.trackers = (old.trackers || []).map((t) => ({
    key: t.key, label: t.label,
    type: t._trackerType === 'hp' ? 'pool' : 'boxes',
    max: +t.max || 0, maxFormula: t.maxFormula || null,
    reset: t.reset || '', minLevel: t.minLevel || null, maxLevel: t.maxLevel || null,
    levelFrom: levelFromOf(t), category: t._catId ?? null, actionLink: t.actionLink || null,
  }));
  for (const t of old.trackers || []) if (+t.cur) c.play.trackerUsed[t.key] = +t.cur;
  // Known old-sheet mistake: Bardic Inspiration is your Charisma modifier in uses (at least 1), and from Bard
  // level 5 (Font of Inspiration) it also comes back on a short rest. Fixed here, and said so.
  const bardLevel = (c.levels || []).filter((l) => /^bard$/i.test(String(l.cls).trim())).length;
  for (const t of c.trackers) {
    if (!bardLevel || !/^bardic inspiration\b/i.test(t.label || '')) continue;
    const fixed = [];
    if (!t.maxFormula) { t.maxFormula = 'MAX(1, CHA)'; fixed.push('uses now follow your Charisma modifier'); }
    if (bardLevel >= 5 && !/short/i.test(t.reset)) { t.reset = 'short'; fixed.push('comes back on a short rest (Font of Inspiration)'); }
    if (fixed.length) notes.push(`${t.label}: ${fixed.join('; ')}.`);
  }
  c.trackerCats = (old._trackerCats || []).map((x) => ({ id: x.id, name: x.name }));

  // Play state.
  c.play.hp = old.hpCurrent ?? null;
  c.play.temp = +old.hpTemp || 0;
  c.play.conditions = old.conditions || [];
  c.play.exhaustion = +old.exhaustionLevel || 0;
  c.play.concentration = old._concentratingOn ? { spell: String(old._concentratingOn), level: null, at: null } : null;
  // Hit dice the old sheet ticked as used: { "d8": 3 } -> { 8: 3 }.
  for (const [k, v] of Object.entries(old._hitDiceUsed || {})) { const m = /(\d+)/.exec(k); if (m && +v) c.play.hitDiceUsed[m[1]] = +v; }

  // Spells: only those the player has (assigned / known / prepared, or with a free or single use).
  // The rest of the class list is not copied: it comes from the database's spell lists.
  const seen = new Set();
  for (const s of old.spells || []) {
    const has = s._assigned || s._freecast || s._singleUse || s.alwaysPrepared;
    if (!has || !s.name) continue;
    const from = s._syncSourceName || (s._classListImport ? (s.source || cls1) : (s.source || ''));
    const k = s.name.toLowerCase() + '|' + from;
    if (seen.has(k)) continue;
    seen.add(k);
    const sp = { name: s.name, from, prepared: !!s._assigned, always: !!(s.alwaysPrepared || s._classSync || s._subclassSync || s._raceSync || s._featSync) && !s._classListImport };
    if (s._freecast) sp.free = { reset: 'long', used: !!s._freecasted };
    if (s._singleUse) sp.single = { reset: 'long', used: !!s._singleUsed };
    if (s.notes) sp.notes = s.notes;
    // Keep the old sheet's own text for spells the database doesn't have, as the character's copy.
    if (lib && !lib.find('spell', s.name)) sp.data = { name: s.name, level: s.level, fields: { Level: String(s.level ?? ''), School: s.school || '', 'Casting Time': s.time || '', Range: s.range || '', Components: s.components || '', Duration: s.duration || '', ...(s.concentration ? { Concentration: 'Yes' } : {}), ...(s.ritual ? { Ritual: 'Yes' } : {}) }, text: s.desc || '' };
    c.spells.push(sp);
  }
  // Spells granted by items (e.g. "Barkskin once per long rest").
  for (const g of old._grantedSpells || []) {
    if (!g || !g.name || seen.has(g.name.toLowerCase() + '|' + (g.src || ''))) continue;
    c.spells.push({ name: g.name, from: g.src || 'Item', prepared: true, always: true, ...(g.spellUse === 'single' ? { single: { reset: /short/i.test(g.reset || '') ? 'short' : 'long', used: false } } : {}) });
  }
  const ds = old.deathSaves || {};
  c.play.deathSaves = { pass: Math.min(3, +ds.pass || 0), fail: Math.min(3, +ds.fail || 0) };
  if (c.play.hp === 0 && c.play.deathSaves.fail >= 3) { c.play.dead = true; notes.push('The old sheet had this character at 0 HP with three failed death saves (dead). Use Adjust to set HP if that was left over from testing.'); }
  c.play.inspiration = !!old.heroicInspiration;
  const slotsUsed = {};
  for (const [k, v] of Object.entries(old._slotUsed || {})) { const m = /-L(\d+)$/.exec(k); if (m && +v) slotsUsed[m[1]] = (slotsUsed[m[1]] || 0) + +v; }
  c.play.slotsUsed = slotsUsed;
  c.custom.notes = old.notes || '';
  c.restNotes = { short: old.shortRestNotes || '', long: old.longRestNotes || '' };

  // HP: the old sheet stored a typed base HP. Keep the player's total by recording the
  // difference from the 2024 average as an adjustment (shown on the sheet, not hidden).
  if (lib) {
    const oldBase = parseInt(old.hp, 10);
    const oldTotal = (+old.hpMax || oldBase) || 0;
    const dd = derive(c, lib), engineHp = dd.hpMax;
    const unknownClasses = [...new Set(dd.hpLevels.filter((h) => h.note).map((h) => h.cls))];
    if (oldTotal && unknownClasses.length) {
      // Without every class the average can't be worked out; an adjustment now would be wrong once the class is added.
      c.hpFromOldSheet = oldTotal;
      notes.push(`HP max: ${unknownClasses.join(', ')} not in the database yet, so the old sheet's ${oldTotal} is used until it is; then you'll be asked to check it.`);
    } else if (oldTotal && engineHp !== oldTotal) {
      c.adjust.hpMax = oldTotal - engineHp;
      notes.push(`HP max: average per level gives ${engineHp}; old sheet total ${oldTotal}; difference ${c.adjust.hpMax > 0 ? '+' : ''}${c.adjust.hpMax} kept as an HP adjustment.`);
    }
  }

  c.legacy = old;
  c.migrationNotes = notes;
  return c;
}

const splitList = (s) => String(s || '').split(/\s*[,;]\s*/).map((x) => x.trim()).filter(Boolean);

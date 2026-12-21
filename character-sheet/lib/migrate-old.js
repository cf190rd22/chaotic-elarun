/* Reads a character from the old sheet (the { db: { characters, classes, subclasses, feats } } files
   the old sheet pushes) into the new character record. Only the character's own decisions and play
   state come across; numbers the old sheet stored (bonuses, PB, HP max) are recalculated by the engine.
   The old record is kept whole under `legacy`, so nothing is lost. Nothing is written anywhere. */
import { newCharacter } from './character.js';
import { fold } from './text.js';
import { derive } from './engine.js';
import { ABILITY_FROM_NAME } from './rules-data.js';
import { equipmentTables, mundane, magicInfo } from './equipment.js';
import { blockFromOldSheet, blockFromEntry } from './statblock.js';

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
  // The old sheet's numbers are only unique within one player's file: the name it was imported under tells two apart.
  c.importedAs = String(old.name || '');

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
  // A subclass the database doesn't have (College of Swords...): bring its features across from the old file, up to the
  // class level reached, so they show on Features and count (Extra Attack) until the DM adds it.
  for (const [id, cls, lvl] of [[old.subclassId, cls1, lv1], [old.subclassId2, cls2, lv2]]) {
    const sc = id != null ? pick('subclasses', id) : null;
    if (!sc || !cls || (lib && lib.find('subclass', sc.name))) continue;
    c.custom = c.custom || { features: [], actions: [], notes: '' };
    c.custom.features = c.custom.features || [];
    for (const f of sc.features || []) {
      if (!f?.name || (+f.level || 0) > (+lvl || 0)) continue;
      c.custom.features.push({ name: f.name, group: sc.name, level: +f.level || null, text: htmlText(f.description || f.desc), fromOldSheet: true });
    }
  }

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
    c.spells.push({ name: g.name, from: g.src || 'Item', origin: 'item', prepared: true, always: true, ...(g.spellUse === 'single' ? { single: { reset: /short/i.test(g.reset || '') ? 'short' : 'long', used: false } } : {}) });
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

  // Items and coins. Numbers the old sheet typed in (damage like "1d8+4", AC "+DEX") are left behind:
  // the new sheet works them out from the item and its weapon or armour in the database.
  const tables = lib ? equipmentTables(lib) : null;
  c.inventory = (old.items || []).filter((it) => it && it.name).map((it, n) => {
    const name = String(it.name).replace(/\*+\s*$/, '').trim();
    const inDb = lib ? lib.find('item', name) : null;
    const sub = String(it.subtype || '').replace(/^Armor\s*\((.*)\)$/i, '$1').replace(/\s*\(.*$/, '').trim();
    const baseRec = tables ? (mundane(tables, `${sub} (${name})`) || mundane(tables, sub) || (!inDb ? mundane(tables, name) : null)) : null;
    const plainNotes = it.notes && !/\u00b7/.test(it.notes) ? String(it.notes) : '';
    // The old sheet's description is kept unless the database has this very item (then its text is shown):
    // a homebrew "Dream Saber" built on a Scimitar keeps its own words.
    const desc = !inDb && it.desc ? String(it.desc).trim() : '';
    const out = {
      id: 'old-' + n, name, qty: Math.max(1, parseInt(it.qty, 10) || 1),
      equipped: !!it.equipped || it.attune === 'attuned', attuned: it.attune === 'attuned',
    };
    if (inDb && inDb.name !== name) out.entry = inDb.name;
    if (baseRec && (inDb || fold(baseRec.name) !== fold(name))) out.base = baseRec.name;
    // The database says what bonus a named magic item has; the old number is kept only where it's the player's to set
    // ("Weapon, +1, +2, or +3") or the item isn't in the database.
    const dbSetsBonus = inDb && !magicInfo(inDb)?.variableBonus;
    if (+it.magicBonus && !dbSetsBonus && (baseRec ? ['weapon', 'armor', 'shield'].includes(baseRec.kind) : !!inDb)) out.bonus = +it.magicBonus;
    if (it.attune === 'yes') out.notes = 'Needs attunement (the old sheet didn’t say whether it was attuned).';
    if (!inDb && !baseRec) out.custom = true;
    // A homebrew item keeps the old sheet's type ("Wondrous Item") to show in its row.
    if (out.custom && it.subtype) out.type = String(it.subtype).trim().replace(/\b\w/g, (m) => m.toUpperCase());
    // The old sheet's rarity is kept where the database doesn't give one (homebrew, "Armor +1, ..."): it colours the name.
    if (it.rarity && !(inDb && magicInfo(inDb)?.rarity)) out.rarity = String(it.rarity).trim().toLowerCase();
    const w = /([\d.]+)\s*lb/.exec(it.weight || '');
    if (out.custom && w) out.weight = +w[1] / out.qty;
    if (desc) out.desc = desc;
    const note = [out.notes, plainNotes].filter(Boolean).join('\n');
    if (note) out.notes = note;
    if (+it.maxCharges) {
      const t = (old.trackers || []).find((x) => /^item_charges_/.test(x.key || '') && fold(x.label || '').startsWith(fold(name)));
      if (t) out.chargesKey = t.key;
    }
    return out;
  });
  // Only one suit of armour and one Shield can be worn: keep the magic one on, take the others off.
  if (tables) for (const kind of ['armor', 'shield']) {
    const worn = c.inventory.filter((x) => x.equipped && (() => { const r = mundane(tables, x.base || x.name); return r && r.kind === kind; })());
    if (worn.length > 1) {
      const keep = worn.find((x) => x.attuned) || worn.find((x) => x.bonus || x.entry || (lib && lib.find('item', x.name))) || worn[0];
      for (const x of worn) if (x !== keep) x.equipped = false;
      notes.push(`Two ${kind === 'shield' ? 'Shields' : 'suits of armour'} were marked as worn; kept ${keep.name} on, took off ${worn.filter((x) => x !== keep).map((x) => x.name).join(', ')}.`);
    }
  }
  const needAtt = c.inventory.filter((x) => /needs attunement \(the old sheet/i.test(x.notes || '')).map((x) => x.name);
  if (needAtt.length) notes.push(`Not marked as attuned on the old sheet: ${needAtt.join(', ')}. Attune them on the Gear tab if you are.`);
  const cur = { ...(old.currency || {}) };
  for (const k of ['pp', 'gp', 'ep', 'sp', 'cp']) if (+old[k]) cur[k] = (+cur[k] || 0) + +old[k];
  if (+old.gold) cur.gp = (+cur.gp || 0) + +old.gold;
  c.currency = Object.fromEntries(Object.entries(cur).filter(([k, v]) => ['pp', 'gp', 'ep', 'sp', 'cp'].includes(k) && +v).map(([k, v]) => [k, +v]));
  if (c.inventory.length) notes.push(`${c.inventory.length} items brought across. Armor Class is worked out from your armour now; if it differs from the old sheet's, the sheet asks which to keep.`);

  // Stat blocks: companions, familiars and Wild Shape forms. Each keeps the old sheet's copy; one whose
  // name is a monster in the database uses the database's block (the copy stays, to switch back to).
  const druid = /druid/i.test(`${cls1} ${cls2 || ''}`);
  c.companions = (old.statblocks || []).filter((sb) => sb && (sb.name || sb._sbData)).map((sb, n) => {
    const own = blockFromOldSheet(sb);
    const kind = sb.hideHp ? (druid ? 'form' : 'companion') : /^0$/.test(String(sb._sbData?.cr || '').trim()) ? 'familiar' : 'companion';
    const hit = lib ? lib.find('monster', own.name) : null;
    const dbMax = hit ? blockFromEntry(hit)?.hp : null;
    const oldMax = +sb.hpMax || +own.hp || null;
    const comp = { id: `m-old-${n}`, nickname: '', kind, ref: hit ? { type: 'monster', name: hit.name, source: hit.source } : { type: 'own' }, own,
      variant: null, spellLevel: null, spell: null, cls: null, hp: null, temp: +sb.tempHp || 0, hpMax: null, active: kind !== 'form', used: {}, notes: '' };
    if (!hit && oldMax && +own.hp !== oldMax) comp.hpMax = oldMax;
    if (kind !== 'form' && !sb.hideHp && oldMax && +sb.hpCur >= 0 && +sb.hpCur < oldMax) comp.hp = +sb.hpCur;
    if (hit && oldMax && parseInt(dbMax, 10) && parseInt(dbMax, 10) !== oldMax && !sb.hideHp) comp.notes = `The old sheet had ${oldMax} HP maximum; the database's ${own.name} has ${parseInt(dbMax, 10)}.`;
    return comp;
  });
  if (c.companions.length) {
    const linked = c.companions.filter((x) => x.ref.type === 'monster').length;
    notes.push(`${c.companions.length} stat block${c.companions.length > 1 ? 's' : ''} brought across (${c.companions.map((x) => x.own.name).join(', ')})${linked ? `; ${linked} now use${linked === 1 ? 's' : ''} the database's stat block` : ''}. On the Companions tab you can give one a nickname or link it to a stat block in your database.`);
  }

  c.legacy = old;
  c.migrationNotes = notes;
  return c;
}

// The old sheet kept feature text as HTML: plain text with paragraph breaks and bullets.
const htmlText = (h) => String(h || '').replace(/<\/(p|div|h\d)>|<br\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '\n• ').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&rsquo;/g, '’')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const splitList = (s) => String(s || '').split(/\s*[,;]\s*/).map((x) => x.trim()).filter(Boolean);

/* Companions, familiars, summons and Wild Shape forms. A companion stores what the player decided:
   its nickname ("Raggy"), which stat block it uses (a monster in the DM database, a block inside one
   of the character's features or spells, or the player's own copy), its variant and spell level, and
   its current HP and used abilities. The numbers come from the stat block each time, so a Beast of
   the Land grows with the Ranger. Like the other modules, every change returns a new character. */
import { blockFromEntry, parseBlocks, scaleBlock, blockVariants, crValue, hasFly, isBeast, titleName } from './statblock.js';
import { featuresUpTo } from './library.js';
import { resolve } from './engine.js';
import { fold } from './text.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const newId = () => 'm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const KINDS = { companion: 'Companion', familiar: 'Familiar', summon: 'Summon', form: 'Wild Shape form' };

/** fields: { nickname?, kind, ref: { type: 'monster', name, block? } | { type: 'feature', entryType, entryName, feature, block } | { type: 'own' }, own?, variant?, spellLevel?, spell?, cls?, notes? } */
export function addCompanion(c, fields) {
  const next = clone(c);
  const comp = {
    id: newId(), nickname: String(fields.nickname || '').trim(), kind: KINDS[fields.kind] ? fields.kind : 'companion',
    ref: fields.ref || { type: 'own' }, variant: fields.variant || null, spellLevel: fields.spellLevel || null, spell: fields.spell || null, cls: fields.cls || null,
    hp: fields.hp ?? null, temp: 0, hpMax: fields.hpMax ?? null, active: fields.active ?? fields.kind !== 'form', used: {}, notes: fields.notes || '',
  };
  if (fields.own) comp.own = fields.own;
  if (fields.from) comp.from = fields.from;
  next.companions = [...(next.companions || []), comp];
  return { character: next, companion: comp, events: [] };
}

export function updateCompanion(c, id, patch) {
  const next = clone(c);
  const comp = (next.companions || []).find((x) => x.id === id);
  if (!comp) return { character: c, events: [] };
  Object.assign(comp, patch);
  return { character: next, events: [] };
}

export function removeCompanion(c, id) {
  const next = clone(c);
  next.companions = (next.companions || []).filter((x) => x.id !== id);
  if (next.play?.form === id) delete next.play.form;
  return { character: next, events: [] };
}

/**
 * Point a companion at another stat block, keeping its nickname, HP and notes ("Raggy" moves from the
 * old sheet's copy to the Hell Hound in the database). The old copy is kept so the player can go back.
 */
export function relinkCompanion(c, id, ref, extra = {}) {
  const next = clone(c);
  const comp = (next.companions || []).find((x) => x.id === id);
  if (!comp) return { character: c, events: [] };
  if (!comp.nickname && comp.own?.name) comp.nickname = comp.own.name;
  comp.ref = ref;
  comp.variant = extra.variant ?? null;
  if (extra.spellLevel !== undefined) comp.spellLevel = extra.spellLevel;
  comp.used = {};
  return { character: next, events: [] };
}

/* ---------- the stat block a companion uses ---------- */

function featureText(lib, ref) {
  const e = lib.find(ref.entryType, ref.entryName);
  if (!e) return null;
  if (ref.entryType === 'spell' || !ref.feature) return e.text || '';
  for (const s of e.sections || []) for (const it of s.items || []) if (fold(it.name) === fold(ref.feature)) return it.text || '';
  return e.text || '';
}

/** The unscaled block for a companion, or null when it isn't in the library. */
export function companionBlock(lib, comp) {
  const ref = comp.ref || {};
  if (ref.type === 'monster') return blockFromEntry(lib.find('monster', ref.name, ref.source), ref.block || null);
  if (ref.type === 'feature') {
    const t = featureText(lib, ref);
    if (t == null) return null;
    const blocks = parseBlocks(t, ref.feature || ref.entryName);
    return blocks.find((b) => fold(b.name) === fold(ref.block || '')) || (ref.block ? null : blocks[0]) || null;
  }
  return comp.own || null;
}

/** Numbers that a block's text can depend on, for this companion. */
export function companionContext(c, d, comp) {
  const casting = d.casting || [];
  const cast = casting.find((x) => fold(x.cls) === fold(comp.cls || '')) || (comp.spell ? casting.find((x) => (c.spells || []).some((s) => fold(s.name) === fold(comp.spell) && fold(s.from || '') === fold(x.cls))) : null) || casting[0] || null;
  return {
    spellLevel: comp.spellLevel || null, level: d.totalLevel, pb: d.pb, mods: d.mods,
    classLevels: Object.fromEntries((d.classes || []).map((k) => [k.cls.toLowerCase(), k.level])),
    spellAttack: cast?.attack ?? null, spellDc: cast?.dc ?? null,
  };
}

/** Everything the screen shows for a companion. */
export function companionView(c, lib, d, comp) {
  const raw = companionBlock(lib, comp);
  const name = comp.nickname || raw?.name || comp.own?.name || 'Companion';
  if (!raw) return { comp, name, missing: true, label: comp.ref?.name || comp.ref?.block || comp.ref?.feature || 'stat block' };
  const variants = blockVariants(raw);
  const variant = comp.variant && variants.includes(comp.variant) ? comp.variant : null;
  const b = scaleBlock(raw, companionContext(c, d, comp), variant);
  if (comp.kind === 'form') {
    // Wild Shape: you keep your HP and your Intelligence, Wisdom and Charisma.
    for (const ab of ['INT', 'WIS', 'CHA']) { b.scores[ab] = d.scores[ab]; b.mods[ab] = d.mods[ab]; b.saveMods[ab] = Math.max(b.saveMods[ab], d.saves?.[ab]?.bonus ?? d.mods[ab]); }
  }
  const acBlock = b.acValue ?? (parseInt(b.ac, 10) || null), acSet = comp.ac != null && comp.ac !== '' && Number.isFinite(+comp.ac);
  if (acSet) b.acValue = +comp.ac;   // set by hand on the card (Mage Armor, a shield...)
  const hpMax = comp.kind === 'form' ? null : (comp.hpMax ?? b.hpMax);
  const hp = hpMax == null ? null : Math.max(0, Math.min(hpMax, comp.hp ?? hpMax));
  const blockName = raw.name;
  return { acBlock, acSet, hpMaxBlock: comp.kind === 'form' ? null : b.hpMax, hpMaxSet: comp.kind !== 'form' && comp.hpMax != null, comp, name, blockName, nicknamed: !!comp.nickname && fold(comp.nickname) !== fold(blockName), block: b, variants, variant, hpMax, hp, temp: +comp.temp || 0,
    needsVariant: variants.length > 0 && !variant, needsLevel: /spell[’']s level|per spell level|spell level above/i.test(JSON.stringify(raw)) && !comp.spellLevel };
}

/* ---------- play ---------- */

export function companionDamage(c, id, amount, hpMax) {
  const next = clone(c), comp = (next.companions || []).find((x) => x.id === id);
  if (!comp || !(amount > 0)) return { character: c, events: [] };
  let left = amount;
  const t = Math.min(+comp.temp || 0, left); comp.temp = (+comp.temp || 0) - t; left -= t;
  const cur = Math.min(hpMax ?? Infinity, comp.hp ?? hpMax ?? 0);
  comp.hp = Math.max(0, cur - left);
  return { character: next, events: comp.hp === 0 ? [{ type: 'companionDown', id }] : [] };
}
export function companionHeal(c, id, amount, hpMax) {
  const next = clone(c), comp = (next.companions || []).find((x) => x.id === id);
  if (!comp || !(amount > 0)) return { character: c, events: [] };
  comp.hp = Math.min(hpMax ?? Infinity, (comp.hp ?? hpMax ?? 0) + amount);
  if (hpMax != null && comp.hp >= hpMax) comp.hp = null;
  return { character: next, events: [] };
}
export function companionTemp(c, id, amount) {
  const next = clone(c), comp = (next.companions || []).find((x) => x.id === id);
  if (!comp) return { character: c, events: [] };
  comp.temp = Math.max(+comp.temp || 0, +amount || 0);
  return { character: next, events: [] };
}
/** Use (or give back) one use of an ability such as "Fire Breath (1/Long Rest)". */
export function useCompanionAbility(c, id, item, delta, max) {
  const next = clone(c), comp = (next.companions || []).find((x) => x.id === id);
  if (!comp) return { character: c, events: [] };
  comp.used = comp.used || {};
  comp.used[item] = Math.max(0, Math.min(max, (comp.used[item] || 0) + delta));
  if (!comp.used[item]) delete comp.used[item];
  return { character: next, events: [] };
}

/** Rests: uses come back, and a long rest restores companions' HP (summons and forms don't last that long). */
export function restCompanions(c, lib, kind) {
  if (!(c.companions || []).length) return c;
  const next = clone(c);
  for (const comp of next.companions) {
    const raw = companionBlock(lib, comp);
    const resets = new Map();
    for (const s of raw?.sections || []) for (const it of s.items) { const u = scaleBlock({ ...raw, sections: [{ heading: s.heading, items: [it] }] }).sections[0]?.items[0]?.uses; if (u) resets.set(it.name, u); }
    for (const k of Object.keys(comp.used || {})) {
      const u = resets.get(k);
      if (!u || kind === 'long' || (kind === 'short' && (u.reset === 'short' || u.recharge))) delete comp.used[k];
    }
    if (kind === 'long' && comp.kind !== 'form') { comp.hp = null; comp.temp = 0; }
  }
  return next;
}

/** Wild Shape: spend a use, gain temporary HP equal to your Druid level, and note the form you're in. */
export function transform(c, d, id) {
  if (c.play?.dead || c.play?.hp === 0) return { character: c, events: [{ type: 'blocked', text: 'You can’t Wild Shape at 0 HP' }] };
  const next = clone(c);
  const druid = (d.classes || []).find((k) => /^druid$/i.test(k.cls));
  const events = [];
  const tr = (d.trackers || []).find((t) => /wild shape/i.test(t.label) && t.active);
  if (tr) {
    if (tr.left <= 0) return { character: c, events: [{ type: 'blocked', text: 'No Wild Shape uses left' }] };
    next.play.trackerUsed = { ...(next.play.trackerUsed || {}), [tr.key]: (next.play.trackerUsed?.[tr.key] || 0) + 1 };
    events.push({ type: 'used', label: tr.label });
  }
  if (druid) { next.play.temp = Math.max(+next.play.temp || 0, druid.level); events.push({ type: 'temp', value: druid.level }); }
  next.play.form = id;
  return { character: next, events };
}
export function revert(c) {
  const next = clone(c);
  delete next.play.form;
  return { character: next, events: [] };
}

/* ---------- where companions can come from ---------- */

/** Wild Shape limits from the Druid's Beast Shapes table: { known, maxCr, fly }. */
export function wildShapeLimits(lib, d) {
  const k = (d.classes || []).find((x) => /^druid$/i.test(x.cls));
  if (!k) return null;
  const e = lib.find('class', k.cls);
  const ws = (e?.sections || []).flatMap((s) => s.items || []).find((it) => /^wild shape$/i.test(it.name));
  if (!ws) return null;
  let best = null;
  for (const line of String(ws.text).split('\n')) {
    const m = /^(\d+)\t(\d+)\t([\d/]+)\t(Yes|No)/i.exec(line);
    if (m && +m[1] <= k.level) best = { known: +m[2], maxCr: m[3].includes('/') ? +m[3].split('/')[0] / +m[3].split('/')[1] : +m[3], fly: /yes/i.test(m[4]) };
  }
  // A subclass that raises it: "The maximum Challenge Rating for the form equals your Druid level divided by 3" (Circle Forms).
  const sub = k.subclass ? lib.find('subclass', k.subclass) : null;
  for (const f of sub ? featuresUpTo(sub, k.level) : []) {
    const m = /maximum Challenge Rating for the form equals your Druid level divided by (\d)/i.exec(f.text || '');
    if (m && best) best = { ...best, maxCr: Math.max(best.maxCr, Math.floor(k.level / +m[1])), rule: f.name };
  }
  return best;
}

/** True when a monster block fits as a Wild Shape form for these limits. */
export const formFits = (b, lim) => !!lim && isBeast(b) && (crValue(b) ?? 99) <= lim.maxCr && (lim.fly || !hasFly(b));

/**
 * Stat blocks this character's features and spells offer: blocks written inside a feature
 * (Primal Companion, Steel Defender), "the Bestial Spirit stat block" in a spell, the forms Find
 * Familiar lists. [{ label, from, kind, ref, spell?, spellLevel?, cls? }]
 */
export function companionOptions(c, lib, d) {
  const out = [];
  const seen = new Set();
  const push = (o) => { const k = JSON.stringify(o.ref); if (!seen.has(k)) { seen.add(k); out.push(o); } };
  const monsters = lib.all('monster');
  const byName = new Map(monsters.map((m) => [fold(m.name), m]));
  const scan = (text, from, base) => {
    for (const b of parseBlocks(text, base.ref.feature || base.ref.entryName)) push({ ...base, label: b.name, from, ref: { ...base.ref, block: b.name } });
    for (const m of String(text).matchAll(/(?:the |an? )?([A-Z][\w’'-]+(?: [A-Z][\w’'-]+){0,3}) stat block/g)) {
      const e = byName.get(fold(m[1]));
      if (e) push({ ...base, label: titleName(e.name), from, ref: { type: 'monster', name: e.name, source: e.source } });
    }
    if (/familiar/i.test(from + ' ' + text)) {
      const list = /(?:form you choose|special form|forms?)[^:]*:\s*([^.]+)/i.exec(text);
      if (list) for (const w of list[1].split(/,\s*(?:or\s+)?|\s+or\s+/)) {
        const e = byName.get(fold(w.trim()));
        if (e) push({ ...base, kind: 'familiar', label: titleName(e.name), from, ref: { type: 'monster', name: e.name, source: e.source } });
      }
    }
  };
  for (const k of d.classes || []) {
    for (const [entry, type] of [[lib.find('class', k.cls), 'class'], [k.subclass ? lib.find('subclass', k.subclass) : null, 'subclass']]) {
      if (!entry) continue;
      for (const f of featuresUpTo(entry, k.level)) scan(f.text || '', `${f.name} (${entry.name})`, { kind: 'companion', cls: k.cls, ref: { type: 'feature', entryType: type, entryName: entry.name, feature: f.name } });
    }
  }
  for (const f of c.feats || []) { const e = resolve(c, lib, 'feat', f.name).entry; if (e) scan(e.text || '', e.name, { kind: 'companion', ref: { type: 'feature', entryType: 'feat', entryName: e.name } }); }
  for (const s of c.spells || []) {
    const e = resolve(c, lib, 'spell', s.name).entry;
    if (!e || !/stat block|familiar|steed/i.test(e.text || '')) continue;
    const level = parseInt(e.fields?.Level, 10) || 1;
    scan(e.text || '', e.name, { kind: /familiar/i.test(e.name) ? 'familiar' : 'summon', spell: e.name, spellLevel: /familiar/i.test(e.name) ? null : level, cls: s.from, ref: { type: 'feature', entryType: 'spell', entryName: e.name } });
  }
  return out;
}

/** Put a companion before or after another (drag to reorder), or move it up (-1) / down (+1). */
export function placeCompanion(c, id, targetId, after = false) {
  const next = clone(c);
  const list = next.companions || [];
  const i = list.findIndex((x) => x.id === id);
  if (i < 0 || id === targetId) return { character: c, events: [] };
  const [it] = list.splice(i, 1);
  let j = list.findIndex((x) => x.id === targetId);
  if (j < 0) j = list.length; else if (after) j++;
  list.splice(j, 0, it);
  return { character: next, events: [] };
}
export function moveCompanion(c, id, dir) {
  const list = c.companions || [];
  const i = list.findIndex((x) => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return { character: c, events: [] };
  return placeCompanion(c, id, list[j].id, dir > 0);
}

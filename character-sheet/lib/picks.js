/* Changing a spell picked through a choice (a class feature, subclass, feat, species trait, a Savant's free spell, an
   option's extra spell): the spell goes and the same pick opens again, for one spell. Every pick made here keeps how it
   was made on the spell (pick); an imported or older character's is worked out from the class, feat or species. */
import { resolve, derive } from './engine.js';
import { choicesForLevel, featChoicesAs, takeBackProf } from './levelup.js';
import { speciesChoices, undoOptions } from './build.js';
import { fold } from './text.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const spellLevel = (lib, name) => { const e = lib.find('spell', name); const v = parseInt(e?.fields?.Level, 10); return Number.isFinite(v) ? v : (/cantrip/i.test(e?.fields?.Level || '') ? 0 : null); };
const fits = (p, lvl) => lvl == null || p.level == null || (lvl === 0 ? p.level === 0 : p.level > 0 && (p.orLower ? lvl <= p.level : lvl === p.level));
const atCache = new WeakMap();
const atLevel = (c, lib, i) => {
  let m = atCache.get(c); if (!m) atCache.set(c, (m = new Map()));
  if (!m.has(i)) m.set(i, atLevel0(c, lib, i));
  return m.get(i);
};
const atLevel0 = (c, lib, i) => { const upTo = (n) => ({ ...c, levels: c.levels.slice(0, n), pending: [] }); try { return choicesForLevel(upTo(i + 1), lib, i, derive(upTo(i), lib), derive(upTo(i + 1), lib)).map((p) => ({ ...p, levelIndex: i })); } catch { return []; } };
const featEntry = (c, lib, name) => resolve(c, lib, 'feat', name).entry || resolve(c, lib, 'feat', String(name).replace(/\s*\([^)]*\)\s*$/, '')).entry || null;

/** Whether the spell came from a pick (worth listing with its source under Options): quick, no lookups. */
export function isPicked(c, s) {
  if (!s || s.auto) return false;
  if (s.book || s.pick) return true;
  if ((c.feats || []).some((f) => fold(f.name) === fold(s.from || ''))) return true;
  const classes = new Set((c.levels || []).map((l) => fold(l.cls)));
  return s.levelIndex != null && s.always && !classes.has(fold(s.from || ''));
}

/** The pick that gave c.spells[i], as a choice for one spell, or null when the sheet can't tell. */
export function redoSpec(c, lib, i) {
  const s = c.spells?.[i];
  if (!s || !lib) return null;
  const feature = s.book || s.from;
  const lvl = spellLevel(lib, s.name);
  const text = (f) => (lib.find('feat', f) || featEntry(c, lib, f))?.text || '';
  const one = (p) => ({ ...p, kind: 'spellpick', count: 1, feature, ...(c.featLists?.[feature] ? { lists: [c.featLists[feature]], chooseList: false } : {}) });
  if (s.pick) return one({ ...s.pick, text: s.pick.text || text(feature) });
  const want = (p) => p.kind === 'spellpick' && (s.book ? p.book && p.feature === s.book : !p.book && fold(p.feature) === fold(feature)) && fits(p, lvl);
  // A level's feature (or a Savant's free spell): that level first, else the first level that offers it.
  const levels = (c.levels || []).map((_, k) => k);
  const order = s.levelIndex != null ? [s.levelIndex, ...levels.filter((k) => k !== s.levelIndex)] : levels;
  for (const k of order) { const p = atLevel(c, lib, k).find(want); if (p) return one(p); }
  // A feat's (Magic Initiate, Fey Touched): its own picks.
  const f = (c.feats || []).find((x) => fold(x.name) === fold(feature));
  if (f) { const e = featEntry(c, lib, f.name); const p = e && featChoicesAs(e, f.name).map((x) => ({ ...x, feature: f.name })).find(want); if (p) return one({ ...p, ...(f.levelIndex != null ? { levelIndex: f.levelIndex } : {}), ...(f.origin && !String(f.origin).startsWith('manual:') ? { origin: f.origin } : {}) }); }
  // A species trait's.
  const sp = c.species ? resolve(c, lib, 'species', c.species).entry : null;
  if (sp) { const p = speciesChoices(sp).find(want); if (p) return one({ ...p, origin: 'species' }); }
  return null;
}

/** Takes c.spells[i] out (or, a spell that was in the book before it was marked as a free pick, only unmarks it) and
    adds its pick again as a choice to make. Returns { character, id } or null. */
export function redoPick(c, lib, i, newId = () => 'rp-' + Date.now().toString(36)) {
  const s = c.spells?.[i];
  const spec = redoSpec(c, lib, i);
  if (!spec) return null;
  const next = clone(c);
  if (s.book && s.bookHad) { const x = next.spells[i]; delete x.book; delete x.bookHad; delete x.pick; }
  else next.spells.splice(i, 1);
  const lv = spec.levelIndex != null ? next.levels[spec.levelIndex] : null;
  for (const k of ['spells', s.book || s.from]) if (lv?.choices?.[k]) lv.choices[k] = lv.choices[k].filter((x) => fold(x) !== fold(s.name));
  const what = spec.school ? `${spec.school} spell` : spec.level === 0 ? 'cantrip' : 'spell';
  const id = newId();
  const lvTxt = spec.level ? ` (level ${spec.level}${spec.orLower ? ' or lower' : ''})` : '';
  next.pending = [...(next.pending || []), { ...spec, id, title: spec.cls ? `${spec.feature}: change ${s.name}` : `${spec.feature}: a ${what} in place of ${s.name}${lvTxt}` }];
  return { character: next, id };
}

/* ---------- skills, Expertise and tools picked through a choice ---------- */
const PROF_KINDS = ['skills', 'expertise', 'tools'];
const featsAt = (c, lib, i) => (c.feats || []).filter((f) => f.levelIndex === i).flatMap((f) => { const e = featEntry(c, lib, f.name); return e ? featChoicesAs(e, f.name).map((p) => ({ ...p, feature: f.name, levelIndex: i })) : []; });
const profPicksAt = (c, lib, i) => [...atLevel(c, lib, i), ...featsAt(c, lib, i)].filter((p) => PROF_KINDS.includes(p.kind));

/** What a level's choice for one feature gave: { skills, expertise, tools }, or null when nothing is recorded. Older
    records say only what the level gave; they count as this feature's when it's the level's only such choice. */
export function profRecords(c, lib, i, feature) {
  const ch = c.levels?.[i]?.choices || {};
  const by = ch.by?.[feature];
  if (by) return PROF_KINDS.some((k) => by[k]?.length) ? { skills: by.skills || [], expertise: by.expertise || [], tools: by.tools || [] } : null;
  if (!PROF_KINDS.some((k) => ch[k]?.length)) return null;
  const specs = profPicksAt(c, lib, i), owners = new Set(specs.map((p) => p.feature));
  // Only what this feature's choice can give: a level's Skill Proficiencies don't take its instruments with them.
  const gives = new Set(specs.flatMap((p) => p.kind === 'skills' ? ['skills', ...(p.expertIfHave ? ['expertise'] : []), ...(p.tools ? ['tools'] : [])] : [p.kind]));
  const claimed = new Set(Object.values(ch.by || {}).flatMap((f) => PROF_KINDS.flatMap((k) => f[k] || [])).map(fold));
  if (owners.size !== 1 || !owners.has(feature)) return null;
  const left = (k) => gives.has(k) ? (ch[k] || []).filter((x) => !claimed.has(fold(x))) : [];
  const r = { skills: left('skills'), expertise: left('expertise'), tools: left('tools') };
  return PROF_KINDS.some((k) => r[k].length) ? r : null;
}

/** Takes back what one feature's choice at level i gave and asks it again. Returns { character, ids } or null. */
export function reopenProf(c, lib, i, feature, newId = () => 'rq-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)) {
  const rec = profRecords(c, lib, i, feature);
  const specs = profPicksAt(c, lib, i).filter((p) => p.feature === feature);
  if (!rec || !specs.length) return null;
  const next = clone(c);
  takeBackProf(next, i, feature, rec);
  const ids = [];
  next.pending = [...(next.pending || []).filter((q) => !(q.levelIndex === i && q.feature === feature && PROF_KINDS.includes(q.kind))), ...specs.map((p) => { const id = newId(); ids.push(id); return { ...p, id }; })];
  return { character: next, ids, had: rec };
}

/* ---------- the same for a species' choices (Keen Senses, Skillful) and the feats it gave (Versatile: Skilled) ---------- */
const originSpecs = (c, lib, origin) => {
  const out = [];
  if (origin === 'species' && c.species) { const e = resolve(c, lib, 'species', c.species).entry; if (e) out.push(...speciesChoices(e)); }
  for (const f of (c.feats || []).filter((x) => x.origin === origin)) { const e = featEntry(c, lib, f.name); if (e) out.push(...featChoicesAs(e, f.name).map((p) => ({ ...p, feature: f.name }))); }
  return out.filter((p) => PROF_KINDS.includes(p.kind)).map((p) => ({ ...p, levelIndex: null, origin }));
};

/** What one of an origin's choices gave: { skills, expertise, tools }, or null. */
export function originProfRecords(c, origin, feature) {
  const r = c.origins?.[origin]?.by?.[feature];
  return r && PROF_KINDS.some((k) => r[k]?.length) ? { skills: r.skills || [], expertise: r.expertise || [], tools: r.tools || [] } : null;
}

/** Takes back what one of an origin's choices gave and asks it again. Returns { character, ids } or null. */
export function reopenOriginProf(c, lib, origin, feature, newId = () => 'ro-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)) {
  const rec = originProfRecords(c, origin, feature);
  const specs = originSpecs(c, lib, origin).filter((p) => p.feature === feature);
  if (!rec || !specs.length) return null;
  const next = clone(c), o = next.origins[origin];
  // Another source of the same skill or tool keeps it.
  const elsewhere = (key, n) => (next.levels || []).some((l) => (l.choices?.[key] || []).some((x) => fold(x) === fold(n)))
    || Object.entries(next.origins || {}).some(([k, v]) => Object.entries(v.by || {}).some(([f, r]) => !(k === origin && f === feature) && (r[key] || []).some((x) => fold(x) === fold(n))));
  const sk = (next.proficiencies.skills = { ...(next.proficiencies.skills || {}) });
  for (const s of rec.expertise) if (sk[s] === 2 && !elsewhere('expertise', s)) sk[s] = 1;
  for (const s of rec.skills) if (sk[s] === 1 && !elsewhere('skills', s)) delete sk[s];
  next.proficiencies.tools = (next.proficiencies.tools || []).filter((t) => !rec.tools.some((x) => fold(x) === fold(t)) || elsewhere('tools', t));
  for (const k of PROF_KINDS) if (o[k]) { const g = new Set(rec[k].map(fold)); o[k] = o[k].filter((x) => !g.has(fold(x))); }
  o.by = { ...o.by }; delete o.by[feature];
  const ids = [];
  next.pending = [...(next.pending || []).filter((q) => !(q.origin === origin && q.feature === feature && PROF_KINDS.includes(q.kind))), ...specs.map((p) => { const id = newId(); ids.push(id); return { ...p, id }; })];
  return { character: next, ids, had: rec };
}

/* ---------- a spellcasting ability chosen for a feat's or a species' spells (Magic Initiate, Elven Lineage) ---------- */
/** Every such choice the character has: [{ feature, spec, current }]. */
export function castChoices(c, lib) {
  const out = [];
  for (const f of c.feats || []) {
    const e = featEntry(c, lib, f.name); if (!e) continue;
    const spec = featChoicesAs(e, f.name).map((p) => ({ ...p, feature: f.name })).find((p) => p.kind === 'castability');
    if (spec) out.push({ feature: f.name, spec: { ...spec, levelIndex: f.levelIndex ?? null, ...(f.origin && !String(f.origin).startsWith('manual:') ? { origin: f.origin } : {}) }, current: c.castAbility?.[f.name] || null });
  }
  const sp = c.species ? resolve(c, lib, 'species', c.species).entry : null;
  const spec = sp ? speciesChoices(sp).find((p) => p.kind === 'castability') : null;
  if (spec) out.push({ feature: spec.feature, spec: { ...spec, levelIndex: null, origin: 'species' }, current: c.castAbility?.[spec.feature] || null });
  return out;
}
/** Asks one of them again (the choice made replaces the old one; cancelling keeps it). Returns { character, id } or null. */
export function reopenCast(c, lib, feature, newId = () => 'rc-' + Date.now().toString(36)) {
  const x = castChoices(c, lib).find((y) => y.feature === feature);
  if (!x) return null;
  const id = newId();
  return { character: { ...c, pending: [...(c.pending || []).filter((q) => !(q.kind === 'castability' && q.feature === feature)), { ...x.spec, id }] }, id };
}

/* ---------- options picked at a level (invocations, maneuvers, Metamagic, a Fighting Style's pick…) ---------- */
/** The options one feature's choice gave at level i (or from an origin), as kept on the character. */
export function optionPicks(c, i, feature, origin = null) {
  return (c.custom?.features || []).filter((f) => f.group === feature && (origin ? f.origin === origin : f.levelIndex === i));
}
/** The choice that gave them, worked out again from the class, subclass or feat at that level. */
export function optionSpec(c, lib, i, feature) {
  if (i == null) return null;
  return [...atLevel(c, lib, i), ...((c.feats || []).filter((f) => f.levelIndex === i).flatMap((f) => { const e = featEntry(c, lib, f.name); return e ? featChoicesAs(e, f.name).map((p) => ({ ...p, levelIndex: i })) : []; }))]
    .find((p) => p.kind === 'choice' && p.feature === feature) || null;
}
/** Takes back the options one feature's choice gave at level i, and what they gave, and asks the choice again. */
export function reopenOption(c, lib, i, feature, newId = () => 'rn-' + Date.now().toString(36)) {
  const old = optionPicks(c, i, feature), spec = optionSpec(c, lib, i, feature);
  if (!old.length || !spec) return null;
  const next = clone(c);
  next.custom.features = next.custom.features.filter((f) => !(f.group === feature && f.levelIndex === i));
  undoOptions(next, lib, feature, old);
  const lv = next.levels[i];
  if (lv?.choices) { delete lv.choices[feature]; }
  const id = newId();
  next.pending = [...(next.pending || []).filter((q) => !(q.levelIndex === i && q.feature === feature && q.kind === 'choice')), { ...spec, count: spec.count || old.length, id, title: `${feature}: choose ${spec.count || old.length} in place of ${old.map((o) => o.name).join(', ')}` }];
  return { character: next, id, had: old.map((o) => o.name) };
}

/* ---------- a feature's spell picks, slot by slot (Savant: 2 at Wizard 3, then 1 for each new level of slots) ---------- */
const ord = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
/** "Wizard 5 · new 3rd-level slots · 1 Divination spell, level 1–3". */
export function slotLabel(p) {
  const what = p.school ? `${p.school} spell` : p.level === 0 ? 'cantrip' : 'spell';
  const n = +p.count || 1;
  const lv = p.level === 0 ? '' : p.level == null ? '' : p.orLower ? (p.level > 1 ? `, level 1–${p.level}` : ', level 1') : `, level ${p.level}`;
  return `${p.cls ? `${p.cls} ${p.classLevel}` : ''}${p.later ? ` · new ${ord(p.level)}-level slots` : ''}${p.cls ? ' · ' : ''}${n} ${what}${n > 1 ? 's' : ''}${lv}`;
}
/** Every pick a class feature gives, with what fills it: [{ key, levelIndex, label, count, spec, spells: [{ name, level, index }], pending: [ids] }].
    Spells the sheet can't place (an older record) come last, under "Earlier picks". */
export function pickSlots(c, lib, feature) {
  const isMine = (p) => p.kind === 'spellpick' && fold(p.feature) === fold(feature);
  const slots = [];
  (c.levels || []).forEach((_, k) => { for (const p of atLevel(c, lib, k).filter(isMine)) slots.push({ key: `${k}:${p.level}:${p.later ? 1 : 0}`, levelIndex: k, label: slotLabel(p), count: +p.count || 1, spec: p, spells: [], pending: [] }); });
  const left = [];
  (c.spells || []).forEach((s, index) => {
    if (s.auto || !(s.book ? fold(s.book) === fold(feature) : fold(s.from || '') === fold(feature))) return;
    const lvl = spellLevel(lib, s.name), x = { name: s.name, level: lvl, index };
    const slot = slots.find((y) => y.levelIndex === s.levelIndex && fits(y.spec, lvl) && y.spells.length < y.count && (s.pick?.level == null || s.pick.level === y.spec.level));
    if (slot) slot.spells.push(x); else left.push(x);
  });
  for (const q of c.pending || []) if (isMine(q)) { const slot = slots.find((y) => y.levelIndex === q.levelIndex && y.spec.level === q.level) || slots.find((y) => y.levelIndex === q.levelIndex); if (slot) slot.pending.push(q.id); }
  // A pick the sheet can't place in a slot goes into the first slot it fits that has room (an import whose levels are unknown).
  for (const x of [...left]) { const slot = slots.find((y) => y.spells.length < y.count && fits(y.spec, x.level)); if (slot) { slot.spells.push(x); left.splice(left.indexOf(x), 1); } }
  if (left.length) slots.push({ key: 'other', levelIndex: null, label: 'Earlier picks', count: left.length, spec: null, spells: left, pending: [] });
  return slots;
}

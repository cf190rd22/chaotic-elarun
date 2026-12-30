/* Changing a spell picked through a choice (a class feature, subclass, feat, species trait, a Savant's free spell, an
   option's extra spell): the spell goes and the same pick opens again, for one spell. Every pick made here keeps how it
   was made on the spell (pick); an imported or older character's is worked out from the class, feat or species. */
import { resolve, derive } from './engine.js';
import { choicesForLevel, featChoicesAs } from './levelup.js';
import { speciesChoices } from './build.js';
import { fold } from './text.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const spellLevel = (lib, name) => { const e = lib.find('spell', name); const v = parseInt(e?.fields?.Level, 10); return Number.isFinite(v) ? v : (/cantrip/i.test(e?.fields?.Level || '') ? 0 : null); };
const fits = (p, lvl) => lvl == null || p.level == null || (lvl === 0 ? p.level === 0 : p.level > 0 && (p.orLower ? lvl <= p.level : lvl === p.level));
const atLevel = (c, lib, i) => { const upTo = (n) => ({ ...c, levels: c.levels.slice(0, n), pending: [] }); try { return choicesForLevel(upTo(i + 1), lib, i, derive(upTo(i), lib), derive(upTo(i + 1), lib)).map((p) => ({ ...p, levelIndex: i })); } catch { return []; } };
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
  next.pending = [...(next.pending || []), { ...spec, id, title: `${spec.feature}: a ${what} in place of ${s.name}${lvTxt}` }];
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
  const next = clone(c), lv = next.levels[i], ch = lv.choices;
  const sk = (next.proficiencies.skills = { ...(next.proficiencies.skills || {}) });
  for (const s of rec.expertise) if (sk[s] === 2) sk[s] = 1;
  for (const s of rec.skills) if (sk[s] === 1) delete sk[s];
  // A tool another choice also gave stays.
  const elsewhere = (t) => (next.levels || []).some((l, j) => (j !== i ? l.choices?.tools || [] : []).some((x) => fold(x) === fold(t))) || Object.values(next.origins || {}).some((o) => (o.tools || []).some((x) => fold(x) === fold(t)));
  next.proficiencies.tools = (next.proficiencies.tools || []).filter((t) => !rec.tools.some((x) => fold(x) === fold(t)) || elsewhere(t));
  for (const k of PROF_KINDS) if (ch[k]) { const gone = new Set(rec[k].map(fold)); ch[k] = ch[k].filter((x) => !gone.has(fold(x))); }
  if (ch.by) delete ch.by[feature];
  const ids = [];
  next.pending = [...(next.pending || []).filter((q) => !(q.levelIndex === i && q.feature === feature && PROF_KINDS.includes(q.kind))), ...specs.map((p) => { const id = newId(); ids.push(id); return { ...p, id }; })];
  return { character: next, ids, had: rec };
}

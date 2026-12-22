/* The DM's rulings: decisions made in DM mode that every player's sheet then follows. They sit beside the
   database (which is never changed) and go out with the shared library when the DM publishes it.
     flags: { [key]: { as: 'none' | 'note' | 'skills' | 'expertise' | 'tools' | 'spells', note?, count?, from?, what?, level?, lists?, at } }
       for "check your choice" items: not a choice at all, a note to players, or a real question.
     modes: { [actionKey]: mode } a mode set up once by the DM for a feature, spell or item, for everyone.
     tags:  { [sourceKey]: 'CM' } the DM's friendly short tag for a book. */
import { fold, sourceKey } from './text.js';
export { sourceKey };
import { SKILLS } from './rules-data.js';

export const emptyRulings = () => ({ flags: {}, modes: {}, tags: {} });
export const RULING_KINDS = [['none', 'Not a choice: clear it for everyone'], ['note', 'A choice: tell players how to record it'], ['skills', 'Ask for skill proficiencies'],
  ['expertise', 'Ask for Expertise'], ['tools', 'Ask for tool proficiencies'], ['spells', 'Ask for spells']];

/** The key a flag is known by: the feature and the words that raised it (the same in every player's sheet). */
export function flagKey(p) {
  return fold(p.feature || '') + '|' + fold((p.sentences || []).join(' ')).replace(/\s+/g, ' ').slice(0, 240);
}

/** A flag the DM has ruled on, as it should now be for this character: null (gone), the flag with the DM's note, or a real question. */
export function ruledPending(p, r) {
  if (!r) return p;
  const keep = { id: p.id, levelIndex: p.levelIndex ?? null, ...(p.origin ? { origin: p.origin } : {}), ...(p.cls ? { cls: p.cls, classLevel: p.classLevel } : {}), feature: p.feature, text: p.text, ruled: true };
  const n = Math.max(1, +r.count || 1), s = n > 1 ? 's' : '';
  switch (r.as) {
    case 'none': return null;
    case 'skills': return { ...keep, kind: 'skills', title: `${p.feature}: ${n} skill${s}`, count: n, from: (r.from || []).filter((x) => SKILLS[x]).length ? r.from.filter((x) => SKILLS[x]) : Object.keys(SKILLS), ...(r.note ? { dmNote: r.note } : {}) };
    case 'expertise': return { ...keep, kind: 'expertise', title: `${p.feature}: Expertise`, count: n, ...((r.from || []).length ? { from: r.from } : {}), ...(r.note ? { dmNote: r.note } : {}) };
    case 'tools': return { ...keep, kind: 'tools', title: `${p.feature}: ${n} ${r.what || 'tool'}${s}`, count: n, what: r.what || 'Tools', ...(r.note ? { dmNote: r.note } : {}) };
    case 'spells': return { ...keep, kind: 'spellpick', title: `${p.feature}: choose ${n} ${+r.level === 0 ? 'cantrip' : 'spell'}${s}`, count: n, level: r.level === '' || r.level == null ? null : +r.level, lists: r.lists || [], always: true, ...(r.note ? { dmNote: r.note } : {}) };
    default: return { ...p, dmNote: r.note || '' };
  }
}

/** The character with the DM's rulings applied to its waiting "check your choice" items. Same object when nothing changes. */
export function applyRulings(c, rulings) {
  const flags = rulings?.flags || {};
  const needs = (p) => { const r = p.kind === 'confirm' && flags[flagKey(p)]; return !!r && !(r.as === 'note' && p.dmNote === (r.note || '')); };
  if (!c?.pending?.some(needs)) return c;
  const pending = [];
  for (const p of c.pending) {
    if (p.kind !== 'confirm') { pending.push(p); continue; }
    const r = flags[flagKey(p)];
    if (!r) { pending.push(p); continue; }
    if (r.as === 'note' && p.dmNote === (r.note || '')) { pending.push(p); continue; }
    const q = ruledPending(p, r);
    if (q) pending.push(q);
  }
  return { ...c, pending };
}

/** Rulings from the DM replace what a player's sheet had: players don't make rulings of their own. */
export function cleanRulings(r) {
  const tags = {};
  for (const [k, v] of Object.entries(r?.tags || {})) if (typeof v === 'string' && v.trim()) tags[k] = v.trim().slice(0, 16);
  return { flags: { ...(r?.flags || {}) }, modes: { ...(r?.modes || {}) }, tags };
}

/* The player's own layout, per character: the numbers bar under the name, and the Stats column.
   Each is a list of items in order. An item is an id ('ac', 'saves') or a group:
   { id: 'g…', name: 'Rest', icon: '⛺', items: ['sr', 'lr'] }.
   In the bar, 'card:<id>' is a Stats column card pinned there: it drops down when tapped.
   No layout saved means the default, exactly as the sheet was before customising. */

export const BAR_ITEMS = {
  ac: 'AC', hp: 'HP', speed: 'Speed', init: 'Initiative', dc: 'Spell save DC', insp: 'Heroic Inspiration',
  sr: 'Short rest', lr: 'Long rest', battle: 'Battle', pb: 'Proficiency bonus', attacks: 'Attacks per action', die: 'Class die or points',
  cond: 'Conditions', conc: 'Concentration', dice: 'Dice roller', adv: 'Advantage / Disadvantage', turn: 'New turn', hd: 'Hit dice',
};
export const SIDE_ITEMS = {
  death: 'Death saves', quick: 'Quick stats', defences: 'Defences', spirits: 'Harmonic Spirits', slots: 'Spell slots',
  abil: 'Abilities', saves: 'Saving throws', skills: 'Skills', passives: 'Passives', log: 'Log', other: 'Senses and proficiencies', rules: 'Rules from your features', hitdice: 'Hit dice',
};
/** Short names and icons for Stats column cards pinned to the bar. */
export const SIDE_SHORT = { death: 'Death', quick: 'Quick', defences: 'Defend', spirits: 'Spirits', slots: 'Slots', abil: 'Abil.', saves: 'Saves', skills: 'Skills', passives: 'Passive', log: 'Log', other: 'Senses', rules: 'Rules', hitdice: 'HD' };
export const SIDE_ICONS = { death: 'fa:skull', quick: 'fa:gauge', defences: 'fa:shield-halved', spirits: 'fa:wind', slots: 'fa:wand-magic-sparkles', abil: 'fa:dumbbell', saves: 'fa:dice-d20', skills: 'fa:bullseye', passives: 'fa:eye', log: 'fa:scroll', other: 'fa:language', rules: 'fa:list-check', hitdice: 'fa:heart-pulse' };
/** Icons for the numbers bar's own items, shown in Customise layout. */
export const BAR_ICONS = { ac: 'fa:shield', hp: 'fa:heart', speed: 'fa:person-running', init: 'fa:bolt', dc: 'fa:hat-wizard', insp: 'fa:star', sr: 'fa:hourglass-half', lr: 'fa:moon', battle: 'fa:khanda', pb: 'fa:arrow-trend-up', attacks: 'fa:hand-fist', die: 'fa:dice-d6' , cond: 'fa:triangle-exclamation', conc: 'x:conc', dice: 'fa:dice-d20', adv: 'fa:arrows-up-down', turn: 'fa:rotate', hd: 'fa:heart-pulse' };

export const DEFAULT_BAR = ['ac', 'hp', 'speed', 'init', 'dc', 'insp', 'sr', 'lr', 'battle'];
// Hit dice are in Quick stats out of the box; their own card is there to add (Customise layout).
export const DEFAULT_SIDE = Object.keys(SIDE_ITEMS).filter((id) => id !== 'hitdice');

/** Emoji to pick from for a group (the plain icons are in lib/icons.js). */
export const ICON_GALLERY = [
  ['Combat', ['⚔️', '🗡️', '🏹', '🛡️', '🪓', '🔱', '💥', '🎯', '🩸', '☠️', '💀', '🦴']],
  ['Magic', ['✨', '🔮', '🪄', '📖', '📜', '🌀', '✦', '⭐', '🌟', '🔥', '❄️', '⚡', '🌊', '🌪️', '🪨', '🌿', '☀️', '🌙']],
  ['Rest and health', ['⛺', '🛏️', '💤', '⏳', '☾', '❤️', '💚', '🧪', '🍖', '🕯️']],
  ['Stats', ['📊', '🎲', '💪', '🧠', '👁️', '🦶', '🏃', '⚖️', '🗣️', '🎵', '🎭', '🧭']],
  ['Gear and other', ['🎒', '💰', '💎', '🗝️', '🗺️', '⚙️', '📌', '🔔', '👑', '🐉', '🐾', '👻', '📁', '★', '◆', '●']],
];

const clone = (x) => JSON.parse(JSON.stringify(x));
const isGroup = (x) => x && typeof x === 'object' && Array.isArray(x.items);

/** Is this id something that can be placed here? */
export function knownId(where, id) {
  if (typeof id !== 'string') return false;
  if (where === 'side') return id in SIDE_ITEMS;
  return id in BAR_ITEMS || (id.startsWith('card:') && id.slice(5) in SIDE_ITEMS) || /^tk:.+$/.test(id);
}
const allIds = (where) => (where === 'side' ? Object.keys(SIDE_ITEMS) : Object.keys(BAR_ITEMS));
const defaults = (where) => (where === 'side' ? DEFAULT_SIDE : DEFAULT_BAR);

/** Every id in a list, groups opened up. */
export function leaves(items) { return (items || []).flatMap((x) => (isGroup(x) ? x.items : [x])); }

/** The layout to draw: saved (cleaned of anything unknown or repeated), or the default. Anything the sheet has
    gained since the layout was saved is added at the end, so a new card never goes missing. */
export function layoutOf(c, where) {
  const saved = c?.layout?.[where];
  if (!saved || !Array.isArray(saved.items)) return { items: clone(defaults(where)), custom: false };
  const seen = new Set();
  const keep = (id) => { if (!knownId(where, id) || seen.has(id)) return false; seen.add(id); return true; };
  const items = [];
  for (const x of saved.items) {
    if (isGroup(x)) items.push({ id: String(x.id || 'g' + items.length), name: String(x.name || 'Group'), icon: String(x.icon || 'fa:folder'), items: x.items.filter(keep) });
    else if (keep(x)) items.push(x);
  }
  // Rules from your features was part of Senses and proficiencies: a layout saved before it was its own card keeps it
  // just after that card, where it always was.
  if (where === 'side' && !seen.has('rules') && !(saved.known || []).includes('rules')) {
    const at = items.findIndex((x) => x === 'other' || (isGroup(x) && x.items.includes('other')));
    if (at >= 0 && !isGroup(items[at])) items.splice(at + 1, 0, 'rules'); else if (at >= 0) items[at].items.splice(items[at].items.indexOf('other') + 1, 0, 'rules'); else items.push('rules');
    seen.add('rules');
  }
  const knew = new Set(saved.known || allIds(where));
  for (const id of defaults(where)) if (!knew.has(id) && !seen.has(id)) { items.push(id); seen.add(id); }
  return { items, custom: true };
}

/** The character with this layout saved (a new object). */
export function setLayout(c, where, items) {
  const next = clone(c);
  next.layout = { ...(next.layout || {}), [where]: { items: clone(items), known: allIds(where) } };
  return next;
}
/** Back to the default for this place. */
export function resetLayout(c, where) {
  const next = clone(c);
  if (next.layout) { delete next.layout[where]; if (!Object.keys(next.layout).length) delete next.layout; }
  return next;
}

/** What could be added here that isn't shown now. In the bar, that includes pinning any Stats column card. */
export function notShown(items, where, extra = []) {
  const on = new Set(leaves(items));
  const out = allIds(where).filter((id) => !on.has(id));
  if (where === 'bar') for (const id of extra) if (!on.has(id)) out.push(id);   // the character's trackers ('tk:<key>')
  if (where === 'bar') for (const id of Object.keys(SIDE_ITEMS)) if (id !== 'hitdice' && !on.has('card:' + id)) out.push('card:' + id);
  return out;
}

/** Label for an id: 'Saving throws', or 'Saving throws (pinned)' for a card in the bar. */
export function labelOf(id) {
  if (id.startsWith('card:')) return SIDE_ITEMS[id.slice(5)] || id;
  return BAR_ITEMS[id] || SIDE_ITEMS[id] || id;
}

/** Put these ids into one new group, where the first of them was (they leave wherever they were). */
export function groupTogether(items, ids, name, icon) {
  const out = [];
  let pos = -1;
  for (const x of items) {
    if (isGroup(x)) {
      if (pos < 0 && x.items.some((y) => ids.includes(y))) pos = out.length + 1;
      out.push({ ...x, items: x.items.filter((y) => !ids.includes(y)) });
    } else if (ids.includes(x)) { if (pos < 0) pos = out.length; }
    else out.push(x);
  }
  const g = { id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, icon, items: [...ids] };
  out.splice(pos < 0 ? out.length : pos, 0, g);
  return out;
}

/** Move a single id to the top level (after its group) or into a group by id. */
export function moveTo(items, id, groupId) {
  const out = clone(items);
  let from = -1;
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    if (isGroup(x) && x.items.includes(id)) { x.items = x.items.filter((y) => y !== id); from = i; }
    else if (x === id) { out.splice(i, 1); from = i; i--; }
  }
  if (!groupId) { out.splice(from < 0 ? out.length : Math.min(from + (isGroup(items[from]) ? 1 : 0), out.length), 0, id); return out; }
  const g = out.find((x) => isGroup(x) && x.id === groupId);
  if (g) g.items.push(id); else out.push(id);
  return out;
}

/** Undo a group: its members go back to the top level where it was. */
export function ungroup(items, groupId) {
  const out = [];
  for (const x of items) { if (isGroup(x) && x.id === groupId) out.push(...x.items); else out.push(x); }
  return out;
}

export { isGroup };

/*
 * Reminders: short notes that come up at the right moment ("Roll a CON save", "Bonus Action: move the Spiritual Weapon").
 * The player's own live in c.reminders: { id, text, when, link?, until? }.
 *   when:  'turn' (start of my turn: the Turn button), 'turnEnd' (end of my turn: also shown on Turn, as "before you end"),
 *          'hurt' (I take damage and stay up), 'down' (I drop to 0 HP), 'deathSave' (on the death saves card while I'm down),
 *          'short' / 'long' (on that rest), 'cast' (when I cast the linked spell), 'always'.
 *   link:  the spell, action, feature or item it's about (a name), shown with it.
 *   until: 'conc' (while concentrating on the linked spell), 'battle' (gone at End battle), or none (kept).
 * The spell you concentrate on adds its own while it lasts, read from its text (never stored).
 * Pure: no DOM.
 */
import { fold } from './text.js';
import { actionPrefs } from './actions.js';

// Rests have their own notes (Quick stats → Adjustments), so a new reminder can't be set for one; old ones still show.
export const WHEN = [['turn', 'Start of my turn'], ['turnEnd', 'End of my turn'], ['cast', 'When I cast it'], ['always', 'All through a battle'], ['hurt', 'When I take damage'], ['down', 'When I drop to 0 HP'], ['deathSave', 'While I make death saves']];
const OLD_WHEN = [['short', 'On a short rest'], ['long', 'On a long rest']];
export const UNTIL = [['', 'Keep it'], ['conc', 'While I concentrate on it'], ['battle', 'Until the battle ends']];
export const whenLabel = (w) => ([...WHEN, ...OLD_WHEN].find(([k]) => k === w) || [w, w])[1];
const newId = () => 'r-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** A reminder's words, short: the rule's lead-in dropped, cut at a word near 120 characters. */
export function shortText(t) {
  let x = String(t).replace(/^(?:Until the spell ends|For the duration|While the spell lasts),\s*/i, '').replace(/^\w/, (m) => m.toUpperCase());
  if (x.length > 120) x = x.slice(0, 117).replace(/\s+\S*$/, '') + '…';
  return x;
}
const sentences = (text) => String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z])/);
/**
 * Sentences of a spell's (or feature's) text worth a reminder, with when they matter:
 * something to do or roll each turn, a save to repeat, an action to take on later turns.
 */
export function hintsFrom(text) {
  const out = [];
  for (const raw of sentences(text)) {
    const t = raw.trim();
    if (t.length < 20 || t.length > 320) continue;
    let when = null;
    // Your own turns: something to do or roll (Turn shows these). Other creatures' turns: always listed, not popped up.
    if (/\bat the start of each of your turns\b/i.test(t)) when = 'turn';
    else if (/\bat the end of each of your turns\b/i.test(t)) when = 'turnEnd';
    else if (/\b(?:on|during) (?:each of )?(?:your )?(?:later|subsequent) turns\b|\bon each of your turns\b|\buntil the spell ends, you can take an? (?:Magic action|Bonus Action|action)\b/i.test(t)) when = 'turn';
    else if (/\bas a Bonus Action\b.*\byou can (?:move|repeat|make)\b/i.test(t)) when = 'turn';
    else if (/\b(?:starts?|ends?) (?:its|their) turn\b|\b(?:start|end) of each of (?:its|their) turns\b|\brepeats? the sav(?:e|ing throw)\b/i.test(t)) when = 'always';
    // Your own moments of danger: a Reaction or trait for when you're hit, or reduced to 0 HP (Relentless Endurance).
    // You must be the one who drops: not "If the target drops to 0 Hit Points" (Hunter's Mark).
    if (!when && /\byou(?:[’']re| are| would be)? (?:reduced|drop(?:ped)?)\b[^.]{0,20}?to 0 Hit Points\b/i.test(t)) when = 'down';
    else if (!when && /\bwhen(?:ever)? you take damage\b|\bwhen(?:ever)? (?:a creature|an attacker|an enemy|another creature)[^.]{0,60}\bhits you\b|\bwhen you are hit\b/i.test(t)) when = 'hurt';
    if (when) out.push({ when, text: shortText(t), full: t });
  }
  // One per sentence, at most four: a long spell shouldn't flood the list.
  return out.slice(0, 4);
}

/** The reminders that apply now, own and automatic: [{ id?, text, when, link, auto }]. */
export function activeReminders(c, lib = null) {
  const conc = c.play?.concentration?.spell || null;
  const own = (c.reminders || []).filter((r) => r && r.text && (r.until !== 'conc' || (conc && fold(conc) === fold(r.link || ''))));
  const out = own.map((r) => ({ ...r }));
  // Reminders set up in a feature's effects for a moment (start of turn, taking damage, a rest): shown then, as your own.
  const MOMENTS = ['turn', 'turnEnd', 'hurt', 'down', 'short', 'long'];
  for (const [src, v] of Object.entries(c.fx || {})) for (const r of v?.rows || []) if (r?.what === 'note' && r.note && MOMENTS.includes(r.when)) out.push({ id: `fx|${src}|${fold(r.note).slice(0, 40)}`, text: r.note, when: r.when, link: String(src).replace(/^[^:]*:\s*/, ''), auto: true, fx: true });
  // A mode's own reminders (Rage: "ends unless you attacked"), at their moment, only while the mode is on.
  { const modes = (() => { try { return actionPrefs(c).modes || {}; } catch { return {}; } })();
    for (const k of c.play?.activeModes || []) { const m = modes[k]; for (const [w, t] of Object.entries(m?.remind || {})) if (t && MOMENTS.includes(w)) out.push({ id: `mode|${k}|${w}`, text: `${m.label || k}: ${t}`, when: w, auto: true, mode: k }); } }
  if (conc && lib) {
    const e = lib.find?.('spell', conc);
    const mine = new Set(own.filter((r) => fold(r.link || '') === fold(conc)).map((r) => fold(r.text)));
    for (const h of hintsFrom(e?.text)) if (!mine.has(fold(h.text))) out.push({ ...h, link: conc, auto: true, until: 'conc' });
  }
  return out;
}
/** Those for one moment ('turn', 'short', …), and for 'cast' only the linked spell's. */
export const remindersAt = (c, lib, when, name = null) => activeReminders(c, lib).filter((r) => r.when === when && (when !== 'cast' || fold(r.link || '') === fold(name || '')));

const withList = (c, f) => { const next = JSON.parse(JSON.stringify(c)); next.reminders = f([...(next.reminders || [])]); next.stamps = { ...(next.stamps || {}), reminders: new Date().toISOString() }; return { character: next, events: [] }; };
export const addReminder = (c, r) => withList(c, (l) => [...l, { id: newId(), text: String(r.text || '').trim(), when: r.when || 'turn', ...(r.link ? { link: r.link } : {}), ...(r.until ? { until: r.until } : {}) }]);
export const updateReminder = (c, id, r) => withList(c, (l) => l.map((x) => (x.id === id ? { id, text: String(r.text || '').trim(), when: r.when || 'turn', ...(r.link ? { link: r.link } : {}), ...(r.until ? { until: r.until } : {}) } : x)));
export const removeReminder = (c, id) => withList(c, (l) => l.filter((x) => x.id !== id));
/** End battle drops the ones set to last the battle. */
export const endBattleReminders = (c) => ((c.reminders || []).some((r) => r.until === 'battle') ? withList(c, (l) => l.filter((r) => r.until !== 'battle')).character : c);

// What the sheet can't settle about an item by itself, shown as a ⚠ on the item so the player or the DM can put it
// right. Only what genuinely needs a person: a choice still to make, a roll still to set, a rule the sheet can't time,
// or a spell the database doesn't have. Everything the sheet can read, it does (charges, build-up charges, once-a-dawn
// properties, paired weapons, magic ammunition), so those aren't flagged.
import { fold } from './text.js';

const sentence = (t, re) => { const m = String(t || '').split(/(?<=\.)\s+|\n/).find((x) => re.test(x)); return m ? m.trim() : ''; };

/** The flags for one carried item: [{ text, fix }], fix saying what to do. r is resolveItem's reading of it. */
export function itemFlags(c, lib, it, r) {
  const out = [], m = r?.magic, t = m?.text || '';
  if (!m || it.custom) return out;
  const tr = it.chargesKey ? (c.trackers || []).find((x) => x.key === it.chargesKey) : null;
  // A choice of base weapon or armour ("Weapon (any sword)") not made yet. Ammunition not set fits any weapon that
  // fires it, so there's nothing wrong there.
  if (m.baseChoices && !it.base && !m.isAmmo) out.push({ text: `Which ${m.baseChoices.kind === 'armor' ? 'armour' : 'weapon'} it is (${m.baseChoices.rule}) isn't set, so its numbers can't be worked out.`, fix: 'Edit → Works as' });
  // "+1, +2, or +3" with no bonus picked.
  if (/\+1,\s*\+2,?\s*or\s*\+3/i.test(it.name) && !(+it.bonus > 0)) out.push({ text: 'Which bonus it has (+1, +2 or +3) isn\'t set.', fix: 'Edit → Magic bonus' });
  // Starting charges still to roll ("has 1d3 charges when found").
  if (tr?.roll) out.push({ text: `Its starting charges (${tr.roll}) haven't been rolled yet.`, fix: 'Roll them and set the tracker' });
  // Charges back in a way the sheet can't time (a coin flip, after 7 days, a spell cast on it).
  if (m.charges && !m.charges.buildUp && !m.charges.regain && /\bregains?\b/i.test(t)) {
    out.push({ text: `It gets charges back in a way the sheet can't time: “${sentence(t, /\bregains?\b/i)}”`, fix: 'Set the tracker by hand when it does' });
  }
  // Build-up charges lost after a while or on an event, not on a rest (Timber: "after 1 minute").
  if (m.charges?.buildUp && !m.charges.emptyOn) {
    const lose = sentence(t, /^(?![^.]*\bexpend)(?:[^.]*\b(?:loses?|lost|vanish|disappear|fade)\w*\b[^.]*\bcharges?\b|[^.]*\bcharges?\b[^.]*\b(?:are lost|vanish|disappear|fade))/i);
    if (lose) out.push({ text: `It loses its charges in a way the sheet can't time: “${lose}”`, fix: 'Take them off the tracker when it happens' });
  }
  // Spells it casts that aren't in the database.
  const named = [...String(t).replace(/’/g, "'").matchAll(/\bcast (?:the |either )?([A-Z][A-Za-z' ]+?) spell\b/g)].flatMap((x) => x[1].split(/\s+or\s+|,\s*/)).map((x) => x.trim()).filter(Boolean);
  const missing = [...new Set(named)].filter((n) => !lib.find('spell', n) && !lib.find('spell', n.replace(/'/g, '’')));
  if (missing.length) out.push({ text: `${missing.join(', ')} ${missing.length > 1 ? 'aren\'t' : 'isn\'t'} in the database, so ${missing.length > 1 ? 'they' : 'it'} can't be added to your spells.`, fix: 'Ask your DM to add it to the database' });
  return out;
}

/** Every carried item's flags, by item id. */
export function inventoryFlags(c, lib, resolve) {
  const out = {};
  for (const it of c.inventory || []) { const f = itemFlags(c, lib, it, resolve(it)); if (f.length) out[it.id] = f; }
  return out;
}

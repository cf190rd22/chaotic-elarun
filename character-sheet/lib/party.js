/* The party inventory, as the old sheet's Group items: one list for the whole party, each item with who
   has it (and how many). Kept on every device and synced as one file (party.json) beside the characters.
   Two devices can change it while apart: items are put together one by one, the newer change winning,
   and a removed item is kept as a marker so it doesn't come back from the other device. */
export const PARTY_FORMAT = 'elarun-party-inventory';

const newId = () => 'pi-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const now = () => new Date().toISOString();
const clone = (o) => JSON.parse(JSON.stringify(o));

export const emptyParty = () => ({ format: PARTY_FORMAT, items: [] });
export const liveItems = (p) => (p?.items || []).filter((x) => !x.deleted);

/** fields: { name, entry?, rarity?, qty?, notes?, holders? } */
export function addPartyItem(p, fields, by = '') {
  const next = clone(p || emptyParty());
  const it = { id: newId(), name: String(fields.name || 'Item').trim(), qty: Math.max(1, +fields.qty || 1), notes: String(fields.notes || ''), holders: fields.holders || [], at: now(), by };
  for (const k of ['entry', 'rarity', 'desc']) if (fields[k]) it[k] = fields[k];
  next.items.push(it);
  return { party: next, item: it };
}

export function editPartyItem(p, id, patch, by = '') {
  const next = clone(p);
  const it = next.items.find((x) => x.id === id && !x.deleted);
  if (!it) return next;
  Object.assign(it, patch, { at: now(), by });
  if (patch.qty !== undefined) it.qty = Math.max(1, +patch.qty || 1);
  return next;
}

export function removePartyItem(p, id, by = '') {
  const next = clone(p);
  const it = next.items.find((x) => x.id === id);
  if (it) { for (const k of Object.keys(it)) if (!['id'].includes(k)) delete it[k]; Object.assign(it, { deleted: true, at: now(), by }); }
  return next;
}

/** Who has it: holder { id (a character's id, or null for anyone else), name }, qty 0 takes them off. */
export function setHolder(p, itemId, holder, qty, by = '') {
  const next = clone(p);
  const it = next.items.find((x) => x.id === itemId && !x.deleted);
  if (!it) return next;
  const same = (h) => (holder.id ? h.id === holder.id : !h.id && h.name.toLowerCase() === String(holder.name).toLowerCase());
  it.holders = (it.holders || []).filter((h) => !same(h));
  if (+qty > 0) it.holders.push({ id: holder.id || null, name: holder.name, qty: +qty });
  it.at = now(); it.by = by;
  return next;
}

/** Take some out (into a character's own items): fewer left, gone at none. The holder entry for the taker goes too. */
export function takeOut(p, itemId, qty, takerId = null, by = '') {
  const it = (p.items || []).find((x) => x.id === itemId && !x.deleted);
  if (!it) return p;
  const n = Math.max(1, Math.min(it.qty, +qty || 1));
  if (n >= it.qty) return removePartyItem(p, itemId, by);
  const next = editPartyItem(p, itemId, { qty: it.qty - n }, by);
  if (takerId) { const x = next.items.find((y) => y.id === itemId); x.holders = (x.holders || []).filter((h) => h.id !== takerId); }
  return next;
}

/** Two copies put together: every item from both, the newer change of each. */
export function mergeParty(a, b) {
  const map = new Map();
  for (const it of [...(a?.items || []), ...(b?.items || [])]) {
    const cur = map.get(it.id);
    if (!cur || String(it.at || '') > String(cur.at || '')) map.set(it.id, it);
  }
  return { format: PARTY_FORMAT, items: [...map.values()] };
}

/** Same content (to skip writing when nothing changed). */
export const sameParty = (a, b) => JSON.stringify([...(a?.items || [])].sort((x, y) => x.id.localeCompare(y.id))) === JSON.stringify([...(b?.items || [])].sort((x, y) => x.id.localeCompare(y.id)));

/** Who has what: [{ holder: { id, name }, items: [{ item, qty }] }], plus items nobody has been put down for. */
export function byHolder(p, nameOf = (h) => h.name) {
  const groups = new Map(), nobody = [];
  for (const it of liveItems(p)) {
    if (!(it.holders || []).length) { nobody.push(it); continue; }
    for (const h of it.holders) {
      const k = h.id || 'n:' + h.name.toLowerCase();
      if (!groups.has(k)) groups.set(k, { holder: { id: h.id, name: nameOf(h) }, items: [] });
      groups.get(k).items.push({ item: it, qty: h.qty });
    }
  }
  return { groups: [...groups.values()].sort((x, y) => x.holder.name.localeCompare(y.holder.name)), nobody };
}

/** A short code for a character, from its id: the same on every device, kept when the name changes. */
export function charCode(id) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let h = 0x811c9dc5, h2 = 0x01000193;
  for (const ch of String(id)) { h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; h2 = Math.imul(h2 + ch.charCodeAt(0), 2246822507) >>> 0; }
  let out = '';
  for (let i = 0; i < 6; i++) { const v = i < 3 ? (h >>> (i * 5)) : (h2 >>> ((i - 3) * 5)); out += A[v & 31]; }
  return out.slice(0, 3) + '-' + out.slice(3);
}

/* The party inventory, as the old sheet's Group items: one list for the whole party, each item with who
   has it (and how many). Kept on every device and synced as one file (party.json) beside the characters.
   Two devices can change it while apart: items are put together one by one, the newer change winning,
   and a removed item is kept as a marker so it doesn't come back from the other device. */
export const PARTY_FORMAT = 'elarun-party-inventory';

const newId = () => 'pi-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const now = () => new Date().toISOString();
const clone = (o) => JSON.parse(JSON.stringify(o));
const hKey = (h) => (h.id ? 'c:' + h.id : 'n:' + String(h.name || '').toLowerCase());
/*
 * Safe when several players change it at once, each part merging on its own:
 *   details (name, notes…): the newer edit wins (at);
 *   who holds it: per person, the newer change for that person wins (holder.at), so two players' own changes both stay;
 *   how many: a starting count (qtyBase, set at qtyAt) less every take since (takes: { id: { n, by, at } }), the takes
 *   gathered from every copy, so two players taking at once both count instead of one overwriting the other;
 *   removed: sticks.
 * Taken more than there were (both took the last one while apart) shows as a clash for the party to sort out.
 */
function norm(it) {
  if (!it || it.deleted) return it;
  const x = { ...it };
  if (x.qtyBase === undefined) { x.qtyBase = Math.max(1, +x.qty || 1); x.qtyAt = x.at || ''; }
  x.takes = { ...(x.takes || {}) };
  x.holders = (x.holders || []).map((h) => ({ ...h, at: h.at || x.at || '' }));
  return x;
}
const takenSince = (it) => Object.values(it.takes || {}).filter((t) => String(t.at || '') > String(it.qtyAt || '')).reduce((n, t) => n + (+t.n || 0), 0);
/** How many are left: the count less what's been taken since it was set. */
export const qtyLeft = (it) => { const x = norm(it); return x.qtyBase - takenSince(x); };
/** The stored item brought up to date: qty as it stands, holders who hold none left out. */
function view(it) { const x = norm(it); return { ...x, qty: qtyLeft(x), holders: x.holders.filter((h) => +h.qty > 0) }; }

export const emptyParty = () => ({ format: PARTY_FORMAT, items: [] });
export const liveItems = (p) => (p?.items || []).filter((x) => !x.deleted).map(view).filter((x) => x.qty > 0);

/** fields: { name, entry?, rarity?, qty?, notes?, holders? } */
export function addPartyItem(p, fields, by = '') {
  const next = clone(p || emptyParty());
  const at = now(), q = Math.max(1, +fields.qty || 1);
  const it = { id: newId(), name: String(fields.name || 'Item').trim(), qty: q, qtyBase: q, qtyAt: at, takes: {}, notes: String(fields.notes || ''), holders: (fields.holders || []).map((h) => ({ ...h, at })), at, by };
  for (const k of ['entry', 'rarity', 'desc']) if (fields[k]) it[k] = fields[k];
  next.items.push(it);
  return { party: next, item: it };
}
const edit = (p, id, f) => { const next = clone(p); const i = next.items.findIndex((x) => x.id === id && !x.deleted); if (i < 0) return next; next.items[i] = norm(next.items[i]); f(next.items[i]); next.items[i].qty = qtyLeft(next.items[i]); return next; };

export function editPartyItem(p, id, patch, by = '') {
  return edit(p, id, (it) => {
    const t = now(), { qty, ...rest } = patch;
    Object.assign(it, rest, { at: t, by });
    // A new count, set by hand: counted from now (takes before it are already in it).
    if (qty !== undefined) { it.qtyBase = Math.max(1, +qty || 1); it.qtyAt = t; }
  });
}

export function removePartyItem(p, id, by = '') {
  const next = clone(p);
  const it = next.items.find((x) => x.id === id);
  if (it) { for (const k of Object.keys(it)) if (!['id'].includes(k)) delete it[k]; Object.assign(it, { deleted: true, at: now(), by }); }
  return next;
}

/** Who has it: holder { id (a character's id, or null for anyone else), name }, qty 0 takes them off. */
export function setHolder(p, itemId, holder, qty, by = '') {
  return edit(p, itemId, (it) => {
    const k = hKey(holder), t = now();
    it.holders = it.holders.filter((h) => hKey(h) !== k);
    // Kept at 0 too, so taking someone off isn't undone by an older copy that still has them.
    it.holders.push({ id: holder.id || null, name: holder.name, qty: Math.max(0, +qty || 0), at: t, by });
  });
}

/** Take some out (into a character's own items): one take, counted on every copy; the taker's holder entry goes to 0. */
export function takeOut(p, itemId, qty, takerId = null, by = '') {
  const cur = (p.items || []).find((x) => x.id === itemId && !x.deleted);
  if (!cur) return p;
  const n = Math.max(1, Math.min(qtyLeft(cur), +qty || 1));
  return edit(p, itemId, (it) => {
    const t = now();
    it.takes[newId()] = { n, by, at: t };
    if (takerId) { const h = it.holders.find((x) => x.id === takerId); if (h) Object.assign(h, { qty: 0, at: t }); }
  });
}

/** Can this be taken? { ok, left, msg }: none left means someone got there first. */
export function canTake(p, itemId, qty = 1) {
  const raw = (p?.items || []).find((x) => x.id === itemId);
  if (!raw || raw.deleted) return { ok: false, left: 0, msg: `It's gone from the party inventory${raw?.by ? ` (${raw.by} removed it)` : ''}.` };
  const left = qtyLeft(raw), last = Object.values(norm(raw).takes).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  if (left <= 0) return { ok: false, left, msg: `Already taken${last?.by ? ` by ${last.by}` : ''}.` };
  if (left < qty) return { ok: false, left, msg: `Only ${left} left now${last?.by ? ` (${last.by} took some)` : ''}.` };
  return { ok: true, left };
}

/** Taken more than there were (two players took the last one while apart): [{ item, over, takers }]. */
export function clashes(p) {
  return (p?.items || []).filter((x) => !x.deleted).map(norm).filter((x) => qtyLeft(x) < 0)
    .map((x) => ({ item: x, over: -qtyLeft(x), takers: [...new Set(Object.values(x.takes).filter((t) => String(t.at) > String(x.qtyAt)).map((t) => t.by).filter(Boolean))] }));
}
/** A clash sorted: the count set to none left, from now. */
export const settleClash = (p, id, by = '') => edit(p, id, (it) => { it.qtyBase = 0; it.qtyAt = now(); it.at = it.qtyAt; it.by = by; });

/** Two copies put together, part by part (see above). The same result whichever way round. */
export function mergeParty(a, b) {
  const map = new Map();
  for (const raw of [...(a?.items || []), ...(b?.items || [])]) {
    const it = norm(raw), cur = map.get(it.id);
    if (!cur) { map.set(it.id, it); continue; }
    if (cur.deleted || it.deleted) { const d = [cur, it].filter((x) => x.deleted).sort((x, y) => String(x.at).localeCompare(String(y.at)))[0]; map.set(it.id, d); continue; }
    const newer = String(it.at || '') > String(cur.at || '') ? it : cur;
    const q = String(it.qtyAt || '') > String(cur.qtyAt || '') ? it : cur;
    const hs = new Map();
    for (const h of [...cur.holders, ...it.holders]) { const k = hKey(h), o = hs.get(k); if (!o || String(h.at || '') > String(o.at || '')) hs.set(k, h); }
    const m = { ...newer, qtyBase: q.qtyBase, qtyAt: q.qtyAt, takes: { ...cur.takes, ...it.takes }, holders: [...hs.values()] };
    map.set(it.id, m);
  }
  return canon({ format: PARTY_FORMAT, items: [...map.values()] });
}
/** One order for everything, so two equal copies write the same file. */
function canon(p) {
  return { format: PARTY_FORMAT, items: [...p.items].sort((x, y) => x.id.localeCompare(y.id)).map((it) => {
    if (it.deleted) return it;
    const x = { ...it, holders: [...it.holders].sort((a, b) => hKey(a).localeCompare(hKey(b))), takes: Object.fromEntries(Object.entries(it.takes || {}).sort(([a], [b]) => a.localeCompare(b))) };
    x.qty = qtyLeft(x);
    return Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)));
  }) };
}

/** Same content (to skip writing when nothing changed). */
export const sameParty = (a, b) => JSON.stringify(canon(mergeParty(a, emptyParty())).items) === JSON.stringify(canon(mergeParty(b, emptyParty())).items);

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

/* A player's inbox: one file per character in the repository (library/<id>.json), written by the DM and
   read by that player's sheet. It holds the library entries meant for that player only (homebrew, extra
   books, stat blocks) and the DM's sends: items, gold and notes. The repository is public, so the file is
   compressed and encrypted with the party password, like the shared library.
   Each send has an id; a character remembers the ids it has taken (inboxDone), and that list syncs with
   the character, so a send arrives once, on whichever device is online first. */
import { fold } from './text.js';
import { encryptBytes, decryptBytes, b64, unb64, NO_LOCK } from './secret.js';
import { addItem, addGold } from './inventory.js';
import { mergeLibrary, EXPORT_FORMAT } from './export.js';

export const INBOX_FORMAT = 'elarun-player-inbox';
const KEEP = 50;   // sends kept in the file; older ones have long been taken

async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }

export const emptyInbox = () => ({ format: INBOX_FORMAT, library: null, libraryAt: null, messages: [] });

/** The inbox -> the file's text. Only the format, date and counts are readable without the password. */
export async function packInbox(inbox, password) {
  const plain = new TextEncoder().encode(JSON.stringify({ ...inbox, format: INBOX_FORMAT }));
  const gz = await pipe(plain, new CompressionStream('gzip'));
  const head = { format: INBOX_FORMAT, v: 1, gzip: true, at: new Date().toISOString(), messages: (inbox.messages || []).length };
  // A private repository: not locked, so no password is needed to open it.
  if (password === NO_LOCK) return JSON.stringify({ ...head, plain: b64(gz) });
  return JSON.stringify({ ...head, box: await encryptBytes(gz, password) });
}

/** The file's text -> the inbox, or null when the password is wrong (or missing). An old unencrypted
    library file (from Export for a player) is read as an inbox with that library and no sends. */
/** True when the file needs no password (written for a private repository). */
export function isUnlocked(text) { try { return !!JSON.parse(text).plain; } catch { return false; } }

export async function unpackInbox(text, password) {
  const f = JSON.parse(text);
  if (f.format === EXPORT_FORMAT) return { ...emptyInbox(), library: f.library || null, libraryAt: f.exportedAt || null, old: true };
  if (f.format !== INBOX_FORMAT || !(f.box || f.plain)) throw new Error('Not a player inbox file');
  if (!f.plain && (!password || password === NO_LOCK)) return null;
  const bytes = f.plain ? unb64(f.plain) : await decryptBytes(f.box, password);
  if (!bytes) return null;
  const j = JSON.parse(new TextDecoder().decode(f.gzip ? await pipe(bytes, new DecompressionStream('gzip')) : bytes));
  return { ...emptyInbox(), ...j, messages: j.messages || [] };
}

const newId = () => 'g-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** A send: { note, items: [{ name, entry?, qty, notes? }], gp, entries: [library entries] }. Newest last. */
export function addMessage(inbox, { note = '', items = [], gp = 0, entries = [], from = '' } = {}) {
  // Library entries go into the player's library part (once, however many sends), the send just names them.
  const msg = { id: newId(), at: new Date().toISOString(), from, note: String(note || '').trim(), items: items.filter((x) => x && x.name).map((x) => ({ ...x, qty: Math.max(1, +x.qty || 1) })), gp: +gp || 0,
    entryCount: entries.length, entryNames: entries.slice(0, 20).map((e) => e.name) };
  const base = entries.length ? addLibrary(inbox, entries) : inbox;
  return { inbox: { ...base, messages: [...(base.messages || []), msg].slice(-KEEP) }, message: msg };
}

/** Library entries added to the player's library part (same entry: the newer copy). */
export function addLibrary(inbox, entries, at = new Date().toISOString()) {
  return { ...inbox, library: { entries: mergeLibrary(inbox.library?.entries, entries) }, libraryAt: at };
}

/** The player's library for this character, replaced by the DM's newer one. */
export function setInboxLibrary(inbox, library, at = new Date().toISOString()) { return { ...inbox, library, libraryAt: at }; }

/**
 * The sends this character hasn't taken yet, applied: items into the inventory, gold into the purse.
 * Returns { character, applied: [messages], entries: [library entries they bring] }.
 */
export function takeMessages(c, lib, inbox) {
  const done = new Set(c.inboxDone || []);
  const todo = (inbox.messages || []).filter((m) => !done.has(m.id));
  if (!todo.length) return { character: c, applied: [], entries: [] };
  let next = c;
  const entries = [];
  const granted = new Set(c.dmAllowed || []);
  for (const m of todo) {
    entries.push(...(m.entries || []));   // older sends carried their entries themselves
    // What the DM sent by name (a spell, feat, species…): allowed for this character even if its book isn't on their list.
    // A whole book is more than the 20 names a send keeps: that's for the DM's book list, not one-offs.
    if ((m.entryCount || 0) <= 20) for (const n of [...(m.entryNames || []), ...(m.entries || []).map((e) => e.name)]) if (n) granted.add(fold(String(n)).trim());
    for (const it of m.items || []) next = addItem(next, lib, { name: it.name, qty: it.qty, ...(it.entry ? { entry: it.entry } : {}), ...(it.notes ? { notes: it.notes } : {}), from: 'DM' }).character;
    if (m.gp) next = addGold(next, m.gp).character;
    done.add(m.id);
  }
  // Only ids still in the file are worth remembering.
  const live = new Set((inbox.messages || []).map((m) => m.id));
  next = { ...next, inboxDone: [...done].filter((id) => live.has(id)), ...(granted.size ? { dmAllowed: [...granted] } : {}) };
  return { character: next, applied: todo, entries };
}

export { mergeLibrary };

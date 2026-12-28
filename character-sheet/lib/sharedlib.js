/* The shared library: the DM's player-facing database entries in one encrypted file in the GitHub
   repository, so every player's sheet picks up the DM's changes by itself and searches it offline.
   The repository is public, so the file is compressed (gzip) and encrypted (AES-GCM, key from the
   party password by PBKDF2) before it is written; without the password it is unreadable. */
import { encryptBytes, decryptBytes, b64, unb64, NO_LOCK } from './secret.js';

export const SHARED_FORMAT = 'elarun-shared-library';
export const sharedPath = (folder) => `${folder || 'sheet-data'}/library.enc.json`;

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
const gzip = (b) => pipe(b, new CompressionStream('gzip'));
const gunzip = (b) => pipe(b, new DecompressionStream('gzip'));

/** entries -> the file's text. Only the entry count and date are readable without the password. */
export async function packLibrary(entries, password, exportedAt = new Date().toISOString(), rulings = null) {
  const plain = new TextEncoder().encode(JSON.stringify({ format: SHARED_FORMAT, exportedAt, entries, ...(rulings ? { rulings } : {}) }));
  const gz = await gzip(plain), head = { format: SHARED_FORMAT, v: 1, gzip: true, exportedAt, count: entries.length };
  if (password === NO_LOCK) return JSON.stringify({ ...head, plain: b64(gz) });   // private repository: not locked
  return JSON.stringify({ ...head, box: await encryptBytes(gz, password) });
}

/** The file's text -> { entries, exportedAt }, or null when the password is wrong. Throws if it isn't one. */
export async function unpackLibrary(text, password) {
  const f = JSON.parse(text);
  if (f.format !== SHARED_FORMAT || !(f.box || f.plain)) throw new Error('Not a shared library file');
  if (!f.plain && (!password || password === NO_LOCK)) return null;
  const bytes = f.plain ? unb64(f.plain) : await decryptBytes(f.box, password);
  if (!bytes) return null;
  const j = JSON.parse(new TextDecoder().decode(f.gzip ? await gunzip(bytes) : bytes));
  return { entries: j.entries || [], exportedAt: j.exportedAt || f.exportedAt || null, rulings: j.rulings || null };
}

/** Just the readable header: { exportedAt, count }. */
export function libraryHeader(text) {
  try { const f = JSON.parse(text); return f.format === SHARED_FORMAT ? { exportedAt: f.exportedAt, count: f.count } : null; } catch { return null; }
}

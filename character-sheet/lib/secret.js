/* Encrypting the player GitHub token with a password, so a DM's file can carry it and the player only
   types the password. PBKDF2 (SHA-256, 600,000 rounds) and AES-GCM from the browser's Web Crypto.
   The encrypted token only ever travels in the file the DM hands over; it is never pushed to GitHub. */
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => { let out = ''; for (let i = 0; i < u8.length; i += 0x8000) out += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(out); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export { b64, unb64 };
/** Passed in place of a password when the repository is private: GitHub's own access protects the file, so it isn't locked. */
export const NO_LOCK = '\u0000no-lock';
const ROUNDS = 600000;

async function keyFor(password, salt, rounds, use) {
  const mat = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' }, mat, { name: 'AES-GCM', length: 256 }, false, [use]);
}

export async function encryptText(text, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(password, salt, ROUNDS, 'encrypt');
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text)));
  return { v: 1, kdf: 'PBKDF2-SHA256', rounds: ROUNDS, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

/** The text, or null when the password is wrong. */
export async function decryptText(box, password) {
  try {
    const key = await keyFor(password, unb64(box.salt), box.rounds || ROUNDS, 'decrypt');
    return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)));
  } catch { return null; }
}

/** Bytes in, the same box out (for big payloads such as the shared library). */
export async function encryptBytes(bytes, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(password, salt, ROUNDS, 'encrypt');
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  return { v: 1, kdf: 'PBKDF2-SHA256', rounds: ROUNDS, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
/** The bytes, or null when the password is wrong. */
export async function decryptBytes(box, password) {
  try {
    const key = await keyFor(password, unb64(box.salt), box.rounds || ROUNDS, 'decrypt');
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)));
  } catch { return null; }
}

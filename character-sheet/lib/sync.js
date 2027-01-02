/* GitHub sync: each character is one JSON file in a GitHub repository, so a player can move between
   devices, the DM sees live state, and the DM's changes reach the player. Works through GitHub's
   REST API with a token kept only on the device. Every device still saves locally first; sync is
   on top, so the sheet works with no signal and catches up when it's back.

   Files, under the chosen folder (default "sheet-data"):
     characters/<id>.json   the character (no tokens, no old-sheet record, no DM export settings)
     library/<id>.json      that player's inbox: library entries and the DM's sends (items, gold, notes), encrypted (lib/inbox.js)
   GitHub keeps every version, which the History screen can show and restore. */
import { playerCopy } from './export.js';

export const SYNC_FORMAT = 'elarun-character-sync';
/** Fields kept on one device and never sent: the old-sheet record and the DM's export settings. */
const LOCAL_ONLY = ['legacy', 'dmExport'];

const utf8ToB64 = (s) => { const u = new TextEncoder().encode(s); let out = ''; for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(out); };
const b64ToUtf8 = (b) => new TextDecoder().decode(Uint8Array.from(atob(String(b).replace(/\s+/g, '')), (c) => c.charCodeAt(0)));

export class SyncError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

/** A small client for one repository. cfg: { owner, repo, branch, token }. */
export function github(cfg, fetchImpl = globalThis.fetch) {
  const base = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}) };
  const call = async (url, init = {}) => {
    let r;
    try { r = await fetchImpl(url, { cache: 'no-store', ...init, headers: { ...headers, ...(init.headers || {}) } }); } catch (e) { throw new SyncError('No connection to GitHub', 0); }
    if (r.status === 404) return null;
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const why = r.status === 401 ? 'GitHub didn’t accept the token' : r.status === 403 ? (/rate limit/i.test(j.message || '') ? 'GitHub rate limit reached; trying again later' : 'The token isn’t allowed to do this (it needs Contents read and write on this repository)')
        : r.status === 409 || r.status === 422 ? 'conflict' : j.message || `GitHub error ${r.status}`;
      throw new SyncError(why, r.status);
    }
    return r.json();
  };
  const path = (p) => p.split('/').map(encodeURIComponent).join('/');
  const noWrite = () => cfg.branch
    ? `GitHub wouldn’t save to the branch “${cfg.branch}” of ${cfg.owner}/${cfg.repo}. Check that branch exists (or leave Branch blank), and that the token has been given this repository.`
    : `GitHub wouldn’t save to ${cfg.owner}/${cfg.repo}: the token hasn’t been given this repository. On GitHub, edit the token: Repository access → Only select repositories → add ${cfg.repo}, with Contents: Read and write.`;
  const ref = cfg.branch ? `?ref=${encodeURIComponent(cfg.branch)}` : '';
  return {
    /** { sha, text } or null if the file isn't there. Big files (over 1 MB) are read as a blob. */
    async read(p, at = null) {
      const j = await call(`${base}/contents/${path(p)}${at ? `?ref=${encodeURIComponent(at)}` : ref}`);
      if (!j) return null;
      if (Array.isArray(j)) throw new SyncError(`${p} is a folder`, 400);
      if (j.content && j.encoding === 'base64') return { sha: j.sha, text: b64ToUtf8(j.content) };
      const blob = await call(`${base}/git/blobs/${j.sha}`);
      if (!blob) throw new SyncError(`${p} couldn’t be read (the token may not have been given this repository)`, 404);
      return { sha: j.sha, text: b64ToUtf8(blob.content) };
    },
    /** A file as it was, by its version id (the sha a sync remembered): the text, or null. */
    async blob(sha) { const j = await call(`${base}/git/blobs/${sha}`); return j && j.content ? b64ToUtf8(j.content) : null; },
    /** Just the file's version id (cheap check for changes), or null. */
    // Read from the folder's listing: asking for the file itself would download it whole (up to 1 MB).
    async sha(p) {
      const i = p.lastIndexOf('/'), name = p.slice(i + 1);
      const j = await call(`${base}/contents/${path(p.slice(0, Math.max(0, i)))}${ref}`);
      const f = Array.isArray(j) ? j.find((x) => x.name === name && x.type !== 'dir') : null;
      return f ? f.sha : null;
    },
    /** Write a file; sha is the version being replaced (null for a new file). Returns the new sha. */
    async write(p, text, sha, message) {
      if (cfg.token && text.includes(cfg.token)) throw new SyncError('Refused: the GitHub token appeared in the data being saved', 400);
      const body = { message, content: utf8ToB64(text), ...(sha ? { sha } : {}), ...(cfg.branch ? { branch: cfg.branch } : {}) };
      const j = await call(`${base}/contents/${path(p)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      // GitHub answers "not found" when a fine-grained token wasn't given this repository (a public one still reads),
      // or the branch isn't there.
      if (!j) throw new SyncError(noWrite(), 404);
      return j.content.sha;
    },
    /** Delete a file (sha: the version being deleted). False if it was already gone. */
    async remove(p, sha, message) {
      const j = await call(`${base}/contents/${path(p)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, sha, ...(cfg.branch ? { branch: cfg.branch } : {}) }) });
      return !!j;
    },
    /** Files in a folder: [{ name, path, sha }]. */
    async list(p) { const j = await call(`${base}/contents/${path(p)}${ref}`); return Array.isArray(j) ? j.filter((x) => x.type === 'file').map((x) => ({ name: x.name, path: x.path, sha: x.sha })) : []; },
    /** Earlier versions of a file, newest first: [{ sha, date, message }]. */
    async history(p, n = 20) {
      const j = await call(`${base}/commits?path=${encodeURIComponent(p)}&per_page=${n}${cfg.branch ? `&sha=${encodeURIComponent(cfg.branch)}` : ''}`);
      return (j || []).map((x) => ({ sha: x.sha, date: x.commit?.committer?.date || x.commit?.author?.date, message: x.commit?.message || '' }));
    },
    /** Can this token read the repository, and write to it? */
    /** Can this token reach the repository and save to it? With a folder, a tiny file is saved there to prove it:
        GitHub's own answer about permissions is the account's, not a fine-grained token's. */
    async check(folder = '') {
      const j = await call(base);
      if (!j) throw new SyncError('Repository not found (or the token can’t see it)', 404);
      if (cfg.branch && !(await call(`${base}/branches/${encodeURIComponent(cfg.branch)}`))) throw new SyncError(`There is no branch “${cfg.branch}” in ${cfg.owner}/${cfg.repo}. Leave Branch blank to use ${j.default_branch}.`, 404);
      let canWrite = !!(j.permissions && (j.permissions.push || j.permissions.admin));
      if (canWrite && folder) {
        const p = `${folder}/sync-check.txt`;
        try { await this.write(p, 'The sheet saves this file when its sync settings are checked.\n', await this.sha(p), 'Sync check'); }
        catch (e) { if (e.status === 403 || e.status === 404) canWrite = false; else throw e; }
      }
      return { private: !!j.private, canWrite, defaultBranch: j.default_branch };
    },
  };
}

export const charPath = (folder, id) => `${folder || 'sheet-data'}/characters/${String(id).replace(/[^A-Za-z0-9_-]+/g, '-')}.json`;
export const libPath = (folder, id) => `${folder || 'sheet-data'}/library/${String(id).replace(/[^A-Za-z0-9_-]+/g, '-')}.json`;

/** What goes in a character's file: the character without device-only fields or anything token-like. */
export function syncFile(c, device = '', summary = null) {
  return JSON.stringify({ format: SYNC_FORMAT, version: 1, savedAt: c.savedAt || new Date().toISOString(), device, ...(summary ? { summary } : {}), character: playerCopy(c) });
}
/** A short fingerprint of what would be sent (without the saved time), to skip sends that change nothing. */
export function contentHash(c) {
  const { savedAt, ...rest } = playerCopy(c);
  const t = JSON.stringify(rest);
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + ':' + t.length;
}
export function readSyncFile(text) {
  const j = JSON.parse(text);
  if (j.format !== SYNC_FORMAT || !j.character) throw new SyncError('Not a character sync file', 400);
  return j;
}

/**
 * Put a character from GitHub together with this device's.
 * state: { sha, savedAt } from the last sync (what GitHub had, and this device's savedAt then).
 * Returns { action: 'none' | 'push' | 'take' | 'merge', character, notes }.
 * - only this device changed: push it;
 * - only GitHub changed: take GitHub's, keeping this device's old-sheet record and DM settings;
 * - both changed: play state (HP, slots, uses, conditions…) field by field, whichever changed last;
 *   everything else from whichever was saved last. The other version stays in History.
 */
export function reconcile(local, remote, remoteSha, state = {}, base = null) {
  // Equality, not order: device clocks needn't agree. A device that never synced and holds the very
  // same save as GitHub counts as unchanged.
  const known = state.savedAt || (remote && remote.savedAt);
  const localChanged = !known || !local || local.savedAt !== known;
  const remoteChanged = !!remote && remoteSha !== state.sha;
  const keep = (c) => { const out = { ...c }; for (const k of LOCAL_ONLY) if (local && local[k] !== undefined) out[k] = local[k]; return out; };
  if (!remote) return { action: local ? 'push' : 'none', character: local, notes: [] };
  if (!local) return { action: 'take', character: remote.character, notes: [] };
  if (!remoteChanged) return { action: localChanged ? 'push' : 'none', character: local, notes: [] };
  if (!localChanged) return { action: 'take', character: keep(remote.character), notes: [] };
  // Both changed.
  const r = remote.character, remoteNewer = (remote.savedAt || '') > (local.savedAt || '');
  const out = keep(remoteNewer ? r : local), other = remoteNewer ? local : r;
  out.play = { ...(out.play || {}) };
  out.stamps = { ...(out.stamps || {}) };
  const notes = [];
  for (const [k, t] of Object.entries(other.stamps || {})) {
    if (out.stamps[k] && t <= out.stamps[k]) continue;
    if (TOP_LEVEL_PLAY.includes(k)) { if (other[k] !== undefined) out[k] = other[k]; }
    else if (k in (other.play || {})) out.play[k] = other.play[k];
    else continue;
    out.stamps[k] = t; notes.push(k);
  }
  // Items, coins and notes: both sides' changes kept, measured against the version both started from (base).
  // Without it (an older sync), only the sends taken are combined, and the rest is as above.
  mergeParts(out, local, r, base, remoteNewer, notes);
  out.savedAt = new Date().toISOString();
  return { action: 'merge', character: out, notes, newerFrom: remoteNewer ? 'github' : 'device' };
}
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Three-way choice: the side that changed from base wins; both changed: the newer save's. */
const pick3 = (b, l, r, remoteNewer) => (same(l, b) ? r : same(r, b) ? l : remoteNewer ? r : l);
/** Inventory, item by item (by id): additions on both sides kept, a removal kept unless the other side changed that item. */
export function mergeItems(base = [], local = [], remote = [], remoteNewer = false) {
  const byId = (xs) => new Map((xs || []).filter((x) => x && x.id).map((x) => [x.id, x]));
  const B = byId(base), L = byId(local), R = byId(remote);
  const out = [];
  const ids = [...L.keys(), ...[...R.keys()].filter((k) => !L.has(k))];
  for (const id of ids) {
    const b = B.get(id), l = L.get(id), r = R.get(id);
    if (l && r) out.push(pick3(b, l, r, remoteNewer));
    else if (l) { if (!b || !same(l, b)) out.push(l); }        // only here: new, or changed here after the other side removed it
    else if (r) { if (!b || !same(r, b)) out.push(r); }
  }
  // Items without an id (very old saves): from the newer side.
  out.push(...((remoteNewer ? remote : local) || []).filter((x) => x && !x.id));
  return out;
}
/** Coins: each side's spending and receiving added together. */
export function mergeCoins(base = {}, local = {}, remote = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(base || {}), ...Object.keys(local || {}), ...Object.keys(remote || {})])) {
    const b = +(base || {})[k] || 0, l = +(local || {})[k] || 0, r = +(remote || {})[k] || 0;
    out[k] = Math.max(0, b + (l - b) + (r - b));
  }
  return out;
}
function mergeParts(out, local, remote, base, remoteNewer, notes) {
  const done = [...new Set([...(local.inboxDone || []), ...(remote.inboxDone || [])])];
  if (done.length) out.inboxDone = done;
  if (!base) return;
  const inv = mergeItems(base.inventory, local.inventory, remote.inventory, remoteNewer);
  if (!same(inv, out.inventory)) { out.inventory = inv; notes.push('inventory'); }
  const coins = mergeCoins(base.currency, local.currency, remote.currency);
  if (!same(coins, out.currency)) { out.currency = coins; notes.push('currency'); }
  const bc = base.custom || {}, lc = local.custom || {}, rc = remote.custom || {};
  out.custom = { ...(out.custom || {}) };
  const n = pick3(bc.notes, lc.notes, rc.notes, remoteNewer);
  if (!same(n, out.custom.notes)) { out.custom.notes = n; notes.push('notes'); }
  const nf = {};
  for (const k of new Set([...Object.keys(bc.notesFor || {}), ...Object.keys(lc.notesFor || {}), ...Object.keys(rc.notesFor || {})])) {
    const v = pick3((bc.notesFor || {})[k], (lc.notesFor || {})[k], (rc.notesFor || {})[k], remoteNewer);
    if (v !== undefined && v !== null && v !== '') nf[k] = v;
  }
  out.custom.notesFor = nf;
}
/** Stamped play fields that live on the character itself rather than under play. */
const TOP_LEVEL_PLAY = ['spells', 'companions', 'reminders', 'fx', 'reviewed', 'ruleReview'];

/**
 * Sync one character with its file on GitHub. st: what was stored after the last sync ({ sha, savedAt }).
 * Returns { action, character, notes, st } where st is what to store now. On a clash (someone else wrote
 * in between) it reads again and retries once.
 */
export async function syncCharacter(gh, folder, local, st = {}, device = '', knownSha, summarise = null) {
  const path = charPath(folder, local.id);
  for (let attempt = 0; ; attempt++) {
    let cur = null, r;
    if (attempt === 0 && st.sha && knownSha === st.sha) {
      // The folder listing says GitHub still has what this device last synced: no need to read it.
      if (st.savedAt && local.savedAt === st.savedAt) return { action: 'none', character: local, notes: [], st };
      // Saved again but nothing that goes to GitHub changed (only this device's own fields, or nothing).
      if (st.hash && contentHash(local) === st.hash) return { action: 'none', character: local, notes: [], st: { ...st, savedAt: local.savedAt } };
      cur = { sha: st.sha }; r = { action: 'push', character: local, notes: [] };
    } else {
      cur = await gh.read(path);
      // Two characters from different players' old sheets with the same old number would share a file: never mix them.
      if (cur && local.importedAs) { let other = null; try { other = readSyncFile(cur.text).character; } catch { other = null; }
        if (other?.importedAs && other.importedAs !== local.importedAs) throw new SyncError(`${local.name} and ${other.name} (another player’s character) would share a file in GitHub. Not synced: tell your DM.`, 409); }
      r = reconcile(local, cur ? readSyncFile(cur.text) : null, cur ? cur.sha : null, st);
      // Both changed: merge again against the version both started from, so items, coins and notes from both stay.
      if (r.action === 'merge' && st.sha && gh.blob) {
        let base = null;
        try { const t = await gh.blob(st.sha); base = t ? readSyncFile(t).character : null; } catch { base = null; }
        if (base) r = reconcile(local, readSyncFile(cur.text), cur.sha, st, base);
      }
      if (r.action === 'none' || r.action === 'take') return { ...r, st: { sha: cur ? cur.sha : null, savedAt: r.character?.savedAt || null, hash: r.character ? contentHash(r.character) : undefined } };
      // Both sides "changed" but the content is the same: nothing to merge or send.
      if (r.action === 'merge' && contentHash(local) === contentHash(JSON.parse(cur.text).character)) {
        const c = { ...readSyncFile(cur.text).character }; for (const k of ['legacy', 'dmExport']) if (local[k] !== undefined) c[k] = local[k];
        return { action: 'take', character: c, notes: [], st: { sha: cur.sha, savedAt: c.savedAt, hash: contentHash(c) } };
      }
    }
    const words = r.action === 'merge' ? 'merged' : 'saved';
    try {
      const sha = await gh.write(path, syncFile(r.character, device, summarise ? summarise(r.character) : null), cur ? cur.sha : null, `${r.character.name || 'Character'}: ${words}${device ? ` on ${device}` : ''}`);
      return { ...r, st: { sha, savedAt: r.character.savedAt, hash: contentHash(r.character) } };
    } catch (e) {
      if (e.message === 'conflict' && attempt < 2) continue;
      throw e;
    }
  }
}

/** The characters wiped everywhere: { [fileId]: { name, at } }, kept in <folder>/deleted.json so no device
    sends them back or fetches them again. A copy saved after the wipe (imported again, changed offline) is kept. */
export const deletedPath = (folder) => `${folder || 'sheet-data'}/deleted.json`;
export async function readDeleted(gh, folder) {
  const got = await gh.read(deletedPath(folder));
  if (!got) return { sha: null, list: {} };
  try { const j = JSON.parse(got.text); return { sha: got.sha, list: j && typeof j.deleted === 'object' ? j.deleted : {} }; } catch { return { sha: got.sha, list: {} }; }
}
/** Was this character wiped everywhere (and not saved again since)? */
export const isWiped = (list, c) => { const t = list && list[fileId(c.id)]; return !!t && !(c.savedAt && t.at && c.savedAt > t.at); };
/** Wipe characters from GitHub: their files, their inboxes, and a note in deleted.json. chars: [{ id, name }].
    Returns { removed: [names], failed: [{ name, why }] }. */
export async function wipeCharacters(gh, folder, chars, device = '') {
  const at = new Date().toISOString(), out = { removed: [], failed: [] };
  for (let attempt = 0; ; attempt++) {   // the note first, so a device syncing meanwhile can't put a file back
    const d = await readDeleted(gh, folder), list = { ...d.list };
    for (const c of chars) list[fileId(c.id)] = { name: c.name || '', at };
    try { await gh.write(deletedPath(folder), JSON.stringify({ format: 'elarun-deleted', deleted: list }, null, 1), d.sha, `Deleted ${chars.map((c) => c.name || c.id).join(', ')}${device ? ` on ${device}` : ''}`); break; }
    catch (e) { if (e.message === 'conflict' && attempt < 2) continue; throw e; }
  }
  const files = [...await gh.list(`${folder || 'sheet-data'}/characters`), ...await gh.list(`${folder || 'sheet-data'}/library`)];
  for (const c of chars) {
    try {
      for (const p of [charPath(folder, c.id), libPath(folder, c.id)]) { const f = files.find((x) => x.path === p); if (f) await gh.remove(p, f.sha, `${c.name || 'Character'}: deleted${device ? ` on ${device}` : ''}`); }
      out.removed.push(c.name || c.id);
    } catch (e) { out.failed.push({ name: c.name || c.id, why: e.message }); }
  }
  return out;
}

/** Ids from the files in the characters folder: [{ id, sha, path }]. */
export async function listCharacters(gh, folder) {
  return (await gh.list(`${folder || 'sheet-data'}/characters`)).filter((f) => f.name.endsWith('.json')).map((f) => ({ id: f.name.slice(0, -5), sha: f.sha, path: f.path }));
}
export async function listLibraries(gh, folder) {
  return (await gh.list(`${folder || 'sheet-data'}/library`)).filter((f) => f.name.endsWith('.json')).map((f) => ({ id: f.name.slice(0, -5), sha: f.sha, path: f.path }));
}
/**
 * The party: other characters' files, read only when they changed. cache: { [id]: { sha, ... } }.
 * Returns the new cache: { [id]: { sha, name, savedAt, device, summary } } for every id given.
 */
export async function readParty(gh, files, cache = {}) {
  const out = {};
  for (const f of files) {
    // Kept from last time while the file is unchanged (and it was read with its character: older caches weren't).
    if (cache[f.id] && cache[f.id].sha === f.sha && cache[f.id].character) { out[f.id] = cache[f.id]; continue; }
    const got = await gh.read(f.path);
    if (!got) continue;
    try {
      const j = readSyncFile(got.text);
      out[f.id] = { sha: got.sha, name: j.character.name, savedAt: j.savedAt, device: j.device || '', summary: j.summary || null, character: j.character };
    } catch { /* not a character file */ }
  }
  return out;
}

/** A character's file name on GitHub (ids with odd characters are made safe). */
export const fileId = (id) => String(id).replace(/[^A-Za-z0-9_-]+/g, '-');

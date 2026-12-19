/* Saving on this device. IndexedDB with three stores:
     characters : the characters, by id
     snapshots  : history (automatic snapshots: before rests, level changes, imports, restores)
     meta       : the library copy and settings
   Falls back to memory when the browser blocks storage (the screen says so).
   Every save happens straight away, so the last state is always kept without a connection. */

const DB_NAME = 'elarun-character-sheet';
const KEEP_SNAPSHOTS = 50;

export const Store = {
  db: null,
  mem: null,

  async open() {
    try {
      if (!('indexedDB' in globalThis)) throw new Error('IndexedDB not available');
      this.db = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('IndexedDB did not respond')), 5000);
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('characters')) db.createObjectStore('characters', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'sid', autoIncrement: true }).createIndex('char', 'charId');
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        };
        req.onsuccess = () => { clearTimeout(timer); resolve(req.result); };
        req.onerror = () => { clearTimeout(timer); reject(req.error); };
        req.onblocked = () => { clearTimeout(timer); reject(new Error('Storage upgrade blocked by another open tab')); };
      });
      await this.setMeta('_probe', Date.now());
    } catch (err) {
      this.db = null;
      this.mem = { characters: new Map(), snapshots: [], meta: new Map() };
      console.warn('Storage unavailable, keeping data in memory only:', err);
    }
    // Ask the browser not to clear our data when space runs low (Safari may still clear it after
    // about 7 days without use unless the page is on the Home Screen).
    try { if (!this.mem && navigator.storage && navigator.storage.persist) this.persisted = await navigator.storage.persist(); } catch { /* best effort */ }
    return this;
  },

  _tx(name, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(name, mode);
      let result;
      const req = fn(tx.objectStore(name));
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Save aborted'));
    });
  },

  async characters() {
    if (this.mem) return [...this.mem.characters.values()];
    return this._tx('characters', 'readonly', (s) => s.getAll());
  },
  /** keepTime: store as it is (a copy taken from GitHub keeps its own saved time). */
  async saveCharacter(c, { keepTime = false } = {}) {
    const copy = JSON.parse(JSON.stringify(c));
    if (!keepTime || !copy.savedAt) copy.savedAt = new Date().toISOString();
    if (this.mem) { this.mem.characters.set(copy.id, copy); return copy.savedAt; }
    await this._tx('characters', 'readwrite', (s) => s.put(copy));
    return copy.savedAt;
  },
  async deleteCharacter(id) {
    if (this.mem) { this.mem.characters.delete(id); return; }
    return this._tx('characters', 'readwrite', (s) => s.delete(id));
  },

  /** Keep a copy of the character with a reason ("Before long rest"). Oldest beyond 50 are dropped. */
  async snapshot(c, reason) {
    const snap = { charId: c.id, at: new Date().toISOString(), reason, data: JSON.parse(JSON.stringify(c)) };
    if (this.mem) { this.mem.snapshots.push({ sid: this.mem.snapshots.length + 1, ...snap }); }
    else await this._tx('snapshots', 'readwrite', (s) => s.add(snap));
    const all = await this.snapshots(c.id);
    if (all.length > KEEP_SNAPSHOTS) {
      const drop = all.slice(KEEP_SNAPSHOTS).map((x) => x.sid);
      if (this.mem) this.mem.snapshots = this.mem.snapshots.filter((x) => !drop.includes(x.sid));
      else await this._tx('snapshots', 'readwrite', (s) => { drop.forEach((id) => s.delete(id)); });
    }
  },
  /** Snapshots for a character, newest first. */
  async snapshots(charId) {
    const list = this.mem ? this.mem.snapshots.filter((x) => x.charId === charId)
      : await this._tx('snapshots', 'readonly', (s) => s.index('char').getAll(charId));
    return list.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.sid - a.sid));
  },

  async getMeta(k) {
    if (this.mem) return this.mem.meta.get(k);
    return this._tx('meta', 'readonly', (s) => s.get(k));
  },
  async setMeta(k, v) {
    if (this.mem) { this.mem.meta.set(k, v); return; }
    return this._tx('meta', 'readwrite', (s) => s.put(v, k));
  },
};

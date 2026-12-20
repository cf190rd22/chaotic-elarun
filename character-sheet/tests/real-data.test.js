/* Checks against your real data. Runs only when DM_DB points at a DM database export (JSON or a
   saved copy of the app), so no book text has to live in this public repository:
     DM_DB=/path/to/DND_Reference.html npm test
   Uses ../lemmy.json and ../ves.json from the repository root when present. Reads only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadDbExport } from '../tools/load-db.mjs';
import { createLibrary } from '../lib/library.js';
import { migrateOldCharacter } from '../lib/migrate-old.js';
import { derive } from '../lib/engine.js';
import { addLevel, removeLastLevel } from '../lib/character.js';

const dbPath = process.env.DM_DB;
const root = (f) => fileURLToPath(new URL('../../' + f, import.meta.url));
const skip = !dbPath ? 'set DM_DB to a DM database export to run' : false;

test('real data: Bard 9 and Druid 9 from the DM database', { skip }, () => {
  const lib = createLibrary(loadDbExport(dbPath));
  for (const [file, expect] of [
    ['lemmy.json', { pb: 4, slots: [4, 3, 3, 3, 1], ability: 'CHA', hpMax: 57, col: ['Bard', 'Bardic Die', 'D8'] }],
    ['ves.json', { pb: 4, slots: [4, 3, 3, 3, 1], ability: 'WIS', hpMax: 61, col: ['Druid', 'Wild Shape', '3'] }],
  ]) {
    if (!existsSync(root(file))) continue;
    const db = JSON.parse(readFileSync(root(file), 'utf8')).db;
    const c = migrateOldCharacter(db.characters[0], db, lib);
    const d = derive(c, lib);
    assert.equal(d.pb, expect.pb, file);
    assert.deepEqual(d.slots, expect.slots, file);
    assert.equal(d.casting[0].ability, expect.ability, file);
    assert.equal(d.hpMax, expect.hpMax, file);
    assert.equal(d.columns[expect.col[0]][expect.col[1]], expect.col[2], file);
    if (file === 'lemmy.json') {
      const bi = d.trackers.find((t) => /^Bardic Inspiration/.test(t.label));
      assert.equal(bi.max, 4, 'Bardic Inspiration = CHA modifier');
      assert.equal(bi.reset, 'short', 'Font of Inspiration at Bard 5');
    }

    const up = addLevel(c, lib, expect.col[0], { method: 'avg' });
    assert.equal(up.character.levels.length, 10);
    assert.deepEqual(up.summary.slots, [{ level: 5, from: 1, to: 2 }], file + ': level 10 adds a 5th-level slot');
    const down = removeLastLevel(up.character, lib);
    assert.equal(derive(down.character, lib).hpMax, d.hpMax, file + ': level down returns to the same HP');
  }
});

test('real data: levelling Lemmy and Ves to 10 asks for the right things and adds no duplicate trackers', { skip }, async () => {
  const { levelUp, levelDown } = await import('../lib/levelup.js');
  const lib = createLibrary(loadDbExport(dbPath));
  for (const [file, cls] of [['lemmy.json', 'Bard'], ['ves.json', 'Druid']]) {
    if (!existsSync(root(file))) continue;
    const db = JSON.parse(readFileSync(root(file), 'utf8')).db;
    const c = migrateOldCharacter(db.characters[0], db, lib);
    const r = levelUp(c, lib, cls, { method: 'avg' });
    // Nothing tracked twice: a tracker the old sheet had for a feature is replaced by the feature's own.
    assert.deepEqual(r.trackers.filter((t) => !t.replaced), [], file + ': trackers already there are not added again');
    const labels = r.character.trackers.map((t) => t.label.toLowerCase());
    assert.equal(new Set(labels).size, labels.length, file + ': no tracker twice');
    const sp = r.pending.find((p) => p.kind === 'spells');
    assert.equal(sp.spells.cantrips, 1, file);
    assert.equal(r.summary.slots[0].level, 5, file);
    const back = levelDown(r.character, lib).character;
    assert.equal(derive(back, lib).hpMax, derive(c, lib).hpMax, file);
    assert.equal(back.pending.length, c.pending.length, file);
  }
});

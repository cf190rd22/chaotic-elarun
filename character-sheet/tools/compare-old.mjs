/* Compare characters from old sheet files with what the new engine works out.
   Usage: node tools/compare-old.mjs <dm-database.html|.json> <old-character.json>... [--library old-library.json]
   Prints a Markdown report. Reads files only. */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { loadDbExport } from './load-db.mjs';
import { createLibrary } from '../lib/library.js';
import { migrateOldCharacter } from '../lib/migrate-old.js';
import { derive } from '../lib/engine.js';
import { ABILITY_NAMES } from '../lib/rules-data.js';

const args = process.argv.slice(2);
const li = args.indexOf('--library');
const extraDb = li >= 0 ? JSON.parse(readFileSync(args.splice(li, 2)[1], 'utf8')) : {};
const [dbPath, ...files] = args;
if (!dbPath || !files.length) { console.error('Usage: compare-old.mjs <dm-database> <old-character.json>... [--library library.json]'); process.exit(1); }

const lib = createLibrary(loadDbExport(dbPath));
const num = (v) => { const n = parseInt(String(v ?? '').replace(/[^\d-]/g, ''), 10); return Number.isFinite(n) ? n : null; };
const sign = (n) => (n >= 0 ? '+' : '') + n;

const out = [`# Old sheet vs new engine\n`, `Database: \`${basename(dbPath)}\`. Values are compared after migration; a difference is not automatically an error in either.\n`];
for (const f of files) {
  const file = JSON.parse(readFileSync(f, 'utf8'));
  const db = file.db || file;
  for (const old of db.characters || []) {
    const c = migrateOldCharacter(old, db, lib, extraDb);
    const d = derive(c, lib);
    const rows = [];
    const cmp = (what, was, now) => { if (was === null || was === undefined) return; rows.push([what, was, now, String(was) === String(now) ? '' : '**differs**']); };
    cmp('Proficiency bonus', num(old.profBonus), d.pb);
    for (const [k, name] of Object.entries(ABILITY_NAMES)) cmp(`${name} save`, old.saves?.[name], d.saves[k].bonus);
    for (const [name, s] of Object.entries(old.skills || {})) if (d.skills[name]) cmp(name, s.bonus, d.skills[name].bonus);
    for (const p of ['Perception', 'Insight', 'Investigation']) cmp(`Passive ${p}`, old.passives?.[p], d.passives[p]);
    cmp('Initiative', num(old.initiative), d.initiative);
    cmp('HP max', old.hpMax ?? num(old.hp), d.hpMax);
    cmp('AC', old.acEffective ?? num(old.ac), d.ac);
    cmp('Speed', num(old.speed), d.speed);
    const sc = d.casting[0];
    if (sc) cmp('Spell save DC', old.saveDcEffective, sc.dc);
    const oldSlots = Object.entries(old._slotTotal || {}).sort((a, b) => a[0] - b[0]).map(([, v]) => v).join('/');
    if (oldSlots) cmp('Spell slots', oldSlots, d.slots.join('/'));
    for (const t of d.trackers) {
      const o = (old.trackers || []).find((x) => x.key === t.key);
      if (o && o.maxFormula) cmp(`Tracker: ${t.label} (${o.maxFormula})`, o.max ?? '(formula)', t.max);
    }
    const diffs = rows.filter((r) => r[3]).length;
    out.push(`## ${old.name} (${basename(f)})\n`);
    out.push(`Level ${d.totalLevel}: ${d.classes.map((k) => `${k.cls} ${k.level}${k.subclass ? ` (${k.subclass})` : ''}`).join(' / ')}. ${rows.length} values compared, ${diffs} differ.\n`);
    if (d.missing.length) out.push(`**Not in the database yet:** ${d.missing.map((m) => `${m.name} (${m.type})`).join(', ')}. Anything they provide is not counted.\n`);
    if (c.migrationNotes.length) out.push(c.migrationNotes.map((n) => `- ${n}`).join('\n') + '\n');
    out.push('| Value | Old sheet | New engine | |\n|---|---|---|---|');
    for (const r of rows) out.push(`| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} |`);
    out.push('');
  }
}
console.log(out.join('\n'));

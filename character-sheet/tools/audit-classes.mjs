// Check every class and subclass in a DB export: node tools/audit-classes.mjs <export.json|html> [out.md]
import { writeFileSync } from 'node:fs';
import { loadDbExport } from './load-db.mjs';
import { createLibrary } from '../lib/library.js';
import { auditLibrary } from '../lib/audit.js';
const lib = createLibrary(loadDbExport(process.argv[2]));
const res = await auditLibrary(lib);
let md = '# Class and subclass check\n\n', n = 0;
for (const r of res) {
  const bad = r.findings.filter((f) => f.issues.length);
  n += bad.length + (r.error ? 1 : 0);
  md += `## ${r.cls}${r.sub ? ' / ' + r.sub : ''}\n${r.error ? `**${r.error}**\n` : ''}Trackers: ${r.trackers.join(', ') || 'none'}\n` + r.findings.map((f) => `- L${f.level} ${f.name}: ${f.got || '-'}${f.issues.length ? '  **' + f.issues.join(' | ') + '**' : ''}`).join('\n') + '\n\n';
}
writeFileSync(process.argv[3] || 'audit.md', md);
console.log(`${res.length} classes and subclasses, ${n} things to look at`);
for (const r of res) for (const f of r.findings) for (const i of f.issues) console.log(`${r.cls}${r.sub ? ' / ' + r.sub : ''} :: ${f.name} :: ${i}`);
for (const r of res) if (r.error) console.log(`${r.cls} / ${r.sub} :: ERROR ${r.error}`);

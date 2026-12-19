import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
test('the offline copy lists every file the sheet loads', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const listed = new Set([...sw.matchAll(/'([^']+\.(?:js|css|html|png|webmanifest))'/g)].map((m) => m[1]));
  const need = ['index.html', 'app.css', 'manifest.webmanifest', ...fs.readdirSync(path.join(root, 'app')).map((f) => 'app/' + f), ...fs.readdirSync(path.join(root, 'lib')).filter((f) => f.endsWith('.js')).map((f) => 'lib/' + f), ...fs.readdirSync(path.join(root, 'icons')).map((f) => 'icons/' + f)];
  const missing = need.filter((f) => !listed.has(f));
  assert.deepEqual(missing, [], 'add these to FILES in sw.js');
});

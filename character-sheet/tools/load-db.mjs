/* Load the DM database's data read-only, from either a JSON export or a saved copy of the
   D&D Reference app (the data sits in its <script id="seedData"> block). Never writes. */
import { readFileSync } from 'node:fs';

export function loadDbExport(path) {
  const text = readFileSync(path, 'utf8');
  if (/^\s*\{/.test(text)) return JSON.parse(text);
  const m = /<script id="seedData" type="application\/json">([\s\S]*?)<\/script>/.exec(text);
  if (!m) throw new Error(path + ': no DM database data found (expected a JSON export or a saved copy of the app)');
  return JSON.parse(m[1]);
}

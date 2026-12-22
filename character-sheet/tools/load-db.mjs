/* Load the DM database's data read-only, from either a JSON export or a saved copy of the
   D&D Reference app (the data sits in its <script id="seedData"> block). Never writes. */
import { readFileSync } from 'node:fs';
import { seedFromHtml } from '../lib/library.js';

export function loadDbExport(path) {
  const text = readFileSync(path, 'utf8');
  if (/^\s*\{/.test(text)) return JSON.parse(text);
  return seedFromHtml(text);
}

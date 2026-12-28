import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FA } from '../lib/icons.js';

// An icon name the bundle doesn't have shows as its raw text ("fa:envelope") on the sheet.
test('every fa: icon the app names is in the icon set', () => {
  const src = readFileSync(new URL('../app/main.js', import.meta.url), 'utf8');
  const used = [...new Set([...src.matchAll(/'fa:([a-z0-9-]+)'/g)].map((m) => m[1]))];
  assert.deepEqual(used.filter((n) => !FA[n]), []);
});

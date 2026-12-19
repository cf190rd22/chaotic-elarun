import test from 'node:test';
import assert from 'node:assert/strict';
import { packLibrary, unpackLibrary, libraryHeader } from '../lib/sharedlib.js';

test('shared library: encrypted round trip, wrong password, nothing readable without it', async () => {
  const entries = Array.from({ length: 300 }, (_, i) => ({ id: i, type: 'spell', name: 'Spell ' + i, text: 'Secret homebrew text '.repeat(20) }));
  const text = await packLibrary(entries, 'party pw', '2026-12-19T00:00:00Z');
  assert.ok(!text.includes('Secret homebrew'), 'plain text must not appear');
  assert.ok(!text.includes('Spell 12'), 'names must not appear');
  assert.deepEqual(libraryHeader(text), { exportedAt: '2026-12-19T00:00:00Z', count: 300 });
  const back = await unpackLibrary(text, 'party pw');
  assert.equal(back.entries.length, 300);
  assert.equal(back.entries[12].name, 'Spell 12');
  assert.equal(await unpackLibrary(text, 'wrong'), null);
  assert.ok(text.length < JSON.stringify(entries).length / 3, 'compressed before encrypting');
});

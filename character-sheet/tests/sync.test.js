import { test } from 'node:test';
import assert from 'node:assert/strict';
import { github, syncCharacter, reconcile, charPath, listCharacters, syncFile } from '../lib/sync.js';
import { encryptText, decryptText } from '../lib/secret.js';
import { fakeGitHub } from './fake-github.js';

const cfg = { owner: 'o', repo: 'r', token: 'tok' };
const char = (over = {}) => ({ id: 'c1', name: 'Ves', savedAt: '2026-12-01T10:00:00.000Z', play: { hp: 20, temp: 0, conditions: [] }, stamps: {}, spells: [], ...over });

test('first sync pushes; an unchanged character does nothing; a token never goes up', async () => {
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const c = char({ legacy: { _playerTokenEnc: [1, 2] }, dmExport: { sources: [] }, notes: { apiKey: 'x' } });
  const r = await syncCharacter(gh, 'd', c, {}, 'phone');
  assert.equal(r.action, 'push');
  const text = fake.text(charPath('d', 'c1'));
  assert.ok(text && !/legacy|dmExport|apiKey|_playerTokenEnc/.test(text));
  const again = await syncCharacter(gh, 'd', c, r.st, 'phone');
  assert.equal(again.action, 'none');
  await assert.rejects(() => gh.write('d/x.json', 'has tok inside', null, 'm'), /token/);
});

test('changes on another device are taken; local-only fields stay', async () => {
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const phone = char({ dmExport: { sources: ['PHB'] } });
  const a = await syncCharacter(gh, 'd', phone, {}, 'phone');
  // The laptop picks it up, changes HP, pushes.
  const b = await syncCharacter(gh, 'd', char(), {}, 'laptop');
  assert.equal(b.action, 'take');
  const laptop = { ...b.character, savedAt: '2026-12-01T11:00:00.000Z', play: { ...b.character.play, hp: 5 } };
  assert.equal((await syncCharacter(gh, 'd', laptop, b.st, 'laptop')).action, 'push');
  const back = await syncCharacter(gh, 'd', phone, a.st, 'phone');
  assert.equal(back.action, 'take');
  assert.equal(back.character.play.hp, 5);
  assert.deepEqual(back.character.dmExport, { sources: ['PHB'] });
});

test('both changed: play fields merge by stamp, the rest from the later save', () => {
  const base = char();
  const local = { ...base, savedAt: '2026-12-01T12:00:00.000Z', name: 'Ves the Bold', play: { ...base.play, hp: 3 }, stamps: { hp: '2026-12-01T12:00:00.000Z' } };
  const remote = { savedAt: '2026-12-01T11:00:00.000Z', character: { ...base, play: { ...base.play, conditions: ['Prone'] }, stamps: { conditions: '2026-12-01T11:00:00.000Z' }, spells: [{ name: 'Shield' }] } };
  const r = reconcile(local, remote, 'new', { sha: 'old', savedAt: base.savedAt });
  assert.equal(r.action, 'merge');
  assert.equal(r.character.name, 'Ves the Bold');
  assert.equal(r.character.play.hp, 3);
  assert.deepEqual(r.character.play.conditions, ['Prone']);
  assert.deepEqual(r.character.spells, []);   // spells not stamped on GitHub's copy: the later save's
});

test('a clash while writing reads again and merges', async () => {
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const first = await syncCharacter(gh, 'd', char(), {}, 'a');
  // Someone else writes in between.
  await gh.write(charPath('d', 'c1'), syncFile({ ...char(), savedAt: '2026-12-02T00:00:00.000Z', play: { hp: 1, temp: 4, conditions: [] }, stamps: { temp: '2026-12-02T00:00:00.000Z' } }, 'b'), first.st.sha, 'b');
  const mine = { ...char(), savedAt: '2026-12-01T10:30:00.000Z', play: { hp: 12, temp: 0, conditions: [] }, stamps: { hp: '2026-12-01T10:30:00.000Z' } };
  const r = await syncCharacter(gh, 'd', mine, first.st, 'a', first.st.sha);   // the listing is stale: says nothing changed
  assert.equal(r.action, 'merge');
  assert.equal(r.character.play.hp, 12);
  assert.equal(r.character.play.temp, 4);
  assert.equal(fake.commits.length, 3);
});

test('folder listing, history and an old version', async () => {
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const a = await syncCharacter(gh, 'd', char(), {}, 'a');
  await syncCharacter(gh, 'd', { ...char(), savedAt: 'later', play: { hp: 2 } }, a.st, 'a');
  assert.deepEqual((await listCharacters(gh, 'd')).map((x) => x.id), ['c1']);
  const h = await gh.history(charPath('d', 'c1'));
  assert.equal(h.length, 2);
  const old = await gh.read(charPath('d', 'c1'), h[1].sha);
  assert.equal(JSON.parse(old.text).character.play.hp, 20);
  assert.equal((await gh.check()).private, true);
});

test('big files are read as blobs; unicode survives', async () => {
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const big = JSON.stringify({ s: 'Traveler’s ✦ '.repeat(90000) });
  await gh.write('d/library/c1.json', big, null, 'lib');
  assert.equal((await gh.read('d/library/c1.json')).text, big);
});

test('wrong token and no connection give plain messages', async () => {
  const fake = fakeGitHub();
  await assert.rejects(() => github({ ...cfg, token: 'nope' }, fake.fetch).check(), /didn’t accept the token/);
  await assert.rejects(() => github(cfg, async () => { throw new TypeError('Failed to fetch'); }).check(), /No connection/);
});

test('token encryption round trip; wrong password gives null', async () => {
  const box = await encryptText('github_pat_abc', 'correct horse');
  assert.ok(!JSON.stringify(box).includes('github_pat_abc'));
  assert.equal(await decryptText(box, 'correct horse'), 'github_pat_abc');
  assert.equal(await decryptText(box, 'wrong'), null);
});

test('a save that changes nothing sent (only device fields) makes no commit', async () => {
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const a = await syncCharacter(gh, 'd', char(), {}, 'a');
  const again = await syncCharacter(gh, 'd', { ...char(), savedAt: 'x2', dmExport: { lastExport: 'now' } }, a.st, 'a', a.st.sha);
  assert.equal(again.action, 'none');
  assert.equal(fake.commits.length, 1);
});

test('wiping characters removes their files and notes them, so no device sends or fetches them again', async () => {
  const { wipeCharacters, readDeleted, isWiped, libPath } = await import('../lib/sync.js');
  const fake = fakeGitHub(), gh = github(cfg, fake.fetch);
  const a = char(), b = char({ id: 'c2', name: 'Bo' });
  await syncCharacter(gh, 'sheet-data', a, {}); await syncCharacter(gh, 'sheet-data', b, {});
  await gh.write(libPath('sheet-data', 'c1'), '{}', null, 'inbox');
  const r = await wipeCharacters(gh, 'sheet-data', [{ id: 'c1', name: 'Ves' }, { id: 'c2', name: 'Bo' }], 'Tablet');
  assert.deepEqual(r, { removed: ['Ves', 'Bo'], failed: [] });
  assert.deepEqual((await listCharacters(gh, 'sheet-data')).length, 0);
  assert.equal(fake.text(libPath('sheet-data', 'c1')), null);
  const { list } = await readDeleted(gh, 'sheet-data');
  assert.ok(isWiped(list, a) && isWiped(list, b));
  assert.equal(isWiped(list, char({ savedAt: '2999-01-01T00:00:00.000Z' })), false, 'a copy saved after the wipe is kept');
  assert.equal(isWiped(list, char({ id: 'c3' })), false);
});

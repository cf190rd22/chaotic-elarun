import test from 'node:test';
import assert from 'node:assert/strict';
import { entries } from './fixtures.js';
import { createLibrary } from '../lib/library.js';
import { newCharacter } from '../lib/character.js';
import * as N from '../lib/inbox.js';

const lib = createLibrary({ entries });

test('an inbox is encrypted: the right password opens it, a wrong one does not, and only counts show', async () => {
  let inbox = N.emptyInbox();
  inbox = N.setInboxLibrary(inbox, { entries: [{ id: 'x1', type: 'item', name: 'Homebrew Hat' }] });
  inbox = N.addMessage(inbox, { note: 'You found a map', gp: 25 }).inbox;
  const text = await N.packInbox(inbox, 'party-password-1');
  assert.ok(!text.includes('Homebrew Hat') && !text.includes('map'));
  assert.equal(JSON.parse(text).messages, 1);
  assert.equal(await N.unpackInbox(text, 'wrong-password'), null);
  assert.equal(await N.unpackInbox(text, ''), null);
  const back = await N.unpackInbox(text, 'party-password-1');
  assert.equal(back.messages[0].note, 'You found a map');
  assert.equal(back.library.entries[0].name, 'Homebrew Hat');
});

test('an old unencrypted library file still reads, as a library with no sends', async () => {
  const back = await N.unpackInbox(JSON.stringify({ format: 'elarun-character-export', exportedAt: 'x', library: { entries: [{ id: 'a' }] } }), null);
  assert.equal(back.library.entries.length, 1);
  assert.equal(back.messages.length, 0);
});

test('sends arrive once: items and gold added, ids remembered on the character', () => {
  let inbox = N.addMessage(N.emptyInbox(), { items: [{ name: 'Rope', qty: 2 }], gp: 10, note: 'Loot' }).inbox;
  inbox = N.addMessage(inbox, { note: 'Just a note' }).inbox;
  const c0 = newCharacter({ name: 'T' });
  const r = N.takeMessages(c0, lib, inbox);
  assert.equal(r.applied.length, 2);
  assert.equal(r.character.inventory.find((x) => x.name === 'Rope').qty, 2);
  assert.equal(r.character.currency.gp, (c0.currency?.gp || 0) + 10);
  assert.equal(r.character.inboxDone.length, 2);
  const again = N.takeMessages(r.character, lib, inbox);
  assert.equal(again.applied.length, 0);
  assert.equal(again.character, r.character);
});

test('library entries sent go into the player library once, the send only names them', () => {
  const e = [{ id: 'e1', type: 'feat', name: 'Alert' }, { id: 'e2', type: 'spell', name: 'Light' }];
  let inbox = N.addMessage(N.emptyInbox(), { entries: e }).inbox;
  inbox = N.addMessage(inbox, { entries: [e[0]] }).inbox;
  assert.equal(inbox.library.entries.length, 2);
  assert.equal(inbox.messages[0].entryCount, 2);
  assert.ok(!('entries' in inbox.messages[0]));
});

test('a private repository: the inbox and the shared library open with no password', async () => {
  const { NO_LOCK } = await import('../lib/secret.js');
  const SL = await import('../lib/sharedlib.js');
  let inbox = N.addMessage(N.emptyInbox(), { gp: 12, note: 'Hi' }).inbox;
  const text = await N.packInbox(inbox, NO_LOCK);
  const f = JSON.parse(text);
  assert.ok(f.plain && !f.box);
  assert.equal(N.isUnlocked(text), true);
  for (const pw of [undefined, '', NO_LOCK, 'anything']) assert.equal((await N.unpackInbox(text, pw)).messages[0].gp, 12);
  // A locked one still needs the password: NO_LOCK opens nothing.
  const locked = await N.packInbox(inbox, 'party-password-123');
  assert.equal(await N.unpackInbox(locked, NO_LOCK), null);
  assert.equal(N.isUnlocked(locked), false);
  const lt = await SL.packLibrary([{ id: 'a', type: 'item', name: 'Hat' }], NO_LOCK);
  assert.equal((await SL.unpackLibrary(lt, undefined)).entries[0].name, 'Hat');
  assert.equal(await SL.unpackLibrary(await SL.packLibrary([], 'party-password-123'), NO_LOCK), null);
});

test('own actions: Hit / DC and Effect worked out from the sheet', async () => {
  const A = await import('../lib/actions.js');
  const v = { STR: 3, DEX: 1, WIS: 2, PROF: 4 };
  assert.deepEqual(A.customHit('STR+PROF', v), { attack: 7 });
  assert.deepEqual(A.customHit('+5', v), { attack: 5 });
  assert.deepEqual(A.customHit('DC 8+WIS+PROF WIS', v), { save: 'WIS', dc: 14 });
  assert.deepEqual(A.customHit('Touch', v), { text: 'Touch' });
  assert.deepEqual(A.customEffect('1d8+STR Slashing', v), { dice: '1d8+3', type: 'Slashing' });
  assert.deepEqual(A.customEffect('2d6 Fire', v), { dice: '2d6', type: 'Fire' });
  assert.deepEqual(A.customEffect('Prone', v), { text: 'Prone' });
});

test('a spell the DM sends by name is allowed for that character, whatever its book', () => {
  const { inbox } = N.addMessage(N.emptyInbox ? N.emptyInbox() : { messages: [] }, { note: 'for you', entries: [{ type: 'spell', name: 'Intrusive Despair', source: 'The Crooked Moon' }] });
  const r = N.takeMessages({ id: 'x', inventory: [] }, { find: () => null, all: () => [] }, inbox);
  assert.ok(r.character.dmAllowed.includes('intrusive despair'));
});

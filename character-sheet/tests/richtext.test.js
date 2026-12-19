import test from 'node:test';
import assert from 'node:assert/strict';
import { inlineFmt, renderDesc, cleanNote } from '../lib/richtext.js';

test('emphasis as the old sheet', () => {
  const h = inlineFmt('The target must succeed on a Wisdom saving throw or take 1d6 Psychic damage and have Disadvantage on the next attack roll.');
  assert.match(h, /<strong><em>Wisdom Saving Throw<\/em><\/strong>/);
  assert.match(h, /<strong><em>1d6 Psychic damage<\/em><\/strong>/);
  assert.match(h, /<strong><em>attack roll<\/em><\/strong>/);
  assert.match(inlineFmt('You are Frightened'), /<u>Frightened<\/u>/);
  assert.match(inlineFmt('a <b> & c'), /a &lt;b&gt; &amp; c/);
});
test('stat values', () => {
  assert.match(renderDesc('Add your proficiency bonus.', { prof: 3, mods: {} }), /proficiency bonus \(\+3\)/);
  assert.match(inlineFmt('equal to your Charisma modifier', { mods: { Charisma: 4 } }), /Charisma modifier \(<strong>\+4<\/strong>\)/);
});
test('sub-sections boxed, intro kept', () => {
  const h = renderDesc('You can supernaturally inspire others through words, music, or dance.\nUsing Bardic Inspiration. As a Bonus Action, you can inspire.\nOnce within the next hour when the creature fails a D20 Test, it rolls.\nNumber of Uses. Charisma modifier times.');
  assert.match(h, /^<p class="fd-intro">/);
  assert.equal((h.match(/<details open>/g) || []).length, 2);
  assert.match(h, /<summary>Using <strong><em>Bardic Inspiration<\/em><\/strong><\/summary>/);
  assert.match(h, /Once within the next hour/);
});
test('tables and bullets', () => {
  const h = renderDesc('Intro.\n| A | B |\n|---|---|\n| 1 | 2 |\n- one\n- two');
  assert.match(h, /<th>A<\/th>/); assert.match(h, /<td>2<\/td>/); assert.match(h, /<li>one<\/li>/);
});
test('notes are cleaned', () => {
  assert.equal(cleanNote('a\nb <3'), 'a<br>b &lt;3');
  assert.equal(cleanNote('<b onclick="x()">hi</b><img src=x onerror=alert(1)><script>bad()</script>'), '<b>hi</b>');
  assert.equal(cleanNote('<i<img src=x onerror=1>>'), '&lt;i&gt;');
  assert.equal(cleanNote('<strong>x</strong><ul><li>y</li></ul>'), '<b>x</b><ul><li>y</li></ul>');
});

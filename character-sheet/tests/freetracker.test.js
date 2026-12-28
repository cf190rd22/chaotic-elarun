import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../lib/library.js';
import * as B from '../lib/build.js';
import * as P from '../lib/play.js';
import { characterSpells } from '../lib/spells.js';
import { derive } from '../lib/engine.js';
import { newCharacter } from '../lib/character.js';

const GNOME = 'Gnomish Lineage. You are part of a lineage that grants you supernatural abilities. Choose one of the following options:\nForest Gnome. You know the Minor Illusion cantrip. You also always have the Speak with Animals spell prepared. You can cast it without a spell slot a number of times equal to your Proficiency Bonus, and you regain all expended uses when you finish a Long Rest. You can also use any spell slots you have to cast the spell.\nRock Gnome. You know the Mending and Prestidigitation cantrips.';
const lib = createLibrary({ entries: [
  { id: 'sp-gnome', type: 'species', name: 'Gnome', source: 'T', fields: { Speed: '30 feet' }, sections: [], text: GNOME },
  { id: 's-swa', type: 'spell', name: 'Speak with Animals', source: 'T', fields: { Level: '1', School: 'Divination', 'Casting Time': 'Action' }, sections: [], text: 'You can comprehend beasts.' },
  { id: 's-mi', type: 'spell', name: 'Minor Illusion', source: 'T', fields: { Level: 'Cantrip' }, sections: [], text: '' },
] });
const opt = { name: 'Forest Gnome', text: GNOME.split('\n')[1] };

test('Forest Gnome: Speak with Animals’ free casts are the Forest Gnome tracker’s uses, one count', () => {
  let c = { ...newCharacter(), species: 'Gnome', levels: Array.from({ length: 5 }, () => ({ cls: 'Bard' })) };
  c = B.applySpeciesOption(c, lib, opt);
  const i = c.spells.findIndex((s) => s.name === 'Speak with Animals');
  const tr = () => derive(c, lib).trackers.find((t) => t.label === 'Forest Gnome');
  const free = () => characterSpells(c, lib).find((s) => s.name === 'Speak with Animals').free;
  assert.equal(tr().max, 3, 'Proficiency Bonus at level 5');
  assert.equal(P.usesLeft(free()), 3);
  for (let k = 1; k <= 3; k++) { c = P.castSpell(c, lib, i, { free: true }).character; assert.equal(tr().used, k); assert.equal(P.usesLeft(free()), 3 - k); }
  assert.equal(P.castSpell(c, lib, i, { free: true }).events[0].type, 'blocked', 'none left');
  // spending from the tracker itself counts on the spell too
  c = P.longRest(c, lib, {}).character;
  assert.equal(tr().used, 0); assert.equal(P.usesLeft(free()), 3);
});

test('a Forest Gnome made before the link: found from the species text', () => {
  let c = { ...newCharacter(), species: 'Gnome', levels: [{ cls: 'Bard' }] };
  c = B.applySpeciesOption(c, lib, opt);
  delete c.spells.find((s) => s.name === 'Speak with Animals').free.tracker;
  const i = c.spells.findIndex((s) => s.name === 'Speak with Animals');
  c = P.castSpell(c, lib, i, { free: true }).character;
  assert.equal(derive(c, lib).trackers.find((t) => t.label === 'Forest Gnome').used, 1);
});

import { usesFromText } from '../lib/levelup.js';
import { actionRows } from '../lib/actions.js';
test('a trait that starts at a character level (Large Form) has no uses, and no action, before then', () => {
  const LF = 'Starting at character level 5, you can change your size to Large as a Bonus Action if you’re in a big enough space. This transformation lasts for 10 minutes. Once you use this trait, you can’t use it again until you finish a Long Rest.';
  assert.equal(usesFromText('Large Form', LF).minLevel, 5, 'its opening sentence, though it says "change your size"');
  const lib2 = createLibrary({ entries: [{ id: 'sp-gol', type: 'species', name: 'Goliath', source: 'T', fields: {}, sections: [{ name: 'Traits', items: [{ name: 'Large Form', text: LF }] }], text: '' }] });
  const at = (n) => { const c = { ...newCharacter(), species: 'Goliath', levels: Array.from({ length: n }, () => ({ cls: 'Fighter' })), trackers: [{ key: 'use:large-form', label: 'Large Form', type: 'boxes', max: 1, reset: 'long', minLevel: 5, auto: true, origin: 'species', link: 'Large Form' }] };
    const d = derive(c, lib2); return [d.trackers[0].active, actionRows(c, lib2, d).some((r) => r.name === 'Large Form')]; };
  assert.deepEqual(at(4), [false, false]);
  assert.deepEqual(at(5), [true, true]);
});


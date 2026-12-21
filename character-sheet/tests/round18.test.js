import test from 'node:test';
import assert from 'node:assert/strict';
import { hintsFrom, activeReminders, remindersAt, addReminder, removeReminder, endBattleReminders } from '../lib/reminders.js';
import { createIndex, conceptsOf, conceptFor } from '../lib/search.js';

const SPHERE = 'A 5-foot-diameter sphere of fire appears in an unoccupied space. Any creature that ends its turn within 5 feet of the sphere makes a Dexterity saving throw. As a Bonus Action, you can move the sphere up to 30 feet, rolling it along the ground.';
const lib = { find: (t, n) => (n === 'Flaming Sphere' ? { text: SPHERE, fields: { Duration: 'Concentration, up to 1 minute' } } : null) };

test('a spell’s text gives reminders, by when they matter', () => {
  const h = hintsFrom(SPHERE);
  assert.ok(h.some((x) => x.when === 'turn' && /move the sphere/.test(x.text)));
  assert.ok(h.some((x) => x.when === 'always' && /ends its turn/.test(x.text)));   // another creature's turn: listed, not popped up
  assert.deepEqual(hintsFrom('You hurl a mote of fire. 1d10 Fire damage.'), []);
});

test('reminders: your own, the concentration spell’s while it lasts, and End battle clears battle ones', () => {
  let c = { play: {} };
  c = addReminder(c, { text: 'Roll for Bardic Inspiration', when: 'turn' }).character;
  c = addReminder(c, { text: 'Hunter’s Mark: move it', when: 'turn', until: 'battle' }).character;
  c = addReminder(c, { text: 'Sphere: ignite things', when: 'turn', link: 'Flaming Sphere', until: 'conc' }).character;
  assert.equal(activeReminders(c, lib).length, 2);   // the concentration one waits for concentration
  c.play.concentration = { spell: 'Flaming Sphere' };
  const all = activeReminders(c, lib);
  assert.ok(all.some((r) => r.auto && /move the sphere/.test(r.text)));
  assert.ok(all.some((r) => r.text === 'Sphere: ignite things'));
  assert.ok(remindersAt(c, lib, 'turn').length >= 3);
  c = endBattleReminders(c);
  assert.equal(c.reminders.length, 2);
  c = removeReminder(c, c.reminders[0].id).character;
  assert.equal(c.reminders.length, 1);
  assert.ok(c.stamps.reminders);
});

test('search by what a thing is for: control finds Hold Person, heal finds potions and healing spells', () => {
  const docs = [
    { kind: 'rules', sub: 'spell', name: 'Hold Person', text: 'The target must succeed on a Wisdom saving throw or have the Paralyzed condition for the duration.' },
    { kind: 'rules', sub: 'item', name: 'Potion of Healing', text: 'You regain 2d4 + 2 Hit Points when you drink this potion.' },
    { kind: 'rules', sub: 'spell', name: 'Cure Wounds', text: 'A creature you touch regains a number of Hit Points equal to 2d8 plus your spellcasting ability modifier.' },
    { kind: 'rules', sub: 'spell', name: 'Fire Bolt', text: 'You hurl a mote of fire. 1d10 Fire damage.' },
    { kind: 'rules', sub: 'monster', name: 'Ghoul', text: 'The target has the Paralyzed condition.' },
  ];
  const ix = createIndex(docs);
  assert.deepEqual(ix.search('control spell').map((d) => d.name), ['Hold Person']);
  assert.deepEqual(ix.search('I want to heal').map((d) => d.name).sort(), ['Cure Wounds', 'Potion of Healing']);
  assert.deepEqual(ix.search('healing potions').map((d) => d.name), ['Potion of Healing']);
  assert.equal(conceptFor('cc'), 'control');
  assert.equal(conceptsOf('Bless', 'the target adds 1d4 to the attack roll or save').buff, 'adds 1d4 to');
  // Monsters aren't tagged: a stat block that paralyses isn't a control option for you.
  assert.ok(!ix.search('control').some((d) => d.name === 'Ghoul'));
});

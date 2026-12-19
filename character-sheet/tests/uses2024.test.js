import test from 'node:test';
import assert from 'node:assert/strict';
import { usesFromText, resetChange } from '../lib/levelup.js';

test('2024 limited uses read from feature text', () => {
  const bi = usesFromText('Bardic Inspiration', 'You can confer a Bardic Inspiration die a number of times equal to your Charisma modifier (minimum of once), and you regain all expended uses when you finish a Long Rest.');
  assert.equal(bi.maxFormula, 'MAX(1, CHA)'); assert.equal(bi.reset, 'long');
  const as = usesFromText('Action Surge', 'You can take one additional action. Once you use this feature, you can’t do so again until you finish a Short or Long Rest. Starting at level 17, you can use it twice before a rest but only once on a turn.');
  assert.equal(as.max, 1); assert.equal(as.reset, 'short'); assert.equal(as.maxFormula, 'LVL>=17?2:1');
  const ind = usesFromText('Indomitable', 'You can reroll a saving throw. You must use the new roll, and you can’t use this feature again until you finish a Long Rest. You can use this feature twice before a Long Rest starting at level 13 and three times before a Long Rest starting at level 17.');
  assert.equal(ind.maxFormula, 'LVL>=17?3:LVL>=13?2:1'); assert.equal(ind.reset, 'long');
  const sr = usesFromText('Sorcerous Restoration', 'When you finish a Short Rest, you can regain expended Sorcery Points, but no more than half your Sorcerer level. Once you use this feature, you can’t do so again until you finish a Long Rest.');
  assert.equal(sr.max, 1); assert.equal(sr.reset, 'long');
  const loh = usesFromText('Lay On Hands', 'You have a pool of healing power that replenishes when you finish a Long Rest. With that pool, you can restore a total number of Hit Points equal to five times your Paladin level.');
  assert.equal(loh.maxFormula, 'LVL*5'); assert.equal(loh.type, 'pool');
  const ar = usesFromText('Adrenaline Rush', 'You can use this trait a number of times equal to your Proficiency Bonus, and you regain all expended uses when you finish a Short or Long Rest.');
  assert.equal(ar.maxFormula, 'PROF'); assert.equal(ar.reset, 'short');
  const sw = usesFromText('Wild Shape', 'You can use Wild Shape twice. You regain one expended use when you finish a Short Rest, and you regain all expended uses when you finish a Long Rest.');
  assert.equal(sw.reset, 'short1');
  assert.equal(usesFromText('Spellcasting', 'You regain all expended slots when you finish a Long Rest.'), null);
  assert.equal(usesFromText('Weapon Mastery', 'Whenever you finish a Long Rest, you can change the kinds of weapons you chose.'), null);
});

test('later features that change how uses come back', () => {
  assert.deepEqual(resetChange('You now regain all your expended uses of Bardic Inspiration when you finish a Short or Long Rest.'), { target: 'Bardic Inspiration', reset: 'short' });
  assert.deepEqual(resetChange('When you finish a Short Rest, you regain one expended use of your Flash of Genius feature.'), { target: 'Flash of Genius', reset: 'short1' });
});

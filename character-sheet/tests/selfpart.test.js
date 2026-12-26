import test from 'node:test';
import assert from 'node:assert/strict';
import { featureParts } from '../lib/actions.js';

const BI = 'You can supernaturally inspire others. This inspiration is represented by your Bardic Inspiration die.\nUsing Bardic Inspiration. As a Bonus Action, you can inspire another creature within 60 feet of yourself.\nNumber of Uses. You can confer a Bardic Inspiration die a number of times equal to your Charisma modifier.';

test('a lead-in that is the feature itself stays in the feature (Using Bardic Inspiration)', () => {
  const { parts, rest } = featureParts(BI, [], 'Bardic Inspiration');
  assert.deepEqual(parts.map((p) => p.name), []);
  assert.match(rest, /Using Bardic Inspiration\. As a Bonus Action/);
});
test('same name as the feature stays in it (Dual Shot), a different name is still split out', () => {
  assert.equal(featureParts('Dual Shot. As a Bonus Action, you fire again.', [], 'Dual Shot').parts.length, 0);
  assert.deepEqual(featureParts('Flurry of Blows. As a Bonus Action, you make two Unarmed Strikes.', [], 'Monk’s Focus').parts.map((p) => p.name), ['Flurry of Blows']);
  assert.deepEqual(featureParts('Telekinetic Shove. As a Bonus Action, you try to shove a creature.', [], 'Telekinetic').parts.map((p) => p.name), ['Telekinetic Shove']);
});
test('no parent given: unchanged behaviour', () => {
  assert.deepEqual(featureParts(BI, []).parts.map((p) => p.name), ['Using Bardic Inspiration']);
});

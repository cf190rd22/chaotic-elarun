// What a feature's words say happens when you use it (Uncanny Metabolism: all Focus Points back, Hit Points back),
// and the numbers in a rule's words as they are for a character now. Used by the sheet when a tracker is spent.
import { fold } from './text.js';
const sign = (n) => (n >= 0 ? `+${n}` : `−${-n}`);

/** What a feature's own words say happens when you use it, that the sheet can do for you: another tracker refilled
    ("you can regain all expended Focus Points"), Hit Points back or Temporary Hit Points ("regain a number of Hit Points
    equal to your Monk level plus the number rolled"). A rest's refill ("when you finish a Long Rest") isn't one. */
export function wordsOnUse(text, trackers = [], ownKey = null, nameOf = (x) => x) {
  const out = [], one = (x) => fold(String(x || '').replace(/\s*\([^)]*\)\s*$/, '')).replace(/s$/, '');
  for (const s0 of String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)) {
    const s = s0.replace(/’/g, "'");
    if (/\bfinish(?:es)? an? (?:Short|Long)|\b(?:Short|Long) Rest\b|\bdawn\b|\bInitiative\b[^.]*\bno uses\b/i.test(s)) continue;
    const m = !/\bOn a \d\b|\bRoll \d*d\d+:|\bwhenever\b|\bWhen you become\b|\btake damage\b/i.test(s) && /\bregain (all|one|two|three|four|\d+)(?: of)?(?: your| its| their)? expended ([A-Z][A-Za-z' ]+?)(?=[.,;]| when\b| if\b| and\b|$)/.exec(s);
    const t = m && (trackers || []).find((x) => x.active !== false && x.key !== ownKey && one(nameOf(x.label)) === one(m[2]));
    if (t) out.push({ what: 'regain', tracker: t, all: m[1] === 'all', n: +m[1] || NUMW0[m[1]] || 1, s: s0 });
    // Only you, only as you use it: not "can't regain", not another creature, not a trigger of its own (the start of
    // your turn, "whenever", once per turn, when you hit or cast), not extra on top of other healing.
    const other = /\b(?:can't|cannot|don't|doesn't|won't) (?:regain|gain)\b|\bAt the (?:start|end)\b|\b(?:start|end) of (?:each|your)\b|\bWhenever\b|\bonce per turn\b|\bImmediately\b|\bwhen you (?:hit|cast|kill|reduce|take|are reduced|would)\b|\bwhen (?:a|an|the) (?:creature|target|enemy|ally)\b|\badditional\b|\bfrom this feature\b|\bOn a (?:\d|failed|successful|hit)\b|\bRoll \d*d\d+:|\bIf (?:the attack|you) hits?\b|\bWhen you (?:regain|use your)\b|\bdamage dealt\b|\bthe sum of\b|\bequal to the (?:amount of )?(?:damage|Necrotic)/i;
    if (!other.test(s) && !out.some((x) => x.what === 'heal') && /\byou\b[^.]*\bregain (?:a number of )?Hit Points\b/i.test(s) && !/\b(?:it|they|creatures?|targets?|ally|allies|Undead) (?:can |also )?regains?\b/i.test(s)) out.push({ what: 'heal', s: s0 });
    else if (!other.test(s) && !out.some((x) => x.what === 'temp') && /\byou (?:can |also )?gain (?:a number of )?Temporary Hit Points\b/i.test(s) && !/\b(?:spend|expend)\b/i.test(s)) out.push({ what: 'temp', s: s0 });
  }
  return out;
}
const NUMW0 = { one: 1, two: 2, three: 3, four: 4 };
/** The numbers in a rule's words as they are now: "your Monk level (8) plus the number rolled"; the dice it names, to roll if you ask. */
export function wordsNow(s, D = {}) {
  const lv = Object.fromEntries((D.classes || []).map((k) => [k.cls.toLowerCase(), k.level]));
  const ab = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
  const text = s.replace(/your (\w+) level/gi, (m, k) => (lv[k.toLowerCase()] != null ? `${m} (${lv[k.toLowerCase()]})` : m))
    .replace(/your (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier/gi, (m, a) => `${m} (${sign(D.mods?.[ab[a.toLowerCase()]] ?? 0)})`)
    .replace(/your Proficiency Bonus/g, (m) => `${m} (${sign(D.pb)})`);
  const die = (/\b(\d*d\d+)\b/.exec(s) || [])[1] || (/Martial Arts die/i.test(s) && D.martialArtsDie) || '';
  // What's added to the die: the numbers the words name after "equal to" ("your Monk level plus the number rolled": 8).
  const eq = (/equal to (.*)$/i.exec(text) || [])[1] || '';
  const flat = [...eq.matchAll(/\(([+−-]?\d+)\)/g)].reduce((a, m) => a + +m[1].replace('−', '-'), 0);
  // No roll and nothing but plain numbers added ("your Druid level", "your Wisdom modifier (minimum of 1)"): the amount itself.
  const left = eq.replace(/\byour (?:\w+ level|(?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier|Proficiency Bonus) \([+−-]?\d+\)|\bplus\b|\band\b|\((?:minimum|min\.?)(?: of)? \d+(?: Hit Points?)?\)|[(),.\s]/gi, '');
  const min = +((/\(minimum(?: of)? (\d+)/i.exec(eq) || [])[1] || 0);
  const amount = !die && eq && !left ? Math.max(min, flat) : null;
  return { text, dice: die ? (flat ? `${die}+${flat}` : die) : '', amount };
}

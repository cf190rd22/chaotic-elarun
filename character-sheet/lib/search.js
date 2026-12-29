/*
 * Sheet search, after the DM reference's: every word must match (AND), a word matches the start of a word in the
 * name or text ("fir" finds Fire Bolt), "quoted phrases" must appear as written, * and ? are wildcards
 * (fire*, f?re), names rank first (exact, then starts with, then contains), and when nothing matches it suggests
 * the closest words ("Did you mean"). When only the text matches, the phrase as typed and the doc's prior (its kind) rank it.
 * docs: [{ id, kind, name, text, ... }]. Pure: no DOM.
 */
import { fold } from './text.js';

const STOP = new Set(['a', 'an', 'the', 'of', 'to', 'and', 'or', 'in', 'on', 'for', 'with', 'is', 'it', 'you', 'your', 'at', 'by',
  // Plain-English searches ("I want something to heal"): these words don't narrow anything.
  'i', 'me', 'my', 'want', 'need', 'something', 'some', 'any', 'that', 'can', 'find', 'show', 'give', 'get', 'looking', 'thing', 'things', 'way', 'ways']);

/*
 * What a spell, item or feature is FOR, read from its words, so "control" finds Hold Person (Paralyzed) and "heal" finds
 * potions and healing spells. Each concept: the words that find it, and what in the text shows it (shown as the reason).
 */
const CONCEPTS = [
  ['control', ['control', 'cc', 'disable', 'lockdown', 'crowd'], /\b(paralyzed|restrained|stunned|charmed|frightened|incapacitated|petrified|prone|blinded|grappled|speed (?:is|becomes) 0|can t move|pushe?s? (?:the target|it|them)?\s*(?:up to )?\d+ feet)/],
  ['heal', ['heal', 'healing', 'cure', 'restore', 'recovery'], /\b(regains? (?:a number of |\d+d?\d* )?hit points|restores? (?:\d+ )?hit points|healing|regain hit points)/],
  ['cleanse', ['cleanse', 'cure', 'remove'], /\b(ends? (?:one |the )?(?:disease|curse|condition|poison)|removes? (?:a |one |the )?(?:curse|disease|condition|poison))/],
  ['revive', ['revive', 'resurrect', 'raise', 'life'], /\b(returns? (?:a dead creature )?to life|revives?|back to life|restore[sd]? to life)/],
  ['defence', ['defence', 'defense', 'protect', 'protection', 'tank'], /\b(bonus to (?:its |your |their )?(?:ac|armor class)|\+\d to ac|resistance to|temporary hit points|ac increases|immune to)/],
  ['buff', ['buff', 'boost', 'support', 'help', 'ally'], /\b(advantage on|adds? (?:a |\d)?d\d+ (?:to|on)|roll a d4 and add|bonus to (?:attack|saving|ability)|extra \d+d\d+ damage)/],
  ['debuff', ['debuff', 'weaken', 'hinder', 'curse'], /\b(disadvantage on|subtracts? (?:a )?d\d+|vulnerab|can t (?:take reactions|regain hit points))/],
  ['movement', ['movement', 'mobility', 'escape', 'travel'], /\b(teleports?|fly speed|flying speed|speed increases|you can fly|jump distance|climb speed|swim speed|walk on)/],
  ['area', ['area', 'aoe', 'multiple', 'group'], /\b(\d+ foot (?:radius|cone|cube|line|emanation|sphere|cylinder)|each creature in)/],
  ['summon', ['summon', 'minion', 'companion', 'conjure'], /\b(summon|conjure|spirit appears|creature appears|you create a|familiar)/],
  ['stealth', ['stealth', 'sneak', 'hide', 'disguise'], /\b(invisible|invisibility|disguise|stealth|silence|can t be detected)/],
  ['information', ['information', 'scout', 'detect', 'divination', 'investigate', 'sense'], /\b(detect|divination|you sense|you learn|you know (?:the|whether|if)|scry|see through)/],
  ['social', ['social', 'talk', 'persuade', 'influence', 'charm'], /\b(charmed|persuasion|deception|intimidation|friendly|understand any spoken language)/],
];
/** Concepts a thing serves: { heal: 'regains hit points', control: 'paralyzed' }. */
export function conceptsOf(name, text) { return conceptsIn(' ' + norm(`${name} ${text || ''}`) + ' '); }
/** The same, from words already cleaned up (' fire bolt you hurl ... '). */
function conceptsIn(t) {
  const out = {};
  for (const [k, , re] of CONCEPTS) { const m = re.exec(t); if (m) out[k] = m[1]; }
  return out;
}
/** The concept a query word asks for ("heal" → heal, "cc" → control), or null. */
export function conceptFor(word) {
  const w = norm(word); if (w.length < 2) return null;
  for (const [k, words] of CONCEPTS) if (words.some((x) => x === w || (w.length >= 4 && x.startsWith(w)))) return k;
  return null;
}
const CONCEPT_KINDS = new Set(['spell', 'item', 'feat', 'action', 'feature']);
const norm = (s) => fold(String(s || '')).replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export const tokens = (s) => norm(s).split(' ').filter(Boolean);

/** { terms, wild, phrases } from a query, as the DM reference reads it. */
export function parseQuery(q) {
  const phrases = [];
  const rest = String(q || '').replace(/"([^"]*)"?/g, (_, p) => { const ph = norm(p); if (ph) phrases.push(ph); return ' ' + p.replace(/[*?]/g, '') + ' '; });
  const terms = [], wild = [];
  for (const piece of rest.split(/\s+/)) {
    if (!piece) continue;
    if (/[*?]/.test(piece)) { const pat = fold(piece).replace(/[^a-z0-9*?]/g, ''); if (/[a-z0-9]/.test(pat)) wild.push(pat); } else terms.push(...tokens(piece));
  }
  return { terms: [...new Set(terms)], wild: [...new Set(wild)], phrases };
}

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, cur[j]); }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * An index over docs: search(q, { kinds }) → docs best first; suggest(q) → a corrected query or null.
 * Built a slice at a time (step(ms) → true when done) so a big database can be indexed in idle moments without
 * freezing the page; search() and suggest() finish whatever is left first, so the results never depend on how far it got.
 */
export function createIndex(docs) {
  const vocab = new Map(); // token → Map(docIndex → weight)
  const full = new Array(docs.length);
  let done = 0, words = null, sorted = null;
  const addDoc = (i) => {
    const d = docs[i], nn = norm(d.name), nt = norm(d.text);
    full[i] = ' ' + (nn && nt ? nn + ' ' + nt : nn || nt) + ' ';
    // One weight per word per doc (the best), so a word said fifty times in a stat block is one entry, not fifty.
    const mine = new Map(), put = (t, w) => { if (t && (mine.get(t) || 0) < w) mine.set(t, w); };
    for (const t of nn.split(' ')) put(t, 3);
    for (const t of nt.split(' ')) put(t, 1);
    if (d.sub) for (const t of tokens(d.sub)) put(t, 0.5);   // "control spell", "healing potion item"
    // What it's for, under its concept's words, a little under a word in the text.
    if (CONCEPT_KINDS.has(d.kind === 'rules' ? d.sub : d.kind)) {
      d.concepts = conceptsIn(full[i]);
      for (const [k, ws] of CONCEPTS) if (d.concepts[k]) for (const w of ws) put(w, 0.9);
    }
    for (const [t, w] of mine) { let m = vocab.get(t); if (!m) vocab.set(t, (m = new Map())); m.set(i, w); }
  };
  /** Index more docs for about ms milliseconds; true once every doc is in. */
  const step = (ms = Infinity) => {
    if (done >= docs.length) return true;
    const end = performance.now() + ms;
    while (done < docs.length) { addDoc(done++); if (!(done & 31) && performance.now() > end) break; }
    words = sorted = null;
    return done >= docs.length;
  };
  const ready = () => { step(); if (!words) { words = [...vocab.keys()]; sorted = words.slice().sort(); } };
  // Words starting with t, from the sorted list: a binary search to the first, then along while they still match.
  const prefixed = function* (t) { let lo = 0, hi = sorted.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < t) lo = mid + 1; else hi = mid; } for (let k = lo; k < sorted.length && sorted[k].startsWith(t); k++) yield sorted[k]; };
  const matchTerm0 = (t) => { const out = new Map(); for (const w of prefixed(t)) { const q = w === t ? 1 : 0.8; for (const [i, wt] of vocab.get(w)) out.set(i, Math.max(out.get(i) || 0, wt * q)); } return out; };
  // "spells" finds spell, "potions" finds potion.
  const matchTerm = (t) => { const m = matchTerm0(t); return m.size || !/s$/.test(t) || t.length < 4 ? m : matchTerm0(t.replace(/(es|s)$/, '').length >= 3 ? t.replace(/e?s$/, '') : t.slice(0, -1)); };
  const matchWild = (pat) => { const re = new RegExp('^' + pat.replace(/\*/g, '[a-z0-9]*').replace(/\?/g, '[a-z0-9]') + '$'); const out = new Map(); for (const w of words) if (re.test(w)) for (const [i, wt] of vocab.get(w)) out.set(i, Math.max(out.get(i) || 0, wt * 0.9)); return out; };

  function search(q, { kinds = null, limit = 200 } = {}) {
    ready();
    const { terms, wild, phrases } = parseQuery(q);
    let req = terms.filter((t) => !STOP.has(t));
    if (!req.length && !wild.length) req = terms;
    const sets = [...req.map(matchTerm), ...wild.map(matchWild)];
    if (!sets.length) return [];
    let acc = sets[0];
    for (const m of sets.slice(1)) { const nxt = new Map(); for (const [i, v] of acc) if (m.has(i)) nxt.set(i, v + m.get(i)); acc = nxt; }
    const qName = phrases[0] || norm(String(q).replace(/["*?]/g, ''));
    const out = [];
    for (const [i, v] of acc) {
      const d = docs[i];
      if (kinds && !kinds.includes(d.kind)) continue;
      if (phrases.length && !phrases.every((p) => full[i].includes(' ' + p + ' ') || full[i].includes(' ' + p))) continue;
      const nm = norm(d.name);
      let sc = v + (d.boost || 0);
      let named = true;
      if (nm === qName) sc += 1000; else if (nm.startsWith(qName)) sc += 600; else if ((' ' + nm).includes(' ' + qName)) sc += 400; else if (nm.includes(qName)) sc += 250;
      else {
        named = false;
        // Only the text matches: the words side by side as typed count for more, then what kind of thing it is.
        if (qName.includes(' ') && full[i].includes(' ' + qName)) sc += 20;
        sc += d.prior || 0;
      }
      out.push([sc - (named ? nm.length * 0.05 : 0), d]);
    }
    // 2024 always first: older material (d.legacy) after every 2024 match, however well it scores.
    out.sort((a, b) => (a[1].legacy ? 1 : 0) - (b[1].legacy ? 1 : 0) || b[0] - a[0] || a[1].name.localeCompare(b[1].name));
    return out.slice(0, limit).map((x) => x[1]);
  }

  function suggest(q) {
    ready();
    const { terms } = parseQuery(q);
    let changed = false;
    const fixed = terms.map((t) => {
      if (STOP.has(t) || !prefixed(t).next().done) return t;
      const max = t.length <= 4 ? 1 : 2;
      let best = null;
      for (const w of words) { const dd = editDistance(t, w, max); if (dd <= max && (!best || dd < best[0] || (dd === best[0] && vocab.get(w).size > vocab.get(best[1]).size))) best = [dd, w]; }
      if (best) { changed = true; return best[1]; }
      return t;
    });
    return changed ? fixed.join(' ') : null;
  }
  return { search, suggest, step, size: docs.length };
}

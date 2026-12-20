/*
 * Sheet search, after the DM reference's: every word must match (AND), a word matches the start of a word in the
 * name or text ("fir" finds Fire Bolt), "quoted phrases" must appear as written, * and ? are wildcards
 * (fire*, f?re), names rank first (exact, then starts with, then contains), and when nothing matches it suggests
 * the closest words ("Did you mean"). When only the text matches, the phrase as typed and the doc's prior (its kind) rank it.
 * docs: [{ id, kind, name, text, ... }]. Pure: no DOM.
 */
import { fold } from './text.js';

const STOP = new Set(['a', 'an', 'the', 'of', 'to', 'and', 'or', 'in', 'on', 'for', 'with', 'is', 'it', 'you', 'your', 'at', 'by']);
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

/** An index over docs: search(q, { kinds }) → docs best first; suggest(q) → a corrected query or null. */
export function createIndex(docs) {
  const vocab = new Map(); // token → Map(docIndex → weight)
  const full = docs.map((d) => ' ' + norm(`${d.name} ${d.text || ''}`) + ' ');
  docs.forEach((d, i) => {
    const add = (t, w) => { let m = vocab.get(t); if (!m) vocab.set(t, (m = new Map())); if ((m.get(i) || 0) < w) m.set(i, w); };
    for (const t of tokens(d.name)) add(t, 3);
    for (const t of tokens(d.text)) add(t, 1);
  });
  const words = [...vocab.keys()];
  const matchTerm = (t) => { const out = new Map(); for (const w of words) if (w.startsWith(t)) { const q = w === t ? 1 : 0.8; for (const [i, wt] of vocab.get(w)) out.set(i, Math.max(out.get(i) || 0, wt * q)); } return out; };
  const matchWild = (pat) => { const re = new RegExp('^' + pat.replace(/\*/g, '[a-z0-9]*').replace(/\?/g, '[a-z0-9]') + '$'); const out = new Map(); for (const w of words) if (re.test(w)) for (const [i, wt] of vocab.get(w)) out.set(i, Math.max(out.get(i) || 0, wt * 0.9)); return out; };

  function search(q, { kinds = null, limit = 200 } = {}) {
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
    out.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
    return out.slice(0, limit).map((x) => x[1]);
  }

  function suggest(q) {
    const { terms } = parseQuery(q);
    let changed = false;
    const fixed = terms.map((t) => {
      if (STOP.has(t) || words.some((w) => w.startsWith(t))) return t;
      const max = t.length <= 4 ? 1 : 2;
      let best = null;
      for (const w of words) { const dd = editDistance(t, w, max); if (dd <= max && (!best || dd < best[0] || (dd === best[0] && vocab.get(w).size > vocab.get(best[1]).size))) best = [dd, w]; }
      if (best) { changed = true; return best[1]; }
      return t;
    });
    return changed ? fixed.join(' ') : null;
  }
  return { search, suggest, size: docs.length };
}

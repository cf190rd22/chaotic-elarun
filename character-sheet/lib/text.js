/* Shared text helpers for the character sheet and its tools.
   Ported from the D&D Reference database (section 1 "Utilities" and the shared
   helpers at the top of section 5 "Parsers"), unchanged in behaviour so text is
   cleaned and read the same way in both apps. Works in browsers and in Node. */

/** Fold text for matching: lower-case, strip accents and apostrophes ("Tasha's" -> "tashas"). */
export function fold(s) {
  return String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’‘`]/g, '');
}
export const slugify = (s) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'entry';
export const cap = (s) => String(s || '').replace(/\b([a-z])/g, (m) => m.toUpperCase());
export const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** True for D&D-style lead-in names: every word capitalised except short joining words. */
const LEAD_SMALL = new Set('a an and as at by for from in into of on or the to vs with between through against without within per over under upon via about after before across among than'.split(' '));
export function isTitleCaseName(name) {
  const words = name.replace(/\([^)]*\)/g, ' ').split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w, i) => /^[A-Z0-9'’"]/.test(w) || (i > 0 && LEAD_SMALL.has(w.toLowerCase())));
}

/* Illustration credits ("SWATCHES STUDIO") sit alone between blank lines, often with the
   picture's caption under them. Both go. Stat-block headings in capitals are kept. */
const CREDIT_KEEP = /^(?:(?:BONUS |LEGENDARY |LAIR |MYTHIC |VILLAIN )?ACTIONS|REACTIONS|TRAITS|SPELLCASTING|REGIONAL EFFECTS|LAIR|STR|DEX|CON|INT|WIS|CHA|MOD|SAVE|AC|HP|CR|XP|PB|DC)$/;
const isCaption = (c) => c.length < 100 && !/[\t:\[\]]/.test(c) && /^[A-Z]/.test(c) && /\s[a-z]/.test(c) && !isTitleCaseName(c.replace(/[.!?]$/, ''))
  && (!/[.!?]$/.test(c) || c.length <= 70);
const reNameCredit = /^[A-Z][\p{L}'’.-]+(?: +(?:(?:de|da|di|del|van|von|der|la|le|du) +)?[A-Z][\p{L}'’.-]+){1,3}$/u;
function stripCredits(text) {
  const L = text.split('\n');
  const blank = (i) => i < 0 || i >= L.length || !L[i].trim();
  const out = [];
  const nonBlank = L.filter((l) => l.trim()).length;
  const padded = L.filter((l) => /\S +$/.test(l)).length;
  const nameCredits = padded > 0 && padded <= Math.max(2, nonBlank * 0.15);
  for (let i = 0; i < L.length; i++) {
    const t = L[i].trim();
    if (nameCredits && / $/.test(L[i]) && reNameCredit.test(t) && !CREDIT_KEEP.test(t)) {
      let j = i + 1;
      while (j < L.length && !L[j].trim()) j++;
      if (j < L.length && isCaption(L[j].trim())) {
        j++;
        while (j < L.length && /^[a-z]/.test(L[j].trim())) j++;
        i = j - 1;
      }
      continue;
    }
    if (/^[A-Z][A-Z .'’-]{2,40}$/.test(t) && /[A-Z]{3}/.test(t) && blank(i - 1) && blank(i + 1) && !CREDIT_KEEP.test(t)) {
      let j = i + 1;
      while (j < L.length && !L[j].trim()) j++;
      if (j < L.length && isCaption(L[j].trim())) {
        j++;
        while (j < L.length && /^[a-z]/.test(L[j].trim())) j++;
        i = j - 1;
      } else i++;
      continue;
    }
    out.push(L[i]);
  }
  return out.join('\n');
}

/** Normalise pasted text: newlines, odd spaces, Unicode minus and en-dash numerics, Markdown links, HTML breaks, credits. */
export function normalise(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/−/g, '-')
    .replace(/(\d)\s*–\s*(\d)/g, '$1-$2')
    .replace(/–(?=\d)/g, '-')
    .replace(/\[([^\[\]\n]+)\]\((?:https?:\/\/|\/)[^)\s]*\)/g, '$1')
    .replace(/(?:[ \t]*<br\s*\/?>[ \t]*){2,}/gi, '\n\n').replace(/<br\s*\/?>/gi, '\n')
    .replace(/^[\s\S]*$/, stripCredits);
}

// Alphabetical index headings in D&D Beyond lists ("Spells (B)") are page chrome.
const reIndexHeading = /^[A-Z][A-Za-z’' ]{2,30}\s\((?:[A-Z]|[A-Z]\s*[-–]\s*[A-Z]|#|\d+)\)$/;
/** Non-blank trimmed lines; lines.gap[i] is true when a blank line followed line i. */
export function toLines(text) {
  const out = [], gap = [];
  for (const raw of String(text).split('\n')) {
    const l = raw.trim();
    if (!l) { if (out.length) gap[out.length - 1] = true; continue; }
    if (reIndexHeading.test(l)) continue;
    out.push(l);
  }
  out.gap = gap;
  return out;
}

/** Build label definitions: [['Key', 'Alias', ...], ...] */
export function labels(defs) {
  return defs.map(([key, ...aliases]) => ({
    key,
    re: new RegExp('^(?:' + [key, ...aliases].map(reEsc).join('|') + ')(?=$|[\\s:.\\t])', 'i'),
  }));
}

/** Match "Label value", "Label: value", "Label<TAB>value" or a bare "Label". strict requires ":" or tab. */
export function matchLabel(line, defs, strict = false) {
  for (const d of defs) {
    const m = d.re.exec(line);
    if (!m) continue;
    const after = line.slice(m[0].length);
    if (strict && after.trim() && !/^\s*[:\t]/.test(after)) continue;
    return { key: d.key, rest: after.replace(/^[\s:.]+/, '').trim() };
  }
  return null;
}

/** Read consecutive labelled lines from index i into fields; a bare label takes the next line. */
export function readLabelled(lines, i, defs, fields, { strict = false } = {}) {
  while (i < lines.length) {
    const m = matchLabel(lines[i], defs, strict);
    if (!m) break;
    let val = m.rest;
    if (!val && i + 1 < lines.length && !matchLabel(lines[i + 1], defs, strict)) val = lines[++i];
    if (val) fields[m.key] = fields[m.key] ? fields[m.key] + '; ' + val : val;
    i++;
  }
  return i;
}

/** "Name. Text" lead-in, as used by traits, actions and feat benefits. */
const reLead = /^([A-Z0-9][^.!?]{0,60}?(?:\([^)]{0,60}\))?)\.\s+(\S.*)$/;
export function leadIn(line) {
  const m = reLead.exec(line);
  if (!m) return null;
  const name = m[1].trim();
  if (name.split(/\s+/).length > 8 || !isTitleCaseName(name)) return null;
  return { name, text: m[2] };
}

/** Plain text from simple stored HTML (descriptions in the old builder library). */
export function htmlToText(html) {
  return String(html ?? '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|table|ul|ol)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '* ')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Stable 32-bit FNV-1a fingerprint, as 8 hex digits. Used to spot changed entries. */
export function fingerprint(value) {
  const s = typeof value === 'string' ? value : stableStringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
/** JSON with object keys sorted, so the same data always gives the same text. */
export function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

/** One key per book however its name is spelt ("Player's" / "Player’s Handbook"). */
export const sourceKey = (name) => String(name || '').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
let SOURCE_TAGS = {};
/** The DM's friendly tags ({ [sourceKey]: 'CM' }), from the rulings. */
export function setSourceTags(map) { SOURCE_TAGS = { ...(map || {}) }; }
/** A book's tag: the DM's, else the database's usual one. */
export function shortSource(name) {
  if (!name) return '';
  return SOURCE_TAGS[sourceKey(name)] || defaultShortSource(name);
}
/** "Player's Handbook" -> "PHB": the DM database's own short labels for a book (same rules, so they match). */
export function defaultShortSource(name) {
  if (!name) return '';
  const known = { "player's handbook": 'PHB', "dungeon master's guide": 'DMG', 'monster manual': 'MM', "xanathar's guide to everything": 'XGE', "tasha's cauldron of everything": 'TCE', 'system reference document': 'SRD' };
  const k = String(name).toLowerCase().replace(/[’]/g, "'").replace(/\s*\(?20\d\d\)?\s*$/, '').trim();
  if (known[k]) return known[k] + (/20\d\d/.test(name) ? ' ' + name.match(/20\d\d/)[0] : '');
  if (name.length <= 16) return name;
  const ini = name.split(/\s+/).filter((w) => /^[A-Z0-9]/.test(w)).map((w) => w[0]).join('');
  return ini.length >= 2 ? ini : name.slice(0, 14) + '…';
}

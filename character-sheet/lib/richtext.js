import { htmlToText } from './text.js';
/* Descriptions as the old sheet showed them (its renderFeatDesc and inlineFmt, ported unchanged in
   behaviour, for plain text): conditions bold italic underlined; game terms, saving throws, dice,
   damage and distances bold italic; "Title. Body" lines as boxed sub-sections; pipe tables; bullets;
   "your proficiency bonus" and "your X modifier" followed by the character's number. Also the
   cleaner for the rich-text "My notes" boxes. Works in browsers and in Node. */

export const CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Exhaustion', 'Frightened', 'Grappled',
  'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained',
  'Stunned', 'Unconscious'];
const STAT_NAMES = ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma'];
const STAT_ABBR = { Strength: 'STR', Dexterity: 'DEX', Constitution: 'CON', Intelligence: 'INT', Wisdom: 'WIS', Charisma: 'CHA' };
const DMG_TYPES = 'acid|cold|fire|lightning|thunder|necrotic|radiant|poison|psychic|bludgeoning|piercing|slashing|force';
const DMG_TYPE_SRC = `(?<!\\d\\s)\\b((?:${DMG_TYPES})\\s+damage)\\b`;   // not again inside "1d6 Psychic damage"
const MECHANICS = [
  'Bardic Inspiration', 'Sneak Attack', 'Channel Divinity', 'Divine Smite',
  'Second Wind', 'Action Surge', 'Arcane Recovery', 'Circle Spells',
  'Wild Shape', 'Lay on Hands', 'Pact Magic', 'Martial Arts', 'Flurry of Blows',
  'Stunning Strike', 'Eldritch Invocations',
  'Opportunity Attack', 'Attack of Opportunity',
  'Death Saving Throw', 'Death Saving Throws', 'Death Save',
  'Passive Perception', 'Passive Wisdom',
  'Temporary Hit Points', 'Temporary Hit Point',
  'Proficiency Bonus', 'Armor Class',
  'Bonus Action',
  'Fly Speed', 'Swim Speed', 'Walking Speed', 'Climbing Speed', 'Burrow Speed',
  'Temporary HP', 'Temp HP',
  'Sorcery Points', 'Focus Points', 'Ki Points', 'Superiority Dice', 'Spell Slots', 'Spell Slot',
  'Long Rest', 'Short Rest',
  'Difficult Terrain', 'Concentration', 'Initiative',
  'Hit Points', 'Hit Point', 'Hit Dice', 'Hit Die',
  'Cantrips', 'Cantrip',
  'Emanation', 'Cylinder', 'Sphere', 'Cone', 'Cube', 'Line',
  'Reaction', 'Action',
  'Disengage', 'Dash', 'Dodge', 'Hide', 'Help', 'Ready', 'Search',
];
const MECH_RE_SRC = '\\b(' + MECHANICS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')\\b';
const MECH_I_SRC = '\\b(melee\\s+(?:weapon\\s+)?attack|ranged\\s+(?:weapon\\s+)?attack|spell\\s+attack|attack\\s+roll|ability\\s+check|spellcasting\\s+ability\\s+modifier|spellcasting\\s+ability|ability\\s+modifier)\\b';
const fmtMod = (n) => (n >= 0 ? '+' : '') + n;

/** One line of plain text to HTML with the old sheet's emphasis. ctx: { mods: { Strength: 2, … }, prof } */
export function inlineFmt(s, ctx = null) {
  if (!s) return '';
  s = String(s).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');
  for (const cond of CONDITIONS) s = s.replace(new RegExp(`\\b(${cond})\\b`, 'g'), '<strong><em><u>$1</u></em></strong>');
  s = s.replace(new RegExp(MECH_RE_SRC, 'g'), '<strong><em>$1</em></strong>');
  s = s.replace(new RegExp(MECH_I_SRC, 'gi'), '<strong><em>$1</em></strong>');
  s = s.replace(/\b((?:[A-Z][a-z]+\s+)?saving\s+throws?)\b/gi, (m) => `<strong><em>${m.replace(/\bsaving\b/i, 'Saving').replace(/\bthrow\b/i, 'Throw')}</em></strong>`);
  s = s.replace(/\b(\d+d\d+(?:\s*[+\-]\s*\d+)?(?:\s+(?:of\s+)?(?:\w+\s+)?[Dd]amage)?)\b/g, '<strong><em>$1</em></strong>');
  s = s.replace(new RegExp(DMG_TYPE_SRC, 'gi'), '<strong><em>$1</em></strong>');
  s = s.replace(/\b(\d+[\s\-]?(?:ft\.?|feet|foot)(?:[\s\-](?:cone|cube|line|sphere|cylinder|radius))?)\b/gi, '<strong><em>$1</em></strong>');
  const mods = ctx?.mods;
  if (mods) {
    const statList = STAT_NAMES.join('|');
    s = s.replace(new RegExp(`\\b((?:${statList}) or (?:${statList})) modifier\\b`, 'g'), (match, pair) => {
      const toks = pair.split(' or ').filter((st) => mods[st] != null).map((st) => `${STAT_ABBR[st]} ${fmtMod(mods[st])}`);
      return `${match}${toks.length ? ` (<strong>${toks.join(' / ')}</strong>)` : ''}`;
    });
    for (const st of STAT_NAMES) if (mods[st] != null) s = s.replace(new RegExp(`\\b(${st} modifier)\\b(?! \\()`, 'g'), `$1 (<strong>${fmtMod(mods[st])}</strong>)`);
  }
  return s;
}

/** A description (plain text, lines) to the old sheet's blocks: intro paragraphs, boxed "Title. Body"
    sub-sections (open), bullet lists and pipe tables. */
export function renderDesc(text, ctx = null) {
  if (!text) return '';
  // Database text written as HTML (<div>, <p>, &nbsp;): read as plain text first, so no tags show. The database is untouched.
  if (/<\/?(?:div|p|br|span|b|i|em|strong|ul|ol|li|h\d)\b[^>]*>|&nbsp;|&amp;/i.test(text)) text = htmlToText(text);
  if (ctx?.prof != null) text = String(text).replace(/your proficiency bonus(?!\s*\()/gi, (m) => `${m} (${fmtMod(ctx.prof)})`);
  const f = (x) => inlineFmt(x, ctx);
  // Markdown-style headings ("### Expanded Spells") are headings; tab-separated rows are a table.
  const forced = new Set();
  const lines = String(text).replace(/\\n/g, '\n').split('\n').map((l, k) => {
    const h = /^\s*#{1,6}\s*(\S.*?)\s*#*\s*$/.exec(l);
    if (h) { forced.add(k); return h[1]; }
    return l.includes('\t') ? '| ' + l.split('\t').map((x) => x.trim()).join(' | ') + ' |' : l;
  });
  const isPipe = (l) => /^\s*\|/.test(l) || /^[^|]+\|/.test(l);
  const isSep = (l) => /^[\s|:\-]+$/.test(l);
  const isBullet = (l) => /^[-•*]\s/.test(l);
  const subRe = /^([A-Z][^.]{2,60})\.\s*(.*)/;
  // A heading looks like a title ("Two Cantrips", "Level 1 Spell"); a sentence ("You gain the following benefits.") stays text.
  const SMALL = new Set(['of', 'the', 'and', 'a', 'an', 'to', 'in', 'on', 'with', 'for', 'or', 'at', 'by', 'from', 'into', 'vs']);
  const isHead = (h) => { const w = h.trim().split(/\s+/); if (w.length > 8 || /^(you|your|when|if|as|this|while|once|each|whenever|until|after|before|it|they|these|those)$/i.test(w[0])) return false;
    return w.length <= 2 || w.every((x, k) => k === 0 || SMALL.has(x.toLowerCase()) || /^[A-Z0-9(“"'‘]/.test(x)); };
  const collect = (j) => {
    const rows = [];
    while (j < lines.length) {
      const t = lines[j].trim();
      if (isPipe(t)) { rows.push(t); j++; } else if (!t) {
        let k = j + 1; while (k < lines.length && !lines[k].trim()) k++;
        if (k < lines.length && isPipe(lines[k].trim())) j++; else break;
      } else break;
    }
    return { rows, next: j };
  };
  const table = (rows) => {
    const cells = (l) => { const c = l.replace(/\t/g, ' ').split('|').map((x) => x.trim()); if (c[0] === '') c.shift(); if (c[c.length - 1] === '') c.pop(); return c; };
    const sep = rows.findIndex(isSep), head = sep >= 1;
    return '<table class="fd-table"><tbody>' + rows.map((l, ri) => isSep(l) ? '' : '<tr>' + cells(l).map((c) => { const t = head && ri < sep ? 'th' : 'td'; return `<${t}>${f(c)}</${t}>`; }).join('') + '</tr>').join('') + '</tbody></table>';
  };
  const bullets = (i) => { let h = '<ul class="fd-list">'; while (i < lines.length && isBullet(lines[i].trim())) { h += `<li>${f(lines[i].trim().replace(/^[-•*]\s/, ''))}</li>`; i++; } return { h: h + '</ul>', i }; };
  // A name on a line of its own, then its text ("Magician\nYou know one extra cantrip…"): a heading too.
  const bareHead = (k) => strictHead(k) || (looseHead(k) && lines.some((_, j) => j !== k && strictHead(j)));
  // The same, with a short text after it ("Greater Comprehension\nYou can read any language."): a heading only when
  // the text has other headings of the strict kind, so it sits in its own box beside them.
  const looseHead = (k) => {
    const t = (lines[k] || '').trim();
    if (!t || t.length > 40 || /[.:;!?,]$/.test(t) || isPipe(t) || isBullet(t) || !/^[A-Z]/.test(t) || t.split(/\s+/).length > 5 || !isHead(t)) return false;
    let j = k + 1; while (j < lines.length && !lines[j].trim()) j++;
    const n = (lines[j] || '').trim();
    // A sentence after it, not a stat block's next line ("Medium Undead, Neutral Evil" then "AC 20 …").
    return !t.includes(',') && n.length >= 12 && n.split(/\s+/).length >= 3 && /^[A-Z]/.test(n) && /[.!?”"]$/.test(n) && !isPipe(n) && !isHead(n.replace(/[.!?]$/, ''));
  };
  const strictHead = (k) => {
    if (forced.has(k)) return true;
    const t = (lines[k] || '').trim();
    if (!t || t.length > 40 || /[.:;!?,]$/.test(t) || isPipe(t) || isBullet(t) || !/^[A-Z]/.test(t) || t.split(/\s+/).length > 5 || !isHead(t)) return false;
    let j = k + 1; while (j < lines.length && !lines[j].trim()) j++;
    const n = (lines[j] || '').trim();
    // A list of names with a level ("Fly (3rd)", "Protection from Evil and Good (1st)") is a list, not a heading and its text.
    const listy = (x) => /^[A-Z][^.:]*\((?:\d+(?:st|nd|rd|th)|cantrip|level \d+)[^)]*\)(?:\s*\([^)]*\))?$/i.test(x);
    return n.length > 30 && !isPipe(n) && /[.!?)”"]$/.test(n) && !(listy(t) && listy(n));
  };
  const chosen = ctx?.chosen ? new Set([...ctx.chosen].map((x) => String(x).toLowerCase())) : null;
  let html = '', i = 0, pastIntro = false;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (isPipe(t)) { const r = collect(i); i = r.next; html += table(r.rows); continue; }
    if (isBullet(t)) { const r = bullets(i); i = r.i; html += r.h; continue; }
    const sm = t.match(subRe);
    const m = sm && isHead(sm[1]) ? sm : bareHead(i) ? [t, t, ''] : null;
    if (m) {
      let body = m[2] ? `<p class="fd-p">${f(m[2])}</p>` : '';
      i++;
      while (i < lines.length) {
        const n = lines[i].trim();
        if (!n) { i++; continue; }
        const nm = n.match(subRe);
        if ((nm && isHead(nm[1])) || bareHead(i)) break;
        if (isBullet(n)) { const r = bullets(i); i = r.i; body += r.h; continue; }
        if (isPipe(n)) { const r = collect(i); i = r.next; body += table(r.rows); continue; }
        body += `<p class="fd-p">${f(n)}</p>`; i++;
      }
      pastIntro = true;
      const pick = chosen && chosen.has(m[1].trim().toLowerCase());
      html += `<details open${pick ? ' class="opt-chosen"' : ''}><summary>${f(m[1])}${pick ? ' <span class="opt-tag">✓ Your choice</span>' : ''}</summary><div class="det-body">${body || '<p class="fd-p muted">—</p>'}</div></details>`;
      continue;
    }
    if (!t) { i++; continue; }
    html += `<p class="${pastIntro ? 'fd-p' : 'fd-intro'}">${f(t)}</p>`; i++;
  }
  return html;
}

/** "My notes" boxes keep bold, italic, underline and lists only; every other tag and attribute goes.
    Old plain-text notes come through as lines. */
export function cleanNote(html) {
  const s = String(html || '');
  const escT = (t) => t.replace(/&(?![a-z]+;|#\d+;)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (!/<[a-z/]/i.test(s)) return escT(s).replace(/\n/g, '<br>');
  const keep = [];
  const marked = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<(\/?)([a-z0-9]+)\b[^<>]*>/gi, (m, close, tag) => {
    const k = { strong: 'b', em: 'i' }[tag.toLowerCase()] || tag.toLowerCase();
    if (!['b', 'i', 'u', 'ul', 'ol', 'li', 'br', 'div', 'p'].includes(k)) return '';
    keep.push(k === 'br' ? '<br>' : `<${close}${k}>`);
    return `\u0001${keep.length - 1}\u0002`;
  });
  return escT(marked).replace(/\u0001(\d+)\u0002/g, (m, n) => keep[+n]).replace(/<(div|p)><br><\/\1>/g, '<br>').trim();
}

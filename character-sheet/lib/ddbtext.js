/* Reads a D&D Beyond character page that was copied and pasted (select all, copy) into the same form fields the
   PDF import reads (CharacterName, STR, AcrobaticsProf, spellName3, Eq Name4, FeaturesTraits1…), so one importer
   (fromDdb) builds the character and the same Import check follows. The page shows some things only as pictures
   (which kind of defence, which items are worn, proficiency ticks): those are worked out from its numbers where
   that is certain, and otherwise said on the Import check, never guessed. Nothing is written anywhere. */
import { fold } from './text.js';
import { SKILLS } from './rules-data.js';
import { fromDdb } from './ddb.js';

const CLASSES = ['Artificer', 'Barbarian', 'Bard', 'Blood Hunter', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'];
const FULL = { STR: 'Strength', DEX: 'Dexterity', CON: 'Constitution', INT: 'Intelligence', WIS: 'Wisdom', CHA: 'Charisma' };
const ABIL = Object.keys(FULL);
const SAVE_FIELD = { STR: 'Str', DEX: 'Dex', CON: 'Con', INT: 'Int', WIS: 'Wis', CHA: 'Cha' };
const SKILL_PROF = { 'Animal Handling': 'AnimalHandling', 'Sleight of Hand': 'SleightOfHand' };
const SKILL_BOX = { 'Animal Handling': 'Animal', 'Sleight of Hand': 'SleightofHand' };
const WEAPONS = ['Club', 'Dagger', 'Greatclub', 'Handaxe', 'Javelin', 'Light Hammer', 'Mace', 'Quarterstaff', 'Sickle', 'Spear', 'Dart', 'Light Crossbow', 'Shortbow', 'Sling',
  'Battleaxe', 'Flail', 'Glaive', 'Greataxe', 'Greatsword', 'Halberd', 'Lance', 'Longsword', 'Maul', 'Morningstar', 'Pike', 'Rapier', 'Scimitar', 'Shortsword', 'Trident',
  'Warhammer', 'War Pick', 'Whip', 'Blowgun', 'Hand Crossbow', 'Heavy Crossbow', 'Longbow', 'Musket', 'Pistol', 'Crossbow, Hand', 'Crossbow, Light', 'Crossbow, Heavy'];
// Book codes D&D Beyond prints after a feature's name, with no space ("Core Bard TraitsPHB-2024, pg. 59").
const CODES = 'XPHB|PHB|XDMG|DMG|MM|XGtE|TCoE|MotM|MPMM|SCAG|VGtM|MToF|FToD|BMT|EGtW|GGtR|MOoT|VRGtR|SCC|AAG|BGG|TDCSR|ERLW|WBtW|DSotDQ|BoMT|LFL|FRHoF|HotB|UA|PaBTSO|SatO|SAiS|ToFW|EFA|IDRotF|FRAiF|EGW|KftGV|JttRC';
const HEAD = new RegExp(`^(?:\\d+:\\s*)?(.+?[a-z0-9)’'])((?:${CODES})(?:-\\d{4})?)(?:,\\s*pg\\.?\\s*\\d+)?$`);
const TIME = /^\d+\s?(A|BA|R|m|min|h|hr|hrs|Min|Hour|Minute)s?$/;
const ACT = /^(.+?):\s*(\d+\s+(?:Action|Bonus Action|Reaction|Minute|Hour)s?|Special|No Action)$/i;
const NOISE = /^(\/|Uses:?|Short Rest|Long Rest|Special|Dawn|Dusk|From|\d+\s+Uses?|Proficiency|—|-|--)$/i;
const ORD = /^(st|nd|rd|th)$/;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isNum = (s) => /^\d[\d,]*$/.test(String(s ?? ''));
const modOf = (s) => Math.floor((s - 10) / 2);
const sentence = (s) => !!s && s.length >= 30 && /[.!?)”"]$/.test(s);
/** A signed number written across one or two lines ("+" then "3", "+3", or a bare "0"): { v, n } (n lines used). */
function signedAt(L, j) {
  const a = L[j]; if (a == null) return null;
  if (/^[+\-−–]$/.test(a) && /^\d+$/.test(L[j + 1] || '')) return { v: (a === '+' ? 1 : -1) * +L[j + 1], n: 2 };
  const m = /^([+\-−–])\s?(\d+)$/.exec(a); if (m) return { v: (m[1] === '+' ? 1 : -1) * +m[2], n: 1 };
  if (/^\d+$/.test(a)) return { v: +a, n: 1 };
  return null;
}
const sg = (v) => (v < 0 ? String(v) : '+' + v);
const isWeaponType = (s) => { const t = String(s || '').replace(/Mastery$/, '').trim(); return WEAPONS.some((w) => fold(w) === fold(t)); };
const isType = (s) => /^(Wondrous item|Potion|Ring|Rod|Staff|Wand|Scroll|Custom|Gear|Ammunition|Shield|Weapon|Vehicle|Mount|Tack|Trade Good|Tool|Instrument|Other)$/i.test(s || '') || /^(Gear|Tool|Instrument)[A-Z]/.test(s || '') || /^(Light|Medium|Heavy) Armor/.test(s || '') || /^Shield[A-Z]/.test(s || '') || isWeaponType(s);

/** True when the text looks like a pasted D&D Beyond character page. */
export const isDdbText = (text) => /\bAbility Scores\b/.test(text || '') && /\bSaving Throws\b/.test(text || '') && /\bProficiency Bonus\b/.test(text || '');

/**
 * The pasted page's text as D&D Beyond PDF form fields: { fields, notes, customs, charges, found }.
 * lib (the DM database) helps tell a class, a background or a feat by name; without it the usual names are used.
 */
export function fieldsFromText(text, lib = null) {
  const L = String(text || '').replace(/\u00a0/g, ' ').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const f = {}, notes = [], found = {};
  const at = (label, from = 0) => L.indexOf(label, from);
  const libNames = (type) => { try { return (lib?.all?.() || []).filter((e) => e.type === type).map((e) => e.name); } catch { return []; } };

  // Name, then species and classes run together ("OrcBard 9", "Wood ElfWizard 5 / Cleric 2").
  const p = at('Character portrait'), i0 = p >= 0 ? p + 1 : 0;
  f.CharacterName = L[i0] || '';
  const classes = [...new Set([...libNames('class'), ...CLASSES])].sort((a, b) => b.length - a.length).map(esc).join('|');
  const m = new RegExp(`^(.*?)\\s*((?:${classes})\\s+\\d+(?:\\s*/\\s*(?:${classes})\\s+\\d+)*)\\s*$`).exec(L[i0 + 1] || '');
  if (m) { f.RACE = m[1].trim(); f['CLASS  LEVEL'] = m[2].replace(/\s*\/\s*/g, ' / '); }

  // Ability scores: each name, then its modifier and its score (checked against each other).
  const abStart = Math.max(0, at('Ability Scores'));
  const mods = {};
  for (const a of ABIL) {
    const j = at(FULL[a], abStart); if (j < 0) continue;
    const s1 = signedAt(L, j + 1);
    let score = s1 && isNum(L[j + 1 + s1.n]) ? +L[j + 1 + s1.n] : null;
    if (score == null || modOf(score) !== s1.v) { const sc = isNum(L[j + 1]) ? +L[j + 1] : null; if (sc != null) score = sc; }   // score first, then its modifier
    if (score != null) { f[a] = String(score); mods[a] = modOf(score); }
  }
  // Proficiency bonus, speed, Hit Points.
  const pbAt = at('Proficiency Bonus');
  let pb = null;
  for (let k = pbAt + 1; pbAt >= 0 && k < pbAt + 5; k++) { const s = signedAt(L, k); if (s && /^[+\-−]/.test(L[k])) { pb = s.v; break; } }
  if (pb != null) f.ProfBonus = sg(pb);
  const spAt = at('Speed', pbAt);
  if (spAt >= 0) {
    const sp = [];
    for (let k = spAt + 1; k < spAt + 12 && k < L.length; k++) {
      const mm = /^(\d+)\s*ft\.?$/.exec(L[k]);
      if (mm) sp.push(`${mm[1]} ft. (${/^(Walking|Flying|Swimming|Climbing|Burrowing|Fly|Swim|Climb|Burrow)$/i.test(L[k - 1]) ? L[k - 1] : 'Walking'})`);
      if (/^(Inspiration|Hit Points)$/.test(L[k])) break;
    }
    if (sp.length) f.Speed = sp.join(', ');
  }
  const hpAt = at('Max hit points');
  if (hpAt >= 0 && isNum(L[hpAt + 1])) f.MaxHP = L[hpAt + 1];

  // Saving throws: the total; proficient when it's the modifier plus the proficiency bonus (or more).
  for (const a of ABIL) {
    const j = at(`${FULL[a]} Saving Throw`); if (j < 0) continue;
    const s = signedAt(L, j + 2) || signedAt(L, j + 1); if (!s) continue;
    f[`ST ${FULL[a]}`] = sg(s.v);
    if (pb != null && mods[a] != null && s.v - mods[a] >= pb) f[`${SAVE_FIELD[a]}Prof`] = 'P';
  }
  // Senses.
  for (const l of L) { const mm = /^(\d+)\s*Passive (Perception|Insight|Investigation)$/.exec(l); if (mm) f[{ Perception: 'Passive1', Insight: 'Passive2', Investigation: 'Passive3' }[mm[2]]] = mm[1]; }
  const senses = [...new Set(L.filter((l) => /^(Darkvision|Blindsight|Tremorsense|Truesight)\s+\d+\s*ft\.?$/i.test(l)))];
  if (senses.length) f.AdditionalSenses = senses.join(', ');

  // Proficiencies and languages.
  const prAt = at('Proficiencies and Languages'), prEnd = prAt >= 0 ? L.findIndex((l, k) => k > prAt && /^(Proficiencies & Training|Skills)$/.test(l)) : -1;
  if (prAt >= 0 && prEnd > prAt) {
    const sec = {}; let cur = null;
    for (let k = prAt + 1; k < prEnd; k++) { if (/^(Armor|Weapons|Tools|Languages)$/.test(L[k])) { cur = L[k].toUpperCase(); sec[cur] = []; } else if (cur) sec[cur].push(L[k]); }
    f.ProficienciesLang = Object.entries(sec).map(([k, v]) => `=== ${k} === \n${v.join(', ')}`).join('\n\n');
  }
  // Skills: the page shows totals only. Proficient when the total is the modifier plus the proficiency bonus,
  // Expertise at twice it; anything less (Jack of All Trades) is neither. A total higher still keeps its
  // proficiency and shows as a difference on the Import check.
  const skAt = at('Proficiencies & Training');
  const skEnd = skAt >= 0 ? L.findIndex((l, k) => k > skAt && /^(Additional Skills|Initiative)$/.test(l)) : -1;
  let nSk = 0;
  for (let k = Math.max(0, skAt); skAt >= 0 && k < (skEnd > 0 ? skEnd : L.length) - 1; k++) {
    if (!/^(STR|DEX|CON|INT|WIS|CHA)$/.test(L[k]) || !(L[k + 1] in SKILLS)) continue;
    const name = L[k + 1], s = signedAt(L, k + 2); if (!s) continue;
    f[SKILL_BOX[name] || name.replace(/\s+/g, '')] = sg(s.v); nSk++;
    const d = mods[L[k]] != null && pb != null ? s.v - mods[L[k]] : null;
    if (d != null) { if (d >= 2 * pb) f[`${SKILL_PROF[name] || name.replace(/\s+/g, '')}Prof`] = 'E'; else if (d >= pb) f[`${SKILL_PROF[name] || name.replace(/\s+/g, '')}Prof`] = 'P'; }
  }
  found.skills = nSk;
  // Initiative and Armor Class.
  const inAt = at('Initiative', Math.max(0, skEnd));
  if (inAt >= 0) { let k = inAt + 1; while (L[k] === 'Initiative') k++; const s = signedAt(L, k); if (s) f.Init = sg(s.v); }
  const acAt = at('Armor Class', Math.max(0, inAt));
  if (acAt >= 0) for (let k = acAt + 1; k < acAt + 4; k++) if (isNum(L[k])) { f.AC = L[k]; break; }
  // Defences: the page shows the kind (resistance, immunity…) only as a picture, so they're listed to check.
  const dfAt = at('Defenses', Math.max(0, acAt)), cdAt = dfAt >= 0 ? at('Conditions', dfAt) : -1;
  const defs = dfAt >= 0 && cdAt > dfAt ? L.slice(dfAt + 1, cdAt).filter((x) => !/^Defenses$/.test(x)) : [];
  if (defs.length) notes.push(`Defences on D&D Beyond: ${defs.join(', ')}. The pasted page doesn’t say whether each is a resistance, an immunity or a vulnerability: check them on Stats → Defences (the sheet finds the ones your features and items give).`);

  // Weapons in the Actions list: put in your hands.
  let w = 0;
  for (let k = 0; k < L.length - 1; k++) if (/^(Melee|Ranged) Weapon$/.test(L[k + 1]) && !/^Unarmed Strike$/i.test(L[k])) f[`Wpn Name${w++}`] = L[k];

  // Spellcasting: attack and save DC (shown as the number, then its label), for the first class.
  const saAt = at('Spell Attack'), dcAt = saAt >= 0 ? at('Save DC', saAt) : -1;
  if (saAt >= 0 && f['CLASS  LEVEL']) {
    const s = signedAt(L, saAt - 2)?.n === 2 ? signedAt(L, saAt - 2) : signedAt(L, saAt - 1);
    f.spellCastingClass0 = f['CLASS  LEVEL'].split(' / ')[0].replace(/\s+\d+$/, '');
    if (s) f.spellAtkBonus0 = sg(s.v);
    if (dcAt > saAt && isNum(L[dcAt - 1])) f.spellSaveDC0 = L[dcAt - 1];
  }
  // Spells: each row is its name, where it's from, then its casting time ("1A", "1BA", "1R", "1h"). A row marked
  // "1st" / "2nd" under a higher level is the same spell cast with a higher slot: skipped.
  const invAt = L.findIndex((l) => /^(My Inventory|Weight Carried:)/.test(l));
  const ftAt = L.findIndex((l, k) => k > Math.max(0, invAt) && l === 'Class Features');
  const spStart = L.findIndex((l, k) => k > Math.max(0, dcAt) && (l === 'Cantrip' || /^\d(st|nd|rd|th) Level$/.test(l)));
  const spEnd = [invAt, ftAt, L.length].filter((x) => x > spStart).sort((a, b) => a - b)[0];
  let level = 0, ns = 0, nh = 0;
  const rowStart = (k) => k + 2 < L.length && TIME.test(L[k + 2]) && !TIME.test(L[k]) && !/^(Name|Time|Range|Slots)$/.test(L[k]);
  for (let k = spStart; spStart >= 0 && k < spEnd; k++) {
    if (L[k] === 'Cantrip') { level = 0; f[`spellHeader${nh++}`] = '=== CANTRIPS ==='; continue; }
    const lv = /^(\d)(st|nd|rd|th) Level$/.exec(L[k]); if (lv) { level = +lv[1]; f[`spellHeader${nh++}`] = `=== ${lv[1]}${lv[2]} LEVEL ===`; continue; }
    if (!rowStart(k)) continue;
    if (level > 0 && L[k - 1] === 'Cast' && ORD.test(L[k - 2] || '')) { k += 2; continue; }   // cast at a higher level
    const name = L[k], source = L[k + 1], time = L[k + 2];
    let saveHit = '';
    if (/^(str|dex|con|int|wis|cha)$/i.test(L[k + 4] || '') && isNum(L[k + 5])) saveHit = `${L[k + 4].toUpperCase()} ${L[k + 5]}`;
    const rest = [];
    for (let q = k + 3; q < Math.min(spEnd, k + 11); q++) {
      if (rowStart(q) || /^(At Will|Cast|Use|\d+ C)$/.test(L[q]) || (/^\d+$/.test(L[q]) && ORD.test(L[q + 1] || ''))) break;
      rest.push(L[q]);
    }
    const i = ns++;
    f[`spellName${i}`] = name; f[`spellSource${i}`] = source; f[`spellCastingTime${i}`] = time; f[`spellRange${i}`] = rest[0] || '';
    f[`spellSaveHit${i}`] = saveHit; f[`spellNotes${i}`] = rest.filter((x) => /charge|\d\s*\/\s*(LR|SR)|^D:|^V|^S\b|^M\b/i.test(x)).join(', ');
    k += 2;
  }
  found.spells = ns;

  // Inventory: each container ("Equipment (31)", "Backpack (9)"), then rows of name, type, weight, quantity, cost and
  // sometimes notes. A "--" before a row is the empty "active" box of an item that can't be worn.
  const head = (k) => /^(.+?)\s*\((\d+)\)$/.test(L[k] || '') && /^[\d.,]+\s*lb\.?$/i.test(L[k + 1] || '');
  const attAt = at('Attuned Items');
  const invEnd = [attAt, ftAt, L.length].filter((x) => x > invAt).sort((a, b) => a - b)[0];
  const rows = [], charges = [];
  for (let k = Math.max(0, invAt); invAt >= 0 && k < invEnd; k++) {
    if (!head(k)) continue;
    k += 2; if (/^\(.*lb\)$/i.test(L[k] || '')) k++; if (L[k] === 'Inventory') k++;
    while (k < invEnd && !head(k) && !(L[k] === 'Attunement' && L[k + 1] === 'Attuned Items')) {
      if (L[k] === '--') { k++; continue; }
      if (!isType(L[k + 1])) { k++; continue; }
      const name = L[k], wt = L[k + 2], qty = L[k + 3]; k += 5;
      let note = '';
      // Notes, unless that line is the next row's name (a type, then a weight, follow it).
      const nextRow = isType(L[k + 1]) && /^([\d.,]+\s*lb\.?|--)$/i.test(L[k + 2] || '');
      if (L[k] && L[k] !== '--' && !nextRow && !head(k) && L[k] !== 'Attunement') note = L[k++];
      rows.push({ name, qty: isNum(qty) ? +qty.replace(/,/g, '') : 1, weight: /^[\d.]+/.test(wt || '') ? parseFloat(wt) : null });
      const ch = /(\d+)\s*\/\s*(\d+)\s*Charges?/i.exec(note); if (ch) charges.push({ name, left: +ch[1], max: +ch[2] });
    }
    k--;
  }
  rows.forEach((r, i) => { f[`Eq Name${i}`] = r.name; f[`Eq Qty${i}`] = String(r.qty); if (r.weight != null) f[`Eq Weight${i}`] = String(r.weight); });
  found.items = rows.length;
  if (attAt >= 0) {
    const stop = L.findIndex((l, k) => k > attAt && /^(Items Requiring Attunement|Party Items)/.test(l));
    let n = 0;
    for (let k = attAt + 1; k < (stop > 0 ? stop : attAt + 12); k++) if (isType(L[k + 1]) && !isType(L[k])) f[`Attuned Name${n++}`] = L[k];
  }
  if (invAt >= 0) notes.push('Coins: the pasted page doesn’t show them in a form the sheet can read. Add them on Items.');

  // Features & Traits: written as the PDF's text, so the same reader finds the subclass, feats and picks.
  const customs = [];
  if (ftAt >= 0) {
    const out = []; let sect = '', block = null, bg = null;
    const featNames = new Set(libNames('feat').map(fold));
    const flush = () => { if (!block) return; if (block.custom) customs.push({ name: block.name, text: block.text.join('\n'), acts: block.acts }); else out.push(`* ${block.name} • ${block.code}`, ...block.picks.map((x) => `| ${x} •`), ...block.text); block = null; };
    const isPick = (s) => s.length <= 45 && !/[.!?:,;]$/.test(s) && !ACT.test(s) && !NOISE.test(s) && !/^\(/.test(s) && !/\(\d+(st|nd|rd|th)\)$/.test(s) && !/^\d/.test(s);
    for (let k = ftAt + 1; k < L.length; k++) {
      const l = L[k];
      if (/^(.+ Features|Species Traits|Racial Traits|Feats|Background Features?)$/.test(l) && !HEAD.test(l)) { flush(); sect = l.toUpperCase(); out.push('', `=== ${sect} ===`); continue; }
      const h = HEAD.exec(l);
      if (h) { flush(); block = { name: h[1].replace(/(?<=[a-z])d(4|6|8|10|12|20)$/, '').trim(), code: h[2], picks: [], text: [], acts: [] }; continue; }
      if (l === 'From' && L[k + 1]) { const v = L[++k]; if (!CLASSES.includes(v) && !libNames('class').includes(v)) bg = bg || v; continue; }
      // A feature of your own (not from a book) in Feats: its name, then its words, the name again, or a spell it gives.
      if (sect === 'FEATS' && isPick(l) && !/\([A-Za-z ]+\)$/.test(l) && (featNames.has(fold(l)) || L[k + 1] === l || ((sentence(L[k + 1]) || /\(\d+(st|nd|rd|th)\)$/.test(L[k + 1] || '')) && (!block || NOISE.test(L[k - 1]) || sentence(L[k - 1]))))) {
        flush();
        if (featNames.has(fold(l))) block = { name: l, code: 'D&D Beyond', picks: [], text: [], acts: [] };
        else block = { name: l, custom: true, text: [], acts: [] };
        if (L[k + 1] === l) k++;
        continue;
      }
      if (!block) continue;
      const a = ACT.exec(l); if (a) { block.acts.push(a[1].trim()); continue; }
      if (NOISE.test(l)) continue;
      if (block.custom) { const sp = /^(.+?)\s*\((\d+)(st|nd|rd|th)\)$/.exec(l); block.text.push(sp ? `Gives the spell ${sp[1]} (level ${sp[2]}).` : l); continue; }
      if (isPick(l)) block.picks.push(l); else block.text.push(l);
    }
    flush();
    const ft = out.join('\n').trim();
    for (let i = 0, n = 1; i < ft.length && n <= 6; i += 3500, n++) f[`FeaturesTraits${n}`] = ft.slice(i, i + 3500);
    if (ft.length > 3500 * 6) f.FeaturesTraits6 += ft.slice(3500 * 6);
    if (bg) f.BACKGROUND = bg;
    // A feature of your own with no words of its own: the words of its action, from the Actions list ("Storm: Saving Gust").
    for (const c of customs) for (const an of c.acts) {
      const j = L.findIndex((x, k) => (x === an || x.startsWith(an + ' (')) && sentence(L[k + 1]));
      if (j >= 0 && !c.text.includes(L[j + 1])) c.text = [c.text, `${an}: ${L[j + 1]}`].filter(Boolean).join('\n');
    }
  }
  found.features = ftAt >= 0;
  const missing = [!found.spells && 'Spells', !found.items && 'Inventory', !found.features && 'Features & Traits', !found.skills && 'the main page (skills)'].filter(Boolean);
  if (missing.length) notes.push(`Not in the pasted text: ${missing.join(', ')}. Paste again with ${missing.length > 1 ? 'those tabs' : 'that tab'} open on D&D Beyond to bring ${missing.length > 1 ? 'them' : 'it'} in.`);
  return { fields: f, notes, customs, charges, found };
}

/** A pasted D&D Beyond page to a character, as the PDF import does: { character, notes }. */
export function fromDdbText(text, lib = null) {
  const r = fieldsFromText(text, lib);
  const { character: c, notes } = fromDdb(r.fields, lib);
  // Features of your own (not in the database): kept with their words, where the sheet reads them for trackers.
  for (const x of r.customs) if (!c.custom.features.some((y) => fold(y.name) === fold(x.name)) && !c.feats.some((y) => fold(y.name) === fold(x.name))) c.custom.features.push({ name: x.name, text: x.text, group: 'D&D Beyond' });
  if (r.customs.length) r.notes.push(`Features of your own from D&D Beyond, kept with their words on Features: ${r.customs.map((x) => x.name).join(', ')}.`);
  // Charges the page shows on an item ("4/5 Charges") that the database doesn't give a tracker.
  for (const ch of r.charges) {
    const it = c.inventory.find((x) => fold(x.name) === fold(ch.name)); if (!it || it.chargesKey) continue;
    const key = 'item:' + it.id;
    c.trackers.push({ key, label: `${it.name}: charges`, type: ch.max > 12 ? 'pool' : 'boxes', max: ch.max, maxFormula: null, reset: 'dawn', minLevel: null, maxLevel: null, levelFrom: null, category: null, auto: true, item: it.id, note: 'from D&D Beyond: check when it recharges' });
    it.chargesKey = key;
    r.notes.push(`${it.name}: ${ch.max} charges from D&D Beyond, recharge set to dawn as a guess. Check the item’s rules.`);
  }
  c.importCheck.from = 'D&D Beyond (pasted page)';
  c.importCheck.items.push(...r.notes.map((text) => ({ text, done: false })));
  c.migrationNotes = [...(c.migrationNotes || []), ...r.notes];
  return { character: c, notes: [...notes, ...r.notes], found: r.found };
}

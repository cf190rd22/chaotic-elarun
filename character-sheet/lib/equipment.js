/* Equipment: the weapons, armour, gear and tools tables read from the DM database's equipment
   chapters ("Weapons", "Armor", "Adventuring Gear", "Tools"), magic items read from its item
   entries, and what a character's inventory does to the sheet: Armor Class, attacks, item
   bonuses, attunement, weight and coins. Nothing here changes the database. 2024 rules. */
import { fold } from './text.js';
import { bonusOf } from './formula.js';
import { ABILITY_FROM_NAME, ABILITIES, abilityMod } from './rules-data.js';

const clean = (s) => String(s ?? '').trim();
const key = (s) => fold(String(s || '')).replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/* ---------- numbers in the tables ---------- */

/** "1/4 lb." -> 0.25, "1½ lb." -> 1.5, "58½ lb." -> 58.5, "—" or "Varies" -> null. */
export function parseWeight(s) {
  const t = clean(s).replace('½', '.5').replace('¼', '.25');
  const frac = /^(\d+)\/(\d+)\s*lb/.exec(t);
  if (frac) return +frac[1] / +frac[2];
  const m = /^(\d+(?:\.\d+)?)\s*lb/.exec(t.replace(/^(\d+)\s+\.5/, '$1.5'));
  return m ? +m[1] : null;
}
const COIN = { cp: 0.01, sp: 0.1, ep: 0.5, gp: 1, pp: 10 };
/** "1,500 GP" -> 1500, "5 SP" -> 0.5 (in gold pieces); null if it varies. */
export function parseCost(s) {
  const m = /([\d,]+(?:\.\d+)?)\s*(CP|SP|EP|GP|PP)\b/i.exec(clean(s));
  return m ? +m[1].replace(/,/g, '') * COIN[m[2].toLowerCase()] : null;
}

/* ---------- reading the equipment chapters ---------- */

/** Every tab-separated table in a text, with the heading it sits under. */
function textTables(text) {
  const out = [];
  let heading = '', cur = null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const h = /^#+\s*(.+)$/.exec(line);
    if (h) { heading = h[1].trim(); cur = null; continue; }
    if (line.includes('\t')) {
      const cells = line.split('\t').map((x) => x.trim());
      if (!cur) { cur = { heading, headers: cells, rows: [] }; out.push(cur); } else cur.rows.push(cells);
    } else if (line.trim()) cur = null;
  }
  return out;
}

/** "### Name (cost)" blocks: name -> description. */
function textBlocks(text) {
  const out = new Map();
  let name = null, buf = [];
  const flush = () => { if (name) out.set(key(name), buf.join('\n').trim()); };
  for (const line of String(text || '').split('\n')) {
    const h = /^###\s+(.+?)\s*(?:\(([^)]*)\))?\s*$/.exec(line);
    if (h) { flush(); name = h[1]; buf = []; continue; }
    if (/^#/.test(line)) { flush(); name = null; buf = []; continue; }
    if (name) buf.push(line);
  }
  flush();
  return out;
}

/** "Thrown (Range 20/60), Versatile (1d8)" -> ["Thrown (Range 20/60)", "Versatile (1d8)"]. */
const splitProps = (s) => (clean(s) === '—' || !clean(s) ? [] : clean(s).split(/,\s*(?![^()]*\))/).map((x) => x.trim()).filter(Boolean));

/** The equipment tables of a library, worked out once. */
export function equipmentTables(lib) {
  if (lib?.memo?.has('equipment')) return lib.memo.get('equipment');
  const get = (n) => lib?.find('other', n) || null;
  const weapons = new Map(), armor = new Map(), gear = new Map(), tools = new Map(), packs = new Map();
  const wEntry = get('Weapons'), aEntry = get('Armor'), gEntry = get('Adventuring Gear'), tEntry = get('Tools');

  for (const t of textTables(wEntry?.text)) {
    const cat = /(Simple|Martial)\s+(Melee|Ranged)/i.exec(t.heading);
    if (!cat || !/^name$/i.test(t.headers[0])) continue;
    for (const r of t.rows) {
      const [name, dmg, props, mastery, weight, cost] = r;
      const dm = /^(\d+(?:d\d+)?)\s+(\w+)/.exec(dmg || '');
      const properties = splitProps(props);
      const range = /Range\s+(\d+)\/(\d+)/.exec(props || '');
      const vers = /Versatile\s*\((\d+d\d+)\)/i.exec(props || '');
      weapons.set(key(name), {
        name, kind: 'weapon', category: cap(cat[1]), ranged: /ranged/i.test(cat[2]),
        damage: dm ? dm[1] : '', damageType: dm ? dm[2] : '', properties, mastery: clean(mastery) === '—' ? '' : clean(mastery),
        range: range ? `${range[1]}/${range[2]} ft` : '', versatile: vers ? vers[1] : '',
        finesse: properties.some((p) => /^finesse/i.test(p)), light: properties.some((p) => /^light/i.test(p)),
        heavy: properties.some((p) => /^heavy/i.test(p)), twoHanded: properties.some((p) => /^two-handed(?!\s*\(unless)/i.test(p)),
        thrown: properties.some((p) => /^thrown/i.test(p)), reach: properties.some((p) => /^reach/i.test(p)),
        weight: parseWeight(weight), cost: parseCost(cost), source: wEntry.source,
      });
    }
  }

  for (const t of textTables(aEntry?.text)) {
    const cat = /(Light|Medium|Heavy) Armor|Shield/i.exec(t.heading);
    if (!cat || !/^armor$/i.test(t.headers[0])) continue;
    const category = /shield/i.test(cat[0]) ? 'Shield' : cap(cat[1]);
    for (const r of t.rows) {
      const [name, acText, str, stealth, weight, cost] = r;
      if (armor.has(key(name))) continue;
      const base = parseInt(acText, 10) || 0;
      const dex = /dex/i.test(acText || '');
      const cap2 = /max\s*(\d+)/i.exec(acText || '');
      armor.set(key(name), {
        name, kind: category === 'Shield' ? 'shield' : 'armor', category, base: category === 'Shield' ? (parseInt(String(acText).replace('+', ''), 10) || 2) : base,
        dexCap: category === 'Shield' ? 0 : !dex ? 0 : cap2 ? +cap2[1] : Infinity,
        strength: parseInt(String(str).replace(/\D/g, ''), 10) || 0, stealthDisadvantage: /disadvantage/i.test(stealth || ''),
        weight: parseWeight(weight), cost: parseCost(cost), source: aEntry.source,
      });
    }
  }

  const gBlocks = textBlocks(gEntry?.text);
  for (const t of textTables(gEntry?.text)) {
    const h0 = t.headers[0];
    if (/^item$/i.test(h0)) {
      for (const [name, weight, cost] of t.rows) gear.set(key(name), { name, kind: 'gear', weight: parseWeight(weight), cost: parseCost(cost), text: gBlocks.get(key(name)) || '', source: gEntry.source });
    } else if (/^type$/i.test(h0) && /amount/i.test(t.headers[1] || '')) {
      for (const [name, amount, storage, weight, cost] of t.rows) {
        const n = +amount || 1;
        gear.set(key(name), { name, kind: 'ammunition', amount: n, storage, weight: (parseWeight(weight) ?? 0) / n, cost: (parseCost(cost) ?? 0) / n, text: gBlocks.get(key('Ammunition')) || '', source: gEntry.source });
      }
    } else if (/^(focus|symbol)$/i.test(h0)) {
      const group = /holy/i.test(t.heading) ? 'Holy Symbol' : /druid/i.test(t.heading) ? 'Druidic Focus' : 'Arcane Focus';
      for (const [form, weight, cost] of t.rows) {
        const short = form.replace(/\s*\(.*$/, '');
        gear.set(key(`${group} (${short})`), { name: `${group} (${short})`, kind: 'gear', weight: parseWeight(weight), cost: parseCost(cost), text: gBlocks.get(key(group)) || '', source: gEntry.source, focus: group });
      }
    }
  }
  // Packs: "A Burglar’s Pack contains the following items: Backpack, Ball Bearings, 10 Candles, … and Waterskin."
  for (const [k, text] of gBlocks) {
    const m = /contains the following items:\s*(.+?)\.?\s*$/m.exec(text);
    if (/pack$/.test(k) && m) packs.set(k, listItems(m[1]));
  }

  const tBlocks = textBlocks(tEntry?.text);
  for (const [k, text] of tBlocks) {
    const nameLine = (tEntry.text.match(new RegExp('^###\\s+(.+?)\\s*\\(([^)]*)\\)', 'gm')) || []).find((l) => key(l.replace(/^###\s+/, '').replace(/\s*\(.*$/, '')) === k);
    const name = nameLine ? nameLine.replace(/^###\s+/, '').replace(/\s*\(.*$/, '') : k;
    const cost = nameLine ? parseCost(nameLine) : null;
    const w = /Weight:\s*([^\n]+?lb\.)/.exec(text);
    const ab = /Ability:\s*(\w+)/.exec(text);
    tools.set(k, { name, kind: 'tool', weight: w ? parseWeight(w[1]) : null, cost, ability: ab ? ABILITY_FROM_NAME[ab[1].toLowerCase()] : null, text, source: tEntry.source });
  }
  // Musical instruments and other variants: "Variants: Bagpipes (30 GP, 6 lb.), drum (6 GP, 3 lb.), …"
  for (const block of String(tEntry?.text || '').split(/\n(?=[A-Z][^\n]*\((?:Varies|\d[^)]*)\)\s*\n)/)) {
    const head = /^([A-Z][^\n(]*?)\s*\((?:Varies|[^)]*)\)/.exec(block.trim());
    const vars = /Variants:\s*(.+)/.exec(block);
    if (!head || !vars) continue;
    for (const v of vars[1].split(/,\s*(?![^()]*\))/)) {
      const m = /^([^(]+?)\s*\(([^)]*)\)/.exec(v.trim());
      if (!m) continue;
      const name = cap(m[1].trim());
      tools.set(key(name), { name, kind: 'tool', group: head[1].trim(), weight: parseWeight((/[\d½/.]+\s*lb\./.exec(m[2]) || [''])[0]), cost: parseCost(m[2]), ability: null, text: block.trim(), source: tEntry.source });
    }
  }
  const out = { weapons, armor, gear, tools, packs, loaded: !!(wEntry || aEntry || gEntry || tEntry) };
  lib?.memo?.set('equipment', out);
  return out;
}
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1).toLowerCase();

/* ---------- names ---------- */

const PLURAL = (w) => w.replace(/ies$/, 'y').replace(/(ch|sh|x|ss)es$/, '$1').replace(/([^s])s$/, '$1');
/** Find a mundane record by name: "Daggers", "Plate", "Iron Pot", "Traveler’s Clothes", "Oil (3 flasks)". */
export function mundane(tables, name) {
  const full = key(name);
  const n = key(String(name || '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s*,?\s*\+\d\s*$/, '').replace(/^\+\d\s+/, ''));
  if (!n) return null;
  const words = n.split(' ');
  const last = words[words.length - 1], rest = words.slice(0, -1).join(' ');
  const tries = [full, n, PLURAL(n), n + 's', n + ' armor', n.replace(/ set$/, ''), n.replace(/ armor$/, ''),
    rest ? `${last} ${rest}` : null, rest ? `${PLURAL(last)} ${rest}` : null, words.length > 2 ? `${rest.split(' ').slice(1).join(' ')} ${words[0]}`.trim() : null,
    words.length > 1 ? `${words.slice(1).join(' ')} ${words[0]}` : null, words.length > 1 ? `${PLURAL(words.slice(1).join(' '))} ${words[0]}` : null].filter(Boolean);
  for (const t of tries) for (const m of [tables.weapons, tables.armor, tables.gear, tables.tools]) if (m.has(t)) return m.get(t);
  return null;
}

/** "Backpack, Ball Bearings, 10 Candles, 7 flasks of Oil, 5 days of Rations, and Waterskin" -> [{ name, qty, detail }]. */
export function listItems(text) {
  return String(text || '').split(/,\s*(?![^()]*\))(?:and\s+)?|\s+and\s+(?=[A-Z\d])/).map((x) => x.trim().replace(/^and\s+/, '').replace(/\.$/, '')).filter(Boolean).map((t) => {
    let qty = 1, name = t, detail = '';
    const lead = /^(\d+)\s+(?:(?:flasks?|days?|sheets?|pieces?|feet)\s+of\s+)?(.+)$/i.exec(name);
    if (lead) { qty = +lead[1]; name = lead[2]; }
    const par = /^(.+?)\s*\(([^)]*)\)$/.exec(name);
    if (par) {
      name = par[1];
      const n = /^(\d+)\s+(flasks?|sheets?|days?|pieces?)/i.exec(par[2]);
      if (n) qty = +n[1]; else detail = par[2];
    }
    if (qty > 1 && !/s$/.test(name) === false) name = name.replace(/(?<=[a-z])s$/, '').replace(/che$/, 'ch').replace(/Torche$/, 'Torch').replace(/Pouche$/, 'Pouch');
    return { name: name.trim(), qty, detail };
  });
}

/* ---------- starting equipment ---------- */

/** "Choose A or B: (A) …, and 15 GP; or (B) 75 GP" -> [{ label, items: [{ name, qty, detail }], gp }]. */
export function startingOptions(text) {
  const t = String(text || '');
  const parts = [...t.matchAll(/\(([A-C])\)\s*(.+?)(?=;\s*(?:or\s+)?\([A-C]\)|$)/g)];
  if (!parts.length) return [];
  return parts.map(([, label, body]) => {
    const list = listItems(body.replace(/;?\s*$/, ''));
    let gp = 0;
    const items = [];
    for (const it of list) {
      const coin = /^(\d[\d,]*)\s*GP$/i.exec(it.qty > 1 ? `${it.qty} ${it.name}` : it.name);
      if (coin) gp += +coin[1].replace(/,/g, ''); else items.push(it);
    }
    return { label, items, gp, text: body.trim() };
  });
}

/** The class's or background's equipment text: the field on the entry, or on another book's entry of the same name. */
export function equipmentText(lib, type, name) {
  const field = type === 'class' ? 'Starting Equipment' : 'Equipment';
  const first = lib.find(type, name);
  if (first?.fields?.[field]) return first.fields[field];
  const other = lib.all(type).find((e) => fold(e.name) === fold(name) && e.fields?.[field]);
  return other ? other.fields[field] : '';
}

/* ---------- magic items ---------- */

/** What a magic item entry says about itself, read from its fields and text. */
export function magicInfo(entry) {
  if (!entry) return null;
  const f = entry.fields || {}, t = String(entry.text || '');
  const type = clean(f.Type);
  const baseM = /^(Weapon|Armor)\s*\(([^)]*)\)/i.exec(type);
  let baseChoices = null, base = null, pair = null;
  if (baseM) {
    // "crossbow, hand" is the book's way of writing one weapon (Hand Crossbow), not a choice of two.
    const inverted = /^(crossbow), (hand|heavy|light)$/i.exec(baseM[2]);
    const inner = inverted ? `${inverted[2]} ${inverted[1]}` : baseM[2];
    // "Weapon (dagger and shortsword)": a pair of weapons (Hour and Minute), each its own attack.
    const pairM = /^([a-z][a-z ]*?) and ([a-z][a-z ]*)$/i.exec(inner);
    if (/^any\b/i.test(inner) || /,|\bor\b/.test(inner)) baseChoices = { kind: baseM[1].toLowerCase(), rule: inner };
    else if (pairM) { pair = [pairM[1], pairM[2]]; base = pairM[1]; }
    else base = inner;
  }
  // "This staff can be wielded as a magic Quarterstaff that grants a +2 bonus…": a weapon on that base.
  const wielded = !base && !baseChoices && !/^armor/i.test(type) ? /\bwielded as an? (?:magic )?([A-Z][a-z]+(?: [A-Z][a-z]+)?)\b/.exec(t) : null;
  if (wielded) base = wielded[1];
  // "Weapon (arrow or bolt)", "Weapon (Bullet)", "Weapon (Any Ammunition)": ammunition, fired from a weapon, not one itself.
  const ammo = /^weapon\s*\((?:any )?(?:arrows?|bolts?|bullets?|needles?|ammunition)(?:\s+or\s+(?:arrows?|bolts?|bullets?|needles?))?\)/i.test(type);
  const att = clean(f.Attunement);
  // "has 7 charges", "has seven charges", or a roll for how many it has ("has 1d3 charges", "has 1d8 + 1 charges").
  // Also "These boots have 4 charges", "gains 8 charges", "contain 2 charges", "a total of 7 charges", "1 charge",
  // "expend 1 of its 3 charges".
  // Charges that build up as you fight ("gains 1 charge whenever you hit", "can hold up to 10 charges") count up, not down:
  // no tracker for those. "10 holly berries that each contain 1 charge": 10.
  const buildUp = /\bgains? (?:1|one) charge\b|\bcan (?:have|hold) up to \d+ charges|up to a maximum of \d+ charges/i.test(t);
  const each = /\bhas (\d+) [a-z ]+? that each contains? (?:1|one) charge\b/i.exec(t);
  // Charges that build up: a tracker that counts up from empty to its most ("can hold up to 10 charges"), starting at a
  // roll where it says ("has 1d3 charges when found"), emptied by a rest where it says ("loses its charges whenever you
  // finish a short or long rest").
  const upTo = buildUp ? /\bcan (?:have|hold) up to (\d+) charges|up to a maximum of (\d+) charges/i.exec(t) : null;
  const upStart = upTo ? /\bhas (\d+d\d+(?:\s*[+−-]\s*\d+)?) charges when (?:found|you find it)/i.exec(t) : null;
  const upLose = upTo ? /\bloses? (?:all )?(?:of )?(?:its |their )?(?:stored )?charges (?:whenever|when) you finish an? (short or long|long|short) rest/i.exec(t) : null;
  const built = upTo ? { max: +(upTo[1] || upTo[2]), buildUp: true, reset: '', regain: null,
    ...(upStart ? { roll: upStart[1].replace(/−/g, '-').replace(/\s+/g, ' ') } : {}),
    ...(upLose ? { emptyOn: /short/i.test(upLose[1]) ? 'short' : 'long' } : {}) } : null;
  const charges = buildUp ? null : each || /\b(?:has|have|gains|contains?|holds?|starts with)(?: a total of| a collective)? (\d+d\d+(?:\s*[+−-]\s*\d+)?|\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|fifty) charges?\b/i.exec(t)
    || /\b\d+ of its (\d+) charges\b/i.exec(t);
  const chargesRoll = charges && /d/.test(charges[1]) ? charges[1].replace(/−/g, '-').replace(/\s+/g, ' ') : null;
  // When they come back: daily at dawn, dusk or midday, or on a Long Rest. Nothing said: they don't come back by themselves
  // (a Talisman of Pure Good, a Scarab of Protection, a Luck Blade's Wish charges).
  const regain = /(?:regains?|regrows?) (\d+d\d+(?:\s*\+\s*\d+)?|all|\d+|its|their|the)[^.]*?(?:expended |missing )?(?:charges?|berries)[^.]*?(?:daily )?(?:at (dawn|dusk|midday)|(when you finish a long rest|long rest))/i.exec(t)
    || /charges?,? (?:which|that) (?:it|they) regains? (all)?\s*(?:daily )?(?:at (dawn|dusk|midday)|(when you finish a long rest))/i.exec(t);
  const fixedBonus = /\+(\d) bonus to attack (?:rolls )?and damage rolls/i.exec(t);
  const acBonus = /(?:gain|have) a \+(\d) bonus to Armor Class(?![^.]*\bagainst\b)/i.exec(t);
  const acAgainst = /\+(\d) bonus to Armor Class against ([^.]+?)(?:\s+while\b[^.]*)?\./i.exec(t);
  const saveBonus = /\+(\d) bonus to (?:Armor Class and |ability checks and )?saving throws/i.exec(t);
  // "+1 bonus to ability checks and saving throws" (Stone of Good Luck).
  const checkBonus = /\+(\d) bonus to ability checks and saving throws/i.exec(t);
  // Spell attack / save DC items: a fixed "+1 bonus to spell attack rolls" or one set by rarity (Wand of the War Mage).
  const spellAtk = /bonus to spell attack rolls/i.test(t);
  const spellFixed = /\+(\d) bonus to spell attack rolls/i.exec(t);
  const spellDc = /bonus to spell attack rolls and to the saving throw DCs/i.test(t);
  const spellOnly = /saving throw DCs of your (\w+) spells/i.exec(t);
  // An entry that holds many kinds ("Ioun Stone", rarity varies) does nothing until the item says which.
  const varies = /varies/i.test(clean(f.Rarity));
  const setScore = /Your (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?: score)? (?:is|becomes) (\d+)/i.exec(t);
  return {
    name: entry.name, type, rarity: clean(f.Rarity), source: entry.source,
    attunement: att ? (/^required$/i.test(att) ? 'Required' : att) : null,
    base, baseChoices, pair, isWeapon: (/^weapon/i.test(type) && !ammo) || !!wielded, isAmmo: ammo, isArmor: /^armor/i.test(type) && !/shield/i.test(type), isShield: /shield/i.test(type),
    variableBonus: /\(\+1\)/.test(f.Rarity || ''),
    weaponBonus: fixedBonus ? +fixedBonus[1] : 0,
    acBonus: acBonus && !varies ? +acBonus[1] : 0,
    checkBonus: checkBonus && !varies ? +checkBonus[1] : 0,
    spell: spellAtk && !varies ? { fixed: spellFixed ? +spellFixed[1] : null, dc: spellDc, only: spellOnly && !/^your$/i.test(spellOnly[1]) ? spellOnly[1] : null } : null,
    acOnlyUnarmored: /no armor and using no Shield/i.test(t),
    // Armour made of something that takes away what the armour normally brings (Mithral: no Stealth Disadvantage and no
    // Strength requirement; Elven Chain: anyone counts as trained with it).
    ...armourExceptions(t),
    acConditional: acAgainst ? `+${acAgainst[1]} AC against ${acAgainst[2]}` : null,
    saveBonus: saveBonus && !varies ? +saveBonus[1] : 0,
    setScore: setScore ? { ab: ABILITY_FROM_NAME[setScore[1].toLowerCase()], value: +setScore[2] } : null,
    charges: built || (charges ? { max: chargesRoll ? diceMax(chargesRoll) : wordNum(charges[1]), ...(chargesRoll ? { roll: chargesRoll } : {}), reset: regain ? (regain[2] ? regain[2].toLowerCase() : 'long') : '', regain: regain ? (/^(its|their|the)$/i.test(regain[1] || '') || !regain[1] ? 'all' : regain[1]) : null } : null),
    consumable: /^(potion|scroll)/i.test(type) || /\bammunition\b/i.test(type),
    once: onceProperties(t),
    text: t,
  };
}
/** An item's properties that work once, then not again until the next dawn or dusk ("Once this property is used, it
 * can't be used again until the next dawn"), each named by its paragraph's heading ("Tree Form.") where it has one.
 * Spells cast from an item are left to the item's spells, which track their own once-a-dawn casts. */
export function onceProperties(t) {
  const out = [], minor = /^(?:of|the|and|a|an|to|in|on|or)$/;
  for (const para of String(t || '').split('\n')) {
    const sents = para.split(/(?<=\.)\s+/);
    const h = /^([^.]{2,40})\.$/.exec(sents[0] || ''), words = h ? h[1].trim().split(/\s+/) : [];
    const head = h && words.length <= 4 && words.every((w, i) => /^[A-Z]/.test(w) || (i && minor.test(w))) ? h[1].trim() : null;
    sents.forEach((x, i) => {
      const m = /\b(?:can[’']?t|cannot)\b[^.]*\bagain until the next (dawn|dusk)\b/i.exec(x);
      if (!m) return;
      if (/\bcast\b/i.test(x) || /\bcast (?:the |either )?[A-Z]/.test(sents.slice(Math.max(0, i - 2), i).join(' '))) return;
      if (out.some((o) => o.para === para)) return;
      out.push({ name: head, reset: m[1].toLowerCase(), para });
    });
  }
  const seen = {};
  return out.map(({ name, reset }) => { const n = name || `Once a ${reset}`; seen[n] = (seen[n] || 0) + 1; return { name: seen[n] > 1 ? `${n} ${seen[n]}` : n, reset }; });
}
/** What a magic armour's text takes away from the base armour's rules. */
export function armourExceptions(t) {
  const s = String(t || '').replace(/[’‘]/g, "'");
  const out = {};
  for (const sent of s.split(/(?<=\.)\s+/)) {
    const neg = /\b(?:doesn't|does not|no longer|don't|do not|isn't|is not|without)\b|\bnot (?:impose|have|subject)/i.test(sent) || /\bdoesn't\.?$/i.test(sent);
    if (!neg) continue;
    if (/Disadvantage on Dexterity \(Stealth\)|Stealth\)? checks/i.test(sent)) out.noStealthDis = true;
    if (/Strength requirement|Strength score requirement/i.test(sent)) out.noStrength = true;
  }
  if (/Critical Hit against you becomes a normal hit/i.test(s)) out.critNormal = true;
  if (/considered (?:trained|proficient) with (?:this|the) armor|(?:trained|proficient) with this armor even if/i.test(s)) out.anyTrained = true;
  return out;
}
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20, fifty: 50 };
/** The highest a roll can give: '1d8 + 1' → 9, '1d4 - 1' → 3. */
const diceMax = (e) => { const m = /(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?/.exec(e); return m ? +m[1] * +m[2] + (m[3] === '-' ? -1 : 1) * (+m[4] || 0) : 0; };
const wordNum = (w) => WORDS[String(w).toLowerCase()] ?? (parseInt(w, 10) || 0);

/** Weapons or armour a magic item can be made from ("Any Simple or Martial", "Longsword or Rapier", "Any Medium or Heavy, Except Hide Armor"). */
export function baseOptions(tables, info) {
  if (!info?.baseChoices) return [];
  const rule = info.baseChoices.rule;
  if (info.baseChoices.kind === 'weapon') {
    const all = [...tables.weapons.values()];
    if (/any ammunition/i.test(rule)) return [...tables.gear.values()].filter((g) => g.kind === 'ammunition');
    if (/^any\b/i.test(rule)) {
      return all.filter((w) => (/simple|martial/i.test(rule) ? new RegExp(w.category, 'i').test(rule) : true)
        && (/melee/i.test(rule) ? !w.ranged : true) && (/slashing/i.test(rule) ? /slashing/i.test(w.damageType) : true));
    }
    const names = rule.split(/,\s*(?:or\s+)?|\s+or\s+/).map(key);
    return all.filter((w) => names.includes(key(w.name)));
  }
  const all = [...tables.armor.values()].filter((a) => a.kind === 'armor');
  const except = /except ([^,]+)$/i.exec(rule);
  const cats = ['Light', 'Medium', 'Heavy'].filter((c) => new RegExp('\\b' + c + '\\b', 'i').test(rule));
  if (/^any\b/i.test(rule)) return all.filter((a) => (!cats.length || cats.includes(a.category)) && !(except && key(except[1]) === key(a.name)));
  const names = rule.split(/,\s*(?:or\s+)?|\s+or\s+/).map(key);
  return all.filter((a) => names.includes(key(a.name)) || names.includes(key(a.name.replace(/ Armor$/, ''))));
}

/* ---------- an inventory item, resolved ---------- */

/** What one inventory item is: its magic entry (if any), its weapon / armour / gear record, and its numbers. */
export function resolveItem(lib, tables, it) {
  const magicEntry = it.entry ? (lib.find('item', it.entry) || null) : (it.custom ? null : lib.find('item', it.name));
  const magic = magicInfo(magicEntry);
  const baseName = it.base || magic?.base || null;
  // A base its entry names that isn't on the tables ("Weapon (simple melee)"): the item's own name, if that is
  // a weapon or armour there (a library entry called "Dagger" must not lose the Dagger's 1d4, Finesse, Thrown).
  const rec = (baseName ? mundane(tables, baseName) : null) || mundane(tables, it.name);
  const pairRecs = !it.base && magic?.pair ? magic.pair.map((n) => mundane(tables, n)) : null;
  const bonusFromName = /\+1,\s*\+2,?\s*or\s*\+3/i.test(it.name || '') ? null : /(?:^|\s|,)\+(\d)\b/.exec(it.name || '');   // "+1, +2, or +3": not set yet
  // Magic ammunition ("Weapon (arrow)") is ammunition: fired from a bow, not an attack of its own.
  const kind = rec?.kind === 'ammunition' || magic?.isAmmo ? 'ammunition' : rec?.kind === 'weapon' || magic?.isWeapon ? 'weapon' : rec?.kind === 'shield' || magic?.isShield ? 'shield' : rec?.kind === 'armor' || magic?.isArmor ? 'armor' : magic ? 'magic' : rec?.kind || 'gear';
  const fighting = ['weapon', 'armor', 'shield', 'ammunition'].includes(kind);
  const bonus = !fighting ? 0 : it.bonus != null && it.bonus !== '' ? +it.bonus : bonusFromName ? +bonusFromName[1] : magic ? (kind === 'weapon' || kind === 'ammunition' ? magic.weaponBonus : magic.acBonus) : 0;
  const unitWeight = it.weight != null && it.weight !== '' ? +it.weight : rec?.weight ?? null;
  // Needs attunement: set by hand on the item, else its database entry, else its own description (an old sheet's
  // item: "requires attunement", "without being attuned to it").
  const needs = it.attune === true || it.attune === false ? it.attune
    : magic ? !!magic.attunement : /requires? attunement|without being attuned|attuned to (?:it|this)/i.test(it.desc || '');
  return {
    item: it, magic, rec, kind, bonus: bonus || 0, ...(pairRecs && pairRecs.every(Boolean) ? { pairRecs } : {}),
    needsAttunement: needs, attuned: !!it.attuned,
    active: (!needs || !!it.attuned),
    unitWeight, weight: unitWeight == null ? 0 : unitWeight * (+it.qty || 1),
    text: magic?.text || rec?.text || '',
  };
}

/* ---------- what the inventory does to the sheet ---------- */

/** Ability scores set by items ("Your Strength is 19 while you wear these gauntlets"), and save bonuses. Worked out before modifiers. */
export function itemScoreEffects(c, lib) {
  const tables = equipmentTables(lib);
  const out = { set: {}, saveBonus: [], checkBonus: [], spell: [], resolved: [] };
  for (const it of c.inventory || []) {
    const r = resolveItem(lib, tables, it);
    out.resolved.push(r);
    if (!r.magic || !r.active || !it.equipped) continue;
    if (r.magic.setScore) { const { ab, value } = r.magic.setScore; out.set[ab] = Math.max(out.set[ab] || 0, value); }
    if (r.magic.saveBonus) out.saveBonus.push({ source: it.name, value: r.magic.saveBonus });
    if (r.magic.checkBonus) out.checkBonus.push({ source: it.name, value: r.magic.checkBonus });
    if (r.magic.spell) {
      // The bonus: fixed in the text, else the item's own +N (set by hand or in its name), else its rarity.
      // A name listing every bonus ("Wand of the War Mage, +1, +2, or +3") says nothing about this one.
      const fromName = /\+\d,\s*\+\d/.test(it.name || '') ? null : /(?:^|\s|,)\+(\d)\b/.exec(it.name || '');
      const rar = String(it.rarity || '').toLowerCase();
      const value = r.magic.spell.fixed ?? (it.bonus != null && it.bonus !== '' ? +it.bonus : fromName ? +fromName[1]
        : rar === 'very rare' ? 3 : rar === 'rare' ? 2 : 1);
      out.spell.push({ source: it.name, value, dc: r.magic.spell.dc, only: r.magic.spell.only });
    }
  }
  return out;
}

/**
 * Armor Class and its parts (2024): worn armour (with its Dexterity cap) or the best unarmoured
 * formula, a Shield, magic bonuses, items such as a Ring of Protection, the Defense fighting style,
 * and the character's own bonuses. Also the warnings armour brings.
 */
export function armorClass(c, lib, ctx) {
  const { mods, scores, featureTexts = [], featNames = [], resolved, proficiencies = {} } = ctx;
  const eq = resolved.filter((r) => r.item.equipped);
  const body = eq.find((r) => r.kind === 'armor');
  const shield = eq.find((r) => r.kind === 'shield');
  const parts = [], notes = [];
  const flags = { stealthDis: null, untrained: null, strShort: null };
  let base;
  if (body) {
    const a = body.rec || { base: 10, dexCap: Infinity, category: null };   // armour not on the tables: its type isn't known (Edit → Works as)
    const dex = Math.min(mods.DEX, a.dexCap);
    base = a.base + dex;
    parts.push({ source: body.item.name, value: a.base }, ...(a.dexCap ? [{ source: `Dexterity${Number.isFinite(a.dexCap) ? ` (max ${a.dexCap})` : ''}`, value: dex }] : []));
    if (body.bonus) { base += body.bonus; parts.push({ source: `${body.item.name} bonus`, value: body.bonus }); }
    const ex = { ...armourExceptions(body.item.desc || body.item.description || ""), ...(body.magic || {}) };
    if (a.strength && scores.STR < a.strength && !ex.noStrength) { flags.strShort = a.name; notes.push(`${a.name} needs Strength ${a.strength}: your Speed is 10 feet lower.`); }
    if (ex.critNormal) notes.push(`${body.item.name}: a Critical Hit against you becomes a normal hit.`);
    if (a.stealthDisadvantage && ex.noStealthDis) notes.push(`${body.item.name}: no Disadvantage on Stealth, though ${a.name} normally has it.`);
    else if (a.stealthDisadvantage) { flags.stealthDis = a.name; notes.push(`${a.name}: Disadvantage on Dexterity (Stealth) checks.`); }
    if (a.category && !ex.anyTrained && !trained(proficiencies.armor, a.category)) flags.untrained = `${a.category} armor`;
    if (a.category && !ex.anyTrained && !trained(proficiencies.armor, a.category)) notes.push(`You aren’t trained with ${a.category} armor: Disadvantage on Strength and Dexterity d20 tests, and you can’t cast spells.`);
  } else {
    // Unarmored Defense (Barbarian, Monk) and Draconic Resilience: 10 + Dexterity + another modifier.
    const options = [{ source: 'No armor: 10 + Dexterity', value: 10 + mods.DEX, ab: null }];
    for (const t of featureTexts) {
      const m = /Armor Class equals 10 plus your Dexterity(?: modifier)?(?:,)? and (?:your )?(Constitution|Wisdom|Charisma) modifiers?/i.exec(t.text) || /Armor Class equals 10 plus your Dexterity and (Constitution|Wisdom|Charisma) modifiers/i.exec(t.text);
      if (!m) continue;
      const ab = ABILITY_FROM_NAME[m[1].toLowerCase()];
      if (/not wielding a Shield|and using no Shield|without (?:a )?Shield/i.test(t.text) && shield) continue;
      options.push({ source: `${t.name}: 10 + Dexterity + ${m[1]}`, value: 10 + mods.DEX + mods[ab], ab });
    }
    const best = options.reduce((a, b) => (b.value > a.value ? b : a));
    base = best.value;
    parts.push({ source: best.source, value: best.value });
  }
  let ac = base;
  if (shield) {
    const v = (shield.rec?.base || 2) + (shield.bonus || 0);
    ac += v; parts.push({ source: shield.item.name, value: v });
    if (!trained(proficiencies.armor, 'Shield')) flags.untrained = flags.untrained || 'Shields';
    if (!trained(proficiencies.armor, 'Shield')) notes.push('You aren’t trained with Shields: Disadvantage on Strength and Dexterity d20 tests, and you can’t cast spells.');
  }
  for (const r of eq) {
    if (r.magic?.acConditional && r.active && (r === body || r === shield || !['armor', 'shield'].includes(r.kind))) notes.push(`${r.item.name}: ${r.magic.acConditional}.`);
    if (r.kind === 'armor' || r.kind === 'shield' || !r.magic || !r.active || !r.magic.acBonus) continue;
    if (r.magic.acOnlyUnarmored && (body || shield)) { notes.push(`${r.item.name} does nothing while you wear armor or use a Shield.`); continue; }
    ac += r.magic.acBonus; parts.push({ source: r.item.name, value: r.magic.acBonus });
  }
  if (body && featNames.some((n) => /^defense$/i.test(n))) { ac += 1; parts.push({ source: 'Defense', value: 1 }); }
  const extraWorn = eq.filter((r) => (r.kind === 'armor' && r !== body) || (r.kind === 'shield' && r !== shield));
  if (extraWorn.length) notes.push(`Only one armour and one Shield count: ${extraWorn.map((r) => r.item.name).join(', ')} ignored.`);
  for (const r of eq) if (r.needsAttunement && !r.attuned && (r.magic?.acBonus || r.magic?.saveBonus || r.magic?.setScore || r.magic?.checkBonus || r.magic?.spell)) notes.push(`${r.item.name} needs attunement before it works.`);
  return { ac, parts, notes, flags, armor: body ? body.item.name : null, armorCategory: body ? (body.rec?.category || 'armor') : null, shield: shield ? shield.item.name : null, heavySpeedPenalty: !!(body?.rec?.strength && scores.STR < body.rec.strength) };
}
const trained = (list, category) => (list || []).some((x) => new RegExp('\\b' + (category === 'Shield' ? 'shields?' : String(category).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) + '\\b', 'i').test(x) || /\ball armor\b/i.test(x));

/** Is the character proficient with this weapon? (Simple / Martial, a named weapon, or "Martial weapons that have the Finesse or Light property".) */
export function weaponProficient(profs, w) {
  if (!w) return false;
  for (const p of profs || []) {
    const t = fold(p);
    if (key(p) === key(w.name) || key(p) === key(w.name) + 's' || PLURAL(key(p)) === key(w.name)) return true;
    const anyCat = /^(?:all )?(?:melee|ranged) weapons/i.test(t);   // "Ranged weapons", whatever the category
    const cat = anyCat || new RegExp('\\b' + String(w.category).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(t);
    if (!cat) continue;
    if (/\bmelee\b/i.test(t) && w.ranged) continue;
    if (/\branged\b/i.test(t) && !w.ranged) continue;
    const not = /(?:don[’']t|do not|doesn[’']t|without) (?:have )?the ([\w-]+)(?: or ([\w-]+))? propert/i.exec(p);
    if (not) { const bad = [not[1], not[2]].filter(Boolean).map((x) => x.toLowerCase()); if (w.properties.some((x) => bad.some((y) => x.toLowerCase().startsWith(y)))) continue; return true; }
    const cond = /that have the (\w+)(?: or (\w+))? propert/i.exec(p);
    if (!cond) return true;
    const want = [cond[1], cond[2]].filter(Boolean).map((x) => x.toLowerCase());
    if (w.properties.some((x) => want.some((y) => x.toLowerCase().startsWith(y)))) return true;
  }
  return false;
}

/** Attacks with equipped weapons, plus an Unarmed Strike. */
export function weaponAttacks(c, lib, ctx) {
  const { mods, pb, d20 = 0, resolved, featureTexts = [], featNames = [], proficiencies = {}, masteries = [], martialArtsDie = null, adj = {} } = ctx;
  const has = (n) => featNames.some((x) => fold(x) === fold(n));
  const monk = featureTexts.some((t) => /^martial arts$/i.test(t.name));
  const out = [];
  const shieldOn = resolved.some((r) => r.kind === 'shield' && r.item.equipped);
  // A pair of weapons in one item (Hour and Minute): an attack for each.
  const each = resolved.flatMap((r) => (r.pairRecs ? r.pairRecs.map((rec, i) => ({ ...r, rec, pairIdx: i })) : [r]));
  for (const r of each) {
    if (r.kind !== 'weapon' || !r.item.equipped) continue;
    const w = (r.rec?.category && (!r.rec.kind || r.rec.kind === 'weapon') && r.rec) || { name: r.item.name, category: 'Simple', ranged: false, damage: '', damageType: '', properties: [], mastery: '', finesse: false, thrown: false, twoHanded: false };
    const monkWeapon = monk && !w.ranged && (w.category === 'Simple' || (w.category === 'Martial' && w.light));
    let ab = w.ranged ? 'DEX' : 'STR';
    if (w.finesse || monkWeapon) ab = mods.DEX > mods.STR ? 'DEX' : 'STR';
    if (mods[r.item.ability] !== undefined) ab = r.item.ability;   // the player's fix (Edit on Items)
    // The player can say outright (a DM ruling, a feat the sheet doesn't read): item.proficient true or false.
    const prof = r.item.proficient === true || r.item.proficient === false ? r.item.proficient : weaponProficient(proficiencies.weapons, w);
    const archery = w.ranged && has('Archery') ? 2 : 0;
    // A mode's bonus for some attacks only (Rage: Strength attacks): by the ability this attack uses, or melee / ranged.
    const by = (g) => (+((adj[g] || {})[ab]) || 0) + (+((adj[g] || {})[w.ranged ? 'ranged' : 'melee']) || 0) + (monkWeapon ? +((adj[g] || {}).monk) || 0 : 0);
    const fv = { ...mods, PROF: pb, LVL: (c.levels || []).length };   // the player's +DEX / +PROF fixes
    const attack = mods[ab] + (prof ? pb : 0) + r.bonus + archery + d20 + (+adj.attack || 0) + by('attackBy') + bonusOf(r.item.hitAdj, fv);
    // The player's own numbers for this weapon (Edit on Items): damage dice, type, an extra die, range.
    const own = r.item, ownDice = /^\d*d\d+$/i.test(String(own.dmgDice || '').trim()) ? String(own.dmgDice).trim().toLowerCase() : '';
    let dice = ownDice || w.damage;
    if (monkWeapon && martialArtsDie && dieSize(martialArtsDie) > dieSize(dice)) dice = '1' + martialArtsDie.replace(/^1?/, '').toLowerCase().replace(/^d/, 'd');
    // Damage a feature adds to these attacks (read from its text; a new reading is marked for review).
    const monkW = !w.ranged && (w.category === 'Simple' || (w.category === 'Martial' && w.light));
    const fds = (ctx.featDmg || []).filter((x) => dmgFits(x.tg, { ranged: !!w.ranged, monkW, heavy: !!w.heavy || /\bHeavy\b/.test((w.properties || []).join(' ')), finesse: !!w.finesse, thrown: !!w.thrown }));
    const flat = fds.reduce((t, x) => t + x.v, 0) + mods[ab] + r.bonus + (+adj.damage || 0) + by('damageBy') + (w.thrown && has('Thrown Weapon Fighting') ? 2 : 0) + bonusOf(r.item.dmgAdj, fv);
    const extras = [];
    if (!w.ranged && !w.twoHanded && has('Dueling')) extras.push('+2 damage with Dueling when it’s your only weapon');
    if (has('Great Weapon Fighting') && !w.ranged && (w.twoHanded || w.versatile)) extras.push('Great Weapon Fighting: treat 1s and 2s on damage dice as 3s (two-handed)');
    // A Versatile weapon is held in one hand or two (the player says which; with a Shield, one): only that damage shows.
    const grip = w.versatile ? (r.item.grip === 'one' || r.item.grip === 'two' ? r.item.grip : shieldOn ? 'one' : 'two') : (w.twoHanded ? 'two' : null);
    if (!ownDice && w.versatile && grip === 'two' && dieSize(w.versatile) >= dieSize(dice)) dice = w.versatile;
    const xDice = /^\d*d\d+$/i.test(String(own.xDice || '').trim()) ? String(own.xDice).trim().toLowerCase() : '';
    if (xDice) extras.unshift(`+${xDice}${own.xType ? ' ' + own.xType : ''} (your own)`);
    if (grip === 'two' && shieldOn) extras.push('Held in two hands: you can’t use your Shield with it');
    const mastery = w.mastery && (r.item.mastery === true || (r.item.mastery !== false && masteries.some((m) => key(m) === key(w.name)))) ? w.mastery : '';
    out.push({
      key: r.pairIdx ? `${r.item.id}:${r.pairIdx}` : r.item.id, name: r.pairRecs ? `${r.item.name} (${w.name})` : r.item.name, ability: ab, ranged: !!w.ranged, proficient: prof, attack,
      damage: dice ? `${dice}${flat ? (flat > 0 ? '+' : '−') + Math.abs(flat) : ''}${xDice ? '+' + xDice : ''}` : '', damageType: own.dmgType || w.damageType,
      versatile: '', grip, gripChoice: !!w.versatile && !ownDice, oneHand: w.damage, twoHand: w.versatile || '',
      range: own.atkRange || (w.ranged || w.thrown ? w.range : (w.reach ? 'reach 10 ft' : '5 ft')),
      properties: w.properties, mastery, notes: [...extras, ...fds.map(fdNote), ...(prof ? [] : ['not proficient: no Proficiency Bonus'])], review: fds.filter((x) => x.review).map((x) => x.why),
      dice, flat, itemId: r.item.id,
    });
    // Magic ammunition carried for this weapon (Arrows +2, a Bolt of Slaying with a +1): its bonus to the attack and
    // damage when you fire it, as its own row; the plain row stays for ordinary ammunition.
    const ammoType = (/Ammunition \([^)]*;\s*([A-Za-z]+)\)/.exec(w.properties.join(' ')) || [])[1];
    if (ammoType) {
      const base = out[out.length - 1];
      for (const a of resolved) {
        if (a.kind !== 'ammunition' || !(a.bonus > 0) || (+a.item.qty || 0) < 1) continue;
        const ty = fold(a.item.base ? `${a.item.base} ${a.item.name}` : `${a.magic?.type || ''} ${a.rec?.name || ''} ${a.item.name}`);   // the kind the player chose (Arrows) over "Any Ammunition"
        if (!/any ammunition/.test(ty) && !ty.includes(fold(ammoType))) continue;
        const f2 = flat + a.bonus;
        out.push({ ...base, key: `${base.key}@${a.item.id}`, name: `${base.name} with ${a.item.nick || String(a.item.name).replace(/,?\s*\+1,\s*\+2,?\s*or\s*\+3\b/i, ` +${a.bonus}`)}`, attack: base.attack + a.bonus, flat: f2, ammo: a.item.id,
          damage: dice ? `${dice}${f2 ? (f2 > 0 ? '+' : '−') + Math.abs(f2) : ''}${xDice ? '+' + xDice : ''}` : '' });
      }
    }
  }
  // Unarmed Strike: 1 + Strength, or the Martial Arts die with Dexterity if better.
  const uab = monk && mods.DEX > mods.STR ? 'DEX' : 'STR';
  const udice = monk && martialArtsDie ? '1' + martialArtsDie.toLowerCase().replace(/^1?d/, 'd') : '';
  const uby = (g) => (+((adj[g] || {})[uab]) || 0) + (+((adj[g] || {}).melee) || 0) + (+((adj[g] || {}).unarmed) || 0);
  const ufds = (ctx.featDmg || []).filter((x) => dmgFits(x.tg, { unarmed: true }));
  const uflat = (udice ? mods[uab] : 1 + mods[uab]) + (+adj.damage || 0) + uby('damageBy') + ufds.reduce((t, x) => t + x.v, 0);
  out.push({ key: 'unarmed', name: 'Unarmed Strike', ability: uab, ranged: false, proficient: true, attack: mods[uab] + pb + d20 + (+adj.attack || 0) + uby('attackBy'),
    damage: udice ? `${udice}${uflat ? (uflat > 0 ? '+' : '−') + Math.abs(uflat) : ''}` : String(Math.max(1, uflat)), damageType: 'Bludgeoning', versatile: '', range: '5 ft', properties: [], mastery: '', notes: ufds.map(fdNote), review: ufds.filter((x) => x.review).map((x) => x.why), dice: udice, flat: udice ? uflat : Math.max(1, uflat) });
  return out;
}
const dieSize = (d) => +(/d(\d+)/i.exec(d || '') || [0, 0])[1];
/** Does a feature's damage target ("Unarmed Strikes and Monk weapons", "melee weapons") take in this attack? */
function dmgFits(tg = {}, a = {}) {
  if (a.unarmed) return !!(tg.unarmed || tg.melee);
  return !!((tg.weapon) || (tg.monk && a.monkW) || (tg.melee && !a.ranged) || (tg.ranged && a.ranged) || (tg.heavy && a.heavy) || (tg.finesse && a.finesse) || (tg.thrown && a.thrown));
}
const fdNote = (x) => `${x.v >= 0 ? '+' : ''}${x.v} damage: ${x.why}${x.state ? ` (${x.state})` : ''}${x.review ? ' · under review' : ''}`;

/** Weight carried (items and coins: 50 coins weigh a pound) against carrying capacity (Strength × 15; ×2 for Large). */
export function encumbrance(c, resolved, scores, sizeUp = 0) {
  const items = resolved.reduce((t, r) => t + (r.weight || 0), 0);
  const coins = Object.values(c.currency || {}).reduce((t, n) => t + (+n || 0), 0);
  const total = Math.round((items + coins / 50) * 100) / 100;
  const capacity = scores.STR * 15 * ((/large/i.test(c.size || '') ? 2 : 1) * (sizeUp ? 2 : 1));   // Large doubles; a size larger again (Powerful Build) doubles again
  return { items: Math.round(items * 100) / 100, coins, total, capacity, over: total > capacity };
}

/** Attuned items against the limit of three. */
/** How many items this character can attune to: 3, unless the DM set another number on this sheet (c.attuneSlots). */
export const attuneLimit = (c) => (Number.isInteger(c?.attuneSlots?.n) && c.attuneSlots.n >= 0 ? c.attuneSlots.n : 3);
export function attunement(resolved, limit = 3) {
  const list = resolved.filter((r) => r.needsAttunement && r.item.attuned).map((r) => r.item.name);
  return { list, count: list.length, limit, over: list.length > limit };
}

/** Total wealth in gold pieces. */
export const wealthGp = (cur) => Object.entries(cur || {}).reduce((t, [k, v]) => t + (+v || 0) * (COIN[k] || 0), 0);
export { COIN, key as itemKey };
export const scoreAfterItems = (base, set) => (set && set > base ? set : base);
export { abilityMod, ABILITIES };

/** Why an item can't be used now (its spells, its charges tracker): it needs attunement and isn't attuned, or it isn't equipped. null when it's ready. */
export function itemOff(lib, it) {
  if (!it) return null;
  let r = null;
  try { r = resolveItem(lib, equipmentTables(lib), it); } catch { r = null; }
  const nm = it.nick || it.name;
  if (r?.needsAttunement) return it.attuned ? null : `attune ${nm} to cast it`;
  // Every item has the Equip square on the Items tab, custom ones and ones not in the database included: its spells
  // and trackers count only while it's equipped (or attuned).
  if (!it.equipped && !it.attuned) return `equip ${nm} to cast it`;
  return null;
}

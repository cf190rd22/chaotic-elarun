/**
 * Suggest a mode's settings from the text of the feature or spell it comes from (Rage, Bladesong, Innate Sorcery,
 * Shield of Faith...). Only a suggestion: the editor shows each line for the player to check before saving.
 *
 * suggestMode(text, { columns }) -> { effects: [{ stat, value, why }], adv: [{ target, x, why }], resist: [],
 *   duration: '' | 'turn', lasts: '' | '1 minute' ..., notes: [] }
 * columns: the class table values (derived sheet's columns) for "Rage Damage" and the like.
 */
const AB = { strength: 'STR', dexterity: 'DEX', constitution: 'CON', intelligence: 'INT', wisdom: 'WIS', charisma: 'CHA' };
const AB_RE = 'Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma';
const SKILL_NAMES = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation',
  'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];
export const DAMAGE_TYPES = ['Acid', 'Bludgeoning', 'Cold', 'Fire', 'Force', 'Lightning', 'Necrotic', 'Piercing', 'Poison', 'Psychic', 'Radiant', 'Slashing', 'Thunder'];
const ab = (w) => AB[String(w).toLowerCase()] || null;
const short = (s) => { const t = s.trim(); return t.length > 120 ? t.slice(0, 117) + '…' : t; };

export function suggestMode(text, { columns = {} } = {}) {
  const out = { effects: [], adv: [], resist: [], duration: '', lasts: '', notes: [] };
  const seen = new Set();
  const eff = (stat, value, why, only = '') => { const k = 'e|' + stat; if (seen.has(k)) return; seen.add(k); out.effects.push({ stat, value, why: short(why), ...(only ? { only } : {}) }); };
  const adv = (target, x, why, only = '') => { const k = 'a|' + target; if (seen.has(k)) return; seen.add(k); out.adv.push({ target, x, why: short(why), ...(only ? { only } : {}) }); };
  const note = (n) => { if (!out.notes.includes(n)) out.notes.push(n); };
  const col = (re) => { for (const cols of Object.values(columns || {})) for (const [h, v] of Object.entries(cols || {})) if (re.test(h) && v != null && v !== '' && v !== '-') return String(v).replace(/^\+/, '').trim(); return null; };
  const t = String(text || '').replace(/[’‘]/g, "'").replace(/\u2014/g, ' - ');
  const sentences = t.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

  for (const s of sentences) {
    let m;
    // Armour Class.
    if ((m = new RegExp(`bonus to (?:your |its )?(?:AC|Armor Class) equal to your (${AB_RE}) modifier(?: \\(minimum of \\+?(\\d+)\\))?`, 'i').exec(s))) eff('ac', ab(m[1]) + (m[2] ? ` min ${m[2]}` : ''), s);
    else if ((m = /\+(\d+) bonus to (?:your |its |the target's )?(?:AC|Armor Class)/i.exec(s))) eff('ac', +m[1], s);
    // A rolled die added to AC (Defensive Flourish: "add the number rolled to your AC"): the feature's own die, typed or rolled as it comes on.
    else if (/(?:add|adds) the number (?:you )?roll(?:ed)?(?: on [^.]*?die)? to your (?:AC|Armor Class)|bonus to (?:your )?(?:AC|Armor Class) equal to the number (?:you )?roll/i.test(s)) eff('ac', 'die', s);
    // Speed.
    if ((m = /Speed increases by (\d+) feet/i.exec(s))) eff('speed', +m[1], s);
    if ((m = /\b(?:you )?(?:have|gain) an? (Fly|Swim|Climb|Burrow) Speed (?:equal to your (?:walking )?Speed|of (\d+) feet)/i.exec(s))) eff(`${m[1].toLowerCase()}Speed`, m[2] ? +m[2] : 'SPD', s);
    if (/Speed (?:is doubled|doubles)|\bdoubles? (?:your|its|their|the target's) (?:walking )?Speed/i.test(s)) eff('speedMul', 2, s);
    // Spell save DC and attacks.
    if ((m = /spell save DC of your (\w+) spells increases by (\d+)/i.exec(s))) eff('saveDc:' + m[1], +m[2], s);
    else if ((m = /spell save DC[^.]*?increases by (\d+)/i.exec(s)) || (m = /\+(\d+) bonus to (?:your )?spell save DC/i.exec(s))) eff('saveDc', +m[1], s);
    if ((m = /\+(\d+) bonus to (?:your )?spell attack rolls/i.exec(s))) eff('spellAttack', +m[1], s);
    else if ((m = /\+(\d+) bonus to (?:your )?attack rolls/i.exec(s))) eff('attack', +m[1], s);
    // Damage: a fixed bonus, or a class table column (Rage Damage).
    if (/Rage Damage column/i.test(s)) { const v = col(/rage damage/i); if (v && /^\d+$/.test(v)) eff('damage', +v, s, /using Strength/i.test(t) ? 'Strength attacks' : ''); else note('Damage bonus from your class table (Rage Damage)'); }
    else if ((m = /\+(\d+) bonus to (?:the )?damage rolls?/i.exec(s))) eff('damage', +m[1], s);
    // Concentration.
    if ((m = new RegExp(`maintain Concentration, you can add your (${AB_RE}) modifier`, 'i').exec(s))) eff('conc', ab(m[1]), s);
    if (/can't maintain Concentration/i.test(s)) note("Can't keep Concentration");
    if (/can't cast spells/i.test(s)) note("Can't cast spells");
    // Temporary Hit Points.
    if ((m = /gain (\d+d\d+(?:\s*\+\s*\d+)?|\d+) Temporary Hit Points/i.exec(s))) eff('tempHp', /d/i.test(m[1]) ? m[1].replace(/\s+/g, '') : +m[1], s);
    // A die added to rolls (Bless, Bane): not a fixed number, so a note.
    if ((m = /adds? (\d*d\d+) to the (attack roll or (?:the )?sav(?:e|ing throw))/i.exec(s))) note(`Add ${m[1]} to attack rolls and saving throws`);
    if ((m = /subtracts? (\d*d\d+) from the (attack roll or (?:the )?sav(?:e|ing throw))/i.exec(s))) note(`Subtract ${m[1]} from attack rolls and saving throws`);
    if ((m = /AC can(?:'t| ?not) be less than (\d+)/i.exec(s)) || (m = /Armor Class of (\d+) if its AC is lower/i.exec(s))) note(`AC at least ${m[1]}`);
    if ((m = /(?:Immunity to|immune to) the (\w+) condition/i.exec(s))) note(`Immune to ${m[1]}`);
    if ((m = new RegExp(`Temporary Hit Points equal to your (${AB_RE}|spellcasting ability) modifier at the start of each`, 'i').exec(s))) note(`Temporary HP equal to your ${m[1]} modifier at the start of each turn`);
    // Resistance.
    if ((m = /Resistance to ([A-Za-z, ]+?) damage/i.exec(s))) {
      const got = DAMAGE_TYPES.filter((d) => new RegExp(`\\b${d}\\b`, 'i').test(m[1]));
      for (const d of got) if (!out.resist.includes(d)) out.resist.push(d);
    }
    if ((m = /Resistance to every damage type except ([A-Za-z, ]+)/i.exec(s))) note(`Resistance to every damage type except ${m[1].replace(/\.$/, '')}`);
    // Advantage / Disadvantage.
    if (/\b(Advantage|Disadvantage)\b/.test(s) && !/\b(your allies|allies have|an ally|enemies have|each creature|other creatures)\b/i.test(s)) {
      let rest = s;
      // Attacks against you.
      // Opportunity Attacks against you (Boots of Speed: "any creature that makes an Opportunity Attack against you has Disadvantage on the attack roll").
      for (const re of [/Opportunity Attacks? against you (?:has|have|are made with|is made with) (Advantage|Disadvantage)/i, /(?:makes|make) an Opportunity Attack against you (?:has|have) (Advantage|Disadvantage)/i, /Opportunity Attacks have (Advantage|Disadvantage) against you/i]) {
        if ((m = re.exec(rest))) { adv('againstOA', /dis/i.test(m[1]) ? 'dis' : 'adv', s); rest = rest.replace(m[0], ''); }
      }
      for (const re of [/attack rolls against you have (Advantage|Disadvantage)/i, /(?:has|have) (Advantage|Disadvantage) on attack rolls against you/i, /(Opportunity Attacks) have (Advantage|Disadvantage) against you/i, /attacks? against you (?:have|has|with) (Advantage|Disadvantage)/i]) {
        if ((m = re.exec(rest))) { const x = /dis/i.test(m[m.length - 1]) ? 'dis' : 'adv'; adv('against', x, s, m[1] === 'Opportunity Attacks' ? 'Opportunity Attacks' : ''); rest = rest.replace(m[0], ''); }
      }
      // "you make Dexterity saving throws with Advantage" (Dodge).
      for (const wm of rest.matchAll(new RegExp(`(${AB_RE}) (saving throws|checks) with (Advantage|Disadvantage)`, 'gi'))) { adv((/check/i.test(wm[2]) ? 'check:' : 'save:') + ab(wm[1]), /dis/i.test(wm[3]) ? 'dis' : 'adv', s); rest = rest.replace(wm[0], ''); }
      const xm = /\b(Advantage|Disadvantage)\b/.exec(rest);
      if (xm) {
        const x = xm[1] === 'Disadvantage' ? 'dis' : 'adv';
        const after = rest.slice(xm.index);
        if (/Constitution saving throws? (?:you make )?to maintain Concentration|on Concentration/i.test(after)) adv('conc', x, s);
        if ((m = /attack rolls of (?:your )?(\w+) spells/i.exec(after))) adv('spellAttack', x, s, `${m[1]} spells`);
        else if (/attack rolls of [\w ]*?spells|spell attack rolls/i.test(after)) adv('spellAttack', x, s);
        else if (/attack rolls/i.test(after)) adv('attack', x, s, /using Strength/i.test(after) ? 'Strength attacks' : '');
        if (/\bInitiative\b/i.test(after)) adv('initiative', x, s);
        // Dexterity (Acrobatics) checks, or "Stealth checks".
        for (const sk of SKILL_NAMES) if (new RegExp(`\\(${sk}\\)|\\b${sk} checks`, 'i').test(after)) adv('skill:' + sk, x, s);
        // "Strength checks and Strength saving throws", "Dexterity saving throws", "Strength and Constitution saving throws".
        const listRe = new RegExp(`((?:${AB_RE})(?:(?:,\\s*|\\s+(?:and|or)\\s+|,\\s*(?:and|or)\\s+)(?:${AB_RE}))*)\\s+(checks?|saving throws?)`, 'gi');
        for (const lm of after.matchAll(listRe)) {
          if (/to maintain Concentration/i.test(after.slice(lm.index, lm.index + lm[0].length + 30))) continue;
          for (const w of lm[1].split(/,\s*|\s+(?:and|or)\s+/)) { const a = ab(w); if (a) adv((/check/i.test(lm[2]) ? 'check:' : 'save:') + a, x, s); }
        }
        if (/(?:Advantage|Disadvantage) on (?:all )?saving throws/i.test(after)) adv('allSaves', x, s);
      }
    }
    // How long it lasts.
    if (/until the start of your next turn/i.test(s)) out.duration = 'turn';
    if (!out.lasts && (m = /(?:lasts? (?:for )?|for )(1 minute|10 minutes|1 hour|8 hours|24 hours)/i.exec(s))) out.lasts = m[1];
    if (!out.lasts && /lasts until the end of your next turn/i.test(s)) out.lasts = 'until the end of your next turn, extended each turn';
  }
  if (out.resist.length) note(`Resistance to ${out.resist.join(', ')}`);
  return out;
}

/** The options a feature's words list to pick one from ("you can use one of the following Blade Flourish options"):
    [{ name, text }] from the lines after that sentence that start "Name. ...". Fewer than two: none. */
export function textOptions(text) {
  const lines = String(text || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
  // The last line that opens the list: "one of the following …", "one of the options below", "Here are the … options:".
  let at = -1;
  lines.forEach((l, i) => { if (/\b(?:one of the following|one of the options below|choose one of|following (?:\w+ ){0,3}options)\b|\boptions?:\s*$/i.test(l)) at = i; });
  if (at < 0) return [];
  const out = [];
  for (const l of lines.slice(at + 1)) {
    const m = /^([A-Z][\w'’-]*(?: (?:of|the|and|[A-Z][\w'’-]*)){0,4})\.\s+(.+)$/.exec(l);
    if (m) out.push({ name: m[1], text: m[2] });
    else if (out.length) out[out.length - 1].text += `\n${l}`;
  }
  return out.length >= 2 ? out : [];
}

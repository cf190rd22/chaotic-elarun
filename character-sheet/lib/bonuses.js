/* Damage bonuses read from the character's features, chosen options and feats, as the rules text writes them:
     "Add your Wisdom modifier to the damage you deal with any Druid cantrip."            (Potent Spellcasting)
     "Whenever you cast a Wizard spell from the Evocation school, you can add your
      Intelligence modifier to one damage roll of that spell."                             (Empowered Evocation)
     "when a spell you cast deals Radiant or Fire damage, you can add your Charisma
      modifier to that spell's damage"                                                     (Radiant Soul)
     "Choose one of your known Warlock cantrips that deals damage. You can add your
      Charisma modifier to that spell's damage rolls."                                     (Agonizing Blast)
   and extra weapon dice: "Once on each of your turns when you hit a creature with an attack roll using a weapon
   …, you can cause the target to take an extra 1d8 Cold, Fire, Lightning, or Thunder damage" (Primal Strike,
   Divine Strike), raised by a later "The extra damage of your Primal Strike increases to 2d8".

   A feature that only offers a choice ("You gain one of the following options of your choice") gives nothing by
   itself: its bonus comes from the option the player picked. */
import { fold } from './text.js';
import { ABILITY_FROM_NAME } from './rules-data.js';

const ab = (n) => ABILITY_FROM_NAME[String(n || '').toLowerCase()] || null;
export const isChoiceFeature = (t) => /\bone of the following [a-z][a-z ]{1,30}? of your choice/i.test(String(t || ''));

const parts = (name, text) => [{ name, text: String(text || '') }];

/**
 * sources: [{ name, text, option, note, picked }]: features (choice features are skipped), the options the player
 * chose, feats; picked: the names chosen for that feature (a damage type). Returns { spell: [{ source, ab, cls,
 * cantrip, school, types, spell, maybe }], weapon: [{ source, dice, type }] }. A maybe is shown, not added.
 */
export function readDamageBonuses(sources) {
  const spell = [], weapon = [], raise = {};
  for (const src of sources) {
    if (!src || !src.text || (!src.option && isChoiceFeature(src.text))) continue;
    for (const { name, text: t } of parts(src.name, src.text)) {
      let m;
      if ((m = /add your (\w+) modifier to the damage you deal with any (\w+) cantrips?/i.exec(t)) && ab(m[1])) spell.push({ source: name, ab: ab(m[1]), cls: m[2], cantrip: true });
      if ((m = /cast an? (\w+) spell from the (\w+) school, you can add your (\w+) modifier to one damage roll/i.exec(t)) && ab(m[3])) spell.push({ source: name, ab: ab(m[3]), cls: m[1], school: m[2] });
      if ((m = /(?:when|whenever) (?:a spell you cast deals|you cast a spell that deals) ((?:[A-Z][a-z]+)(?:,? (?:or )?[A-Z][a-z]+)*) damage, you can add your (\w+) modifier/.exec(t)) && ab(m[2])) spell.push({ source: name, ab: ab(m[2]), types: m[1].split(/,?\s+or\s+|,\s*/).map((x) => x.trim()) });
      if (src.option && (m = /Choose one of your known (\w+) cantrips that deals damage\. You can add your (\w+) modifier to that spell’?'?s damage/i.exec(t)) && ab(m[2])) {
        const named = /\(([^)]+)\)\s*$/.exec(src.name || '');
        spell.push({ source: name.replace(/\s*\([^)]*\)\s*$/, ''), owner: src.name, ab: ab(m[2]), cls: m[1], cantrip: true, spell: named ? named[1].trim() : (src.note || null), pickOne: !named && !src.note });
      }
      // A type chosen from a list (Elemental Affinity: "Choose one of those types: Acid, Cold, Fire, Lightning, or
      // Poison. … when you cast a spell that deals damage of that type, you can add your Charisma modifier"). Until
      // the type is chosen, each listed type is a maybe.
      if ((m = /spell that deals damage of that type, you can add your (\w+) modifier/i.exec(t)) && ab(m[1])) {
        const list = /[Cc]hoose one of (?:those|these|the following)[a-z ]*:\s*([^.]+)\./.exec(t);
        const all = list ? list[1].split(/,\s*(?:or\s+)?|\s+or\s+/).map((x) => x.trim()).filter(Boolean) : [];
        const got = (src.picked || []).filter((x) => all.includes(x));
        if (got.length) spell.push({ source: name, ab: ab(m[1]), types: got });
        else if (all.length) spell.push({ source: name, ab: ab(m[1]), types: all, maybe: true, choose: name });
      }
      if ((m = /Once on each of your turns when you hit a creature with an attack roll using a weapon[^,]*, you can cause the target to take an extra (\d+d\d+) ([A-Z][^.(]*?) damage/.exec(t))) weapon.push({ source: name, dice: m[1], type: m[2].trim() });
      for (const r of t.matchAll(/extra damage of your ([A-Z][\w’' ]+?) increases to (\d+d\d+)/g)) raise[fold(r[1])] = r[2];
    }
  }
  for (const w of weapon) if (raise[fold(w.source)]) w.dice = raise[fold(w.source)];
  return { spell, weapon };
}

/**
 * The bonus for one spell: { value, label } or null. s: the character's spell record ({ name, from, cls, level });
 * entry: its database entry; d: the derived sheet (mods, classes, dmgBonus). The spell counts as a class's when it
 * came from that class, its subclass, or a class feature that named the class (Magician's extra Druid cantrip).
 */
export function spellDamageBonus(d, s, entry, list = null) {
  const bon = d?.dmgBonus?.spell || [];
  if (!bon.length || !s) return null;
  const level = s.level ?? (/^cantrip$/i.test(entry?.fields?.Level || '') ? 0 : 1);
  const owner = (() => {
    const f = fold(s.cls || s.from || '');
    const k = (d.classes || []).find((x) => fold(x.cls) === f || (x.subclass && fold(x.subclass) === f));
    return k ? fold(k.cls) : f;
  })();
  const school = fold(entry?.fields?.School || '');
  const dealt = new Set([...String(entry?.text || '').matchAll(/\d+d\d+(?:\s*\+\s*\d+)?\s+([A-Z][a-z]+)\s+damage/g)].map((m) => m[1]));
  for (const ch of chosenDamage(entry?.text)) for (const t of ch.types) dealt.add(t);
  const parts = [];
  for (const b of bon) {
    if (b.cls && fold(b.cls) !== owner) continue;
    if (b.cantrip && level !== 0) continue;
    if (b.school && fold(b.school) !== school) continue;
    if (b.spell && fold(b.spell) !== fold(s.name)) continue;
    let maybe = !!b.maybe, pick = b.choose ? { feature: b.choose } : null;
    if (b.pickOne) {
      // Not named: certain when only one of the class's damaging cantrips could be it; otherwise a maybe on each,
      // until the player taps one to say which.
      const can = (list || []).filter((x) => x.level === 0 && fold(x.cls || x.from || '') === fold(b.cls) && /\d+d\d+ [A-Z][a-z]+ damage/.test(x.entry?.text || '')).map((x) => x.name);
      if (!can.some((n) => fold(n) === fold(s.name))) continue;
      if (can.length > 1) { maybe = true; pick = { owner: b.owner, spell: s.name }; }
    }
    if (b.types && !b.types.some((t) => dealt.has(t))) continue;
    const v = d.mods?.[b.ab] ?? 0;
    parts.push({ value: v, label: `${b.source} ${v >= 0 ? '+' : ''}${v}`, source: b.source, types: b.types || null, ...(maybe ? { maybe: true, pick } : {}) });
  }
  const sure = parts.filter((p) => !p.maybe);
  return parts.length ? { value: sure.reduce((a, p) => a + p.value, 0), label: sure.map((p) => p.label).join(', '), parts } : null;
}

/** The damage types a spell lets you choose from: "1d8 damage of a type you choose: Acid, Cold…" (Sorcerous Burst),
    "Choose Acid, Cold, Fire… for the type of orb … 3d8 damage of the chosen type" (Chromatic Orb), "5d8 Acid, Cold,
    Fire, Lightning, or Thunder damage (your choice…)" (Glyph of Warding). */
const typeList = (x) => String(x).split(/,\s*(?:or\s+)?|\s+or\s+/).map((y) => y.trim()).filter((y) => /^[A-Z][a-z]+$/.test(y));
export function chosenDamage(text) {
  const t = String(text || ''), out = [];
  for (const m of t.matchAll(/(\d+d\d+(?:\s*\+\s*\d+)?) damage of a type you choose:\s*([^.]+)\./g)) out.push({ dice: m[1].replace(/\s+/g, ''), types: typeList(m[2]) });
  const listed = /\b[Cc]hoose ((?:[A-Z][a-z]+, )+(?:or )?[A-Z][a-z]+)\b/.exec(t);
  for (const m of t.matchAll(/(\d+d\d+(?:\s*\+\s*\d+)?) damage of the chosen type/g)) if (listed) out.push({ dice: m[1].replace(/\s+/g, ''), types: typeList(listed[1]) });
  for (const m of t.matchAll(/(\d+d\d+(?:\s*\+\s*\d+)?) ((?:[A-Z][a-z]+, )+(?:or )?[A-Z][a-z]+) damage(?! type)/g)) out.push({ dice: m[1].replace(/\s+/g, ''), types: typeList(m[2]) });
  // "Choose the spirit's element … air (Lightning), earth (Thunder), fire (Fire), or water (Cold). … 8d8 damage of the
  // spirit's type" (Conjure Elemental).
  const kinds = /\b[Cc]hoose [^.]*?((?:\w+ \([A-Z][a-z]+\),? )+(?:or )?\w+ \([A-Z][a-z]+\))/.exec(t);
  if (kinds) for (const m of t.matchAll(/(\d+d\d+(?:\s*\+\s*\d+)?) damage of the [\w’']+ type/g)) out.push({ dice: m[1].replace(/\s+/g, ''), types: [...kinds[1].matchAll(/\(([A-Z][a-z]+)\)/g)].map((x) => x[1]) });
  return out.filter((x) => x.types.length > 1);
}


/**
 * Class and subclass check: builds a character at a level, then looks at every feature of the class or subclass
 * and says what the sheet made of it, and what it seems to say that the sheet did not pick up.
 * Used by the sheet's "Check classes" report (Menu) and by tools/audit-classes.mjs.
 */
import { newCharacter } from './character.js';
import { levelUp, chooseSubclass } from './levelup.js';
import { syncTrackers } from './build.js';
import { syncSubclassSpells } from './spells.js';
import { derive } from './engine.js';
import { featuresUpTo } from './library.js';
import { fold } from './text.js';
import * as A from './actions.js';
import { costTracker } from './play.js';

const LIMITED = /\b(?:once you use this (?:feature|benefit|trait|ability)|you can(?:'|’)t (?:use|do) (?:it|this|so) again until you finish|a number of times equal to|regain all expended uses|you can use this (?:feature|trait) (?:\w+ )?times)/i;
const pointSpellOf = (f, s) => String(f.text || '').includes(s.name) || fold(s.cost.label) === fold(f.name.replace(/\s*\(.*?\)\s*$/, ''));
const BASE = { STR: 15, DEX: 15, CON: 14, INT: 14, WIS: 14, CHA: 14 };

/** A character of that class (and subclass) at a level, with its trackers and feature spells. */
export function auditCharacter(lib, cls, sub = null, level = 20) {
  let c = newCharacter({ name: 'Check', abilities: { base: BASE } });
  for (let i = 0; i < level; i++) {
    c = levelUp(c, lib, cls).character;
    const ps = (c.pending || []).find((p) => p.kind === 'subclass');
    if (ps && sub) c = chooseSubclass(c, lib, ps.id, sub).character;
  }
  c = syncTrackers(c, lib).character;
  c = syncSubclassSpells(c, lib).character;
  return c;
}

/**
 * Findings for one class, or one subclass of it: [{ level, name, got: 'row: bonus · Focus Points ×1 …', issues: ['…'] }].
 * Issues are what the text seems to say that the sheet has nothing for.
 */
export function auditEntry(lib, cls, sub = null) {
  const c = auditCharacter(lib, cls, sub);
  const d = derive(c, lib), rows = A.actionRows(c, lib, d);
  const entry = sub ? lib.find('subclass', sub) : lib.find('class', cls);
  const subLv = sub ? Math.min(...((entry?.sections || []).flatMap((s) => s.items || []).map((it) => +it.level).filter((x) => x > 0)), 99) : 0;
  if (sub && !(c.subclasses || {})[cls]) return { error: `The sheet never asked for a ${cls} subclass, so ${sub} can't be chosen.`, findings: [], trackers: [] };
  const spells = new Set((c.spells || []).map((s) => fold(s.name).trim()));
  const findings = [];
  for (const f of featuresUpTo(entry, 20)) {
    if (/^(?:spellcasting|pact magic|ability score improvement|epic boon)$/i.test(f.name.trim()) || / subclass$/i.test(f.name)) continue;
    if ((String(f.text || '').match(/\bPrerequisite:/g) || []).length >= 2) continue;   // a list of options (invocations): checked when picked
    const name = f.name.replace(/\s*\(.*?\)\s*$/, '').trim();
    const text = String(f.text || '');
    const { parts, rest } = A.featureParts(text, d.trackers, name);
    const own = parts.length ? rest : text;
    const eco = A.economyOf(own), spend = A.spendFor(d.trackers, own);
    const row = rows.find((r) => r.kind === 'feature' && fold(r.name) === fold(name));
    const tk = d.trackers.find((t) => t.active && (fold(t.label).startsWith(fold(name)) || fold(name).startsWith(fold(t.label).replace(/:.*$/, '')) || (t.link && fold(t.link) === fold(name))));
    const issues = [];
    if ((eco || spend) && !row) issues.push('takes an action or spends uses, but has no Actions row');
    if (LIMITED.test(text) && !tk && !(row && row.tracker)) issues.push('limited uses, but no tracker');
    const sp = /\b(?:expend|spend)s?\b[^.]{0,70}/i.exec(own);
    if (sp && !spend && !(row && row.tracker) && !/spell slot|hit (?:point )?di(?:c)?e|expended|minute|hour|movement|foot|feet|Heroic Inspiration/i.test(sp[0])) issues.push(`spends something not linked: “${sp[0].trim()}”`);
    // Spells it lets you cast or know that you don't have.
    for (const m of text.matchAll(/\b(?:cast|know|learn)(?:s)? (?:the )?([A-Z][A-Za-z’' ]{2,40}?)(?: spell| cantrip|,| or | and |\.| without| at | as | using | once)/g)) {
      const e = lib.find('spell', m[1].trim()), before = text.slice(Math.max(0, m.index - 60), m.index);
      if (e && !spells.has(fold(e.name).trim()) && !/choose|of your choice|any |a spell|one spell/i.test(before) && !/\b(?:when(?:ever)?|if|after|before|until) you $/i.test(before)) issues.push(`mentions the ${e.name} spell, which isn't on the sheet`);
    }
    // A row whose text makes something roll a save or take damage, but shows no numbers.
    if (row && !row.effects?.length && !row.hit && /\b(?:make|makes|must succeed on|must make) an? (?:Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw|\btakes? \d+d\d+(?: ?\+ ?\w+)? \w+ damage/.test(own)) issues.push('makes something save or take damage, but its row shows no numbers');
    const got = [row ? `row: ${row.group}` : '', row?.tracker ? `${row.tracker.label}${row.spendN ? ' ×' + row.spendN : ''}` : tk ? `tracker: ${tk.label}` : '', row?.hit?.save ? `${row.hit.save} save DC ${row.hit.dc ?? '?'}` : row?.hit?.attack != null ? `hit ${row.hit.attack}` : '', row?.effects?.length ? row.effects.map((e) => e.dice || e.text).filter(Boolean).join(' / ') : '',
      parts.length ? 'parts: ' + parts.map((p) => p.name).join(', ') : ''].filter(Boolean).join(' · ');
    // Spells it casts with something (Focus Points, Wild Shape, this feature's uses): that has to be a tracker.
    for (const s of (c.spells || []).filter((s) => s.cost && fold(s.from || '') === fold(sub || cls) && pointSpellOf(f, s))) if (!costTracker(d, s.cost)) issues.push(`casts ${s.name} with ${s.cost.label}, but there's no ${s.cost.label} tracker`);
    findings.push({ level: f.level, name: f.name, got, issues: [...new Set(issues)], before: sub && f.level < subLv });
  }
  return { findings, trackers: d.trackers.filter((t) => t.active).map((t) => `${t.label} ${t.max}`) };
}

/** Every class and subclass in the library: [{ cls, sub, findings, trackers, error }]. onEach(i, total) for progress. */
export async function auditLibrary(lib, onEach = null) {
  const list = [];
  for (const ce of lib.all('class')) { list.push([ce.name, null]); for (const s of lib.subclassesOf(ce.name)) list.push([ce.name, s.name]); }
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const [cls, sub] = list[i];
    try { out.push({ cls, sub, ...auditEntry(lib, cls, sub) }); } catch (e) { out.push({ cls, sub, error: String(e.message || e), findings: [], trackers: [] }); }
    if (onEach) await onEach(i + 1, list.length);
  }
  return out;
}

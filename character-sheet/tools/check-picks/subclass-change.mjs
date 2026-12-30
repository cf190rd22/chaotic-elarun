import fs from 'node:fs';
const R = new URL('../../lib/', import.meta.url).href;
const { createLibrary } = await import(R + 'library.js');
const L = await import(R + 'levelup.js');
const { derive } = await import(R + 'engine.js');
const { newCharacter } = await import(R + 'character.js');
const lib = createLibrary(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
const SK = ['Acrobatics','Animal Handling','Arcana','Athletics','Deception','History','Insight','Intimidation','Investigation','Medicine','Nature','Perception','Performance','Persuasion','Religion','Sleight of Hand','Stealth','Survival'];
const TOOLS = ["Thieves' Tools", "Smith's Tools", 'Lute', 'Flute', 'Herbalism Kit', "Calligrapher's Supplies", 'Dice Set', "Brewer's Supplies"];
const tot = (x) => Object.values(x.proficiencies.skills || {}).reduce((s, v) => s + v, 0) + (x.proficiencies.tools || []).length;
let n = 0; const bad = [];
for (const cls of lib.all('class')) for (const sb of (lib.subclassesOf(cls.name) || [])) {
  let c = newCharacter({ name: 'x' }); c.proficiencies.skills = { Stealth: 1, Arcana: 1, History: 1, Insight: 1, Perception: 1, Religion: 1 };
  let subGain = 0, subFeats = new Set();
  for (let i = 0; i < 20; i++) {
    const prev = { ...c, levels: c.levels.slice(), pending: [] };
    c = { ...c, levels: [...c.levels, { cls: cls.name, hp: { method: 'avg' }, choices: {} }], subclasses: i >= 2 ? { [cls.name]: sb.name } : {} };
    let ps = []; try { ps = L.choicesForLevel({ ...c, pending: [] }, lib, i, derive(prev, lib), derive(c, lib)); } catch {}
    for (const p of ps.filter((x) => ['skills', 'expertise', 'tools'].includes(x.kind))) {
      const q = { ...p, id: 'Q' + i + p.feature, levelIndex: i }; c = { ...c, pending: [...(c.pending || []), q] };
      const t0 = tot(c), cnt = +p.count || 1;
      if (p.kind === 'skills') { const from = (p.from?.length ? p.from : SK).filter((s) => !c.proficiencies.skills[s]); if (from.length < cnt) continue; c = L.chooseSkills(c, q.id, from.slice(0, cnt)).character; }
      else if (p.kind === 'expertise') { const h = Object.entries(c.proficiencies.skills).filter(([s, v]) => v === 1 && (!p.from || p.from.includes(s))).map(([s]) => s); if (h.length < cnt) continue; c = L.chooseExpertise(c, q.id, h.slice(0, cnt)).character; }
      else c = L.chooseTools(c, q.id, TOOLS.filter((t) => !(c.proficiencies.tools || []).includes(t)).slice(0, cnt)).character;
      if (p.cls === cls.name && i >= 2 && (sb.sections || []).some((s) => (s.items || []).some((it) => it.name === p.feature)) && !(cls.sections || []).some((s) => (s.items || []).some((it) => it.name === p.feature))) { subGain += tot(c) - t0; subFeats.add(p.feature); }
    }
  }
  if (!subFeats.size) continue;
  n++;
  const before = tot(c);
  const r = L.changeSubclass(c, lib, cls.name);
  const after = tot(r.character);
  if (before - after !== subGain) bad.push(`${cls.name}/${sb.name}: gave ${subGain}, took back ${before - after} [${[...subFeats]}] ${JSON.stringify(r.removed.filter((x) => /:/.test(x) && !/^(Tracker|Spell)/.test(x)))}`);
}
console.log('subclasses with skill/Expertise/tool choices', n, 'wrong', bad.length); console.log(bad.join('\n'));

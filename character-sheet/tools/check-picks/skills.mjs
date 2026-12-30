import fs from 'node:fs';
const R = new URL('../../lib/', import.meta.url).href;
const { createLibrary } = await import(R + 'library.js');
const { choicesForLevel, featChoicesAs, chooseSkills, chooseExpertise, chooseTools } = await import(R + 'levelup.js');
const { derive } = await import(R + 'engine.js');
const { newCharacter } = await import(R + 'character.js');
const { profRecords, reopenProf } = await import(R + 'picks.js');
const { proficiencySources } = await import(R + 'sources.js');
const lib = createLibrary(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
const SK = ['Acrobatics','Animal Handling','Arcana','Athletics','Deception','History','Insight','Intimidation','Investigation','Medicine','Nature','Perception','Performance','Persuasion','Religion','Sleight of Hand','Stealth','Survival'];
const TOOLS = ["Thieves' Tools", "Smith's Tools", 'Lute', 'Flute', "Herbalism Kit", "Calligrapher's Supplies", 'Dice Set'];
let n = 0; const bad = [];
function resolveOne(c, p, alt = 0) {
  const cnt = +p.count || 1;
  if (p.kind === 'skills') {
    const from = (p.from?.length ? p.from : SK).filter((s) => !(c.proficiencies?.skills || {})[s]);
    const picks = from.slice(alt, alt + cnt); if (picks.length < cnt) return null;
    return chooseSkills(c, p.id, picks).character;
  }
  if (p.kind === 'expertise') {
    const have = Object.entries(c.proficiencies?.skills || {}).filter(([s, v]) => v === 1 && (!p.from || p.from.includes(s))).map(([s]) => s);
    const picks = have.slice(alt, alt + cnt); if (picks.length < cnt) return null;
    return chooseExpertise(c, p.id, picks).character;
  }
  if (p.kind === 'tools') { const picks = TOOLS.filter((t) => !(c.proficiencies?.tools || []).includes(t)).slice(alt, alt + cnt); return chooseTools(c, p.id, picks).character; }
}
function check(label, c, p, i) {
  n++; const f = [];
  // proficient in enough skills to take Expertise
  if (p.kind === 'expertise') { c = JSON.parse(JSON.stringify(c)); c.proficiencies = c.proficiencies || {}; c.proficiencies.skills = { Stealth: 1, Arcana: 1, History: 1, Insight: 1, Perception: 1, Athletics: 1, Religion: 1, Nature: 1, ...(c.proficiencies.skills || {}) }; }
  c = { ...c, pending: [{ ...p, id: 'T1', levelIndex: i }] };
  const a = resolveOne(c, c.pending[0]);
  if (!a) { bad.push(label + ' · ' + p.feature + ' : could not pick'); return; }
  if (a.pending.some((x) => x.id === 'T1')) f.push('still open');
  const rec = profRecords(a, lib, i, p.feature);
  if (!rec) f.push('not recorded for the feature');
  const src = proficiencySources(a); const got = rec ? [...rec.skills, ...rec.expertise] : [];
  for (const s of got) if (!(src.skills[s] || []).length) f.push('no source shown for ' + s);
  const r = reopenProf(a, lib, i, p.feature, () => 'T2');
  if (!r) f.push('cannot be changed');
  else {
    const q = r.character.pending.find((x) => x.id === 'T2');
    const b = q && resolveOne(r.character, q, 1);
    if (!b) f.push('change: nothing else to pick');
    else {
      const r2 = profRecords(b, lib, i, p.feature);
      if (!r2 || JSON.stringify(r2) === JSON.stringify(rec)) f.push('change did not change');
      const cnt = (x) => Object.values(x.proficiencies.skills || {}).reduce((s, v) => s + v, 0) + (x.proficiencies.tools || []).length;
      if (cnt(b) !== cnt(a)) f.push(`change altered totals ${cnt(a)}→${cnt(b)}`);
    }
  }
  if (f.length) bad.push(label + ' · ' + p.feature + ' (' + p.kind + '): ' + f.join('; '));
}
for (const cls of lib.all('class')) {
  for (const sub of [null, ...(lib.subclassesOf(cls.name) || []).map((s) => s.name)]) {
    let c = newCharacter({ name: 'x' }); c.subclasses = sub ? { [cls.name]: sub } : {};
    const seen = new Set();
    for (let i = 0; i < 20; i++) {
      const prev = { ...c, levels: c.levels.slice(), pending: [] };
      c = { ...c, levels: [...c.levels, { cls: cls.name, hp: { method: 'avg' }, choices: {} }] };
      let ps = []; try { ps = choicesForLevel({ ...c, pending: [] }, lib, i, derive(prev, lib), derive(c, lib)); } catch { ps = []; }
      for (const p of ps) { if (!['skills', 'expertise', 'tools'].includes(p.kind)) continue; const k = p.feature + p.kind + i; if (seen.has(k) || (sub && p.cls !== cls.name)) continue; if (sub && i < 2) continue; seen.add(k); check(`${cls.name}${sub ? '/' + sub : ''} ${i + 1}`, c, p, i); }
    }
  }
}
const base = () => { const c = newCharacter({ name: 'x' }); c.levels = Array.from({ length: 4 }, () => ({ cls: 'Fighter', hp: { method: 'avg' }, choices: {} })); return c; };
for (const fe of lib.all('feat')) {
  for (const p of featChoicesAs(fe, fe.name).filter((x) => ['skills', 'expertise', 'tools'].includes(x.kind))) { const c = base(); c.feats = [{ name: fe.name, levelIndex: 3 }]; check('feat ' + fe.name, c, { ...p, levelIndex: 3 }, 3); }
}
console.log('skill/Expertise/tool choices checked', n, 'failing', bad.length); console.log(bad.slice(0, 60).join('\n'));

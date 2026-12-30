import fs from 'node:fs';
const R = new URL('../../lib/', import.meta.url).href;
const { createLibrary } = await import(R + 'library.js');
const L = await import(R + 'levelup.js');
const B = await import(R + 'build.js');
const SRC = await import(R + 'sources.js');
const PK = await import(R + 'picks.js');
const { newCharacter } = await import(R + 'character.js');
const { classSpellList } = await import(R + 'spells.js');
const { spellLevel } = await import(R + 'play.js');
const lib = createLibrary(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
const SK = ['Acrobatics','Animal Handling','Arcana','Athletics','Deception','History','Insight','Intimidation','Investigation','Medicine','Nature','Perception','Performance','Persuasion','Religion','Sleight of Hand','Stealth','Survival'];
const TOOLS = ["Thieves' Tools", "Smith's Tools", 'Lute', 'Flute', 'Herbalism Kit', "Calligrapher's Supplies", 'Dice Set', "Brewer's Supplies", 'Drum', 'Lyre', "Tinker's Tools", "Woodcarver's Tools"];
const tot = (x) => Object.values(x.proficiencies.skills || {}).reduce((s, v) => s + v, 0) + (x.proficiencies.tools || []).length;
const pool = (p) => { let src = (p.lists || []).filter(Boolean).length ? p.lists.flatMap((k) => classSpellList(lib, k, 9)) : lib.all('spell'); if (p.only) src = src.filter((e) => p.only.includes(e.name)); if (p.level != null) src = src.filter((e) => (p.orLower ? spellLevel(e) >= 1 && spellLevel(e) <= p.level : spellLevel(e) === p.level)); if (p.school) src = src.filter((e) => new RegExp(p.school, 'i').test(`${e.fields?.School || ''} ${e.fields?.Level || ''}`)); if (p.ritual) src = src.filter((e) => /ritual/i.test(`${e.fields?.['Casting Time'] || ''} ${(e.tags || []).join(' ')}`)); return [...new Map(src.map((e) => [e.name, e])).values()]; };
function answer(c, p, alt = 0) {
  const cnt = p.count === 'pb' ? 2 : (+p.count || 1);
  if (p.kind === 'skills') { const from = (p.from?.length ? p.from : SK).filter((s) => !c.proficiencies.skills[s]); if (from.length < cnt) return null; return L.chooseSkills(c, p.id, from.slice(alt, alt + cnt)).character; }
  if (p.kind === 'expertise') { const h = Object.entries(c.proficiencies.skills).filter(([s, v]) => v === 1).map(([s]) => s); return L.chooseExpertise(c, p.id, h.slice(alt, alt + cnt)).character; }
  if (p.kind === 'tools') return L.chooseTools(c, p.id, TOOLS.filter((t) => !(c.proficiencies.tools || []).includes(t)).slice(alt, alt + cnt)).character;
  if (p.kind === 'castability') return L.chooseCastAbility(c, p.id, p.options[alt % p.options.length].ab).character;
  if (p.kind === 'spellpick') { let q = p; if (p.chooseList) { c = { ...c, featLists: { ...(c.featLists || {}), [p.feature]: p.lists[0] } }; q = { ...p, lists: [p.lists[0]] }; } const o = pool(q).filter((e) => !c.spells.some((s) => s.name === e.name)); if (o.length < cnt) return null; return L.chooseSpells(c, p.id, o.slice(alt, alt + cnt).map((e) => e.name)).character; }
  return 'skip';
}
const base = () => { const c = newCharacter({ name: 'x' }); c.levels = [{ cls: 'Fighter', hp: { method: 'avg' }, choices: {} }]; c.proficiencies.skills = { Athletics: 1, Survival: 1 }; return c; };
const bad = []; let n = 0; const seen = [];
// ---- species
for (const e of lib.all('species')) {
  let c = B.chooseSpecies(base(), lib, e.name).character;
  // Versatile: take Skilled, so its choices are the species'
  const fp = c.pending.find((p) => p.kind === 'feat');
  if (fp) { if (!fp.id) fp.id = 'F'; c = L.chooseFeat(c, lib, fp.id, 'Skilled').character; }
  for (const p of [...c.pending]) {
    if (!['skills', 'tools', 'expertise', 'castability'].includes(p.kind)) continue;
    n++; const f = [];
    const a = answer(c, p); if (!a || a === 'skip') { bad.push(`${e.name} ${p.feature}: could not answer`); continue; }
    c = a;
    if (p.kind === 'castability') {
      const x = PK.castChoices(c, lib).find((y) => y.feature === p.feature);
      if (!x?.current) f.push('ability not listed');
      const r = PK.reopenCast(c, lib, p.feature, () => 'C2'); if (!r) f.push('ability cannot be changed'); else { const q = r.character.pending.find((y) => y.id === 'C2'); const b = answer(r.character, q, 1); if (b.castAbility[p.feature] === c.castAbility[p.feature]) f.push('ability change did nothing'); }
    } else {
      const rec = PK.originProfRecords(c, 'species', p.feature); if (!rec) { f.push('not recorded'); }
      const src = SRC.proficiencySources(c); for (const s of rec?.skills || []) if (!(src.skills[s] || []).some((y) => y.feature === p.feature || new RegExp(p.feature).test(y.label))) f.push('source label missing for ' + s);
      const r = PK.reopenOriginProf(c, lib, 'species', p.feature, () => 'S2');
      if (!r) f.push('cannot be changed'); else { const q = r.character.pending.find((y) => y.id === 'S2'); const b = answer(r.character, q, 1); if (!b) f.push('nothing else to pick'); else { if (tot(b) !== tot(c)) f.push(`totals ${tot(c)}→${tot(b)}`); const r2 = PK.originProfRecords(b, 'species', p.feature); if (!r2 || JSON.stringify(r2) === JSON.stringify(rec)) f.push('change did not change'); } }
    }
    if (f.length) bad.push(`${e.name} · ${p.feature} (${p.kind}): ${f.join('; ')}`);
  }
}
// ---- backgrounds
for (const e of lib.all('background')) {
  let r0; try { r0 = B.chooseBackground(base(), lib, e.name, []); } catch (err) { bad.push(`${e.name}: ${err.message}`); continue; }
  let c = r0.character;
  for (let k = 0; k < 8; k++) {
    const p = c.pending.find((x) => ['skills', 'tools', 'expertise', 'castability', 'spellpick'].includes(x.kind)); if (!p) break;
    const a = answer(c, p); if (!a || a === 'skip') { bad.push(`${e.name} ${p.feature}: could not answer ${p.kind}`); c = { ...c, pending: c.pending.filter((x) => x !== p) }; continue; }
    c = a;
  }
  const bp = SRC.backgroundPicks(c, lib, L.featChoicesAs);
  for (const x of bp?.picks || []) { seen.push(e.name + ">" + x.feature + ":" + x.kind + "=" + x.current.join("+"));
    n++; const f = [];
    if (!x.current.length) f.push('pick not shown');
    if (x.kind === 'spells') {
      const fe = lib.find('feat', x.feature.replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', x.feature);
      const r = SRC.reopenOriginSpells(c, 'background', x.feature, L.featChoicesAs(fe, x.feature));
      let d = r.character; for (const q of r.pending) { const b = answer(d, q, 1); if (b && b !== 'skip') d = b; else f.push('re-pick failed ' + q.kind); }
      const now = SRC.backgroundPicks(d, lib, L.featChoicesAs).picks.find((y) => y.feature === x.feature);
      if (!now?.current.length || JSON.stringify(now.current) === JSON.stringify(x.current)) f.push('spell change did not change');
    } else {
      const cands = x.kind === 'skills' ? (x.from || SK) : TOOLS;
      const alt = cands.filter((t) => !x.current.includes(t) && !(c.proficiencies.skills[t] || (c.proficiencies.tools || []).includes(t))).slice(0, x.count);
      const d = SRC.changeOriginPick(c, 'background', x.feature, { picks: alt, old: x.current });
      const now = SRC.backgroundPicks(d, lib, L.featChoicesAs).picks.find((y) => y.feature === x.feature);
      if (JSON.stringify(now.current) !== JSON.stringify(alt)) f.push(`change: wanted ${alt} got ${now.current}`);
      if (tot(d) !== tot(c)) f.push(`totals ${tot(c)}→${tot(d)}`);
    }
    if (f.length) bad.push(`${e.name} · ${x.feature} (${x.kind}): ${f.join('; ')}`);
  }
  // Origin feat's spellcasting ability
  for (const x of PK.castChoices(c, lib)) { n++; if (!x.current) { bad.push(`${e.name} · ${x.feature}: ability not chosen`); continue; } const r = PK.reopenCast(c, lib, x.feature, () => 'C3'); const b = answer(r.character, r.character.pending.find((y) => y.id === 'C3'), 1); if (b.castAbility[x.feature] === c.castAbility[x.feature]) bad.push(`${e.name} · ${x.feature}: ability change did nothing`); }
}
console.log('species/background choices checked', n, 'failing', bad.length); console.log(bad.slice(0, 60).join('\n'));

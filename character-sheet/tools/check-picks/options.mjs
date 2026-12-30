import fs from 'node:fs';
const R = new URL('../../lib/', import.meta.url).href;
const { createLibrary } = await import(R + 'library.js');
const L = await import(R + 'levelup.js');
const PK = await import(R + 'picks.js');
const { derive } = await import(R + 'engine.js');
const { newCharacter } = await import(R + 'character.js');
const lib = createLibrary(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
let n = 0; const bad = [], noOpts = new Set(), kinds = {};
for (const cls of lib.all('class')) for (const sub of [null, ...(lib.subclassesOf(cls.name) || []).map((s) => s.name)]) {
  let c = newCharacter({ name: 'x' });
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    const prev = { ...c, levels: c.levels.slice(), pending: [] };
    c = { ...c, levels: [...c.levels, { cls: cls.name, hp: { method: 'avg' }, choices: {} }], subclasses: sub && i >= 2 ? { [cls.name]: sub } : {} };
    let ps = []; try { ps = L.choicesForLevel({ ...c, pending: [] }, lib, i, derive(prev, lib), derive(c, lib)); } catch {}
    for (const p0 of ps.filter((x) => x.kind === 'choice')) {
      const k = p0.feature + '|' + i; if (seen.has(k) || (sub && p0.cls !== cls.name)) continue; seen.add(k);
      if (sub && !(lib.find('subclass', sub)?.sections || []).some((s) => (s.items || []).some((it) => it.name === p0.feature)) && i > 2) continue;
      const label = `${cls.name}${sub ? '/' + sub : ''} ${i + 1} · ${p0.feature}`;
      if (!p0.options?.length) { noOpts.add(`${cls.name}${sub ? '/' + sub : ''} · ${p0.feature} (${p0.what})`); continue; }
      n++; const f = [];
      const cnt = +p0.count || 1;
      if (p0.options.length < cnt + 1) { f.push('fewer options than picks+1'); }
      let a = { ...c, pending: [{ ...p0, id: 'O1', levelIndex: i }] };
      a = L.chooseOptions(a, 'O1', p0.options.slice(0, cnt)).character;
      const got = PK.optionPicks(a, i, p0.feature);
      if (got.length !== cnt) f.push(`recorded ${got.length}/${cnt}`);
      if (!PK.optionSpec(a, lib, i, p0.feature)) f.push('choice not found again (cannot change)');
      const r = PK.reopenOption(a, lib, i, p0.feature, () => 'O2');
      if (!r) f.push('cannot be changed');
      else {
        const q = r.character.pending.find((x) => x.id === 'O2');
        if (PK.optionPicks(r.character, i, p0.feature).length) f.push('old picks left');
        const alt = q.options.slice(1, 1 + cnt);
        const b = L.chooseOptions(r.character, 'O2', alt).character;
        const now = PK.optionPicks(b, i, p0.feature).map((x) => x.name);
        if (JSON.stringify(now) !== JSON.stringify(alt.map((x) => x.name))) f.push('change did not change');
        if ((b.custom.features || []).length !== (a.custom.features || []).length) f.push('feature count changed');
      }
      if (f.length) bad.push(label + ': ' + f.join('; '));
      c = a; // keep the picks for later levels
    }
  }
}
// feats with option choices
const base = () => { const c = newCharacter({ name: 'x' }); c.levels = Array.from({ length: 4 }, () => ({ cls: 'Fighter', hp: { method: 'avg' }, choices: {} })); return c; };
for (const fe of lib.all('feat')) for (const p0 of L.featChoicesAs(fe, fe.name).filter((x) => x.kind === 'choice')) {
  if (!p0.options?.length) { noOpts.add(`feat ${fe.name} · ${p0.feature} (${p0.what})`); continue; }
  n++; let c = base(); c.feats = [{ name: fe.name, levelIndex: 3 }]; const cnt = +p0.count || 1;
  let a = L.chooseOptions({ ...c, pending: [{ ...p0, id: 'O1', levelIndex: 3 }] }, 'O1', p0.options.slice(0, cnt)).character;
  const r = PK.reopenOption(a, lib, 3, p0.feature, () => 'O2'); if (!r) { bad.push(`feat ${fe.name} · ${p0.feature}: cannot be changed`); continue; }
  const b = L.chooseOptions(r.character, 'O2', r.character.pending.find((x) => x.id === 'O2').options.slice(1, 1 + cnt)).character;
  if (PK.optionPicks(b, 3, p0.feature).length !== cnt) bad.push(`feat ${fe.name}: change wrong`);
}
console.log('option choices checked', n, 'failing', bad.length); console.log(bad.slice(0, 50).join('\n'));
console.log('choices with no options read from the database', noOpts.size); console.log([...noOpts].join('\n'));

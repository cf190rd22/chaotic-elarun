import fs from 'node:fs';
const R = new URL('../../lib/', import.meta.url).href;
const { createLibrary } = await import(R + 'library.js');
const { choicesForLevel, featChoicesAs, chooseSpells } = await import(R + 'levelup.js');
const { speciesChoices } = await import(R + 'build.js');
const { derive } = await import(R + 'engine.js');
const { newCharacter } = await import(R + 'character.js');
const { classSpellList } = await import(R + 'spells.js');
const { spellLevel } = await import(R + 'play.js');
const { isPicked, redoSpec, redoPick } = await import(R + 'picks.js');
const { matchImported } = await import(R + 'importmatch.js');
const lib = createLibrary(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
const pool = (p) => {
  let src = (p.lists || []).filter(Boolean).length ? p.lists.flatMap((k) => classSpellList(lib, k, 9)) : lib.all('spell');
  if (p.only) src = src.filter((e) => p.only.some((n) => n.toLowerCase() === e.name.toLowerCase()));
  if (p.level != null) src = src.filter((e) => (p.orLower ? spellLevel(e) >= 1 && spellLevel(e) <= p.level : spellLevel(e) === p.level));
  if (p.ritual) src = src.filter((e) => e.ritual || /ritual/i.test(`${e.fields?.['Casting Time'] || ''} ${(e.tags || []).join(' ')}`));
  if (p.school) src = src.filter((e) => new RegExp(p.school, 'i').test(`${e.fields?.School || ''} ${e.fields?.Level || ''} ${(e.tags || []).join(' ')}`));
  return [...new Map(src.map((e) => [e.name, e])).values()];
};
const results = []; let n = 0;
function check(label, c0, p) {
  n++;
  const r = { label, feature: p.feature, kind: p.book ? 'book' : 'pick', fails: [] };
  let c = { ...c0, pending: [...(c0.pending || []), { ...p, id: 'T1' }] };
  if (p.chooseList) { c.featLists = { ...(c.featLists || {}), [p.feature]: p.lists[0] }; p = { ...p, lists: [p.lists[0]] }; c.pending[c.pending.length - 1] = { ...p, id: 'T1' }; }
  const cnt = p.count === 'pb' ? 2 : (+p.count || 1);
  const opts = pool(p);
  if (opts.length < cnt + 1) { r.fails.push(`pool too small (${opts.length})`); results.push(r); return; }
  const names = opts.slice(0, cnt).map((e) => e.name);
  let after; try { after = chooseSpells(c, 'T1', names).character; } catch (e) { r.fails.push('choose threw ' + e.message); results.push(r); return; }
  // A: confirmed (choice gone, spells there)
  if ((after.pending || []).some((x) => x.id === 'T1')) r.fails.push('choice still open after picking');
  const idx = names.map((nm) => after.spells.findIndex((s) => s.name === nm && (s.book === p.feature || s.from === p.feature)));
  if (idx.some((i) => i < 0)) r.fails.push('spell not added under its source');
  // B: listed with its source
  for (const i of idx) if (i >= 0 && !isPicked(after, after.spells[i])) r.fails.push('not listed after picking: ' + after.spells[i].name);
  // C: changeable
  if (idx[0] >= 0) {
    const rp = redoPick(after, lib, idx[0], () => 'T2');
    if (!rp) r.fails.push('cannot be changed');
    else {
      const q = rp.character.pending.find((x) => x.id === 'T2');
      const alt = pool(q).find((e) => !after.spells.some((s) => s.name === e.name));
      if (!alt) r.fails.push('change: no other spell offered');
      else { const ch = chooseSpells(rp.character, 'T2', [alt.name]).character; if (ch.spells.length !== after.spells.length || !ch.spells.some((s) => s.name === alt.name)) r.fails.push('change did not replace'); }
    }
    // D: imported (as D&D Beyond lists it: under the feature, nothing recorded) then matched and still changeable
    const imp = JSON.parse(JSON.stringify(after));
    imp.importedFrom = 'D&D Beyond'; imp.legacy = { from: 'ddb', fields: {} };
    for (const s of imp.spells) { if (s.book) { s.from = s.book; delete s.book; s.always = true; } delete s.pick; delete s.levelIndex; delete s.bookHad; }
    for (const lv of imp.levels) lv.choices = {};
    let m; try { m = matchImported(imp, lib).character; } catch (e) { r.fails.push('import match threw ' + e.message); results.push(r); return; }
    const j = m.spells.findIndex((s) => s.name === names[0] && (s.book === p.feature || fold2(s.from) === fold2(p.feature)));
    if (j < 0) r.fails.push('import: spell lost');
    else {
      if (p.book && !m.spells[j].book) r.fails.push('import: not back in the spellbook');
      if (!isPicked(m, m.spells[j])) r.fails.push('import: not listed');
      if (!redoSpec(m, lib, j)) r.fails.push('import: cannot be changed');
    }
  }
  results.push(r);
}
const fold2 = (x) => String(x || '').toLowerCase().trim();
// Classes and subclasses, every level
for (const cls of lib.all('class')) {
  for (const sub of [null, ...(lib.subclassesOf(cls.name) || []).map((s) => s.name)]) {
    let c = newCharacter({ name: 'x' }); c.subclasses = sub ? { [cls.name]: sub } : {};
    const seen = new Set();
    for (let i = 0; i < 20; i++) {
      const prev = { ...c, levels: c.levels.slice(), pending: [] };
      c = { ...c, levels: [...c.levels, { cls: cls.name, hp: { method: 'avg' }, choices: {} }] };
      let ps = []; try { ps = choicesForLevel({ ...c, pending: [] }, lib, i, derive(prev, lib), derive(c, lib)); } catch { ps = []; }
      for (const p of ps) { if (p.kind !== 'spellpick') continue; const k = p.feature + '|' + (p.later ? 'later' : 'first'); if (seen.has(k) || (sub && p.cls !== cls.name)) continue; seen.add(k); check(`${cls.name}${sub ? '/' + sub : ''} ${i + 1}`, c, { ...p, levelIndex: i }); }
    }
  }
}
// Feats (taken at a Wizard's level 4) and species
const base = () => { const c = newCharacter({ name: 'x' }); c.levels = Array.from({ length: 4 }, () => ({ cls: 'Wizard', hp: { method: 'avg' }, choices: {} })); return c; };
for (const f of lib.all('feat')) {
  let ps = []; try { ps = featChoicesAs(f, f.name); } catch { ps = []; }
  for (const p of ps.filter((x) => x.kind === 'spellpick')) { const c = base(); c.feats = [{ name: f.name, levelIndex: 3 }]; check('feat ' + f.name, c, { ...p, levelIndex: 3 }); }
}
for (const s of lib.all('species')) {
  for (const p of speciesChoices(s).filter((x) => x.kind === 'spellpick')) { const c = base(); c.species = s.name; check('species ' + s.name, c, { ...p, origin: 'species' }); }
}
const bad = results.filter((r) => r.fails.length);
console.log('spell picks checked', n, 'passing', n - bad.length, 'failing', bad.length);
const by = {}; for (const r of bad) for (const f of r.fails) { const k = f.replace(/: .*/, ''); (by[k] = by[k] || []).push(r.label + ' · ' + r.feature + (f.includes(': ') ? ' (' + f.split(': ')[1] + ')' : '')); }
for (const [k, v] of Object.entries(by)) console.log('--', k, v.length, '\n   ' + v.slice(0, 30).join('\n   '));

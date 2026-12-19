/* Character sheet: the screen. All rules live in ../lib; this file shows the character and turns
   taps into play actions. Every change is saved on this device straight away. */
import { Store } from '../lib/store.js';
import { createLibrary, featuresUpTo } from '../lib/library.js';
import { derive, resolve } from '../lib/engine.js';
import * as P from '../lib/play.js';
import { characterSpells, classSpellList, prepLimits, prepCounts, maxSpellLevel } from '../lib/spells.js';
import { migrateOldCharacter } from '../lib/migrate-old.js';
import { d20, rollDie } from '../lib/dice.js';
import { ABILITIES, ABILITY_NAMES, SKILLS } from '../lib/rules-data.js';
import { fold } from '../lib/text.js';

const PLAYER_TYPES = new Set(['class', 'subclass', 'species', 'background', 'feat', 'spell', 'item']);
const CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];

const state = { lib: null, libInfo: null, chars: [], char: null, tab: 'play', mode: 'normal', rolls: [], savedAt: null };

/* ---------- small helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const sign = (n) => (n >= 0 ? '+' : '−') + Math.abs(n);
const time = (iso) => iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
const dateTime = (iso) => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const condName = (x) => (typeof x === 'string' ? x : x?.name || '');
const paras = (t) => String(t || '').split(/\n+/).filter((x) => x.trim()).map((x) => `<p>${esc(x)}</p>`).join('');

function toast(msg, kind = '', ms = 3500, html = false) {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  if (html) el.innerHTML = msg; else el.textContent = msg;
  const box = $('#toasts');
  box.appendChild(el);
  while (box.children.length > 3) box.firstElementChild.remove();   // never cover the screen
  el.onclick = () => el.remove();
  setTimeout(() => el.remove(), ms);
}

/** A dialog. buttons: [{ label, value, kind }]. onBody(event, close) handles taps inside the body. Resolves with the chosen value (null if dismissed). */
function ask(title, html, buttons = [{ label: 'OK', value: true, kind: 'primary' }], { onBody, onOpen } = {}) {
  const dlg = $('#dlg');
  $('#dlgTitle').textContent = title;
  const body = $('#dlgBody'), fresh = body.cloneNode(false);
  body.replaceWith(fresh);
  fresh.innerHTML = html;
  const box = $('#dlgBtns');
  box.innerHTML = '';
  return new Promise((resolveP) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); resolveP(v); };
    buttons.forEach((b) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = b.label;
      if (b.kind) el.className = b.kind;
      if (b.disabled) el.disabled = true;
      el.onclick = () => finish(b.value);
      box.appendChild(el);
    });
    if (onBody) fresh.addEventListener('click', (ev) => onBody(ev, finish));
    dlg.onclose = () => finish(null);
    dlg.showModal();
    if (onOpen) onOpen(fresh);
  });
}

/* ---------- saving ---------- */
async function persist() {
  state.savedAt = await Store.saveCharacter(state.char);
  const i = state.chars.findIndex((c) => c.id === state.char.id);
  if (i >= 0) state.chars[i] = state.char; else state.chars.push(state.char);
  await Store.setMeta('lastChar', state.char.id);
  renderSaveState();
}

/** Apply a play result: keep a snapshot first when asked, save, redraw, then show what happened. */
async function apply(result, { snapshot } = {}) {
  if (!result) return;
  const { character, events = [] } = result;
  if (character && character !== state.char) {
    if (snapshot) await Store.snapshot(state.char, snapshot);
    state.char = character;
    await persist();
  }
  render();
  await handleEvents(events);
}

async function handleEvents(events) {
  for (const e of events) {
    if (e.type === 'blocked') toast(cap(e.reason), 'warn');
    else if (e.type === 'cast') toast(`Cast ${e.spell}${e.level ? ` at level ${e.level}` : ''}${e.ritual ? ' as a ritual' : ''}`);
    else if (e.type === 'concentrationEnded') toast(`Concentration on ${e.spell} ended (${e.reason})`, 'warn', 5000);
    else if (e.type === 'down') toast('Down to 0 HP: death saves at the start of your turns', 'bad', 6000);
    else if (e.type === 'deathSave') toast(e.result === 'pass' ? 'Death save: success' : `Death save: ${e.count} failure${e.count > 1 ? 's' : ''}`, e.result === 'pass' ? '' : 'bad');
    else if (e.type === 'stable') toast('Three successes: stable at 0 HP', '', 5000);
    else if (e.type === 'revived') toast(e.reason === 'natural 20' ? 'Natural 20: back up with 1 HP!' : 'Back on your feet', '', 4000);
    else if (e.type === 'dead') await ask('Dead', `<p>${esc(state.char.name)} has died (${esc(e.reason)}).</p><p class="muted">Undo with History if this was a mistake.</p>`);
    else if (e.type === 'hitDie') toast(`Hit die d${e.die}: rolled ${e.roll}, healed ${e.healed}`);
    else if (e.type === 'concentrationSave') await concentrationCheck(e);
    else if (e.type === 'rest') await restSummary(e);
  }
}
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);

async function concentrationCheck(e) {
  const v = await ask('Concentration save', `<p>Keep concentrating on <b>${esc(e.spell)}</b>?</p><p>Constitution save <b>DC ${e.dc}</b> (your bonus ${sign(e.bonus)}).</p>`,
    [{ label: 'Lost it', value: 'lost', kind: 'danger' }, { label: 'Kept it', value: 'kept' }, { label: 'Roll', value: 'roll', kind: 'primary' }]);
  if (v === 'roll') {
    const r = rollTest(`Concentration (DC ${e.dc})`, e.bonus);
    if (r.total < e.dc) { toast(`Failed (${r.total}): concentration on ${e.spell} ends`, 'bad', 5000); await apply(P.setConcentration(state.char, null)); }
    else toast(`Saved (${r.total}): still concentrating`, '', 4000);
  } else if (v === 'lost') await apply(P.setConcentration(state.char, null));
}

async function restSummary(e) {
  const list = e.changes.length ? `<ul class="changes">${e.changes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">Nothing needed resetting.</p>';
  await ask(e.rest === 'long' ? 'Long rest done' : 'Short rest done', list + (e.notes ? `<div class="banner"><b>Your rest notes:</b> ${esc(e.notes)}</div>` : ''));
}

/* ---------- rolling ---------- */
function rollTest(label, bonus) {
  const r = d20(bonus, state.mode);
  const how = r.rolls.length > 1 ? `${state.mode === 'adv' ? 'adv' : 'dis'} ${r.rolls.join(' / ')}` : `d20 ${r.kept}`;
  const special = r.nat20 ? ' · natural 20' : r.nat1 ? ' · natural 1' : '';
  state.rolls.unshift(`${label}: ${r.total} (${how} ${sign(bonus)})${special}`);
  state.rolls = state.rolls.slice(0, 30);
  toast(`${esc(label)}: <b>${r.total}</b> <span class="muted">(${how} ${sign(bonus)})${special}</span>`, 'roll' + (r.nat1 ? ' bad' : ''), 4500, true);
  if (state.mode !== 'normal') { state.mode = 'normal'; renderModeButtons(); }
  const log = $('#rollLog'); if (log) log.innerHTML = rollLogHtml();
  return r;
}
const rollLogHtml = () => state.rolls.length ? state.rolls.map((x) => `<div>${esc(x)}</div>`).join('') : '<div class="muted">Tap a save, skill or ability to roll it.</div>';

/* ---------- rendering ---------- */
let D = null;   // the derived sheet for the current character

function render() {
  if (!state.char || !state.lib) { renderEmpty(); return; }
  $('#main').style.display = '';
  D = derive(state.char, state.lib);
  const wide = matchMedia('(min-width: 760px)').matches, wider = matchMedia('(min-width: 1180px)').matches;
  if (wide && state.tab === 'stats') state.tab = 'play';
  if (wider && state.tab === 'spells') state.tab = 'play';
  renderHeader();
  renderVitals();
  renderTabs();
  const mainTab = ['play', 'features', 'notes'].includes(state.tab) ? state.tab : 'play';
  $('#main').innerHTML = `
    <section class="col c-stats ${state.tab === 'stats' ? 'on' : ''}">${statsHtml()}</section>
    <section class="col c-main ${['play', 'features', 'notes'].includes(state.tab) ? 'on' : ''}">${mainTab === 'play' ? playHtml() : mainTab === 'features' ? featuresHtml() : notesHtml()}</section>
    <section class="col c-spells ${state.tab === 'spells' ? 'on' : ''}">${spellsHtml()}</section>`;
  renderSaveState();
}

function renderHeader() {
  const c = state.char;
  $('#charName').textContent = c.name;
  const cls = D.classes.map((k) => `${k.cls} ${k.level}${k.subclass ? ` (${k.subclass})` : ''}`).join(' / ');
  $('#charLine').textContent = [`Level ${D.totalLevel}`, cls, c.species].filter(Boolean).join(' · ');
  document.title = c.name + ' · Character Sheet';
  renderModeButtons();
}
function renderModeButtons() {
  document.querySelectorAll('[data-act="mode"]').forEach((b) => b.setAttribute('aria-pressed', String(state.mode === b.dataset.mode)));
}
function renderSaveState() {
  const el = $('#saveState');
  if (!el) return;
  const off = !navigator.onLine;
  el.className = 'save-state' + (off ? ' off' : '') + (Store.mem ? ' off' : '');
  el.textContent = Store.mem ? 'Not saving: storage blocked' : state.savedAt ? `Saved ${time(state.savedAt)}${off ? ' · offline' : ''}` : (off ? 'Offline' : '');
}

function renderVitals() {
  const c = state.char, p = c.play || {}, hp = P.currentHp(c, D);
  const pct = D.hpMax ? Math.max(0, Math.min(100, Math.round(hp / D.hpMax * 100))) : 0;
  const conds = (p.conditions || []).map(condName).filter(Boolean);
  $('#vitals').innerHTML = `
    <button class="stat hp ${hp === 0 ? 'down' : ''}" data-act="tab" data-tab="play" aria-label="Hit points ${hp} of ${D.hpMax}">
      <span><span class="v num">${hp}</span><span class="muted num"> / ${D.hpMax}</span></span>
      <span class="temp num">${+p.temp ? '+' + p.temp + ' temp' : ''}</span>
      <span class="hp-bar ${pct <= 25 ? 'crit' : pct <= 50 ? 'low' : ''}"><i style="width:${pct}%"></i></span>
    </button>
    <div class="stat"><span class="v num">${D.ac}</span><span class="l">AC</span></div>
    <button class="stat" data-act="rollInit"><span class="v num">${sign(D.initiative)}</span><span class="l">Init</span></button>
    <div class="stat"><span class="v num">${D.speed}</span><span class="l">Speed</span></div>
    <div class="stat"><span class="v num">${sign(D.pb)}</span><span class="l">Prof</span></div>
    <div class="pills">
      ${p.concentration ? `<button class="pill conc" data-act="endConc" title="End concentration">◈ ${esc(p.concentration.spell)}${p.concentration.level ? ` (${p.concentration.level})` : ''} <span class="x" aria-label="End">×</span></button>` : ''}
      <button class="pill insp" data-act="insp" aria-pressed="${!!p.inspiration}">${p.inspiration ? '◆' : '◇'} Heroic Inspiration</button>
      ${D.exhaustion ? `<span class="pill warn">Exhaustion ${D.exhaustion} (${D.d20Penalty} to d20s)</span>` : ''}
      ${conds.map((x) => `<button class="pill warn" data-act="cond" data-name="${esc(x)}" title="Remove">${esc(x)} <span class="x">×</span></button>`).join('')}
      ${p.dead ? '<span class="pill warn">Dead</span>' : p.stable && hp === 0 ? '<span class="pill">Stable</span>' : ''}
    </div>`;
}

function renderTabs() {
  const tabs = [['play', 'Play'], ['spells', 'Spells'], ['stats', 'Stats'], ['features', 'Features'], ['notes', 'Notes']];
  if (!D.casting.length && !(state.char.spells || []).length) tabs.splice(1, 1);
  $('#tabs').innerHTML = tabs.map(([k, l]) => `<button role="tab" data-act="tab" data-tab="${k}" aria-selected="${state.tab === k}">${l}</button>`).join('');
}

/* ----- play column ----- */
function playHtml() {
  const c = state.char, p = c.play || {}, hp = P.currentHp(c, D);
  const missing = D.missing.length ? `<div class="banner">Not in your database yet, so not counted: ${D.missing.map((m) => `<b>${esc(m.name)}</b> (${esc(m.type)})`).join(', ')}.</div>` : '';
  const hpCheck = D.hpCheck ? `<div class="banner">Your classes are all in the database now. HP maximum: the old sheet said <b>${D.hpCheck.oldSheet}</b>, the 2024 average works out at <b>${D.hpCheck.calculated}</b>.
    <div class="row" style="margin-top:6px"><button data-act="hpCheck" data-keep="old">Keep ${D.hpCheck.oldSheet}</button><button data-act="hpCheck" data-keep="calc">Use ${D.hpCheck.calculated}</button></div></div>` : '';
  const oldHpNote = state.char.hpFromOldSheet && !D.hpCheck ? `<p class="small muted">HP maximum ${D.hpMax} is the old sheet's total, used until every class is in your database.</p>` : '';
  const hpCard = `<div class="card"><h3><span class="grow">Hit points</span><button data-act="hpAdjust">Adjust</button></h3>
    <div class="hp-ctl"><input id="hpAmt" type="number" inputmode="numeric" min="0" placeholder="Amount" aria-label="Amount">
      <button class="danger" data-act="damage">Damage</button><button class="ok" data-act="heal">Heal</button><button data-act="temp">Temp</button></div>
    ${hp === 0 && !p.dead ? '<label class="row small" style="margin-top:6px"><input type="checkbox" id="hpCrit"> Critical hit (two death save failures)</label>' : ''}
    ${oldHpNote}<div class="rests"><button data-act="shortRest">Short rest</button><button data-act="longRest">Long rest</button><button data-act="endBattle">End battle</button></div></div>`;

  const ds = p.deathSaves || { pass: 0, fail: 0 };
  const deathCard = hp === 0 && !p.dead ? `<div class="card"><h3><span class="grow">Death saves</span><button class="primary" data-act="deathRoll">Roll</button></h3>
    <div class="track"><span class="name">Successes</span><span class="pips">${[0, 1, 2].map((i) => `<button class="pip pass" data-act="ds" data-kind="pass" data-i="${i}" aria-pressed="${i < ds.pass}" aria-label="Success ${i + 1}"></button>`).join('')}</span></div>
    <div class="track"><span class="name">Failures</span><span class="pips">${[0, 1, 2].map((i) => `<button class="pip fail" data-act="ds" data-kind="fail" data-i="${i}" aria-pressed="${i < ds.fail}" aria-label="Failure ${i + 1}"></button>`).join('')}</span></div></div>` : '';

  const left = P.slotsLeft(c, D);
  const slotRows = D.slots.map((n, i) => {
    const used = n - left.regular[i];
    return `<div class="track"><span><span class="name">Level ${i + 1}</span> <span class="sub">${left.regular[i]} of ${n} left</span></span><span class="pips">${Array.from({ length: n }, (_, k) => `<button class="pip" data-act="slot" data-level="${i + 1}" data-i="${k}" aria-pressed="${k < used}" aria-label="Level ${i + 1} slot ${k + 1}"></button>`).join('')}</span></div>`;
  }).join('');
  const pactRow = left.pact ? `<div class="track"><span><span class="name">Pact Magic</span> <span class="sub">level ${left.pact.level} · ${left.pact.left} of ${left.pact.count} left · back on a short rest</span></span><span class="pips">${Array.from({ length: left.pact.count }, (_, k) => `<button class="pip pact" data-act="slot" data-level="pact" data-i="${k}" aria-pressed="${k < left.pact.count - left.pact.left}" aria-label="Pact slot ${k + 1}"></button>`).join('')}</span></div>` : '';
  const slotsCard = slotRows || pactRow ? `<div class="card"><h3>Spell slots</h3>${slotRows}${pactRow}</div>` : '';

  const cats = new Map((c.trackerCats || []).map((x) => [String(x.id), x.name]));
  const groups = new Map();
  const active = D.trackers.filter((t) => t.active);
  for (const t of active) { const g = cats.get(String(t.category)) || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); }
  const trackerRow = (t) => {
    const sub = t.reset ? resetLabel(t.reset) : 'manual';
    const ctl = t.type === 'pool' || t.max > 12
      ? `<span class="pool"><button data-act="tUse" data-key="${esc(t.key)}" data-d="1" aria-label="Use one">−</button><input type="number" inputmode="numeric" class="num" data-act="tLeft" data-key="${esc(t.key)}" value="${t.left}" min="0" max="${t.max}" aria-label="${esc(t.label)} left"><button data-act="tUse" data-key="${esc(t.key)}" data-d="-1" aria-label="Restore one">+</button></span>`
      : `<span class="pips">${Array.from({ length: t.max }, (_, k) => `<button class="pip sq" data-act="tpip" data-key="${esc(t.key)}" data-i="${k}" aria-pressed="${k < t.used}" aria-label="${esc(t.label)} ${k + 1}"></button>`).join('')}</span>`;
    return `<div class="track${t.type !== 'pool' && t.max > 6 && t.max <= 12 ? ' wide' : ''}"><span><span class="name">${esc(t.label)}</span> <span class="sub">${t.left} of ${t.max} · ${esc(sub)}</span></span>${ctl}</div>`;
  };
  const trackersCard = active.length ? `<div class="card"><h3>Trackers</h3>${[...groups.entries()].map(([g, list]) => (g ? `<div class="cat">${esc(g)}</div>` : '') + list.map(trackerRow).join('')).join('')}</div>` : '';

  const hd = P.hitDiceLeft(c, D);
  const hdCard = Object.keys(hd).length ? `<div class="card"><h3>Hit dice</h3>${Object.entries(hd).map(([die, h]) => `<div class="track${h.total > 6 ? ' wide' : ''}"><span><span class="name">d${die}</span> <span class="sub">${h.left} of ${h.total} left</span></span><span class="pips">${h.total <= 12 ? Array.from({ length: h.total }, (_, k) => `<button class="pip die" data-act="hd" data-die="${die}" data-i="${k}" aria-pressed="${k < h.total - h.left}" aria-label="d${die} ${k + 1}"></button>`).join('') : ''}<button data-act="hdSpend" data-die="${die}" ${h.left ? '' : 'disabled'}>Spend</button></span></div>`).join('')}</div>` : '';

  const conds = new Set((p.conditions || []).map(condName));
  const condCard = `<div class="card"><h3>Conditions</h3><div class="conds">${CONDITIONS.map((x) => `<button data-act="cond" data-name="${x}" aria-pressed="${conds.has(x)}">${x}</button>`).join('')}</div>
    <div class="track" style="margin-top:8px"><span><span class="name">Exhaustion</span> <span class="sub">${D.exhaustion ? `${D.d20Penalty} to d20 tests, −${5 * D.exhaustion} ft speed` : 'none'}</span></span><span class="pips">${[1, 2, 3, 4, 5, 6].map((n) => `<button class="pip fail" data-act="exh" data-n="${n}" aria-pressed="${n <= D.exhaustion}" aria-label="Exhaustion ${n}"></button>`).join('')}</span></div></div>`;

  const logCard = `<div class="card"><h3>Rolls</h3><div id="rollLog" class="rolllog">${rollLogHtml()}</div></div>`;
  return missing + hpCheck + hpCard + deathCard + slotsCard + trackersCard + hdCard + condCard + logCard;
}
const resetLabel = (r) => ({ short: 'short rest', long: 'long rest', dawn: 'dawn' }[String(r).toLowerCase()] || String(r));

/* ----- stats column ----- */
function statsHtml() {
  const c = state.char;
  const abil = `<div class="card"><h3>Abilities</h3><div class="abil">${ABILITIES.map((k) => `<button data-act="check" data-ab="${k}"><span class="k">${k}</span><span class="m num">${sign(D.mods[k])}</span><span class="s num">${D.scores[k]}</span></button>`).join('')}</div></div>`;
  const saves = `<div class="card"><h3>Saving throws</h3><div class="list">${ABILITIES.map((k) => `<button class="li" data-act="save" data-ab="${k}"><span class="dot ${D.saves[k].prof ? 'p1' : ''}"></span><span class="grow">${ABILITY_NAMES[k]}</span><span class="b num">${sign(D.saves[k].bonus)}</span></button>`).join('')}</div></div>`;
  const skills = `<div class="card"><h3>Skills</h3><div class="list">${Object.entries(D.skills).map(([n, s]) => `<button class="li" data-act="skill" data-skill="${esc(n)}"><span class="dot ${s.prof === 2 ? 'p2' : s.prof ? 'p1' : s.half ? 'half' : ''}"></span><span class="grow">${esc(n)} <span class="muted small">${s.ab}</span></span><span class="b num">${sign(s.bonus)}</span></button>`).join('')}</div></div>`;
  const pv = D.passives, pr = c.proficiencies || {};
  const casting = D.casting.map((x) => `<dt>${esc(x.cls)}</dt><dd>spell DC ${x.dc} · attack ${sign(x.attack)} · ${x.ability || '?'}</dd>`).join('');
  const other = `<div class="card"><h3>Senses and proficiencies</h3><dl class="kv">
    <dt>Passive Perception</dt><dd class="num">${pv.Perception}</dd><dt>Passive Insight</dt><dd class="num">${pv.Insight}</dd><dt>Passive Investigation</dt><dd class="num">${pv.Investigation}</dd>
    ${casting}
    ${pr.armor?.length ? `<dt>Armour</dt><dd>${esc(pr.armor.join(', '))}</dd>` : ''}${pr.weapons?.length ? `<dt>Weapons</dt><dd>${esc(pr.weapons.join(', '))}</dd>` : ''}
    ${pr.tools?.length ? `<dt>Tools</dt><dd>${esc(pr.tools.join(', '))}</dd>` : ''}${pr.languages?.length ? `<dt>Languages</dt><dd>${esc(pr.languages.join(', '))}</dd>` : ''}
    </dl></div>`;
  return abil + saves + skills + other;
}

/* ----- spells column ----- */
function spellsHtml() {
  const c = state.char;
  const list = characterSpells(c, state.lib);
  if (!D.casting.length && !list.length) return '<div class="card"><h3>Spells</h3><p class="muted">No spellcasting.</p></div>';
  const limits = prepLimits(D);
  const heads = D.casting.map((x) => {
    const l = limits[x.cls], n = prepCounts(list, x.cls);
    const counts = l ? [l.cantrips !== null ? `cantrips ${n.cantrips}/${l.cantrips}` : '', l.prepared !== null ? `prepared ${n.prepared}/${l.prepared}` : ''].filter(Boolean).join(' · ') : '';
    return `<span class="pill"><b>${esc(x.cls)}</b> DC ${x.dc} · ${sign(x.attack)}${counts ? ' · ' + counts : ''}</span>`;
  }).join('');
  const left = P.slotsLeft(c, D);
  const slotLine = left.regular.map((n, i) => `${i + 1}: ${n}/${D.slots[i]}`).join(' · ') + (left.pact ? ` · Pact L${left.pact.level}: ${left.pact.left}/${left.pact.count}` : '');
  const byLevel = new Map();
  for (const s of list) { if (!byLevel.has(s.level)) byLevel.set(s.level, []); byLevel.get(s.level).push(s); }
  const conc = (c.play || {}).concentration;
  const rows = [...byLevel.entries()].map(([lvl, spells]) => `<div class="sp-level">${lvl === 0 ? 'Cantrips' : 'Level ' + lvl}</div>` + spells.map((s) => {
    const e = s.entry || {}, f = e.fields || {};
    const tags = [
      s.concentration ? '<span class="tag c">C</span>' : '', s.ritual ? '<span class="tag r">R</span>' : '',
      s.free ? `<span class="tag ${s.free.used ? '' : 'r'}">free${s.free.used ? ' used' : ''}</span>` : '',
      s.single ? `<span class="tag ${s.single.used ? '' : 'r'}">1×${s.single.used ? ' used' : ''}</span>` : '',
      s.missing ? '<span class="tag miss">not in database</span>' : '',
      conc && conc.spell === s.name ? '<span class="tag c">concentrating</span>' : '',
    ].join('');
    const fieldList = ['Casting Time', 'Range', 'Components', 'Duration'].filter((k) => f[k]).map((k) => `<dt>${k}</dt><dd>${esc(f[k])}</dd>`).join('');
    return `<details class="sp ${s.prepared || s.always ? '' : 'unprep'}"><summary><span class="nm">${esc(s.name)}</span>${tags}${s.from ? `<span class="tag">${esc(s.from)}</span>` : ''}<button class="cast" data-act="cast" data-i="${s.index}">Cast</button></summary>
      <div class="body"><dl class="fields">${fieldList}</dl>${paras(e.text)}${f['At Higher Levels'] ? `<p><b>Using a higher-level slot.</b> ${esc(f['At Higher Levels'])}</p>` : ''}${s.notes ? `<p class="muted">${esc(s.notes)}</p>` : ''}
      <div class="row">${s.always ? '<span class="muted small">Always prepared</span>' : `<button data-act="prep" data-i="${s.index}">${s.prepared ? 'Unprepare' : 'Prepare'}</button>`}<button class="danger" data-act="spRemove" data-i="${s.index}">Remove</button></div></div></details>`;
  }).join('')).join('');
  return `<div class="card"><h3><span class="grow">Spells</span><button data-act="spAdd">Add spell</button></h3><div class="sp-head">${heads}</div><div class="small muted num">${slotLine}</div>${rows || '<p class="muted">No spells yet.</p>'}</div>`;
}

/* ----- features ----- */
function featuresHtml() {
  const c = state.char, blocks = [];
  const featBlock = (title, items) => items.length ? `<div class="card"><h3>${esc(title)}</h3>${items.map((f) => `<details class="feat"><summary>${esc(f.name)}${f.level ? ` <span class="lv">level ${f.level}</span>` : ''}</summary><div class="txt">${esc(f.text)}</div></details>`).join('')}</div>` : '';
  for (const k of D.classes) {
    const ce = resolve(c, state.lib, 'class', k.cls).entry;
    blocks.push(ce ? featBlock(`${k.cls} ${k.level}`, featuresUpTo(ce, k.level)) : `<div class="card"><h3>${esc(k.cls)}</h3><p class="muted">Not in your database yet.</p></div>`);
    if (k.subclass) {
      const se = resolve(c, state.lib, 'subclass', k.subclass).entry;
      blocks.push(se ? featBlock(k.subclass, featuresUpTo(se, k.level)) : `<div class="card"><h3>${esc(k.subclass)}</h3><p class="muted">Not in your database yet.</p></div>`);
    }
  }
  for (const [type, name] of [['species', c.species], ['background', c.background]]) {
    if (!name) continue;
    const e = resolve(c, state.lib, type, name).entry;
    const items = e ? (e.sections || []).flatMap((s) => s.items || []).map((i) => ({ name: i.name, text: i.text })) : [];
    blocks.push(e ? featBlock(name, items.length ? items : [{ name, text: e.text || '' }]) : `<div class="card"><h3>${esc(name)}</h3><p class="muted">Not in your database yet.</p></div>`);
  }
  const feats = (c.feats || []).map((f) => { const e = resolve(c, state.lib, 'feat', f.name).entry; return { name: f.name + (e ? '' : ' (not in database)'), text: e ? [e.text, ...(e.sections || []).flatMap((s) => (s.items || []).map((i) => `${i.name}. ${i.text}`))].filter(Boolean).join('\n') : '' }; });
  blocks.push(featBlock('Feats', feats));
  blocks.push(featBlock('Your own features', (c.custom?.features || []).map((f) => ({ name: f.name, text: f.text || f.description || '' }))));
  return blocks.join('') || '<div class="card"><p class="muted">No features.</p></div>';
}

/* ----- notes ----- */
function notesHtml() {
  const c = state.char;
  return `<div class="card"><h3>Notes</h3><textarea data-act="notes" data-field="notes" aria-label="Notes">${esc(c.custom?.notes || '')}</textarea></div>
    <div class="card"><h3>Rest notes</h3><p class="small muted">Shown when you finish a rest.</p>
      <label class="small">Short rest<textarea data-act="notes" data-field="short" style="min-height:60px">${esc(c.restNotes?.short || '')}</textarea></label>
      <label class="small">Long rest<textarea data-act="notes" data-field="long" style="min-height:60px">${esc(c.restNotes?.long || '')}</textarea></label></div>`;
}

/* ----- nothing loaded yet ----- */
function renderEmpty() {
  $('#charName').textContent = 'Character Sheet';
  $('#charLine').textContent = '';
  $('#vitals').innerHTML = '';
  $('#tabs').innerHTML = '';
  const step1 = state.lib ? `<p>✓ Library loaded: ${state.lib.all().length} entries${state.libInfo?.exportedAt ? ` (exported ${dateTime(state.libInfo.exportedAt)})` : ''}.</p>` : '<p><b>1.</b> Load your DM database (a saved copy of the D&amp;D Reference app, or its JSON export). It is only read, never changed.</p><button class="primary" data-act="loadLib">Load library</button>';
  const step2 = state.lib ? (state.chars.length ? `<p><b>2.</b> Choose a character.</p><button class="primary" data-act="characters">Characters</button>` : '<p><b>2.</b> Import a character: a file from the old sheet (for example <code>lemmy.json</code>) or one exported from this sheet.</p><button class="primary" data-act="import">Import character</button>') : '';
  $('#main').innerHTML = `<div class="empty"><h2>Character Sheet</h2><div class="card">${step1}${step2}</div></div>`;
  $('#main').style.display = 'block';
  renderSaveState();
}

/* ---------- actions ---------- */
const CL = () => state.char, LB = () => state.lib;

async function onClick(ev) {
  const el = ev.target.closest('[data-act]');
  if (!el || el.closest('#dlgBody')) return;
  const act = el.dataset.act;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
  if (act === 'cast') { ev.preventDefault(); ev.stopPropagation(); }
  const amount = () => Math.floor(+($('#hpAmt')?.value || 0));
  switch (act) {
    case 'tab': state.tab = el.dataset.tab; render(); window.scrollTo({ top: 0 }); return;
    case 'mode': state.mode = state.mode === el.dataset.mode ? 'normal' : el.dataset.mode; renderModeButtons(); return;
    case 'menu': return openMenu();
    case 'characters': return openCharacters();
    case 'loadLib': return loadLibrary();
    case 'import': return importCharacter();
    case 'damage': { const n = amount(); if (n > 0) await apply(P.damage(CL(), LB(), n, { crit: !!$('#hpCrit')?.checked })); return; }
    case 'heal': { const n = amount(); if (n > 0) await apply(P.heal(CL(), LB(), n)); return; }
    case 'temp': { const n = amount(); if (n >= 0) await apply(P.setTempHp(CL(), n, { replace: true })); return; }
    case 'hpAdjust': return hpAdjustDialog();
    case 'hpCheck': {
      const next = JSON.parse(JSON.stringify(CL())), chk = D.hpCheck;
      next.adjust = next.adjust || {};
      if (el.dataset.keep === 'old') next.adjust.hpMax = (+next.adjust.hpMax || 0) + chk.oldSheet - chk.calculated;
      delete next.hpFromOldSheet;
      return apply({ character: next, events: [] }, { snapshot: 'Before HP check' });
    }
    case 'shortRest': return shortRestDialog();
    case 'longRest': return longRestDialog();
    case 'endBattle': return apply(P.endBattle(CL()), { snapshot: 'Before end of battle' }).then(() => toast('Battle over: temporary adjustments cleared'));
    case 'deathRoll': { const r = d20(0, 'normal'); toast(`Death save: <b>${r.kept}</b>`, r.kept < 10 ? 'bad' : '', 4000, true); return apply(P.deathSaveRoll(CL(), LB(), r.kept)); }
    case 'ds': { const ds = CL().play?.deathSaves || { pass: 0, fail: 0 }; const i = +el.dataset.i, cur = +ds[el.dataset.kind] || 0, v = i < cur ? i : i + 1; return apply(el.dataset.kind === 'pass' ? P.setDeathSaves(CL(), v, ds.fail) : P.setDeathSaves(CL(), ds.pass, v)); }
    case 'slot': { const lvl = el.dataset.level, i = +el.dataset.i, left = P.slotsLeft(CL(), D); const used = lvl === 'pact' ? left.pact.count - left.pact.left : D.slots[lvl - 1] - left.regular[lvl - 1]; return apply(P.setSlotsUsed(CL(), LB(), lvl === 'pact' ? 'pact' : +lvl, i < used ? i : i + 1)); }
    case 'tpip': { const t = D.trackers.find((x) => x.key === el.dataset.key); const i = +el.dataset.i; const v = i < t.used ? i : i + 1; return apply(P.useTracker(CL(), LB(), t.key, v - t.used)); }
    case 'tUse': return apply(P.useTracker(CL(), LB(), el.dataset.key, +el.dataset.d));
    case 'hd': { const die = el.dataset.die, h = P.hitDiceLeft(CL(), D)[die], used = h.total - h.left, i = +el.dataset.i; return apply(P.setHitDiceUsed(CL(), LB(), die, i < used ? i : i + 1)); }
    case 'hdSpend': return apply(P.spendHitDie(CL(), LB(), el.dataset.die, rollDie(+el.dataset.die)));
    case 'cond': return apply(P.toggleCondition(CL(), el.dataset.name));
    case 'exh': { const n = +el.dataset.n; return apply(P.setExhaustion(CL(), n === D.exhaustion ? n - 1 : n)); }
    case 'insp': return apply(P.setInspiration(CL(), !CL().play?.inspiration));
    case 'endConc': return apply(P.setConcentration(CL(), null)).then(() => toast('Concentration ended'));
    case 'rollInit': rollTest('Initiative', D.initiative); return;
    case 'check': rollTest(`${ABILITY_NAMES[el.dataset.ab]} check`, D.mods[el.dataset.ab] + D.d20Penalty); return;
    case 'save': rollTest(`${ABILITY_NAMES[el.dataset.ab]} save`, D.saves[el.dataset.ab].bonus); return;
    case 'skill': rollTest(el.dataset.skill, D.skills[el.dataset.skill].bonus); return;
    case 'cast': return castDialog(+el.dataset.i);
    case 'prep': return apply(editSpell(+el.dataset.i, (s) => { s.prepared = !s.prepared; }));
    case 'spRemove': { const s = CL().spells[+el.dataset.i]; if (await ask('Remove spell', `<p>Remove <b>${esc(s.name)}</b> from ${esc(CL().name)}'s spells?</p>`, [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, kind: 'danger' }])) await apply(editSpells((list) => list.splice(+el.dataset.i, 1)), { snapshot: `Before removing ${s.name}` }); return; }
    case 'spAdd': return addSpellDialog();
  }
}

function editSpell(i, fn) { const next = JSON.parse(JSON.stringify(CL())); fn(next.spells[i]); return { character: next, events: [] }; }
function editSpells(fn) { const next = JSON.parse(JSON.stringify(CL())); fn(next.spells); return { character: next, events: [] }; }

let notesTimer = null;
function onInput(ev) {
  const el = ev.target;
  if (el.dataset.act === 'notes') {
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => {
      const next = JSON.parse(JSON.stringify(CL()));
      next.custom = next.custom || {}; next.restNotes = next.restNotes || {};
      if (el.dataset.field === 'notes') next.custom.notes = el.value; else next.restNotes[el.dataset.field] = el.value;
      state.char = next; persist();
    }, 500);
  }
}
async function onChange(ev) {
  const el = ev.target;
  if (el.dataset.act === 'tLeft') {
    const t = D.trackers.find((x) => x.key === el.dataset.key);
    const left = Math.max(0, Math.min(t.max, Math.floor(+el.value || 0)));
    await apply(P.useTracker(CL(), LB(), t.key, (t.max - left) - t.used));
  }
}

/* ---------- dialogs ---------- */
async function castDialog(i) {
  const s = characterSpells(CL(), LB()).find((x) => x.index === i);
  if (!s) return;
  if (s.level === 0) return apply(P.castSpell(CL(), LB(), i, {}));
  const left = P.slotsLeft(CL(), D);
  const opts = [];
  left.regular.forEach((n, k) => { if (k + 1 >= s.level) opts.push({ label: `Level ${k + 1} slot (${n} left)`, value: { slot: k + 1 }, disabled: !n }); });
  if (left.pact && left.pact.level >= s.level) opts.push({ label: `Pact Magic, level ${left.pact.level} (${left.pact.left} left)`, value: { pact: true }, disabled: !left.pact.left });
  if (s.free) opts.push({ label: `Free casting${s.free.used ? ' (used)' : ''}`, value: { free: true }, disabled: s.free.used });
  if (s.single) opts.push({ label: `Single use${s.single.used ? ' (used)' : ''}`, value: { single: true }, disabled: s.single.used });
  if (s.ritual) opts.push({ label: 'As a ritual (no slot, 10 minutes longer)', value: { ritual: true } });
  if (!opts.length) { toast('No way to cast this right now', 'warn'); return; }
  const conc = CL().play?.concentration;
  const warn = s.concentration && conc && conc.spell !== s.name ? `<div class="banner">Casting this ends concentration on <b>${esc(conc.spell)}</b>.</div>` : '';
  const how = await ask(`Cast ${s.name}`, `<p class="muted">Level ${s.level} spell${s.concentration ? ' · concentration' : ''}.</p>${warn}`, [{ label: 'Cancel', value: null }, ...opts.map((o) => ({ ...o, kind: o.disabled ? '' : 'primary' }))]);
  if (!how) return;
  return apply(P.castSpell(CL(), LB(), i, how));
}

async function hpAdjustDialog() {
  const c = CL(), p = c.play || {}, t = p.tempAdjust || {};
  const v = await ask('Adjust', `
    <label>Current HP <input id="aHp" type="number" inputmode="numeric" value="${P.currentHp(c, D)}" min="0" max="${D.hpMax}"></label>
    <label>Temporary HP <input id="aTemp" type="number" inputmode="numeric" value="${+p.temp || 0}" min="0"></label>
    <p class="small muted">For this fight (cleared by a long rest or End battle):</p>
    <div class="row"><label>AC <input id="aAc" type="number" value="${t.ac || 0}" style="width:80px"></label><label>Speed <input id="aSpd" type="number" value="${t.speed || 0}" style="width:80px"></label><label>Save DC <input id="aDc" type="number" value="${t.saveDc || 0}" style="width:80px"></label></div>
    ${c.adjust?.hpMax ? `<p class="small muted">HP maximum includes a permanent adjustment of ${sign(c.adjust.hpMax)} (from the old sheet).</p>` : ''}`,
  [{ label: 'Cancel', value: null }, { label: 'Save', value: true, kind: 'primary' }]);
  if (!v) return;
  const hp = +$('#aHp').value, temp = +$('#aTemp').value, ac = +$('#aAc').value, spd = +$('#aSpd').value, dc = +$('#aDc').value;
  let r = P.setHp(CL(), LB(), hp).character;
  r = P.setTempHp(r, temp, { replace: true }).character;
  r = P.setTempAdjust(r, 'ac', ac).character;
  r = P.setTempAdjust(r, 'speed', spd).character;
  r = P.setTempAdjust(r, 'saveDc', dc).character;
  await apply({ character: r, events: [] });
}

async function shortRestDialog() {
  await Store.snapshot(CL(), 'Before short rest');
  const body = () => {
    const hd = P.hitDiceLeft(CL(), derive(CL(), LB())), dd = derive(CL(), LB());
    return `<p>HP <b>${P.currentHp(CL(), dd)}</b> / ${dd.hpMax}. Spend hit dice to heal (roll + CON ${sign(dd.mods.CON)} each).</p>
      <div class="choice">${Object.entries(hd).map(([die, h]) => `<button type="button" data-hd="${die}" ${h.left ? '' : 'disabled'}><span>Roll a d${die}</span><span class="muted">${h.left} of ${h.total} left</span></button>`).join('')}</div>
      ${CL().play?.concentration ? `<label class="row"><input type="checkbox" id="srConc"> Stop concentrating on ${esc(CL().play.concentration.spell)}</label>` : ''}`;
  };
  const v = await ask('Short rest', body(), [{ label: 'Cancel', value: false }, { label: 'Finish short rest', value: true, kind: 'primary' }], {
    onBody: async (ev) => {
      const b = ev.target.closest('[data-hd]');
      if (!b) return;
      const die = b.dataset.hd;
      const r = P.spendHitDie(CL(), LB(), die, rollDie(+die));
      state.char = r.character; await persist(); render();
      await handleEvents(r.events.filter((e) => e.type !== 'revived'));
      const keepConc = $('#srConc')?.checked;
      $('#dlgBody').innerHTML = body();
      if (keepConc && $('#srConc')) $('#srConc').checked = true;
    },
  });
  if (!v) { render(); return; }
  const endConc = !!$('#srConc')?.checked;
  await apply(P.shortRest(CL(), LB(), { endConcentration: endConc }));
}

async function longRestDialog() {
  const conc = CL().play?.concentration;
  const v = await ask('Long rest', `<p>Restore HP, spell slots, hit dice and long-rest trackers; remove one level of Exhaustion.</p>${conc ? `<label class="row"><input type="checkbox" id="lrConc" checked> Stop concentrating on ${esc(conc.spell)}</label>` : ''}`,
    [{ label: 'Cancel', value: false }, { label: 'Take long rest', value: true, kind: 'primary' }]);
  if (!v) return;
  const endConc = conc ? !!$('#lrConc')?.checked : true;
  await apply(P.longRest(CL(), LB(), { endConcentration: endConc }), { snapshot: 'Before long rest' });
}

async function addSpellDialog() {
  const c = CL();
  const classes = D.casting.map((x) => x.cls);
  const maxLvl = maxSpellLevel(D);
  const have = new Set((c.spells || []).map((s) => fold(s.name)));
  let pool = 'class', q = '';
  const list = () => {
    let src = pool === 'all' ? LB().all('spell') : [...new Map(classes.flatMap((k) => classSpellList(LB(), k, maxLvl).map((e) => [e.id, e]))).values()];
    if (q) src = src.filter((e) => fold(e.name).includes(fold(q)));
    // The character keeps a spell by name, so the same name from two books is listed once.
    src = [...new Map(src.map((e) => [fold(e.name), e])).values()];
    src = src.sort((a, b) => P.spellLevel(a) - P.spellLevel(b) || a.name.localeCompare(b.name)).slice(0, 120);
    return src.map((e) => `<button type="button" data-add="${esc(e.id)}" ${have.has(fold(e.name)) ? 'disabled' : ''}><span>${esc(e.name)}</span><span class="muted">${P.spellLevel(e) ? 'L' + P.spellLevel(e) : 'cantrip'}${have.has(fold(e.name)) ? ' · have' : ''}</span></button>`).join('') || '<p class="muted">No matches.</p>';
  };
  const fromSel = classes.length ? `<label>Spell for <select id="asFrom">${classes.map((k) => `<option>${esc(k)}</option>`).join('')}<option value="">Other (feat, item…)</option></select></label>` : '';
  await ask('Add spell', `${fromSel}<input id="asQ" type="search" placeholder="Search spells" aria-label="Search spells">
    <label class="row small"><input type="checkbox" id="asAll"> Show every spell, not just ${esc(classes.join(' / ') || 'class')} spells up to level ${maxLvl}</label>
    <div id="asList" class="choice" style="max-height:45vh;overflow:auto">${list()}</div>`, [{ label: 'Done', value: true, kind: 'primary' }], {
    onOpen: (body) => {
      body.querySelector('#asQ').addEventListener('input', (e) => { q = e.target.value; body.querySelector('#asList').innerHTML = list(); });
      body.querySelector('#asAll').addEventListener('change', (e) => { pool = e.target.checked ? 'all' : 'class'; body.querySelector('#asList').innerHTML = list(); });
    },
    onBody: async (ev, finish) => {
      const b = ev.target.closest('[data-add]');
      if (!b) return;
      const e = LB().byId(b.dataset.add);
      const from = $('#asFrom') ? $('#asFrom').value : '';
      await apply(editSpells((sp) => sp.push({ name: e.name, from, prepared: true, always: false })));
      have.add(fold(e.name));
      b.disabled = true;
      toast(`Added ${e.name}`);
    },
  });
}

async function openMenu() {
  const theme = document.documentElement.dataset.theme;
  const v = await ask('Menu', `<div class="menu-list">
    <button type="button" data-m="characters">Characters</button>
    <button type="button" data-m="import">Import character</button>
    <button type="button" data-m="history" ${state.char ? '' : 'disabled'}>History (restore an earlier version)</button>
    <button type="button" data-m="export" ${state.char ? '' : 'disabled'}>Save character file</button>
    <button type="button" data-m="loadLib">Load library${state.libInfo ? ` <span class="muted small">(${state.lib.all().length} entries, ${dateTime(state.libInfo.loadedAt)})</span>` : ''}</button>
    <button type="button" data-m="theme">${theme === 'dark' ? 'Light' : 'Dark'} theme</button>
    </div><p class="small muted">${Store.mem ? 'This browser is blocking storage: changes are kept only until the page closes.' : `Saved on this device${Store.persisted ? ' (protected from clean-up)' : ''}. On iPhone or iPad, add this page to your Home Screen so Safari keeps your data.`}</p>`,
  [{ label: 'Close', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-m]'); if (b) finish(b.dataset.m); } });
  if (v === 'characters') return openCharacters();
  if (v === 'import') return importCharacter();
  if (v === 'history') return openHistory();
  if (v === 'export') return exportCharacter();
  if (v === 'loadLib') return loadLibrary();
  if (v === 'theme') { const t = theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; try { localStorage.setItem('elarun.sheet.theme', t); } catch { /* blocked */ } }
}

async function openCharacters() {
  if (!state.chars.length) return importCharacter();
  const rows = state.chars.map((c) => { let line = ''; try { const d = derive(c, state.lib); line = `Level ${d.totalLevel} ${d.classes.map((k) => k.cls).join('/')}`; } catch { /* ignore */ } return `<button type="button" data-open="${esc(c.id)}"><span><b>${esc(c.name)}</b> <span class="muted small">${esc(line)}</span></span><span class="muted small">${dateTime(c.savedAt)}</span></button>`; }).join('');
  const v = await ask('Characters', `<div class="choice">${rows}</div>`, [{ label: 'Import character', value: 'import' }, { label: 'Close', value: null }],
    { onBody: (ev, finish) => { const b = ev.target.closest('[data-open]'); if (b) finish('open:' + b.dataset.open); } });
  if (v === 'import') return importCharacter();
  if (v && v.startsWith('open:')) { state.char = state.chars.find((c) => c.id === v.slice(5)); state.savedAt = state.char.savedAt; await Store.setMeta('lastChar', state.char.id); state.tab = 'play'; $('#main').style.display = ''; render(); }
}

async function openHistory() {
  const snaps = await Store.snapshots(CL().id);
  if (!snaps.length) { await ask('History', '<p class="muted">No earlier versions yet. One is kept automatically before rests, battles ending, imports and other big changes.</p>'); return; }
  const v = await ask('History', `<p class="small muted">Restoring keeps a copy of how things are now, so you can undo it.</p><div class="choice">${snaps.map((s) => `<button type="button" data-sid="${s.sid}"><span>${esc(s.reason)}</span><span class="muted small">${dateTime(s.at)}</span></button>`).join('')}</div>`,
    [{ label: 'Close', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-sid]'); if (b) finish(+b.dataset.sid); } });
  if (!v) return;
  const snap = snaps.find((s) => s.sid === v);
  if (!(await ask('Restore', `<p>Go back to <b>${esc(snap.reason)}</b> (${dateTime(snap.at)})?</p>`, [{ label: 'Cancel', value: false }, { label: 'Restore', value: true, kind: 'primary' }]))) return;
  await apply({ character: snap.data, events: [] }, { snapshot: 'Before restoring ' + dateTime(snap.at) });
  toast('Restored');
}

function exportCharacter() {
  const c = CL();
  const blob = new Blob([JSON.stringify({ format: 'elarun-character', version: 1, exportedAt: new Date().toISOString(), character: c }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fold(c.name).replace(/[^a-z0-9]+/g, '-') + '-character.json';
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ---------- files: library and characters ---------- */
function pickFile(accept) {
  return new Promise((res) => {
    const inp = $('#fileIn');
    inp.value = ''; inp.accept = accept;
    inp.onchange = () => { const f = inp.files[0]; if (!f) return res(null); f.text().then((t) => res({ name: f.name, text: t })); };
    inp.click();
  });
}

/** The DM database's data from a JSON export or a saved copy of the app. Only player content is kept. */
function parseLibraryFile(text) {
  let payload;
  if (/^\s*\{/.test(text)) payload = JSON.parse(text);
  else {
    const m = /<script id="seedData" type="application\/json">([\s\S]*?)<\/script>/.exec(text);
    if (!m) throw new Error('No DM database data found in this file');
    payload = JSON.parse(m[1]);
  }
  if (!Array.isArray(payload.entries)) throw new Error('This file is not a DM database export');
  return { entries: payload.entries.filter((e) => e && PLAYER_TYPES.has(e.type)), exportedAt: payload.exportedAt || null };
}

async function loadLibrary() {
  const f = await pickFile('.html,.htm,.json,application/json,text/html');
  if (!f) return;
  try {
    const lib = parseLibraryFile(f.text);
    const info = { name: f.name, exportedAt: lib.exportedAt, loadedAt: new Date().toISOString(), count: lib.entries.length };
    await Store.setMeta('library', { entries: lib.entries, info });
    state.lib = createLibrary(lib); state.libInfo = info;
    toast(`Library loaded: ${lib.entries.length} entries`);
    render();
  } catch (err) { await ask('Could not load the library', `<p>${esc(err.message)}</p>`); }
}

/** Characters from a file: this sheet's own format, or the old sheet's { db: { characters } } (JSON or HTML). */
function parseCharacterFile(text) {
  if (/^\s*\{/.test(text)) {
    const j = JSON.parse(text);
    if (j.format === 'elarun-character' && j.character) return { kind: 'new', list: [j.character] };
    const db = j.db || j;
    if (Array.isArray(db.characters)) return { kind: 'old', db, list: db.characters };
  } else {
    const line = text.split('\n').find((l) => l.startsWith('let db = '));
    if (line) { const db = JSON.parse(line.slice(9).replace(/;\s*(\/\*.*)?$/, '')); if (Array.isArray(db.characters)) return { kind: 'old', db, list: db.characters }; }
  }
  throw new Error('No characters found in this file');
}

async function importCharacter() {
  if (!state.lib) { await ask('Library first', '<p>Load your DM database first, so the sheet can work out each character’s numbers.</p>'); return loadLibrary(); }
  const f = await pickFile('.json,.html,.htm,application/json,text/html');
  if (!f) return;
  let parsed;
  try { parsed = parseCharacterFile(f.text); } catch (err) { await ask('Could not import', `<p>${esc(err.message)}</p>`); return; }
  let picks = parsed.list;
  if (picks.length > 1) {
    const v = await ask('Import which characters?', `<div class="choice">${picks.map((c, i) => `<label class="row"><input type="checkbox" data-pick="${i}" checked> ${esc(c.name)}</label>`).join('')}</div>`,
      [{ label: 'Cancel', value: null }, { label: 'Import', value: true, kind: 'primary' }]);
    if (!v) return;
    picks = picks.filter((_, i) => document.querySelector(`[data-pick="${i}"]`)?.checked !== false);
  }
  let last = null;
  for (const raw of picks) {
    const c = parsed.kind === 'old' ? migrateOldCharacter(raw, parsed.db, state.lib) : raw;
    const existing = state.chars.find((x) => x.id === c.id);
    if (existing && !(await ask('Replace?', `<p>${esc(c.name)} is already on this device. Replace it with the version from the file? The current one is kept in History.</p>`, [{ label: 'Keep current', value: false }, { label: 'Replace', value: true, kind: 'primary' }]))) continue;
    if (existing) await Store.snapshot(existing, 'Before import');
    state.char = c; await persist(); await Store.snapshot(c, 'Imported from ' + f.name);
    last = c;
    if (c.migrationNotes?.length) toast(`${c.name}: ${c.migrationNotes.join(' ')}`, 'warn', 9000);
  }
  if (last) { state.tab = 'play'; $('#main').style.display = ''; render(); toast(`Imported ${picks.length} character${picks.length === 1 ? '' : 's'}`); }
}

/* ---------- start ---------- */
async function boot() {
  await Store.open();
  const lib = await Store.getMeta('library');
  if (lib && lib.entries) { state.lib = createLibrary(lib); state.libInfo = lib.info || null; }
  state.chars = await Store.characters();
  const last = await Store.getMeta('lastChar');
  state.char = state.chars.find((c) => c.id === last) || state.chars[0] || null;
  state.savedAt = state.char?.savedAt || null;
  document.addEventListener('click', onClick);
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  addEventListener('online', renderSaveState);
  addEventListener('offline', renderSaveState);
  for (const q of ['(min-width: 760px)', '(min-width: 1180px)']) matchMedia(q).addEventListener?.('change', () => render());
  render();
}
boot().catch((err) => { console.error(err); document.body.insertAdjacentHTML('beforeend', `<div class="banner bad" style="margin:10px">The sheet could not start: ${esc(err.message)}</div>`); });
window.__sheet = { state, derive: () => D };   // for checks in tests and the console

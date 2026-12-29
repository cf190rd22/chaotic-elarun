/* Character sheet: the screen. All rules live in ../lib; this file shows the character and turns
   taps into play actions. Every change is saved on this device straight away. */
import { Store } from '../lib/store.js';
import { createLibrary, seedFromHtml, featuresUpTo, hitDie, keepForPlayers, isLegacy, tableSlots, pactSlots } from '../lib/library.js';
import * as L from '../lib/levelup.js';
import * as LY from '../lib/layout.js';
import { ico, FA_GALLERY, concTag, ritTag } from '../lib/icons.js';
import * as B from '../lib/build.js';
import * as CC from '../lib/creationcheck.js';
import * as SRC from '../lib/sources.js';
import * as Q from '../lib/equipment.js';
import * as I from '../lib/inventory.js';
import * as MT from '../lib/matching.js';
import * as C from '../lib/companions.js';
import { partyStatus } from '../lib/partystatus.js';
import * as S from '../lib/statblock.js';
import * as X from '../lib/export.js';
import * as Y from '../lib/sync.js';
import * as A from '../lib/actions.js';
import { suggestMode, DAMAGE_TYPES } from '../lib/modetext.js';
import * as T from '../lib/trackers.js';
import * as RM from '../lib/reminders.js';
import { encryptText, decryptText, NO_LOCK } from '../lib/secret.js';
import * as SL from '../lib/sharedlib.js';
import * as N from '../lib/inbox.js';
import * as PI from '../lib/party.js';
import { derive, resolve, netAd } from '../lib/engine.js';
import * as P from '../lib/play.js';
import * as H from '../lib/hold.js';
import * as RU from '../lib/rulings.js';
import { spellDamageBonus } from '../lib/bonuses.js';
import { SPIRIT_CLASS, spiritDefs, spiritCount, chosenSpirits, sojournerLevel, hasNexus, spiritListSpells } from '../lib/spirits.js';
import { itemSpellsFor, addItemSpells } from '../lib/spells.js';
import { itemFlags } from '../lib/itemflags.js';
import { arcanumLevels, characterSpells, classSpellList, prepLimits, prepCounts, maxSpellLevel, castsWithSlots, canRitual, syncSubclassSpells, needsLand, LAND_TYPES, spellColumnChoices, spellGist, SPELL_FILTERS, filterSpells } from '../lib/spells.js';
import { migrateOldCharacter } from '../lib/migrate-old.js';
import * as DDB from '../lib/ddb.js';
import { auditLibrary, auditEntry } from '../lib/audit.js';
import { defences, damageAfterDefences, conditionalAgainst } from '../lib/defences.js';
import { DMG_SVG } from '../lib/dmgicons.js';
import { d20, rollDie, rollExpr } from '../lib/dice.js';
import { ABILITIES, ABILITY_NAMES, SKILLS, abilityMod, MASTERY } from '../lib/rules-data.js';
import { fold, shortSource, setSourceTags, defaultShortSource, htmlToText } from '../lib/text.js';
import { evaluate, isBonusFormula, bonusOf as adjValue } from '../lib/formula.js';
import { renderDesc, inlineFmt, cleanNote } from '../lib/richtext.js';
import { createIndex, conceptFor, tokens as sTokens } from '../lib/search.js';

const CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];

const state = { dm: false, lib: null, libInfo: null, chars: [], char: null, tab: (() => { try { return localStorage.getItem('elarun.sheet.tab') || 'features'; } catch { return 'features'; } })(), mode: 'normal', rolls: [], savedAt: null };

/* ---------- small helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const sign = (n) => (n >= 0 ? '+' : '−') + Math.abs(n);
const time = (iso) => iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
const dateTime = (iso) => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
/** Sort key for a subclass: the part after "... of (the)", so Warrior of the Elements sits under E. */
const subKey = (n) => fold(String(n || '')).replace(/^[a-z' ]*?\bof\s+(?:the\s+)?/, '');
const bySub = (a, b) => subKey(a.name).localeCompare(subKey(b.name)) || a.name.localeCompare(b.name);
const condName = (x) => (typeof x === 'string' ? x : x?.name || '');
/** A name with icons after it (Concentration, Ritual, star, pin): the last word and its icons never part, so an icon
    doesn't drop to a line of its own ("Tasha's Hideous Laughter ◈"). */
const glueName = (name, icons) => { const n = String(name || ''), i = n.lastIndexOf(' '); return icons ? `${esc(n.slice(0, i + 1))}<span class="nw">${esc(n.slice(i + 1))}${icons}</span>` : esc(n); };
const paras = (t) => String(/<\/?(?:div|p|br|span|b|i|em|strong|ul|ol|li|h\d)\b[^>]*>|&nbsp;|&amp;/i.test(String(t || '')) ? htmlToText(t) : t || '').split(/\n+/).filter((x) => x.trim()).map((x) => `<p>${esc(x)}</p>`).join('');

/** A book's short label (PHB, DMG…) as the DM database shows it, with the full name on hover. */
const srcTag = (src) => src ? `<span class="srctag" title="${esc(src)}">${esc(shortSource(src))}</span>` : '';
/** Which pop-up messages to show (Menu → Layout and look): alerts (reminders, saves to make, warnings, anything you
 *  need to act on), roll results, and confirmations ("Saved", "Shows in the battle box"). Confirmations are off at first. */
const TOAST_KINDS = [['alert', 'Alerts', 'Reminders, saves to make, warnings and anything you need to act on'], ['roll', 'Roll results', 'The total of a roll you tapped'], ['info', 'Confirmations', 'Saved, added, switched on, in the battle box…']];
const toastWant = () => ({ alert: true, roll: true, info: false, ...(lsGet('toastKinds', null) || {}), done: true });
const toastKind = (kind, msg, html) => (/\bdone\b/.test(kind) ? 'done' : /\b(warn|bad|rem|alert)\b/.test(kind) || (html && /<button/.test(msg)) ? 'alert' : /\broll\b/.test(kind) ? 'roll' : 'info');
function toast(msg, kind = '', ms = 3500, html = false) {
  if (!toastWant()[toastKind(kind, msg, html)]) return;
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  if (html) el.innerHTML = msg; else el.textContent = msg;
  const tb = $('#tabs'); if (tb?.offsetHeight) document.documentElement.style.setProperty('--tabs-h', tb.offsetHeight + 'px');
  // A pop-up open: the message shows inside it (a page message would sit under the pop-up, unseen).
  const dlg = $('#dlg'); let box = $('#toasts');
  if (dlg?.open) { box = dlg.querySelector('.dlg-toasts') || dlg.appendChild(Object.assign(document.createElement('div'), { className: 'dlg-toasts toasts', ariaLive: 'polite' })); }
  box.appendChild(el);
  while (box.children.length > 3) box.firstElementChild.remove();   // never cover the screen
  el.onclick = () => el.remove();
  setTimeout(() => el.remove(), ms);
}

/** A message inside the open dialog, by its buttons (a toast would sit behind the dialog, unseen). */
function dlgWarn(msg) {
  const body = $('#dlgBody'); if (!body) return toast(msg, 'warn', 5000);
  let w = $('#dlgWarn'); if (!w) { w = document.createElement('p'); w.id = 'dlgWarn'; w.className = 'dlg-warn'; w.setAttribute('role', 'alert'); body.appendChild(w); }
  w.textContent = msg; w.classList.remove('pulse'); void w.offsetWidth; w.classList.add('pulse');
  const empty = body.querySelector('input[type="number"]:placeholder-shown, input[data-mv]'); if (empty && empty.value === '') empty.focus();
}
/** A dialog. buttons: [{ label, value, kind }]. onBody(event, close) handles taps inside the body. Resolves with the chosen value (null if dismissed). */
/* Any chooser with a long list (subclasses, classes, options, languages, tools…) gets a search box at the
   top, unless it has its own. It filters by the visible name of each choice. */
function addDialogSearch(body) {
  if (body.querySelector('input[type="search"]')) return;
  const lists = [...body.querySelectorAll('.choice')];
  const items = lists.flatMap((l) => [...l.children]);
  if (items.length < 8) return;
  const q = document.createElement('input');
  q.type = 'search'; q.className = 'dlg-q'; q.placeholder = 'Search…'; q.setAttribute('aria-label', 'Search this list');
  const first = lists[0], before = first.previousElementSibling?.tagName === 'H4' ? first.previousElementSibling : first;
  before.parentNode.insertBefore(q, before);
  const name = (el) => fold((el.querySelector('summary') || el).textContent);
  q.addEventListener('input', () => {
    const t = fold(q.value.trim());
    for (const el of items) el.hidden = !!t && !name(el).includes(t);
    for (const l of lists) {
      const none = ![...l.children].some((x) => !x.hidden);
      l.hidden = none && !!t;
      const h = l.previousElementSibling; if (h && h.tagName === 'H4') h.hidden = none && !!t;
    }
  });
}
function ask(title, html, buttons = [{ label: 'OK', value: true, kind: 'primary' }], { onBody, onOpen, check } = {}) {
  const dlg = $('#dlg');
  $('#dlgTitle').textContent = title;
  // Opened from the menu: a way back to where you were in it.
  const back = title !== 'Menu' ? state.menuBack : null; state.menuBack = null;
  const body = $('#dlgBody'), fresh = body.cloneNode(false);
  body.replaceWith(fresh);
  fresh.className = 'dlg-body';
  fresh.innerHTML = html;
  addDialogSearch(fresh);
  const box = $('#dlgBtns');
  box.innerHTML = '';
  return new Promise((resolveP) => {
    let done = false;
    // Safari doesn't focus a tapped button, so on close it hands focus back to whatever had it before (often the
    // search box at the top) and scrolls there. Where the page and its columns were is put back.
    const tab0 = state.tab, y0 = window.scrollY, cols0 = [...document.querySelectorAll('#main > .col')].map((x) => [x.classList[1], x.scrollTop]);
    const keepPlace = () => {
      if (state.tab !== tab0 || state.keepTop) return;
      if (y0 > 8 && window.scrollY < y0 - 40) window.scrollTo(0, Math.min(y0, document.documentElement.scrollHeight - innerHeight));
      for (const [cls, top] of cols0) { const col = document.querySelector(`#main > .${cls}`); if (col && top > 8 && col.scrollTop < top - 40) col.scrollTop = top; }
    };
    const finish = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); if (document.activeElement && document.activeElement !== document.body && !dlg.contains(document.activeElement)) document.activeElement.blur?.(); keepPlace(); requestAnimationFrame(() => { keepPlace(); setTimeout(keepPlace, 60); }); resolveP(v); };
    buttons.forEach((b) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = b.label;
      if (b.kind) el.className = b.kind;
      if (b.disabled) el.disabled = true;
      // check(value): a message keeps the dialog open (nothing typed is lost); nothing means close.
      el.onclick = () => { const why = check && b.value ? check(b.value) : ''; if (why) { dlgWarn(why); return; } finish(b.value); };
      box.appendChild(el);
    });
    if (back != null) { const bb = document.createElement('button'); bb.type = 'button'; bb.className = 'dlg-back'; bb.innerHTML = `${ico('fa:chevron-left')} Menu`; bb.title = 'Back to the menu'; bb.onclick = (e) => { e.preventDefault(); finish(null); setTimeout(() => openMenu(back || null), 60); }; $('#dlgTitle').prepend(bb); }
    if (onBody) fresh.addEventListener('click', (ev) => onBody(ev, finish));
    // The close event of a previous dialog arrives after this one has opened: ignore it while open.
    dlg.onclose = () => { if (!dlg.open) finish(null); };
    // Click away (outside the box, on the dimmed page) closes it, as Escape does. Press and release must both be
    // outside, so selecting text in the box and letting go outside doesn't close it.
    const outside = (e) => { const r = dlg.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
    let downOut = false;
    dlg.onpointerdown = (e) => { downOut = e.target === dlg && outside(e); };
    dlg.onclick = (e) => { if (downOut && e.target === dlg && outside(e)) finish(null); downOut = false; };
    const tt = $('#dlgTitle'); tt.tabIndex = -1; tt.autofocus = matchMedia('(pointer: coarse)').matches;
    dlg.classList.toggle('dlg-menu', title === 'Menu');
    dlg.showModal();
    if (onOpen) onOpen(fresh);
  });
}

/* ---------- saving ---------- */
/** The library changed (loaded, or updated by the DM): items, spells and a background that weren't in it before and are
    now are linked to it, on every character on this device. Each match is added to that character's Import check. */
async function relinkAll({ quiet = false } = {}) {
  if (!state.lib) return;
  const got = [];
  for (let k = 0; k < state.chars.length; k++) {
    const ch = state.chars[k];
    const r = I.relinkToLibrary(ch, state.lib);
    if (!r.matched.length) continue;
    r.character.savedAt = await Store.saveCharacter(r.character);
    state.chars[k] = r.character;
    if (state.char?.id === ch.id) { state.char = r.character; D = derive(state.char, state.lib); }
    got.push(`${ch.name}: ${r.matched.join(', ')}`);
  }
  if (got.length && !quiet) toast(`Matched to the library: ${esc(got.join(' · '))}. <button class="sm" data-act="importCheck">Check them</button>`, '', 10000, true);
  if (got.length) scheduleSync();
  setTimeout(checkNewClasses, 1500);
}

/* ----- Class check: what the sheet reads from each class and subclass (Actions rows, trackers, spells, saves), and
   what a feature seems to say that it didn't pick up. A class or subclass new to the library is checked on its own. ----- */
const classNames = () => state.lib ? state.lib.all('class').flatMap((ce) => [ce.name, ...state.lib.subclassesOf(ce.name).map((s) => `${ce.name} / ${s.name}`)]) : [];
async function checkNewClasses() {
  if (!state.lib || checkNewClasses.busy) return;
  const names = classNames(), seen = lsGet('classChecked', null);
  if (!seen) { lsSet('classChecked', names); return; }   // the first time: what's there now is the starting point
  const fresh = names.filter((n) => !seen.includes(n));
  if (!fresh.length) return;
  checkNewClasses.busy = true;
  try {
    const res = [];
    for (const n of fresh) { const [cls, sub] = n.split(' / '); try { res.push({ cls, sub: sub || null, ...auditEntry(state.lib, cls, sub || null) }); } catch (e) { res.push({ cls, sub, error: String(e.message || e), findings: [], trackers: [] }); } await new Promise((r) => setTimeout(r, 0)); }
    lsSet('classChecked', names);
    state.classCheck = { at: Date.now(), res, only: true };
    const n = res.reduce((s, r) => s + r.findings.filter((f) => f.issues.length).length + (r.error ? 1 : 0), 0);
    toast(`${fresh.length === 1 ? `New in the library: ${esc(fresh[0])}` : `${fresh.length} new classes or subclasses`}: ${n ? `${n} thing${n > 1 ? 's' : ''} the sheet didn’t fully read.` : 'the sheet read every feature.'} <button class="sm" data-act="classCheck" data-last="1">See the check</button>`, n ? 'warn' : '', 12000, true);
  } finally { checkNewClasses.busy = false; }
}
async function classCheckReport(last = false) {
  if (!state.lib) return;
  if (!last || !state.classCheck) {
    toast('Checking every class and subclass…', '', 3000);
    await new Promise((r) => setTimeout(r, 30));
    const res = await auditLibrary(state.lib, (i) => (i % 8 ? null : new Promise((r) => setTimeout(r, 0))));
    state.classCheck = { at: Date.now(), res, only: false };
  }
  const { res, only } = state.classCheck;
  const bad = res.filter((r) => r.error || r.findings.some((f) => f.issues.length));
  const total = bad.reduce((s, r) => s + r.findings.filter((f) => f.issues.length).length + (r.error ? 1 : 0), 0);
  const one = (r) => `<details class="cc-e"><summary><b>${esc(r.cls)}${r.sub ? ` / ${esc(r.sub)}` : ''}</b> <span class="small muted">${r.error ? 'Couldn’t be built' : `${r.findings.filter((f) => f.issues.length).length} to look at`}</span></summary>
      ${r.error ? `<p class="warn-text small">${esc(r.error)}</p>` : ''}<p class="small muted">Trackers: ${esc(r.trackers.join(', ') || 'None')}</p>
      <ul class="cc-l">${r.findings.map((f) => `<li class="${f.issues.length ? 'cc-bad' : ''}"><b>L${f.level} ${esc(f.name)}</b>${f.got ? ` <span class="small muted">${esc(f.got)}</span>` : ''}${f.issues.map((x) => `<div class="small warn-text">⚠ ${esc(x)}</div>`).join('')}</li>`).join('')}</ul></details>`;
  const html = `<p class="small muted">${only ? 'Only what’s new in the library.' : `All ${res.length} classes and subclasses.`} Each is built to level 20; every feature is checked for an Actions row, a tracker for limited uses, what it spends, its save and damage, and spells it gives. ${total ? `<b>${total}</b> thing${total > 1 ? 's' : ''} to look at in ${bad.length}.` : 'Nothing to look at.'} Some are fine as they are (a number that changes, a choice you make at the table): tell me the ones that matter.</p>
    ${bad.map(one).join('')}
    <details class="cc-e"><summary><b>Read without a problem</b> <span class="small muted">${res.length - bad.length}</span></summary>${res.filter((r) => !bad.includes(r)).map(one).join('')}</details>`;
  const v = await ask('Class check', html, [{ label: 'Close', value: null }, ...(only ? [{ label: 'Check everything', value: 'all' }] : [])]);
  if (v === 'all') return classCheckReport(false);
}
async function persist({ keepTime = false } = {}) {
  state.savedAt = await Store.saveCharacter(state.char, { keepTime });
  state.char.savedAt = state.savedAt;   // sync compares this with what it last sent
  const i = state.chars.findIndex((c) => c.id === state.char.id);
  if (i >= 0) state.chars[i] = state.char; else state.chars.push(state.char);
  await Store.setMeta('lastChar', state.char.id);
  renderSaveState();
  scheduleSync();
}

/** Apply a play result: keep a snapshot first when asked, save, redraw, then show what happened. */
async function apply(result, { snapshot } = {}) {
  if (!result) return;
  let { character, events = [] } = result;
  const before = character && character !== state.char ? usesSnapshot(state.char, D) : null;
  // One new Versatile weapon (added from Items, the shop, search…): asked one hand or two once it's on the sheet.
  const newGrip = character && state.char && character.id === state.char.id && (character.inventory || []).length === (state.char.inventory || []).length + 1
    ? (character.inventory || []).find((it) => !(state.char.inventory || []).some((x) => x.id === it.id) && it.grip !== 'one' && it.grip !== 'two') : null;
  // Items just added (by you, not a sync) that cast spells: offered to Spells once they're on the sheet.
  const newItems = character && state.char && character.id === state.char.id && !state.undoing && Date.now() - lastUserAt < 15000
    ? (character.inventory || []).filter((it) => !(state.char.inventory || []).some((x) => x.id === it.id)).map((it) => it.id) : [];
  // Items you've just removed (deleted, used up, given away): the spells cast from them go too, in the same Undo step.
  let droppedSpells = 0;
  if (character && state.char && character.id === state.char.id && !state.undoing && Date.now() - lastUserAt < 15000) {
    character = I.dropItemSpells(character, state.char);
    // Counted against before the change, so a removal that already took them (Remove item) is told too.
    const bare = I.dropItemSpells({ ...character, spells: state.char.spells || [] }, state.char);
    droppedSpells = (state.char.spells || []).length - (bare.spells || []).length;
  }
  if (character && character !== state.char) {
    if (snapshot) await Store.snapshot(state.char, snapshot);
    // Quick undo: the last changes to this character, in memory (History keeps the long-term copies).
    if (state.char && character.id === state.char.id && !state.undoing) { undoMeta.set(state.char, { at: Date.now(), label: snapshot ? String(snapshot).replace(/^Before /, '').replace(/^./, (m) => m.toUpperCase()) : changeSummary(state.char, character) }); state.undo = [...(state.undo || []).filter((u) => u.id === character.id).slice(-49), state.char]; if (Date.now() - lastUserAt < 5000) showUndo(); }
    state.char = character;
    await persist();
  }
  render();
  // A rest puts everything back at once: one line for it, not one per slot and feature.
  const rest = events.find((e) => e.type === 'rest');
  if (rest) addLog('rest', rest.rest === 'long' ? 'Long Rest: HP, spell slots and features back' : 'Short Rest');
  else if (before) { try { logChanges(before, usesSnapshot(state.char, D)); } catch { /* the log never stops play */ } }
  for (const e of events) {
    if (e.type === 'cast') addLog('use', `Cast ${e.spell}${e.level ? ` at level ${e.level}` : ''}${e.ritual ? ' as a ritual' : ''}`);
    // In a battle, a cast (not a ritual, which takes 10 minutes) uses its part of the turn.
    if (e.type === 'cast' && !e.ritual && inBattle()) { const rs = state.actRows?.length ? state.actRows : (() => { try { return A.actionRows(state.char, state.lib, D); } catch { return []; } })(); const g = rs.find((x) => x.kind === 'spell' && x.name === e.spell)?.group; if (ECO_K.includes(g)) await markEco(g, { magic: true }); }
    else if (e.type === 'hitDie') addLog('hp', `Spent a d${e.die} hit die: rolled ${e.roll}`);
  }
  const lg = $('#rollLog'); if (lg && (before || events.length)) lg.innerHTML = rollLogHtml();
  await handleEvents(events);
  if (droppedSpells) toast(`${droppedSpells} spell${droppedSpells > 1 ? 's' : ''} from the item taken off Spells too`, 'ok done');
  if (newGrip) await askGrip(newGrip.id);
  if (newItems.length) await autoItemSpells(newItems);
}
/** Items you've just added (from Items, the shop, a pasted list, a DM's gift you accepted) that cast spells: their
    spells go straight into Spells, from the item, with one Undo step. Never for a sync, an import or a library update. */
async function autoItemSpells(ids) {
  const c = state.char, lib = LB();
  let next = c; const got = [];
  for (const id of ids) {
    const it = (c.inventory || []).find((x) => x.id === id); if (!it) continue;
    let r; try { r = itemSpellsFor(next, lib, it); } catch { continue; }
    if (!r.missing.length) continue;
    next = addItemSpells(next, lib, it); got.push(`${it.name}: ${r.missing.length}`);
  }
  if (!got.length) return;
  const n = (next.spells || []).length - (c.spells || []).length;
  await apply({ character: next }, { snapshot: `Before adding spells from ${ids.map((id) => (c.inventory || []).find((x) => x.id === id)?.name).filter(Boolean).join(', ')}` });
  toast(`${n} spell${n > 1 ? 's' : ''} added to Spells from ${got.map((x) => x.replace(/: \d+$/, '')).join(', ')}. Menu → Undo takes them away.`, 'ok done');
}
/** Items that cast spells (an Instrument of the Bards, a Wand of Fireballs): put their spells in Spells, from the item. */
async function offerItemSpells(ids, { asked = false } = {}) {
  const c = state.char, lib = LB();
  const found = ids.map((id) => (c.inventory || []).find((x) => x.id === id)).filter(Boolean).map((it) => ({ it, ...itemSpellsFor(c, lib, it) })).filter((x) => x.missing.length);
  if (!found.length) { if (asked) toast('Its spells are already in Spells'); return; }
  const html = `<p class="small muted">Tick the spells to add to Spells. Each is cast from its item: at the level its text gives, once per dawn or with its charges where the text says so.${found.some((x) => { try { return Q.resolveItem(lib, Q.equipmentTables(lib), x.it).needsAttunement; } catch { return false; } }) ? ' It needs attunement to use.' : ''}</p>`
    + found.map((x, k) => `${found.length > 1 ? `<h4>${esc(x.it.name)}</h4>` : ''}<div class="choice cols">${x.missing.map((n) => `<label class="row isp-row"><input type="checkbox" data-isp="${k}" value="${esc(n)}" checked> ${esc(n)}</label>`).join('')}</div>`).join('');
  const go = await ask(found.length === 1 ? `Spells from ${found[0].it.name}` : 'Spells from your new items', html, [{ label: 'Not now', value: null }, { label: 'Add to Spells', value: 'add', kind: 'primary' }]);
  if (go !== 'add') return;
  let next = state.char, n = 0;
  found.forEach((x, k) => { const pick = [...document.querySelectorAll(`#dlgBody [data-isp="${k}"]:checked`)].map((i) => i.value); if (!pick.length) return; next = addItemSpells(next, lib, x.it, pick); n += pick.length; });
  if (!n) return;
  await apply({ character: next }, { snapshot: `Before adding spells from ${found.map((x) => x.it.name).join(', ')}` });
  toast(`${n} spell${n > 1 ? 's' : ''} added to Spells`);
}
/** A Versatile weapon just added: one hand or two? (Its side panel switches it later.) */
/** Short forms for damage types, as the player wants them ("B" for Bludgeoning, or anything else). Saved as they type. */
async function dtAbbrEdit() {
  const own = lsGet('dtAbbr', {});
  const rows = [...DAMAGE_TYPES, 'Heal'].map((t) => { const k = t.toLowerCase(); return `<label class="dta-r"><span>${esc(t)}</span><input type="text" maxlength="12" data-dta="${k}" value="${esc(own[k] ?? '')}" placeholder="${esc(DT_SHORT[k] || '')}" aria-label="Short form for ${esc(t)}"></label>`; }).join('');
  await ask('Damage type short forms', `<p class="small muted">Shown where a page is set to short damage types. Leave one empty for the usual short form (shown faintly).</p><div class="dta">${rows}</div>`,
    [{ label: 'Reset all', value: 'reset' }, { label: 'Done', value: true, kind: 'primary' }],
    { onOpen: (body) => body.addEventListener('input', (e) => { const k = e.target.dataset?.dta; if (!k) return; const m = lsGet('dtAbbr', {}); const v = e.target.value.trim(); if (v) m[k] = v; else delete m[k]; lsSet('dtAbbr', m); render(); }) })
    .then((v) => { if (v === 'reset') { lsSet('dtAbbr', {}); render(); } });
}
async function askGrip(id) {
  const it = (CL()?.inventory || []).find((x) => x.id === id); if (!it) return;
  const a = D.attacks.find((x) => x.key === id), w = Q.resolveItem(LB(), Q.equipmentTables(LB()), it).rec;
  const one = a?.gripChoice ? a.oneHand : w?.versatile ? w.damage : '', two = a?.gripChoice ? a.twoHand : w?.versatile || '';
  if (!one || !two) return;
  const v = await ask(`${esc(it.name)}: one hand or two?`, `<p>It's <b>Versatile</b>: <b>${esc(one)}</b> in one hand, <b>${esc(two)}</b> in two.</p><p class="small muted">The Actions row shows the damage for the grip you pick. Change it any time in its side panel.</p>`,
    [{ label: 'One hand', value: 'one' }, { label: 'Two hands', value: 'two', kind: 'primary' }]);
  if (v === 'one' || v === 'two') await apply(I.updateItem(CL(), LB(), id, { grip: v }));
}

/* Hold a numbers bar button (or a button dropped down from it) to see what it is: its name, without using it. */
(() => {
  let timer = null, shown = false, tipEl = null;
  const hide = () => { if (tipEl) tipEl.hidden = true; };
  document.addEventListener('pointerdown', (e) => {
    hide(); shown = false;
    const c = e.pointerType !== 'mouse' && e.target.closest?.('#vitals .vc, #barDrop .vc'); if (!c) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const l = c.querySelector('.l')?.textContent?.trim();
      const text = c.getAttribute('title') || c.getAttribute('aria-label') || l || c.textContent.trim();
      if (!text) return;
      if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'vc-tip'; tipEl.setAttribute('role', 'tooltip'); document.body.appendChild(tipEl); }
      tipEl.textContent = text; tipEl.hidden = false;
      const r = c.getBoundingClientRect(), w = Math.min(260, innerWidth - 16);
      tipEl.style.maxWidth = w + 'px';
      tipEl.style.left = Math.max(8, Math.min(innerWidth - tipEl.offsetWidth - 8, r.left + r.width / 2 - tipEl.offsetWidth / 2)) + 'px';
      tipEl.style.top = (r.bottom + 6) + 'px';
      shown = true; navigator.vibrate?.(8);
      setTimeout(hide, 2500);
    }, 450);
  }, true);
  for (const ev of ['pointerup', 'pointercancel', 'pointermove']) document.addEventListener(ev, (e) => { if (ev === 'pointermove' && Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0) < 6) return; clearTimeout(timer); }, true);
  document.addEventListener('click', (e) => { if (shown && e.target.closest?.('#vitals .vc, #barDrop .vc')) { e.preventDefault(); e.stopPropagation(); shown = false; } }, true);
  document.addEventListener('contextmenu', (e) => { if (e.target.closest?.('#vitals .vc')) e.preventDefault(); }, true);
})();
/* When you last tapped or typed: Undo shows for your own changes, not a background sync's. */
let lastUserAt = 0;
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { lastUserAt = Date.now(); }, true);
/** A small ↶ Undo button for a few seconds after each change; tap again to go further back. Ctrl/Cmd+Z works too. */
let undoTimer = null;
function showUndo() {
  let b = $('#undoBtn');
  if (!b) { b = document.createElement('button'); b.id = 'undoBtn'; b.className = 'undo-btn'; b.dataset.act = 'undo'; b.title = 'Undo the last change (Ctrl+Z)'; document.body.appendChild(b); }
  requestAnimationFrame(placeUndo);
  b.textContent = `↶ Undo${(state.undo || []).length > 1 ? ` (${state.undo.length})` : ''}`;
  b.hidden = false;
  clearTimeout(undoTimer); undoTimer = setTimeout(() => { b.hidden = true; }, 5000);
}
/* What each quick-undo step changed, kept beside the copies in memory: { at, label }. */
const undoMeta = new WeakMap();
/** A short line saying what changed between two copies of a character, for the Undo list. */
function changeSummary(a, b) {
  const out = [], pa = a.play || {}, pb = b.play || {};
  const names = (l, f = (x) => x.name) => (l || []).map(f).filter(Boolean);
  const diff = (x, y) => ({ add: y.filter((n) => !x.includes(n)), del: x.filter((n) => !y.includes(n)) });
  const list = (l) => l.length > 3 ? `${l.slice(0, 3).join(', ')} and ${l.length - 3} more` : l.join(', ');
  const lv = (b.levels || []).length - (a.levels || []).length;
  if (lv > 0) out.push(`Levelled up to ${(b.levels || []).length}`); else if (lv < 0) out.push(`Levelled down to ${(b.levels || []).length}`);
  if (pa.hp !== pb.hp) out.push(`HP ${pa.hp ?? '?'} → ${pb.hp ?? '?'}`);
  if ((pa.temp || 0) !== (pb.temp || 0)) out.push(`Temp HP ${pa.temp || 0} → ${pb.temp || 0}`);
  const J = (x) => JSON.stringify(x || null);
  if (J(pa.slotsUsed) !== J(pb.slotsUsed) || J(pa.pactUsed) !== J(pb.pactUsed)) out.push('Spell slots');
  if (J(pa.trackerUsed) !== J(pb.trackerUsed)) {
    const ks = [...new Set([...Object.keys(pa.trackerUsed || {}), ...Object.keys(pb.trackerUsed || {})])].filter((k) => J((pa.trackerUsed || {})[k]) !== J((pb.trackerUsed || {})[k]));
    const tn = ks.map((k) => ((b.trackers || a.trackers || []).find((t) => t.id === k)?.name) || k);
    out.push(`Uses: ${list(tn)}`);
  }
  if (J(pa.hitDiceUsed) !== J(pb.hitDiceUsed)) out.push('Hit Dice');
  if (J(pa.deathSaves) !== J(pb.deathSaves)) out.push('Death Saves');
  if (J(pa.conditions) !== J(pb.conditions)) { const d = diff(pa.conditions || [], pb.conditions || []); out.push([d.add.length ? `Condition on: ${list(d.add.map(String))}` : '', d.del.length ? `Condition off: ${list(d.del.map(String))}` : ''].filter(Boolean).join('; ') || 'Conditions'); }
  if ((pa.exhaustion || 0) !== (pb.exhaustion || 0)) out.push(`Exhaustion ${pa.exhaustion || 0} → ${pb.exhaustion || 0}`);
  if (J(pa.concentration) !== J(pb.concentration)) out.push(pb.concentration ? `Concentrating on ${pb.concentration.spell || pb.concentration.name || pb.concentration}` : 'Concentration ended');
  if (!!pa.inspiration !== !!pb.inspiration) out.push(pb.inspiration ? 'Heroic Inspiration gained' : 'Heroic Inspiration used');
  if (J(pa.activeModes) !== J(pb.activeModes)) out.push('Modes');
  for (const [k, label, f] of [['inventory', 'item', (x) => x.name], ['feats', 'feat', (x) => x.name], ['spells', 'spell', (x) => x.name || x]]) {
    const d = diff(names(a[k], f), names(b[k], f));
    if (d.add.length) out.push(`Added ${label}${d.add.length > 1 ? 's' : ''}: ${list(d.add)}`);
    if (d.del.length) out.push(`Removed ${label}${d.del.length > 1 ? 's' : ''}: ${list(d.del)}`);
    if (!d.add.length && !d.del.length && J(a[k]) !== J(b[k])) out.push(k === 'inventory' ? 'Items changed' : k === 'feats' ? 'Feats changed' : 'Spells changed');
  }
  if (a.species !== b.species) out.push(`Species: ${b.species || 'none'}`);
  if (a.background !== b.background) out.push(`Background: ${b.background || 'none'}`);
  if (J(a.subclasses) !== J(b.subclasses)) out.push('Subclass');
  if (J(a.abilities) !== J(b.abilities)) out.push('Ability scores');
  if (J(a.proficiencies) !== J(b.proficiencies)) out.push('Proficiencies');
  if (J(a.currency) !== J(b.currency)) out.push('Money');
  if (J(a.custom) !== J(b.custom)) out.push('Choices and custom features');
  if (J(a.trackers) !== J(b.trackers)) out.push('Trackers');
  if (J(a.pending) !== J(b.pending) && !out.length) out.push('Choices to make');
  if (lv === 0 && J(a.levels) !== J(b.levels) && !out.length) out.push('Level choices');
  if (!out.length) { const ks = Object.keys({ ...a, ...b }).filter((k) => !/^(savedAt|stamps)$/.test(k) && J(a[k]) !== J(b[k])); out.push(ks.length ? `Changed: ${ks.join(', ')}` : 'Small change'); }
  return out.join(' · ');
}
/** Menu → Undo: every change this session, newest first; tap one to go back to just before it. */
async function undoListDialog() {
  const mine = (state.undo || []).filter((u) => u.id === state.char?.id);
  if (!mine.length) { toast('Nothing to undo since the sheet was opened. Older copies are in Menu → History.', 'warn'); return; }
  const when = (t) => { if (!t) return ''; const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
  const rows = mine.map((u, i) => ({ u, i, m: undoMeta.get(u) || {} })).reverse();
  const html = `<p class="small muted">Your changes since the sheet was opened, newest first. Tap one to go back to just before it: that change and every one above it are undone together. Older copies are in Menu → History.</p>
    <div class="ul-list">${rows.map(({ i, m }, n) => `<button class="ul-row" data-ul="${i}"><span class="ul-n">${n + 1}</span><span class="ul-t"><b>${esc(m.label || 'A change')}</b><span class="small muted">${esc(when(m.at))}</span></span><span class="ul-go">↶ ${n === 0 ? 'Undo this' : `Undo ${n + 1}`}</span></button>`).join('')}</div>`;
  const pick = await ask('Undo', html, [{ label: 'Close', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-ul]'); if (b) finish(+b.dataset.ul); } });
  if (pick == null || !Number.isInteger(pick)) return;
  const target = mine[pick];
  if (!target || target.id !== state.char?.id) return;
  const steps = mine.length - pick;
  state.undo = (state.undo || []).filter((u) => u.id !== state.char.id || mine.indexOf(u) < pick);
  state.undoing = true;
  try { await apply({ character: { ...target, savedAt: state.char.savedAt }, events: [] }); } finally { state.undoing = false; }
  addLog('use', steps > 1 ? `Undid the last ${steps} changes` : 'Undid the last change');
  toast(steps > 1 ? `Undone: ${steps} changes` : 'Undone');
}
async function undoLast() {
  const prev = (state.undo || []).pop();
  if (!prev || !state.char || prev.id !== state.char.id) { toast('Nothing to undo', 'warn'); const b = $('#undoBtn'); if (b) b.hidden = true; return; }
  state.undoing = true;
  try { await apply({ character: { ...prev, savedAt: state.char.savedAt }, events: [] }); } finally { state.undoing = false; }
  addLog('use', 'Undid the last change');
  if (state.undo.length) showUndo(); else { const b = $('#undoBtn'); if (b) b.hidden = true; }
  toast('Undone');
}

async function handleEvents(events) {
  for (const e of events) {
    if (e.type === 'blocked') toast(e.reason === 'dead' ? 'Dead: use Revive… on the death saves card first' : cap(e.reason), 'warn');
    else if (e.type === 'cast') toast(`Cast ${e.spell}${e.level ? ` at level ${e.level}` : ''}${e.ritual ? ' as a ritual' : ''}`);
    else if (e.type === 'ward') toast(e.raised ? `${e.label} up: ${e.max} HP` : e.absorbed != null ? `${e.label} took ${e.absorbed}: ${e.left}/${e.max} left` : `${e.label}: ${e.left}/${e.max} HP`, e.absorbed != null && !e.left ? 'warn' : '');
    else if (e.type === 'concentrationEnded') toast(`Concentration on ${e.spell} ended (${e.reason})`, 'warn', 5000);
    else if (e.type === 'down') { const rs = RM.remindersAt(state.char, LB(), 'down'); if (rs.length) remindNow('Down to 0 HP', rs, 15000); toast('Down to 0 HP: death saves at the start of your turns', 'bad', 6000); }
    else if (e.type === 'deathSave') toast(e.result === 'pass' ? 'Death save: success' : `Death save: ${e.count} failure${e.count > 1 ? 's' : ''}`, e.result === 'pass' ? '' : 'bad');
    else if (e.type === 'stable') toast('Three successes: stable at 0 HP', 'alert', 5000);
    else if (e.type === 'revived') toast(e.reason === 'natural 20' ? 'Natural 20: back up with 1 HP!' : 'Back on your feet', 'alert', 4000);
    else if (e.type === 'revivedSpell') toast(`Back on your feet with ${e.hp} HP`, 'alert', 4000);
    else if (e.type === 'dead') await ask('Dead', `<p>${esc(state.char.name)} has died (${esc(e.reason)}).</p><p class="muted">Revive… on the death saves card brings them back (Revivify and the like); untick a failure, or use History, if it was a mistake.</p>`);
    else if (e.type === 'unequipped') toast(`Took off ${esc(e.name)}`);
    else if (e.type === 'acCalc') toast('Armour changed: Armor Class now worked out from what you wear');
    else if (e.type === 'usedUp') toast(`${esc(e.name)}: none left`, 'warn');
    else if (e.type === 'hitDie') toast(`Hit die d${e.die}: rolled ${e.roll}, healed ${e.healed}`, 'roll');
    else if (e.type === 'concentrationSave') await concentrationCheck(e);
    else if (e.type === 'rest') await restSummary(e);
    else if (e.type === 'chargesRoll') await chargesRollDialog(e);
  }
}
/** An item that starts with a roll's worth of charges ("has 1d3 charges"): the player rolls or types it, never assumed. */
async function chargesRollDialog(e) {
  const v = await ask(`${e.label}: charges`, `<p class="small muted">It starts with <b>${esc(e.dice)}</b> charges${e.start ? ` (it can hold up to ${e.max})` : ''}. Type what you rolled at the table, or tap <b>Roll for me</b>.</p>
    <div class="dawn-row"><input type="number" inputmode="numeric" class="num" min="0" placeholder="Your roll" id="crRoll" aria-label="Charges rolled for ${esc(e.label)}" style="width:92px"><button type="button" class="sm" id="crMe">${ico('fa:dice')} Roll for me</button></div>`,
    [{ label: 'Later', value: false }, { label: 'Set charges', value: true, kind: 'primary' }], {
      onBody: (ev) => { const b = ev.target.closest('#crMe'); if (!b) return; const r = rollExpr(e.dice); $('#crRoll').value = r?.total ?? ''; b.innerHTML = `${ico('fa:dice')} Rolled ${r?.total ?? '?'} (${esc(e.dice)})`; },
    });
  const n = Math.floor(+($('#crRoll')?.value || 0));
  if (!v || !(n >= 0) || $('#crRoll')?.value === '') return toast(`${e.label}: roll ${e.dice} for its charges, then set them on its tracker`, 'warn', 5000);
  const t = (CL().trackers || []).find((x) => x.key === e.key);
  if (!t) return;
  const note = String(t.note || '').split('; ').filter((x) => !/^starts with/.test(x)).join('; ');
  if (e.start) {
    // Charges that build up start with the roll (Necrolace: "1d3 charges when found"), up to its most.
    const held = Math.min(n, t.max), c = T.editTracker(CL(), e.key, { roll: undefined, rollStart: undefined, note }).character;
    await apply(P.useTracker(c, LB(), e.key, -held));
    return toast(`${e.label}: ${held} charge${held === 1 ? '' : 's'} to start`);
  }
  await apply(T.editTracker(CL(), e.key, { max: n, type: n > 12 ? 'pool' : 'boxes', roll: undefined, note }));
  toast(`${e.label}: ${n} charge${n === 1 ? '' : 's'}`);
}
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);

async function concentrationCheck(e) {
  const v = await ask('Concentration save', `<p>Keep concentrating on <b>${esc(e.spell)}</b>?</p><p>Constitution save <b>DC ${e.dc}</b> (your bonus ${sign(e.bonus)}${e.x ? `, with ${e.x === 'adv' ? 'Advantage' : 'Disadvantage'}` : ''}).</p>${e.damage ? `<p class="small muted">DC: 10 or half the damage taken (${e.damage} → ${Math.floor(e.damage / 2)}), whichever is higher, up to 30.</p>` : ''}`,
    [{ label: 'Lost it', value: 'lost', kind: 'danger' }, { label: 'Kept it', value: 'kept' }, { label: 'Roll', value: 'roll', kind: 'primary' }]);
  if (v === 'roll') {
    const r = rollTest(`Concentration (DC ${e.dc})`, e.bonus, e.x || null);
    if (r.total < e.dc) { toast(`Failed (${r.total}): Concentration on ${e.spell} ends`, 'bad', 5000); await apply(P.setConcentration(state.char, null)); }
    else toast(`Saved (${r.total}): still concentrating`, 'roll', 4000);
  } else if (v === 'lost') await apply(P.setConcentration(state.char, null));
}

async function restSummary(e) {
  const list = e.changes.length ? `<ul class="changes rest-done ${e.rest === 'long' ? 'lr' : 'sr'}">${e.changes.map((x) => `<li>${ico(/roll .* for charges/.test(x) ? 'fa:dice' : /HP|Hit dice|hit dice/.test(x) ? 'fa:heart' : /slot/i.test(x) ? 'fa:wand-magic-sparkles' : /Exhaustion/.test(x) ? 'fa:bed' : /concentrat/i.test(x) ? 'fa:xmark' : 'fa:rotate')}<span>${esc(x.replace(/:\s*charges back to/i, ' back to'))}</span></li>`).join('')}</ul>` : '<p class="muted">Nothing needed resetting.</p>';
  await ask(e.rest === 'long' ? 'Long Rest done' : 'Short Rest done', list + (e.notes ? `<div class="banner"><b>Your rest notes:</b> ${esc(e.notes)}</div>` : ''));
}

/* ---------- rolling ---------- */
/** The Adv / Disadv button's setting (kept on the character until changed or End battle). */
const rollMode = (extra = null) => {
  const m = state.char?.play?.rollMode || null;
  if (!extra) return m || 'normal';
  if (!m) return extra;
  return m === extra ? m : 'normal';   // advantage and disadvantage cancel out
};
function rollTest(label, bonus, extra = null) {
  const mode = rollMode(extra);
  const r = d20(bonus, mode);
  const how = r.rolls.length > 1 ? `${mode === 'adv' ? 'adv' : 'dis'} ${r.rolls.join(' / ')}` : `d20 ${r.kept}`;
  const special = r.nat20 ? ' · natural 20' : r.nat1 ? ' · natural 1' : '';
  logRoll(`${label}: ${r.total} (${how} ${sign(bonus)})${special}`);
  state.rolls = state.rolls.slice(0, 30);
  toast(`${esc(label)}: <b>${r.total}</b> <span class="muted">(${how} ${sign(bonus)})${special}</span>`, 'roll' + (r.nat1 ? ' bad' : ''), 4500, true);
  const log = $('#rollLog'); if (log) log.innerHTML = rollLogHtml();
  return r;
}
/* ----- the log: rolls, and what was used (spells, slots, features, items), damage taken, healing, rests ----- */
function logRoll(x) { state.rolls.unshift(x); addLog('roll', x); flashRoll(x); return state.rolls.length; }
/* Small animations (none when the device asks for less motion): HP counts up or down and its bar slides; the pip
   you tapped gives a short pulse. The page is drawn afresh each time, so this runs after the draw. */
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const pipSel = (el) => ['act', 'key', 'i', 'k', 'lv', 'id', 'n'].map((k) => el.dataset[k] != null ? `[data-${k}="${CSS.escape(el.dataset[k])}"]` : '').join('');
function animateAfterRender(from) {
  const hp = state.char ? P.currentHp(state.char, D) : null;
  const same = from.char === state.char?.id;
  state.animHp = hp; state.animChar = state.char?.id;
  const sel = state.popSel; state.popSel = null;
  if (calm()) return;
  if (sel) document.querySelectorAll(sel).forEach((p) => { p.classList.remove('pop'); void p.offsetWidth; p.classList.add('pop'); });
  if (!same || from.hp == null || hp == null || from.hp === hp) return;
  const max = D.hpMax || 1, start = performance.now(), dur = 450;
  for (const v of document.querySelectorAll('.hpc .v')) {
    const num = v.firstChild; if (!num || num.nodeType !== 3) continue;
    const step = (now) => { const k = Math.min(1, (now - start) / dur), x = Math.round(from.hp + (hp - from.hp) * (1 - Math.pow(1 - k, 3))); num.nodeValue = String(x); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  for (const bar of document.querySelectorAll('.hp-bar > i')) {
    const to = bar.style.width; bar.style.transition = 'none'; bar.style.width = `${Math.max(0, Math.min(100, Math.round(from.hp / max * 100)))}%`;
    void bar.offsetWidth; bar.style.transition = 'width .45s ease-out'; bar.style.width = to;
  }
}
/* Roll results on the row: the chip you tapped shows "17 to hit" or "11 Piercing" for a few seconds, as well as the log. */
let rollSrc = null, rollSrcAt = 0;
const ROLL_ACTS = new Set(['aHit', 'aDmg', 'spDmg', 'atkRoll', 'dmgRoll']);
function flashRoll(line) {
  const el = rollSrc; rollSrc = null;
  if (!el || !el.isConnected || Date.now() - rollSrcAt > 1500) return;
  const ms = [...String(line).matchAll(/: (-?\d+)\s*([^(:]*?)\s*\(/g)], m = ms[ms.length - 1];
  if (!m) return;
  const hit = /^(aHit|atkRoll)$/.test(el.dataset.act), nat = /natural 20/.test(line) ? ' · nat 20' : /natural 1\b/.test(line) ? ' · nat 1' : '';
  const what = hit ? 'to hit' : (m[2] || '').trim();
  el.parentElement?.querySelectorAll('.roll-res').forEach((x) => x.remove());
  const pill = document.createElement('span');
  pill.className = 'roll-res' + (nat === ' · nat 20' ? ' crit' : nat ? ' bad' : '');
  pill.textContent = `${m[1]}${what ? ' ' + what : ''}${nat}`;
  el.after(pill);
  setTimeout(() => pill.remove(), 8000);
}
function loadLog() { state.ulog = state.char ? lsGet('log.' + state.char.id, []) : []; state.ulogId = state.char?.id || null; }
function addLog(k, x) {
  if (!state.char) return;
  if (!state.ulog || state.ulogId !== state.char.id) loadLog();
  state.ulog.unshift({ t: Date.now(), k, x });
  state.ulog = state.ulog.slice(0, 500);
  lsSet('log.' + state.char.id, state.ulog);
}
const LOG_ICON = { roll: '🎲', use: '◈', hp: '♥', rest: '☾', cond: '⚠' };
const logLine = (e) => { const d = new Date(e.t); return `<div class="lg lg-${e.k}"><span class="lg-t num">${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</span><span class="lg-i" aria-hidden="true">${LOG_ICON[e.k] || '•'}</span><span class="lg-x">${esc(e.x)}</span></div>`; };
const logList = (f) => { if (!state.ulog || state.ulogId !== state.char?.id) loadLog(); return state.ulog.filter((e) => f === 'all' || (f === 'roll' ? e.k === 'roll' : e.k !== 'roll')); };
/** The card shows the last 5; More opens the whole log, by day. */
function rollLogHtml() {
  const f = state.logF || 'all', list = logList(f);
  return list.length ? list.slice(0, 5).map(logLine).join('') + (list.length > 5 ? `<button class="sm ghost lg-more" data-act="logMore">More (${list.length})</button>` : '')
    : `<div class="muted">${f === 'roll' ? 'No rolls yet: use the Dice box, or tap a to-hit or damage button.' : 'Nothing yet. Spells cast, slots and features used, damage taken and healing show here.'}</div>`;
}
const logCardHtml = () => { const f = state.logF || 'all'; return `<div class="card log-card"><h3><span class="grow">Rolls and uses</span><span class="seg sm">${[['all', 'All'], ['roll', 'Rolls'], ['use', 'Uses']].map(([k, l]) => `<button data-act="logF" data-k="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</span><button class="sm ghost" data-act="logClear" title="Clear the log">Clear</button></h3><div id="rollLog" class="rolllog">${rollLogHtml()}</div></div>`; };

/** Every roll and use kept on this device for the character, newest first, grouped by day, with the same filter. */
function logAllDialog() {
  const body = (f) => {
    const list = logList(f); let day = '', h = '';
    for (const e of list) {
      const d = new Date(e.t), k = d.toDateString();
      if (k !== day) { day = k; h += `<div class="lg-day">${esc(d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</div>`; }
      h += logLine(e);
    }
    return h || '<p class="muted">Nothing here.</p>';
  };
  const seg = (f) => `<span class="seg sm">${[['all', 'All'], ['roll', 'Rolls'], ['use', 'Uses']].map(([k, l]) => `<button type="button" data-lf="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</span>`;
  const f0 = state.logF || 'all';
  return ask('Rolls and uses', `<div id="lgSeg">${seg(f0)}</div><div class="rolllog lg-all" id="lgAll">${body(f0)}</div><p class="small muted">The last ${logList('all').length} entries on this device (up to 500).</p>`, [{ label: 'Close', value: null }], {
    onBody: (ev) => { const b = ev.target.closest('[data-lf]'); if (!b) return; $('#lgSeg').innerHTML = seg(b.dataset.lf); $('#lgAll').innerHTML = body(b.dataset.lf); },
  });
}

/** What changed between two moments of the character, in words, for the log. */
function usesSnapshot(c, d) {
  if (!c || !d) return null;
  let left = null, spells = [];
  try { left = P.slotsLeft(c, d); spells = characterSpells(c, state.lib); } catch { /* */ }
  return { id: c.id, hp: P.currentHp(c, d), temp: +(c.play?.temp || 0), max: d.hpMax,
    tk: Object.fromEntries((d.trackers || []).map((t) => [t.key, { l: t.label, u: t.used, m: t.max }])),
    sl: left ? left.regular : [], pact: left?.pact ? left.pact.left : null,
    once: Object.fromEntries(spells.filter((x) => x.free || x.single).map((x) => [x.name, P.usesSpent(x.free || x.single)])),
    cond: (c.play?.conditions || []).map((x) => (typeof x === 'string' ? x : x.name + (x.level ? ' ' + x.level : ''))),
    conc: c.play?.concentration?.spell || null };
}
function logChanges(a, b) {
  if (!a || !b || a.id !== b.id) return;
  if (b.hp < a.hp) addLog('hp', `Took ${a.hp - b.hp} damage (HP ${a.hp} → ${b.hp})`);
  else if (b.hp > a.hp) addLog('hp', `Healed ${b.hp - a.hp} (HP ${a.hp} → ${b.hp})`);
  if (b.temp !== a.temp) addLog('hp', b.temp > a.temp ? `Temporary HP ${b.temp}` : `Temporary HP ${a.temp} → ${b.temp}`);
  for (const [k, t] of Object.entries(b.tk)) { const o = a.tk[k]; if (!o || o.u === t.u) continue; addLog('use', t.u > o.u ? `Used ${t.l}${t.u - o.u > 1 ? ` ×${t.u - o.u}` : ''} (${t.m - t.u}/${t.m} left)` : `${t.l}: got ${o.u - t.u} back (${t.m - t.u}/${t.m} left)`); }
  b.sl.forEach((n, i) => { const o = a.sl[i]; if (o === undefined || o === n) return; addLog('use', n < o ? `Used a level ${i + 1} spell slot (${n} left)` : `Level ${i + 1} spell slot back (${n} left)`); });
  if (a.pact !== null && b.pact !== null && a.pact !== b.pact) addLog('use', b.pact < a.pact ? `Used a Pact Magic slot (${b.pact} left)` : `Pact Magic slot back (${b.pact} left)`);
  for (const [n, u] of Object.entries(b.once)) if (typeof a.once[n] === 'number' && u > a.once[n]) addLog('use', `Used ${n}'s free cast`);
  for (const x of b.cond) if (!a.cond.includes(x)) addLog('cond', `Condition: ${x}`);
  for (const x of a.cond) if (!b.cond.includes(x)) addLog('cond', `No longer ${x}`);
  if (b.conc && b.conc !== a.conc) addLog('use', `Concentrating on ${b.conc}`);
  else if (!b.conc && a.conc) addLog('use', `Concentration on ${a.conc} ended`);
}

/* ---------- rendering ---------- */
let D = null;   // the derived sheet for the current character

/* Layout as the old sheet: Stats on the left, Features / Actions / Spells / Items / SB / Notes in the
   middle, Trackers on the right. Phones get the same bar at the bottom with Stats and Trackers as tabs. */
const TABS = [['stats', 'Stats', '⊞'], ['trackers', 'Trackers', '⊛'], ['features', 'Features', '⬡'], ['actions', 'Actions', '⚔\uFE0E'], ['spells', 'Spells', '✧'], ['items', 'Items', '◈'], ['sb', 'SB', '⊡'], ['notes', 'Notes', '≡']];
const TAB_SHORT = { trackers: 'Track' };   // "Feats" would mislead: feats are a different thing in D&D
// Plain icons for the tab bar, so each page is recognisable at a glance.
/** Text size by area (on top of the overall size): a scale for each, kept on this device. */
/** Menu rows: each bottom button on the bar, in More, or hidden, for one device size. */
function tabPlaceRows(dev) {
  return [...TABS.map(([k, l]) => [k, l]), ['party', 'Party']].map(([k, l]) => `<div class="tp-row"><span class="ti">${ico(tabIcon(k))}</span><span class="tp-n">${l}</span><span class="seg tp-seg">${[['bar', 'Bar'], ['more', 'More'], ['hide', 'Hide']].map(([v, vl]) => `<button type="button" data-tabplace="${dev}:${k}:${v}" aria-pressed="${tabPlace(k, dev) === v}">${vl}</button>`).join('')}</span></div>`).join('')
    + `<p class="small muted" style="margin:6px 0 0">More gathers its buttons into one, at the end of the bar. Hidden ones don't show on this device at all until you put them back here. At least two stay on the bar.</p>`;
}
/** Little pictures for Layout and look choices: [kind][value] -> html. */
const PV_ROWS = (n, hi = -1) => Array.from({ length: n }, (_, i) => `<i class="pv-r${i === hi ? ' hi' : ''}"></i>`).join('');
const PV = {
  detail: {
    page: `<span class="pv-scr">${PV_ROWS(5)}<span class="pv-pan full"><b></b>${PV_ROWS(3)}</span></span>`,
    side: `<span class="pv-scr pv-split"><span class="pv-col">${PV_ROWS(5, 1)}</span><span class="pv-pan side"><b></b>${PV_ROWS(3)}</span></span>`,
    inline: `<span class="pv-scr">${PV_ROWS(2, 1)}<span class="pv-pan inl">${PV_ROWS(2)}</span>${PV_ROWS(2)}</span>`,
  },
  vt: {
    under: `<span class="pv-bar">${['18|AC', '75|HP', '30|SPD'].map((x) => { const [n, l] = x.split('|'); return `<span class="pv-c"><b>${n}</b><i>${l}</i></span>`; }).join('')}</span>`,
    inline: `<span class="pv-bar">${[['fa:shield-halved', '18'], ['fa:heart', '75'], ['fa:shoe-prints', '30']].map(([ic, n]) => `<span class="pv-c row">${ico(ic)}<b>${n}</b></span>`).join('')}</span>`,
  },
  flow: {
    fit: `<span class="pv-bar tight">${'<span class="pv-c sq"></span>'.repeat(9)}</span>`,
    scroll: `<span class="pv-bar fade">${'<span class="pv-c sq wide"></span>'.repeat(6)}<em>→</em></span>`,
    wrap: `<span class="pv-bar wrap">${'<span class="pv-c sq"></span>'.repeat(9)}</span>`,
  },
  tabs: {
    normal: `<span class="pv-tabs">${['fa:chart-simple', 'fa:list', 'fa:khanda', 'fa:wand-magic-sparkles'].map((ic) => `<span class="pv-t">${ico(ic)}<i></i></span>`).join('')}</span>`,
    small: `<span class="pv-tabs sm">${['fa:chart-simple', 'fa:list', 'fa:khanda', 'fa:wand-magic-sparkles'].map((ic) => `<span class="pv-t">${ico(ic)}<i></i></span>`).join('')}</span>`,
    icons: `<span class="pv-tabs ic">${['fa:chart-simple', 'fa:list', 'fa:khanda', 'fa:wand-magic-sparkles'].map((ic) => `<span class="pv-t">${ico(ic)}</span>`).join('')}</span>`,
  },
  nudge: {
    1: `<span class="pv-scr pv-split"><span class="pv-col"><span class="pv-box">${ico('fa:khanda')}</span>${PV_ROWS(2)}</span><span class="pv-pan side"><b></b>${PV_ROWS(3)}</span></span>`,
    0: `<span class="pv-scr pv-split"><span class="pv-col">${PV_ROWS(4)}</span><span class="pv-pan side"><b></b>${PV_ROWS(3)}</span><span class="pv-box over">${ico('fa:khanda')}</span></span>`,
  },
};
const ICON_COL_FIXED = [['hl:conc', 'Concentrating highlight', '#e879a6'], ['x:conc', 'Concentration'], ['x:ritual', 'Ritual'], ['all', 'Every icon']];
const iconColourRows = () => { const m = lsGet('iconColours', {}); const rows = [...ICON_COL_FIXED, ...Object.keys(m).filter((k) => !ICON_COL_FIXED.some(([x]) => x === k)).map((k) => [k, k.replace(/^fa:/, '').replace(/-/g, ' ')])];
  return rows.map(([k, l, d]) => { const v = m[k]; return `<label class="dc-it"><span class="ic-sw">${k === 'all' ? ico('fa:star') : k === 'hl:conc' ? '<span class="conc-sw"></span>' : ico(k)}</span><input type="color" data-iconcol="${esc(k)}" value="${v || d || '#ffffff'}" aria-label="${esc(l)} colour"><span>${esc(l[0].toUpperCase() + l.slice(1))}${v ? '' : ` <small class="muted">(${d ? 'rose' : 'white'})</small>`}</span>${v ? `<button type="button" class="sm ghost" data-iconcolreset="${esc(k)}">Reset</button>` : ''}</label>`; }).join(''); };
const pvOpt = (attrs, on, pic, label) => `<button type="button" class="ovs-opt pv-opt" ${attrs} aria-pressed="${on}"><span class="pv-mock" aria-hidden="true">${pic}</span><span class="ovs-l">${label}</span></button>`;
const AREA_SIZES = [['side', 'Side panels', '#detail .detail-body, #sideSlot .card.side'], ['main', 'Main page', '#main .c-main'], ['actions', 'Actions page', 'body[data-tab="actions"] #main .c-main'], ['spells', 'Spells page', 'body[data-tab="spells"] #main .c-main'], ['stats', 'Stats', '#main .c-stats'], ['trackers', 'Trackers', '#main .c-trackers, #main .c-main .tk-card'], ['dock', 'Battle box', '.battle-dock > *'], ['top', 'Numbers bar', '#vitals'], ['bardrop', 'Numbers bar pop-outs', '#barDrop .bd-body'], ['dlg', 'Pop-ups and this menu', '#dlg'], ['search', 'Search box', '#topQ, #searchPane #sQ'], ['sresults', 'Search results', '#searchPane .sr-list, #searchPane .sr-kinds']];
const SIZE_STEPS = [85, 92, 100, 108, 116];
// Desktop (mouse, 1180px and up) shows the main page at 85% unless the player picks a Main page size (100 included: it is stored, not cleared).
const deskDense = () => matchMedia('(min-width: 1180px) and (hover: hover) and (pointer: fine)').matches;
const PAGE_AREAS = ['actions', 'spells'];   // own size for one page; until chosen, it follows Main page
const areaCur = (k) => lsGet('areaSize', {})[k] || (PAGE_AREAS.includes(k) ? areaCur('main') : k === 'main' && deskDense() ? 85 : 100);
/** Store a Text size by area choice. Main keeps 100 (it replaces desktop's denser default); Actions/Spells set to Main's size follow Main again. */
function setAreaSize(k, n) {
  const m = lsGet('areaSize', {});
  if (PAGE_AREAS.includes(k)) { delete m[k]; if (n !== areaCur('main')) m[k] = n; }
  else if (n === 100 && k !== 'main') delete m[k]; else m[k] = n;
  lsSet('areaSize', m); applyAreaSizes();
  document.querySelectorAll('[data-areasize]').forEach((b) => { const [bk, bv] = b.dataset.areasize.split(':'); b.setAttribute('aria-pressed', String(areaCur(bk) === +bv)); });
  document.querySelectorAll('[data-areafollow]').forEach((x) => { x.hidden = lsGet('areaSize', {})[x.dataset.areafollow] != null; });
}
function applyAreaSizes() {
  const m = lsGet('areaSize', {});
  // Stats and Trackers used to share one size: Trackers starts from what they had.
  if (m.stats && m.trackers == null) { m.trackers = m.stats; lsSet('areaSize', m); }
  // Desktop's denser main page (app.css) is the default only: a Main page size the player chose replaces it.
  document.body.classList.toggle('main-sized', m.main != null);
  const css = AREA_SIZES.filter(([k]) => m[k] && (m[k] !== 100 || PAGE_AREAS.includes(k))).map(([k, , sel]) => `${sel} { zoom: ${m[k] / 100}; }`).join('\n');
  let st = document.getElementById('areaZoom');
  if (!st) { st = document.createElement('style'); st.id = 'areaZoom'; document.head.appendChild(st); }
  if (st.textContent !== css) st.textContent = css;
}
/** A bottom button's icon: yours if you chose one in the menu, else its own. */
const tabIcon = (k) => lsGet('tabIcons', {})[k] || (k === 'party' ? 'fa:users' : TAB_ICONS[k]);
/** HP colour: green from half up, orange below half, red at 10% or less. */
const hpBand = (pct) => (pct <= 10 ? 'crit' : pct < 50 ? 'low' : '');
const TAB_ICONS = { stats: 'fa:chart-simple', trackers: 'fa:list-check', features: 'fa:book-open', actions: 'fa:khanda', spells: 'fa:wand-magic-sparkles', items: 'fa:sack-dollar', sb: 'fa:paw', notes: 'fa:feather' };   // phone labels, so the bar doesn't run together
const TAB_ALIAS = { play: 'features', gear: 'items', companions: 'sb' };
const isWide = () => matchMedia('(min-width: 760px)').matches, isWider = () => matchMedia('(min-width: 1180px)').matches;
function normTab() {
  let t = TAB_ALIAS[state.tab] || state.tab;
  if (!TABS.some(([k]) => k === t)) t = 'features';
  if (isWide() && t === 'stats') t = 'features';
  if (isWider() && t === 'trackers') t = 'features';
  state.tab = t;
  try { localStorage.setItem('elarun.sheet.tab', t); if (state.char?.id) localStorage.setItem('elarun.sheet.tab.' + state.char.id, t); } catch { /* blocked */ }
  return t;
}
/* A tap that changes the list (star: listed first; red dot: into the Quick ref box at the top) keeps what is under
   your finger where it was. Chrome does this by itself (scroll anchoring); Safari on iPhone and iPad doesn't. */
let scrollAnchor = null;
function setScrollAnchor(el, act) {
  // From a row, or from its side panel (the new rows have their star and Quick ref there): that row on the page.
  const row = el.closest('#main .ar[data-key]') || [...document.querySelectorAll(`#main .ar[data-key="${CSS.escape(el.dataset.key || '')}"]`)].find((x) => !x.closest('.act-qr') && x.offsetParent); if (!row || row.closest('.act-qr')) return;
  // Starring moves the row itself to the top of its group: hold the row after it still instead.
  const hold = act === 'aStar' ? (row.nextElementSibling?.matches('.ar[data-key]') ? row.nextElementSibling : row.previousElementSibling?.matches('.ar[data-key]') ? row.previousElementSibling : null) : row;
  if (!hold) return;
  scrollAnchor = { key: hold.dataset.key, top: hold.getBoundingClientRect().top, at: Date.now() };
}
function keepScrollAnchor() {
  const a = scrollAnchor; scrollAnchor = null;
  if (!a || Date.now() - a.at > 2000) return;
  const row = [...document.querySelectorAll(`#main .ar[data-key="${CSS.escape(a.key)}"]`)].find((r) => !r.closest('.act-qr') && r.offsetParent);
  if (!row) return;
  const d = row.getBoundingClientRect().top - a.top;
  if (Math.abs(d) > 1) { const sc = row.closest('.c-main'); const own = sc && sc.scrollHeight > sc.clientHeight + 2 && getComputedStyle(sc).overflowY !== 'visible'; if (own) sc.scrollTop += d; else window.scrollBy(0, d); }
}
/* Safari can also reset the page to the top when a pop-up or the slot chooser closes after a tap. A jump to the very
   top in one step, soon after a tap, is undone; a real scroll (or a tap on the status bar) moves over several frames. */
let lastTapAt = 0, lastY = 0;
document.addEventListener('pointerdown', () => { lastTapAt = Date.now(); }, { capture: true, passive: true });
window.addEventListener('scroll', () => {
  const y = window.scrollY;
  if (y < 4 && lastY > 200 && Date.now() - lastTapAt < 1500 && !state.keepTop) { const to = lastY; requestAnimationFrame(() => { if (window.scrollY < 4 && !state.keepTop) window.scrollTo(0, to); }); return; }
  lastY = y;
}, { passive: true });
/* Any redraw on the same page keeps your place: Use, Cast, a tick, a roll never jump to the top. Chrome does this by
   itself; Safari on iPhone and iPad can reset the page when the content under it is replaced (the tapped button goes). */
function render() {
  const tab0 = state.tab, y0 = window.scrollY, anchored = !!scrollAnchor;
  renderNow(); keepScrollAnchor();
  if (anchored || state.tab !== tab0 || state.keepTop) return;
  const back = () => { if (state.tab === tab0 && !state.keepTop && y0 > 8 && window.scrollY < 4) window.scrollTo(0, Math.min(y0, document.documentElement.scrollHeight - innerHeight)); };
  back(); requestAnimationFrame(() => { back(); setTimeout(back, 60); });
}
function renderNow() {
  if (!state.char || !state.lib) { renderEmpty(); return; }
  // Each character opens on the tab you last used for it.
  if (state.char.id !== state.tabFor) {
    if (state.tabFor) { try { const t = localStorage.getItem('elarun.sheet.tab.' + state.char.id); if (t) state.tab = t; } catch { /* blocked */ } }
    state.tabFor = state.char.id;
  }
  const animFrom = { hp: state.animHp, char: state.animChar };
  $('#main').style.display = '';
  document.body.classList.toggle('act-scroll', !!lsGet('actScroll', false));
  // Row look (Tools ▾ on Actions and Spells): damage as icon, name or both; the details line's size.
  document.body.classList.toggle('eco-ic', ecoPos() === 'icon');
  { for (const pg of ['act', 'sp']) { const ms = metaSize(pg); for (const x of ['s', 'm', 'l']) document.body.classList.toggle(`${pg}-meta-${x}`, ms === x); }
    for (const pg of ['act', 'sp']) { const d = dtLook(pg); document.body.classList.toggle(pg + '-dti-off', !d.icon); for (const x of ['auto', 'full', 'short', 'none']) document.body.classList.toggle(`${pg}-dtt-${x}`, d.text === x); } }
  document.body.classList.toggle('ov-plain', ovPlain());
  // The top search box: the sheet's own flat magnifier (the 🔍 emoji sits high on iPhones).
  { const g = document.querySelector('.top-search > span[aria-hidden]'); if (g && !g.querySelector('svg')) { g.innerHTML = ico('fa:magnifying-glass'); g.classList.add('ts-ico'); } }
  applyDockColours(); applyBoxColours(); applyLevelHeadColours(); applyIconColours(); applyAreaSizes(); document.body.classList.toggle('vt-inline', !!lsGet('vtInline', false)); applyVtFlow();
  applyTabLook(); document.body.dataset.tab = state.tab || ''; if (!document.getElementById('pageSpStyle')) applyPageSpacing();
  document.body.classList.toggle('no-tap-roll', !tapRoll());
  // Once per character per visit: add trackers its features should have (new class features, older characters).
  state.tkChecked = state.tkChecked || new Set();
  if (!state.tkChecked.has(state.char.id) && state.char.levels?.length) {
    state.tkChecked.add(state.char.id);
    try {
      const r = B.syncTrackers(state.char, state.lib);
      if (r.added.length || JSON.stringify(r.character.trackers) !== JSON.stringify(state.char.trackers)) {
        state.char = r.character; persist({ keepTime: true });
        if (r.added.length) setTimeout(() => toast(`Trackers added from your features: ${r.added.map((t) => esc(t.label)).join(', ')}`, '', 6000, true), 300);
      }
    } catch (err) { console.warn('Tracker check failed', err); }
  }
  // Languages, skills or tools typed into a choice's notes go into their own sections.
  try {
    const r = L.moveNotedChoices(state.char, state.lib);
    if (r.moved.length) {
      state.char = r.character; persist({ keepTime: true });
      setTimeout(() => toast(r.moved.map((x) => `${esc(x.items.join(', '))} moved to your ${x.kind === 'languages' ? 'Languages' : x.kind === 'skills' ? 'Skills' : 'Tools'} (from ${esc(x.feature)})`).join('<br>'), '', 7000, true), 300);
    }
  } catch (err) { console.warn('Noted choices check failed', err); }
  // Subclass spells (Domain, Circle, Oath, Patron…) follow the level and, for Circle of the Land, the land.
  try {
    const r = syncSubclassSpells(state.char, state.lib);
    if (r.added.length || r.removed.length) { state.char = r.character; persist({ keepTime: true }); }
  } catch (err) { console.warn('Subclass spells check failed', err); }
  // A subclass brought from the old sheet's own copy (not in the database then): once the database has it, its
  // features come from there, and the old copies go so nothing counts twice.
  const oldCopies = (state.char.custom?.features || []).filter((f) => f.fromOldSheet && f.group && Object.values(state.char.subclasses || {}).includes(f.group) && state.lib.find('subclass', f.group));
  if (oldCopies.length) {
    state.char = { ...state.char, custom: { ...state.char.custom, features: state.char.custom.features.filter((f) => !oldCopies.includes(f)) } };
    persist({ keepTime: true });
    setTimeout(() => toast(`${esc(oldCopies[0].group)} is in your database now: its features come from there.`, '', 6000, true), 300);
  }
  // An update to the sheet or the library never changes maximums mid-adventure: they wait for the next Long Rest.
  try {
    const h = H.reconcileHold(state.char, (x) => derive(x, state.lib));
    if (h.character !== state.char) {
      state.char = h.character; persist({ keepTime: true });
      if (h.held.length) setTimeout(() => toast(`An update changes ${h.held.map((x) => `${esc(x.what)} ${x.from} → ${x.to}`).join(', ')}. You keep your current numbers until your next Long Rest.`, '', 9000, true), 300);
    }
  } catch { /* the hold never stops the sheet */ }
  // A level asks for its feat once, and not at all once it has one.
  { const t = L.upgradeBookConfirm(L.upgradeMasteryConfirm(L.tidyFeatPending(state.char))); if (t !== state.char) { state.char = t; persist({ keepTime: true }); } }
  D = derive(state.char, state.lib);
  // A "pick N spells" choice the player has already filled another way (Add spell): it goes, or shrinks to what's left.
  if ((state.char.pending || []).some((q) => q.kind === 'spells')) {
    try {
      const fixed = settleSpellPending(state.char);
      if (fixed !== state.char) { state.char = fixed; persist({ keepTime: true }); D = derive(state.char, state.lib); }
    } catch { /* never stops the sheet */ }
  }
  // The DM's rulings on "check your choice" items: cleared, a note, or a real question, for every player.
  if ((state.char.pending || []).some((q) => q.kind === 'confirm')) {
    try {
      const ruled = RU.applyRulings(state.char, state.rulings);
      if (ruled !== state.char) { state.char = ruled; persist({ keepTime: true }); D = derive(state.char, state.lib); }
    } catch { /* never stops the sheet */ }
  }
  const tab = normTab();
  renderHeader();
  renderTabs();
  const centre = { trackers: trackersHtml, features: featuresHtml, actions: actionsHtml, spells: spellsHtml, items: gearHtml, sb: companionsHtml, notes: notesHtml }[tab];
  // On a tablet or computer each column scrolls on its own (as the old sheet): keep where each one was through a
  // redraw (the middle one only while the page stays the same).
  const kept = [...document.querySelectorAll('#main > .col')].map((x) => [x.classList[1], x.scrollTop, [...x.querySelectorAll('.ar-scroll, .sp-group')].map((h) => h.scrollLeft)]);
  const sameTab = state.lastTab === tab; state.lastTab = tab;
  $('#main').innerHTML = `
    <section class="col c-stats ${tab === 'stats' ? 'on' : ''}">${statsHtml()}<div class="split" data-split="stats" title="Drag to resize · double-click to reset"></div></section>
    <section class="col c-main ${tab !== 'stats' ? 'on' : ''}">${bannersHtml()}${centre ? centre() : ''}</section>
    <section class="col c-trackers">${isWider() ? `<div class="split" data-split="trk" title="Drag to resize · double-click to reset"></div>${sideOn() ? '<div id="sideSlot"></div>' : ''}${trackersHtml()}` : ''}</section>`;
  document.body.dataset.tab = tab;
  renderDock();
  for (const [cls, top, lefts] of kept) {
    if (cls === 'c-main' && !sameTab) continue;
    const col = document.querySelector(`#main > .${cls}`); if (!col) continue;
    col.scrollTop = top;
    col.querySelectorAll('.ar-scroll, .sp-group').forEach((h, i) => { if (lefts[i]) h.scrollLeft = lefts[i]; });
  }
  // Safari can still reset a column to the top a moment later (the tapped circle or button was replaced): put it back.
  const again = () => { for (const [cls, top] of kept) { if ((cls === 'c-main' && !sameTab) || top < 8 || state.tab !== tab) continue; const col = document.querySelector(`#main > .${cls}`); if (col && col.scrollTop < 4) col.scrollTop = top; } };
  requestAnimationFrame(() => { again(); setTimeout(again, 60); });
  applyHiddenCols();
  addCardFolds();
  renderSide();
  if (state.actQ) filterPage();
  if (document.body.classList.contains('party-open')) renderParty();
  renderSaveState();
  animateAfterRender(animFrom);
}

/* ----- every box in the Stats and Trackers columns folds up on its own, as the old sheet (kept on this device) ----- */
function foldedCards() { try { return new Set(JSON.parse(localStorage.getItem('elarun.sheet.folded') || '[]')); } catch { return new Set(); } }
function addCardFolds() {
  const f = foldedCards();
  document.querySelectorAll('#main .col > .card').forEach((card) => {
    const h = card.querySelector(':scope > h3'); if (!h) return;
    const name = (h.querySelector('.grow') || h).childNodes[0]?.textContent.trim() || h.textContent.trim();
    card.dataset.card = name;
    // On a wide screen Quick stats' and Trackers' headers tuck the whole column away to the side instead.
    const col = colCardOf(card);
    // …and fold just this box with ▾, as every other box.
    if (col) { h.insertAdjacentHTML('beforeend', `<button class="fold-btn col-btn" data-act="colMin" data-col="${col}" aria-label="Hide the ${col} column" title="Hide this column (the arrow at the edge brings it back)">${col === 'stats' ? '◀' : '▶'}</button>`); }
    const on = f.has(name);
    card.classList.toggle('folded', on);
    h.insertAdjacentHTML('beforeend', `<button class="fold-btn" data-act="cardFold" data-card="${esc(name)}" aria-expanded="${!on}" aria-label="${on ? 'Show' : 'Hide'} ${esc(name)}">${on ? '▸' : '▾'}</button>`);
    // Fold this box (▾) first, then hide the whole column (◀ / ▶) on the outside: the bigger step at the edge.
    const cb = h.querySelector(':scope > .col-btn'); if (cb) h.appendChild(cb);
  });
}
/** 'stats' or 'trackers' when this card's header hides its whole column (Quick stats, Trackers; wide screens only). */
function colCardOf(card) {
  if (card.classList.contains('qs') && card.closest('.c-stats') && isWide()) return 'stats';
  if (card.classList.contains('tk-card') && card.closest('.c-trackers') && isWider()) return 'trackers';
  return null;
}
function toggleCard(name) {
  const f = foldedCards();
  if (f.has(name)) f.delete(name); else f.add(name);
  try { localStorage.setItem('elarun.sheet.folded', JSON.stringify([...f])); } catch { /* blocked */ }
  render();
}

/* ----- detail page: what a spell, item, feature, action or tracker does, on a page that slides over the
   sheet (as the old sheet; full screen on a phone). Settings can put it in the right-hand column instead,
   or open things in place. ----- */
const detailMode = () => { try { return localStorage.getItem('elarun.sheet.detail') || 'page'; } catch { return 'page'; } };
const sideOn = () => detailMode() === 'side' && isWider() && !hiddenCols().has('trackers');
const detailOn = () => detailMode() !== 'inline';   // the right-hand column when it shows, else the page over the sheet (never a row opened in place by surprise)
function openSide(side) {
  if (!state.fromSearch) state.searchBack = null;   // opened from the sheet, not from search: no Back
  if (!detailOn()) return false;
  const tap = state.tapOpen;
  if (state.side && tap && tap.out && Date.now() - tap.at < 600 && JSON.stringify(state.side) === JSON.stringify(side)) { state.tapOpen = null; state.side = null; renderSide(); return true; }
  state.side = side; renderSide();
  const slot = sideOn() && $('#sideSlot');
  if (slot) { const r = slot.getBoundingClientRect(); if (r.top < 60 || r.top > innerHeight - 120) slot.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  else $('#detail')?.querySelector('.detail-body')?.scrollTo(0, 0);
  return true;
}
const castForSpell = (from) => D.casting.find((x) => fold(x.cls) === fold(from || '')) || D.casting[0] || null;
const noteFor = (key) => ((CL().custom || {}).notesFor || {})[key] || '';
/** "My notes", as the old sheet: a small rich-text box with Bold, Italic and a list. Kept per thing, on the character. */
/** My notes in a side panel: folds to its header line (the last state is kept for every panel). */
const notesMin = () => !!lsGet('notesMin', false);
const notesBox = (key) => `<div class="my-notes${notesMin() ? ' min' : ''}"><div class="mn-h"><button type="button" class="mn-fold" data-act="notesFold" aria-expanded="${!notesMin()}" title="Fold or unfold My notes"><span class="mn-car" aria-hidden="true">▾</span> My notes${notesMin() && cleanNote(noteFor(key)).trim() ? ' <span class="mn-has">· has notes</span>' : ''}</button><span class="grow"></span><span class="mn-tb"><button type="button" data-fmt="bold" aria-label="Bold"><b>B</b></button><button type="button" data-fmt="italic" aria-label="Italic"><i>I</i></button><button type="button" data-fmt="insertUnorderedList" aria-label="List">≡</button></span></div><div class="mn-ed" contenteditable="true" role="textbox" aria-multiline="true" aria-label="My notes" data-act="noteFor" data-key="${esc(key)}" data-ph="Add notes…">${cleanNote(noteFor(key))}</div></div>`;
/** A plain icon for each damage type (free icons, the same style as the rest of the sheet). */
const DMG_ICONS = { acid: 'fa:flask-vial', bludgeoning: 'fa:hammer', cold: 'fa:snowflake', fire: 'fa:fire', force: 'fa:burst', lightning: 'fa:bolt', necrotic: 'fa:skull', piercing: 'fa:crosshairs', poison: 'fa:skull-crossbones', psychic: 'fa:brain', radiant: 'fa:sun', slashing: 'fa:khanda', thunder: 'fa:explosion', heal: 'fa:heart' };
// Your own damage type icons (from the original sheet); a heart for healing.
/** A damage type's short form: the player's own if they set one (Menu, or Tools on Actions / Cols on Spells), else these. */
const DT_SHORT = { acid: 'Ac', bludgeoning: 'B', cold: 'C', fire: 'F', force: 'Fo', lightning: 'L', necrotic: 'N', piercing: 'P', poison: 'Po', psychic: 'Ps', radiant: 'R', slashing: 'S', thunder: 'T', heal: 'Heal' };
const dtShort = (type) => { const k = String(type || '').toLowerCase().trim(); const own = lsGet('dtAbbr', {})[k]; return own != null && own !== '' ? own : DT_SHORT[k] || cap1(String(type || '')); };
const DT_WORDS = new RegExp(`\\b(${Object.keys(DT_SHORT).join('|')})\\b`, 'gi');
/** The damage type's words in a damage box: the full name and the short form, both there; CSS shows the one the page is set to. */
const dtName = (type, note = '') => { const full = (type === 'heal' ? 'heal' : String(type || '')) + (note ? ' · ' + note : ''); const short = dtShort(type) + (note ? ' · ' + String(note).replace(DT_WORDS, (w) => dtShort(w)) : ''); // Each "· or Force" part kept whole, so a narrow box breaks between types, never inside one (no "Ps" left alone).
  const parts = (t) => t.split(' · ').map((x, i) => `<span class="dt-p">${i ? '· ' : ''}${esc(x)}</span>`).join(' ');
  return `<span class="dt-n"><span class="dt-f">${parts(full)}</span><span class="dt-a">${parts(short)}</span></span>`; };
const dtIco = (type) => { const t = String(type || '').toLowerCase().split(/[\s(]/)[0], svg = DMG_SVG[t]; const k = !svg && t === 'heal' ? DMG_ICONS.heal : null; return svg || k ? `<span class="dt-i" title="${esc(cap1(String(type)))}">${svg || ico(k)}</span>` : ''; };
function effectsHtml(r) {
  const k = esc(r.key);
  return r.effects.length ? r.effects.map((e, i) => e.dice ? `<button class="dmg${e.type === 'heal' ? ' heal' : ''}" data-act="aDmg" data-key="${k}" data-i="${i}">${esc(e.dice)} <span class="muted small">${dtIco(e.type)}${esc(e.type === 'heal' ? 'heal' : e.type)}${e.note ? ' · ' + esc(e.note) : ''}</span>${r.upcast ? ' <span class="up" title="More with a higher slot">▲</span>' : ''}</button>${maybeHtml(e)}` : `<span class="eff-t">${esc(e.text).replace(/\//g, '/\u200b')}${r.upcast ? ' ▲' : ''}</span>`).join('') : '—';
}
/** The old sheet's Effect chip: "2d6 Psychic, WIS Save", each dice part a button that rolls. */
function effectChip(r, hit) {
  const k = esc(r.key);
  const parts = r.effects.map((e, i) => e.dice ? `<button class="ov-roll" data-act="aDmg" data-key="${k}" data-i="${i}" title="Roll">${esc(e.dice)} <span class="ov-dt">${dtIco(e.type)}${esc(e.type === 'heal' ? 'Healing' : cap1(e.type || ''))}${e.note ? ' ' + esc(e.note) : ''}</span></button>` : esc(e.text));
  if (hit?.save) parts.push(`${esc(hit.save)} Save`);
  return parts.join(', ');
}
const cap1 = (t) => String(t).replace(/^./, (m) => m.toUpperCase());
const ordinal = (n) => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
const descCtx = () => ({ prof: D.pb, mods: Object.fromEntries(ABILITIES.map((ab) => [ABILITY_NAMES[ab], D.mods[ab]])) });
const ovChip = (k, v, cls = '') => v === '' || v == null ? '' : `<div class="ov-chip ${cls}"><span class="k">${k}</span><span class="v">${v}</span></div>`;
/**
 * The old sheet's detail panel, piece by piece: label, name, meta line, the character's numbers, the chips,
 * a Use button, the FEATURE / source line, My notes, the description, then the buttons at the bottom.
 */
function ovHtml(x) {
  const desc = x.desc ? (x.descFold
    ? `<details class="ov-desc" open><summary><span class="grow">Description</span><button type="button" class="ov-all" data-act="ovFoldAll" aria-label="Fold or unfold every section">⊟ All</button></summary><div class="feat-desc">${x.desc}</div></details>`
    : `<div class="feat-desc">${x.desc}</div>`) : '';
  return `<div class="ov-lab">${esc(x.label)}</div>
    <div class="ov-name"><span>${esc(x.name)}</span>${x.icons || ''}</div>
    ${x.meta || x.metaSrc ? `<div class="ov-meta">${esc(x.meta || '')}${x.meta && x.metaSrc ? '<span class="sep"> · </span>' : ''}${x.metaSrc ? `<span class="ov-book" title="Tag: ${esc(shortSource(x.metaSrc))}">${esc(x.metaSrc)}</span>` : ''}</div>` : ''}
    ${x.cards || ''}
    ${x.top ? `<div class="ov-chips">${x.top}</div>` : ''}
    ${x.chips ? `<div class="ov-chips">${x.chips}</div>` : ''}
    ${x.use || ''}
    ${x.tag ? `<div class="ov-tagline"><span class="ov-tag">${esc(x.tag)}</span>${x.src ? `<span class="ov-src">${esc(x.src)}</span>` : ''}<span class="grow"></span>${x.desc && x.descFold ? '<button type="button" class="ov-fold" data-act="ovFoldDesc" aria-label="Fold the description">⊟</button>' : ''}</div>` : ''}
    ${x.notesKey ? notesBox(x.notesKey) : ''}
    ${desc}${x.extra || ''}
    ${x.pins ? `<div class="ov-btns ov-pins">${x.pins}</div>` : ''}
    ${(x.notesKey && !/^lib:/.test(x.notesKey)) || x.buttons ? `<div class="ov-foot">${x.notesKey && !/^lib:/.test(x.notesKey) ? remindBlock(x.name) : ''}${x.buttons ? `<div class="ov-btns">${x.buttons}</div>` : ''}</div>` : ''}`;
}
/* ----- the battle dock: opens when you roll Initiative, closes at End battle. This turn's Action, Bonus Action,
   Reaction and Movement (tap when used), the start and end of turn reminders, and end-of-turn saves against conditions. */
const inBattle = () => !!CL()?.play?.battle;
/** The turn's Action, Bonus Action and Reaction: using something of that kind in a battle marks it off in the battle box. */
const ECO_K = ['action', 'bonus', 'reaction'], ECO_NAME = { action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction' };
const ecoUseBtn = (k) => { const used = inBattle() && !!CL()?.play?.turn?.[k];
  return `<button class="sm" data-act="ecoUse" data-k="${k}" aria-pressed="${used}" title="${used ? `${ECO_NAME[k]} used this turn: tap to undo` : `Mark your ${ECO_NAME[k]} as used this turn (battle box)`}">${used ? '✓ Used' : 'Use'}</button>`; };
/** After using or casting something in a battle: its part of the turn marked as used (nothing outside a battle). */
function markEco(k, { magic = false } = {}) {
  if (!inBattle() || !ECO_K.includes(k)) return null;
  const t = CL().play?.turn || {};
  if (!t[k]) return setTurn({ [k]: true });
  // The Action is used: Action Surge's second one, but never for the Magic action (casting a spell).
  if (k === 'action' && t.surge && !t.action2) {
    if (magic) { toast('Action used · A2 can’t cast a spell (not Magic)', 'warn', 4000); return null; }
    return setTurn({ action2: true });
  }
  return null;
}
/** A spell's free or single uses as text: "2/3" when it has more than one, '' for one. */
const usesN = (u) => (u && P.usesMax(u) > 1 ? ` ${P.usesLeft(u)}/${P.usesMax(u)}` : '');
const restWord = (u) => (u?.reset === 'short' ? 'Short' : 'Long');
const perRest = (u) => (P.usesMax(u) > 1 ? `${P.usesMax(u)} times per ${restWord(u)} Rest` : `Once per ${restWord(u)} Rest`);
/** Action Surge (Fighter): one more action on your turn, except the Magic action; only once on a turn. */
const isSurge = (name) => /^action surge\b/i.test(String(name || '').trim());
const surgeTracker = () => (D.trackers || []).find((t) => isSurge(t.label));
/** Hunter's Mark: on while you concentrate on it. Its die comes from the spell's own text; a feature that says
    "the damage die of your Hunter's Mark is a d10" (Foe Slayer) changes it. Precise Hunter / Relentless Hunter as notes. */
const isHM = (name) => /^hunter[’']s mark$/i.test(String(name || '').trim());
const hmActive = () => isHM(CL()?.play?.concentration?.spell);
function hmInfo() {
  const e = LB()?.find('spell', 'Hunter’s Mark') || LB()?.find('spell', "Hunter's Mark");
  const m = /extra (\d+)d(\d+) ([A-Z][a-z]+) damage/.exec(e?.text || '');
  let dice = m ? `${m[1]}d${m[2]}` : '', type = m ? m[3] : '';
  const notes = [];
  for (const f of D.features || []) {
    const t = String(f.text || '');
    const dd = /damage die of your Hunter[’']s Mark is a (d\d+)/i.exec(t); if (dd && dice) dice = dice.replace(/d\d+$/, dd[1]);
    if (/Advantage on attack rolls against the creature currently marked by your Hunter[’']s Mark/i.test(t)) notes.push(['Advantage vs target', f.name]);
    if (/can[’']t break your Concentration on Hunter[’']s Mark/i.test(t)) notes.push(['Damage can’t break Conc.', f.name]);
  }
  return { dice, type, notes };
}
/** Extra Attack and its like change how many attacks the Attack action gives: nothing to use on their own. */
const noEcoUse = (r) => /\bextra attacks?\b/i.test(r.name);
/** A weapon attack in a battle (2024 rules). The Attack action gives D.attacksPerAction attacks (1; 2 with Extra Attack;
    3 and 4 for a Fighter at 11 and 20): the first marks the Action, each one is counted. Once they're all made, a Light
    weapon's extra attack (after attacking with a different Light weapon) takes the Bonus Action, unless the weapon making
    it has the Nick mastery: then it's part of the Attack action instead (once per turn). A hit roll and then its damage
    count as one attack. */
async function markAttack(a, how = 'hit') {
  if (!inBattle() || !a) return;
  const t = CL().play?.turn || {};
  if (how === 'dmg' && t.atkPend === a.key) return setTurn({ atkPend: null });   // the damage of the attack just rolled
  const per = D.attacksPerAction || 1, n = +t.atk || 0;
  const light = (a.properties || []).some((x) => /^light/i.test(x));
  const pend = how === 'hit' ? a.key : null;
  if (n < per) return setTurn({ action: true, atk: n + 1, atkPend: pend, ...(light ? { lightKey: t.lightKey || a.key } : {}) });
  const lightOk = light && t.lightKey && t.lightKey !== a.key && !t.lightExtra;
  if (lightOk && /^nick$/i.test(a.mastery || '')) { toast(`Nick: the Light weapon's extra attack is part of your Attack action, so your Bonus Action is still free.`, '', 4500); return setTurn({ lightExtra: 'nick', atkPend: pend }); }
  // Action Surge: a second Attack action, with the same number of attacks.
  const n2 = +t.atk2 || 0;
  if (t.surge && n2 < per && !(t.action2 && !n2)) return setTurn({ action2: true, atk2: n2 + 1, atkPend: pend, ...(light ? { lightKey: t.lightKey || a.key } : {}) });
  if (lightOk) {
    toast(`Light: the extra attack with ${esc(a.name)} uses your Bonus Action.`, '', 4500);
    return setTurn({ lightExtra: 'bonus', bonus: true, atkPend: pend });
  }
  toast(`That's all ${per * (t.surge ? 2 : 1)} attack${per > 1 || t.surge ? 's' : ''} of your Attack action${t.surge ? 's (Action Surge too)' : ''} this turn${light && !t.lightExtra ? ` (a Light extra attack needs a different Light weapon)` : ''}.`, 'warn', 4500);
  return setTurn({ atkPend: pend });
}
const DOCK_TICKS = [['action', 'A', 'Action'], ['bonus', 'BA', 'Bonus Action'], ['reaction', 'R', 'Reaction'], ['move', 'Move', 'Movement']];
/** Opportunity attacks this round: one you made (it uses your Reaction) and ones made against you (they don't
 *  cost you anything, but things like being pushed, Sentinel or a weapon can care). Both clear when your turn comes round.
 *  Anything of yours whose text mentions opportunity attacks is listed with them, tap for the details. */
/** Where a weapon mastery comes from: a feat (Weapon Master), a class's Weapon Mastery feature, or ticked by hand. */
function masteryWhy(m) {
  const c = CL(), fs = (c.custom?.features || []).filter((f) => /weapon mastery/i.test(f.group || ''));
  const why = new Set();
  for (const a of D.attacks.filter((x) => x.mastery === m)) {
    const f = fs.find((x) => fold(a.name).includes(fold(x.name)));
    if (!f) { why.add('the weapon itself (ticked on it)'); continue; }
    const inner = (/\(([^)]+)\)/.exec(f.group) || [])[1];
    if (f.origin === 'feat' || (inner && (c.feats || []).some((x) => fold(x.name) === fold(inner)))) why.add(`${inner || f.group} (Feat)`);
    else if (inner) why.add(inner);
    else { const cls = D.classes.map((x) => x.cls).filter((n) => /barbarian|fighter|paladin|ranger|rogue/i.test(n)); why.add(cls.length ? `Weapon Mastery (${cls.join(' / ')})` : 'Weapon Mastery (chosen by you)'); }
  }
  return why.size ? `Use from: ${[...why].join(', ')}` : 'None of your weapons uses it at the moment.';
}
function oaHtml(t, pinOf, pinHtml) {
  const c = CL(), oaP = c.battleOAPins || {}, notes = c.battleNotes || {};
  // Laid out as For battle: a heading for each, with its mark, + Connect and a note, then what's connected, ready to use.
  const grp = (k, title, sub, act, on, onTxt, offTxt) => { const got = (oaP[k] || []).map(pinOf).filter(Boolean);
    return `<div class="pg oa-g${on ? ' used' : ''}"><div class="oa-h"><span class="grow"><b>${title}</b>${sub ? ` <span class="small muted">${sub}</span>` : ''}</span>${act ? `<button type="button" class="tt oa-b${on ? ' on' : ''}" data-act="${act}" aria-pressed="${!!on}">${on ? onTxt : offTxt}</button>` : ''}<button type="button" class="sm" data-act="battleConnect" data-to="oa:${k}" aria-label="Connect something to ${title}">+</button><button type="button" class="dk-note-b" data-act="battleNote" data-key="oa:${k}" title="${notes['oa:' + k] ? 'Change the note' : 'Add a note'}" aria-label="Note">${ico('fa:pen')}</button></div>
      ${notes['oa:' + k] ? `<div class="dk-note">${esc(notes['oa:' + k])}</div>` : ''}${got.map(pinHtml).join('')}${!got.length && !notes['oa:' + k] ? '<div class="small muted oa-hint">+ connects feats, items, trackers or spells for this.</div>' : ''}</div>`; };
  return `<div class="dk-sec dk-oa dk-card"><div class="dk-l dk-title">${ico('fa:person-running')}<span>Opportunity Attacks</span></div>
    ${grp('made', 'Using one', 'your Reaction', 'oaMade', t.oaMade, '✓ Used', 'Use')}
    ${grp('vs', 'When one is made at me', 'what I can do', '', false, '', '')}
</div>`;
}
function battleDockHtml({ full = false } = {}) {
  const c = CL(), p = c.play || {}, t = p.turn || {}, min = !full && lsGet('dockMin', false);
  if (!full && lsGet('dockTiny', false)) return `<button type="button" class="dk-pop" data-act="dockTiny" aria-label="Show the battle box, round ${p.battle?.round || 1}" title="Show the battle box">⚔ <b>R${p.battle?.round || 1}</b> <span aria-hidden="true">▴</span></button>`;
  const ticks = DOCK_TICKS.map(([k, l, full]) => `<button type="button" class="tt${t[k] ? ' used' : ''}" data-act="turnTick" data-k="${k}" aria-pressed="${!!t[k]}" aria-label="${full}" title="${full}: tap when used this turn${k === 'action' && t.atk ? ` (${t.atk} of ${D.attacksPerAction || 1} attacks made${t.lightExtra === 'nick' ? ', and the Nick extra attack' : ''})` : ''}">${t[k] ? '✓ ' : ''}${min && k === 'move' ? 'M' : l}${k === 'action' && t.atk && (D.attacksPerAction || 1) > 1 ? ` <span class="tt-n">${t.atk}/${D.attacksPerAction}${t.lightExtra === 'nick' ? '+1' : ''}</span>` : ''}</button>`).join('')
    // Action Surge used this turn: its second Action, with its own attacks.
    + (t.surge ? `<button type="button" class="tt tt-a2${t.action2 ? ' used' : ''}" data-act="turnTick" data-k="action2" aria-pressed="${!!t.action2}" aria-label="Second Action (Action Surge)" title="Action Surge: your second Action, not the Magic action${t.atk2 ? ` (${t.atk2} of ${D.attacksPerAction || 1} attacks made)` : ''}">${t.action2 ? '✓ ' : ''}A2${t.atk2 && (D.attacksPerAction || 1) > 1 ? ` <span class="tt-n">${t.atk2}/${D.attacksPerAction}</span>` : ''}</button>` : '');
  const start = RM.remindersAt(c, LB(), 'turn'), end = RM.remindersAt(c, LB(), 'turnEnd'), all = RM.remindersAt(c, LB(), 'always');
  const conds = (p.conditions || []).map((x) => (typeof x === 'string' ? x : x.name)).filter((n) => !['Prone', 'Grappled'].includes(n));
  const cs = p.condSaves || {};
  const condRows = conds.filter((n) => cs[n]).map((n) => `<div class="dk-row"><button type="button" class="dk-save" data-act="condSave" data-name="${esc(n)}">🎲 ${esc(cs[n].ab)} save DC ${cs[n].dc} to end <b>${esc(n)}</b></button><button type="button" class="sm ghost" data-act="condSaveSet" data-name="${esc(n)}" aria-label="Change">✎</button></div>`).join('');
  // A condition with no save set yet: only a suggestion, kept apart from the live reminders so it doesn't read as one.
  const condSugg = conds.filter((n) => !cs[n]).map((n) => `<div class="dk-sugg"><span class="dk-sg-l">💡 Suggestion</span><span class="dk-sg-t">If a save can end <b>${esc(n)}</b>, set it up and the sheet reminds you at the end of each turn.</span><button type="button" class="sm dk-sg-b" data-act="condSaveSet" data-name="${esc(n)}">Set up</button></div>`).join('');
  const list = (rs) => rs.map((r) => remChip(r)).join('');
  // Companions, familiars and summons out with you: when they act and what they can do (2024 rules), tap to open.
  const comps = (c.companions || []).filter((x) => x.active && x.kind !== 'form').map((x) => { try { return C.companionView(c, LB(), D, x); } catch { return null; } }).filter(Boolean);
  // A chip per stat block out with you (as the condition chips): tap for a quick look at it.
  const compRows = comps.map((v) => { const b = v.block || {}, ac = b.acValue ?? b.ac;
    return `<button type="button" class="cchip dk-sb" data-act="dkComp" data-id="${esc(v.comp.id)}" title="Quick look at ${esc(v.name)}">🐾 ${esc(v.name)}${ac != null && ac !== '' ? ` <span class="dk-sbn">AC ${esc(ac)}</span>` : ''}${v.hpMax != null ? ` <span class="dk-sbn">HP ${v.hp ?? v.hpMax}/${v.hpMax}</span>` : ''}</button>`; }).join('');
  const nRem = start.length + end.length + conds.filter((n) => cs[n]).length;
  const rowsNow = state.actRows && state.actRows.length ? state.actRows : (() => { try { return A.actionRows(c, LB(), D); } catch { return []; } })();
  const pinOf = (k) => { const r = (k.startsWith('tk:') && (() => { const tr = D.trackers.find((x) => x.key === k.slice(3)); return tr ? { tracker: tr, name: tr.label, trk: true } : null; })()) || rowsNow.find((r) => bKey(r) === k || r.key === k) || (k.startsWith('it:') && (() => { const it = (c.inventory || []).find((x) => `it:${x.id}` === k); return it ? { item: it, name: it.name } : null; })()) || (k.startsWith('ft:') && (() => { const f = (D.features || []).find((x) => `ft:${fold(x.name || '')}` === k); return f ? { feat: f, name: f.name } : null; })()); return r ? { ...r, pinKey: k } : null; };
  const pins = (c.battlePins || []).map(pinOf).filter(Boolean);
  // Opportunity attacks: shown unless you turned them off (+ Connect).
  const oaOn = c.battleOA !== false;
  const head = `<div class="dk-head"><button type="button" class="dk-grip" data-dockgrip aria-label="Move the battle box (double-tap to put it back)" title="Drag to move · double-tap to put it back">⠿</button><span class="dk-t" title="Round ${p.battle.round || 1} · double-tap to ${min ? 'open' : 'minimise'}">⚔ ${min ? 'R' : 'R<span class="dk-wide">ound </span>'}${p.battle.round || 1}</span>${min ? `<span class="dk-ticks">${ticks}${oaOn ? `<button type="button" class="tt oa-t${t.oaMade ? ' on' : ''}" data-act="oaPop" aria-pressed="${!!t.oaMade}" title="Opportunity Attacks: using one, or one made at you">${t.oaMade ? '✓ ' : ''}OA</button>` : ''}</span>${nRem ? `<span class="dk-n" title="Reminders this turn">🔔 ${nRem}</span>` : ''}` : ''}<span class="grow"></span>
    ${min ? '<button type="button" class="sm dk-q" data-act="dockTurn" title="Next turn: Action, Bonus, Reaction and Move back; turn-long modes off" aria-label="Next turn">⟳<span class="dk-qt"> Turn</span></button><button type="button" class="sm dk-q" data-act="endBattle" title="End battle (Undo brings it back)" aria-label="End battle">End</button>' : '<button type="button" class="sm" data-act="dockTurn" title="Your next turn: Action, Bonus, Reaction and Move back; turn-long modes off" aria-label="Next turn">⟳ <span class="dk-wide">Next turn</span><span class="dk-narrow">Turn</span></button><button type="button" class="sm" data-act="endBattle" title="End battle" aria-label="End battle">End<span class="dk-wide"> battle</span></button>'}
    ${min ? '<button type="button" class="sm dk-tiny" data-act="dockTiny" aria-label="Fold down to a button" title="Fold down to a button, bottom right">⇲</button>' : `<button type="button" class="sm dk-full dk-fullt" data-act="dockFull" aria-pressed="${document.body.classList.contains('dock-full')}" aria-label="${document.body.classList.contains('dock-full') ? 'Back to size' : 'Full screen'}" title="${document.body.classList.contains('dock-full') ? 'Back to size' : 'Full screen'}">${document.body.classList.contains('dock-full') ? '⤡' : '⤢'}</button><button type="button" class="sm dk-morebtn" data-act="dkMore" aria-expanded="${!!state.dkMore}" aria-label="More: what it shows, fold all, fold to a button" title="More">⋯</button>`}<button type="button" class="sm dk-min" data-act="dockMin" aria-label="${min ? 'Expand' : 'Minimise'}">${min ? '▴' : '▾'}</button></div>`;
  if (min) return head;
  // ⋯ More: the less-used buttons, with words, on a row of their own.
  const moreRow = state.dkMore ? `<div class="dk-more"><button type="button" class="sm dk-secb" data-act="dkSections">⚙ Show &amp; order</button><button type="button" class="sm dk-fall" data-act="dkFoldAll">${Object.values(lsGet('dockFold', {})).some(Boolean) ? '⊞ Unfold all' : '⊟ Fold all'}</button><button type="button" class="sm dk-tiny" data-act="dockTiny">⇲ To a button</button></div>` : '';

  // Weapon masteries: which weapon does what, tap a badge for the rule.
  const masts = D.attacks.filter((a) => a.mastery);
  const mastRow = masts.length ? `<div class="dk-sec dk-mst dk-card"><div class="dk-l dk-title">${ico('fa:crosshairs')}<span>Weapon mastery</span></div>${masts.map((a) => `<span class="dk-mw"><span class="dk-mwn">${esc(a.name)}</span>${masteryBadge(a.mastery)}</span>`).join('')}</div>` : '';
  // Modes (tap to switch on/off) and trackers (tap Use to spend one), as on their own tabs.
  const modes = rowsNow.filter((r) => r.mode && !r.hidden);
  const modeRow = modes.length ? `<div class="dk-sec dk-modes dk-card"><div class="dk-l dk-title">${ico('fa:bolt')}<span>Modes</span></div>${modes.map((r) => `<button type="button" class="dk-mode${r.modeOn ? ' on' : ''}" data-act="aMode" data-key="${esc(r.key)}" aria-pressed="${!!r.modeOn}" title="${esc(modeSummary(r.mode) || 'Tap to switch on or off')}">⚡ ${esc(r.mode.label || r.name)}${r.modeOn ? ' <b>ON</b>' : ''}</button>`).join('')}</div>` : '';
  const notes = c.battleNotes || {};
  const pinName = (r, k) => r.trk ? `<span class="dk-trn">${esc(r.name)}</span>` : r.feat ? `<button type="button" class="dk-trn" data-act="searchFeat" data-name="${esc(r.name)}" title="Open its description">${esc(r.name)}</button>`
    : r.item ? `<button type="button" class="dk-trn" data-act="battleItem" data-id="${esc(r.item.id)}" title="Open its description">${esc(r.name)}</button>`
    : `<button type="button" class="dk-trn" data-act="aInfo" data-key="${esc(r.key)}" title="Open its description">${esc(r.name)}</button>`;
  // A mode reads "Switch on" while it's off and a lit "✓ On" while it's on, so you can tell which it is.
  const modeBtn = (r) => `<button type="button" class="dk-tru dk-sw${r.modeOn ? ' on' : ''}" data-act="aMode" data-key="${esc(r.key)}" aria-pressed="${!!r.modeOn}" title="${r.modeOn ? 'In use: tap to stop' : 'Tap to use it (it stays on until it ends)'}">${r.modeOn ? '✓ In use' : 'Use'}</button>`;
  const pinCtl = (r) => [r.tracker ? `<b class="num">${r.tracker.left}/${r.tracker.max}</b><button type="button" class="dk-tru" data-act="tUse" data-key="${esc(r.tracker.key)}" data-d="${spendOf(r)}"${ECO_K.includes(r.group) ? ` data-eco="${r.group}"` : ''} ${r.tracker.left >= spendOf(r) ? '' : 'disabled'}>Use${spendOf(r) > 1 ? ' ' + spendOf(r) : ''}</button>` : '', r.kind === 'spell' ? `<button type="button" class="dk-tru" data-act="cast" data-i="${r.spellIndex}">Cast</button>` : '', r.mode ? modeBtn(r) : ''].join('');
  // Its roll and its damage or effect, as on Actions, so it's ready to use from here.
  const pinRolls = (r) => !r.key || r.item || r.feat ? '' : `${r.hit?.attack != null ? `<button type="button" class="sm yt-hit" data-act="aHit" data-key="${esc(r.key)}" title="Roll to hit">${sign(r.hit.attack)}</button>` : r.hit?.save ? `<span class="small muted">DC ${r.hit.dc ?? '?'} ${esc(r.hit.save)}</span>` : ''}${(r.effects || []).some((e) => e.dice) ? `<span class="yt-eff">${effectsHtml(r)}</span>` : ''}`;
  const pinHtml = (r) => { const k = r.pinKey, rolls = pinRolls(r); return `<div class="dk-pin"><div class="dk-pin-h">${pinName(r, k)}${pinCtl(r)}<button type="button" class="dk-note-b" data-act="battleNote" data-key="${esc(k)}" title="${notes[k] ? 'Change the note' : 'Add a note'}" aria-label="Note for ${esc(r.name)}">${ico('fa:pen')}</button></div>${rolls ? `<div class="dk-pin-r">${rolls}</div>` : ''}${notes[k] ? `<div class="dk-note">${esc(notes[k])}</div>` : ''}</div>`; };
  // Under the turn they use (Action, Bonus Action, Reaction), the rest after; a group's heading dims once that's used.
  const PG = [['action', 'Action', 'action'], ['bonus', 'Bonus Action', 'bonus'], ['reaction', 'Reaction', 'reaction'], ['', 'Other', '']];
  const grpOf = (r) => (['action', 'bonus', 'reaction'].includes(r.group) ? r.group : '');
  const pinGroups = PG.map(([g, l, tk]) => { const rs = pins.filter((r) => grpOf(r) === g); return rs.length ? `<div class="pg${tk && t[tk] ? ' used' : ''}">${pins.some((r) => grpOf(r) !== g) || g ? `<div class="pg-h">${l}${tk && t[tk] ? ' <span class="small muted">· used</span>' : ''}</div>` : ''}${rs.map(pinHtml).join('')}</div>` : ''; }).join('');
  const pinRow = `<div class="dk-sec dk-pins dk-card"><div class="dk-l dk-title dk-lrow">${ico('fa:khanda')}<span class="grow">For battle</span><button type="button" class="sm" data-act="battleConnect">+ Connect</button></div>${pins.length ? pinGroups : '<span class="small muted">Tap + Connect, or long-press a row on Actions or Spells, to keep items, features, attacks and spells here, ready to use.</span>'}</div>`;
  const remBox = `<div class="dk-remadd"><input id="dkRem" type="text" placeholder="🔔 Add a reminder…" aria-label="New reminder" autocomplete="off"><label class="dk-when"><span>When</span><select id="dkRemWhen" aria-label="When to remind you">${[['turn', 'Turn start'], ['turnEnd', 'Turn end'], ['always', 'All battle']].map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label><button type="button" class="sm" data-act="dkRemAdd">Add</button></div>`;
  // Reminders straight under the box they're added in, and only the ones there are (no "Nothing" lines).
  const rems = `${all.length ? `<div class="dk-sec dk-rems"><div class="dk-l">All through the battle</div>${list(all)}</div>` : ''}
    ${start.length ? `<div class="dk-sec dk-rems"><div class="dk-l">At the start of each of my turns</div>${list(start)}</div>` : ''}
    ${end.length || condRows ? `<div class="dk-sec dk-rems"><div class="dk-l">At the end of each of my turns</div>${list(end)}${condRows}</div>` : ''}
    ${condSugg}`;
  // The player chooses which parts show (⚙ in the header): nothing here is forced on them.
  const hide = new Set(c.battleHide || []), show = (k) => !hide.has(k);
  // Short pills, not paragraphs; ⓘ opens the full text in the side panel.
  const pill = (t, tip = '') => `<span class="tag dk-pill"${tip ? ` title="${esc(tip)}"` : ''}>${esc(t)}</span>`;
  const infoBtn = (name) => { const r = (state.actRows && state.actRows.length ? state.actRows : A.actionRows(c, LB(), D)).find((x) => fold(x.name) === fold(name)); return r ? `<button type="button" class="dk-info" data-act="aInfo" data-key="${esc(r.key)}" aria-label="${esc(name)}: details" title="Details">ⓘ</button>` : ''; };
  // Action Surge: Use it here; once used, the turn has a second Action (A2 above).
  const st = surgeTracker();
  // All used and none back until a rest: greyed out and folded (tap its title to open it).
  const surgeRow = st && show('surge') ? `<div class="dk-sec dk-card dk-surge${st.left < 1 && !t.surge ? ' dk-spent' : ''}"><div class="dk-l dk-title dk-lrow">${ico('fa:bolt')}<span>Action Surge</span>${infoBtn(st.label)}<span class="grow dk-pills">${pill('+1 Action', 'One more action on your turn: A2')}${pill('Not Magic', 'Not for the Magic action: no spell with it')}${pill('1/turn', 'Only once on a turn')}</span><b class="num">${st.left}/${st.max}</b>${t.surge ? '<span class="dk-on">✓ Used</span>' : `<button type="button" class="dk-tru" data-act="tUse" data-key="${esc(st.key)}" data-d="1" ${st.left >= 1 ? '' : 'disabled'} title="One more action this turn, except the Magic action">Use</button>`}</div></div>` : '';
  // Hunter's Mark, while you concentrate on it: its extra damage to roll, and Move (a Bonus Action).
  const hm = hmActive() && show('hm') ? hmInfo() : null;
  const hmRow = hm ? `<div class="dk-sec dk-card dk-hm"><div class="dk-l dk-title dk-lrow">${ico('fa:crosshairs')}<span>Hunter’s Mark</span>${infoBtn(CL().play.concentration.spell)}<span class="grow dk-pills">${hm.dice ? `<button type="button" class="sm dk-hmd" data-act="hmDmg" title="Roll it when you hit the marked creature with an attack roll">+${esc(hm.dice)} ${esc(hm.type)} on hit</button>` : ''}${pill('Move: target at 0 HP', 'Move the mark only when its target drops to 0 Hit Points')}${hm.notes.map(([t, from]) => pill(t, from)).join('')}</span><button type="button" class="dk-tru" data-act="hmMove" ${t.bonus ? 'disabled' : ''} title="When the marked creature drops to 0 Hit Points: move the mark (a Bonus Action)">Move (BA)</button></div></div>` : '';
  return `${head}${moreRow}<div class="dk-ticks dk-ticks-top">${ticks}</div>
    ${dockOrder(c).map((k) => ({
      surge: surgeRow, hm: hmRow,
      rem: show('rem') ? `<div class="dk-card dk-remblk"><div class="dk-l dk-title">${ico('fa:bell')}<span>Reminders</span></div>${remBox}${rems}</div>` : '',
      pins: show('pins') ? pinRow : '',
      oa: oaOn ? oaHtml(t, (k2) => { const r = pinOf(k2); return r && { ...r, pinKey: `oa:${k2}` }; }, pinHtml) : '',
      modes: show('modes') ? modeRow : '', mast: show('mast') ? mastRow : '',
      comps: compRows && show('comps') ? `<div class="dk-sec dk-sbs dk-card"><div class="dk-l dk-title">${ico('fa:paw')}<span>With you</span></div>${compRows}</div>` : '',
    })[k] || '').join('\n')}
`;
}
/** The battle box parts in the player's order (⚙): any part they haven't placed keeps its usual place. */
const DOCK_PARTS = ['surge', 'hm', 'rem', 'pins', 'oa', 'modes', 'mast', 'comps'];
function dockOrder(c) { const mine = (c.battleOrder || []).filter((k) => DOCK_PARTS.includes(k)); return [...mine, ...DOCK_PARTS.filter((k) => !mine.includes(k))]; }
/** What the battle box shows: each part on or off, for this character (a Fighter wants Action Surge, a Ranger Hunter's Mark). */
async function battleSectionsDialog() {
  const c = CL(), hide = new Set(c.battleHide || []);
  const parts = [['surge', 'Action Surge', 'Use it, and the second Action it gives', !!surgeTracker()],
    ['hm', 'Hunter’s Mark', 'While it’s on: its extra damage and Move (Bonus Action)', (c.spells || []).some((x) => isHM(x.name))],
    ['rem', 'Reminders', 'Add reminders and see them at the start and end of your turns', true],
    ['pins', 'For battle', 'What you connect to the battle box (+ Connect)', true],
    ['oa', 'Opportunity Attacks', 'What you can do as a Reaction, and when one is made against you', true],
    ['modes', 'Modes', 'Switch your modes on and off', true],
    ['mast', 'Weapon mastery', 'Which weapon does what', true],
    ['comps', 'With you', 'Companions and summons out with you', true]].filter((x) => x[3]);
  const ord = dockOrder(c); parts.sort((a, b) => ord.indexOf(a[0]) - ord.indexOf(b[0]));
  const html = `<p class="small muted">Untick a part to hide it. ↑ ↓ change the order. Only parts your character has are listed.</p><div class="bs-list">${parts.map(([k, l, sub]) => `<div class="bs-row" data-bsk="${k}"><span class="bs-mv"><button type="button" class="bs-up" data-bsmv="-1" aria-label="Move ${esc(l)} up">↑</button><button type="button" class="bs-dn" data-bsmv="1" aria-label="Move ${esc(l)} down">↓</button></span><label class="bs-r"><input type="checkbox" data-bs="${k}" ${k === 'oa' ? (c.battleOA !== false ? 'checked' : '') : hide.has(k) ? '' : 'checked'}><span><b>${esc(l)}</b><span class="small muted">${esc(sub)}</span></span></label></div>`).join('')}</div>`;
  const v = await ask('Battle box: what it shows', html, [{ label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }], {
    onBody: (e) => { const b = e.target.closest('[data-bsmv]'); if (!b) return; const row = b.closest('.bs-row'), list = row.parentElement;
      if (+b.dataset.bsmv < 0 && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
      else if (+b.dataset.bsmv > 0 && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
      b.focus(); },
  });
  if (v !== 'save') return;
  const order = [...document.querySelectorAll('.bs-row[data-bsk]')].map((r) => r.dataset.bsk);
  const got = {}; document.querySelectorAll('[data-bs]').forEach((b) => { got[b.dataset.bs] = b.checked; });
  const next = JSON.parse(JSON.stringify(CL()));
  // Keep hidden parts this character doesn't list now (a Hunter's Mark it may get back) as they were.
  next.battleHide = [...(c.battleHide || []).filter((k) => !(k in got)), ...Object.keys(got).filter((k) => k !== 'oa' && !got[k])];
  if ('oa' in got) next.battleOA = got.oa ? undefined : false;
  // The order: the listed parts as arranged, with parts not listed now kept where they were.
  const prev = dockOrder(c), queue = [...order]; next.battleOrder = prev.map((k) => (order.includes(k) ? queue.shift() : k));
  await apply({ character: next, events: [] });
}
async function dockReminderAdd() {
  const t = $('#dkRem')?.value.trim(); if (!t) { $('#dkRem')?.focus(); return toast('Type the reminder first', 'warn'); }
  const data = { text: t, when: $('#dkRemWhen')?.value || 'turn', link: '', until: 'battle' };
  await apply(RM.addReminder(CL(), data));
  toast(`🔔 ${esc(RM.whenLabel(data.when))}: ${esc(t)}`, '', 3000, true);
}
/** A note of your own on something in the battle box ("OAs against me at disadvantage"). */
async function battleNote(key) {
  const cur = (CL().battleNotes || {})[key] || '';
  const v = await ask('Note for the battle box', `<p class="small muted">Shown under it in the battle box. Mention Opportunity Attacks and the By me / Against me buttons appear.</p><textarea id="bnTxt" style="min-height:70px" placeholder="e.g. Opportunity attacks against me have Disadvantage">${esc(cur)}</textarea>`,
    [...(cur ? [{ label: 'Delete', value: 'del', kind: 'danger' }] : []), { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }]);
  if (!v) return;
  const next = JSON.parse(JSON.stringify(CL())); next.battleNotes = next.battleNotes || {};
  const t = v === 'del' ? '' : ($('#bnTxt')?.value || '').trim();
  if (t) next.battleNotes[key] = t; else delete next.battleNotes[key];
  await apply({ character: next, events: [] });
}
/** + Connect: pick what to keep in the battle box (items, feats and features, spells, attacks). */
async function battleConnect(to = '') {
  const c = CL(), rows = (state.actRows && state.actRows.length ? state.actRows : A.actionRows(c, LB(), D)).filter((r) => !r.hidden);
  const slot = to.startsWith('oa:') ? to.slice(3) : '';
  const on = new Set(slot ? (c.battleOAPins || {})[slot] || [] : c.battlePins || []), seen = new Set(), groups = { Items: [], 'Feats and features': [], Trackers: [], Spells: [], Attacks: [] };
  for (const tr of D.trackers || []) { const k = `tk:${tr.key}`; if (!seen.has(k)) { seen.add(k); groups.Trackers.push([k, `${tr.label} (${tr.left}/${tr.max})`]); } }
  for (const r of rows) { const k = bKey(r); if (seen.has(k)) continue; seen.add(k);
    const g = r.itemId ? 'Items' : r.kind === 'spell' ? 'Spells' : r.kind === 'weapon' ? 'Attacks' : 'Feats and features'; groups[g].push([k, r.name]); }
  for (const it of c.inventory || []) { const k = `it:${it.id}`; if (!seen.has(k) && (it.magic || it.attuned || it.equipped)) { seen.add(k); groups.Items.push([k, it.name]); } }
  for (const f of D.features || []) { const k = `ft:${fold(f.name || '')}`; if (f.name && !seen.has(k) && !rows.some((r) => fold(r.name) === fold(f.name))) { seen.add(k); groups['Feats and features'].push([k, f.name]); } }
  const html = Object.entries(groups).filter(([, l]) => l.length).map(([g, l]) => `<h4>${esc(g)}</h4><div class="bc-list">${l.sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => `<label class="bc-it"><input type="checkbox" data-bc="${esc(k)}" ${on.has(k) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}</div>`).join('');
  const v = await ask(slot ? `Connect to: ${slot === 'made' ? 'Reaction: opportunity attack' : 'Taking an opportunity attack'}` : 'Connect to the battle box', `<input type="search" class="bc-q" placeholder="Find…" aria-label="Find">${slot ? `<p class="small muted">Ticked ones show with this button in the battle box. Tap one there for its description.</p>` : `<p class="small muted">Ticked ones show under For battle, under Action, Bonus Action or Reaction, with Use or Cast where they have it. Tap one there for its description; ✎ adds a note.</p><label class="bc-it bc-oa"><input type="checkbox" id="bcOA" ${c.battleOA !== false ? 'checked' : ''}> Show the opportunity attack buttons</label>`}${html}`,
    [{ label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }], { onOpen: (body) => { body.querySelector('.bc-q').addEventListener('input', (e) => { const q = fold(e.target.value); body.querySelectorAll('.bc-it').forEach((l) => { l.hidden = !!q && !fold(l.textContent).includes(q); }); }); } });
  if (v !== 'save') return;
  const picked = [...document.querySelectorAll('[data-bc]')].filter((x) => x.checked).map((x) => x.dataset.bc);
  const next = JSON.parse(JSON.stringify(c));
  if (slot) { next.battleOAPins = { ...(next.battleOAPins || {}), [slot]: picked }; await apply({ character: next, events: [] }); return; }
  next.battlePins = picked; next.battleOA = $('#bcOA')?.checked ? undefined : false; await apply({ character: next, events: [] });
  toast(`⚔ ${picked.length} in the battle box`);
}
/** Where the battle box sits: its usual place (bottom, above the tab bar), stuck to the top (under the top bar), or
 *  where you dropped it. Dragged near the top or bottom, it sticks there. Always fully in the window, also as it expands. */
const dockTopY = () => Math.round(($('header.top') || $('header'))?.getBoundingClientRect().bottom || 0) + 6;
function placeDock(el = $('#battleDock')) {
  if (!el) return;
  if (document.body.classList.contains('dock-full')) return;   // filling the screen: CSS places it
  if (el.classList.contains('tiny')) { el.style.left = el.style.top = el.style.bottom = el.style.transform = el.style.maxHeight = el.style.maxWidth = ''; document.documentElement.style.setProperty('--dock-h', `${el.offsetHeight}px`); return; }
  const pos = lsGet('dockPos', null);
  // A side panel open on the right: nudged into the space left of it, so both can be read; back when it closes.
  // From what's about to show, not only what shows now: the battle box is drawn before the panel, so going by the
  // panel alone made it jump to the middle and back.
  const det = $('#detail'), open = !!state.side && !(sideOn() && $('#sideSlot'));
  if (det && !det.hidden && det.offsetWidth) placeDock.lastW = det.offsetWidth;
  const dw = lsGet('dockNudge', true) && open && det ? (det.hidden ? 0 : det.offsetWidth) || placeDock.lastW || Math.min(420, innerWidth) : 0;
  const nudge = dw && dw < innerWidth * 0.75 ? innerWidth - dw : 0;
  el.style.maxWidth = nudge ? `${nudge - 12}px` : '';
  el.classList.toggle('nudged', !!nudge);
  if (nudge && pos?.snap !== 'top' && !(pos && pos.x != null)) {
    document.documentElement.style.setProperty('--dock-h', `${el.offsetHeight}px`);
    el.style.left = Math.max(6, Math.round((nudge - el.offsetWidth) / 2)) + 'px'; el.style.transform = 'none'; el.style.top = ''; el.style.bottom = ''; return;
  }
  if (nudge && pos?.snap === 'top') { el.style.left = Math.max(6, Math.round((nudge - el.offsetWidth) / 2)) + 'px'; el.style.transform = 'none'; el.style.top = dockTopY() + 'px'; el.style.bottom = 'auto'; return; }
  el.classList.toggle('moved', !!pos); el.classList.toggle('at-top', pos?.snap === 'top');
  document.documentElement.style.setProperty('--dock-h', `${pos ? 0 : el.offsetHeight}px`);
  if (!pos) { el.style.left = el.style.top = el.style.bottom = el.style.transform = el.style.maxHeight = ''; return; }
  el.style.bottom = 'auto';
  if (pos.snap === 'top') { const top = dockTopY(); el.style.left = ''; el.style.transform = ''; el.style.top = top + 'px'; el.style.maxHeight = `calc(100vh - ${top + 70}px)`; return; }
  el.style.maxHeight = ''; el.style.transform = 'none';
  const w = el.offsetWidth || 300, h = el.offsetHeight || 100, tabs = $('#tabs')?.offsetHeight || 0;
  el.style.left = Math.max(4, Math.min((nudge || innerWidth) - w - 4, pos.x)) + 'px';
  el.style.top = Math.max(4, Math.min(innerHeight - tabs - h - 4, pos.y)) + 'px';
}
function setupDockDrag() {
  let drag = null, lastTap = 0;
  const zone = (y) => (y < dockTopY() + 50 ? 'top' : y > innerHeight - ($('#tabs')?.offsetHeight || 0) - 70 ? 'bottom' : '');
  // Double-tap the round (⚔ R1): minimise the open box, or open the semi-minimised one.
  let lastRound = 0;
  document.addEventListener('pointerup', (e) => {
    const t = e.target.closest?.('#battleDock .dk-t'); if (!t) return;
    if (Date.now() - lastRound < 400) { lastRound = 0; const b = document.querySelector('#battleDock .dk-min'); if (b) b.click(); return; }
    lastRound = Date.now();
  });
  document.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-dockgrip]'); if (!g) return;
    e.preventDefault();
    if (Date.now() - lastTap < 350) { lsSet('dockPos', null); placeDock(); lastTap = 0; return; }   // double-tap: back to its place
    lastTap = Date.now();
    const el = $('#battleDock'), r = el.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId, moved: false };
    g.setPointerCapture?.(e.pointerId);
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.moved = true;
    lsSet('dockPos', { x: Math.round(e.clientX - drag.dx), y: Math.round(e.clientY - drag.dy) }); placeDock();
    document.body.dataset.dockZone = zone(e.clientY);
  });
  const end = (e) => {
    if (!drag) return;
    const z = drag.moved ? zone(e.clientY) : ''; drag = null; delete document.body.dataset.dockZone;
    if (z === 'top') lsSet('dockPos', { snap: 'top' }); else if (z === 'bottom') lsSet('dockPos', null);
    placeDock();
  };
  document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
  window.addEventListener('resize', () => placeDock());
  // The side panel opening, closing or being resized moves it aside and back.
  new MutationObserver(() => placeDock()).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const det = $('#detail'); if (det && window.ResizeObserver) new ResizeObserver(() => placeDock()).observe(det);
}
/** The battle box's sections and their colours (yours from the menu, else these). */
const DOCK_COLS = [['surge', 'Action Surge', '#fb923c'], ['hm', 'Hunter’s Mark', '#c084fc'], ['rem', 'Reminders', '#f59e0b'], ['pins', 'For battle', '#60a5fa'], ['oa', 'Opportunity Attacks', '#f472b6'], ['modes', 'Modes', '#2dd4bf'], ['mst', 'Weapon mastery', '#a3a3a3'], ['sbs', 'With you', '#4ade80']];
/** Icon colours the player chose (Layout and look): every plain icon, or one icon ('fa:heart', 'x:conc'). */
function applyIconColours() {
  const m = lsGet('iconColours', {}), cssEsc = (s) => String(s).replace(/["\\]/g, '');
  document.documentElement.style.setProperty('--conc-col', /^#[0-9a-f]{6}$/i.test(m['hl:conc'] || '') ? m['hl:conc'] : '');
  const css = Object.entries(m).filter(([k, v]) => !k.startsWith('hl:') && /^#[0-9a-f]{6}$/i.test(v)).map(([k, v]) => k === 'all' ? `svg.ico { color: ${v} !important; }` : `svg.ico[data-i="${cssEsc(k)}"] { color: ${v} !important; }`).join('\n');
  let st = document.getElementById('iconColourCss'); if (!st) { st = document.createElement('style'); st.id = 'iconColourCss'; document.head.appendChild(st); }
  st.textContent = css;   // one icon's own colour (svg.ico[data-i]) wins over every icon (svg.ico)
}
/** Box colours (Menu → Layout): a spell slot or tracker box you still have is filled in this colour. Unset: slots in
    each level's colour, trackers in the accent colour. */
const BOX_COLS = [['slot', 'Spell slots', 'each level’s own colour'], ['trk', 'Tracker boxes', 'the accent colour'], ['up', 'Build-up trackers (count up)', 'green']];
function applyBoxColours() { const m = lsGet('boxColours', {}); for (const [k] of BOX_COLS) { if (m[k]) document.documentElement.style.setProperty(`--box-${k}`, m[k]); else document.documentElement.style.removeProperty(`--box-${k}`); } }
const boxColourRows = () => BOX_COLS.map(([k, l, d]) => { const v = lsGet('boxColours', {})[k]; return `<label class="dc-it"><input type="color" data-boxcol="${k}" value="${v || (k === 'up' ? '#34d399' : '#5b8ef0')}" aria-label="${l} colour"><span>${l}${v ? '' : ` <small class="muted">(${d})</small>`}</span><button type="button" class="sm ghost" data-boxcolreset="${k}" ${v ? '' : 'hidden'} title="Back to ${esc(d.toLowerCase())}">Reset</button></label>`; }).join('');
/** Spell level header colours (Menu → Layout and look): white (your text colour) unless you choose, for every level
    at once or one level. One you set for a level wins over every level. Slot boxes keep their own colours. */
const LH_KEYS = [['all', 'Every level'], ['0', 'Cantrips'], ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [String(n), `Level ${n}`])];
function applyLevelHeadColours() { const m = lsGet('levelHeadCols', {}); for (const [k] of LH_KEYS) { if (m[k]) document.documentElement.style.setProperty(`--lh-${k}`, m[k]); else document.documentElement.style.removeProperty(`--lh-${k}`); } }
const levelHeadRows = () => { const m = lsGet('levelHeadCols', {}); return LH_KEYS.map(([k, l]) => `<label class="dc-it"><input type="color" data-lhcol="${k}" value="${m[k] || m.all || '#e8eaf0'}" aria-label="${l} header colour"><span>${l}${m[k] ? '' : ` <small class="muted">(${k === 'all' ? 'white' : m.all ? 'as every level' : 'white'})</small>`}</span><button type="button" class="sm ghost" data-lhcolreset="${k}" ${m[k] ? '' : 'hidden'} title="Back to ${k === 'all' ? 'white' : 'every level'}">Reset</button></label>`).join(''); };
function applyDockColours() { const mine = lsGet('dockColours', {}); for (const [k, , d] of DOCK_COLS) document.documentElement.style.setProperty(`--dc-${k}`, mine[k] || d); }
const DOCK_SECS = [['dk-surge', 'surge'], ['dk-hm', 'hm'], ['dk-remblk', 'rem'], ['dk-pins', 'pins'], ['dk-oa', 'oa'], ['dk-modes', 'modes'], ['dk-mst', 'mst'], ['dk-sbs', 'sbs']];
/** The small bar's OA: the opportunity attack part in a pop-up (using one, and what you can do when one is made at you). */
async function oaPopup() {
  const tmp = document.createElement('div'); tmp.innerHTML = battleDockHtml({ full: true });
  const oa = tmp.querySelector('.dk-oa'); if (!oa) return;
  oa.querySelector('.dk-title')?.remove();
  let pick = null;
  await ask('Opportunity Attacks', `<div class="battle-dock oa-pop">${oa.outerHTML}</div>`, [{ label: 'Close', value: null }], {
    onBody: (ev, finish) => { const b = ev.target.closest('[data-act]'); if (!b) return; pick = { ...b.dataset }; finish(null); },
  });
  if (!pick) return;
  const btn = document.createElement('button'); btn.hidden = true;
  for (const [a, v] of Object.entries(pick)) btn.dataset[a] = v;
  document.body.appendChild(btn); btn.click(); btn.remove();
}
/** Undo sits above the minimised battle box when they'd overlap (left where it is otherwise). */
if (window.visualViewport) visualViewport.addEventListener('resize', () => requestAnimationFrame(placeUndo));
/** The bottom bar's real height (any size, zoom or safe area), so the battle box sits just above it. */
(() => { const set = () => { const t = document.getElementById('tabs'); if (!t) return; const h = t.offsetParent || getComputedStyle(t).display !== 'none' ? Math.round(t.getBoundingClientRect().height) : 0; document.documentElement.style.setProperty('--tabs-h', h + 'px'); document.body.classList.add('tabs-measured'); };
  const t = document.getElementById('tabs'); if (t && window.ResizeObserver) new ResizeObserver(set).observe(t); window.addEventListener('resize', set); setTimeout(set, 0); })();
/** The pinned header's height on a phone, so a bar pinned under it (Spells' casting bar) stops just below it, not behind it. */
(() => { const set = () => { const h = document.querySelector('header.top'); const sticky = h && getComputedStyle(h).position === 'sticky'; document.documentElement.style.setProperty('--hdr-h', `${sticky ? Math.round(h.getBoundingClientRect().height) : 0}px`); };
  if (window.ResizeObserver) { const h = document.querySelector('header.top'); if (h) new ResizeObserver(set).observe(h); } window.addEventListener('resize', set); setTimeout(set, 0); })();
function placeUndo() {
  const u = $('#undoBtn'), d = $('#battleDock'); if (!u) return;
  u.style.bottom = ''; u.style.top = '';
  if (u.hidden || !d || !d.offsetWidth) return;
  const a = u.getBoundingClientRect(), b = d.getBoundingClientRect();
  if (!(a.left < b.right + 8 && a.right > b.left - 8 && a.top < b.bottom + 8 && a.bottom > b.top - 8)) return;
  // Above the battle box if there is room, else below it (a box moved to the top), else at the top of the screen,
  // under the name row: never over the box.
  const head = Math.max(56, ($('header')?.getBoundingClientRect().bottom || 56)) + 8;
  // From the top, in the same screen coordinates the box reports: a bottom worked out from innerHeight lands wrong
  // on phones whose browser bars change the height (iPhone Safari and in-app browsers), over the box.
  if (b.top - a.height - 8 >= head) u.style.top = `${Math.round(b.top - a.height - 8)}px`, u.style.bottom = 'auto';
  else if (b.bottom + a.height + 8 <= innerHeight - 60) u.style.top = `${Math.round(b.bottom + 8)}px`, u.style.bottom = 'auto';
  else u.style.top = `${Math.round(head)}px`, u.style.bottom = 'auto';
}
function renderDock() {
  let el = $('#battleDock');
  const on = !!(state.char && state.lib && inBattle());
  document.body.classList.toggle('in-battle', on);
  if (!on) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'battleDock'; el.className = 'battle-dock'; document.body.appendChild(el);
    // Its height, so toasts sit just above it (bottom right) and never over it.
    if (window.ResizeObserver) new ResizeObserver(() => { placeDock(el); placeUndo(); }).observe(el); }
  el.classList.toggle('min', !!lsGet('dockMin', false));
  el.classList.toggle('tiny', !!lsGet('dockTiny', false));
  el.innerHTML = battleDockHtml();
  requestAnimationFrame(placeUndo);
  const fo = lsGet('dockFold', {});
  el.querySelectorAll('.dk-card').forEach((card) => {
    const k = DOCK_SECS.find(([cls]) => card.classList.contains(cls))?.[1]; if (!k) return;
    const t = card.querySelector('.dk-title'); if (!t) return;
    t.dataset.act = 'dkFold'; t.dataset.k = k; t.setAttribute('role', 'button'); t.tabIndex = 0; t.setAttribute('aria-expanded', String(!fo[k]));
    // A spent part (all used until a rest) starts folded; opening it lasts until the page reloads.
    const spent = card.classList.contains('dk-spent');
    card.classList.toggle('folded', spent ? !state.dkSpentOpen?.has(k) : !!fo[k]);
  });
  const fa = el.querySelector('.dk-fall'); if (fa) { const open = !!el.querySelector('.dk-card:not(.folded)'); fa.textContent = open ? '⊟ Fold all' : '⊞ Unfold all'; fa.title = open ? 'Fold every section' : 'Unfold every section'; }
  placeDock(el);
}
/* ----- Back to top: a ↑ at the bottom-left of whichever block you scrolled (the page on a phone, a column on a
   tablet or computer), once you're a screen or so down. */
function setupToTop() {
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'to-top'; btn.hidden = true; btn.textContent = '↑'; btn.setAttribute('aria-label', 'Back to the top');
  document.body.appendChild(btn);
  let target = null, lastSt = 0, idle = null, hover = false;
  btn.addEventListener('pointerenter', () => { hover = true; clearTimeout(idle); });
  btn.addEventListener('pointerleave', () => { hover = false; idle = setTimeout(() => { btn.hidden = true; }, 2500); });
  // Only while scrolling back up (that's when you want the top), and gone again after a moment, so it doesn't sit
  // over the rows while you read or scroll down.
  const place = (ev) => {
    if (!target) { btn.hidden = true; return; }
    const win = target === window, st = win ? window.scrollY : target.scrollTop;
    const up = st < lastSt - 2, down = st > lastSt + 2; lastSt = st;
    if (st < 400 || (ev?.type === 'scroll' && down)) { btn.hidden = true; return; }
    if (ev?.type === 'scroll' && !up) return;
    clearTimeout(idle); idle = setTimeout(() => { if (!hover) btn.hidden = true; }, 2500);
    const r = win ? { left: 0, bottom: innerHeight } : target.getBoundingClientRect();
    const dock = $('#battleDock'), dt = dock ? dock.getBoundingClientRect().top : innerHeight;
    const floor = Math.min(r.bottom, innerHeight - (window.innerWidth < 900 || win ? 62 : 0), dt);
    btn.style.left = Math.max(8, r.left + 10) + 'px';
    btn.style.top = Math.max(60, floor - 52) + 'px';
    btn.hidden = false;
  };
  document.addEventListener('scroll', (e) => {
    const t = e.target === document || e.target === document.documentElement ? window : e.target;
    if (t !== window && !(t.matches && t.matches('.main > .col'))) return;
    if (t !== target) lastSt = t === window ? window.scrollY : t.scrollTop;
    target = t; place(e);
  }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (!btn.hidden) place(); });
  btn.addEventListener('click', () => { const t = target; btn.hidden = true; if (t) (t === window ? window : t).scrollTo({ top: 0, behavior: 'smooth' }); });
}
/** The battle bar's quick look at a companion, familiar or summon: when it acts (2024 rules, by kind), then its stat block. */
function compTurnNote(v) {
  const k = v.comp.kind, from = fold([v.comp.ref?.feature, v.comp.ref?.entryName, v.comp.spell].filter(Boolean).join(' '));
  if (k === 'familiar') return 'A familiar rolls its own Initiative and acts on its own turn. It can’t attack, but can take other actions; it can deliver your touch spells.';
  if (/primal companion/.test(from)) return 'Primal Companion: it acts during your turn and takes the Dodge action unless you take a Bonus Action to command it to take another action.';
  if (k === 'summon') return 'Summoned by a spell: it usually shares your Initiative count and takes its turn right after yours, obeying your commands. See the spell for the details.';
  return 'How and when it acts is set by the feature or spell it comes from: check that text.';
}
async function compQuickLook(id) {
  const comp = (CL().companions || []).find((x) => x.id === id); if (!comp) return;
  let v; try { v = sbEdited(C.companionView(CL(), LB(), D, comp)); } catch { return; }
  const b = v.block || {}, ac = b.acValue ?? b.ac;
  const stats = [ac != null && ac !== '' ? `<b>AC</b> ${esc(ac)}` : '', v.hpMax != null ? `<b>HP</b> ${v.hp ?? v.hpMax}/${v.hpMax}` : b.hp ? `<b>HP</b> ${esc(b.hp)}` : '', b.speed ? `<b>Speed</b> ${esc(b.speed)}` : ''].filter(Boolean).join(' · ');
  await ask(`${v.name}`, `<p class="small muted">${esc(C.KINDS[comp.kind] || 'Companion')}${comp.spell ? ' · ' + esc(comp.spell) : ''}</p>${stats ? `<p>${stats}</p>` : ''}<p class="small">${esc(compTurnNote(v))}</p>${v.missing ? '<p class="banner">Its stat block isn’t in your library.</p>' : compBlockHtml(v)}`,
    [{ label: 'Open on the SB page', value: 'sb' }, { label: 'Close', value: null, kind: 'primary' }]).then((r) => { if (r === 'sb') { state.tab = 'sb'; render(); } });
}
async function setPlay(patch, keys) {
  const next = JSON.parse(JSON.stringify(CL()));
  next.play = { ...(next.play || {}), ...patch };
  next.stamps = { ...(next.stamps || {}), ...Object.fromEntries(keys.map((k) => [k, new Date().toISOString()])) };
  return apply({ character: next, events: [] });
}
const setTurn = (patch) => setPlay({ turn: patch === null ? {} : { ...(CL().play?.turn || {}), ...patch } }, ['turn']);
/** Next turn (the dock's ⟳ or Quick stats' Turn): turn-long modes off, ticks back, the round on by one. */
async function nextTurn() {
  const keys = A.turnModeKeys(CL());
  const r = P.newTurn(CL(), keys);
  const p = r.character.play = { ...(r.character.play || {}), turn: {} };
  if (p.battle) p.battle = { ...p.battle, round: (p.battle.round || 1) + 1 };
  r.character.stamps = { ...(r.character.stamps || {}), turn: new Date().toISOString(), battle: new Date().toISOString() };
  await apply({ character: r.character, events: [] });
  const ended = r.events[0].ended;
  if (inBattle()) { if (lsGet('dockMin', false) && (RM.remindersAt(CL(), LB(), 'turn').length || RM.remindersAt(CL(), LB(), 'turnEnd').length)) { lsSet('dockMin', false); renderDock(); } if (ended.length) toast(`${ended.length} mode${ended.length > 1 ? 's' : ''} switched off`); return; }
  toast(ended.length ? `New turn: ${ended.length} mode${ended.length > 1 ? 's' : ''} switched off` : 'New turn. No turn-long modes were on.');
}
/** A save that ends a condition at the end of your turn (Hold Person: WIS): set it once, roll it each turn. */
async function condSaveSet(name) {
  const cur = CL().play?.condSaves?.[name] || {};
  const v = await ask(`${name}: end-of-turn save`, `<p class="small muted">Many spells and effects let you repeat the save at the end of each of your turns (Hold Person: Wisdom). Set it here and the battle bar shows a roll for it.</p>
    <div class="row"><label class="grow">Ability <select id="csAb">${ABILITIES.map((a) => `<option ${a === (cur.ab || 'WIS') ? 'selected' : ''}>${a}</option>`).join('')}</select></label><label class="grow">DC <input id="csDc" type="number" inputmode="numeric" value="${cur.dc || ''}" style="width:80px"></label></div>`,
  [...(cur.ab ? [{ label: 'No save', value: 'del', kind: 'danger' }] : []), { label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }]);
  if (!v) return;
  const cs = { ...(CL().play?.condSaves || {}) };
  if (v === 'del') delete cs[name]; else { const dc = +$('#csDc').value; if (!dc) return toast('Add the DC', 'warn'); cs[name] = { ab: $('#csAb').value, dc }; }
  await setPlay({ condSaves: cs }, ['condSaves']);
}
async function condSave(name) {
  const s = CL().play?.condSaves?.[name]; if (!s) return;
  const mark = D.autoAd?.['save:' + s.ab]?.x;
  const r = rollTest(`${s.ab} save vs ${name} (DC ${s.dc})`, D.saves[s.ab].bonus, mark === 'adv' || mark === 'dis' ? mark : null);
  if (mark === 'fail') { toast(`${esc(name)}: you automatically fail ${s.ab} saves`, 'warn'); return; }
  if (r.total >= s.dc && await ask(`Saved: ${r.total} vs DC ${s.dc}`, `<p>End <b>${esc(name)}</b>?</p>`, [{ label: 'Keep it', value: false }, { label: `End ${esc(name)}`, value: true, kind: 'primary' }])) {
    const cs = { ...(CL().play?.condSaves || {}) }; delete cs[name];
    const res = P.toggleCondition(CL(), name);
    res.character.play.condSaves = cs; res.character.stamps = { ...(res.character.stamps || {}), condSaves: new Date().toISOString() };
    await apply(res);
  }
}

/* ----- reminders (lib/reminders.js): yours, and the spell you concentrate on's own ----- */
const remChip = (r, withLink = true) => `<button type="button" class="rem${r.auto ? ' auto' : ''}" data-act="remEdit" data-id="${esc(r.id || '')}" data-link="${esc(r.link || '')}" data-text="${esc(r.auto ? r.text : '')}" data-when="${esc(r.when)}" title="${esc(r.auto ? `${r.full || r.text}\n\nFrom the spell you concentrate on (gone when it ends). Tap to keep or change it.` : 'Tap to change or delete')}"><span class="rw">🔔 ${esc(r.when === 'always' ? (r.auto ? 'While it lasts' : 'All battle') : RM.whenLabel(r.when))}</span>${withLink && r.link ? `<b>${esc(r.link)}:</b> ` : ''}${esc(r.text)}</button>`;
/** In a spell's, feature's or item's panel: its reminders and 🔔 Remind me. */
function remindBlock(name) {
  if (!CL() || !name) return '';
  const list = RM.activeReminders(CL(), LB()).filter((r) => fold(r.link || '') === fold(name));
  return `<div class="ov-rem">${list.map((r) => remChip(r, false)).join('')}<button type="button" class="ov-btn" data-act="remAdd" data-link="${esc(name)}">🔔 Remind me</button></div>`;
}
/** The text a reminder's link points at (spell, feature, item), for suggestions. */
function linkText(link) {
  if (!link) return '';
  const lib = LB(), e = lib?.find?.('spell', link) || lib?.all().find((x) => fold(x.name) === fold(link));
  return e?.text || '';
}
async function reminderDialog({ id = '', link = '', text = '', when = '' } = {}) {
  const own = id ? (CL().reminders || []).find((r) => r.id === id) : null;
  const r = own || { text, when: when || 'turn', link, until: '' };
  const conc = !!LB()?.find?.('spell', r.link || '') && /concentration/i.test(LB().find('spell', r.link).fields?.Duration || '');
  const hints = RM.hintsFrom(linkText(r.link));
  const v = await ask(own ? 'Change reminder' : '🔔 New reminder', `${r.link ? `<p class="small">About <b>${esc(r.link)}</b></p>` : ''}
    ${hints.length ? `<p class="small muted">From its text: tap one to use it, then change it as you like.</p><div class="rem-hints">${hints.map((h, i) => `<button type="button" class="rem auto" data-hint="${i}" title="${esc(h.full || h.text)}"><span class="rw">${esc(RM.whenLabel(h.when))}</span>${esc(h.text)}</button>`).join('')}</div>` : ''}
    <label>Remind me to <textarea id="rmText" rows="3" placeholder="e.g. Roll a DEX save · Bonus Action: move the sphere · Drop the Hunter’s Mark on a new target">${esc(r.text || '')}</textarea></label>
    <label>When <select id="rmWhen">${RM.WHEN.map(([k, l]) => `<option value="${k}" ${k === r.when ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Keep it <select id="rmUntil">${RM.UNTIL.filter(([k]) => k !== 'conc' || conc).map(([k, l]) => `<option value="${k}" ${k === (r.until || (conc && !own ? 'conc' : '')) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <p class="small muted">Turn and battle ones show only in a battle, on the battle bar. "When I cast it" comes up when you cast ${r.link ? esc(r.link) : 'the spell'}. Damage and 0 HP ones pop up when it happens (from the HP buttons); death-save ones sit on the death saves card. For rests, use your rest notes.</p>`,
  [...(own ? [{ label: 'Delete', value: 'del', kind: 'danger' }] : []), { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }],
  { onBody: (ev) => { const b = ev.target.closest('[data-hint]'); if (!b) return; const h = hints[+b.dataset.hint]; $('#rmText').value = h.text; $('#rmWhen').value = h.when; } });
  if (v === 'del') { await apply(RM.removeReminder(CL(), id)); toast('Reminder deleted'); return; }
  if (v !== 'save') return;
  const t = $('#rmText').value.trim();
  if (!t) return toast('A reminder needs some words', 'warn');
  const data = { text: t, when: $('#rmWhen').value, link: r.link, until: $('#rmUntil').value };
  await apply(own ? RM.updateReminder(CL(), id, data) : RM.addReminder(CL(), data));
  toast(`🔔 ${esc(RM.whenLabel(data.when))}: ${esc(t)}`, '', 3500, true);
}
/** Damage, then what you asked to be reminded of when hit (while still standing: dropping to 0 has its own). */
async function takeDamage(n, { type = '', raw = n, steps = [] } = {}) {
  const was = P.currentHp(CL(), D);
  if (type && steps.length) toast(`${raw} ${type} → ${n}: ${steps.join(' · ')}`, n < raw ? 'ok' : 'warn', 6000);
  if (!n) return;   // Immune: nothing taken (and nothing to save against)
  await apply(P.damage(CL(), LB(), n));
  if (was > 0 && P.currentHp(CL(), derive(CL(), LB())) > 0) remindNow(`Took ${n} damage`, RM.remindersAt(CL(), LB(), 'hurt'));
}
/** A moment's reminders as a toast ("Start of your turn: …"). */
function remindNow(title, list, ms = 9000) {
  if (!list.length) return;
  toast(`<b>🔔 ${esc(title)}</b><ul class="rem-toast">${list.map((r) => `<li>${r.link ? `<b>${esc(r.link)}:</b> ` : ''}${esc(r.text)}</li>`).join('')}</ul>`, 'rem', ms, true);
}
/** As your database shows it: a quiet box, "At Higher Levels." then the text. */
const higherLevelsHtml = (s, text) => text ? `<div class="ov-hl2"><i>${s.level === 0 ? 'Cantrip Upgrade' : 'At Higher Levels'}.</i> ${inlineFmt(text, descCtx())}</div>` : '';
/* A spell's area (2024 shapes), as a small symbol and size: rows show "◯ 20 ft", the panel the full words. */
// Area icons: outline and soft fill, with a dot at the point of origin (where the area starts), so each shape reads at phone size.
const AREA_SVG = {
  Sphere: '<circle cx="12" cy="12" r="10" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="1.8"/><ellipse cx="12" cy="12" rx="10" ry="3.6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-opacity=".55"/><path d="M12 12H22" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 1.5"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>',
  Cube: '<path d="M12 2.5 21 7v10l-9 4.5L3 17V7z" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3 7l9 4.5L21 7M12 11.5v10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 11.5 21 7v10l-9 4.5z" fill="currentColor" fill-opacity=".35"/><circle cx="7.5" cy="14.2" r="2" fill="currentColor"/>',
  Cone: '<path d="M2.5 12 20 4.2v15.6z" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><ellipse cx="20" cy="12" rx="2.3" ry="7.8" fill="currentColor" fill-opacity=".45" stroke="currentColor" stroke-width="1.4"/><circle cx="3.2" cy="12" r="2.2" fill="currentColor"/>',
  Cylinder: '<path d="M4 6v12c0 1.9 3.6 3.4 8 3.4s8-1.5 8-3.4V6" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="1.8"/><ellipse cx="12" cy="6" rx="8" ry="3.4" fill="currentColor" fill-opacity=".45" stroke="currentColor" stroke-width="1.8"/><path d="M4 18c0-1.9 3.6-3.4 8-3.4s8 1.5 8 3.4" fill="none" stroke="currentColor" stroke-width="1.1" stroke-opacity=".5" stroke-dasharray="2 1.5"/><circle cx="12" cy="18" r="2" fill="currentColor"/>',
  Line: '<rect x="4" y="9" width="15" height="6" rx="1" fill="currentColor" fill-opacity=".3" stroke="currentColor" stroke-width="1.8"/><path d="M18.5 6.5 23 12l-4.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="3.2" cy="12" r="2.2" fill="currentColor"/>',
  Emanation: '<circle cx="12" cy="12" r="10.2" fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2"/><circle cx="12" cy="12" r="6.6" fill="currentColor" fill-opacity=".2" stroke="currentColor" stroke-width="1.3" stroke-opacity=".7"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/>',
  Wall: '<rect x="2" y="6" width="20" height="12" rx="1" fill="currentColor" fill-opacity=".25" stroke="currentColor" stroke-width="1.8"/><path d="M2 12h20M8 6v6M16 6v6M12 12v6M5 12v6M19 12v6" stroke="currentColor" stroke-width="1.3" stroke-opacity=".75"/>',
};
const areaIcon = (shape) => `<svg class="area-ic" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">${AREA_SVG[shape] || ''}</svg>`;
const areaHtml = (a, full = false) => a ? `<span class="area${full ? ' full' : ''}" title="${esc(a.label)}">${areaIcon(a.shape)}${esc(full ? a.label : a.short)}</span>` : '';
/** As your database's spell page: "3rd-Level Evocation" / "Evocation Cantrip", then the book. */
const spellMeta = (school, lv) => (lv === 0 ? `${school || ''} Cantrip`.trim() : `${ordinal(lv)}-Level${school ? ' ' + school : ''}`);
/** Its four boxes: Casting Time, Range / Area, Components, Duration. */
/** The look of the boxes at the top of side panels: 'cards' (boxed) or 'plain' (a grid of labels between two lines). */
const ovPlain = () => lsGet('ovStyle', 'cards') === 'plain';
/** Tapping a number rolls it (to hit, damage, a save, a skill…): on unless the player turns it off. */
const tapRoll = () => lsGet('tapRoll', true) !== false;
const TAP_ROLL = new Set(['aHit', 'aDmg', 'spDmg', 'spellAtk', 'atkRoll', 'dmgRoll', 'check', 'save', 'skill', 'rollInit', 'cRoll']);
/** Plain: Level, Casting Time, Range / Area, Components, Duration, School, Attack / Save, Damage / Effect, with our own numbers. */
const spellPlain = (f, text, x = {}) => { const card = (k, v) => v ? `<div class="ov-card"><div class="k">${k}</div><div class="v">${v}</div></div>` : ''; const a = A.spellArea(text, f);
  const lv = x.level ?? (parseInt(f.Level, 10) || 0);
  return `<div class="ov-cards">${card('Level', lv ? ordinal(lv) : 'Cantrip')}${card('Casting Time', esc(f['Casting Time'] || '–'))}${card('Range / Area', esc(f.Range || '–') + (a ? `<div>${areaHtml(a, true)}</div>` : ''))}${card('Components', esc(f.Components || '–'))}${card('Duration', esc(f.Duration || '–'))}${card('School', esc(f.School || f.school || '–'))}${x.hit ? card('Attack / Save', x.hit) : ''}${x.effect ? card('Damage / Effect', x.effect) : ''}</div>`; };
const spellCards = (f, text, more = '') => { const card = (k, v) => v ? `<div class="ov-card"><div class="k">${k}</div><div class="v">${v}</div></div>` : ''; const a = A.spellArea(text, f);
  return `<div class="ov-cards">${card('Casting Time', esc(f['Casting Time'] || '–'))}${card('Range / Area', esc(f.Range || '–') + (a ? `<div>${areaHtml(a, true)}</div>` : ''))}${card('Components', esc(f.Components || '–'))}${card('Duration', esc(f.Duration || '–'))}${more}</div>`; };
const rangeShort = (r) => String(r || '').replace(/\s*\(([^)]+)\)/, ', $1').replace(/(\d) feet\b/g, '$1 ft');
/** A spell, as the old sheet's spell panel. */
function spellDetail(i) {
  const c = CL(), s = characterSpells(c, LB()).find((x) => x.index === i);
  if (!s) return null;
  const e = s.entry || {}, f = e.fields || {}, cast = castForSpell(s.cls || s.from), hit = A.spellHit(e, cast, formulaVars());
  const r = (state.actRows && state.actRows.length ? state.actRows : A.actionRows(c, LB(), D)).find((x) => x.kind === 'spell' && x.spellIndex === i);
  const slots = castsWithSlots(c, D, s);
  // Save DC and Spell Atk sit with the other boxes (side by side, not a row each).
  const more = [hit?.save ? `<div class="ov-card dc"><div class="k">Save DC</div><div class="v">${hit.dc ?? ''} ${esc(hit.save)}</div></div>` : '',
    hit?.attack != null ? `<button type="button" class="ov-card atk" data-act="spellAtk" data-v="${hit.attack}" data-cls="${esc(cast?.cls || '')}" title="Roll a spell attack"><div class="k">Spell Atk</div><div class="v">${sign(hit.attack)} <span class="roll-ic">🎲</span></div></button>` : ''].join('');
  const top = '';
  const hitTxt = !hit ? '' : hit.attack != null ? `${sign(hit.attack)} to hit` : `DC ${hit.dc ?? '?'} ${esc(hit.save)}`;
  // Save DC / Spell Atk are in the boxes above, so no Hit / DC box repeating them.
  const plain = ovPlain();
  const plainHit = !hit ? '' : hit.attack != null ? `<button type="button" class="ov-roll" data-act="spellAtk" data-v="${hit.attack}" data-cls="${esc(cast?.cls || '')}" title="Roll a spell attack">${sign(hit.attack)} to hit</button>` : hit.save ? `DC ${hit.dc ?? '?'} ${esc(hit.save)} Save` : '';
  const chips = plain ? '' : [!more && hitTxt ? ovChip('Hit / DC', hitTxt, 'half') : '', r && r.effects.length ? ovChip('Effect', effectChip(r, hit), 'half') : ''].join('');
  const icons = (s.concentration ? `<span class="ov-ic ov-ici" title="Concentration">${ico('x:conc')}</span>` : '') + (s.ritual ? `<span class="ov-ic ov-ici" title="Ritual">${ico('x:ritual')}</span>` : '');
  const tags = [s.always ? 'Always prepared' : s.level > 0 && !s.prepared && slots ? 'Not prepared' : '', s.single ? `${perRest(s.single)}${usesN(s.single) ? ' ·' + usesN(s.single) + ' left' : s.single.used ? ' · used' : ''}` : '', s.free ? `Free cast${usesN(s.free) ? ' ·' + usesN(s.free) + ' left' : s.free.used ? ' · Used' : ''}` : '', s.from ? s.from : ''].filter(Boolean);
  const extra = higherLevelsHtml(s, f['At Higher Levels'])
    + (tags.length ? `<div class="ov-tags">${tags.map((t) => `<span class="ov-ptag${/^(Free cast|Once per)/.test(t) ? ' free' : ''}">${esc(t)}</span>`).join('')}</div>` : '')
    + (!slots && s.level > 0 ? `<p class="small muted">Cast from ${esc(s.from || 'its item')}${s.single ? `, once per ${s.single.reset === 'short' ? 'Short' : 'Long'} Rest` : ''}: not with spell slots.</p>` : '');
  const swapList = featSpellList(s);
  // Cast from here: the same as the row's Cast (slot chooser, concentration, reminders), without going back to the page.
  const once = s.single || (!slots && s.free) ? (s.single || s.free) : null, spent = once && once.used;
  const castBtn = `<button type="button" class="ov-cast primary" data-act="cast" data-i="${s.index}" ${spent ? 'disabled' : ''}>${spent ? 'Used: back on a rest' : `✦ Cast ${esc(s.name)}`}${!spent && s.level > 0 && slots ? ` <span class="small">(level ${s.level}+ slot)</span>` : ''}</button>`;
  const pins = r ? starQuickBtns(r) + pinBtn(bKey(r)) : '';
  const buttons = `<button class="ov-btn" data-act="spOwn" data-i="${s.index}" title="Put right what the sheet read wrong: attack or save, damage, range">✎ Adjust numbers</button>${swapList ? `<button class="ov-btn swap" data-act="spSwap" data-i="${s.index}" title="Replace with another ${esc(swapList)} ${s.level ? `level ${s.level} spell` : 'cantrip'}">⇄ Swap for another ${esc(swapList)} ${s.level ? 'spell' : 'cantrip'}</button>` : ''}<button class="ov-btn" data-act="spEdit" data-i="${s.index}">✎ Edit Spell</button>${r ? `<button class="ov-btn" data-act="aEdit" data-key="${esc(r.key)}" title="Its row on Actions: group, hide, numbers">✎ Edit row</button>` : ''}${r ? `<button class="ov-btn mode" data-act="aModeSetup" data-key="${esc(r.key)}">⚡ ${r.mode ? 'Edit Mode' : 'Set up as Mode'}</button>` : ''}`;
  return { label: 'Spell', title: s.name, html: ovHtml({ label: 'Spell', name: s.name, icons, meta: spellMeta(f.School || f.school, s.level), metaSrc: e.source, cards: plain ? spellPlain(f, e.text, { level: s.level, hit: plainHit, effect: r && r.effects.length ? effectChip(r, null) : '' }) : spellCards(f, e.text, more), top, chips, use: castBtn, notesKey: 'sp:' + fold(s.name),
    desc: e.text ? renderDesc(e.text, descCtx()) : (s.notes ? renderDesc(s.notes, descCtx()) : '<p class="muted">Not in your database.</p>'), extra, pins, buttons }) };
}
/** The list a feat's spell may be swapped within ("Spell Change", Magic Initiate): null if it isn't a feat's spell. */
function featSpellList(s) {
  const c = CL(), from = fold(s.from || '').trim();
  if (!from || s.auto) return null;
  const base = (n) => fold(String(n).replace(/\s*\([^)]*\)\s*$/, '')).trim();
  // This copy of the feat by its own name ("Magic Initiate (Druid)"); older characters list spells under the bare name.
  const f = (c.feats || []).find((x) => fold(x.name).trim() === from) || (c.feats || []).find((x) => base(x.name) === from);
  if (!f) return null;
  return c.featLists?.[f.name] || c.featLists?.[s.from] || (/\(([A-Z][a-z]+)\)\s*$/.exec(f.name) || [])[1] || guessFeatList(c, f.name);
}
/** An older character's Magic Initiate has no list saved: the one list (Cleric, Druid or Wizard) all its spells are on. */
function guessFeatList(c, feat) {
  if (!/^magic initiate$/.test(L.featKey(feat)) || !LB()) return null;
  const mine = (c.spells || []).filter((s) => fold(s.from || '').trim() === fold(feat).trim()).map((s) => fold(s.name));
  if (!mine.length) return null;
  const key = feat + '|' + mine.join(',');
  if (guessFeatList.memo?.lib === LB() && guessFeatList.memo.has(key)) return guessFeatList.memo.get(key);
  if (guessFeatList.memo?.lib !== LB()) { guessFeatList.memo = new Map(); guessFeatList.memo.lib = LB(); }
  const fits = ['Cleric', 'Druid', 'Wizard'].filter((L0) => { const on = new Set(classList(LB(), L0, 9).map((e) => fold(e.name))); return mine.every((n) => on.has(n)); });
  const out = fits.length === 1 ? fits[0] : null;
  guessFeatList.memo.set(key, out);
  return out;
}
async function swapFeatSpellDialog(i) {
  const c = CL(), s = characterSpells(c, LB()).find((x) => x.index === i);
  const list = s && featSpellList(s);
  if (!list) return;
  // The feat's Spell Change: one of its spells when you gain a level (any class).
  if (P.swapWarning(c, s.from, 'oneLevel', D.totalLevel) && !(await ask('Swap a spell?', `<p>${esc(s.from)} lets you replace one of its spells when you gain a level, and you've already swapped one at level ${D.totalLevel}.</p><p class="small muted">Your DM may allow it.</p>`, [{ label: 'Cancel', value: false }, { label: 'Swap anyway', value: true, kind: 'danger' }]))) return;
  const have = new Set((c.spells || []).map((x) => fold(x.name)));
  const opts = classList(LB(), list, 9).filter((e) => P.spellLevel(e) === s.level && !have.has(fold(e.name))).sort((a, b) => a.name.localeCompare(b.name));
  const v = await ask(`Swap ${s.name}`, `<p>${esc(s.from)}: replace <b>${esc(s.name)}</b> with another ${esc(list)} ${s.level ? `level ${s.level} spell` : 'cantrip'}.</p>
    <div class="choice">${opts.map((e) => `<details class="opt"><summary><span><b>${esc(e.name)}</b> <span class="muted small">${esc([e.fields?.School, e.fields?.['Casting Time']].filter(Boolean).join(' · '))}</span></span><span class="info" aria-hidden="true">i</span></summary><div class="txt rt">${renderDesc(e.text || '')}</div><button type="button" class="primary" data-swap="${esc(e.name)}">Take ${esc(e.name)} instead</button></details>`).join('') || '<p class="muted">No other spells of that level on the list.</p>'}</div>`,
  [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-swap]'); if (b) finish(b.dataset.swap); } });
  if (!v) return;
  const old = s.name;
  const r = editSpell(i, (x) => { x.name = v; if (x.free) x.free.used = false; delete x.data; });
  r.character = P.recordSwap(r.character, s.from, D.totalLevel);
  await apply(r, { snapshot: `Before swapping ${old}` });
  state.side = null; renderSide();
  toast(`${esc(old)} → ${esc(v)}`, '', 4000, true);
}
/** The tracker that counts a feature, if any (by its link or its name). */
const cleanName = (n) => fold(String(n || '').replace(/\s*\((?:!|\d+\+?|[^)]*uses?[^)]*)\)\s*$/i, '').replace(/\s+charges?$/i, '').trim());
function trackerFor(name) {
  const w = cleanName(name);
  return D.trackers.find((t) => t.active && (cleanName(t.link) === w || cleanName(t.label) === w)) || null;
}
/** A use count, short, as uses LEFT (like a spell's "Free 2/3"): "U: 1/1" for uses, "C: 4/4" for charges, else the unit's first letter ("P: 4/6"). */
const usedShort = (word, used, max) => { const w = String(word || 'Uses').trim(); const L = /^uses?$/i.test(w) ? 'U' : /^charges?$/i.test(w) ? 'C' : (w[0] || 'U').toUpperCase(); return `${L}: ${Math.max(0, max - used)}/${max}`; };
/** A tracker's label without the thing's own name, which the row already shows: "Mac-Fuirmidh Cittern Charges" → "Charges". */
const usesWord = (label, name) => {
  let t = String(label || '');
  const n = String(name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (n && fold(t).startsWith(fold(n))) t = t.slice(n.length);
  t = t.replace(/^\s*[-–:·]?\s*/, '').replace(/^\([^)]*\)\s*/, '').trim();
  return t || 'Uses';
};
const useBtn = (t) => t && t.type !== 'ward' ? `<button class="ov-use" data-act="tUse" data-key="${esc(t.key)}" data-d="1" ${t.left ? '' : 'disabled'}>◈ Use ${esc(tkFull(t))} (${esc(usedShort(/charges$/i.test(t.label || '') ? 'Charges' : 'Uses', t.used, t.max))})</button>` : '';
function detailContent(s) {
  if (!s) return null;
  if (s.kind === 'details' && /^sp:/.test(s.id)) return spellDetail(+s.id.slice(3));
  if (s.kind === 'details') {
    const d = document.querySelector(`#main .c-main [data-side="${CSS.escape(s.id)}"]`);
    if (!d) return null;
    d.classList.add('side-sel');
    const sum = d.querySelector('summary');
    let title = (sum.querySelector('.nm .n, .nm b') || sum.childNodes[0] || sum).textContent.trim();
    if (/^ft:/.test(s.id)) {
      const src = s.id.slice(3, s.id.lastIndexOf(':' + title)) || s.id.slice(3).split(':')[0];
      const text = d.querySelector('.txt')?.textContent || '';
      const rm = d.querySelector('[data-act="ftRemove"]');
      const op = d.querySelector('[data-act="ftOpt"]');
      // Core Traits picks (Skills, Musical Instruments…) and Change Expertise: changeable from here too.
      const ct = d.querySelector('.ct-picks'), ex = d.querySelector('[data-act="exChange"]');
      const rows = state.actRows && state.actRows.length ? state.actRows : A.actionRows(CL(), LB(), D);
      const r = rows.find((x) => x.kind !== 'spell' && cleanName(x.name) === cleanName(title));
      const t = r?.tracker || trackerFor(title);
      const grp = r ? A.GROUPS.find(([g]) => g === r.group)?.[1] : null;
      return { label: 'Feature', title, html: ovHtml({ label: grp && r.group !== 'other' && r.group !== 'additional' ? grp : 'Feature', name: title, use: useBtn(t), tag: 'Feature', src: src.replace(/\s+\d+$/, ''), notesKey: s.id, desc: renderDesc(text, { ...descCtx(), chosen: (d.dataset.chosen || '').split('|').filter(Boolean) }) || '<p class="muted">No description.</p>', descFold: true,
        pins: r ? starQuickBtns(r) + pinBtn(bKey(r)) : '', buttons: (r ? `<button class="ov-btn" data-act="aEdit" data-key="${esc(r.key)}">✎ Edit</button><button class="ov-btn mode" data-act="aModeSetup" data-key="${esc(r.key)}">⚡ ${r.mode ? 'Edit Mode' : 'Set up as Mode'}</button>` : '')
          + (op ? `<button class="ov-btn${op.classList.contains('primary') ? ' primary' : ''}" data-act="ftOpt" data-f="${esc(op.dataset.f)}" data-t="${esc(op.dataset.t)}" data-cls="${esc(op.dataset.cls)}">${esc(op.textContent)}</button>` : '')
          + (rm ? `<button class="ov-btn danger" data-act="ftRemove" data-name="${esc(rm.dataset.name)}">✕ Remove feat</button>` : '')
          + (ex ? `<button class="ov-btn" data-act="exChange" data-i="${esc(ex.dataset.i)}">${ex.innerHTML}</button>` : '')
          + (ct ? `<div class="ct-side">${ct.outerHTML}</div>` : '') }) };
    }
    const sub = sum.querySelector('.src, .sub, .lv');
    const inv = /^it:/.test(s.id) ? (CL().inventory || []).find((x) => x.id === s.id.slice(3)) : null;
    if (inv) {
      title = inv.name;   // its own name, not the row's ▲ and ⚠ marks
      const ii = itemInfo(inv), btns = d.querySelector('.body .row'), flagBox = d.querySelector('.it-flags');
      return { label: 'Item', title, html: (flagBox ? flagBox.outerHTML : '') + ovHtml({ label: 'Item', name: title, meta: ii.meta, metaSrc: ii.src, chips: ii.chips, tag: ii.tag, notesKey: s.id,
        desc: [ii.text ? renderDesc(ii.text, descCtx()) : '', ii.notes ? `<div class="ov-own"><div class="ov-lab">Your notes</div>${renderDesc(ii.notes, descCtx())}</div>` : ''].join('') || '<p class="muted">No description in your database for this item. ✎ Edit to add your own.</p>', descFold: true }) + (btns ? `<div class="ov-cloned">${btns.outerHTML}</div>` : '') };
    }
    return { label: /^it:/.test(s.id) ? 'Item' : 'Feature', title,
      html: ovHtml({ label: /^it:/.test(s.id) ? 'Item' : 'Feature', name: title, meta: sub ? sub.textContent.trim() : '', notesKey: s.id }) + `<div class="ov-cloned">${[...d.children].filter((x) => x.tagName !== 'SUMMARY').map((x) => x.outerHTML).join('')}</div>` };
  }
  if (s.kind === 'lib') {
    const e = LB()?.byId(s.id); if (!e) return null;
    const keys = Object.keys(e.fields || {}).filter((k) => e.fields[k]);
    const facts = keys.length ? `<dl class="kv ov-kv">${keys.map((k) => `<dt>${esc(k)}</dt><dd>${esc(e.fields[k])}</dd>`).join('')}</dl>` : '';
    const secs = (e.sections || []).map((x) => `${x.heading ? `<h4>${esc(x.heading)}</h4>` : ''}${(x.items || []).map((i) => `<p><b>${esc(i.name)}${i.level ? ` (level ${i.level})` : ''}.</b> ${esc(i.text || '')}</p>`).join('')}`).join('');
    if (e.type === 'spell') {
      // A spell from the database (Show all, search): the same boxes as a spell on the sheet.
      const f = e.fields || {}, lv = parseInt(f.Level, 10) || 0;
      const chips = '';
      const icons = (/concentration/i.test(f.Duration || '') ? `<span class="ov-ic ov-ici" title="Concentration">${ico('x:conc')}</span>` : '') + (/ritual|^yes$/i.test(`${f['Casting Time'] || ''} ${f.Ritual || ''}`) ? `<span class="ov-ic ov-ici" title="Ritual">${ico('x:ritual')}</span>` : '');
      const extra = higherLevelsHtml({ level: lv }, f['At Higher Levels']);
      // On one of your class lists and not on your sheet: take it, or swap it in (the same as + / ⇄ in Show all).
      let use = '';
      if (CL() && D?.casting?.length) {
        const a = classPool(characterSpells(CL(), LB()), prepLimits(D), fold(e.name)).find((x) => fold(x.e.name) === fold(e.name));
        if (a) use = `<button type="button" class="ov-cast primary" data-act="spLearn" data-cls="${esc((a.all || [a]).map((o) => o.cls).join('|'))}" data-id="${esc(a.e.id)}">${a.full ? `⇄ Swap in for one of your ${esc(a.cls)} ${a.lv ? 'spells' : 'cantrips'}` : `+ Add to your ${esc(a.cls)} ${a.lv ? 'spells (prepared)' : 'cantrips'}`}</button>`;
      }
      return { label: 'Spell', title: e.name, html: ovHtml({ label: 'Spell', name: e.name, icons, meta: spellMeta(f.School, lv), metaSrc: e.source, cards: ovPlain() ? spellPlain(f, e.text, { level: lv }) : spellCards(f, e.text), chips, use, notesKey: 'lib:' + e.id,
        desc: e.text ? renderDesc(e.text, descCtx()) : '<p class="muted">No text.</p>', extra }) };
    }
    // An item: straight into your inventory or the party's, from here.
    const use = e.type === 'item' ? `<div class="ov-userow ov-add">${CL() ? `<button type="button" class="ov-cast primary" data-act="sAdd" data-id="${esc(e.id)}">+ Add to my inventory</button>` : ''}<button type="button" class="ov-cast" data-act="partyAddLib" data-id="${esc(e.id)}">+ Add to party inventory</button></div>` : '';
    return { label: cap1(e.type), title: e.name, html: ovHtml({ label: cap1(e.type), name: e.name, tag: cap1(e.type), src: e.source || '', notesKey: 'lib:' + e.id, use,
      desc: facts + (e.text ? renderDesc(e.text, descCtx()) : '') + secs || '<p class="muted">No text.</p>' }) };
  }
  if (s.kind === 'tracker') {
    const t = D.trackers.find((x) => x.key === s.key);
    if (!t) return null;
    const pips = t.type === 'dice' || t.type === 'ward' ? `<span class="ov-special">${specialCtl(t)}</span>` : t.type === 'pool' || t.max > 12 ? '' : `<span class="tk-pips">${Array.from({ length: t.max }, (_, k) => `<button class="tk-pip" data-act="tpip" data-key="${esc(t.key)}" data-i="${k}" aria-pressed="${k >= t.max - t.used}"></button>`).join('')}</span>`;
    const info = trackerInfo(t);
    return { label: 'Tracker', title: tkFull(t), html: ovHtml({ label: 'Tracker', name: tkFull(t), use: `<div class="ov-userow">${t.type === 'dice' || t.type === 'ward' ? '' : useBtn(t)}${pips}</div>${tkActsHtml(t, tkUsedBy(t))}`, tag: info.from ? 'Feature' : 'Tracker', src: info.from, notesKey: 'tk:' + t.key,
      extra: `<p class="small muted ov-tkline">${info.line}</p>`, desc: info.text ? renderDesc(info.text, descCtx()) : '<p class="muted">No description found for this tracker. Its name doesn’t match a feature, feat or item in your database: ✎ Edit and set its Details link.</p>', descFold: true,
      buttons: `<button class="ov-btn" data-act="tEdit" data-key="${esc(t.key)}">✎ Edit Tracker</button>` }) };
  }
  if (s.kind === 'action') {
    const r = (state.actRows || A.actionRows(state.char, state.lib, D)).find((x) => x.key === s.key);
    if (!r) return null;
    if (r.kind === 'spell') return spellDetail(r.spellIndex);
    const grp = A.GROUPS.find(([g]) => g === r.group)?.[1] || 'Action';
    const hitTxt = !r.hit ? '' : r.hit.attack != null ? `<button class="ov-roll" data-act="aHit" data-key="${esc(r.key)}">${sign(r.hit.attack)}</button>` : r.hit.save ? `DC ${r.hit.dc ?? '?'} ${esc(r.hit.save)}` : esc(r.hit.text || '');
    const chips = [ovChip('Range', esc(r.range || '')), hitTxt ? ovChip('Hit / DC', hitTxt, 'half') : '', r.effects.length ? ovChip('Effect', effectChip(r, r.hit), 'half') : ''].join('');
    // A weapon or item: its own description from the database (or the player's notes), then the weapon's properties.
    const inv = (CL().inventory || []).find((x) => x.id === (r.itemId || r.attackKey));
    const ii = inv ? itemInfo(inv) : null;
    const desc = [ii?.text ? renderDesc(ii.text, descCtx()) : '', ii?.notes ? `<div class="ov-own"><div class="ov-lab">Your notes</div>${renderDesc(ii.notes, descCtx())}</div>` : '', r.text && r.kind === 'weapon' ? `<div class="ov-props"><div class="ov-lab">Weapon</div>${renderDesc(r.text, descCtx())}</div>` : !ii?.text && r.text ? renderDesc(r.text, descCtx()) : ''].join('');
    return { label: grp, title: r.name, html: ovHtml({ label: grp, name: r.name, meta: ii?.meta || '', metaSrc: ii?.src, use: useBtn(r.tracker), chips, tag: { weapon: 'Weapon', item: 'Item', feature: 'Feature', custom: 'Custom' }[r.kind] || cap1(r.kind || ''), src: r.from || '', notesKey: 'act:' + r.key,
      desc: desc || (r.custom ? '<p class="muted">Your own action: add a description with ✎ Edit below (Notes), or in My notes above.</p>' : '<p class="muted">No description in your database for this. Add your own in the notes above, or with ✎ Edit on the Items page.</p>'), descFold: true, extra: (inv && r.kind === 'weapon' ? weaponTogglesHtml(inv) : '') + (r.mode ? `<div class="banner">Mode: ${esc(modeSummary(r.mode))}</div>` : ''),
      pins: starQuickBtns(r) + pinBtn(bKey(r)), buttons: `<button class="ov-btn" data-act="aEdit" data-key="${esc(r.key)}">✎ Edit</button><button class="ov-btn mode" data-act="aModeSetup" data-key="${esc(r.key)}">⚡ ${r.mode ? 'Edit Mode' : 'Set up as Mode'}</button>${r.mode ? `<button class="ov-btn" data-act="aMode" data-key="${esc(r.key)}">${r.modeOn ? 'Switch mode off' : 'Switch mode on'}</button>` : ''}` }) };
  }
  return null;
}
/** How many kinds of weapon the character's classes give Weapon Mastery with (the class table's column, or the
    feature's own words, "two kinds of weapons"); 0 when no class gives it. */
function masteryAllowance() {
  let n = 0;
  for (const cols of Object.values(D.columns || {})) for (const [h, v] of Object.entries(cols || {})) if (/mastery/i.test(h)) n += parseInt(v, 10) || 0;
  if (n) return n;
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  for (const f of (D.features || []).filter((x) => /^weapon mastery$/i.test(String(x.name || '').trim()))) {
    const m = /\b(one|two|three|four|five|six|\d+) kinds? of\b/i.exec(f.text || '');
    n += m ? (words[m[1].toLowerCase()] || +m[1]) : 2;
  }
  return n;
}
/** Proficiency and Weapon Mastery for one weapon: worked out from your proficiencies and Weapon Mastery picks,
    or set by hand (a DM ruling, a feat or feature the sheet doesn't read). */
function weaponTogglesHtml(inv) {
  const a = D.attacks.find((x) => x.key === inv.id);
  const rec = Q.resolveItem(LB(), Q.equipmentTables(LB()), inv).rec;
  const prop = rec?.mastery || '';
  const prof = a ? a.proficient : false, mast = !!(a && a.mastery);
  const how = (v) => (v === true || v === false ? 'set by you' : 'from your sheet');
  return `<div class="wp-tog">${a?.gripChoice ? `<span class="seg grip-seg"><button type="button" data-act="wpGrip" data-id="${esc(inv.id)}" data-g="one" aria-pressed="${a.grip === 'one'}">One hand <span class="muted small">${esc(a.oneHand)}</span></button><button type="button" data-act="wpGrip" data-id="${esc(inv.id)}" data-g="two" aria-pressed="${a.grip === 'two'}">Two hands <span class="muted small">${esc(a.twoHand)}</span></button></span>` : ''}
    <button class="wp-b${prof ? ' on' : ''}" data-act="wpProf" data-id="${esc(inv.id)}" aria-pressed="${prof}" title="Tap to change">${prof ? '✓' : '✗'} Proficient <span class="small muted">(${how(inv.proficient)})</span></button>
    ${prop && !mast && !masteryAllowance() ? `<span class="small muted">Mastery: ${esc(prop)} (your class doesn’t give Weapon Mastery)</span>` : prop ? `<button class="wp-b${mast ? ' on' : ''}" data-act="wpMast" data-id="${esc(inv.id)}" aria-pressed="${mast}" title="Tap to change">${mast ? '✓' : '✗'} Mastery: ${esc(prop)} <span class="small muted">(${how(inv.mastery)})</span></button>` : '<span class="small muted">This weapon has no mastery property.</span>'}
    ${inv.proficient != null || inv.mastery != null ? `<button class="wp-b ghost" data-act="wpAuto" data-id="${esc(inv.id)}" title="Work them out from your sheet again">↺ Automatic</button>` : ''}</div>`;
}

/** Add or remove proficiencies and Weapon Mastery picks by hand (a DM ruling, a feat the sheet doesn't read). */
/** Senses: what the player wrote, or else what the species' traits give (Darkvision 60 ft.). */
function sensesList(c = CL()) {
  if (Array.isArray(c.senses)) return c.senses;
  const e = c.species ? resolve(c, state.lib, 'species', c.species).entry : null;
  if (!e) return [];
  const t = [e.text || '', ...(e.sections || []).flatMap((s) => (s.items || []).map((i) => `${i.name}. ${i.text || ''}`))].join('\n');
  const out = new Map();
  // Only what you always have ("You have Darkvision with a range of 60 feet"), not a sense a trait gives for a while.
  for (const m of t.matchAll(/\b(?:you have|range of your)\s+(Darkvision|Blindsight|Tremorsense|Truesight)\b[^.\n]{0,60}?(\d+)\s*(?:feet|ft)/gi)) {
    const k = cap1(m[1].toLowerCase()); if (!out.has(k)) out.set(k, `${k} ${m[2]} ft.`);
  }
  // A lineage can extend it ("The range of your Darkvision increases to 120 feet": Drow).
  for (const f of (c.custom?.features || []).filter((x) => x.origin === 'species')) for (const m of String(f.text || '').matchAll(/range of your (Darkvision|Blindsight|Tremorsense|Truesight) increases to (\d+) feet/gi)) { const k = cap1(m[1].toLowerCase()); out.set(k, `${k} ${m[2]} ft.`); }
  return [...out.values()];
}
/** The character's proficiencies with what their features give outright (College of Swords' Scimitar) added. */
function profsOf(c = CL()) {
  try { return (c === state.char && D ? D : derive(c, LB())).proficiencies || c.proficiencies || {}; } catch { return c.proficiencies || {}; }
}
async function profEditDialog() {
  const c = CL(), pr = c.proficiencies || {};
  const own = (c.custom?.features || []).filter((f) => /weapon mastery/i.test(f.group || ''));
  const mine = new Set(own.map((f) => fold(f.name)));
  const opts = (L.masteryOptions(LB()) || []).sort((a, b) => a.name.localeCompare(b.name));
  // Tick boxes, as for Weapon Mastery: the usual choices plus whatever the character already has; anything else in "Other".
  const ticks = (id, label, groups, have) => {
    const hv = new Set((have || []).map((x) => fold(x))), listed = new Set();
    const box = (n) => { listed.add(fold(n)); return `<label class="row"><input type="checkbox" data-pf="${id}" value="${esc(n)}" ${hv.has(fold(n)) ? 'checked' : ''}> ${esc(n)}</label>`; };
    const body = groups.map(([g, list]) => `${g ? `<h4 class="small muted">${esc(g)}</h4>` : ''}<div class="choice cols">${list.map(box).join('')}</div>`).join('');
    const extra = (have || []).filter((x) => !listed.has(fold(x)));
    return `<details class="opt pf-grp" open><summary><b>${label}</b> <span class="small muted">${(have || []).length} chosen</span></summary>${body}
      ${extra.length ? `<div class="choice cols">${extra.map(box).join('')}</div>` : ''}<label class="small">Other <span class="muted">(separate with commas)</span><input type="text" id="${id}Other" autocomplete="off"></label></details>`;
  };
  const LANGS = [['Standard', ['Common', 'Common Sign Language', 'Draconic', 'Dwarvish', 'Elvish', 'Giant', 'Gnomish', 'Goblin', 'Halfling', 'Orc']], ['Rare', ['Abyssal', 'Celestial', 'Deep Speech', 'Druidic', 'Infernal', 'Primordial', 'Sylvan', "Thieves' Cant", 'Undercommon']]];
  const tools = toolGroups('').map(([g, l]) => [g, l]);
  const senseHave = new Map(sensesList(c).map((x) => { const m = /^(Darkvision|Blindsight|Tremorsense|Truesight)\b\D*(\d+)?/i.exec(x); return m ? [cap1(m[1].toLowerCase()), m[2] || ''] : [x, null]; }));
  const senseRows = ['Darkvision', 'Blindsight', 'Tremorsense', 'Truesight'].map((k) => `<label class="row pf-sense"><input type="checkbox" data-sense="${k}" ${senseHave.has(k) ? 'checked' : ''}> ${k} <input type="number" min="5" step="5" inputmode="numeric" data-sense-ft="${k}" value="${esc(senseHave.get(k) || '')}" placeholder="${k === 'Darkvision' ? 60 : 10}" style="width:70px"> ft.</label>`).join('');
  const senseOther = [...senseHave].filter(([, v]) => v === null).map(([k]) => k);
  const v = await ask('Senses, proficiencies and Weapon Mastery', `<p class="small muted">Tick what you have. What your class, species, background and feats give is already ticked; add or remove what your DM allows.</p>
    ${ticks('pfArmor', 'Armour', [['', ['Light armor', 'Medium armor', 'Heavy armor', 'Shields']]], pr.armor)}
    ${ticks('pfWeapons', 'Weapons', [['', ['Simple weapons', 'Martial weapons']]], pr.weapons)}
    ${ticks('pfTools', 'Tools', tools, pr.tools)}
    ${ticks('pfLang', 'Languages', LANGS, pr.languages)}
    <details class="opt pf-grp" open><summary><b>Senses</b></summary><div class="choice">${senseRows}</div><label class="small">Other <span class="muted">(separate with commas)</span><input type="text" id="pfSensesOther" value="${esc(senseOther.join(', '))}" autocomplete="off"></label></details>
    ${masteryAllowance() || mine.size ? `<p><b>Weapon Mastery</b> <span class="small muted">${masteryAllowance() ? `(your class gives ${masteryAllowance()}: <span id="wmCount">${mine.size}</span> chosen)` : '(your class doesn’t give it: you can only untick these)'}</span></p>
    <div class="choice cols">${(masteryAllowance() ? opts : opts.filter((o) => mine.has(fold(o.name)))).map((o) => `<label class="row"><input type="checkbox" data-wm="${esc(o.name)}" ${mine.has(fold(o.name)) ? 'checked' : ''}> ${esc(o.name)} <span class="small muted">${esc(o.mastery || o.cost || '')}</span></label>`).join('') || '<p class="muted">Your database has no weapons table with mastery properties.</p>'}</div>` : '<p class="small muted"><b>Weapon Mastery:</b> your class doesn’t give it.</p>'}`,
  [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], { onOpen: (body) => {
    // No more ticks than the class gives (a DM can still allow more: untick one, tick another).
    const cap = masteryAllowance();
    const sync = () => { const on = body.querySelectorAll('[data-wm]:checked').length; const n = body.querySelector('#wmCount'); if (n) n.textContent = on; body.querySelectorAll('[data-wm]').forEach((x) => { x.disabled = !x.checked && (!cap || on >= cap); }); };
    body.addEventListener('change', (e) => { if (e.target.closest('[data-wm]')) sync(); }); sync();
  } });
  if (v !== 'ok') return;
  const split = (t) => String(t || '').split(/\s*[,;\n]\s*/).map((x) => x.trim()).filter(Boolean);
  const list = (id) => { const out = new Map(); for (const n of [...[...document.querySelectorAll(`[data-pf="${id}"]:checked`)].map((x) => x.value), ...split($('#' + id + 'Other')?.value)]) if (!out.has(fold(n))) out.set(fold(n), n); return [...out.values()]; };
  const picked = new Set([...document.querySelectorAll('[data-wm]:checked')].map((x) => x.dataset.wm));
  const next = JSON.parse(JSON.stringify(c));
  const senses = [...[...document.querySelectorAll('[data-sense]:checked')].map((x) => { const ft = +document.querySelector(`[data-sense-ft="${x.dataset.sense}"]`).value || (x.dataset.sense === 'Darkvision' ? 60 : 10); return `${x.dataset.sense} ${ft} ft.`; }), ...split($('#pfSensesOther').value)];
  if (senses.join('|') !== sensesList(c).join('|')) next.senses = senses;
  next.proficiencies = { ...(next.proficiencies || {}), armor: list('pfArmor'), weapons: list('pfWeapons'), tools: list('pfTools'), languages: list('pfLang') };
  next.custom = next.custom || { features: [], actions: [], notes: '' };
  const kept = (next.custom.features || []).filter((f) => !/weapon mastery/i.test(f.group || '') || picked.has(f.name));
  const have = new Set(kept.filter((f) => /weapon mastery/i.test(f.group || '')).map((f) => f.name));
  for (const n of picked) if (!have.has(n)) { const o = opts.find((x) => x.name === n); kept.push({ name: n, text: o?.text || '', group: 'Weapon Mastery' }); }
  next.custom.features = kept;
  await apply({ character: next }, { snapshot: 'Before editing proficiencies' });
  toast('Proficiencies saved');
}

/** Add a feat by hand: one from the database (with its increases, spells and choices) or one written by the player. */
async function addFeatDialog() {
  // Feats come from the database only (a feat your DM gives you outside a level-up or your background).
  const r = B.addFeatByHand(CL());
  await apply({ character: r.character });
  const res = await resolvePending(r.id);
  if ((CL().pending || []).some((x) => x.id === r.id)) { await apply({ character: B.dropHandPending(CL(), r.id) }); return; }
  // What the feat asks for next (Magic Initiate's spells…), straight away; "Later" leaves it with your other choices.
  const origin = 'manual:' + r.id;
  for (const p of (CL().pending || []).filter((x) => x.origin === origin)) { const o = await resolvePending(p.id); if (o === 'stop') break; }
  return res;
}

/** An inventory item's description and facts, from the database (magic item first, then the base weapon/armour/gear). */
function itemInfo(it) {
  const lib = LB(), r = Q.resolveItem(lib, Q.equipmentTables(lib), it), w = r.rec;
  const meta = [r.magic ? `${r.magic.type || 'Magic item'}, ${String(r.magic.rarity || '').toLowerCase()}${r.magic.attunement ? ` (requires attunement${r.magic.attunement !== 'Required' ? ' ' + r.magic.attunement : ''})` : ''}` : '', w ? `${w.category || ''} ${w.kind === 'weapon' ? (w.ranged ? 'ranged weapon' : 'melee weapon') : w.kind === 'armor' ? 'armor' : ''}`.trim() : ''].filter(Boolean).join(' · ');
  const chips = w && w.kind === 'weapon' ? [ovChip('Damage', esc(`${w.damage} ${w.damageType}`)), w.properties?.length ? ovChip('Properties', esc(w.properties.join(', ')), 'half') : '', w.mastery ? ovChip('Mastery', esc(w.mastery)) : ''].join('')
    : w && w.kind === 'armor' ? ovChip('AC', esc(`${w.base}${w.dexCap ? ' + Dex' + (Number.isFinite(w.dexCap) ? ` (max ${w.dexCap})` : '') : ''}`)) : '';
  // Magic text first; a plain weapon's text only if there's no magic one.
  const text = r.magic?.text || it.desc || (w?.text && !/^\s*$/.test(w.text) ? w.text : '');
  return { text, notes: it.notes || '', meta, chips, src: it.custom ? '' : r.magic?.source || w?.source || '', tag: r.magic ? 'Magic item' : w?.kind === 'weapon' ? 'Weapon' : w?.kind === 'armor' ? 'Armour' : 'Item' };
}
/* A description opened from the battle box: the box folds to its small round button so the description can be read,
   then goes back to the size it was (open, minimised or full) when the description closes. */
let dockPeek = null;
function dockPeekOpen() {
  if (dockPeek || lsGet('dockTiny', false)) return;
  dockPeek = { min: !!lsGet('dockMin', false), full: document.body.classList.contains('dock-full') };
  document.body.classList.remove('dock-full'); lsSet('dockTiny', true); renderDock();
}
function dockPeekClose() {
  if (!dockPeek) return;
  const was = dockPeek; dockPeek = null;
  if (!inBattle()) return;
  lsSet('dockTiny', false); lsSet('dockMin', was.min); document.body.classList.toggle('dock-full', was.full); renderDock();
}
function renderSide() {
  if (!state.side) dockPeekClose();
  document.querySelectorAll('#main details.side-sel').forEach((d) => d.classList.remove('side-sel'));
  const slot = $('#sideSlot'), page = $('#detail');
  // Don't redraw a notes box while someone is typing in it.
  if (state.side && document.activeElement?.classList?.contains('mn-ed') && (page?.contains(document.activeElement) || slot?.contains(document.activeElement))) return;
  const x = detailContent(state.side);
  if (!x) state.side = null;
  const inSide = sideOn() && slot;
  const back = state.searchBack ? `<button type="button" class="sm s-back" data-act="searchBack" title="Back to your search">${ico('fa:chevron-left')} Back to search</button>` : '';
  if (slot) slot.innerHTML = x && inSide ? `<div class="card side"><h3>${back}<span class="grow"></span><button class="icon" data-act="sideClose" aria-label="Close">✕</button></h3><div class="side-body ov-inner">${x.html}</div></div>` : '';
  if (!page) return;
  if (!x || inSide) { page.hidden = true; page.innerHTML = ''; document.body.classList.remove('detail-open'); return; }
  const scroll = page.querySelector('.detail-body')?.scrollTop || 0;
  page.innerHTML = `<div class="split" data-split="detail" title="Drag to resize · double-click to reset"></div><div class="ov-handle">${back}<span class="ov-bar" aria-hidden="true"></span><button class="ov-x" data-act="sideClose" aria-label="Close">✕</button></div><div class="detail-body ov-inner">${x.html}</div>`;
  page.hidden = false; document.body.classList.add('detail-open');
  page.querySelector('.detail-body').scrollTop = scroll;
}

function renderHeader() {
  const c = state.char;
  // The character name: a ▾ to say it opens your characters.
  const ct = $('#charBtn .char-top'); if (ct && !ct.querySelector('.char-dd')) ct.insertAdjacentHTML('beforeend', '<span class="char-dd" aria-hidden="true">▾</span>');
  $('#charName').textContent = c.name; const tt = $('#topTabName'); if (tt) tt.textContent = c.name;
  const cls = D.classes.map((k) => `${k.cls} ${k.level}${k.subclass ? ` (${k.subclass})` : ''}`).join(' / ');
  const full = [`Level ${D.totalLevel}`, cls, c.species].filter(Boolean).join(' · ');
  // Phones: the same facts, shorter. One class already says its level; "College of Swords" reads as Swords.
  const shortSub = (x) => String(x || '').replace(/^(college|path|circle|oath|way|school|order|domain|house)\s+of\s+(the\s+)?/i, '');
  const short = [D.classes.length > 1 ? `Level ${D.totalLevel}` : '', D.classes.map((k) => `${k.cls} ${k.level}${k.subclass ? ` ${shortSub(k.subclass)}` : ''}`).join(' / '), c.species].filter(Boolean).join(' · ');
  const cl = $('#charLine'); cl.innerHTML = `<span class="cl-full">${esc(full)}</span><span class="cl-short">${esc(short)}</span>`; cl.title = full;
  document.title = c.name + ' · Character Sheet';
  const pf = $('#pfSlot'); if (pf) pf.innerHTML = c.portrait
    ? `<button type="button" class="pf" data-act="portrait" title="Portrait: tap to change or remove" aria-label="Portrait"><img src="${esc(c.portrait)}" alt=""></button>`
    : `<label class="pf pf-add" title="Add a portrait (a square crop of any photo)" aria-label="Add a portrait"><span aria-hidden="true">＋</span><input type="file" accept="image/*" data-pf hidden></label>`;
  updateSyncDot(); updateImportBadge();
  const vt = $('#vitals'); if (vt) { vt.hidden = false; vt.innerHTML = vitalsHtml(); vt.style.setProperty('--vhalf', Math.max(1, Math.ceil([...vt.children].filter((x) => !x.classList.contains('vt-min') && !x.classList.contains('vt-edit')).length / 2))); }
  renderBarDrop();
  document.body.classList.toggle('ch-locked', !!c.locked);
  const lk = $('#lockBtn'); if (lk) { lk.hidden = false; lk.setAttribute('aria-pressed', String(!!c.locked)); lk.textContent = c.locked ? '🔒' : '🔓'; lk.title = c.locked ? 'Stats locked: tap to unlock' : 'Lock stats (abilities, skills) between levels'; }
}
/* The top bar, chosen per device: which numbers and which tools show. The ⋯ menu and ▴ always stay. */
const TOPBAR_ITEMS = [
  ['Numbers and buttons', [['ac', 'AC'], ['hp', 'HP (tap: damage, heal, temp)'], ['speed', 'Speed'], ['init', 'Initiative'], ['dc', 'Spell save DC'], ['insp', 'Heroic Inspiration'], ['sr', 'Short Rest'], ['lr', 'Long Rest'], ['battle', '⚔ Battle (start one; in a battle: the round, tap to show or hide the battle bar)']]],
  ['Character', [['portrait', 'Portrait'], ['line', 'Level · class · species line']]],
  ['Sheet tools', [['search', 'Search box (a 🔍 button stays when hidden)'], ['saved', '“Saved …” text'], ['syncBtn', '⇅ Sync (also in ⋯ menu)'], ['backupBtn', '⤓ Backup (also in ⋯ menu)'], ['tbEdit', '✎ Edit button at the end of the numbers bar'], ['vtTog', '▴ Hide / ▾ show the numbers bar (when hidden, ▾ always stays)']]],
];
function topBarHidden() { try { return new Set(JSON.parse(localStorage.getItem('elarun.sheet.topbar') || '[]')); } catch { return new Set(); } }
function applyTopBar() {
  const off = topBarHidden();
  document.body.classList.toggle('tb-center', lsGet('tbAlign', 'left') === 'center');
  const vh = !!lsGet('vitalsMin', false);
  document.body.classList.toggle('vt-hidden', vh);
  for (const [, items] of TOPBAR_ITEMS) for (const [k] of items) document.body.classList.toggle('tb-no-' + k, off.has(k));
  const vb = $('#vtShowBtn'); if (vb) { vb.textContent = vh ? '▾' : '▴'; vb.setAttribute('aria-label', vh ? 'Show the numbers bar' : 'Hide the numbers bar'); vb.title = vh ? 'Show the numbers bar' : 'Hide the numbers bar'; vb.setAttribute('aria-pressed', String(!vh)); }
}
async function toggleLock() { const next = JSON.parse(JSON.stringify(CL())); next.locked = !next.locked; await apply({ character: next, events: [] }); toast(next.locked ? '🔒 Character choices locked. Levelling up still works.' : '🔓 Character choices unlocked'); }
/** The lock covers every character choice: class and subclass changes, species, background, feats, proficiencies, abilities and skills. */
const LOCK_GUARDED = ['clsChange', 'subChange', 'spChange', 'bgChange', 'featAdd', 'profEdit', 'abilities', 'creationCheck'];
const LOCK_SUB = 'Class, subclass, species, background, feats, proficiencies, abilities and skills. Levelling up still works.';
const lockLabel = (on) => (on ? 'Choices locked: tap to unlock' : 'Lock character choices');
/** Tapping something the lock covers: unlock it here and carry on, or leave it locked. */
async function unlockFirst() {
  const v = await ask('Character choices are locked', '<p>Unlock them to make this change? You can lock them again from the menu.</p>', [{ label: 'Cancel', value: null }, { label: '🔓 Unlock', value: 'ok', kind: 'primary' }]);
  if (v !== 'ok') return false;
  await toggleLock(); return true;
}
/** The open menu, after the lock changed: its buttons say so, without closing it. */
function syncLockUi(body) {
  const on = !!CL()?.locked;
  body.querySelectorAll('[data-m="lockStats"]').forEach((b) => {
    const ic = b.querySelector('.mn-ic') || b.querySelector('svg')?.parentElement; const svg = b.querySelector('svg');
    if (svg) svg.outerHTML = ico(on ? 'fa:lock' : 'fa:unlock');
    const t = b.querySelector('.mn-tx b'); if (t) t.textContent = lockLabel(on);
    else { const sp = b.querySelector(':scope > span'); if (sp) sp.textContent = on ? 'Locked' : 'Lock'; }
    b.setAttribute('aria-pressed', String(on)); void ic;
  });
}
async function topBarDialog() {
  const off = topBarHidden();
  // The numbers and buttons are chosen in one place, Customise layout (per character). Ones hidden here before still show as hidden, with a way to bring them back.
  const NUMS = TOPBAR_ITEMS[0][1], oldOff = NUMS.filter(([k]) => off.has(k));
  const v = await ask('Top bar: choose what shows', `<p class="small muted">Just for this device. The ⋯ menu always stays, and so does ▾ while the numbers bar is hidden.</p>
    <div class="cat">Numbers and buttons</div>
    <p class="small">Which numbers show, and their order, are set in one place: <button type="button" class="sm" data-tb-layout>${ico('fa:sliders')} Customise layout</button></p>
    ${oldOff.length ? `<p class="small muted" data-tb-old>Hidden on this device from before: ${oldOff.map(([, l]) => esc(l.replace(/\s*\(.*$/, '').replace(/^⚔\s*/, ''))).join(', ')}. <button type="button" class="sm" data-tb-showold>Show them</button></p>` : ''}
    ${TOPBAR_ITEMS.slice(1).map(([cat, items]) => `<div class="cat">${cat}</div><div class="tb-pick">${items.map(([k, l]) => `<label class="row"><input type="checkbox" data-tb="${k}" ${off.has(k) ? '' : 'checked'}> ${l}</label>`).join('')}</div>`).join('')}
    <div class="cat">The numbers row sits</div><div class="seg ap-seg">${[['left', 'On the left'], ['center', 'In the middle']].map(([k, l]) => `<button type="button" data-tb-align="${k}" aria-pressed="${lsGet('tbAlign', 'left') === k}">${l}</button>`).join('')}</div>
    <div class="row" style="margin-top:8px"><button type="button" data-tb-preset="play">Just the numbers</button><button type="button" data-tb-preset="all">Show everything</button></div>`,
  [{ label: 'Done', value: true, kind: 'primary' }], {
    onOpen: (body) => {
      let keepOld = oldOff.map(([k]) => k);
      const save = () => { const h = [...keepOld, ...[...body.querySelectorAll('[data-tb]')].filter((x) => !x.checked).map((x) => x.dataset.tb)]; try { localStorage.setItem('elarun.sheet.topbar', JSON.stringify(h)); } catch { /* blocked */ } applyTopBar(); if (state.char) renderHeader(); };
      body.addEventListener('change', (e) => { if (e.target.matches('[data-tb]')) save(); });
      body.addEventListener('click', (e) => {
        if (e.target.closest('[data-tb-showold]')) { keepOld = []; save(); body.querySelector('[data-tb-old]')?.remove(); return; }
        if (e.target.closest('[data-tb-layout]')) { body.closest('dialog')?.close(); setTimeout(() => layoutDialog(), 60); return; }
        const al = e.target.closest('[data-tb-align]');
        if (al) { lsSet('tbAlign', al.dataset.tbAlign); body.querySelectorAll('[data-tb-align]').forEach((x) => x.setAttribute('aria-pressed', String(x === al))); applyTopBar(); return; }
        const b = e.target.closest('[data-tb-preset]'); if (!b) return;
        const hide = b.dataset.tbPreset === 'play' ? new Set(['saved', 'syncBtn', 'backupBtn', 'search']) : new Set();
        body.querySelectorAll('[data-tb]').forEach((x) => { x.checked = !hide.has(x.dataset.tb); }); save(); });
    },
  });
}
/** What the modes switched on add to one of the top bar's numbers: [[label, n]]. stat: an engine adjust key. */
function modeParts(stat) {
  const c = state.char, on = c?.play?.activeModes || [], ctx = { mods: D.mods, pb: D.pb }, prefs = A.actionPrefs(c);
  return on.map((k) => { const n = +(A.modeAdjust({ ...c, play: { ...c.play, activeModes: [k] } }, ctx)[stat] || 0); return n ? [prefs.modes[k]?.label || k, n] : null; }).filter(Boolean);
}
/** The class and hover text of a number a mode has changed for now (a different colour and ⚡, so you can see it). */
function modCell(stat, base, what) {
  if (stat === 'speed') {
    const c = state.char, on = c?.play?.activeModes || [], ctx = { mods: D.mods, pb: D.pb }, prefs = A.actionPrefs(c);
    const mul = on.map((k) => { const n = +(A.modeAdjust({ ...c, play: { ...c.play, activeModes: [k] } }, ctx).speedMul || 0); return n > 1 ? `× ${n} (${prefs.modes[k]?.label || k})` : null; }).filter(Boolean);
    const add = modeParts('speed');
    if (!mul.length && !add.length) return ['', ''];
    return [' bmod', `Speed changed by a mode: ${[...add.map(([l, n]) => `${n < 0 ? '−' : '+'} ${Math.abs(n)} (${l})`), ...mul].join(', ')} = ${base} ft`];
  }
  const parts = modeParts(stat); if (!parts.length) return ['', ''];
  const tot = parts.reduce((a, [, n]) => a + n, 0);
  return [' bmod', `${what} ${base - tot} ${parts.map(([l, n]) => `${n < 0 ? '−' : '+'} ${Math.abs(n)} (${l})`).join(' ')} = ${base}`];
}
/* The slim row under the name: the numbers you look at most, and the buttons you tap most. */
function vitalsHtml() {
  const c = state.char, p = c.play || {}, hp = P.currentHp(c, D), temp = +p.temp || 0, dc = D.casting[0];
  const pct = D.hpMax ? Math.max(0, Math.min(100, Math.round(hp / D.hpMax * 100))) : 0;
  const VIC = { AC: 'fa:shield-halved', Spd: 'fa:shoe-prints', Init: 'fa:bolt', 'Init ▲': 'fa:bolt', DC: 'fa:bullseye', Prof: 'fa:star', Atk: 'fa:hand-fist' };
  const cell = (v, l, attrs = '', cls = '', tip = '', vi = VIC[l]) => `<${attrs ? 'button type="button"' : 'div'} class="vc${cls}${vi ? ' has-vi' : ''}" ${attrs}${tip ? ` title="${esc(tip)}"` : ''}>${vi ? `<span class="vi" aria-hidden="true">${ico(vi)}</span>` : ''}<b class="num">${v}${cls.includes('bmod') ? '<sup class="bm">⚡</sup>' : ''}</b><i>${l}</i></${attrs ? 'button' : 'div'}>`;
  const [acC, acT] = modCell('ac', D.ac, 'AC'), [spC, spT] = modCell('speed', D.speed, 'Speed'), [inC, inT] = modCell('initiative', D.initiative, 'Initiative'), [dcC, dcT] = modCell('saveDc', dc?.dc, 'Spell save DC');
  const off = topBarHidden(), on = (k) => !off.has(k);
  const cells = {
    ac: () => on('ac') && cell(D.ac, 'AC', `data-act="acInfo" aria-label="Armor Class ${D.ac}${acT ? ', changed by a mode' : ''}"`, acC, acT),
    hp: () => on('hp') && `<button type="button" class="vc hp has-vi${hp === 0 ? ' down' : ''} ${hpBand(pct)}" data-act="hpPad" aria-label="Hit points ${hp} of ${D.hpMax}${temp ? `, ${temp} temporary` : ''}: take damage, heal or add temp HP"><span class="vi" aria-hidden="true">${ico('fa:heart')}</span><b class="num">${hp}<small>/${D.hpMax}</small>${temp ? `<em>+${temp}</em>` : ''}</b><i>HP</i><span class="vbar ${hpBand(pct)}"><s style="width:${pct}%"></s></span></button>`,
    speed: () => on('speed') && cell(`${D.speed}<small>ft</small>`, 'Spd', '', spC, spT),
    init: () => on('init') && cell(sign(D.initiative), p.initAdv ? 'Init ▲' : 'Init', 'data-act="rollInit" aria-label="Roll initiative"', inC, inT),
    dc: () => on('dc') && dc ? (dcMulti()
      ? `<div class="vc dc multi" title="${esc(dcGroups().map((g) => `${g.abil} (${g.cls.join(', ')}): save DC ${g.dc}, attack ${sign(g.attack)}`).join('\n'))}"><b class="num">${dcGroups().map((g, gi) => `<span class="dcl${gi ? ` dcg-${Math.min(gi, 3)}` : ''}">${g.dc}<sub>${esc(g.abil)}</sub></span>`).join('')}</b><i>DC</i></div>`
      : cell(dc.dc, 'DC', '', ' dc' + dcC, dcT)) : '',
    insp: () => on('insp') && cell(p.inspiration ? '◆' : '◇', 'Insp', `data-act="insp" aria-pressed="${!!p.inspiration}" aria-label="Heroic Inspiration ${p.inspiration ? 'on' : 'off'}"`, ' insp' + (p.inspiration ? ' on' : '')),
    sr: () => on('sr') && cell(`<span class="ri" aria-hidden="true">${ico('fa:hourglass-half')}</span>SR`, 'Rest', 'data-act="shortRest" aria-label="Short Rest" title="Short Rest (1 hour): spend Hit Dice to heal; short-rest uses come back"', ' rest sr'),
    lr: () => on('lr') && cell(`<span class="ri" aria-hidden="true">${ico('fa:moon')}</span>LR`, 'Rest', 'data-act="longRest" aria-label="Long Rest" title="Long Rest (8 hours): HP, all spell slots, all Hit Dice and every use come back"', ' rest lr'),
    battle: () => on('battle') && (inBattle()
      ? cell(`⚔<small>R${p.battle.round || 1}</small>`, 'Battle', `data-act="dockMin" aria-label="Battle, round ${p.battle.round || 1}: show or hide the battle bar"`, ' battle on')
      : cell('⚔', 'Battle', 'data-act="startBattle" aria-label="Start a battle"', ' battle')),
    pb: () => cell(sign(D.pb), 'Prof'),
    attacks: () => cell(String(D.attacksPerAction || 1), 'Atk', `data-act="attacksSet" aria-label="Attacks per Attack action: ${D.attacksPerAction || 1}"`, ' atk', 'Attacks per Attack action'),
    die: () => { const d = classDieFirst(); return d ? cell(esc(d.v), esc(d.l), '', ' die', `${d.l} (${d.cls})`, 'fa:dice-d6') : ''; },
    cond: () => { const n = (p.conditions || []).length + (D.exhaustion ? 1 : 0); return cell(n ? String(n) : '–', 'Cond', `data-act="barDrop" data-k="cond" aria-expanded="${state.barOpen === 'cond'}" aria-label="Conditions: ${n || 'none'}"`, ' cond' + (n ? ' on' : ''), 'Conditions and Exhaustion', 'fa:triangle-exclamation'); },
    conc: () => p.concentration
      ? cell(ico('x:conc'), 'Conc', `data-act="endConc" aria-label="Concentrating on ${esc(p.concentration.spell)}: tap to end"`, ' conc on', `Concentrating: ${p.concentration.spell}. Tap to end it.`, null)   // one icon, and the box lit in the Concentrating colour
      : cell('–', 'Conc', '', ' conc', 'Concentration: none', VIC.Conc || 'x:conc'),
    dice: () => cell('⬡', 'Dice', 'data-act="dice" aria-label="Dice roller"', ' dice', 'Dice roller', null),
    adv: () => { const rm = p.rollMode; return cell(rm === 'adv' ? '↑' : rm === 'dis' ? '↓' : '↕\uFE0E', rm === 'dis' ? 'Disadv' : 'Adv', 'data-act="advCycle" aria-label="Advantage or Disadvantage: tap to change"', ' adv' + (rm ? ' on-' + rm : ''), 'Cycle: Advantage, Disadvantage, none', null); },
    turn: () => cell('⟳', 'Turn', 'data-act="newTurn" aria-label="New turn"', ' turn', 'New turn: switch off modes that last a turn', null),
  };
  // Any tracker: uses left of the most (tap: use one, or undo a mis-tap).
  for (const tr of D.trackers || []) cells['tk:' + tr.key] = () => cell(tr.type === 'ward' && !tr.up ? '<small>down</small>' : tr.type === 'dice' && !tr.recorded ? '<small>roll</small>' : `${tr.left}<small>/${tr.max}</small>`, esc(tkName(tr)), `data-act="barTk" data-key="${esc(tr.key)}" aria-label="${esc(tkName(tr))}: ${tr.left} of ${tr.max} left"`, ` tk${tr.left ? '' : ' out'}`, `${tr.label}: ${tr.left} of ${tr.max} left`, 'fa:list-check');
  const barIc = lsGet('barIcons', {});
  for (const k of Object.keys(cells)) if (barIc[k]) { const f = cells[k]; cells[k] = () => { const h = f(); return h ? barIconSwap(k, h, barIc[k]) : h; }; }
  state.barCells = cells;
  const pin = (id, open) => { const k = id.slice(5); if (barIc[id]) return barIconSwap(id, pinCell(id, open, k), barIc[id]); return pinCell(id, open, k); };
  const pinCell = (id, open, k) => { return cell(`<span class="pin-ic">${ico(LY.SIDE_ICONS[k] || 'fa:thumbtack')}</span>`, LY.SIDE_SHORT[k] || k, `data-act="barDrop" data-k="${esc(id)}" aria-expanded="${open}" aria-label="${esc(LY.SIDE_ITEMS[k] || k)}: show"`, ' pin' + (open ? ' open' : '')); };
  const leaf = (id) => (id.startsWith('card:') ? pin(id, state.barOpen === id) : (cells[id] ? cells[id]() : ''));
  return [
    ...LY.layoutOf(c, 'bar').items.map((x) => {
      if (!LY.isGroup(x)) return leaf(x);
      if (!x.items.some((id) => id.startsWith('card:') || (cells[id] && cells[id]()))) return '';
      const open = state.barOpen === x.id;
      return cell(`<span class="pin-ic">${ico(x.icon)}</span>`, esc(x.name), `data-act="barDrop" data-k="${esc(x.id)}" aria-expanded="${open}" aria-label="${esc(x.name)}: show"`, ' grp' + (open ? ' open' : ''));
    }),
    '<button type="button" class="vt-min" data-act="vitalsMin" aria-label="Hide this row" title="Hide this row (▾ by the menu brings it back)">▴</button>',
    '<button type="button" class="vt-edit" data-act="layoutEdit" data-where="bar" aria-label="Edit the numbers bar" title="Edit the numbers bar: what shows, its order, groups. Also a shortcut to Layout and look">' + ico('fa:pen') + '</button>',
  ].filter(Boolean).join('');
}
function applyVtFlow() { const f = lsGet('vtFlow', 'fit'); document.body.classList.toggle('vt-scroll', f === 'scroll'); document.body.classList.toggle('vt-wrap', f === 'wrap'); }
/** A bar or column item's name: a tracker by its own name. */
const barLabel = (id) => { if (!String(id).startsWith('tk:')) return LY.labelOf(id); const t = (D.trackers || []).find((x) => x.key === id.slice(3)); return t ? tkName(t) : 'Tracker'; };
/** A group or pinned card in the numbers bar, dropped down under its button. */
function renderBarDrop() {
  let el = $('#barDrop');
  if (!el) { el = document.createElement('div'); el.id = 'barDrop'; el.className = 'bar-drop'; el.hidden = true; el.setAttribute('role', 'region'); document.body.appendChild(el); }
  const k = state.barOpen, items = state.char ? LY.layoutOf(CL(), 'bar').items : [];
  const g = items.find((x) => LY.isGroup(x) && x.id === k);
  const btn = k && document.querySelector(`#vitals [data-k="${CSS.escape(k)}"]`);
  if (!k || !btn || (!g && !LY.leaves(items).includes(k))) { el.hidden = true; el.innerHTML = ''; state.barOpen = null; return; }
  const ids = g ? g.items : [k];
  const isCond = k === 'cond';   // the conditions box, dropped down under its button
  const cells = isCond ? '' : ids.filter((id) => !id.startsWith('card:')).map((id) => state.barCells?.[id]?.() || '').join('');
  const map = ids.some((id) => id.startsWith('card:')) ? sideCardMap() : {};
  const cards = isCond ? conditionsHtml(new Set((CL().play?.conditions || []).map(condName)), true) : ids.filter((id) => id.startsWith('card:')).map((id) => map[id.slice(5)] || `<p class="small muted">${esc(barLabel(id))}: nothing to show right now.</p>`).join('');
  const scroll = el.querySelector('.bd-body')?.scrollTop || 0;
  const title = isCond ? `${ico('fa:triangle-exclamation')} Conditions` : g ? `${ico(g.icon)} ${esc(g.name)}` : `${ico(LY.SIDE_ICONS[k.slice(5)] || 'fa:thumbtack')} ${esc(barLabel(k))}`;
  el.innerHTML = `<div class="bd-head"><b class="grow">${title}</b>${isCond ? '' : `<button type="button" class="icon" data-act="layoutEdit" data-where="bar" title="Customise the bar" aria-label="Customise the bar">${ico('fa:sliders')}</button>`}<button type="button" class="icon" data-act="barDrop" data-k="${esc(k)}" aria-label="Close">${ico('fa:xmark')}</button></div>
    <div class="bd-body">${cells ? `<div class="vitals bd-cells">${cells}</div>` : ''}${cards || (cells ? '' : '<p class="small muted">This group is empty: ✎ to add to it.</p>')}</div>`;
  // One card on its own: the header above already names it, so its own title goes (any buttons in its title bar stay).
  if (!g && !isCond) el.querySelectorAll('.bd-body > .card > h3').forEach((h) => {
    if (!h.querySelector('button, input, select, a')) { h.remove(); return; }
    const t = h.querySelector(':scope > .grow'); if (t) t.textContent = ''; else [...h.childNodes].forEach((n) => { if (n.nodeType === 3) n.remove(); });
    h.classList.add('bd-t-gone');
  });
  el.hidden = false;
  placeBarDrop();
  el.querySelector('.bd-body').scrollTop = scroll;
}
function placeBarDrop() {
  const el = $('#barDrop'); if (!el || el.hidden || !state.barOpen) return;
  const btn = document.querySelector(`#vitals [data-k="${CSS.escape(state.barOpen)}"]`); if (!btn) return;
  const r = btn.getBoundingClientRect(), w = Math.min(460, innerWidth - 16);
  el.style.width = w + 'px';
  el.style.top = Math.round(Math.max(8, r.bottom + 4)) + 'px';
  el.style.left = Math.round(Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))) + 'px';
  el.style.maxHeight = Math.round(innerHeight - Math.max(8, r.bottom + 4) - 12) + 'px';
}
function closeBarDrop() {
  if (!state.barOpen) return;
  state.barOpen = null;
  const vt = $('#vitals'); if (vt && state.char) vt.innerHTML = vitalsHtml();
  renderBarDrop();
}

/**
 * Customise layout: the numbers bar and the Stats column, for this character. Drag ⠿ (or ↑ ↓) to reorder, put things
 * in groups with a name and an icon from the gallery, pin Stats column cards to the bar, hide what you don't use.
 * Each has Reset to default, which puts it back exactly as the sheet is out of the box.
 */
async function layoutDialog(where = 'bar') {
  const work = { bar: LY.layoutOf(CL(), 'bar').items, side: LY.layoutOf(CL(), 'side').items };
  const reset = { bar: false, side: false };
  let tab = where, gal = null, galTab = 'fa', gpick = null, justAdded = null, goLook = false;   // gal: group whose icon is being chosen; gpick: item whose group is being chosen
  const iconOf = (id) => (id.startsWith('card:') ? LY.SIDE_ICONS[id.slice(5)] : id.startsWith('tk:') ? 'fa:list-check' : LY.BAR_ICONS[id] || LY.SIDE_ICONS[id] || 'fa:circle-info');
  const groups = () => work[tab].filter(LY.isGroup);
  const ib = (attrs, icon, label) => `<button type="button" class="ly-ib" ${attrs} aria-label="${esc(label)}" title="${esc(label)}">${ico(icon)}</button>`;
  const leafRow = (id, i, gid) => `<div class="ly-row${id === justAdded ? ' ly-new' : ''}" data-i="${i}">
      <span class="ly-h" title="Drag to move" aria-hidden="true">${ico('fa:grip-vertical')}</span>
      <span class="ly-ic">${ico(iconOf(id))}</span>
      <span class="ly-n">${esc(barLabel(id))}${id.startsWith('card:') && tab === 'bar' ? ` <span class="ly-pinned" title="A Stats card pinned to the bar: it drops down when tapped">${ico('fa:thumbtack')} Pinned</span>` : ''}</span>
      ${groups().length ? ib(`data-gpick="${esc(id)}" aria-expanded="${gpick === id}"`, gid ? groups().find((g) => g.id === gid)?.icon || 'fa:folder' : 'fa:layer-group', gid ? 'Change group' : 'Put in a group') : ''}
      ${ib(`data-up="${gid || ''}|${i}"`, 'fa:arrow-up', 'Move up')}${ib(`data-down="${gid || ''}|${i}"`, 'fa:arrow-down', 'Move down')}
      ${ib(`data-hide="${esc(id)}"`, id.startsWith('card:') && tab === 'bar' ? 'fa:xmark' : 'fa:eye-slash', id.startsWith('card:') && tab === 'bar' ? 'Unpin' : 'Hide')}</div>
    ${gpick === id ? `<div class="ly-gp">${[`<button type="button" class="ly-chip${gid ? '' : ' on'}" data-move="${esc(id)}" data-to="">${ico('fa:xmark')} No group</button>`, ...groups().map((g) => `<button type="button" class="ly-chip${g.id === gid ? ' on' : ''}" data-move="${esc(id)}" data-to="${esc(g.id)}">${ico(g.icon)} ${esc(g.name)}</button>`)].join('')}</div>` : ''}`;
  const galleryHtml = (cur) => `<div class="ly-gal"><div class="ly-gal-tabs">${[['fa', 'Plain icons'], ['emoji', 'Emoji']].map(([k, l]) => `<button type="button" data-galtab="${k}" aria-pressed="${galTab === k}">${l}</button>`).join('')}</div>
      ${(galTab === 'fa' ? [['Spell marks', ['x:conc', 'x:ritual']], ...FA_GALLERY.map(([cat, ns]) => [cat, ns.map((n) => 'fa:' + n)])] : LY.ICON_GALLERY).map(([cat, icons]) => `<div class="ly-gal-cat">${esc(cat)}</div><div class="ly-gal-g">${icons.map((ic) => `<button type="button" data-icon="${esc(ic)}" aria-pressed="${ic === cur}" title="${esc(ic.replace(/^fa:/, '').replace(/-/g, ' '))}">${ico(ic)}</button>`).join('')}</div>`).join('')}
      ${galTab === 'emoji' ? '<label class="small">Or paste any emoji <input data-icon-own maxlength="4" style="width:70px"></label>' : ''}</div>`;
  const groupBlock = (g, i) => `<div class="ly-grp" data-i="${i}"><div class="ly-row g">
      <span class="ly-h" title="Drag to move" aria-hidden="true">${ico('fa:grip-vertical')}</span>
      <button type="button" class="ly-icb" data-gal="${esc(g.id)}" aria-expanded="${gal === g.id}" title="Choose an icon" aria-label="Icon for ${esc(g.name)}">${ico(g.icon)}</button>
      <input class="ly-gname" data-gname="${esc(g.id)}" value="${esc(g.name)}" aria-label="Group name" maxlength="24">
      <span class="ly-count">${g.items.length}</span>
      ${ib(`data-up="|${i}"`, 'fa:arrow-up', 'Move up')}${ib(`data-down="|${i}"`, 'fa:arrow-down', 'Move down')}${ib(`data-ungroup="${esc(g.id)}"`, 'fa:box-open', 'Ungroup (keeps what\u2019s in it)')}</div>
      ${gal === g.id ? galleryHtml(g.icon) : ''}
      <div class="ly-list sub" data-list="${esc(g.id)}">${g.items.map((id, j) => leafRow(id, j, g.id)).join('') || `<p class="ly-empty">Empty. Use ${ico('fa:layer-group')} on any row to put it here.</p>`}</div></div>`;
  const preview = () => {
    const chip = (icon, label, grp) => `<span class="ly-pv-c${grp ? ' grp' : ''}">${ico(icon)}<i>${esc(label)}</i></span>`;
    if (tab === 'bar') return `<div class="ly-pv" aria-label="Preview">${work.bar.map((x) => (LY.isGroup(x) ? chip(x.icon, x.name, true) : chip(iconOf(x), x.startsWith('card:') ? LY.SIDE_SHORT[x.slice(5)] : ({ ac: 'AC', hp: 'HP', speed: 'Spd', init: 'Init', dc: 'DC', insp: 'Insp', sr: 'SR', lr: 'LR', battle: 'Battle', pb: 'Prof', attacks: 'Atk', die: 'Die' })[x] || barLabel(x), x.startsWith('card:')))).join('')}</div>`;
    return `<div class="ly-pv col" aria-label="Preview">${work.side.map((x) => (LY.isGroup(x) ? `<span class="ly-pv-g">${ico(x.icon)} ${esc(x.name)}<small>${x.items.map((y) => esc(LY.SIDE_SHORT[y] || y)).join(' · ') || 'empty'}</small></span>` : `<span class="ly-pv-r">${ico(iconOf(x))} ${esc(barLabel(x))}</span>`)).join('')}</div>`;
  };
  const ns = () => LY.notShown(work[tab], tab, tab === 'bar' ? (D.trackers || []).map((t) => 'tk:' + t.key) : []);
  const draw = (body) => {
    const items = work[tab];
    body.innerHTML = `<div class="ly-tabs">${[['bar', 'fa:table-cells-large', 'Numbers bar'], ['side', 'fa:table-columns', 'Stats column']].map(([k, ic, l]) => `<button type="button" data-tab="${k}" aria-pressed="${tab === k}">${ico(ic)} ${l}</button>`).join('')}<button type="button" class="ly-golook" data-golook title="Menu → Layout and look: sizes, spacing, colours, icons (keeps what you changed here)">${ico('fa:palette')} Layout and look</button></div>
      <p class="ly-what">${tab === 'bar' ? `<b>Numbers bar</b>: the row of numbers and buttons along the top of the sheet (AC, HP, rests, Battle…). This is how it will look:` : `<b>Stats column</b>: the cards down the side on a wide screen, and on the Stats page on a phone (abilities, saves, skills…).`}</p>
      ${tab === 'bar' ? preview() : ''}
      <p class="ly-hint">${tab === 'bar' ? 'Groups and pinned cards drop down when tapped.' : 'Each group is one card you can fold.'} Drag ${ico('fa:grip-vertical')} to reorder. Saved with this character.</p>
      <div class="ly-sec">${tab === 'bar' ? `On the bar now (${items.length})` : `In the Stats column now (${items.length})`}</div>
      <div class="ly-list" data-list="">${items.map((x, i) => (LY.isGroup(x) ? groupBlock(x, i) : leafRow(x, i, ''))).join('')}</div>
      <div class="ly-acts"><button type="button" data-newgroup>${ico('fa:plus')} New group</button>
        ${tab === 'bar' ? `<button type="button" data-quick="rest">${ico('fa:campground')} Group the rests</button>` : `<button type="button" data-quick="ss">${ico('fa:dice-d20')} Group saves and skills</button>`}</div>
      ${(() => { const chip = (id) => `<button type="button" class="ly-chip" data-add="${esc(id)}">${ico(id.startsWith('card:') ? 'fa:thumbtack' : 'fa:plus')} ${ico(iconOf(id))} ${esc(barLabel(id))}</button>`;
        const nums = ns().filter((id) => !id.startsWith('card:') && !id.startsWith('tk:')), cards = ns().filter((id) => id.startsWith('card:')), tks = ns().filter((id) => id.startsWith('tk:'));
        return tab === 'bar'
          ? `${nums.length ? `<div class="ly-sec">Add a number or button</div><div class="ly-add">${nums.map(chip).join('')}</div>` : ''}${cards.length ? `<div class="ly-sec">Pin a Stats card to the bar <small class="muted">(it drops down when tapped)</small></div><div class="ly-add">${cards.map(chip).join('')}</div>` : ''}${tks.length ? `<div class="ly-sec">Add a tracker <small class="muted">(shows uses left; tap it to use one or get one back)</small></div><div class="ly-add">${tks.map(chip).join('')}</div>` : ''}`
          : ns().length ? `<div class="ly-sec">Hidden: tap to put back</div><div class="ly-add">${ns().map(chip).join('')}</div>` : ''; })()}
      ${lookHere()}
      <button type="button" class="ly-reset" data-reset>${ico('fa:rotate')} Reset ${tab === 'bar' ? 'the bar' : 'the Stats column'} to default</button>`;
  };
  // How the bar or column looks (this device, applies straight away), under what is in it.
  const lookHere = () => tab === 'bar'
    ? `<div class="ly-sec">How the bar looks <small class="muted">(this device, changes straight away)</small></div>
      <div class="ovs-pick">${[['under', 'Labels under'], ['inline', 'Icons beside (shorter)']].map(([k, l]) => pvOpt(`data-vtstyle="${k}"`, lsGet('vtInline', false) === (k === 'inline'), PV.vt[k], l)).join('')}</div>
      <div class="ly-sub small muted">When it is full</div>
      <div class="ovs-pick pv3">${[['fit', 'Squeeze to fit'], ['scroll', 'Scroll sideways'], ['wrap', 'Two rows']].map(([k, l]) => pvOpt(`data-vtflow="${k}"`, lsGet('vtFlow', 'fit') === k, PV.flow[k], l)).join('')}</div>`
    : `<div class="ly-sec">Text size <small class="muted">(this device, changes straight away)</small></div>
      <div class="as-pick">${AREA_SIZES.filter(([k]) => k === 'stats' || k === 'trackers').map(([k, l]) => { const cur = areaCur(k); return `<div class="as-row"><span class="as-n">${esc(l)}</span><span class="as-steps">${SIZE_STEPS.map((v) => `<button type="button" class="as-b" data-areasize="${k}:${v}" aria-pressed="${cur === v}" aria-label="${esc(l)} ${v}%" title="${v}%"><span style="font-size:${Math.round(14 * v / 100)}px">Aa</span><small>${v === 100 ? 'Normal' : v + '%'}</small></button>`).join('')}</span></div>`; }).join('')}</div>`;
  const listOf = (gid) => (gid ? work[tab].find((g) => LY.isGroup(g) && g.id === gid).items : work[tab]);
  const swap = (gid, i, d) => { const a = listOf(gid); const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; };
  const v = await ask('Customise layout', '', [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], {
    onOpen: (body) => {
      body.classList.add('ly-body');
      draw(body);
      body.addEventListener('click', (e) => {
        const t = e.target.closest('button'); if (!t) return;
        const d = t.dataset;
        if (d.vtstyle || d.vtflow || d.areasize) {
          if (d.vtstyle) { lsSet('vtInline', d.vtstyle === 'inline'); document.body.classList.toggle('vt-inline', d.vtstyle === 'inline'); }
          if (d.vtflow) { lsSet('vtFlow', d.vtflow); applyVtFlow(); }
          if (d.areasize) { const [k, n] = d.areasize.split(':'); setAreaSize(k, +n); }
          t.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === t)));
          return;
        }
        if (t.matches('[data-golook]')) { goLook = true; body.closest('dialog')?.querySelector('button.primary')?.click(); return; }
        if (d.tab) { tab = d.tab; gal = null; gpick = null; }
        else if (d.up || d.down) { const [gid, i] = (d.up || d.down).split('|'); swap(gid, +i, d.up ? -1 : 1); }
        else if (d.hide) work[tab] = work[tab].map((x) => (LY.isGroup(x) ? { ...x, items: x.items.filter((y) => y !== d.hide) } : x)).filter((x) => x !== d.hide);
        else if (d.add) { work[tab] = [...work[tab], d.add]; justAdded = d.add; }
        else if (d.ungroup) work[tab] = LY.ungroup(work[tab], d.ungroup);
        else if (d.newgroup !== undefined) { const id = 'g' + Date.now().toString(36); work[tab] = [...work[tab], { id, name: 'Group', icon: 'fa:folder', items: [] }]; gal = id; }
        else if (d.quick === 'rest') work[tab] = LY.groupTogether(work[tab], ['sr', 'lr'], 'Rest', 'fa:campground');
        else if (d.quick === 'ss') work[tab] = LY.groupTogether(work[tab], ['saves', 'skills'], 'Saves & Skills', 'fa:dice-d20');
        else if (d.gal) gal = gal === d.gal ? null : d.gal;
        else if (d.galtab) galTab = d.galtab;
        else if (d.gpick) gpick = gpick === d.gpick ? null : d.gpick;
        else if (d.move) { work[tab] = LY.moveTo(work[tab], d.move, d.to || null); gpick = null; }
        else if (d.icon) { const g = work[tab].find((x) => LY.isGroup(x) && x.id === gal); if (g) g.icon = d.icon; gal = null; }
        else if (d.reset !== undefined) { work[tab] = LY.layoutOf({}, tab).items; reset[tab] = true; gal = null; gpick = null; }
        else return;
        if (d.reset === undefined && !d.tab && !d.gal && !d.galtab && !d.gpick) reset[tab] = false;
        const sc = body.scrollTop; draw(body); body.scrollTop = sc;
        if (justAdded && d.add) { const nr = body.querySelector('.ly-new'); nr?.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => { justAdded = null; nr?.classList.remove('ly-new'); }, 1800); }
      });
      body.addEventListener('input', (e) => {
        const n = e.target.dataset.gname; if (n) { const g = work[tab].find((x) => LY.isGroup(x) && x.id === n); if (g) g.name = e.target.value || 'Group'; reset[tab] = false; const pv = body.querySelector('.ly-pv'); if (pv) pv.outerHTML = preview(); }
        if (e.target.matches('[data-icon-own]') && e.target.value.trim()) { const g = work[tab].find((x) => LY.isGroup(x) && x.id === gal); if (g) g.icon = e.target.value.trim(); }
      });
      body.addEventListener('change', (e) => {
        if (e.target.matches('[data-icon-own]')) { gal = null; draw(body); }
        else if (e.target.matches('[data-gname]')) { const pv = body.querySelector('.ly-pv'); if (pv) pv.outerHTML = preview(); }
      });
      // Drag the grip to reorder within a list (works with a finger: the grip doesn't scroll the page).
      body.addEventListener('pointerdown', (e) => {
        const h = e.target.closest('.ly-h'); if (!h) return;
        const row = h.closest('.ly-row'), item = row.classList.contains('g') ? row.parentElement : row, list = item.parentElement;
        e.preventDefault(); item.classList.add('dragging');
        const move = (ev) => {
          const sibs = [...list.children].filter((x) => x !== item && x.dataset.i != null);
          const after = sibs.find((x) => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
          if (after) list.insertBefore(item, after); else list.appendChild(item);
        };
        const up = () => {
          document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
          item.classList.remove('dragging');
          const a = listOf(list.dataset.list), order = [...list.children].filter((x) => x.dataset.i != null).map((x) => a[+x.dataset.i]);
          a.splice(0, a.length, ...order); reset[tab] = false; const sc = body.scrollTop; draw(body); body.scrollTop = sc;
        };
        document.addEventListener('pointermove', move); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
      });
    },
  });
  if (v !== 'ok') return;
  let next = CL();
  for (const k of ['bar', 'side']) {
    const same = JSON.stringify(work[k]) === JSON.stringify(LY.layoutOf(CL(), k).items);
    if (reset[k]) next = LY.resetLayout(next, k);
    else if (!same) next = LY.setLayout(next, k, work[k]);
  }
  if (next !== CL()) { state.barOpen = null; await apply({ character: next, events: [] }); toast('Layout saved for this character.', 'ok'); }
  if (goLook) setTimeout(() => openMenu('look'), 60);   // the third tab: a shortcut to Menu → Layout and look
}

/** Damage types the character has a defence against (always or sometimes), for the type picker's labels. */
function dmgDefs() { try { return defences(CL(), LB(), D); } catch { return null; } }
function dmgTypeOptions(defs, sel = '') {
  const tag = (t) => { const r = damageAfterDefences(10, t, defs); const k = r.kinds.has('immune') ? 'Immune' : r.kinds.has('resist') && r.kinds.has('vuln') ? 'Resist + Vulnerable' : r.kinds.has('resist') ? 'Resistant' : r.kinds.has('vuln') ? 'Vulnerable' : conditionalAgainst(t, defs).length ? 'sometimes' : ''; return k ? ` (${k})` : ''; };
  return `<option value="">No type / other</option>${DAMAGE_TYPES.map((t) => `<option value="${t}" ${t === sel ? 'selected' : ''}>${t}${esc(tag(t))}</option>`).join('')}`;
}
const hasDmgDefences = (defs) => !!defs && DAMAGE_TYPES.some((t) => damageAfterDefences(10, t, defs).kinds.size || conditionalAgainst(t, defs).length);
/** Damage after your defences, from a number, a type and the "this applies now" boxes for conditional ones. */
function dmgCalc(n, type, defs, root) {
  const conds = conditionalAgainst(type, defs), on = conds.filter((_, i) => root?.querySelector(`[data-dcond="${i}"]`)?.checked);
  return { ...damageAfterDefences(n, type, defs, on), conds };
}
/** Take damage, heal, or set temp HP: one number, three buttons. */
async function hpPadDialog() {
  const c = CL(), hp = P.currentHp(c, D), temp = +c.play?.temp || 0;
  const pct = D.hpMax ? Math.max(0, Math.min(100, Math.round(hp / D.hpMax * 100))) : 0;
  const defs = dmgDefs();
  // Live: what the damage comes to after Resistance, Immunity or Vulnerability (and why).
  const calc = (body) => {
    const n = Math.floor(+(body.querySelector('#hpPadN').value || 0)), type = body.querySelector('#hpPadT').value, cb = body.querySelector('#hpPadCond');
    const conds = conditionalAgainst(type, defs);
    if (cb.dataset.type !== type) { cb.dataset.type = type; cb.innerHTML = conds.map((e, i) => `<label class="row small"><input type="checkbox" data-dcond="${i}"> ${esc(e.kind === 'resist' ? 'Resistance' : e.kind === 'immune' ? 'Immunity' : 'Vulnerability')} ${esc(e.when ? `(${e.when})` : '')}: ${esc(e.why || '')} applies now</label>`).join(''); }
    const r = dmgCalc(n, type, defs, body), out = body.querySelector('#hpPadCalc');
    out.innerHTML = type && n && r.steps.length ? `${n} ${esc(type)} → <b>${r.amount}</b> · ${r.steps.map(esc).join(' · ')}` : '';
  };
  const v = await ask('Hit points', `<div class="hpp">
      <div class="hpp-now"><b class="num">${hp}</b><span class="num">/ ${D.hpMax}</span>${temp ? `<span class="hpp-temp num">+${temp} temp</span>` : ''}</div>
      <div class="hpp-bar ${hpBand(pct)}"><i style="width:${pct}%"></i></div>
      <input id="hpPadN" class="hpp-n" type="number" inputmode="numeric" min="0" placeholder="0" aria-label="Amount">
      <label class="hpp-type">Damage type <select id="hpPadT" aria-label="Damage type">${dmgTypeOptions(defs)}</select></label>
      <div id="hpPadCond" class="hpp-cond"></div><div id="hpPadCalc" class="hpp-calc small" aria-live="polite"></div>
      <div class="hpp-btns"><button type="button" class="hpp-b dmg" data-hp="dmg">↓ Damage</button><button type="button" class="hpp-b heal" data-hp="heal">↑ Heal</button><button type="button" class="hpp-b tmp" data-hp="temp" title="Temp HP replaces what you have">◇ Temp</button></div>
      <button type="button" class="linkish hpp-more" data-more>Set HP exactly…</button></div>`,
  [], {
    onOpen: (body) => { const i = body.querySelector('#hpPadN'); i.focus(); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); body.querySelector('[data-hp="dmg"]').click(); } }); body.addEventListener('input', () => calc(body)); body.addEventListener('change', () => calc(body)); },
    onBody: (ev, finish) => { if (ev.target.closest('[data-more]')) return finish('more'); const b = ev.target.closest('[data-hp]'); if (b) finish(b.dataset.hp); },
  });
  if (v === 'more') return hpAdjustDialog();
  const raw = $('#hpPadN')?.value ?? '', n = Math.floor(+(raw || 0));
  if (!v || !(n > 0 || (v === 'temp' && raw !== ''))) return;
  if (v === 'dmg') { const type = $('#hpPadT')?.value || ''; const r = dmgCalc(n, type, defs, $('#dlg')); await takeDamage(r.amount, { type, raw: n, steps: r.steps }); }
  else if (v === 'heal') await apply(P.heal(CL(), LB(), n));
  else await apply(P.setTempHp(CL(), n, { replace: true }));
}
/** A photo turned into a small square portrait (centre crop), kept with the character. */
async function setPortraitFrom(file) {
  if (!file || !/^image\//.test(file.type)) { toast('That isn\u2019t an image.', 'warn'); return; }
  try {
    const url = URL.createObjectURL(file), img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight), N = 192, cv = document.createElement('canvas');
    cv.width = cv.height = N;
    cv.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, N, N);
    URL.revokeObjectURL(url);
    const next = JSON.parse(JSON.stringify(CL())); next.portrait = cv.toDataURL('image/jpeg', 0.82);
    await apply({ character: next, events: [] }); toast('Portrait set');
  } catch { toast('Couldn\u2019t read that image. Try a JPEG or PNG.', 'warn'); }
}
async function portraitDialog() {
  const v = await ask('Portrait', `<div class="pf-big"><img src="${esc(CL().portrait || '')}" alt="Portrait"></div>
    <p class="small muted">A square crop from the middle of the photo. It travels with the character (sync and backups).</p>
    <label class="btn-like">Change photo<input type="file" accept="image/*" id="pfNew" hidden></label>`,
  [{ label: 'Remove', value: 'rm', kind: 'danger' }, { label: 'Close', value: null, kind: 'primary' }], {
    onOpen: (body) => body.querySelector('#pfNew').addEventListener('change', (e) => { const f = e.target.files[0]; $('#dlg').close(); setPortraitFrom(f); }),
  });
  if (v === 'rm') { const next = JSON.parse(JSON.stringify(CL())); delete next.portrait; await apply({ character: next, events: [] }); }
}
/** The dot by the name: green synced, amber waiting, red a problem, grey sync off. */
function syncDotState() {
  if (Store.mem) return ['bad', 'Not saving: this browser is blocking storage. Tap for sync settings.'];
  if (!state.sync?.token) return ['off', unsaved() ? 'Sync is off: changes are only on this device. Tap to set up sync.' : 'Sync is off: this character lives on this device. Tap to set up sync.'];
  const s = syncRun.status, u = unsaved();
  if (s === 'error') return ['bad', `Sync problem${syncRun.msg ? `: ${syncRun.msg}` : ''}. Tap for details.`];
  if (state.sync.auto === false) return [u ? 'wait' : 'off', u ? 'Sync paused: changes waiting. Tap to sync or resume.' : 'Sync paused. Tap to resume.'];
  if (s === 'busy') return ['wait busy', 'Syncing…'];
  if (s === 'offline' || !navigator.onLine) return [u ? 'wait' : 'ok', u ? 'Offline: changes will sync when you’re back online.' : 'Offline, but nothing waiting to sync.'];
  if (u || s === 'pending') return ['wait', 'Changes waiting to sync (in a moment).'];
  return ['ok', `Synced${syncRun.at ? ' ' + time(syncRun.at) : ''}: your DM sees the latest.`];
}
function updateSyncDot() { const dot = $('#syncDot'); if (!dot) return; const [k, t] = syncDotState(); dot.hidden = !state.char; dot.className = 'sync-dot ' + k; dot.title = t; dot.setAttribute('aria-label', t); }
function renderSaveState() {
  const el = $('#saveState');
  if (!el) return;
  const off = !navigator.onLine;
  el.className = 'save-state' + (off ? ' off' : '') + (Store.mem ? ' off' : '');
  // One status, the one that matters most now: a problem, then syncing, then when it was last synced, or (with no
  // sync) a backup that's due, then when it was last saved. Tap it for the matching place.
  const [txt, act, kind] = statusLine(off);
  if (kind) el.className += ' ' + kind;
  el.innerHTML = txt ? (act ? `<button type="button" class="linkish ss-one" data-act="${act}">${esc(txt)}</button>` : `<span class="ss-one">${esc(txt)}</span>`) : '';
  document.body.classList.toggle('sync-on', syncOn());
  const sb = $('#saveBtn');
  if (sb) { const u = unsaved(); sb.classList.toggle('unsaved', u); sb.title = u ? (syncOn() ? 'Changes not on GitHub yet: sync now' : 'Changes only on this device: sync is off') : 'Synced'; sb.classList.toggle('unsaved', u && syncOn()); }
  const bb = $('#backupBtn'); if (bb) bb.classList.toggle('unsaved', !!state.char && !syncOn() && unsaved());
  updateSyncDot();
}

/** The device size the bottom buttons are set up for: phone up to 700px wide, tablet up to 1180px, desktop above. */
const tabDevice = () => (innerWidth <= 700 ? 'phone' : innerWidth <= 1180 ? 'tablet' : 'desktop');
const TAB_DEVICES = [['phone', 'Phone'], ['tablet', 'Tablet'], ['desktop', 'Desktop']];
/** Where a bottom button goes on a device: 'bar' (default), 'more' (in the More button) or 'hide'. */
const tabPlace = (k, dev = tabDevice()) => (lsGet('tabPlace', {})[dev] || {})[k] || 'bar';
function setTabPlace(dev, k, v) {
  const all = lsGet('tabPlace', {}), d = { ...(all[dev] || {}) };
  if (v === 'bar') delete d[k]; else d[k] = v;
  lsSet('tabPlace', { ...all, [dev]: d });
}
/** The More button always reads "More" (it used to take the open page's name, which looked like that page was still on
    the bar and More had gone); it's highlighted while the open page is one of those in it. */
/** More: every page as a button (those put in More first), and ✎ Choose to set what's on the bar, here and now. */
/** The bottom buttons' look: what each shows (icon and name, icon only, name only) and their size. 'icons' was the old "Icons only" size. */
const tabShow = () => lsGet('tabShow', null) || (lsGet('tabSize', 'normal') === 'icons' ? 'icon' : 'both');
const tabSz = () => { const z = lsGet('tabSize', 'normal'); return z === 'icons' ? 'normal' : z; };
/** The bottom buttons' exact size, as a % (100 = as the size choice gives). */
const tabZoom = () => Math.max(60, Math.min(200, +lsGet('tabZoom', 100) || 100));
const tabZoomHtml = () => `<p class="tbm-h">Exact size: <b class="num" data-tabzoomv>${tabZoom()}%</b></p><div class="seg tm-seg tz-seg"><button type="button" data-tabzoom="-5" aria-label="5% smaller">−</button>${[80, 90, 100, 110, 125, 150].map((v) => `<button type="button" data-tabzoom="=${v}" aria-pressed="${tabZoom() === v}">${v}%</button>`).join('')}<button type="button" data-tabzoom="+5" aria-label="5% bigger">+</button></div>`;
/** Tap on an exact-size button: true if it was one. */
function tabZoomClick(ev) {
  const b = ev.target.closest('[data-tabzoom]'); if (!b) return false;
  const d = b.dataset.tabzoom, v = d[0] === '=' ? +d.slice(1) : tabZoom() + +d;
  lsSet('tabZoom', Math.max(60, Math.min(200, v))); applyTabLook();
  const box = b.parentElement; box.querySelectorAll('[data-tabzoom^="="]').forEach((x) => x.setAttribute('aria-pressed', String(+x.dataset.tabzoom.slice(1) === tabZoom())));
  const lab = box.previousElementSibling?.querySelector('[data-tabzoomv]'); if (lab) lab.textContent = tabZoom() + '%';
  return true;
}
function applyTabLook() {
  document.documentElement.style.setProperty('--tab-z', String(tabZoom() / 100));
  const sh = tabShow(), z = tabSz(), cl = document.body.classList;
  cl.toggle('tabs-small', z === 'small'); cl.toggle('tabs-large', z === 'large'); cl.toggle('tabs-icons', sh === 'icon'); cl.toggle('tabs-names', sh === 'name');
}
const tabLookHtml = () => `<p class="tbm-h">Each button shows</p><div class="seg tm-seg">${[['both', 'Icon and name'], ['icon', 'Icon only'], ['name', 'Name only']].map(([k, l]) => `<button type="button" data-tabshow="${k}" aria-pressed="${tabShow() === k}">${l}</button>`).join('')}</div>
  <p class="tbm-h">Size</p><div class="seg tm-seg">${[['small', 'Smaller'], ['normal', 'Normal'], ['large', 'Bigger']].map(([k, l]) => `<button type="button" data-tabsz="${k}" aria-pressed="${tabSz() === k}">${l}</button>`).join('')}</div>`;
/* Top numbers bar icons, chosen by the player (Layout and look → Top numbers bar), kept on this device. */
const BAR_ICON_ITEMS = [['ac', 'AC', 'fa:shield-halved'], ['speed', 'Speed', 'fa:shoe-prints'], ['init', 'Initiative', 'fa:bolt'], ['dc', 'Save DC', 'fa:bullseye'], ['pb', 'Prof', 'fa:star'], ['attacks', 'Attacks', 'fa:hand-fist'], ['insp', 'Inspiration', '◇'], ['sr', 'Short Rest', 'fa:hourglass-half'], ['lr', 'Long Rest', 'fa:moon'], ['battle', 'Battle', '⚔'], ['die', 'Class die', 'fa:dice-d6'], ['cond', 'Conditions', '–'], ['conc', 'Concentration', 'x:conc'], ['dice', 'Dice', '⬡'], ['adv', 'Adv / Disadv', '↕'], ['turn', 'Turn', '⟳']];
/** What the picker lists: the fixed items, then the trackers and Stats cards that can be pinned to the bar. */
function barIconList() {
  const tk = (D?.trackers || []).map((t) => ['tk:' + t.key, tkName(t), null]);
  const cards = Object.keys(LY.SIDE_SHORT).map((k) => ['card:' + k, LY.SIDE_SHORT[k], LY.SIDE_ICONS[k] || 'fa:thumbtack']);
  return [...BAR_ICON_ITEMS, ...tk, ...cards];
}
const barIcoShow = (v, fallback = '•') => (v && /^(?:fa|x):/.test(v) ? ico(v) : `<span class="bi-txt">${esc(v || fallback)}</span>`);
/** Puts the player's icon into a bar cell's HTML: in its icon slot, or in place of its symbol, or as a new icon slot. */
function barIconSwap(k, h, icon) {
  const I = ico(icon);
  for (const c of ['vi', 'ri', 'pin-ic']) { const re = new RegExp(`(<span class="${c}"[^>]*>)[\\s\\S]*?(</span>)`); if (re.test(h)) return h.replace(re, `$1${I}$2`); }
  if (/^(?:dice|turn|battle)$/.test(k)) return h.replace(/(<b class="num">)(⬡|⟳|⚔)/, `$1<span class="bi-g">${I}</span>`);
  return h.replace(/class="vc/, 'class="vc has-vi').replace(/^(<(?:button|div)[^>]*>)/, `$1<span class="vi" aria-hidden="true">${I}</span>`);
}
const barIconStrip = () => barIconList().map(([k, l, d]) => { const v = lsGet('barIcons', {})[k]; return `<button type="button" class="ti-b" data-baricon="${esc(k)}"><span class="ti-i">${v ? ico(v) : barIcoShow(d, l.slice(0, 2))}</span><i>${esc(l)}</i></button>`; }).join('');
/** Tap a bar item to choose its icon (Layout and look → Top numbers bar). True if the tap was for it. */
function barIconClick(ev) {
  const b = ev.target.closest('[data-baricon]');
  if (b) {
    const k = b.dataset.baricon, g = $('#apBarGal'); if (!g) return true;
    if (g.dataset.k === k) { g.dataset.k = ''; g.innerHTML = ''; b.parentElement.querySelectorAll('.ti-b').forEach((x) => x.classList.remove('on')); return true; }
    g.dataset.k = k; b.parentElement.querySelectorAll('.ti-b').forEach((x) => x.classList.toggle('on', x === b));
    const cur = lsGet('barIcons', {})[k] || '';
    g.innerHTML = `<div class="ti-gal"><div class="ti-gal-h"><b>Icon for ${esc(b.querySelector('i').textContent)}</b><span class="grow"></span>${cur ? `<button type="button" class="sm" data-bariconset="${esc(k)}|">Its own icon</button>` : ''}</div>${FA_GALLERY.map(([cat, ns]) => `<div class="ly-gal-cat">${esc(cat)}</div><div class="ly-gal-g">${ns.map((n) => `<button type="button" class="ly-gi${cur === 'fa:' + n ? ' on' : ''}" data-bariconset="${esc(k)}|fa:${n}" title="${esc(n.replace(/-/g, ' '))}" aria-label="${esc(n.replace(/-/g, ' '))}">${ico('fa:' + n)}</button>`).join('')}</div>`).join('')}</div>`;
    g.scrollIntoView?.({ block: 'nearest' });
    return true;
  }
  const t = ev.target.closest('[data-bariconset]');
  if (t) {
    const [k, v] = t.dataset.bariconset.split('|'); const m = lsGet('barIcons', {});
    if (v) m[k] = v; else delete m[k]; lsSet('barIcons', m);
    const strip = $('#apBarIcons'); if (strip) strip.innerHTML = barIconStrip();
    const g = $('#apBarGal'); if (g) { g.dataset.k = ''; g.innerHTML = ''; }
    if (state.char) render();
    return true;
  }
  return false;
}
/** Tap a page's button to choose its icon from the gallery; shared by Layout → Bottom buttons and More. True if the tap was for it. */
function tabIconClick(ev, galSel, stripSel) {
  const tib = ev.target.closest('[data-tabicon]');
  if (tib) {
    const k = tib.dataset.tabicon, g = $(galSel); if (!g) return true;
    if (g.dataset.k === k) { g.dataset.k = ''; g.innerHTML = ''; tib.parentElement.querySelectorAll('.ti-b').forEach((x) => x.classList.remove('on')); return true; }
    g.dataset.k = k; tib.parentElement.querySelectorAll('.ti-b').forEach((x) => x.classList.toggle('on', x === tib));
    const cur = tabIcon(k);
    g.innerHTML = `<div class="ti-gal"><div class="ti-gal-h"><b>Icon for ${esc(tib.querySelector('i').textContent)}</b><span class="grow"></span>${lsGet('tabIcons', {})[k] ? `<button type="button" class="sm" data-tabiconset="${k}:">Its own icon</button>` : ''}</div>${FA_GALLERY.map(([cat, ns]) => `<div class="ly-gal-cat">${esc(cat)}</div><div class="ly-gal-g">${ns.map((n) => `<button type="button" class="ti-gi${'fa:' + n === cur ? ' on' : ''}" data-tabiconset="${k}:fa:${n}" aria-label="${esc(n)}" title="${esc(n)}">${ico('fa:' + n)}</button>`).join('')}</div>`).join('')}</div>`;
    g.scrollIntoView?.({ block: 'nearest' });
    return true;
  }
  const tis = ev.target.closest('[data-tabiconset]');
  if (tis) {
    const [k, ...rest] = tis.dataset.tabiconset.split(':'); const v = rest.join(':'); const m = lsGet('tabIcons', {});
    if (v) m[k] = v; else delete m[k]; lsSet('tabIcons', m); if (state.char) renderTabs();
    const b = document.querySelector(`${stripSel} [data-tabicon="${k}"] .ti-i`); if (b) b.innerHTML = ico(tabIcon(k));
    const g = $(galSel); if (g) { g.dataset.k = ''; g.innerHTML = ''; } document.querySelectorAll(`${stripSel} .ti-b`).forEach((x) => x.classList.remove('on'));
    return true;
  }
  return false;
}
async function tabMoreDialog() {
  const all = [...TABS.map(([k, l]) => [k, l]), ['party', 'Party']];
  const btn = ([k, l]) => `<button type="button" class="tm-b${state.tab === k ? ' on' : ''}" data-mtab="${k}"><span class="ti">${ico(tabIcon(k))}</span>${l}</button>`;
  let editing = false;
  const body = () => {
    if (editing) return `${tabLookHtml()}${tabZoomHtml()}
      <p class="tbm-h">On the bar, in More or hidden (this ${tabDevice()})</p><div id="apTabPlace">${tabPlaceRows(tabDevice())}</div>
      <p class="tbm-h">Icons: tap a page, then pick its icon</p><div class="ti-pv" id="tmTabIcons">${all.map(([k, l]) => `<button type="button" class="ti-b" data-tabicon="${k}"><span class="ti-i">${ico(tabIcon(k) || 'fa:list')}</span><i>${esc(l)}</i></button>`).join('')}</div><div id="tmTabGal"></div>
      <button type="button" class="tm-edit primary" data-tmedit>✓ Done</button>`;
    return `<div class="tm-grid">${all.map(btn).join('')}</div><button type="button" class="tm-edit" data-tmedit>✎ Choose what’s on the bar</button>`;
  };
  const v = await ask('More', `<div id="tmBody">${body()}</div>`,
    [{ label: 'Close', value: null }], { onBody: (ev, finish) => {
      const b = ev.target.closest('[data-mtab]'); if (b) return finish(b.dataset.mtab);
      const box = document.getElementById('tmBody');
      if (ev.target.closest('[data-tmedit]')) { editing = !editing; box.innerHTML = body(); return; }
      if (tabIconClick(ev, '#tmTabGal', '#tmTabIcons')) return;
      if (tabZoomClick(ev)) return;
      const spg = ev.target.closest('[data-sppg]');
      if (spg) { spg.parentElement.querySelectorAll('[data-sppg]').forEach((x) => x.setAttribute('aria-pressed', String(x === spg))); const box = $('#apPageSp'); if (box) box.innerHTML = pageSpHtml(spg.dataset.sppg); return; }
      const ts = ev.target.closest('[data-tabshow], [data-tabsz]');
      if (ts) {
        if (ts.dataset.tabshow) lsSet('tabShow', ts.dataset.tabshow); else lsSet('tabSize', ts.dataset.tabsz);
        if (lsGet('tabSize', 'normal') === 'icons') lsSet('tabSize', 'normal');
        ts.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === ts)));
        applyTabLook(); if (state.char) renderTabs(); return;
      }
      const tp = ev.target.closest('[data-tabplace]');
      if (tp) {
        const [dev, k, pv] = tp.dataset.tabplace.split(':');
        const left = all.map(([x]) => x).filter((x) => x !== k && tabPlace(x, dev) === 'bar').length;
        if (pv !== 'bar' && left < 2) return toast('Keep at least two buttons on the bar', 'warn');
        setTabPlace(dev, k, pv); box.innerHTML = body(); if (state.char) renderTabs();
      }
    } });
  if (!v) return;
  const go = document.createElement('button'); go.hidden = true;
  if (v === 'party') go.dataset.act = 'party'; else { go.dataset.act = 'tab'; go.dataset.tab = v; }
  document.body.appendChild(go); go.click(); go.remove();
}
function renderTabs() {
  const noSpells = !D.casting.length && !(state.char.spells || []).length;
  const colBtn = (k) => (k === 'stats' && isWide()) || (k === 'trackers' && isWider());
  const onBar = (k) => tabPlace(k) === 'bar';
  // The edge ▶ / ◀ that bring back a hidden column show only when that column's own button isn't on the bar (it does the same).
  document.body.classList.toggle('colbtn-stats', colBtn('stats') && onBar('stats'));
  document.body.classList.toggle('colbtn-trackers', colBtn('trackers') && onBar('trackers'));
  const inMore = [...TABS.map(([k]) => k), 'party'].filter((k) => tabPlace(k) === 'more' && !(k === 'spells' && noSpells) && true);
  const moreCur = (inMore.includes(state.tab) || tabPlace(state.tab) === 'hide') ? TABS.find(([k]) => k === state.tab) : null;
  // More stays while any page is in it or hidden: it's how you reach a hidden page and choose what's on the bar.
  const anyHidden = [...TABS.map(([k]) => k), 'party'].some((k) => tabPlace(k) === 'hide' && !(k === 'spells' && noSpells));
  const moreBtn = inMore.length || anyHidden ? `<button type="button" class="tab-more" data-act="tabMore" aria-selected="${!!moreCur}" aria-label="More pages${moreCur ? `, now on ${moreCur[1]}` : ''}" title="${moreCur ? `More (you’re on ${moreCur[1]})` : 'More'}"><span class="ti" aria-hidden="true">${ico('fa:ellipsis')}</span><span class="tl">More</span><span class="tl-s" aria-hidden="true">More</span></button>` : '';
  $('#tabs').innerHTML = TABS.filter(([k]) => !(k === 'spells' && noSpells) && onBar(k)).map(([k, l, i]) => colBtn(k)
    ? `<button class="colbtn" data-act="tab" data-tab="${k}" aria-pressed="${!hiddenCols().has(k)}" title="Show or hide the ${l} column"><span class="ti" aria-hidden="true">${tabIcon(k) ? ico(tabIcon(k)) : i}</span>${l}</button>`
    : `<button role="tab" data-act="tab" data-tab="${k}" aria-selected="${state.tab === k}" aria-label="${l}"><span class="ti" aria-hidden="true">${tabIcon(k) ? ico(tabIcon(k)) : i}</span><span class="tl">${l}</span><span class="tl-s" aria-hidden="true">${TAB_SHORT[k] || l}</span>${k === 'features' && pendingCount() ? `<span class="tab-badge" title="Choices to make">${pendingCount()}</span>` : ''}</button>`).join('')
    + (!onBar('party') ? '' : `<button type="button" class="tab-party" data-act="party" aria-label="Party" title="Party: everyone's sheets, the party inventory"><span class="ti" aria-hidden="true">${ico(tabIcon('party'))}</span><span class="tl">Party</span><span class="tl-s" aria-hidden="true">Party</span></button>`) + moreBtn;
}
/** Columns hidden on a wide screen (kept on this device). */
function hiddenCols() { try { return new Set(JSON.parse(localStorage.getItem('elarun.sheet.hideCols') || '[]')); } catch { return new Set(); } }
function applyHiddenCols() {
  const h = hiddenCols(); document.body.classList.toggle('hide-stats', h.has('stats')); document.body.classList.toggle('hide-trackers', h.has('trackers'));
  // A small arrow at the screen's edge brings a hidden column back.
  if (!$('#colRsL')) document.body.insertAdjacentHTML('beforeend', '<button id="colRsL" class="col-rs l" data-act="colMin" data-col="stats" title="Show the Stats column" aria-label="Show the Stats column">▶</button><button id="colRsR" class="col-rs r" data-act="colMin" data-col="trackers" title="Show the Trackers column" aria-label="Show the Trackers column">◀</button>');
}
function toggleColumn(k) {
  const h = hiddenCols();
  if (h.has(k)) h.delete(k); else h.add(k);
  try { localStorage.setItem('elarun.sheet.hideCols', JSON.stringify([...h])); } catch { /* blocked */ }
  applyHiddenCols(); renderTabs();
}

/* ----- banners over the middle column ----- */
/* ----- Import check: one place to match, check and tick off what came in (an import, or a library update) ----- */
/** The bar on every page while anything is left: how many to match, to check and to tick off. */
/** What's left of an import check: { parts: ['2 to check', …], total } (none: total 0). */
function importCheckLeft() {
  const c = state.char; if (!c || !state.lib) return { parts: [], total: 0 };
  const k = MT.checkCounts(c, LB()), match = c.importCheck ? k.match : 0;
  const secs = [[k.confirm, 'to check', 'c'], [match, 'to match', 'm'], [k.notes, k.notes === 1 ? 'note' : 'notes', 'n']].filter((x) => x[0]);
  return { parts: secs.map(([n, l]) => `${n} ${l}`), secs, total: k.confirm + match + k.notes };
}
/** The import check as a small badge by the name (not a banner on every page): tap it to open the check. */
function updateImportBadge() {
  const b = $('#icBadge'); if (!b) return;
  const { parts, total } = importCheckLeft();
  b.hidden = !total;
  if (!total) return;
  b.innerHTML = `${ico('fa:list-check')}<span class="num">${total}</span>`;
  b.title = `Import check: ${parts.join(' · ')}. Tap to open.`;
  b.setAttribute('aria-label', b.title);
}
/** The Import check: 1 not in your database (search, match, or keep as your own), 2 matched by the sheet (right or
    wrong), 3 notes to tick off. Every change is saved at once; what is sorted leaves its list. */
async function importCheckDialog({ intro = '', jump = '' } = {}) {
  if (!state.char) return;
  const lib = LB(), tables = Q.equipmentTables(lib);
  const found = {};          // row key → candidates shown
  const open = new Set();    // rows with their search open
  // Ticked rows ('c:<index>' a match the sheet made, 'kind:ref' one not in the database) and what was picked for them
  // from a search ({ name, base }). Nothing is changed until the check closes: then every ticked row is approved.
  const tick = new Set(), pend = {};
  const pendText = (p) => `${p.name}${p.base ? ` (${p.base})` : ''}`;
  const tickBox = (k, label) => `<label class="ic-tick" title="Tick if it’s right"><input type="checkbox" data-ictick="${esc(k)}" ${tick.has(k) ? 'checked' : ''} aria-label="${esc(label)}: right"></label>`;
  // A match the sheet made was undone (its row left the list): later rows move up one.
  const shiftAfter = (i) => {
    const t2 = [...tick]; tick.clear();
    for (const k of t2) { if (!k.startsWith('c:')) { tick.add(k); continue; } const j = +k.slice(2); if (j !== i) tick.add(j > i ? `c:${j - 1}` : k); }
    for (const k of Object.keys(pend).filter((x) => x.startsWith('c:')).sort((a, b) => +a.slice(2) - +b.slice(2))) { const j = +k.slice(2), v = pend[k]; delete pend[k]; if (j !== i) pend[j > i ? `c:${j - 1}` : k] = v; }
  };
  const save = (next, msg) => { state.char = next; D = derive(next, lib); persist(); if (msg) toast(msg); };
  const kindTag = (k) => `<span class="ic-kind">${esc({ item: 'Item', spell: 'Spell', feat: 'Feat', background: 'Background' }[k] || k)}</span>`;
  const resHtml = (key) => {
    const list = found[key] || [];
    return list.length ? list.map((x, j) => `<button class="ic-pick" data-pick="${key}|${j}"><b>${esc(x.name)}</b>${x.base ? ` <span>on a ${esc(x.base)}</span>` : ''} <small>${esc([x.sub, x.base ? '' : x.why].filter(Boolean).join(' · '))}</small></button>`).join('')
      : '<p class="small muted">Nothing in your database by that name. Try another word (a set or family name, like "Instrument" or "Ring").</p>';
  };
  const body = () => {
    const c = state.char, ic = c.importCheck || { items: [] };
    const tm = MT.toMatch(c, lib), tc = MT.toConfirm(c), notes = ic.items || [];
    const left = notes.filter((x) => !x.done).length;
    const s1 = tm.length ? tm.map((x) => { const key = `${x.kind}:${x.ref}`; return `<div class="ic-m${open.has(key) ? ' open' : ''}" data-row="${esc(key)}">
        <div class="ic-line">${pend[key] ? tickBox(key, x.name) : ''}${kindTag(x.kind)}<span class="grow"><b>${esc(x.name)}</b>${pend[key] ? ` → <b>${esc(pendText(pend[key]))}</b> <small class="muted">your pick</small>` : ''}</span><button class="sm${open.has(key) || pend[key] ? '' : ' primary'}" data-icfind="${esc(key)}">${open.has(key) ? 'Close' : pend[key] ? '🔍 Change' : 'Find a match'}</button><button class="sm" data-icown="${esc(key)}" title="Homebrew, or not in the books: it stays as it is and leaves this list">Keep as my own</button></div>
        ${open.has(key) ? `<div class="ic-find"><input type="search" class="ic-q" data-q="${esc(key)}" value="${esc(x.name)}" aria-label="Search your database for ${esc(x.name)}"><div class="ic-res" data-res="${esc(key)}">${resHtml(key)}</div></div>` : ''}</div>`; }).join('')
      : '<p class="ic-ok">✓ Everything is in your database or kept as your own.</p>';
    const s2 = tc.length ? tc.map((m) => `<div class="ic-m"><div class="ic-line">${tickBox('c:' + m.index, m.from)}${kindTag(m.kind)}<span class="grow">${pend['c:' + m.index] ? `${esc(m.from)} → <b>${esc(pendText(pend['c:' + m.index]))}</b> <small class="muted">your pick</small>` : `${esc(MT.matchText(m))} <small class="muted">${esc({ variant: 'a magic item on that weapon', text: 'named in its text', name: 'same name', gear: 'gear', base: 'that weapon' }[m.how] || '')}</small>`}</span><button class="sm" data-icchg="${m.index}" aria-expanded="${open.has('chg:' + m.index)}" title="Search your database for the right one">${open.has('chg:' + m.index) ? 'Close' : '🔍 Change'}</button><button class="sm" data-icno="${m.index}" title="Undo it, then find the right one">✗ Wrong</button></div>
      ${open.has('chg:' + m.index) ? `<div class="ic-find"><input type="search" class="ic-q" data-q="chg:${m.index}" value="${esc(String(m.from || '').replace(/\s*\([^)]*\)\s*$/, ''))}" aria-label="Search your database"><div class="ic-res" data-res="chg:${m.index}">${resHtml('chg:' + m.index)}</div></div>` : ''}</div>`).join('')
      : '<p class="ic-ok">✓ Nothing to check.</p>';
    const s3 = notes.length ? notes.map((x, i) => `<label class="ic-item${x.done ? ' done' : ''}"><input type="checkbox" data-ic="${i}" ${x.done ? 'checked' : ''}><span>${esc(x.text)}</span></label>`).join('') : '<p class="ic-ok">✓ No notes.</p>';
    const all = !tm.length && !tc.length && !left;
    const chip = (n, label, sec) => `<button class="ic-chip${n ? '' : ' ok'}" data-icjump="${sec}">${n ? `<b>${n}</b> ${label}` : `✓ ${label}`}</button>`;
    return `${intro}${all ? '<p class="ic-done">✓ All sorted. Nothing left to check.</p>' : ''}
      <div class="ic-sum">${chip(tc.length, 'to check', 'c')}${chip(tm.length, 'to match', 'm')}${chip(left, 'notes', 'n')}</div>
      <p class="small muted">${ic.from ? `From ${esc(ic.from)}${ic.at ? `, ${esc(ic.at)}` : ''}. ` : ''}Tick each one that’s right, or pick the right one from a search (it stays in its box, ticked). Everything ticked is approved when you close this.</p>
      <section class="ic-sec" id="icSecC"><h4><span class="ic-n${tc.length ? '' : ' ok'}">${tc.length || '✓'}</span> Matched by the sheet: is it right?${tc.length > 1 ? `<button type="button" class="sm ic-all" data-ictickall>${tc.every((m) => tick.has('c:' + m.index)) ? 'Untick all' : 'Tick all'}</button>` : ''}</h4>${s2}</section>
      <section class="ic-sec" id="icSecM"><h4><span class="ic-n${tm.length ? '' : ' ok'}">${tm.length || '✓'}</span> Not in your database</h4>${tm.length ? '<p class="small muted"><b>Find a match</b> searches names and descriptions (it may be one of a set). Homebrew? <b>Keep as my own</b>. The sheet also tries again whenever the DM updates the library.</p>' : ''}${s1}</section>
      <section class="ic-sec" id="icSecN"><h4><span class="ic-n${left ? '' : ' ok'}">${left || '✓'}</span> Notes: sort on the sheet, then tick</h4>${s3}</section>`;
  };
  let el = null;
  const redraw = (focusKey) => { if (!el) return; const y = el.scrollTop; el.innerHTML = body(); el.scrollTop = y; if (focusKey) { const q = el.querySelector(`[data-q="${CSS.escape(focusKey)}"]`); if (q) { q.focus(); q.select(); } } };
  const refOf = (key) => { const [kind, ...r] = key.split(':'); const ref = r.join(':'); return { kind, ref: kind === 'spell' || kind === 'feat' ? +ref : ref }; };
  const kindOfKey = (key) => (key.startsWith('chg:') ? state.char.importCheck?.matches?.[+key.slice(4)]?.kind || 'item' : refOf(key).kind);
  const search = (key, q) => { found[key] = MT.candidates(lib, kindOfKey(key), q, { limit: 12 }); const box = el.querySelector(`[data-res="${CSS.escape(key)}"]`); if (box) box.innerHTML = resHtml(key); };
  // Scroll the dialog itself (scrollIntoView can move the page behind it instead) to a section.
  const icJump = (sec) => {
    const target = el?.querySelector('#icSec' + String(sec).toUpperCase()); if (!target) return;
    let box = target.parentElement; while (box && box !== document.body && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box && box !== document.body) box.scrollTo({ top: box.scrollTop + target.getBoundingClientRect().top - box.getBoundingClientRect().top - 8, behavior: 'smooth' });
    else target.scrollIntoView({ block: 'start' });
    target.classList.remove('ic-flash'); void target.offsetWidth; target.classList.add('ic-flash');
  };
  let t = null;
  await ask('Import check', body(), [{ label: 'Done', value: true, kind: 'primary' }], {
    onOpen: (b) => {
      el = b;
      // Opened from "16 to match" (the menu): straight to that list.
      if (jump) setTimeout(() => icJump(jump), 60);
      b.addEventListener('input', (ev) => { const q = ev.target.closest('[data-q]'); if (!q) return; clearTimeout(t); t = setTimeout(() => search(q.dataset.q, q.value), 150); });
    },
    onBody: async (ev) => {
      const tg = ev.target;
      const jump = tg.closest('[data-icjump]');
      if (jump) { icJump(jump.dataset.icjump); return; }
      const tk = tg.closest('[data-ictick]');
      if (tk) { if (tk.checked) tick.add(tk.dataset.ictick); else tick.delete(tk.dataset.ictick); redraw(); return; }
      if (tg.closest('[data-ictickall]')) { const tc = MT.toConfirm(state.char), allOn = tc.every((m) => tick.has('c:' + m.index)); for (const m of tc) { if (allOn) tick.delete('c:' + m.index); else tick.add('c:' + m.index); } redraw(); return; }
      const cb = tg.closest('[data-ic]');
      if (cb) { const c = structuredClone(state.char); c.importCheck.items[+cb.dataset.ic].done = cb.checked; save(c); redraw(); return; }
      const f = tg.closest('[data-icfind]');
      if (f) { const key = f.dataset.icfind; if (open.has(key)) open.delete(key); else { open.add(key); const row = MT.toMatch(state.char, lib).find((x) => `${x.kind}:${x.ref}` === key); found[key] = MT.candidates(lib, refOf(key).kind, row?.name || '', { limit: 12 }); } redraw(open.has(key) ? key : null); return; }
      const o = tg.closest('[data-icown]');
      if (o) { save(MT.keepOwn(state.char, refOf(o.dataset.icown)), 'Kept as your own'); open.delete(o.dataset.icown); redraw(); return; }
      const chg = tg.closest('[data-icchg]');
      if (chg) { const key = 'chg:' + chg.dataset.icchg; if (open.has(key)) open.delete(key); else { open.add(key); const m = state.char.importCheck.matches[+chg.dataset.icchg]; found[key] = MT.candidates(lib, m.kind, String(m.from || '').replace(/\s*\([^)]*\)\s*$/, ''), { limit: 12 }); } redraw(open.has(key) ? key : null); return; }
      const ok = tg.closest('[data-icok]');
      if (ok) { save(MT.confirmMatch(state.char, +ok.dataset.icok)); redraw(); return; }
      const no = tg.closest('[data-icno]');
      if (no) {
        const m = state.char.importCheck.matches[+no.dataset.icno];
        shiftAfter(+no.dataset.icno);
        save(MT.undoMatch(state.char, +no.dataset.icno), 'Undone: find the right one below');
        // Straight to its search, under "Not in your database".
        const row = MT.toMatch(state.char, lib).find((x) => (m.kind === 'item' ? x.ref === m.ref : x.name === m.from) && x.kind === m.kind);
        if (row) { const key = `${row.kind}:${row.ref}`; open.add(key); found[key] = MT.candidates(lib, row.kind, row.name, { limit: 12 }); redraw(key); } else redraw();
        return;
      }
      const p = tg.closest('[data-pick]');
      if (p) {
        let [key, j] = p.dataset.pick.split('|'); const pick = found[key]?.[+j]; if (!pick) return;
        const isChg = key.startsWith('chg:');
        const ref = isChg ? { kind: state.char.importCheck.matches[+key.slice(4)]?.kind || 'item' } : refOf(key);
        // A magic item that can be one of several weapons or armours ("Vorpal Sword"): which one, unless already known.
        let base = pick.base;
        const e = ref.kind === 'item' ? lib.find('item', pick.name) : null;
        const opts = e && !base ? Q.baseOptions(tables, Q.magicInfo(e)) : [];
        if (opts.length) {
          const box = p.closest('.ic-find');
          if (!box.querySelector('.ic-base')) {
            const guess = opts.find((w) => fold(isChg ? state.char.importCheck.matches[+key.slice(4)]?.from || '' : MT.toMatch(state.char, lib).find((x) => `${x.kind}:${x.ref}` === key)?.name || '').includes(fold(w.name)));
            box.insertAdjacentHTML('afterbegin', `<div class="ic-base row"><label>${esc(pick.name)}: which one? <select>${opts.map((w) => `<option ${guess === w ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label><button class="sm primary" data-pickbase="${esc(p.dataset.pick)}">Use</button></div>`);
          }
          return;
        }
        const pk = isChg ? 'c:' + key.slice(4) : key;
        pend[pk] = { name: pick.name, base }; tick.add(pk); open.delete(key); redraw(); return;
      }
      const pb = tg.closest('[data-pickbase]');
      if (pb) {
        const [key, j] = pb.dataset.pickbase.split('|'), pick = found[key]?.[+j]; if (!pick) return;
        const base = pb.closest('.ic-base').querySelector('select').value;
        const pk = key.startsWith('chg:') ? 'c:' + key.slice(4) : key;
        pend[pk] = { name: pick.name, base }; tick.add(pk); open.delete(key); redraw();
      }
    } });
  // Everything ticked is approved now: the sheet's matches as they were, or swapped for the one picked; and those not in
  // the database linked to the one picked. Changes go last, highest first, as each takes its row out of the list.
  if (tick.size) {
    let c = state.char, n = 0;
    for (const k of tick) if (k.startsWith('c:') && !pend[k]) { c = MT.confirmMatch(c, +k.slice(2)); n++; }
    for (const k of tick) if (!k.startsWith('c:') && pend[k]) { c = MT.applyMatch(c, lib, refOf(k), pend[k]); n++; }
    for (const idx of [...tick].filter((k) => k.startsWith('c:') && pend[k]).map((k) => +k.slice(2)).sort((a, b) => b - a)) {
      const m = c.importCheck?.matches?.[idx]; if (!m) continue;
      c = MT.undoMatch(c, idx);
      const row = MT.toMatch(c, lib).find((x) => (m.kind === 'item' ? x.ref === m.ref : x.name === m.from) && x.kind === m.kind);
      if (row) c = MT.applyMatch(c, lib, { kind: row.kind, ref: row.ref }, pend['c:' + idx]);
      n++;
    }
    save(c, `Approved ${n} ticked`);
  }
  render();
}
function bannersHtml() {
  const missing = D.missing.length ? `<div class="banner">Not in your database yet, so not counted: ${D.missing.map((m) => `<b>${esc(m.name)}</b> (${esc(m.type)})`).join(', ')}.</div>` : '';
  const hpCheck = D.hpCheck ? `<div class="banner">Your classes are all in the database now. HP maximum: the old sheet said <b>${D.hpCheck.oldSheet}</b>, the 2024 average works out at <b>${D.hpCheck.calculated}</b>.
    <div class="row" style="margin-top:6px"><button data-act="hpCheck" data-keep="old">Keep ${D.hpCheck.oldSheet}</button><button data-act="hpCheck" data-keep="calc">Use ${D.hpCheck.calculated}</button></div></div>` : '';
  // The full list of choices sits on Features; every other page gets one line, so each page keeps its own things.
  // What's missing from the database matters on Features (where those features would show), not on every page.
  // Death saves: the Stats column has them on top; this is for the pages where that column isn't showing.
  const ds = !isWider() || hiddenCols().has('stats') ? deathSavesHtml() : '';
  return ds + (state.tab === 'features' ? pendingCardHtml() + missing : pendingBarHtml()) + hpCheck;
}
/** How many choices are waiting (grouped as the Choices card shows them). */
function pendingCount() {
  const list = state.char?.pending || [], seen = new Set();
  let n = 0;
  for (const p of list) { if (seen.has(p.id)) continue; pendingGroup(p, list).forEach((x) => seen.add(x.id)); n++; }
  return n;
}
const pendingBarHtml = () => { const n = pendingCount(); return n ? `<button class="todo-bar" data-act="tab" data-tab="features"><span class="tb-i">⚑</span><span class="grow">${plural(n, 'choice')} to make</span><span class="small">Show on Features ▸</span></button>` : ''; };

/* ----- Stats column: quick stats, abilities, saves, skills ----- */
function quickStatsHtml() {
  const c = state.char, p = c.play || {}, hp = P.currentHp(c, D);
  const pct = D.hpMax ? Math.max(0, Math.min(100, Math.round(hp / D.hpMax * 100))) : 0;
  const dc = D.casting[0];
  const hd = P.hitDiceLeft(c, D), hdTotal = Object.values(hd).reduce((t, h) => t + h.total, 0), hdLeft = Object.values(hd).reduce((t, h) => t + h.left, 0);
  const hdRows = Object.entries(hd).map(([die, h]) => `<div class="track${h.total > 6 ? ' wide' : ''}"><span><span class="name">d${die}</span> <span class="sub">${h.left} of ${h.total} left</span></span><span class="pips">${h.total <= 12 ? Array.from({ length: h.total }, (_, k) => `<button class="pip die" data-act="hd" data-die="${die}" data-i="${k}" aria-pressed="${k < h.total - h.left}" aria-label="d${die} ${k + 1}"></button>`).join('') : ''}<button data-act="hdSpend" data-die="${die}" ${h.left ? '' : 'disabled'}>Spend</button></span></div>`).join('');
  const conds = new Set((p.conditions || []).map(condName));
  const rm = p.rollMode || null;
  const oldHpNote = c.hpFromOldSheet && !D.hpCheck ? `<p class="small muted">HP maximum ${D.hpMax} is the old sheet's total, used until every class is in your database.</p>` : '';
  return `<div class="card qs"><h3>Quick stats</h3><div class="qs-top">
    <div class="qs4">
      <button class="qc" data-act="acInfo" aria-label="Armor Class ${D.ac}: how it's worked out"><span class="l">AC</span><span class="v num">${D.ac}</span></button>
      <button class="qc hpc ${hp === 0 ? 'down' : ''} ${hpBand(D.hpMax ? Math.round(hp / D.hpMax * 100) : 100)}" data-act="hpAdjust" aria-label="Hit points ${hp} of ${D.hpMax}"><span class="l">HP</span><span class="v num">${hp}<span class="muted">/${D.hpMax}</span></span>${+p.temp ? `<span class="temp num">+${p.temp} temp</span>` : ''}<span class="hp-bar ${hpBand(pct)}"><i style="width:${pct}%"></i></span></button>
      ${(() => { const [mc, mt] = modCell('speed', D.speed, 'Speed'); return `<div class="qc${mc}"${mt ? ` title="${esc(mt)}"` : ''}><span class="l">Spd</span><span class="v num">${D.speed}ft${mc ? '<sup class="bm">⚡</sup>' : ''}</span></div>`; })()}
      <button class="qc insp" data-act="insp" aria-pressed="${!!p.inspiration}" aria-label="Heroic Inspiration"><span class="l">Insp.</span><span class="v">${p.inspiration ? '◆' : '◇'}</span></button>
    </div>
    <div class="hp-ctl old"><button class="ok" data-act="heal">↑ Heal</button><input id="hpAmt" type="number" inputmode="numeric" min="0" placeholder="0" aria-label="Amount"><button class="danger" data-act="damage">↓ Dmg</button><button data-act="temp">Tmp</button></div>${hasDmgDefences(dmgDefs()) ? `<label class="hp-type small">Damage type <select id="hpAmtT">${dmgTypeOptions(dmgDefs())}</select></label>` : ''}
    ${oldHpNote}
    ${hdTotal ? `<details class="qs-fold" data-fold="hd"${state.folds?.hd ? ' open' : ''}><summary><span class="grow">Hit dice</span><span class="num">${hdLeft}/${hdTotal} ${Object.keys(hd).map((d) => 'd' + d).join(' ')}</span></summary>${hdRows}</details>` : ''}
    ${adjustmentsHtml()}</div>
    <div class="qs4">
      ${dcMulti() ? `<div class="qc dc-multi" title="${esc(dcGroups().map((g) => `${g.abil}: ${g.cls.join(', ')}`).join('\n'))}"><span class="l">Save DC</span>${dcGroups().map((g, gi) => `<span class="v num acc${gi ? ` dcg-${Math.min(gi, 3)}` : ''}">${g.dc}<sub>${esc(g.abil)}</sub></span>`).join('')}</div>`
        : `<div class="qc"><span class="l">Save DC</span><span class="v num acc">${dc ? dc.dc : '–'}</span></div>`}
      <button class="qc${p.initAdv ? ' adv' : ''}" data-act="rollInit"><span class="l">${p.initAdv ? 'Initiative (Adv)' : 'Initiative'}</span><span class="v num teal">${sign(D.initiative)}</span></button>
      <button class="qc sr" data-act="shortRest" title="Short Rest (1 hour): spend Hit Dice to heal; short-rest uses come back"><span class="v">${ico('fa:hourglass-half')}</span><span class="l">Short Rest</span></button>
      <button class="qc lr" data-act="longRest" title="Long Rest (8 hours): HP, all spell slots, all Hit Dice and every use come back"><span class="v">${ico('fa:moon')}</span><span class="l">Long Rest</span></button>
    </div>
    <div class="qs2 qsn" style="--qn:${2 + (classDieHtml().match(/class="qc"/g) || []).length}"><div class="qc"><span class="l">Prof bonus</span><span class="v num">${sign(D.pb)}</span></div><button class="qc" data-act="attacksSet" title="Attacks per Attack action (Extra Attack). Tap to change."><span class="l">Attacks</span><span class="v num">${D.attacksPerAction}</span></button>${classDieHtml()}</div>
    <div class="qs-btns">
      <button data-act="advCycle" class="${rm ? 'on-' + rm : ''}" title="Cycle: Advantage → Disadvantage → none. Stays on until changed or End battle."><span class="i">${rm === 'adv' ? '↑' : rm === 'dis' ? '↓' : '↕\uFE0E'}</span><span class="l">${rm === 'adv' ? 'Adv' : rm === 'dis' ? 'Disadv' : 'Adv'}</span></button>
      <button data-act="newTurn" title="New turn: switch off modes that last a turn"><span class="i">⟳</span><span class="l">Turn</span></button>
      ${inBattle() ? `<button data-act="endBattle" class="on-battle" aria-pressed="true" title="In a battle (round ${CL().play.battle.round || 1}). Tap to end it: clears AC / Speed / Save DC adjustments, modes and Adv / Disadv"><span class="i">⚔\uFE0E</span><span class="l">End battle</span></button>` : `<button data-act="startBattle" aria-pressed="false" title="Start a battle: the battle bar comes up (rolling Initiative does this too)"><span class="i">⚔\uFE0E</span><span class="l">Battle</span></button>`}
      <button data-act="dice" title="Dice roller"><span class="i">⬡</span><span class="l">Dice</span></button>
    </div>
    ${conditionsHtml(conds)}
    ${D.effects?.length ? `<ul class="fx-notes">${D.effects.map((x) => `<li>${esc(x)}</li>`).join('')}${D.attackAd && D.attackAd.x !== 'none' ? `<li><b>Your attack rolls: ${D.attackAd.x === 'adv' ? 'Advantage' : 'Disadvantage'}</b> (${esc(D.attackAd.why.join(', '))}), rolled that way</li>` : ''}</ul>` : ''}
    ${p.form && (c.companions || []).some((x) => x.id === p.form) ? `<button class="pill conc" data-act="cRevert" title="Revert to your normal form">◈ ${esc(C.companionView(c, LB(), D, c.companions.find((x) => x.id === p.form)).name)} form <span class="x" aria-label="Revert">×</span></button>` : ''}
    ${(p.activeModes || []).length ? `<div class="qs-modes">${p.activeModes.map((k) => { const m = A.actionPrefs(CL()).modes[k] || {}; const got = p.modeValues?.[k] || {}; const bits = A.modeNowText(m, got, { mods: D.mods, pb: D.pb }); return `<button class="pill qs-mode" data-act="aMode" data-key="${esc(k)}" title="Tap to switch off">⚡ ${esc(m.label || k)}${bits ? ` <span class="num">${esc(bits)}</span>` : ''} <span aria-hidden="true">✕</span></button>`; }).join('')}</div>` : ''}
    ${p.concentration ? `<button class="pill conc" data-act="endConc" title="End Concentration">${ico('x:conc')} Concentrating: ${esc(p.concentration.spell)}${p.concentration.level ? ` (${p.concentration.level})` : ''} <span class="x" aria-label="End">×</span></button>` : `<div class="small muted qs-conc">${ico('x:conc')} Concentration: None</div>`}
  </div>`;
}

/** Fold the top bar away to a small tab (and back). */
function setTopMin(on, quiet) {
  document.body.classList.toggle('top-min', !!on);
  if (!quiet) lsSet('topMin', !!on);
  const b = $('#topMinBtn'); if (b) { b.textContent = on ? '▾' : '▴'; b.title = on ? 'Show the top bar' : 'Hide the top bar'; }
}

/* ----- search the whole sheet (and your database), as the DM reference: / or Ctrl+K ----- */
const SEARCH_KINDS = [['all', 'All'], ['stat', 'Stats'], ['spell', 'Spells'], ['action', 'Actions'], ['feature', 'Features'], ['item', 'Items'], ['tracker', 'Trackers'], ['rules', 'Database']];
const libIndexCache = new WeakMap();
/** When only the text matches, rules come before class options, spells, items and (last) monsters: every stat block mentions "passive Perception". */
const LIB_PRIOR = { rule: 8, class: 6, subclass: 5, species: 5, background: 5, feat: 5, spell: 4, item: 3, other: 3, monster: 0 };
function libIndex() {
  const lib = LB(); if (!lib) return null;
  // Mundane gear from the equipment tables (Longsword, Rope, Thieves' Tools) is searchable too, to add it.
  const eqDocs = () => { const t = Q.equipmentTables(lib), out = [], seen = new Set(lib.all().filter((e) => e.type === 'item').map((e) => fold(e.name)));
    for (const [kind, m] of [['weapon', t.weapons], ['armor', t.armor], ['gear', t.gear], ['tool', t.tools], ['pack', t.packs]]) for (const r of m.values()) if (!seen.has(fold(r.name))) { seen.add(fold(r.name)); out.push({ id: 'eq:' + r.name, kind: 'rules', sub: 'item', src: `${cap1(kind)} · ${r.source || ''}`, name: r.name, prior: 3, text: [kind, r.category || '', r.damage || '', r.damageType || '', (r.properties || []).join(' '), r.text || ''].join(' ') }); }
    return out; };
  if (!libIndexCache.has(lib)) libIndexCache.set(lib, createIndex([...eqDocs(), ...lib.all().map((e) => ({ id: e.id, kind: 'rules', sub: e.type, name: e.name, prior: LIB_PRIOR[e.type] ?? 1, text: [Object.values(e.fields || {}).join(' '), e.text || '', ...(e.sections || []).flatMap((x) => (x.items || []).map((i) => `${i.name} ${i.text || ''}`))].join(' '), src: e.source || '', legacy: isLegacy(e.source) }))]));
  return libIndexCache.get(lib);
}
/** Everything on this character, as search documents: what it is, its words, and where tapping it goes. */
function sheetDocs() {
  const c = CL(), lib = LB(), docs = [];
  // The numbers on the Stats column: passives, skills, saves, abilities and the quick stats.
  const st = (name, sub, text, sel, boost = 6) => docs.push({ kind: 'stat', name, sub, text, go: { tab: 'stats', sel }, boost });
  for (const [k, v] of Object.entries(D.passives || {})) st(`Passive ${k}`, String(v), `passive ${k} score 10 + ${k} skill`, '#passivesCard', 8);
  for (const [k, v] of Object.entries(D.skills || {})) st(k, sign(v.bonus), `skill check ${v.ability || ''} ${v.prof === 2 ? 'expertise' : v.prof ? 'proficient' : ''}`, '#skillsCard');
  for (const k of ABILITIES) { st(`${ABILITY_NAMES[k]} saving throw`, sign(D.saves[k].bonus), `save ${k}`, '#savesCard'); st(ABILITY_NAMES[k], `${D.scores[k]} (${sign(D.mods[k])})`, `ability score modifier ${k}`, '#abilCard'); }
  st('Armor Class', String(D.ac), 'AC armour armor', '.qs'); st('Hit Points', `${P.currentHp(c, D)}/${D.hpMax}`, 'HP hit points', '.qs'); st('Speed', `${D.speed} ft.`, 'speed walking', '.qs');
  st('Initiative', sign(D.initiative), 'initiative', '.qs'); st('Proficiency Bonus', sign(D.pb), 'proficiency bonus', '.qs');
  for (const x of D.casting || []) st(`Spell save DC (${x.cls})`, String(x.dc), `spell attack ${sign(x.attack)} spellcasting ${x.ability || ''}`, '.qs');
  for (const sp of characterSpells(c, lib)) docs.push({ kind: 'spell', name: sp.name, text: `${sp.from || ''} ${Object.values(sp.entry?.fields || {}).join(' ')} ${sp.entry?.text || ''}`, sub: sp.level ? ORD[sp.level] : 'Cantrip', go: { tab: 'spells', side: { kind: 'details', id: 'sp:' + sp.index } }, boost: 5 });
  for (const r of (state.actRows && state.actRows.length ? state.actRows : A.actionRows(c, lib, D))) if (r.kind !== 'spell') docs.push({ kind: 'action', name: r.name, text: `${r.tag || ''} ${r.text || ''} ${r.from || ''}`, sub: r.tag, go: { tab: 'actions', side: { kind: 'action', key: r.key } }, boost: 4 });
  const grab = (html, tab, kind, re) => { const box = document.createElement('div'); box.innerHTML = html; box.querySelectorAll('details[data-side]').forEach((d) => { if (!re.test(d.dataset.side)) return; const sum = d.querySelector('summary'); const nm = (sum.querySelector('.nm .n, .nm b') || sum.childNodes[0] || sum).textContent.trim(); docs.push({ kind, name: nm, text: d.textContent.replace(nm, ''), sub: kind === 'feature' ? (d.closest('.card')?.querySelector('h3')?.textContent || '').trim() : '', go: { tab, side: { kind: 'details', id: d.dataset.side } }, boost: 4 }); }); };
  try { grab(featuresHtml(), 'features', 'feature', /^ft:/); } catch { /* a page that can't draw */ }
  try { grab(gearHtml(), 'items', 'item', /^it:/); } catch { /* */ }
  for (const t of D.trackers) docs.push({ kind: 'tracker', name: tkFull(t), text: trackerInfo(t).text || '', sub: `${t.max - t.used}/${t.max} left`, go: { tab: 'trackers', side: { kind: 'tracker', key: t.key } }, boost: 3 });
  return docs;
}
function searchHtml() {
  const q = state.sq || '', kind = state.sk || 'all';
  let body = '';
  if (q.trim()) {
    const mine = createIndex(sheetDocs()), rules = kind === 'all' || kind === 'rules' ? libIndex() : null;
    const a = kind === 'rules' ? [] : mine.search(q, { kinds: kind === 'all' ? null : [kind], limit: 60 });
    const b = rules ? rules.search(q, { limit: kind === 'rules' ? 120 : 30 }) : [];
    state.sres = [...a, ...b];
    const label = Object.fromEntries(SEARCH_KINDS);
    // Found by what it's for ("control" → Hold Person): say why, from its own words.
    const asked = [...new Set(sTokens(q).map(conceptFor).filter(Boolean))];
    const why = (d) => { const k = asked.find((x) => d.concepts?.[x]); return k ? `<span class="sr-why">${esc(k)}: ${esc(d.concepts[k])}</span>` : ''; };
    const rowBtn = (d, i) => `<button class="sr-row${i === (state.scur || 0) ? ' cur' : ''}" data-act="sGo" data-i="${i}"><span class="sr-k k-${d.kind}">${esc(d.kind === 'rules' ? cap1(d.sub || 'entry') : label[d.kind].replace(/s$/, ''))}</span><span class="sr-n">${esc(d.name)}${why(d)}</span><span class="sr-s small muted">${esc(d.kind === 'rules' ? d.src : d.sub || '')}</span></button>`;
    // An item in the database can go straight into the inventory.
    const row = (d, i) => d.kind === 'rules' && d.sub === 'item' && CL() ? `<div class="sr-wrap">${rowBtn(d, i)}<button class="sm sr-add" data-act="sAdd" data-id="${esc(d.id)}" title="Add to your inventory">+ Add</button></div>` : rowBtn(d, i);
    const dym = !state.sres.length ? (mine.suggest(q) || rules?.suggest(q)) : null;
    body = (a.length ? `<div class="sr-h">On your sheet · ${a.length}</div>${a.map((d, i) => row(d, i)).join('')}` : '')
      + (b.length ? `<div class="sr-h">In your database · ${b.length}${b.length >= 30 && kind === 'all' ? ' (first 30: choose Database for more)' : ''}</div>${b.map((d, i) => row(d, a.length + i)).join('')}` : '')
      || `<p class="muted sr-none">Nothing matches.${dym ? ` Did you mean <button class="link" data-act="sDym" data-q="${esc(dym)}">${esc(dym)}</button>?` : ''}</p>`;
  } else body = `<p class="small muted sr-tip">Search everything on this sheet and in your database. Every word must match; <b>"bonus action"</b> finds the exact phrase; <b>fire*</b> or <b>f?re</b> for wildcards. Or search by what it does: <b>control</b>, <b>heal</b>, <b>defence</b>, <b>movement</b>, <b>stealth</b>, <b>area</b>, <b>buff</b>, <b>summon</b>. ↑ ↓ to move, Enter to open, Esc to close. Shortcut: <b>/</b> or <b>Ctrl K</b>.</p>`;
  // From the search box in the top bar the results come up under it, without a box of their own.
  if (state.sTop) return `<div class="sr-kinds sr-kinds-top">${SEARCH_KINDS.map(([k, l]) => `<button data-act="sKind" data-k="${k}" aria-pressed="${kind === k}">${l}</button>`).join('')}<span class="grow"></span><button class="icon" data-act="sClose" aria-label="Close search">✕</button></div><div class="sr-list">${pageRowHtml(q)}${body}</div>`;
  return `<div class="sr-bar"><input id="sQ" type="search" placeholder="Search this page, sheet and database…" aria-label="Search" value="${esc(q)}" autocomplete="off"><button class="icon" data-act="sClose" aria-label="Close search">✕</button></div>
    <div class="sr-kinds">${SEARCH_KINDS.map(([k, l]) => `<button data-act="sKind" data-k="${k}" aria-pressed="${kind === k}">${l}</button>`).join('')}</div><div class="sr-list">${pageRowHtml(q)}${body}</div>`;
}
/** First in the results: how many rows match on the page you're on; tap to close the results and see them. */
function pageRowHtml(q) {
  const sel = PAGE_Q_TABS[state.tab]; if (!sel || !String(q || '').trim()) return '';
  const n = pageMatches().length, name = TABS.find(([k]) => k === state.tab)?.[1] || 'this page';
  return `<button type="button" class="sr-page${n ? '' : ' none'}" data-act="sPage">${ico(TAB_ICONS[state.tab] || 'fa:magnifying-glass')}<span><b>${n ? `${n} on ${esc(name)}` : `Nothing on ${esc(name)}`}</b><small>${n ? 'Tap to jump to it on the page' : 'Results from the rest of the sheet and your database are below'}</small></span>${n ? `<span class="sr-jump">Jump to ${ico('fa:arrow-right')}</span>` : ''}</button>`;
}
/** The search box in the top bar (always there); with the top bar folded away, the search pane's own box. */
const topQ = () => { const q = $('#topQ'); return q && q.offsetParent ? q : null; };
function openSearch() {
  const tq = topQ();
  // Scrolled down on a phone (the search row is out of sight): the search panel opens over the page instead of jumping back up.
  if (tq && !document.body.classList.contains('scrolled')) { tq.focus(); tq.select(); if (tq.value.trim()) showTopResults(); return; }
  let pane = $('#searchPane');
  if (!pane) { pane = document.createElement('div'); pane.id = 'searchPane'; pane.className = 'search-pane'; document.body.appendChild(pane); }
  state.sTop = false; pane.classList.remove('from-top'); pane.style.top = '';
  pane.hidden = false; state.scur = 0;
  pane.innerHTML = searchHtml();
  const inp = pane.querySelector('#sQ'); inp.focus(); inp.select();
}
/** Results for the top bar's box, just under the top bar; the box keeps the focus. */
function showTopResults() {
  let pane = $('#searchPane');
  if (!pane) { pane = document.createElement('div'); pane.id = 'searchPane'; pane.className = 'search-pane'; document.body.appendChild(pane); }
  state.sTop = true; pane.classList.add('from-top');
  pane.style.top = Math.max(0, ($('.top-search')?.closest('header, .search-row') || $('header.top')).getBoundingClientRect().bottom + 4) + 'px';
  pane.hidden = false;
  pane.innerHTML = searchHtml();
}
function redrawSearch() {
  const pane = $('#searchPane'); if (!pane || pane.hidden) return;
  if (state.sTop) { pane.innerHTML = searchHtml(); return; }
  const pos = pane.querySelector('#sQ')?.selectionStart;
  pane.innerHTML = searchHtml();
  const inp = pane.querySelector('#sQ'); inp.focus(); if (pos != null) inp.setSelectionRange(pos, pos);
}
function closeSearch() { const pane = $('#searchPane'); if (pane) pane.hidden = true; }
/** Back to search: close what was opened, return to the page and place you were, and show the same results. */
function searchBack() {
  const b = state.searchBack; if (!b) return;
  state.searchBack = null; state.side = null; renderSide(); $('#sBackPill')?.remove();
  if (state.tab !== b.tab) { state.tab = b.tab; render(); }
  window.scrollTo(0, b.y);
  state.sq = b.q; state.sk = b.kind;
  const tq = topQ(); if (tq) { tq.value = b.q; tq.focus(); showTopResults(); } else { openSearch(); const i = $('#sQ'); if (i) { i.value = b.q; redrawSearch(); } }
}
function searchBackPill() {
  $('#sBackPill')?.remove(); if (!state.searchBack || state.side) return;
  document.body.insertAdjacentHTML('beforeend', `<button type="button" id="sBackPill" class="s-back-pill" data-act="searchBack">${ico('fa:chevron-left')} Back to search</button>`);
  setTimeout(() => $('#sBackPill')?.remove(), 15000);
}
async function searchGo(i) {
  const d = (state.sres || [])[i]; if (!d) return;
  state.searchBack = { q: state.sq || '', kind: state.sk, tab: state.tab, y: window.scrollY };
  state.fromSearch = true; setTimeout(() => { state.fromSearch = false; searchBackPill(); }, 0);
  closeSearch();
  if (d.kind === 'rules' && String(d.id).startsWith('eq:')) { const name = d.id.slice(3), r = Q.mundane(Q.equipmentTables(LB()), name);
    const v = await ask(name, `<p class="muted">${esc([r?.category, r?.damage && `${r.damage} ${r.damageType}`, (r?.properties || []).join(', '), r?.cost != null ? gpText(r.cost) : '', r?.weight != null ? lb(r.weight) : ''].filter(Boolean).join(' · '))}</p>${r?.text ? `<div class="txt rt">${renderDesc(r.text, descCtx())}</div>` : ''}`, [{ label: 'Close', value: null }, { label: 'Add to party inventory', value: 'party' }, ...(CL() ? [{ label: 'Add to inventory', value: 'add', kind: 'primary' }] : [])]);
    if (v === 'add') addFromSearch(d.id);
    if (v === 'party') addToParty(name);
    return; }
  if (d.kind === 'rules') { if (!openSide({ kind: 'lib', id: d.id })) { const e = LB().byId(d.id); ask(e.name, `<div class="txt rt">${renderDesc(e.text || '', descCtx())}</div>`); } return; }
  const g = d.go;
  if (g.sel) {
    // A number on the Stats column: show the column (or page) and flash the card.
    if (isWide() && hiddenCols().has('stats')) { const h = hiddenCols(); h.delete('stats'); localStorage.setItem('elarun.sheet.hideCols', JSON.stringify([...h])); applyHiddenCols(); render(); }
    else if (!isWide() && state.tab !== 'stats') { state.tab = 'stats'; render(); }
    const el = document.querySelector(g.sel); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
    return;
  }
  if (g.tab && state.tab !== g.tab && !(g.tab === 'trackers' && isWider())) { state.tab = g.tab; render(); }
  if (!openSide(g.side)) {
    const el = g.side.kind === 'details' ? document.querySelector(`[data-side="${CSS.escape(g.side.id)}"]`) : null;
    if (el) { el.open = true; el.scrollIntoView({ block: 'center' }); }
  }
}

/* ----- resizable columns and side panel, as the DM reference: drag the edge, double-click to reset ----- */
const SPLIT = { stats: ['--w-stats', 240, 640], trk: ['--w-trk', 240, 720], detail: ['--w-detail', 300, 1000] };
function applySplits() { for (const [k, [v]] of Object.entries(SPLIT)) { const w = +lsGet('w.' + k, 0); if (w) document.documentElement.style.setProperty(v, w + 'px'); } }
function onSplitDown(ev) {
  const bar = ev.target.closest('[data-split]'); if (!bar) return;
  ev.preventDefault(); ev.stopPropagation();
  const k = bar.dataset.split, [v, lo, hi] = SPLIT[k], main = $('#main').getBoundingClientRect();
  bar.setPointerCapture(ev.pointerId); bar.classList.add('drag'); document.body.classList.add('resizing');
  const move = (e) => {
    let w = k === 'stats' ? e.clientX - main.left - 10 : k === 'trk' ? main.right - e.clientX - 10 : window.innerWidth - e.clientX;
    w = Math.round(Math.max(lo, Math.min(hi, k === 'detail' ? Math.min(w, window.innerWidth - 240) : w)));
    document.documentElement.style.setProperty(v, w + 'px');
  };
  const up = () => { bar.classList.remove('drag'); document.body.classList.remove('resizing'); bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up);
    const w = parseInt(document.documentElement.style.getPropertyValue(v), 10); if (w) lsSet('w.' + k, String(w)); };
  bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
}
function onSplitReset(ev) { const bar = ev.target.closest('[data-split]'); if (!bar) return; const k = bar.dataset.split; document.documentElement.style.removeProperty(SPLIT[k][0]); lsSet('w.' + k, ''); }

/** Spell slots remaining, in Quick stats (tap a box to use or get back a slot), with Pact Magic slots. */
function slotsQsHtml() {
  const c = state.char, left = P.slotsLeft(c, D);
  const lv = D.slots.map((n, k) => ({ n, k: k + 1, left: left.regular[k] })).filter((x) => x.n);
  if (!lv.length && !left.pact) return '';
  const tot = lv.reduce((t, x) => t + x.n, 0) + (left.pact ? left.pact.count : 0), have = lv.reduce((t, x) => t + x.left, 0) + (left.pact ? left.pact.left : 0);
  const rows = lv.map((x) => `<div class="qs-slot" style="--lc:${LEVEL_COLOURS[x.k] || '#8a8aaa'}"><span class="qs-sl">${ORD[x.k]}</span><span class="pips">${Array.from({ length: x.n }, (_, i) => `<button class="pip sq" data-act="slot" data-level="${x.k}" data-i="${i}" aria-pressed="${i < x.n - x.left}" aria-label="Level ${x.k} slot ${i + 1}"></button>`).join('')}</span><span class="qs-sn num">${x.left}/${x.n}</span></div>`).join('')
    + (left.pact ? `<div class="qs-slot pact"><span class="qs-sl">Pact ${ORD[left.pact.level]}</span><span class="pips">${Array.from({ length: left.pact.count }, (_, i) => `<button class="pip sq pact" data-act="slot" data-level="pact" data-i="${i}" aria-pressed="${i < left.pact.count - left.pact.left}" aria-label="Pact slot ${i + 1}"></button>`).join('')}</span><span class="qs-sn num">${left.pact.left}/${left.pact.count}</span></div>` : '');
  return `<div class="card slots-card"><h3><span class="grow">Spell slots</span><span class="num sl-left">${have}/${tot} left</span></h3><div class="qs-slotrows">${rows}</div></div>`;
}

/** Conditions and Exhaustion, as the old sheet's "+ Condition / Exhaustion" box: highlighted while you have
    any, each one with an info button (a tap, not a hover, so it works on a phone). */
/** A Sojourner's Harmonic Spirits: pick as many as the class table gives; tap a name to pick it, i for what it gives. */
function spiritsCardHtml() {
  const c = CL(), lib = LB();
  if (!lib || !sojournerLevel(c)) return '';
  const n = spiritCount(c, lib), mine = chosenSpirits(c, lib), on = new Set(mine.map((x) => fold(x.name)));
  const away = new Set((c.spiritsAway || []).map(fold));
  const left = n - mine.length;
  const open = state.folds?.spirits ?? (left > 0);
  const tip = (x) => `${x.benefitName ? x.benefitName + ': ' : ''}${x.benefit}${x.cantrip ? ` Bonus cantrip: ${x.cantrip}.` : ''}`;
  const chips = mine.map((x) => `<button class="cchip sp-chip" data-act="spiritInfo" data-name="${esc(x.name)}" title="${esc(tip(x))}">The ${esc(x.name)}${away.has(fold(x.name)) ? ' <span class="small">→ ally</span>' : ''} <span class="ci-i">i</span></button>`).join('');
  return `<div class="qs-fold spirit-box${left > 0 ? ' sp-need' : ''}"><div class="sp-head"><span class="grow">✦ Harmonic Spirits</span><span class="small ${left > 0 ? 'sp-left' : 'muted'}">${left > 0 ? `${mine.length}/${n} · choose ${left}` : left < 0 ? `${mine.length}/${n} · ${-left} too many` : `${mine.length}/${n}`}</span></div>
    ${mine.length ? `<div class="cchips">${chips}</div>` : ''}
    <details class="sp-pick" data-fold="spirits"${open ? ' open' : ''}><summary>${mine.length ? 'Change spirits' : 'Choose your spirits'} <span class="muted">▾</span></summary>
    <div class="conds sp-all">${spiritDefs(lib).map((x) => `<span class="cgrp${on.has(fold(x.name)) ? ' on' : ''}" title="${esc(tip(x))}"><button data-act="spirit" data-name="${esc(x.name)}" aria-pressed="${on.has(fold(x.name))}">${esc(x.name)}</button><button class="ci" data-act="spiritInfo" data-name="${esc(x.name)}" aria-label="What the ${esc(x.name)} gives">i</button></span>`).join('')}</div>
    </details></div>`;
}
/** Level up: pick Harmonic Spirits from the list (each with what it gives); they go on the Harmonic Spirits card. */
async function chooseSpiritsDialog(p, about, later, g = [p]) {
  const c = CL(), lib = LB(), have = new Set((c.spirits || []).map(fold));
  const room = Math.max(0, spiritCount(c, lib) - have.size);
  const n = Math.min(g.reduce((a, x) => a + (x.count || 1), 0), room);   // every level's spirits in one go
  const finish = (ch) => { for (const x of g) ch = L.completePending(ch, x.id).character; return ch; };
  if (!n) { await apply({ character: finish(CL()), events: [] }); return 'done'; }
  const row = (x) => { const mine = have.has(fold(x.name));
    return `<div class="opt-row"><input type="checkbox" data-spirit="${esc(x.name)}" ${mine ? 'checked disabled' : ''} aria-label="The ${esc(x.name)}"><details class="opt"><summary><span><b>The ${esc(x.name)}</b>${mine ? ' <span class="pill sm">Yours</span>' : ''} <span class="muted small" style="display:block">${esc(x.benefitName)}${x.cantrip ? ' · ' + esc(x.cantrip) : ''}</span></span></summary>
      <p class="muted"><i>${esc(x.blurb)}</i></p>${x.cantrip ? `<p><b>Bonus cantrip.</b> ${esc(x.cantrip)}</p>` : ''}<p><b>${esc(x.benefitName || 'Benefit')}.</b> ${esc(x.benefit)}</p>
      ${x.spells.length ? `<p><b>Expanded spells:</b> ${x.spells.map((y) => `${esc(y.name)} <span class="muted small">(${y.level})</span>`).join(', ')}</p>` : ''}</details></div>`; };
  const picked = () => [...document.querySelectorAll('#dlgBody [data-spirit]:checked:not([disabled])')].map((x) => x.dataset.spirit);
  const v = await ask(`${p.feature || 'Harmonic Spirits'}: choose ${plural(n, 'spirit')}`, `<p class="small muted">Tap a name for what it gives. Your spirits show on the Harmonic Spirits card above your spell slots.</p><div class="choice">${spiritDefs(lib).map(row).join('')}</div>${about}`,
    [...later, { label: doneLabel(), value: 'ok', kind: 'primary' }], {
      onOpen: (body) => body.addEventListener('change', () => { const k = picked().length; body.querySelectorAll('[data-spirit]:not(:checked)').forEach((x) => { if (!have.has(fold(x.dataset.spirit))) x.disabled = k >= n; }); }),
    });
  if (v !== 'ok') return v || 'later';
  const add = picked().slice(0, n);
  if (add.length < n && !(await ask('Fewer spirits', `<p>You chose ${add.length} of ${n}. Pick the rest later on the Harmonic Spirits card?</p>`, [{ label: 'Back', value: null }, { label: 'Yes', value: 'ok', kind: 'primary' }]))) return chooseSpiritsDialog(p, about, later, g);
  let next = JSON.parse(JSON.stringify(CL()));
  next.spirits = [...(next.spirits || []), ...add];
  next = finish(next);
  await apply({ character: next, events: [] });
  return 'done';
}
function toggleSpirit(name) {
  const c = CL(), lib = LB(), n = spiritCount(c, lib);
  const has = (c.spirits || []).some((x) => fold(x) === fold(name));
  if (!has && (c.spirits || []).length >= n) { toast(`You have ${plural(n, 'spirit')} at Sojourner ${sojournerLevel(c)}: remove one first.`, 'warn'); return false; }
  const next = JSON.parse(JSON.stringify(c));
  next.spirits = has ? next.spirits.filter((x) => fold(x) !== fold(name)) : [...(next.spirits || []), name];
  if (has) next.spiritsAway = (next.spiritsAway || []).filter((x) => fold(x) !== fold(name));
  apply({ character: next });
  return true;
}
function spiritDialog(name) {
  const c = CL(), lib = LB(), s = spiritDefs(lib).find((x) => fold(x.name) === fold(name));
  if (!s) return;
  const lv = sojournerLevel(c), mine = (c.spirits || []).some((x) => fold(x) === fold(s.name));
  const away = (c.spiritsAway || []).some((x) => fold(x) === fold(s.name));
  const sp = (nm) => { const e = lib.find('spell', nm); return e ? `<b title="${esc(spellGist(e))}">${esc(e.name)}</b>` : `${esc(nm)} <span class="small muted">(not in your database)</span>`; };
  const rows = s.spells.map((x) => `<tr class="${x.level <= lv ? '' : 'muted'}"><td>${x.level}</td><td>${sp(x.name)}${x.level > lv ? ' <span class="small">(at Sojourner ' + x.level + ')</span>' : ''}</td></tr>`).join('');
  const html = `<p class="muted"><i>${esc(s.blurb)}</i></p>
    ${s.cantrip ? `<p><b>Bonus cantrip.</b> ${sp(s.cantrip)}: yours while you have this spirit, not counted against your cantrips.</p>` : ''}
    <p><b>${esc(s.benefitName || 'Benefit')}.</b> ${esc(s.benefit)}</p>
    <p class="small muted">${hasNexus(c) ? 'Harmonic Nexus: you keep this benefit even while the spirit drifts with someone else.' : 'You have this benefit while the spirit drifts with you. Spiritual Drift: a Bonus Action sends it to a willing creature within 120 ft.'}</p>
    ${rows ? `<p><b>Expanded spells</b> <span class="small muted">(added to your Sojourner spell list)</span></p><table class="sp-tbl"><tr><th>Sojourner level</th><th>Spell</th></tr>${rows}</table>` : ''}`;
  const btns = [mine ? { label: 'Remove spirit', value: 'rm', kind: 'danger' } : { label: 'Choose this spirit', value: 'add', kind: 'primary' }];
  if (mine && !hasNexus(c)) btns.push({ label: away ? 'Back with you' : 'Drifting with an ally', value: 'away' });
  btns.push({ label: 'Close', value: null });
  ask(`The ${s.name}`, html, btns).then((v) => {
    if (v === 'add' || v === 'rm') toggleSpirit(s.name);
    else if (v === 'away') {
      const next = JSON.parse(JSON.stringify(c));
      next.spiritsAway = away ? (next.spiritsAway || []).filter((x) => fold(x) !== fold(s.name)) : [...(next.spiritsAway || []), s.name];
      apply({ character: next });
    }
  });
}
function conditionsHtml(conds, flat = false) {
  const on = conds.size || D.exhaustion;
  const chips = [...conds].map((x) => `<button class="cchip" data-act="condInfo" data-name="${esc(x)}" title="What ${esc(x)} does">${esc(x)} <span class="ci-i">i</span></button>`).join('')
    + (D.exhaustion ? `<button class="cchip" data-act="condInfo" data-name="Exhaustion">Exhaustion ${D.exhaustion} <span class="ci-i">i</span></button>` : '');
  const open = flat || (state.folds?.cond ?? false);
  return `<details class="qs-fold cond-box${on ? ' has-cond' : ''}${flat ? ' cond-flat' : ''}" data-fold="cond"${open ? ' open' : ''}><summary><span class="grow">${on ? '⚠ Conditions' : '+ Condition / Exhaustion'}</span>${on ? '' : '<span class="small muted">None</span>'}</summary>
      ${on ? `<div class="cchips">${chips}</div><div class="cond-sep"><span>All conditions</span></div>` : ''}
      <div class="conds">${CONDITIONS.map((x) => `<span class="cgrp${conds.has(x) ? ' on' : ''}"><button data-act="cond" data-name="${x}" aria-pressed="${conds.has(x)}">${x}</button><button class="ci" data-act="condInfo" data-name="${x}" aria-label="What ${x} does">i</button></span>`).join('')}</div>
      <div class="track${D.exhaustion ? ' exh-on' : ''}" style="margin-top:8px"><span><span class="name">Exhaustion</span> <button class="ci" data-act="condInfo" data-name="Exhaustion" aria-label="What Exhaustion does">i</button> <span class="sub">${D.exhaustion ? `${D.d20Penalty} to d20 Tests, −${5 * D.exhaustion} ft Speed` : 'None'}</span></span><span class="pips">${[1, 2, 3, 4, 5, 6].map((n) => `<button class="pip fail" data-act="exh" data-n="${n}" aria-pressed="${n <= D.exhaustion}" aria-label="Exhaustion ${n}"></button>`).join('')}</span></div></details>
`;
}
/* Short reminders, used only when the library doesn't have the condition's rule yet (an older library). */
const CONDITION_SHORT = {
  Blinded: 'You can’t see, and fail any ability check that needs sight. Attack rolls against you have Advantage; your attack rolls have Disadvantage.',
  Charmed: 'You can’t attack the charmer or target it with damaging abilities or magical effects. The charmer has Advantage on ability checks to interact with you socially.',
  Deafened: 'You can’t hear, and fail any ability check that needs hearing.',
  Exhaustion: 'Cumulative, levels 1 to 6. Each level gives −2 to your d20 Tests and −5 feet of Speed. You die at level 6. A Long Rest removes one level.',
  Frightened: 'Disadvantage on ability checks and attack rolls while the source of your fear is in sight. You can’t willingly move closer to it.',
  Grappled: 'Your Speed is 0. Disadvantage on attack rolls against anything but the grappler. The grappler can drag or carry you.',
  Incapacitated: 'You can’t take actions, Bonus Actions or Reactions, and you can’t speak. Concentration ends. Disadvantage on Initiative.',
  Invisible: 'Advantage on Initiative. Attack rolls against you have Disadvantage and yours have Advantage, unless the other creature can somehow see you.',
  Paralyzed: 'Incapacitated, Speed 0. You fail Strength and Dexterity saves. Attack rolls against you have Advantage, and hits from within 5 feet are critical hits.',
  Petrified: 'Turned to stone: Incapacitated, Speed 0. Attack rolls against you have Advantage. You fail Strength and Dexterity saves, resist all damage and can’t be Poisoned.',
  Poisoned: 'Disadvantage on attack rolls and ability checks.',
  Prone: 'You can only crawl, or stand up using half your Speed. Disadvantage on your attack rolls. Attacks against you have Advantage from within 5 feet, Disadvantage from farther away.',
  Restrained: 'Speed 0. Attack rolls against you have Advantage; yours have Disadvantage. Disadvantage on Dexterity saves.',
  Stunned: 'Incapacitated. You fail Strength and Dexterity saves. Attack rolls against you have Advantage.',
  Unconscious: 'Incapacitated and Prone; you drop what you hold. Speed 0. You fail Strength and Dexterity saves. Attacks against you have Advantage, and hits from within 5 feet are critical hits.',
};
async function conditionInfo(name) {
  const e = LB()?.find('rule', name);
  const ctx = { prof: D.pb, mods: Object.fromEntries(ABILITIES.map((ab) => [ABILITY_NAMES[ab], D.mods[ab]])) };
  const body = e ? `<div class="feat-desc">${renderDesc(e.text || '', ctx)}</div><p class="small muted">${esc(e.source || '')}</p>`
    : `<div class="feat-desc"><p class="fd-intro">${inlineFmt(CONDITION_SHORT[name] || '')}</p></div><p class="small muted">A short reminder: the full rule comes with the next library update (menu → Update library).</p>`;
  const have = name === 'Exhaustion' ? D.exhaustion > 0 : (CL().play?.conditions || []).some((x) => condName(x) === name);
  const v = await ask(name, body, [{ label: 'Close', value: null }, ...(name === 'Exhaustion' ? [] : [{ label: have ? `Remove ${name}` : `I have ${name}`, value: 'toggle', kind: have ? '' : 'primary' }])]);
  if (v === 'toggle') return apply(P.toggleCondition(CL(), name));
}

/** The first class's own die or count, for the numbers bar: { l: 'Bardic Die', v: 'D8', cls }. */
function classDieFirst() {
  const skip = /^(cantrips|prepared spells|weapon mastery|eldritch invocations|plans known|magic items|unarmored movement|favored enemy)$/i;
  for (const k of D.classes) {
    const cols = D.columns[k.cls] || {};
    const pick = Object.entries(cols).find(([, v]) => /^\d*d\d+$/i.test(String(v).trim())) || Object.entries(cols).find(([h, v]) => !skip.test(h) && String(v).trim() && String(v).trim() !== '—');
    if (pick) return { l: pick[0], v: String(pick[1]).toUpperCase(), cls: k.cls };
  }
  return null;
}
/** The class's own die or count next to Prof bonus, as the old sheet's "Bardic die D8". */
function classDieHtml() {
  const skip = /^(cantrips|prepared spells|weapon mastery|eldritch invocations|plans known|magic items|unarmored movement|favored enemy)$/i;
  // Each class's own die or points (multiclass: one box per class), e.g. Sorcery Points and Bardic Die.
  const out = [];
  for (const k of D.classes) {
    const cols = D.columns[k.cls] || {};
    const die = Object.entries(cols).find(([, v]) => /^\d*d\d+$/i.test(String(v).trim()));
    const pick = die || Object.entries(cols).find(([h, v]) => !skip.test(h) && String(v).trim() && String(v).trim() !== '—');
    if (pick) out.push(`<div class="qc" title="${esc(k.cls)}"><span class="l">${esc(pick[0])}</span><span class="v num">${esc(String(pick[1]).toUpperCase())}</span></div>`);
  }
  if (out.length) return out.join('');
  const hd = Object.keys(P.hitDiceLeft(state.char, D));
  return `<div class="qc"><span class="l">Hit die</span><span class="v num">${hd.map((d) => 'D' + d).join(' ')}</span></div>`;
}

/** Adjustments, as the old sheet: AC, Max HP, Temp HP, Speed, Save DC and Initiative Advantage, then rest notes. */
function adjustmentsHtml() {
  const c = state.char, p = c.play || {}, t = p.tempAdjust || {}, hpAdj = +(c.adjust?.hpMax) || 0;
  const cell = (label, k, v, title) => `<label class="adj${v ? ' set' : ''}" title="${title}"><span class="l">${label}</span><span class="adj-in"><input type="number" inputmode="numeric" data-act="qsAdj" data-k="${k}" value="${v || ''}" placeholder="—"><button type="button" data-act="qsAdjReset" data-k="${k}" aria-label="Reset ${label}">↻</button></span></label>`;
  const active = [t.ac ? `AC ${sign(t.ac)}` : '', t.speed ? `Speed ${sign(t.speed)}` : '', t.saveDc ? `Save DC ${sign(t.saveDc)}` : '', hpAdj ? `Max HP ${sign(hpAdj)}` : '', p.initAdv ? 'Init Adv' : ''].filter(Boolean);
  const rn = c.restNotes || {};
  return `<details class="qs-fold" data-fold="adj"${state.folds?.adj ? ' open' : ''}><summary><span class="grow">Adjustments</span>${active.length ? `<span class="small amber">${esc(active.join(' · '))}</span>` : ''}</summary>
    <div class="adj-grid">${cell('AC ±', 'ac', t.ac, 'For this fight: cleared by End battle')}${cell('Max HP ±', 'hpMax', hpAdj, hpAdj ? `Ends: ${(P.HP_MAX_RESETS.find(([k]) => k === (c.adjust?.hpMaxReset || 'never')) || [])[1]}` : 'New changes last until a Long Rest (Set HP exactly to choose)')}${cell('Temp HP', 'temp', +p.temp || 0, 'Temporary hit points')}
      ${cell('Speed ±', 'speed', t.speed, 'For this fight: cleared by End battle')}${cell('Save DC ±', 'saveDc', t.saveDc, 'For this fight: cleared by End battle')}
      <div class="adj${p.initAdv ? ' set' : ''}"><span class="l">Init Adv</span><button type="button" data-act="initAdv" aria-pressed="${!!p.initAdv}">${p.initAdv ? '✓ Adv' : '— No'}</button></div></div>
    <details class="qs-fold sub" data-fold="rest"${state.folds?.rest ? ' open' : ''}><summary><span class="grow">Rest notes</span>${rn.short || rn.long ? '<span class="small muted">Set</span>' : ''}</summary>
      <p class="small muted">Shown when you finish that rest. For things the sheet can't track for you.</p>
      <label class="small">Short Rest<textarea data-act="notes" data-field="short" rows="2" placeholder="e.g. Recharge the Cittern, re-cast Mage Armour">${esc(rn.short || '')}</textarea></label>
      <label class="small">Long Rest<textarea data-act="notes" data-field="long" rows="2">${esc(rn.long || '')}</textarea></label></details>
  </details>`;
}

function deathSavesHtml() {
  const c = state.char, p = c.play || {}, hp = P.currentHp(c, D);
  if (hp > 0 && !p.dead) return '';
  const ds = p.deathSaves || { pass: 0, fail: 0 };
  const dsR = p.dead ? [] : RM.remindersAt(c, LB(), 'deathSave');
  const dsRem = dsR.length ? `<div class="rem-rest"><b>🔔 Reminders</b><ul>${dsR.map((r) => `<li>${r.link ? `<b>${esc(r.link)}:</b> ` : ''}${esc(r.text)}</li>`).join('')}</ul></div>` : '';
  const pips = (kind, n, lab) => `<div class="track"><span class="name">${lab}</span><span class="pips">${[0, 1, 2].map((i) => `<button class="pip ${kind}" data-act="ds" data-kind="${kind}" data-i="${i}" aria-pressed="${i < n}" aria-label="${lab} ${i + 1}"></button>`).join('')}</span></div>`;
  // At the very top of every page while it matters. Dead isn't final: untick a failure (a mistake) or Revive (a spell).
  return `<div class="card ds-card${p.dead ? ' dead' : ''}"><h3><span class="grow">${p.dead ? '💀 Dead' : p.stable ? 'Stable at 0 HP' : 'Death saves'}</span>${p.dead ? '' : '<button class="primary" data-act="deathRoll">Roll</button>'}<button data-act="revive">Revive…</button></h3>
    ${p.dead && p.deadReason === 'Exhaustion 6' ? '<p class="small muted">Died of Exhaustion 6.</p>' : `${pips('pass', ds.pass, 'Successes')}${pips('fail', ds.fail, 'Failures')}`}${dsRem}</div>`;
}

/* ----- Trackers: spell slots and every tracker ----- */
/** All used: rolled dice once each is used (not before they're rolled); a ward never (it can be raised or regain). */
const tkOut = (t) => (t.type === 'ward' ? false : t.type === 'dice' ? t.recorded && !t.left : !t.left);
/** A ward or rolled dice in a few words: "6/12 HP", "Down", "17 · 12", "Not rolled". */
const specialState = (t) => (t.type === 'ward' ? (t.up ? `${t.left}/${t.max} HP` : 'Down') : t.recorded ? (t.rolls.filter((r) => !r.used).map((r) => r.v).join(' · ') || 'All used') : 'Not rolled');
/** Rolled dice (Portent) and wards (Arcane Ward): their own controls, on the Trackers row and in Details. */
const specialCtl = (t) => t.type === 'dice'
      ? (t.recorded
        ? `<span class="tk-dice">${t.rolls.map((r, k) => `<button class="tk-die${r.used ? ' used' : ''}" data-act="tDie" data-key="${esc(t.key)}" data-i="${k}" aria-pressed="${!!r.used}" title="${r.used ? 'Used: tap to take it back' : 'Tap when you use it'}" aria-label="${esc(tkName(t))}: ${r.v}${r.used ? ', used' : ''}">${r.v}</button>`).join('')}</span><span class="tk-c num">${t.left}/${t.max} left</span><button class="sm ghost" data-act="tDiceRec" data-key="${esc(t.key)}" title="Record new rolls" aria-label="Record new rolls">✎</button>`
        : `<button class="sm" data-act="tDiceRec" data-key="${esc(t.key)}">${ico('fa:dice')} Record ${t.max}${esc(t.die)}</button><span class="tk-c">not rolled yet</span>`)
      : t.type === 'ward'
      ? (t.up
        ? `<span class="ward-hp num"><b>${t.left}</b>/${t.max} HP</span><span class="hp-bar ward-bar"><i style="width:${t.max ? Math.round(t.left / t.max * 100) : 0}%"></i></span><button class="sm" data-act="wardHit" data-key="${esc(t.key)}">− Damage</button><button class="sm" data-act="wardHeal" data-key="${esc(t.key)}">+ Regain</button>`
        : `<button class="sm" data-act="wardRaise" data-key="${esc(t.key)}">Raise (${t.max} HP)</button><span class="tk-c small">Not up: raise it when you cast an Abjuration spell with a spell slot</span>`)
      : '';
function trackersHtml() {
  const c = state.char;
  const left = P.slotsLeft(c, D);
  const slotRows = D.slots.map((n, i) => {
    const used = n - left.regular[i];
    return `<div class="track"><span><span class="name">Level ${i + 1}</span> <span class="sub">${left.regular[i]} of ${n} left</span></span><span class="pips" style="--lc:${LEVEL_COLOURS[i + 1] || '#8a8aaa'}">${Array.from({ length: n }, (_, k) => `<button class="pip" data-act="slot" data-level="${i + 1}" data-i="${k}" aria-pressed="${k >= n - used}" aria-label="Level ${i + 1} slot ${k + 1}"></button>`).join('')}</span></div>`;
  }).join('');
  const pactRow = left.pact ? `<div class="track"><span><span class="name">Pact Magic</span> <span class="sub">level ${left.pact.level} · ${left.pact.left} of ${left.pact.count} left · back on a Short Rest</span></span><span class="pips">${Array.from({ length: left.pact.count }, (_, k) => `<button class="pip pact" data-act="slot" data-level="pact" data-i="${k}" aria-pressed="${k >= left.pact.left}" aria-label="Pact slot ${k + 1}"></button>`).join('')}</span></div>` : '';
  const slotsCard = slotRows || pactRow ? `<div class="card"><h3>Spell slots</h3>${slotRows}${pactRow}</div>` : '';

  // Categories in the player's order (empty ones too, so a new category shows), then Other.
  const catList = c.trackerCats || [];
  const known = new Set(catList.map((x) => String(x.id)));
  const active = D.trackers.filter((t) => t.active);
  const inCat = (id) => active.filter((t) => (id === '' ? !known.has(String(t.category ?? '')) : String(t.category ?? '') === id));
  const rowsNow = state.actRows && state.actRows.length ? state.actRows : (() => { try { return A.actionRows(c, LB(), D); } catch { return []; } })();
  const usedBy = (t) => rowsNow.filter((r) => r.tracker && r.tracker.key === t.key && r.key);
  const trackerRow = (t) => {
    const ub = usedBy(t);
    const acts = lsGet('tkActsHide', false) ? '' : tkActsHtml(t, ub);
    // Dice rolled and recorded (Portent): each roll a button, tapped when used. A ward (Arcane Ward): its Hit Points.
    const ctl = specialCtl(t) || (t.buildUp
      ? `<span class="pool up"><button data-act="tUse" data-key="${esc(t.key)}" data-d="1" aria-label="Spend one" title="Spend one">−</button><input type="number" inputmode="numeric" class="num" data-act="tLeft" data-key="${esc(t.key)}" value="${t.left}" min="0" max="${t.max}" aria-label="${esc(t.label)} held"><button data-act="tUse" data-key="${esc(t.key)}" data-d="-1" aria-label="Gains one" title="It gains one">+</button></span><span class="tk-c num" title="Builds up: + when it gains a charge, − when you spend one">${t.left}/${t.max} held</span>`
      : t.type === 'pool' || t.max > 12
      ? `<span class="pool"><button data-act="tUse" data-key="${esc(t.key)}" data-d="1" aria-label="Use one">−</button><input type="number" inputmode="numeric" class="num" data-act="tLeft" data-key="${esc(t.key)}" value="${t.left}" min="0" max="${t.max}" aria-label="${esc(t.label)} left"><button data-act="tUse" data-key="${esc(t.key)}" data-d="-1" aria-label="Restore one">+</button></span><span class="tk-c num">${t.left}/${t.max} left</span>`
      : `<span class="tk-pips">${Array.from({ length: t.max }, (_, k) => `<button class="tk-pip" data-act="tpip" data-key="${esc(t.key)}" data-i="${k}" aria-pressed="${k >= t.max - t.used}" aria-label="${esc(tkName(t))} ${k + 1}${k >= t.max - t.used ? ' used' : ' left'}"></button>`).join('')}</span><span class="tk-c num" title="${t.used} of ${t.max} used">${esc(usedShort(/:\s*charges$/i.test(t.label || '') ? 'Charges' : 'Uses', t.used, t.max))}</span>`);
    const out = t.left === 0 && t.max > 0 && !t.buildUp && t.type !== 'ward' && !(t.type === 'dice' && !t.recorded);
    const ctlOpen = state.tkCtl === t.key;
    const catOpts = [['', 'Other'], ...(c.trackerCats || []).map((x) => [String(x.id), x.name])].map(([id, n]) => `<option value="${esc(id)}" ${String(t.category ?? '') === id ? 'selected' : ''}>${esc(n)}</option>`).join('');
    return `<div class="tk${out ? ' out' : ''}${t.buildUp ? ' up' : ''}" data-dkind="tk" data-dkey="${esc(t.key)}"><div class="tk-h"><span class="drag" data-drag title="Drag to move" aria-hidden="true">⠿</span><button type="button" class="tk-n" data-act="tInfo" data-key="${esc(t.key)}" title="Details of ${esc(tkFull(t))}">${esc(tkName(t))}${t.nick ? `<small class="tk-orig">${esc(trackerName(t.label))}</small>` : ''}</button><span class="tk-tags">${t.levelFrom || t.maxFormula ? levelChip() : ''}${(t.buildUp ? `<span class="rb up" title="${t.emptyOn ? `Builds up as it gains charges; all lost when you finish a ${t.emptyOn === 'short' ? 'Short or Long' : 'Long'} Rest` : 'Builds up as it gains charges; a rest doesn\'t touch them'}">${t.emptyOn ? (t.emptyOn === 'short' ? '↑ Lost on any rest' : '↑ Lost on Long Rest') : '↑ Builds up'}</span>` : resetChip(t.reset))}</span><button class="icon tk-more" data-act="tkCtl" data-key="${esc(t.key)}" aria-expanded="${ctlOpen}" aria-label="More for ${esc(t.label)}">⋯</button></div>
      <div class="tk-b">${ctl}${out ? '<span class="tk-out small">✓ All used</span>' : ''}</div>${acts}
      ${ctlOpen ? `<div class="tk-ctl"><button class="sm" data-act="tkMove" data-key="${esc(t.key)}" data-d="-1">▲ Up</button><button class="sm" data-act="tkMove" data-key="${esc(t.key)}" data-d="1">▼ Down</button><select class="sm" data-act="tkCat" data-key="${esc(t.key)}" aria-label="Category">${catOpts}</select><button class="sm" data-act="tEdit" data-key="${esc(t.key)}">✎ Edit</button><button class="sm danger" data-act="tkDel" data-key="${esc(t.key)}">✕ Delete</button></div>` : ''}</div>`;
  };
  const catHtml = (id, name, i) => {
    const list = inCat(id), fk = 'tk:' + (id || 'other');
    const ctl = id ? `<span class="tkc-ctl"><button class="icon sm" data-act="tkCatMove" data-id="${esc(id)}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(name)} up">▲</button><button class="icon sm" data-act="tkCatMove" data-id="${esc(id)}" data-d="1" ${i === catList.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(name)} down">▼</button><button class="icon sm" data-act="tkCatMenu" data-id="${esc(id)}" aria-label="Rename or delete ${esc(name)}">⋯</button></span>` : '';
    return `<details class="tk-cat" data-fold="${esc(fk)}" data-dcat="${esc(id)}" ${id ? `data-dkind="tkcat" data-dkey="${esc(id)}"` : ''}${state.folds?.[fk] === false ? '' : ' open'}><summary>${id ? '<span class="drag" data-drag title="Drag to move" aria-hidden="true">⠿</span>' : ''}<span class="t">${esc(name)}</span><span class="muted">${list.length}</span><span class="line"></span>${ctl}</summary>${list.length ? list.map(trackerRow).join('') : '<p class="tk-empty small muted">Empty. Drag a tracker here, or use its ⋯ menu.</p>'}</details>`;
  };
  const tools = `<div class="tk-tools"><button class="primary-soft" data-act="tAdd">+ Add tracker</button><button data-act="tkCatAdd">+ Category</button><button data-act="tkSync" title="Look for trackers your class, subclass, species and feats should have">↻ Find</button>${active.some((t) => usedBy(t).length) ? `<button data-act="tkActsAll" aria-pressed="${!lsGet('tkActsHide', false)}" title="Show or hide the In Actions line on every tracker">${lsGet('tkActsHide', false) ? '▸ Show In Actions' : '▾ Hide In Actions'}</button>` : ''}</div>`;
  const other = inCat('');
  const body = catList.map((k, i) => catHtml(String(k.id), k.name, i)).join('') + (other.length || !catList.length ? catHtml('', catList.length ? 'Uncategorised' : 'Trackers', 0) : '');
  const trackersCard = `<div class="card tk-card"><h3>Trackers</h3>${tools}${active.length || catList.length ? body : '<p class="muted small">No trackers.</p>'}</div>`;
  return trackersCard;   // spell slots live on the Spells page, by each level, as the old sheet
}

/** The actions a tracker is used by, as pills you tap to open; folded to one line if you choose (remembered on this device). */
function tkActsHtml(t, ub) {
  if (!ub.length) return '';
  const m0 = lsGet('tkActsMin', {}), min = !!(m0 && typeof m0 === 'object' && m0[t.key]);
  return `<div class="tk-acts${min ? ' min' : ''}"><button type="button" class="tk-acts-t" data-act="tkActsFold" data-key="${esc(t.key)}" aria-expanded="${!min}" title="${min ? 'Show' : 'Hide'} the actions on this tracker">${min ? '▸' : '▾'} In Actions <span class="muted">${ub.length}</span></button>${min ? '' : ub.map((r) => `<button type="button" class="tk-act" data-act="aInfo" data-key="${esc(r.key)}" title="Open ${esc(r.name)}">${esc(r.name)}${r.spendN > 1 ? ` <b>${r.spendN}</b>` : ''}</button>`).join('')}</div>`;
}
const tkUsedBy = (t) => (state.actRows && state.actRows.length ? state.actRows : (() => { try { return A.actionRows(CL(), LB(), D); } catch { return []; } })()).filter((r) => r.tracker && r.tracker.key === t.key && r.key);

/** Add or edit a tracker by hand, as the old sheet's tracker editor. */
async function trackerEditDialog(key) {
  const c = CL(), t = key ? (c.trackers || []).find((x) => x.key === key) : null;
  const d = key ? D.trackers.find((x) => x.key === key) : null;
  const usesFormula = !!(t && (t.maxFormula || t.column));
  const v = await ask(t ? `Edit: ${tkName(t)}` : 'Add a tracker', `
    ${t && !t.custom ? `<label>Friendly name <input id="teNick" value="${esc(t.nick || '')}" placeholder="${esc(trackerName(t.label))}"></label>
    <p class="small muted">What the sheet shows for it. Leave empty to use its own name. The sheet still knows it as <b>${esc(t.label)}</b>, so it keeps working with its feature.</p>
    <input id="teLabel" type="hidden" value="${esc(t.label)}">`
    : `<label>Name <input id="teLabel" value="${esc(t?.label || '')}" placeholder="e.g. Bardic Inspiration"></label>`}
    <div class="row wrap"><label class="grow">Uses <input id="teMax" type="number" min="0" value="${t ? (t.column ? d?.max ?? 0 : +t.max || d?.max || 0) : 1}" ${usesFormula ? 'disabled' : ''}></label>
      <label class="grow">or a formula <input id="teFormula" value="${esc(t?.maxFormula || '')}" placeholder="PROF, CHA, MAX(1, WIS), LVL*5"></label></div>
    ${t?.column ? `<p class="small muted">Follows the ${esc(t.column.name)} column of the ${esc(t.column.cls)} table. Typing a number or formula replaces that.</p>` : ''}
    <div class="row wrap"><label class="grow">Comes back <select id="teReset">${[['long', 'Long Rest'], ['short', 'Short or Long Rest'], ['short1', 'One on a Short Rest, all on a Long Rest'], ['dawn', 'Dawn'], ...(['dusk', 'midday'].includes(t?.reset) ? [[t.reset, cap(t.reset)]] : []), ['', 'Never (by hand)']].map(([k, l]) => `<option value="${k}" ${(t?.reset ?? 'long') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="grow">Kind <select id="teType">${[['boxes', 'Boxes (uses)'], ['pool', 'A number (pool)'], ['up', 'Builds up (counts up from 0)'], ['dice', 'Rolled dice (like Portent)'], ['ward', 'Ward with Hit Points (like Arcane Ward)']].map(([k, l]) => `<option value="${k}" ${(t?.buildUp ? 'up' : t?.type || 'boxes') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="grow" id="teDieRow" ${t?.type === 'dice' ? '' : 'hidden'}>Die <select id="teDie">${['d4', 'd6', 'd8', 'd10', 'd12', 'd20'].map((x) => `<option ${(t?.die || 'd20') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
    <p class="small muted" id="teKindHelp"></p>
    <div class="row wrap"><label class="grow">Level for formulas <select id="teLvl"><option value="">Character level</option>${D.classes.map((k) => `<option ${t?.levelFrom === k.cls ? 'selected' : ''}>${esc(k.cls)}</option>`).join('')}</select></label>
      <label class="grow">From level <input id="teMin" type="number" min="1" max="20" value="${t?.minLevel || ''}" placeholder="any"></label></div>
    <p id="teNow" class="small fb-now"></p>
    ${formulaHelperHtml()}
    <label>◆ Details link: what its Details button shows ${linkPickerHtml(t?.link || t?.actionLink || '', t?.label || '')}</label>
    <p class="small muted">Formulas by hand: PROF (proficiency bonus), STR…CHA (modifiers), LVL (level), e.g. <code>MAX(1, CHA)</code> or <code>LVL>=17?3:LVL>=13?2:1</code>.</p>`,
  [...(t ? [{ label: 'Delete', value: 'del', kind: 'danger' }] : []), { label: 'Cancel', value: null }, { label: t ? 'Save' : 'Add', value: 'save', kind: 'primary' }], {
    onOpen: (b) => {
      const now = () => {
        const f = b.querySelector('#teFormula').value.trim(), lv = b.querySelector('#teLvl').value;
        b.querySelector('#teMax').disabled = !!f;
        b.querySelector('#teNow').innerHTML = f ? formulaNowHtml(f, lv) : '';
      };
      b.querySelector('#teFormula').addEventListener('input', now);
      b.querySelector('#teLvl').addEventListener('change', now);
      wireFormulaHelper(b, (f) => { b.querySelector('#teFormula').value = f; now(); });
      // What each kind does, and the die for rolled dice.
      const kindHelp = () => {
        const k = b.querySelector('#teType').value;
        b.querySelector('#teDieRow').hidden = k !== 'dice';
        b.querySelector('#teKindHelp').textContent = { up: 'Starts at 0: + when it gains one, − when you spend one. "Comes back" empties it on that rest, or Never keeps it.', dice: 'Uses = how many dice. After the rest it comes back on, you roll them and record each; tap one when you use it. Unused ones are lost.', ward: 'Uses = its Hit Points maximum (a formula such as 2*LVL + INT). Raise it, then damage you take comes off it first. It ends on a Long Rest.' }[k] || '';
      };
      b.querySelector('#teType').addEventListener('change', kindHelp);
      kindHelp(); now();
    },
  });
  if (v === 'del') return trackerDelete(key);
  if (v !== 'save') return;
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  const label = val('teLabel'); if (!label) return toast('A tracker needs a name', 'warn');
  const formula = val('teFormula');
  const kind = val('teType') || 'boxes';
  const patch = { label, ...(document.getElementById('teNick') ? { nick: val('teNick') || null } : {}), reset: val('teReset') || null, type: kind === 'up' ? 'pool' : kind, buildUp: kind === 'up' || undefined, die: kind === 'dice' ? val('teDie') || 'd20' : undefined, levelFrom: val('teLvl') || null, minLevel: +val('teMin') || null, link: val('teLink') || null };
  if (formula || !t?.column || +val('teMax') !== (d?.max ?? 0)) Object.assign(patch, formula ? { maxFormula: formula, max: 0 } : { maxFormula: null, max: Math.max(0, +val('teMax') || 0) });
  // A new build-up tracker starts at 0 held; a ward starts not raised; dice start with none recorded.
  const r = t ? T.editTracker(c, key, patch) : T.addTracker(c, patch);
  if (!t && kind === 'up') { const k = r.events.find((e) => e.type === 'tracker-added')?.key; const d2 = derive(r.character, LB()).trackers.find((x) => x.key === k); if (d2) return apply(P.useTracker(r.character, LB(), k, d2.max)); }
  return apply(r);
}
/* ----- helpers for the tracker editor ----- */
const formulaVars = (levelFrom) => {
  const lvl = levelFrom ? (D.classes.find((k) => k.cls === levelFrom)?.level ?? D.totalLevel) : D.totalLevel;
  return { LVL: lvl, PROF: D.pb, ...D.mods, SPELLDC: D.casting?.[0]?.dc ?? 0, SPELLATK: D.casting?.[0]?.attack ?? 0 };
};
function formulaNowHtml(f, levelFrom) {
  try { return `= <b>${evaluate(f, formulaVars(levelFrom))}</b> for you now${levelFrom ? ` (${esc(levelFrom)} level ${formulaVars(levelFrom).LVL})` : ` (level ${D.totalLevel})`}`; } catch { return '<span class="warn-text">Can’t read that formula</span>'; }
}
/** "Help me write a formula": pick what the number is based on, see the result, then Use it. */
function formulaHelperHtml() {
  const abil = ABILITIES.map((ab) => `<option value="${ab}">${ABILITY_NAMES[ab]} modifier (${sign(D.mods[ab])})</option>`).join('');
  return `<details class="fb"><summary>Help me write a formula</summary>
    <div class="row wrap"><label class="grow">Uses equal to <select id="fbBase"><option value="PROF">Proficiency bonus (${sign(D.pb)})</option>${abil}<option value="LVL">Level</option><option value="LVLx">Level × a number</option><option value="HALFD">Half level, rounded down</option><option value="HALFU">Half level, rounded up</option><option value="N">A fixed number</option></select></label>
      <label style="width:90px">Number <input id="fbN" type="number" min="0" value="5"></label></div>
    <div class="row wrap"><label class="grow">Plus <select id="fbAdd"><option value="">nothing</option><option value="PROF">proficiency bonus</option>${ABILITIES.map((ab) => `<option value="${ab}">${ABILITY_NAMES[ab]} modifier</option>`).join('')}</select></label>
      <label class="row small"><input type="checkbox" id="fbMin" checked> At least 1</label></div>
    <div class="row wrap fb-out"><code id="fbF"></code><span id="fbV" class="small"></span><button type="button" class="primary sm" id="fbUse">Use this</button></div></details>`;
}
function wireFormulaHelper(b, use) {
  const build = () => {
    const base = b.querySelector('#fbBase').value, n = Math.max(0, +b.querySelector('#fbN').value || 0), add = b.querySelector('#fbAdd').value, min = b.querySelector('#fbMin').checked;
    let f = { LVLx: `LVL*${n}`, HALFD: 'FLOOR(LVL/2)', HALFU: 'CEIL(LVL/2)', N: String(n) }[base] || base;
    if (add) f += '+' + add;
    if (min && base !== 'N') f = `MAX(1, ${f})`;
    b.querySelector('#fbN').disabled = !['LVLx', 'N'].includes(base);
    b.querySelector('#fbF').textContent = f;
    b.querySelector('#fbV').innerHTML = formulaNowHtml(f, b.querySelector('#teLvl')?.value || '');
    return f;
  };
  b.querySelector('.fb').addEventListener('input', build);
  b.querySelector('.fb').addEventListener('change', build);
  b.querySelector('#fbUse').addEventListener('click', () => use(build()));
  build();
}
/** Details link: pick the feature, action, item or spell the tracker counts (not typed). */
function linkPickerHtml(current, label) {
  const seen = new Set(), groups = [];
  const group = (name, list) => { const g = list.filter((n) => n && !seen.has(fold(n)) && seen.add(fold(n))); if (g.length) groups.push([name, g]); };
  const rows = state.actRows && state.actRows.length ? state.actRows : A.actionRows(CL(), LB(), D);
  group('Features and traits', allFeatureTexts().map((f) => f.name));
  group('Actions', rows.filter((r) => r.kind === 'feature' || r.kind === 'custom').map((r) => r.name));
  group('Items', [...(CL().inventory || []).map((i) => i.name), ...rows.filter((r) => r.kind === 'item' || r.kind === 'weapon').map((r) => r.name)]);
  group('Spells', characterSpells(CL(), LB()).map((x) => x.name));
  const cur = current && !seen.has(fold(current)) ? `<option value="${esc(current)}" selected>${esc(current)}</option>` : '';
  return `<select id="teLink"><option value="">Match by name${label ? ` (“${esc(label)}”)` : ''}</option>${cur}${groups.map(([g, list]) => `<optgroup label="${esc(g)}">${list.sort((a, b) => a.localeCompare(b)).map((n) => `<option value="${esc(n)}" ${fold(n) === fold(current) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</optgroup>`).join('')}</select>`;
}
async function trackerDelete(key) {
  const t = (CL().trackers || []).find((x) => x.key === key);
  if (!t) return;
  const sure = await ask('Delete tracker?', `<p>Delete <b>${esc(tkFull(t))}</b>?${t.custom ? '' : ' The sheet made this one from your features; it won’t add it again. You can add it back by hand.'}</p>`, [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'danger' }]);
  if (!sure) return;
  state.tkCtl = null;
  return apply(T.deleteTracker(CL(), key));
}

async function trackerCategoryMenu(id) {
  const k = (CL().trackerCats || []).find((x) => String(x.id) === String(id));
  if (!k) return;
  let n = k.name;
  const v = await ask(`Category: ${k.name}`, `<label>Name <input id="tcRen" value="${esc(k.name)}"></label><p class="small muted">Deleting a category moves its trackers to Other. Drag the ⠿ handle on a heading or tracker to reorder.</p>`,
    [{ label: 'Delete', value: 'del', kind: 'danger' }, { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }],
    { onOpen: (b) => { const i = b.querySelector('#tcRen'); i.focus(); i.select(); i.addEventListener('input', () => { n = i.value.trim(); }); } });
  if (v === 'del') return apply(T.deleteCategory(CL(), id));
  if (v === 'save' && n && n !== k.name) return apply(T.renameCategory(CL(), id, n));
}

/* ----- Actions, as the old sheet: casting line, Quick ref, Modes, then every action grouped by Action,
   Bonus action, Reaction, Other and Additional features ----- */
const ACT_FILTERS = [['all', 'All'], ['weapon', 'Weapon'], ['spell', 'Spell'], ['item', 'Item'], ['feature', 'Feature'], ['other', 'Other']];
const ACT_TYPES = [['all', 'All'], ['action', 'Action'], ['bonus', 'Bonus Action'], ['reaction', 'Reaction'], ['other', 'Other']];
const ACT_COLS = [['range', 'Range'], ['hit', 'Hit/DC'], ['eff', 'Effect'], ['comp', 'Comp.']];
const KIND_SUBS = [['weapon', 'Weapons'], ['item', 'Items'], ['spell', 'Spells'], ['feature', 'Features']];
const lsGet = (k, d) => { try { const v = localStorage.getItem('elarun.sheet.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem('elarun.sheet.' + k, JSON.stringify(v)); } catch { /* blocked */ } };
const kindOf = (r) => r.kind === 'custom' ? 'feature' : r.kind;
/** As the old sheet: starred first, then weapons, items, spells (by level), features; A to Z within each. */
/** flat (no sub-headings): weapons and items are one list, so the order reads as it is: rarest first, then A-Z. */
function sortActs(list, { flat = false } = {}) {
  const ko = { weapon: 0, item: flat ? 0 : 1, spell: 2, feature: 3 };
  const lvl = (r) => r.tag === 'Cantrip' ? 0 : parseInt(r.tag, 10) || 0;
  // Weapons and items: rarest first (Legendary … Common, then mundane), then A-Z.
  return [...list].sort((x, y) => (y.starred - x.starred) || ((ko[kindOf(x)] ?? 4) - (ko[kindOf(y)] ?? 4)) || (kindOf(x) === 'spell' ? lvl(x) - lvl(y) : 0) || ((y.rarity || 0) - (x.rarity || 0)) || x.name.localeCompare(y.name));
}
const tbBtn = (act, icon, label, on = false, extra = '') => `<button type="button" class="tb${on ? ' on' : ''}" data-act="${act}" ${extra}><span class="tb-i">${icon}</span><span class="tb-l">${label}</span></button>`;
function actionsHtml() {
  const rows = state.actRows = A.actionRows(state.char, state.lib, D);
  const f = state.actFilter || 'all', t = state.actType || 'all';
  const shown = rows.filter((r) => (f === 'all' || kindOf(r) === f || (f === 'other' && !['weapon', 'spell', 'item', 'feature'].includes(kindOf(r))))
    && (t === 'all' || r.group === t || (t === 'other' && !['action', 'bonus', 'reaction'].includes(r.group))));
  const quickList = sortActs(rows.filter((r) => r.quick && !r.hidden));
  const qOpen = state.folds?.qref ?? true;
  // Nothing pinned: no empty box, just a one-line tip until it's dismissed.
  const quick = !quickList.length ? (lsGet('qrTipSeen', false) ? '' : `<div class="qr-tip small muted"><span>${ico('fa:thumbtack')} Tap the <i class="qdot-i"></i> dot on any row to pin it to a <b>Quick ref</b> box here.</span><button type="button" class="icon" data-act="qrTip" aria-label="Got it">${ico('fa:xmark')}</button></div>`)
    : `<details class="card act-qr" data-fold="qref"${qOpen ? ' open' : ''}><summary><span class="grow">▸ Quick ref · ${plural(quickList.length, 'item')}</span><span class="muted">${qOpen ? '▾' : '▸'}</span></summary>${quickList.length ? `<div class="qr-grid">${quickList.map((r) => `<button class="qr t-${kindOf(r)}" data-act="aInfo" data-key="${esc(r.key)}"><span class="qk">${esc(r.kind === 'spell' ? 'Spell' : r.tag)}</span><span class="qn">${esc(r.name)}</span>${r.tracker ? `<span class="qu num">${r.tracker.left}/${r.tracker.max}</span>` : ''}<i class="qdot${r.tracker && !r.tracker.left ? ' out' : ''}"></i></button>`).join('')}</div>` : '<p class="small muted qr-empty">Tap the <i class="qdot-i"></i> dot on any row below to pin it here.</p>'}</details>`;
  const modes = rows.filter((r) => r.mode && !r.hidden);
  const mOpen = state.folds?.modes ?? true;
  const modesCard = modes.length ? `<details class="card act-modes" data-fold="modes"${mOpen ? ' open' : ''}><summary><span class="grow">⚡ Modes</span><span>${mOpen ? '▾' : '▸'}</span></summary><div class="row wrap">${modes.map((r) => `<button class="mode-btn" data-act="aMode" data-key="${esc(r.key)}" aria-pressed="${r.modeOn}" title="${esc(modeSummary(r.mode))}"><span class="mb-n">⚡ ${esc(r.mode.label || r.name)}${r.modeOn ? ' <b class="mb-on">ON</b>' : ''}</span>${modeSummary(r.mode) ? `<span class="mb-s">${esc(modeSummary(r.mode))}</span>` : ''}</button>`).join('')}</div></details>` : '';
  const filtersOpen = !!state.actFiltersOpen, cards = false, flat = true;   // grouping by kind (weapons, items, spells) is off for now: one sorted list per group
  const hide = new Set(lsGet('actCols', []));
  const anyOpen = A.GROUPS.some(([g]) => state.folds?.['ag:' + g] !== false);
  const colsPanel = `<details class="tb-drop tb-view" id="actCols"><summary class="tb"><span class="tb-i">☰</span><span class="tb-l">View</span></summary><div class="tb-menu">${viewTop('act')}<p class="tbm-h">Columns</p>${ACT_COLS.map(([k, l]) => `<label class="row"><input type="checkbox" data-act="aCol" data-col="${k}" ${hide.has(k) ? '' : 'checked'}> ${l}</label>`).join('')}${rowLookHtml(['act'])}<button type="button" data-act="colReset" data-tbl="act">Reset column widths</button>${spacingHtml('actions')}</div></details>`;
  const toolsPanel = `<details class="tb-drop" id="actTools"><summary class="tb"><span class="tb-i">⚙</span><span class="tb-l">Tools ▾</span></summary><div class="tb-menu">
    <button type="button" data-act="aScroll" aria-pressed="${lsGet('actScroll', false)}" title="On a phone: one line per row, as a table you scroll sideways">${lsGet('actScroll', false) ? '●' : '○'} Wide rows (scroll sideways)</button>
    <button type="button" data-act="aShowHidden" aria-pressed="${!!state.actShowHidden}">${state.actShowHidden ? '●' : '○'} Show hidden rows</button>
    <button type="button" data-act="aAdd">+ Add an action</button><button type="button" data-act="aWeapon">+ Add a weapon</button></div></details>`;
  const pills = (list, cur, act) => list.map(([k, l]) => `<button type="button" data-act="${act}" data-f="${k}" aria-pressed="${cur === k}">${l}</button>`).join('');
  const toolbar = `<input id="actQ" class="act-q" type="search" placeholder="Search actions…" aria-label="Search actions" value="${esc(state.actQ || '')}">
    <div class="act-tb">${tbBtn('aFilters', '⊟', 'Filters', filtersOpen || f !== 'all' || t !== 'all')}${tbBtn('aCollapse', anyOpen ? '⊟' : '⊞', anyOpen ? 'Collapse' : 'Expand')}<span class="grow"></span>${colsPanel}${toolsPanel}</div>
    ${filtersOpen ? `<div class="act-pills k">${pills(ACT_FILTERS, f, 'aFilter')}</div><div class="act-pills a">${pills(ACT_TYPES, t, 'aType')}</div>` : ''}`;
  const head = `<div class="ar ar-head"><span class="c-pin"></span><span class="an">Name${cwHandle('act', 'an')}</span>${ACT_COLS.filter(([k]) => !hide.has(k)).map(([k, l]) => `<span class="c-${k}">${l}${cwHandle('act', k)}</span>`).join('')}<span class="c-btn"></span></div>`;
  // New rows (v128), unless Wide rows (scroll sideways) is on: then the old one-line table.
  const nr = !cards && !lsGet('actScroll', false);
  const one = (r) => cards ? actionCardHtml(r) : nr ? actionRowNew(r, hide) : actionRowHtml(r, hide);
  // A heading the first time each kind shows in a group (weapons: Range · Hit · Damage; spells: Range · Hit/DC · Effect), not over every change.
  const withHeads = (list) => { if (!nr) return list.map(one).join(''); const seen = new Set(); return list.map((r) => { const useCol = !(r.kind === 'spell' && r.spellIndex != null) && ((r.tracker && !r.castCost) || r.mode || (r.kind === 'weapon' && r.attackKey && !r.tracker) || (!r.tracker && !noEcoUse(r) && (r.group === 'bonus' || r.group === 'reaction' || (r.group === 'action' && r.kind !== 'weapon')))); const kk = r.kind === 'weapon' ? 'weapon' : r.kind === 'spell' && r.spellIndex != null ? 'spell' : (r.hit || r.range || r.area || r.effects.length) && useCol ? 'spell' : (r.hit || r.range || r.area) ? 'other' : null; const h = kk && !seen.has(kk) ? nrHead(kk, hide) : ''; if (kk) seen.add(kk); return h + one(r); }).join(''); };
  const body = (list) => {
    const subs0 = KIND_SUBS.filter(([k]) => list.some((r) => kindOf(r) === k));
    const sorted = sortActs(list, { flat: flat || subs0.length <= 1 });
    const subs = KIND_SUBS.filter(([k]) => sorted.some((r) => kindOf(r) === k));
    if (flat || subs.length <= 1) return withHeads(sorted);
    return withHeads([...subs.flatMap(([k]) => sorted.filter((r) => kindOf(r) === k)), ...sorted.filter((r) => !KIND_SUBS.some(([k]) => k === kindOf(r)))]);
  };
  // As the old sheet: one line per row; on a narrow screen the table scrolls sideways rather than wrapping.
  const wrap = (inner) => cards ? `<div class="ac-grid">${inner}</div>` : nr ? `<div class="ar-tbl nrt">${inner}</div>` : `<div class="ar-scroll"><div class="ar-tbl">${head + inner}</div></div>`;
  const groups = A.GROUPS.map(([g, label]) => {
    const list = shown.filter((r) => r.group === g && (!r.hidden || state.actShowHidden));
    if (!list.length) return '';
    const open = state.folds?.['ag:' + g] !== false;
    return `<details class="act-group" data-fold="ag:${g}"${open ? ' open' : ''}><summary><span class="chev">${open ? '▾' : '▸'}</span> ${esc(label)} <span class="muted">${list.length}</span></summary>${wrap(body(list))}</details>`;
  }).join('');
  const hidden = shown.filter((r) => r.hidden);
  const hiddenHtml = hidden.length && !state.actShowHidden ? `<p class="small muted act-hid">${plural(hidden.length, 'row')} hidden${hidden.some((r) => r.modeOff) ? ` (${hidden.filter((r) => r.modeOff).length} until a mode is on)` : ''}. <button class="linkish" data-act="aShowHidden">Show</button></p>` : '';
  return quick + modesCard + `<div class="card act-card v-${listView('act')}${cards ? ' cards' : ''}" data-cwbox="act" style="${cwStyle('act')}">${toolbar}${groups || '<p class="muted">Nothing here.</p>'}${hiddenHtml}</div>` + playCompanionsHtml();
}
/** One search box for everything: what's typed in the top box also filters the page you're on (Actions, Spells,
 *  Items, Features), as their own boxes did. Returns how many rows on the page match (null: not a page it filters). */
const PAGE_Q_TABS = { actions: '.act-card .ar:not(.ar-head)', spells: '.sp-card .spr', items: '.it-row', features: '.ft-row' };
// The search no longer filters the page: it counts what matches here and offers Jump to.
function setPageQuery(v) { state.pageQ = v; return pageMatches().length; }
const pageMatches = () => { const sel = PAGE_Q_TABS[state.tab], q = fold(String(state.pageQ || '').trim()); return sel && q ? [...document.querySelectorAll(`#main ${sel}`)].filter((r) => (r.dataset.name || fold(r.textContent)).includes(q)) : []; };
function jumpToMatches() {
  const hits = pageMatches(); if (!hits.length) return;
  for (const r of hits) { r.closest('details')?.setAttribute('open', ''); r.classList.remove('q-hit'); void r.offsetWidth; r.classList.add('q-hit'); }
  hits[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => hits.forEach((r) => r.classList.remove('q-hit')), 4000);
}
function filterPage() {
  const q = fold((state.actQ || '').trim());
  applyActSearch();
  document.querySelectorAll('.it-row').forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
  document.querySelectorAll('.ft-row').forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
  document.querySelectorAll('.ft-card').forEach((g) => { g.hidden = !!q && !g.querySelector('.ft-row:not([hidden])'); });
  if (q) document.querySelectorAll('.ft-grp').forEach((g) => { g.open = true; });
  document.querySelectorAll('.sp-card .spr').forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
  document.querySelectorAll('.sp-card .sp-group').forEach((g) => { g.hidden = !!q && !g.querySelector('.spr:not([hidden])'); });
  const sel = PAGE_Q_TABS[state.tab];
  return sel ? document.querySelectorAll(`#main ${sel}:not([hidden])`).length : null;
}
function applyActSearch() {
  const q = fold((state.actQ || '').trim());
  document.querySelectorAll('.act-card .ar:not(.ar-head)').forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
  document.querySelectorAll('.act-card .act-sub').forEach((h) => { let n = h.nextElementSibling, any = false; while (n && !n.classList.contains('act-sub')) { if (n.classList.contains('ar') && !n.hidden) any = true; n = n.nextElementSibling; } h.hidden = !!q && !any; });
  document.querySelectorAll('.act-card .act-group').forEach((g) => { g.hidden = !!q && !g.querySelector('.ar:not(.ar-head):not([hidden])'); if (q && !g.hidden) g.open = true; });
}
/** Advantage / Disadvantage for one class's spell attacks (a mode can be for "Sorcerer spells" only). */
/** Advantage / Disadvantage for one weapon attack: on every attack, or only on those using its ability, or melee / ranged. */
const atkAdFor = (a) => { const L = D.attackAdLists; if (!L || !a) return D.attackAd?.x === 'none' ? null : D.attackAd?.x || null; const n = netAd([...L.all, ...(L.by[a.ability] || []), ...(L.by[a.ranged ? 'ranged' : 'melee'] || [])]); return n && n.x !== 'none' ? n.x : null; };
const spAdFor = (cls) => { const by = D.spellAttackAdBy || {}; const k = Object.keys(by).find((x) => x.toLowerCase() === String(cls || '').toLowerCase()); const a = k ? by[k] : D.spellAttackAd; return a?.x === 'none' ? null : a?.x || null; };
const modeNum = (v) => (A.isModeDie(v) ? `+${String(v).trim()}` : A.isModeRef(v) ? (/^\s*-/.test(v) ? String(v).trim() : `+${String(v).trim()}`) : sign(+v));
const modeStatLabel = (st, ad = false) => { const [k, a] = String(st).split(':'); const base = ((ad ? A.MODE_AD : A.MODE_STATS).find(([x]) => x === k) || A.MODE_AD.find(([x]) => x === k) || [k, k])[1]; return a ? ({ save: `${a} saves`, check: `${a} checks`, skill: a, passive: `Passive ${a}`, saveDc: `${a} spell save DC` }[k] || a) : base; };
const modeSummary = (m) => [...A.modeEffects(m).map((e) => `${modeStatLabel(e.stat)} ${modeNum(e.value)}${e.only ? ` (${e.only} only)` : ''}`), ...(m.adv || []).filter((x) => x && x.target).map((x) => `${x.x === 'dis' ? 'Disadvantage' : 'Advantage'} on ${modeStatLabel(x.target, true).replace(/^Attack rolls against you$/, 'attack rolls against you')}${x.only ? ` (${x.only} only)` : ''}`), m.resist?.length ? `Resistance to ${m.resist.join(', ')}` : '', m.duration === 'turn' ? 'until your next turn' : '', m.notes || ''].filter(Boolean).join(', ');
/** Switch a mode on or off. A die in its numbers (Defensive Flourish: AC +1d8) is rolled, or typed, as it comes on. */
async function modeToggle(key) {
  const c = CL(), m = A.actionPrefs(c).modes[key] || {}, on = (c.play?.activeModes || []).includes(key), label = m.label || key;
  if (on) { await apply(A.toggleMode(c, key)); toast(`⚡ ${esc(label)} off`); return; }
  // A number its text says you roll (Defensive Flourish: "add the number rolled to your AC") that the mode doesn't have
  // yet: asked for all the same, and kept in the mode from now on.
  const row = actRow(key), fromText = row?.text ? suggestMode(row.text, { columns: D.columns }).effects.filter((e) => e.value === 'die' && !A.modeEffects(m).some((x) => x.stat === e.stat)) : [];
  let mode = m;
  if (fromText.length) { mode = { ...m, effects: [...(m.effects || []), ...fromText.map(({ why, ...x }) => x)] }; await apply(A.setMode(CL(), key, mode)); }
  const dice = A.modeEffects(mode).filter((e) => A.isModeDie(e.value));
  // "die" is the feature's own die as it is now (the Bardic Inspiration die grows with your Bard level).
  const rowsAll = state.actRows && state.actRows.length ? state.actRows : A.actionRows(CL(), LB(), D);
  const namedDie = A.dieNames(row?.text || '').map((n) => rowsAll.find((x) => x !== row && fold(cleanName(x.name)).trim() === n)?.effects?.find((x) => x.dice)?.dice).find(Boolean);
  const ownDie = namedDie || (row?.effects || []).find((x) => x.dice && /^(?:|extra)$/.test(x.type || ''))?.dice || (row?.effects || []).find((x) => x.dice)?.dice || '';
  const dieName = A.dieNames(row?.text || '')[0];
  const exprOf = (e) => (/^\s*die\s*$/i.test(e.value) ? ownDie : e.value);
  const whose = (e) => (/^\s*die\s*$/i.test(e.value) ? (dieName ? `your ${dieName.replace(/\b\w/g, (x) => x.toUpperCase())} die` : 'its die') : '');
  let values = null, until = null;
  // A use it takes as it comes on (a Bardic Inspiration): checked first, not after you've typed your roll.
  const spendT = m.spend ? D.trackers.find((x) => x.key === m.spend) : null;
  if (spendT && spendT.type !== 'ward' && spendT.left < 1) {   // a ward that's down: switching on raises it
    const go = await ask(`⚡ ${label}`, `<p><b>No ${esc(spendT.label)} left</b> (${Math.max(0, spendT.max - spendT.used)}/${spendT.max} left).</p><p class="small muted">Switching it on uses one. Switch it on anyway, for example if your DM allows it?</p>`, [{ label: 'Cancel', value: null }, { label: 'On anyway', value: 'go', kind: 'primary' }]);
    if (go !== 'go') return;
  }
  if (dice.length) {
    const u0 = mode.duration || '';
    const v = await ask(`⚡ ${label}`, `<p class="small">${dice.every((e) => exprOf(e)) ? 'Type what you rolled, or tap Roll for me.' : 'Type what you rolled.'}</p>${dice.map((e) => `<div class="mv-row"><div class="mv-k">${esc(modeStatLabel(e.stat))} + <span class="muted">${[exprOf(e), whose(e)].filter(Boolean).map(esc).join(', ')}</span></div><div class="mv-in"><input type="number" class="num" data-mv="${e.id}" inputmode="numeric" min="0" placeholder="Rolled" aria-label="What you rolled">${exprOf(e) ? `<button type="button" class="sm" data-mroll="${e.id}" data-expr="${esc(exprOf(e))}">🎲 Roll for me</button>` : ''}</div></div>`).join('')}
      <label>It lasts <select id="mvUntil">${[['turn', 'Until the start of my next turn'], ['battle', 'Until the battle ends'], ['', 'Until I switch it off']].map(([k, l]) => `<option value="${k}" ${k === u0 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`,
      [{ label: 'Cancel', value: null }, { label: 'Apply', value: 'on', kind: 'primary' }],
      { onBody: (ev) => { const b = ev.target.closest('[data-mroll]'); if (!b) return; const r = rollExpr(b.dataset.expr); if (r) document.querySelector(`#dlgBody [data-mv="${b.dataset.mroll}"]`).value = r.total; },
        check: () => (dice.some((e) => document.querySelector(`#dlgBody [data-mv="${e.id}"]`)?.value === '') ? 'Type what you rolled, or tap Roll for me' : '') });
    if (v !== 'on') return;
    values = Object.fromEntries(dice.map((e) => [e.id, Math.max(0, +document.querySelector(`#dlgBody [data-mv="${e.id}"]`)?.value || 0)]));
    until = document.querySelector('#dlgBody #mvUntil')?.value ?? null;
  }
  let next = A.toggleMode(CL(), key, values, until).character;
  // A ward: switching it on raises the ward (once a Long Rest); anything else spends one use.
  if (spendT?.type === 'ward') { if (!spendT.up) next = P.raiseWard(next, LB(), m.spend).character; }
  else if (spendT && spendT.left > 0) next = P.useTracker(next, LB(), m.spend, 1).character;
  if (m.onInsp) next = P.setInspiration(next, true).character;
  // Temporary HP as it comes on (False Life): kept only if more than you have, as temporary HP don't stack.
  const ctx = { mods: D.mods, pb: D.pb };
  const temp = A.modeEffects(m).filter((e) => e.stat === 'tempHp').reduce((n, e) => Math.max(n, A.effNow(e, values || {}, ctx)), 0);
  if (temp > 0) next = P.setTempHp(next, temp).character;
  await apply({ character: next, events: [] });
  const what = A.modeNowText(mode, values || {}, ctx), u = until ?? mode.duration ?? '';
  // On, but nothing changes: say so plainly, rather than look as if it did nothing.
  const cur = A.actionPrefs(CL()).modes[key] || mode;
  if (!what && !A.modeEffects(cur).length && !(cur.adv || []).length && !(cur.resist || []).length && !cur.notes && !cur.onInsp && !cur.spend && !(cur.shows || []).length) {
    toast(`⚡ ${esc(label)} is on, but it doesn't change any numbers yet. <button type="button" class="linkish" data-act="aModeSetup" data-key="${esc(key)}">Set what it changes</button>`, 'alert', 8000, true); return;
  }
  toast(`⚡ ${esc(label)} on${what ? `: ${esc(what)}` : ''}${u === 'turn' ? ' until your next turn' : u === 'battle' ? ' until the battle ends' : ''}${!what && mode.notes ? ` · ${esc(mode.notes)}` : ''}`, values ? 'alert' : '');
}
/** One row of a mode's changes (kind 'num': a stat and a number; kind 'ad': Advantage / Disadvantage on something). */
function modeRowHtml(kind, st = '', val = '', why = '', only = '') {
  const [k, arg] = String(st).split(':');
  const list = kind === 'num' ? A.MODE_STATS : A.MODE_AD;
  const sub = modeSubOptions(k, arg);
  return `<div class="row me-row${why ? ' me-new' : ''}" data-me="${kind}"${why ? ` title="From its text: ${esc(why)}"` : ''}><select class="me-stat">${list.map(([x, l]) => `<option value="${x}" ${x === k ? 'selected' : ''}>${l}</option>`).join('')}</select><select class="me-sub" ${sub ? '' : 'hidden'}>${sub}</select>${kind === 'num' ? `<input class="me-val" value="${esc(val || '')}" placeholder="+2, INT, PB, 1d8" list="meVals" autocomplete="off">` : `<select class="me-val"><option value="adv" ${val !== 'dis' ? 'selected' : ''}>Advantage</option><option value="dis" ${val === 'dis' ? 'selected' : ''}>Disadvantage</option></select>`}<label class="me-only"><span>Only for</span><input value="${esc(only || '')}" placeholder="optional, e.g. Strength attacks, melee attacks, Sorcerer spells"></label><button type="button" class="sm" data-me-del aria-label="Remove">✕</button></div>`;
}
function modeSubOptions(k, arg) {
  if (k === 'saveDc') return [['', 'All my spells'], ...(D?.casting || []).filter((x) => x.type !== 'other').map((x) => [x.cls, `${x.cls} spells only`])].map(([v, l]) => `<option value="${esc(v)}" ${v === (arg || '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const opts = k === 'save' || k === 'check' ? ABILITIES.map((a) => [a, ABILITY_NAMES[a]]) : k === 'skill' ? Object.keys(SKILLS).map((n) => [n, n]) : k === 'passive' ? [['Perception', 'Perception'], ['Insight', 'Insight'], ['Investigation', 'Investigation']] : null;
  return opts ? opts.map(([v, l]) => `<option value="${esc(v)}" ${v === arg ? 'selected' : ''}>${esc(l)}</option>`).join('') : '';
}
function readModeRows(root) {
  const effects = [], adv = [];
  root.querySelectorAll('.me-row').forEach((r) => {
    const k = r.querySelector('.me-stat').value, sub = r.querySelector('.me-sub');
    const st = sub && !sub.hidden && sub.value ? `${k}:${sub.value}` : k;
    const v = r.querySelector('.me-val').value.trim();
    const only = (r.querySelector('.me-only input')?.value || '').trim();
    if (r.dataset.me === 'num') { const n = A.isModeDie(v) ? v.toLowerCase() : A.isModeRef(v) ? v.toUpperCase().replace(/\s+/g, ' ').replace(/\(?MIN(?:IMUM)?\s*(?:OF\s*)?/, 'min ').replace(/\)/, '').trim() : +v || 0; if (n) effects.push({ stat: st, value: n, ...(only ? { only } : {}) }); }
    else { adv.push({ target: st, x: v === 'dis' ? 'dis' : 'adv', ...(only ? { only } : {}) }); }
  });
  return { effects, adv };
}

/** How many a row takes from its tracker: Flurry of Blows 1 Focus Point, Superior Defense 3. */
const spendOf = (r) => Math.max(1, +r.spendN || 1);
/** A row on a tracker it shares with others (Focus Points): what is left, not "3/20 used". */
const sharedTk = (r) => r.tracker && r.spendN != null;
function actionCells(r, { leftCast = false } = {}) {
  const k = esc(r.key);
  const hit = !r.hit ? '<span class="muted nil">—</span>'
    : r.hit.attack !== undefined && r.hit.attack !== null ? `<button class="hit${r.kind === 'spell' ? dcCls(null, r.hit.attack) : ''}" data-act="aHit" data-key="${k}" title="Roll to hit">${sign(r.hit.attack)}</button>`
    : r.hit.save ? `<span class="dc${r.kind === 'spell' ? dcCls(r.hit.dc) : ''}">${r.hit.dc ? `DC ${r.hit.dc} ` : ''}${esc(r.hit.save)}</span>` : r.hit.text ? `<span class="dc">${esc(r.hit.text)}</span>` : '<span class="muted nil">—</span>';
  const eff = r.effects.length ? r.effects.map((e, i) => e.dice ? `<button class="dmg${e.type === 'heal' ? ' heal' : ''}" data-act="aDmg" data-key="${k}" data-i="${i}" title="Roll ${esc(e.dice)}">${esc(e.dice)} <span class="dt">${dtIco(e.type)}${esc(e.type === 'heal' ? 'heal' : e.type)}${e.note ? ' · ' + esc(e.note) : ''}</span>${r.upcast ? ' <span class="up" title="More with a higher slot">▲</span>' : ''}</button>${maybeHtml(e)}` : `<span class="eff-t">${esc(e.text).replace(/\//g, '/\u200b')}${r.upcast ? ' ▲' : ''}</span>`).join('') : '<span class="muted nil">—</span>';
  const tr = r.tracker;
  const uses = !tr ? '' : tr.type === 'ward' || tr.type === 'dice' ? `<span class="tag ${tkOut(tr) ? 'miss' : 'r'}" title="${esc(tkFull(tr))}">${esc(specialState(tr))}</span>` : sharedTk(r)
    ? `<span class="tag ${tr.left >= spendOf(r) ? 'r' : 'miss'}" title="${esc(tkFull(tr))}${r.vary ? ' · you choose how many' : ''}">${tr.left}/${tr.max} ${esc(tkName(tr))}${r.vary ? '' : ` · U: ${spendOf(r)}`}</span>`
    : `<span class="tag ${tr.left ? 'r' : 'miss'}" title="${esc(tkFull(tr))}">${esc(usedShort(usesWord(tr.label, r.name), tr.used, tr.max))}</span>`;
  const tags = [r.conc ? concTag() : '', r.ritual ? ritTag() : '', r.uses ? `<span class="tag free${r.uses.used ? ' used' : ''}">${r.uses.label === 'free' || r.uses.label === 'Free' ? 'Free' : r.uses.label === 'No slot' ? 'Uses no spell slot' : r.uses.label === 'Ritual' ? 'Ritual only' : r.uses.max ? 'Uses' : '1×'}${r.uses.max ? ` ${r.uses.left}/${r.uses.max}` : r.uses.used ? ' used' : ''}</span>` : '', r.missing ? '<span class="tag miss">Not in database</span>' : ''].join('');
  const btns = [
    r.kind === 'spell' && !leftCast ? `<button class="sm" data-act="cast" data-i="${r.spellIndex}">Cast</button>` : '',
    tr && (tr.type === 'ward' || tr.type === 'dice') ? `<button class="sm" data-act="barTk" data-key="${esc(tr.key)}" title="${esc(tkFull(tr))}: ${esc(specialState(tr))}">${tr.type === 'ward' ? (tr.up ? 'Ward' : 'Raise') : tr.recorded ? 'Dice' : 'Record'}</button>`
    : tr && !r.castCost ? `<button class="sm" data-act="tUse" data-key="${esc(tr.key)}" data-d="${spendOf(r)}" ${tr.left >= spendOf(r) ? '' : 'disabled'} title="Use ${spendOf(r)} ${esc(tkFull(tr))}">Use${spendOf(r) > 1 ? ' ' + spendOf(r) : ''}</button>` : '',
    r.mode ? `<button class="sm mode-btn" data-act="aMode" data-key="${k}" aria-pressed="${r.modeOn}" title="Mode">⚡</button>` : '',
    `<button class="sm ghost" data-act="aEdit" data-key="${k}" aria-label="Edit ${esc(r.name)}" title="Edit">✎</button>`,
  ].join('');
  // No icon before the name: the group headings (Weapons, Items, Spells...) already say what each row is.
  const icon = '';
  const ga = r.kind === 'weapon' && r.attackKey ? D.attacks.find((x) => x.key === r.attackKey) : null, grip = ga?.gripChoice ? gripBtn(ga) : '';
  const rar = r.kind === 'item' || r.kind === 'weapon' ? itemRarClass(r.itemId || r.attackKey) : '';
  const name = `${icon}<span class="nm${rar ? ' ' + rar : ''}">${esc(r.name)}</span> ${masteryBadge(r.mastery)}${r.kind === 'spell' && !leftCast ? `<span class="tag lv" style="--lc:${LEVEL_COLOURS[r.tag === 'Cantrip' ? 0 : parseInt(r.tag, 10) || 0] || 'var(--accent)'}">${esc(r.tag)}</span>` : ''}${tags}${uses}${grip}`;
  const pins = `<button class="star" data-act="aStar" data-key="${k}" aria-pressed="${r.starred}" title="${r.starred ? 'Unstar' : 'Star: list first'}">★</button><button class="qpin" data-act="aQuick" data-key="${k}" aria-pressed="${!!r.quick}" title="${r.quick ? 'Remove from Quick ref' : 'Add to Quick ref'}"><i></i></button>`;
  return { k, hit, eff, btns, name, pins };
}
/** An item's rarity as a class name (rar-veryrare): set by hand first, else from the database. '' when it has none. */
let rarMemo = { lib: null, t: null };
function itemRarClass(itemId) {
  const it = itemId && (CL()?.inventory || []).find((x) => x.id === itemId);
  if (!it) return '';
  const lib = LB(); if (rarMemo.lib !== lib) rarMemo = { lib, t: Q.equipmentTables(lib) };
  const r = Q.resolveItem(lib, rarMemo.t, it);
  const k = String(it.rarity || r.magic?.rarity || '').toLowerCase().replace(/varies.*/, '').replace(/[^a-z]/g, '');
  return k ? 'rar-' + k : '';
}
function actionRowHtml(r, hide = new Set()) {
  // A spell casts from the left, as on the Spells page: its level badge (At Will, 1st…, Free, 1×) under the star and Quick ref dot.
  const leftCast = r.kind === 'spell' && r.spellIndex != null;
  const x = actionCells(r, { leftCast });
  if (leftCast) {
    const out = (r.uses?.used && !r.slotsLeft) || false;
    const lab = r.tag === 'Cantrip' ? 'At Will' : r.uses ? (r.uses.label === 'free' ? 'Free' : '1×') : esc(r.tag);
    x.pins = `<span class="pin-pair">${x.pins}</span><button class="lv a-cast${r.uses ? ' one' : ''}" data-act="cast" data-i="${r.spellIndex}" title="Cast ${esc(r.name)}"${out ? ' disabled' : ''}>${lab}</button>`;
  }
  // Empty cells are marked: on a phone's stacked rows they are left out (no row of dashes).
  const eR = !(r.kind === 'spell' ? rangeShort(r.range) : r.range) && !r.area ? ' empty' : '', eH = /class="muted(?: nil)?">—/.test(x.hit) ? ' empty' : '', eE = r.effects.length ? '' : ' empty';
  const cell = { range: `<span class="c-range${eR}">${esc(r.kind === 'spell' ? rangeShort(r.range) || '—' : r.range || '—')}${areaHtml(r.area)}</span>`, hit: `<span class="c-hit${eH}">${x.hit}</span>`, eff: `<span class="c-eff${eE}">${x.eff}</span>`, comp: `<span class="c-comp">${esc(r.comp || '')}</span>` };
  return `<div class="ar t-${kindOf(r)}${eR && eH && eE ? ' bare' : ''}${r.hidden ? ' dim' : ''}${r.uses?.used || (r.tracker && tkOut(r.tracker)) ? ' spent' : ''}" data-act="aInfo" data-key="${x.k}" data-name="${esc(fold(r.name))}">
    <span class="c-pin${leftCast ? ' has-cast' : ''}">${x.pins}</span><span class="an">${x.name}</span>${ACT_COLS.filter(([k]) => !hide.has(k)).map(([k]) => cell[k]).join('')}<span class="c-btn">${x.btns}</span></div>`;
}
/* ---------- v128 rows (Actions and Spells): a left column (what it is; a spell's cast button with A / BA / R under it),
   the name with its marks, a details line under it, then Range · Hit/DC · Effect. One line on a wide screen. ---------- */
const RAR_WORD = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', veryrare: 'Very rare', legendary: 'Legendary', artifact: 'Artifact' };
/** What an item is, from your database: "Very rare wondrous item", "Wondrous item", "Simple melee weapon". */
function itemKindText(itemId) {
  const it = itemId && (CL()?.inventory || []).find((x) => x.id === itemId);
  if (!it) return '';
  const lib = LB(); if (rarMemo.lib !== lib) rarMemo = { lib, t: Q.equipmentTables(lib) };
  const r = Q.resolveItem(lib, rarMemo.t, it), w = r.rec;
  const rk = String(it.rarity || r.magic?.rarity || '').toLowerCase().replace(/varies.*/, '').replace(/[^a-z]/g, '');
  const type = String(r.magic?.type || '').replace(/\s*\(.*\)$/, '').trim();
  if (r.magic) return [RAR_WORD[rk], RAR_WORD[rk] ? type.toLowerCase() : type].filter(Boolean).join(' ') || (RAR_WORD[rk] ? `${RAR_WORD[rk]} magic item` : 'Magic item');
  return w ? `${w.category || ''} ${w.kind === 'weapon' ? (w.ranged ? 'ranged weapon' : 'melee weapon') : w.kind === 'armor' ? 'armour' : ''}`.trim().replace(/^./, (c) => c.toUpperCase()) : '';
}
/** A spell's casting time as its box: A, BA, R, else its time ("1 min", "10 min", "1 hr"). */
const timeBox = (ct) => { const e = A.economyOf('', ct); if (e && ECO[e]) return ECO[e]; const s = String(ct || '').replace(/\s+or Ritual.*$/i, '').replace(/,.*$/, '').trim(); return s.replace(/(\d+)\s*minutes?/i, '$1 min').replace(/(\d+)\s*hours?/i, '$1 hr').replace(/(\d+)\s*rounds?/i, '$1 rd'); };
/** A range with its units small: "60 ft.", a melee weapon's "5 ft. reach"; Self, Touch as they are. */
const rangeNice = (s, reach = false) => { const v = rangeShort(s); const m = /^(\d+(?:\/\d+)?)\s*(?:ft|feet)\.?$/i.exec(v.trim()); return m ? `<span class="nr-rv">${m[1]}<small> ft.${reach && !m[1].includes('/') ? ' reach' : ''}</small></span>` : `<span class="nr-rv">${esc(v)}</span>`; };
const areaNice = (a) => a ? `<span class="area" title="${esc(a.label)}">${areaIcon(a.shape)}${esc(String(a.short || a.label).replace(/ radius\b/, ' rad'))}</span>` : '';
/** The spell behind an Actions row, or a Spells page row: where it comes from, as the Spells page says it. */
let spMemo = { c: null, lib: null, list: [] };
const spellOf = (i) => { const c = CL(), lib = LB(); if (spMemo.c !== c || spMemo.lib !== lib) spMemo = { c, lib, list: characterSpells(c, lib) }; return spMemo.list.find((s) => s.index === i) || null; };
/** A spell that also spends a tracker (an item's charges) on top of its own use: the tracker, how many, and whether there are enough. */
const spCharge = (s) => { if (!s?.charge?.key || !(s.level > 0)) return null; const tr = D.trackers.find((t) => t.key === s.charge.key) || null, n = Math.max(1, +s.charge.n || 1); return { tr, n, low: !tr || tr.left < n }; };
const chargeTag = (s) => { const g = spCharge(s); if (!g) return ''; const unit = g.tr && !/charge/i.test(g.tr.label) && g.tr.unit ? g.tr.unit : (g.n === 1 ? 'charge' : 'charges'); return `<span class="tag pts${g.low ? ' used' : ''}" title="Casting it also spends ${g.n} from ${esc(g.tr ? tkName(g.tr) : 'a tracker that is gone')}${g.tr ? ` (${g.tr.left}/${g.tr.max} left)` : ''}">${g.n} ${esc(unit)}</span>`; };
/** Where a spell comes from: its class, species or feat; an item as an amber pill with that item's charges. */
function spellSrcHtml(s, { tagged = false } = {}) {
  if (!s) return '';
  const fromItem = !castsWithSlots(CL(), D, s) && s.level > 0 && !s.free && !s.grant;
  const src = s.from || '';
  const own = src && (CL()?.inventory || []).find((it) => fold(it.name) === fold(src));
  if (fromItem || own) {
    const tk = spCharge(s)?.tr || (src && D.trackers.find((x) => fold(x.label).startsWith(fold(src))));
    // The item's friendly name when it has one ("Cittern"), its full name on hover.
    // or its charges tracker's friendly name ("Cittern Charges" shows as Cittern).
    const nick = own?.nick || (tk?.nick ? tk.nick.replace(/\s*(charges?|uses?)$/i, '').trim() : '');
    const shown = nick || src || 'Item', full = nick ? ` title="${esc(src)}"` : '';
    if (s.itemOff) return `<b class="itm-pill itm-off" title="${esc(cap(s.itemOff))}">${esc(shown)}</b>${tagged ? '' : ` <span class="small warn-text">${esc(/^attune/.test(s.itemOff) ? 'not attuned' : 'not equipped')}</span>`}`;
    return `<b class="itm-pill"${full}>${esc(shown)}${tk ? ` · ${tk.left}/${tk.max} ${esc(/charge/i.test(tk.label) || !tk.unit ? 'charges' : tk.unit)}` : ''}</b>`;
  }
  return esc(src);
}
const metaLine = (bits) => { const b = bits.filter(Boolean); return b.length ? `<span class="nr-m">${b.join('<i class="nr-dot">·</i>')}</span>` : ''; };
/** Hit / DC for the new rows: a roll button, or "WIS 18" with the ability small. */
function hitNice(r, k) {
  if (!r.hit) return '';
  if (r.hit.attack !== undefined && r.hit.attack !== null) return `<button class="hit${r.kind === 'spell' ? dcCls(null, r.hit.attack) : ''}" data-act="aHit" data-key="${k}" title="Roll to hit">${sign(r.hit.attack)}</button>`;
  if (r.hit.save) return `<span class="dc${r.kind === 'spell' ? dcCls(r.hit.dc) : ''}" title="${esc(`${r.hit.save} save${r.hit.dc ? `, DC ${r.hit.dc}` : ''}`)}"><small>${esc(r.hit.save)}</small>${r.hit.dc ? ` ${r.hit.dc}` : ''}</span>`;
  return r.hit.text ? `<span class="dc">${esc(r.hit.text)}</span>` : '';
}
/** Effects for the new rows: damage boxes (dice, the type's icon and name, ▲ for more with a higher slot), conditions in boxes. */
function effNice(r, k) {
  return r.effects.map((e, i) => e.dice
    ? `<button class="dmg${e.type === 'heal' ? ' heal' : ''}" data-act="aDmg" data-key="${k}" data-i="${i}" title="Roll ${esc(e.dice)}${e.type ? ' ' + esc(e.type) : ''}">${esc(e.dice)} <span class="dt">${dtIco(e.type)}${dtName(e.type, e.note)}</span>${r.upcast ? '<span class="up" title="More with a higher slot">▲</span>' : ''}</button>${maybeHtml(e)}`
    : `<span class="eff-t">${esc(e.text).replace(/\//g, '/\u200b')}${r.upcast ? '<span class="up" title="More with a higher slot">▲</span>' : ''}</span>`).join('');
}
const NR_ICON = { weapon: 'fa:khanda', ranged: 'fa:crosshairs', spell: 'fa:wand-magic-sparkles', item: 'fa:gem', feature: 'fa:bookmark', other: 'fa:bookmark' };
/** Column headings for a run of rows of one kind (weapons: Range · Hit · Damage; spells: Range · Hit/DC · Effect). */
const nrHead = (kind, hide = new Set()) => { const w = kind === 'weapon'; return `<div class="nr-head k-${w ? 'w' : kind === 'spell' ? 's' : 'o'}" aria-hidden="true"><span class="h-l"></span><span class="h-n">Name</span>${kind === 'spell' ? '<span class="h-t">Time</span>' : ''}${hide.has('range') ? '' : '<span class="h-r">Range</span>'}${hide.has('hit') ? '' : `<span class="h-h">${w ? 'Hit' : 'Hit/DC'}</span>`}${hide.has('eff') ? '' : `<span class="h-e">${w ? 'Damage' : 'Effect'}</span>`}<span class="h-b"></span></div>`; };
function actionRowNew(r, hide = new Set()) {
  const k = esc(r.key), kind = kindOf(r);
  const a = r.kind === 'weapon' && r.attackKey ? D.attacks.find((x) => x.key === r.attackKey) : null;
  const s = r.kind === 'spell' && r.spellIndex != null ? spellOf(r.spellIndex) : null;
  const rar = r.kind === 'item' || r.kind === 'weapon' ? itemRarClass(r.itemId || r.attackKey) : '';
  // Left: what it is (a red star above a weapon you have Mastery with); a spell's cast button, A / BA / R under it.
  const icon = `<span class="nr-ic">${r.mastery ? `<i class="nr-mast" title="Weapon Mastery: ${esc(r.mastery)}">${ico('fa:star')}</i>` : ''}${ico(a?.ranged ? NR_ICON.ranged : kind === 'spell' ? tabIcon('spells') : kind === 'item' ? tabIcon('items') : kind === 'feature' || !NR_ICON[kind] ? tabIcon('features') : NR_ICON[kind])}</span>`;
  let cast = '';
  if (r.kind === 'spell' && r.spellIndex != null) {
    const out = (r.uses?.used && !(s && castsWithSlots(state.char, D, s))) || !!spCharge(s)?.low;
    const freeGone = !!(s?.free && s.level > 0 && !P.usesLeft(s.free) && castsWithSlots(state.char, D, s));
    const lab = r.tag === 'Cantrip' ? 'At Will' : freeGone ? esc(r.tag) : r.uses ? (r.uses.label === 'free' || r.uses.label === 'Free' ? 'Free' : r.uses.label === 'No slot' ? 'At Will' : r.uses.label === 'Ritual' ? 'Ritual' : '1×') : esc(r.tag);
    const ct = s?.entry?.fields?.['Casting Time'] || '';
    cast = `<span class="nr-cast"><button class="lv a-cast${r.uses && !freeGone ? ' one' : ''}${r.tag === 'Cantrip' ? ' cantrip' : ''}${s?.itemOff ? ' item-off' : ''}" data-act="cast" data-i="${r.spellIndex}" title="Cast ${esc(r.name)}"${out ? ' disabled' : ''}>${lab}</button>${ct ? `<span class="nr-time" title="${esc(ct)}">${esc(timeBox(ct))}</span>` : ''}</span>`;
  }
  // Marks beside the name: starred, in Quick ref, Concentration, Ritual, its mastery, a free cast, uses left.
  const tr = r.tracker;
  const uses = !tr ? '' : tr.type === 'ward' || tr.type === 'dice' ? `<span class="tag ${tkOut(tr) ? 'miss' : 'r'}" title="${esc(tkFull(tr))}">${esc(specialState(tr))}</span>` : sharedTk(r)
    ? `<span class="tag ${tr.left >= spendOf(r) ? 'r' : 'miss'}" title="${esc(tkFull(tr))}">${tr.left}/${tr.max} ${esc(tkName(tr))}${r.vary ? '' : ` · U: ${spendOf(r)}`}</span>`
    : `<span class="tag ${tr.left ? 'r' : 'miss'}" title="${esc(tkFull(tr))}">${esc(usedShort(usesWord(tr.label, r.name), tr.used, tr.max))}</span>`;
  const nameIcons = [r.withMode ? `<span class="nr-mk m" title="Only while ${esc(r.withMode.join(' or '))} is on">⚡ ${esc(r.withMode.join(' / '))}</span>` : '', r.starred ? `<span class="nr-mk s" title="Starred">★</span>` : '', r.quick ? `<span class="nr-mk q" title="In Quick ref">${ico('fa:thumbtack')}</span>` : '', r.conc ? concTag() : '', r.ritual ? ritTag() : ''].join('');
  const marks = [ masteryBadge(r.mastery),
    r.uses && r.uses.label !== 'No slot' ? `<span class="tag free${r.uses.used ? ' used' : ''}">${r.uses.label === 'free' || r.uses.label === 'Free' ? 'Free' : r.uses.label === 'Ritual' ? 'Ritual only' : r.uses.max ? 'Uses' : '1×'}${r.uses.max ? ` ${r.uses.left}/${r.uses.max}` : r.uses.used ? ' used' : ''}</span>` : '', r.missing ? '<span class="tag miss">Not in database</span>' : ''].join('');
  // The details line: what it is, and where it comes from.
  const meta = r.kind === 'weapon' ? (a ? [a.ranged ? 'Ranged weapon' : 'Melee weapon', ...(a.properties || []).filter((p) => !/^(Ammunition|Thrown)/i.test(p)).slice(0, 3).map(esc)] : ['Melee attack'])
    : r.kind === 'spell' ? [spellSrcHtml(s) || esc(r.from || '')]
    : r.kind === 'item' ? [esc(itemKindText(r.itemId))]
    : [esc(r.from || r.part || '')];
  // A uses or charges pill starts the details line (as an item spell's charges do), so every row reads name, then details.
  const nameLine = `<span class="nr-t"><span class="nm${rar ? ' ' + rar : ''}">${glueName(r.name, nameIcons)}</span>${marks}</span>${metaLine(uses ? [uses.replace('class="tag ', 'class="tag nr-use '), ...meta] : meta)}`;
  const hit = hitNice(r, k), eff = effNice(r, k);
  const rng = r.kind === 'spell' ? rangeNice(r.range) : r.range ? rangeNice(r.range, !a?.ranged && r.kind === 'weapon') : '';
  const nums = !!(hit || eff);
  const btns = [
    tr && (tr.type === 'ward' || tr.type === 'dice') ? `<button class="sm" data-act="barTk" data-key="${esc(tr.key)}" title="${esc(tkFull(tr))}: ${esc(specialState(tr))}">${tr.type === 'ward' ? (tr.up ? 'Ward' : 'Raise') : tr.recorded ? 'Dice' : 'Record'}</button>`
    : tr && !r.castCost ? `<button class="sm" data-act="tUse" data-key="${esc(tr.key)}" data-d="${spendOf(r)}"${ECO_K.includes(r.group) ? ` data-eco="${r.group}"` : ''} ${tr.left >= spendOf(r) ? '' : 'disabled'} title="Use ${spendOf(r)} ${esc(tkFull(tr))}${ECO_K.includes(r.group) ? ` (in a battle, marks your ${ECO_NAME[r.group]} as used)` : ''}">Use${spendOf(r) > 1 ? ' ' + spendOf(r) : ''}</button>` : '',
    // A Bonus Action or Reaction with nothing else to press (Bonus Unarmed Strike, Slow Fall): Use marks it off in the battle box.
    !tr && !r.mode && !cast && !noEcoUse(r) && (r.group === 'bonus' || r.group === 'reaction' || (r.group === 'action' && r.kind !== 'weapon')) ? ecoUseBtn(r.group) : '',
    // Hunter's Mark while it's on: move the mark (a Bonus Action, no slot) when its target drops to 0 Hit Points.
    isHM(r.name) && hmActive() ? `<button class="sm nr-hmmove" data-act="hmMove" title="Move the mark to a new creature (a Bonus Action): when its target drops to 0 Hit Points">Move (BA)</button>` : '',
    // A weapon: Use counts one attack of your Attack action (for dice rolled at the table), as its Hit roll does.
    r.kind === 'weapon' && r.attackKey && !tr ? `<button class="sm" data-act="atkUse" data-key="${k}" title="Count one attack (rolled your own dice)">Use</button>` : '',
    r.mode ? `<button class="sm mode-btn nr-mode" data-act="aMode" data-key="${k}" aria-pressed="${r.modeOn}" title="${r.modeOn ? 'Mode on: tap to switch off' : 'Switch this mode on'}">${ico('fa:bolt')}<span>Mode</span></button>` : '',
  ].join('');
  const cell = { range: `<span class="c-range${rng || r.area ? '' : ' empty'}">${rng}${areaNice(r.area)}</span>`, hit: `<span class="c-hit${hit ? '' : ' empty'}">${hit || '<span class="nil">—</span>'}</span>`, eff: `<span class="c-eff${eff ? '' : ' empty'}">${eff || '<span class="nil">—</span>'}</span>` };
  // Use and Mode sit where a spell's cast button does (the left box under the name; on wide screens the left column),
  // so whatever you press is always in the same place. A spell keeps its cast button there, and its Mode on the right.
  const useCol = !cast && btns ? `<span class="nr-cast nr-usecol">${btns.replace(/class="sm( mode-btn)?/g, (m, md) => `class="lv${md ? ' mode-btn' : ' nr-useb'}`)}</span>` : '';
  const lead = cast || useCol, right = cast ? btns : '';
  const cls = `ar nr t-${kind} k-${lead ? 's' : r.kind === 'weapon' ? 'w' : nums || rng ? 'o' : 'u'}${useCol && !(nums || rng || r.area) ? ' nn' : ''}${r.hidden ? ' dim' : ''}${r.uses?.used || (tr && tkOut(tr)) ? ' spent' : ''}${r.modeOn ? ' mode-on' : ''}${eff && !hit && !rng && !r.area && !lead ? ' eo' : ''}`;
  return `<div class="${cls}" data-act="aInfo" data-key="${k}" data-name="${esc(fold(r.name))}">${icon}${lead}<span class="an">${nameLine}</span>${['range', 'hit', 'eff'].filter((x) => !hide.has(x)).map((x) => cell[x]).join('')}${right ? `<span class="c-btn">${right}</span>` : ''}</div>`;
}
/** A weapon mastery the character can use with this weapon: a small badge; hover (or tap) for what it does. */
const masteryText = (m) => MASTERY[m] || '';
const masteryBadge = (m) => m ? `<button type="button" class="mst-b" data-act="mastInfo" data-m="${esc(m)}" title="${esc(`Mastery: ${m}. ${masteryText(m)}`)}">${esc(m)}</button>` : '';
const KIND_ICON = { weapon: '⚔', item: '◈', feature: '⬡', other: '•' };
function actionCardHtml(r) {
  const x = actionCells(r);
  const stat = (l, v) => `<div class="acs"><span class="acs-l">${l}</span><span class="acs-v">${v}</span></div>`;
  const hasHit = !!r.hit, hasEff = r.effects.length > 0;
  return `<div class="acard ar t-${kindOf(r)}${r.hidden ? ' dim' : ''}${r.uses?.used || (r.tracker && tkOut(r.tracker)) ? ' spent' : ''}" data-act="aInfo" data-key="${x.k}" data-name="${esc(fold(r.name))}">
    <div class="acard-top"><span class="an">${x.name}</span><span class="c-pin">${x.pins}</span></div>
    ${r.range || hasHit || hasEff ? `<div class="acard-stats">${r.range ? stat('Range', esc(r.kind === 'spell' ? rangeShort(r.range) : r.range) + areaHtml(r.area)) : ''}${hasHit ? stat('Hit / DC', x.hit) : ''}${hasEff ? stat('Effect', x.eff) : ''}</div>` : ''}
    <div class="acard-btns c-btn">${x.btns}</div></div>`;
}

const actRow = (key) => (state.actRows && state.actRows.length ? state.actRows : A.actionRows(CL(), LB(), D)).find((r) => r.key === key);
function rollEffect(r, i) {
  const e = r.effects[i];
  if (!e || !e.dice) return;
  if (e.attackKey) { const a = D.attacks.find((x) => x.key === e.attackKey); if (a) { const crit = state.rolls[0] && /natural 20/.test(state.rolls[0]) && state.rolls[0].startsWith(a.name); rollDamage(a, !!e.two, !!crit); } return; }
  const crit = e.type !== 'heal' && state.rolls[0] && /natural 20/.test(state.rolls[0]) && state.rolls[0].startsWith(r.name);
  if (e.pick) r = { ...r, name: `${r.name} · ${e.pick.source}` };
  const expr = crit ? e.dice.replace(/(\d+)d(\d+)/g, (_, n, d) => `${2 * n}d${d}`) : e.dice;
  const res = rollExpr(expr);
  if (!res) { toast(`${esc(r.name)}: ${esc(e.dice)}`); return; }
  const detail = res.parts.map((p) => p.rolls ? p.rolls.join(' + ') : sign(p.flat)).join(' ');
  const what = e.type === 'heal' ? 'healing' : e.type;
  logRoll(`${r.name}${crit ? ' (critical)' : ''}: ${res.total} ${what} (${detail})`); state.rolls = state.rolls.slice(0, 30);
  toast(`${esc(r.name)}${crit ? ' critical' : ''}: <b>${res.total}</b> ${esc(what)} <span class="muted">(${esc(detail)})</span>`, 'roll', 5000, true);
  const log = $('#rollLog'); if (log) log.innerHTML = rollLogHtml();
}

function actionInfoHtml(r) {
  const fields = r.kind === 'spell' ? (() => { const e = (characterSpells(CL(), LB()).find((s) => s.index === r.spellIndex) || {}).entry || {}; const f = e.fields || {}; return ['Casting Time', 'Range', 'Components', 'Duration'].filter((k) => f[k]).map((k) => `<dt>${k}</dt><dd>${esc(f[k])}</dd>`).join('') + (f['At Higher Levels'] ? `<dt>Higher levels</dt><dd>${esc(f['At Higher Levels'])}</dd>` : ''); })() : '';
  return `<p class="small muted">${esc([r.tag, A.GROUPS.find(([g]) => g === r.group)?.[1], r.part ? `part of ${r.part}` : '', r.from].filter(Boolean).join(' · '))}</p>${r.tracker ? `<p class="small">Uses <b>${esc(tkFull(r.tracker))}</b>${r.spendN ? ` · ${r.vary ? 'you choose how many' : spendOf(r) + ' each time'}` : ''} · ${r.tracker.left} of ${r.tracker.max} left</p>` : ''}${fields ? `<dl class="fields">${fields}</dl>` : ''}${paras(r.text) || '<p class="muted">No description.</p>'}${r.mode ? `<div class="banner">Mode: ${esc(modeSummary(r.mode))}</div>` : ''}`;
}
function actionButtons(r) {
  return [
    ...(r.kind === 'spell' ? [{ label: 'Cast', kind: 'primary', attrs: `data-act="cast" data-i="${r.spellIndex}"` }] : []),
    ...(r.tracker && !r.castCost ? [{ label: sharedTk(r) ? `Use ${spendOf(r)} ${tkName(r.tracker)} (${r.tracker.left} left)` : `Use (${r.tracker.left} left)`, kind: 'primary', disabled: r.tracker.left < spendOf(r), attrs: `data-act="tUse" data-key="${esc(r.tracker.key)}" data-d="${spendOf(r)}"` }] : []),
    ...(r.mode ? [{ label: r.modeOn ? 'Switch mode off' : 'Switch mode on', attrs: `data-act="aMode" data-key="${esc(r.key)}"` }] : []),
    { label: battlePinned(bKey(r)) ? '⚔ In battle box ✓' : '⚔ Battle box', attrs: `data-act="battlePin" data-key="${esc(bKey(r))}"` },
    { label: 'Edit', attrs: `data-act="aEdit" data-key="${esc(r.key)}"` },
  ];
}
/** Rows the player flags to show in the battle box (Boots of Speed, a feature, a spell). */
const bKey = (r) => (r.itemId ? `it:${r.itemId}` : r.key);   // an item has one flag, from Actions or Items
const battlePinned = (key) => (CL()?.battlePins || []).includes(key);
/** Star (list first) and Quick ref, in a row's side panel: on the new rows they are marks after the name, set here. */
const starQuickBtns = (r) => r ? `<button class="ov-btn${r.starred ? ' on' : ''}" data-act="aStar" data-key="${esc(r.key)}" aria-pressed="${!!r.starred}">★ ${r.starred ? 'Starred' : 'Star (list first)'}</button><button class="ov-btn ov-qr${r.quick ? ' on' : ''}" data-act="aQuick" data-key="${esc(r.key)}" aria-pressed="${!!r.quick}" title="${r.quick ? 'Pinned at the top of Actions: tap to unpin' : 'Pin it at the top of Actions, in Quick ref'}">${ico('fa:thumbtack')} ${r.quick ? 'Pinned to Quick ref ✓' : 'Pin to Quick ref'}</button>` : '';
const pinBtn = (key, cls = 'ov-btn') => `<button class="${cls}" data-act="battlePin" data-key="${esc(key)}" aria-pressed="${battlePinned(key)}" title="Show it in the battle box">⚔ ${battlePinned(key) ? 'In battle box ✓' : 'Battle box'}</button>`;
/** The long-press menu of a row: the same things as its buttons and panel, in one place. */
async function rowMenu(r) {
  const it = (act, icon, label, data = {}) => `<button type="button" class="rm-it" data-rm="${act}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${ico(icon)}<span>${esc(label)}</span></button>`;
  const k = r.key, pk = r.key ? bKey(r) : '';
  const items = [
    r.kind === 'spell' ? it('spInfo', 'fa:circle-info', 'Details', { i: r.spellIndex }) : it('aInfo', 'fa:circle-info', 'Details', { key: k }),
    r.kind === 'spell' ? it('cast', 'fa:wand-magic-sparkles', 'Cast', { i: r.spellIndex }) : '',
    r.tracker && !r.castCost ? it('tUse', 'fa:hourglass-half', `Use ${sharedTk(r) ? spendOf(r) + ' ' : ''}${tkName(r.tracker)} (${r.tracker.left} left)`, { key: r.tracker.key, d: spendOf(r) }) : '',
    k ? it('aStar', 'fa:star', r.starred ? 'Unstar' : 'Star (list first)', { key: k }) : '',
    k ? it('aQuick', 'fa:thumbtack', r.quick ? 'Take out of Quick ref' : 'Pin to Quick ref', { key: k }) : '',
    pk ? it('battlePin', 'fa:khanda', battlePinned(pk) ? 'Take out of the battle box' : 'Put in the battle box', { key: pk }) : '',
    it('remAdd', 'fa:bell', 'Remind me', { link: r.name }),
    r.mode ? it('aMode', 'fa:bolt', r.modeOn ? `Switch ${r.mode.label || 'mode'} off` : `Switch ${r.mode.label || 'mode'} on`, { key: k }) : k ? it('aModeSetup', 'fa:bolt', 'Set up as a Mode', { key: k }) : '',
    r.kind === 'spell' ? it('spOwn', 'fa:sliders', 'Adjust numbers', { i: r.spellIndex }) : k ? it('aEdit', 'fa:pen', 'Edit', { key: k }) : '',
  ].filter(Boolean).join('');
  let pick = null;
  await ask(r.name, `<div class="rm-list">${items}</div>`, [{ label: 'Close', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-rm]'); if (!b) return; pick = { ...b.dataset }; finish(null); } });
  if (!pick) return;
  // Run it as a tap on that button would.
  const btn = document.createElement('button'); btn.hidden = true; btn.dataset.act = pick.rm;
  for (const [a, v] of Object.entries(pick)) if (a !== 'rm') btn.dataset[a] = v;
  if (pick.rm === 'spInfo') { openSide({ kind: 'details', id: 'sp:' + pick.i }); return; }
  document.body.appendChild(btn); btn.click(); btn.remove();
}
async function toggleBattlePin(key) {
  const next = JSON.parse(JSON.stringify(CL())), on = new Set(next.battlePins || []);
  const add = !on.has(key); if (add) on.add(key); else on.delete(key);
  next.battlePins = [...on]; await apply({ character: next, events: [] });
  toast(add ? '⚔ Shows in the battle box' : 'Taken out of the battle box');
}
async function actionInfo(r) {
  if (openSide({ kind: 'action', key: r.key })) return;
  const v = await ask(r.name, actionInfoHtml(r),
    [...(r.kind === 'spell' ? [{ label: 'Cast', value: 'cast', kind: 'primary' }] : []), ...(r.tracker ? [{ label: `Use (${r.tracker.left} left)`, value: 'use', kind: 'primary', disabled: !r.tracker.left }] : []), ...(r.mode ? [{ label: r.modeOn ? 'Switch mode off' : 'Switch mode on', value: 'mode' }] : []), { label: battlePinned(bKey(r)) ? '⚔ In battle box ✓' : '⚔ Battle box', value: 'pin' }, { label: 'Edit', value: 'edit' }, { label: 'Close', value: null }]);
  if (v === 'pin') return toggleBattlePin(bKey(r));
  if (v === 'cast') return castDialog(r.spellIndex);
  if (v === 'use') return apply(P.useTracker(CL(), LB(), r.tracker.key, 1));
  if (v === 'mode') return apply(A.toggleMode(CL(), r.key));
  if (v === 'edit') return actionEdit(r);
}

/** What a tracker is for: the feature, trait, feat or item it counts, found by its link or its name. */
/** Every feature, trait and feat the character has, with its text: for tracker Details. */
function allFeatureTexts() {
  const c = CL(), lib = LB(), out = [];
  for (const k of D.classes) {
    const ce = resolve(c, lib, 'class', k.cls).entry;
    if (ce) out.push(...featuresUpTo(ce, k.level).map((f) => ({ ...f, from: k.cls })));
    const se = k.subclass ? resolve(c, lib, 'subclass', k.subclass).entry : null;
    if (se) out.push(...featuresUpTo(se, k.level).map((f) => ({ ...f, from: k.subclass })));
  }
  const sp = c.species ? resolve(c, lib, 'species', c.species).entry : null;
  if (sp) out.push(...B.speciesTraits(sp).map((x) => ({ name: x.name, text: x.text, from: c.species })));
  for (const f of c.feats || []) { const e = lib.find('feat', String(f.name).replace(/\s*\([^)]*\)\s*$/, '')) || lib.find('feat', f.name); if (e) out.push({ name: e.name, text: featText(e) || e.text || '', from: 'Feat' }); }
  return out;
}
/** What a tracker counts: { text, from, line } from its Details link, its name, or a class table column. */
function trackerInfo(t) {
  const clean = (n) => fold(String(n || '').replace(/\s*\((?:!|\d+|[^)]*uses?[^)]*)\)\s*$/i, '').replace(/\s+charges?$/i, '').trim());
  const rows = state.actRows && state.actRows.length ? state.actRows : A.actionRows(state.char, state.lib, D);
  const want = clean(t.link || t.actionLink || t.label);
  let r = rows.find((x) => x.tracker?.key === t.key && x.text) || rows.find((x) => clean(x.name) === want && x.text) || rows.find((x) => x.text && want && (clean(x.name).startsWith(want) || want.startsWith(clean(x.name)) && clean(x.name).length > 3));
  let text = r?.text || '', from = r?.from || '';
  if (!text) {
    const all = allFeatureTexts();
    const f = all.find((x) => clean(x.name) === want) || all.find((x) => want.length > 3 && (clean(x.name).startsWith(want) || want.startsWith(clean(x.name)) && clean(x.name).length > 3))
      || (t.column ? all.find((x) => x.from === t.column.cls && new RegExp('\\b' + t.column.name.replace(/s$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(x.name)) : null);
    if (f) { text = f.text; from = f.from; }
  }
  if (!text) {
    const it = (state.char.inventory || []).find((x) => x.chargesKey === t.key || clean(x.name) === want);
    const e = it ? (LB().find('item', it.entry || it.name) || LB().find('item', it.name)) : ['feat', 'item', 'spell', 'species'].map((k) => LB().find(k, t.actionLink || t.label) || LB().find(k, want)).find(Boolean);
    if (e) { text = featText(e) || e.text || ''; from = from || e.name; }
  }
  const reset = t.reset ? resetLabel(t.reset) : 'not reset by rests';
  const line = `${t.left} of ${t.max} left · back on a ${esc(reset)}${t.maxFormula ? ` · maximum: ${esc(t.maxFormula)} = ${t.max}` : ''}${t.levelFrom ? ` · grows with ${esc(t.levelFrom)} level` : ''}`;
  return { text, from, line };
}
function trackerInfoHtml(t) {
  const { text, from, line } = trackerInfo(t);
  return `<p class="small muted">${line}</p>${from ? `<p class="small"><b>From:</b> ${esc(from)}</p>` : ''}${text ? `<div class="feat-desc">${renderDesc(text, descCtx())}</div>` : '<p class="muted">No description found for this tracker.</p>'}`;
}

async function actionEdit(r, { mode = false } = {}) {
  const m = r.mode || {};
  let group = r.ownHidden ? 'hidden' : r.group, isMode = !!r.mode || mode;
  const text = r.text || '';
  const resist = new Set(m.resist || []);
  const itemId = (r.itemId || r.attackKey) && (CL().inventory || []).some((x) => x.id === (r.itemId || r.attackKey)) ? (r.itemId || r.attackKey) : null;
  const spellI = r.kind === 'spell' && r.spellIndex != null ? r.spellIndex : null;
  const featAdj = r.kind === 'feature' || r.kind === 'item';
  const v = await ask(`Edit: ${r.name}`, `${featAdj ? `<button type="button" class="ie-go" data-ie-go="own">✎ Adjust numbers: save or attack, damage, range <span class="small muted">(for you)</span></button>` : ''}${itemId && !featAdj ? `<button type="button" class="ie-go" data-ie-go>✎ Adjust numbers: hit, damage, proficiency, range <span class="small muted">(the item itself)</span></button>` : ''}${spellI != null ? `<button type="button" class="ie-go" data-ie-go>✎ Adjust numbers: attack or save, damage, range <span class="small muted">(this spell, for you)</span></button>` : ''}<label>Group <select id="aeGroup">${[...A.GROUPS, ['hidden', 'Hidden']].map(([g, l]) => `<option value="${g}" ${group === g ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${r.custom ? (() => { const a = (A.actionPrefs(CL()).custom || []).find((x) => x.key === r.key) || {}; return `<label>Name <input id="aeName" value="${esc(a.name || r.name)}" autocomplete="off"></label>
    <div class="row wrap"><label class="grow">Range <input id="aeRange" value="${esc(a.range || '')}" placeholder="e.g. 5 ft"></label><label class="grow">Hit / DC <input id="aeHit" value="${esc(a.hit || '')}" placeholder="STR+PROF, +5 or DC 8+WIS+PROF WIS"></label></div>
    <label>Effect <input id="aeEff" value="${esc(a.effect || '')}" placeholder="1d8+STR Slashing, or Prone"></label>
    <label>Notes <textarea id="aeCNotes" style="min-height:60px">${esc(a.notes || '')}</textarea></label>
    <p class="small muted">STR, DEX… and PROF are worked out from your sheet, so they keep up as you level.</p>`; })() + aaTkSel(r.tracker?.key || '') : ''}
    <label class="row small me-ck"><input type="checkbox" id="aeMode" ${isMode ? 'checked' : ''}> A mode you switch on and off (shown under ⚡ Modes)</label>
    <div id="aeModeBox" class="me-box" ${isMode ? '' : 'hidden'}>
      ${text ? `<div class="me-suggest"><button type="button" class="primary sm" data-me-suggest>✨ Fill in from its text</button><span class="small muted">Reads its description and adds what it changes, highlighted. Check each line; nothing is saved until you press Save.</span></div>` : ''}
      <div id="aeSugNote" class="me-sugnote" hidden></div>
      <section class="me-sec"><h4>Name on the ⚡ Modes button</h4><input id="aeLabel" value="${esc(m.label || r.name)}"></section>
      <section class="me-sec"><h4>Numbers it changes</h4>
        <div id="aeNums">${A.modeEffects(m).map((e) => modeRowHtml('num', e.stat, e.value, '', e.only)).join('')}</div>
        <button type="button" class="sm" data-me-add="num">+ Add a number</button>
        <p class="small muted">A number (<b>+2</b>, <b>-1</b>); an ability modifier or Proficiency Bonus (<b>INT</b>, <b>INT min 1</b>, <b>PB</b>), worked out from your sheet; or a die rolled as it comes on (<b>1d8</b>).</p>
        <datalist id="meVals">${['+1', '+2', '+5', 'STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA', 'INT min 1', 'PB', '1d4', '1d6', '1d8', '1d10'].map((x) => `<option value="${x}">`).join('')}</datalist></section>
      <section class="me-sec"><h4>Advantage / Disadvantage</h4>
        <div id="aeAds">${(m.adv || []).map((x) => modeRowHtml('ad', x.target, x.x, '', x.only)).join('')}</div>
        <button type="button" class="sm" data-me-add="ad">+ Add Advantage or Disadvantage</button>
        <p class="small muted"><b>Only for</b> (numbers and Advantage): leave it empty for every roll of that kind. The sheet applies these exactly: an ability (<b>Strength attacks</b>: each weapon by the ability it uses), <b>melee attacks</b> or <b>ranged attacks</b>, and a class's spells (<b>Sorcerer spells</b>). Anything else is shown as a reminder but counts for every roll.</p></section>
      <section class="me-sec"><h4>When it comes on</h4>
        <label class="row small me-ck"><input type="checkbox" id="aeInsp" ${m.onInsp ? 'checked' : ''}> Gives me Heroic Inspiration</label>
        <label class="small">Uses one of <select id="aeSpend"><option value="">Nothing</option>${(D.trackers || []).map((t) => `<option value="${esc(t.key)}" ${m.spend === t.key ? 'selected' : ''}>${esc(tkFull(t))} (${t.left}/${t.max})</option>`).join('')}<option value="__new">+ A new tracker for ${esc(r.name)}</option></select></label>
        <div id="aeNewTk" class="row wrap small" hidden><label>Uses <input id="aeNewMax" type="number" min="1" value="1" style="width:64px"></label><label>Comes back on <select id="aeNewReset"><option value="long">Long Rest</option><option value="short">Short Rest</option><option value="dawn">Dawn</option></select></label></div>
        <p class="small muted">For example a Bardic Inspiration you give: it takes one use as it comes on. For a die someone gives you, add a number above: <b>Every d20 Test</b> with <b>1d8</b>.</p></section>
      <section class="me-sec"><h4>Resistance</h4>
        <div class="me-res">${DAMAGE_TYPES.map((d) => `<label class="chip-ck"><input type="checkbox" data-res="${d}" ${resist.has(d) ? 'checked' : ''}> ${d}</label>`).join('')}</div></section>
      <section class="me-sec"><h4>Only shows while it’s on</h4>
        <p class="small muted">Tick actions or attacks that are hidden until this mode is on (attacks of a form, what Rage lets you do).</p>
        <div class="me-shows">${(state.actRows || []).filter((x) => x.key !== r.key && !x.mode).sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<label class="chip-ck"><input type="checkbox" data-shows="${esc(x.key)}" ${(m.shows || []).includes(x.key) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('') || '<span class="small muted">No other actions yet.</span>'}</div></section>
      <section class="me-sec"><h4>How long</h4>
        <select id="aeDur"><option value="">Until I switch it off</option><option value="turn" ${m.duration === 'turn' ? 'selected' : ''}>Until the start of my next turn (the Turn button ends it)</option></select>
        <p class="small muted">End battle and long rests switch every mode off.</p></section>
      ${state.dm ? `<section class="me-sec"><label class="row small me-ck"><input type="checkbox" id="aeShare" ${state.rulings?.modes?.[r.key] ? 'checked' : ''}> <b>DM: share this mode with every player</b></label><p class="small muted">Anyone with ${esc(r.name)} gets this mode (unless they set up their own). Goes out with the library.</p></section>` : ''}
      <section class="me-sec"><h4>Notes</h4><textarea id="aeNotes" rows="2" placeholder="Anything else to remember while it's on, e.g. can't cast spells">${esc(m.notes || '')}</textarea>
        <p class="small muted">Shown with your effects while the mode is on.</p></section>
    </div>`,
  [...(r.custom ? [{ label: 'Delete', value: 'del', kind: 'danger' }] : []), { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }], {
    onOpen: (el) => { if (isMode && !r.mode && text) setTimeout(() => modeSuggest(text)); el.addEventListener('change', (e) => {
      if (e.target.id === 'aeMode') { el.querySelector('#aeModeBox').hidden = !e.target.checked; if (e.target.checked && text && !el.querySelector('#aeNums .me-row, #aeAds .me-row')) modeSuggest(text); }
      if (e.target.id === 'aeSpend') el.querySelector('#aeNewTk').hidden = e.target.value !== '__new';
      if (e.target.classList.contains('me-stat')) { const sub = e.target.parentElement.querySelector('.me-sub'), h = modeSubOptions(e.target.value, ''); sub.innerHTML = h; sub.hidden = !h; }
    }); },
    onBody: (ev, finish) => {
      if (ev.target.closest('[data-ie-go]')) { finish('item'); return; }
      const add = ev.target.closest('[data-me-add]'), del = ev.target.closest('[data-me-del]');
      if (add) document.getElementById(add.dataset.meAdd === 'num' ? 'aeNums' : 'aeAds').insertAdjacentHTML('beforeend', modeRowHtml(add.dataset.meAdd, add.dataset.meAdd === 'num' ? 'ac' : 'save:STR', add.dataset.meAdd === 'num' ? '' : 'adv'));
      if (del) del.closest('.me-row').remove();
      if (ev.target.closest('[data-me-suggest]')) modeSuggest(text);
    },
  });
  if (v === 'item') return featAdj ? featOwnDialog(r) : itemId ? editItemDialog(itemId) : spellOwnDialog(spellI);
  if (v === 'del') return apply(A.removeCustom(CL(), r.key));
  if (v !== 'save') return;
  const val = (id) => document.getElementById(id)?.value ?? '';
  let c = CL();
  const g = val('aeGroup');
  if (g !== (r.ownHidden ? 'hidden' : r.group)) c = A.setGroup(c, r.key, g).character;
  if (r.custom && document.getElementById('aaTk') && val('aaTk') !== (r.tracker?.key || '')) c = A.updateCustom(c, r.key, { tracker: val('aaTk') || null }).character;
  if (r.custom && document.getElementById('aeName')) c = A.updateCustom(c, r.key, { name: val('aeName').trim() || r.name, range: val('aeRange').trim(), hit: val('aeHit').trim(), effect: val('aeEff').trim(), notes: val('aeCNotes').trim() }).character;
  if (document.getElementById('aeMode').checked) {
    const box = document.getElementById('aeModeBox'), { effects, adv } = readModeRows(box);
    const res = [...box.querySelectorAll('[data-res]:checked')].map((x) => x.dataset.res);
    const shows = [...box.querySelectorAll('[data-shows]:checked')].map((x) => x.dataset.shows);
    let spendKey = val('aeSpend');
    if (spendKey === '__new') {   // a tracker made here for it (Boots of Speed: once per Long Rest), linked to its row
      const rr = T.addTracker(c, { label: r.name, max: Math.max(1, +val('aeNewMax') || 1), reset: val('aeNewReset') || 'long', actionLink: r.name, ...(r.itemId ? { item: r.itemId } : {}) });
      c = rr.character; spendKey = rr.events[0].key;
    }
    c = A.setMode(c, r.key, { label: val('aeLabel').trim() || r.name, effects, adv, ...(res.length ? { resist: res } : {}), ...(shows.length ? { shows } : {}), ...(document.getElementById('aeInsp')?.checked ? { onInsp: true } : {}), ...(spendKey ? { spend: spendKey } : {}), notes: val('aeNotes').trim(), ...(val('aeDur') ? { duration: val('aeDur') } : {}) }).character;
  } else if (r.mode) c = A.setMode(c, r.key, null).character;
  await apply({ character: c, events: [] });
  // DM: the mode for everyone (kept with the rulings, sent with the library).
  if (state.dm && document.getElementById('aeShare')) {
    const share = document.getElementById('aeMode').checked && document.getElementById('aeShare').checked, had = !!state.rulings.modes[r.key];
    if (share || had) {
      const modes = { ...state.rulings.modes };
      if (share) modes[r.key] = (c.actionPrefs?.modes || {})[r.key]; else delete modes[r.key];
      state.rulings = { ...state.rulings, modes }; await Store.setMeta('rulings', state.rulings); A.setSharedModes(modes); setSourceTags(state.rulings.tags); render();
      await offerPublishRulings(share ? `${r.name}: mode shared with every player.` : `${r.name}: no longer shared.`);
    }
  }
}
/** The mode editor's "Fill in from its text": adds what the text says (rows highlighted), never removes what is there. */
function modeSuggest(text) {
  const box = document.getElementById('aeModeBox'); if (!box) return;
  const s = suggestMode(text, { columns: D.columns });
  const have = readModeRows(box);
  let added = 0;
  for (const e of s.effects) if (!have.effects.some((x) => x.stat === e.stat)) { document.getElementById('aeNums').insertAdjacentHTML('beforeend', modeRowHtml('num', e.stat, e.value, e.why, e.only)); added++; }
  for (const a of s.adv) if (!have.adv.some((x) => x.target === a.target)) { document.getElementById('aeAds').insertAdjacentHTML('beforeend', modeRowHtml('ad', a.target, a.x, a.why, a.only)); added++; }
  for (const d of s.resist) { const ck = box.querySelector(`[data-res="${d}"]`); if (ck && !ck.checked) { ck.checked = true; ck.parentElement.classList.add('me-new'); added++; } }
  if (s.duration && !box.querySelector('#aeDur').value) { box.querySelector('#aeDur').value = s.duration; box.querySelector('#aeDur').classList.add('me-new'); added++; }
  // Heroic Inspiration it gives, and a use it takes ("expend one use of your Bardic Inspiration").
  const insp = box.querySelector('#aeInsp');
  if (insp && !insp.checked && /\b(?:gain|gains|give|gives|have) Heroic Inspiration\b/i.test(text)) { insp.checked = true; insp.parentElement.classList.add('me-new'); added++; }
  const sp = box.querySelector('#aeSpend'), em = /\bexpend(?:ing)? (?:one|a|1) use of (?:your )?([A-Z][\w’' ]+?)(?:[.,;]|\s+to\b|\s+and\b|$)/.exec(text);
  if (sp && !sp.value && em) { const t = (D.trackers || []).find((x) => fold(x.label).startsWith(fold(em[1]))); if (t) { sp.value = t.key; sp.classList.add('me-new'); added++; } }
  // Things the sheet can't count (Bless's 1d4, "can't cast spells", how long it lasts) go in Notes.
  const notes = [...s.notes.filter((n) => !/^Resistance to (?!every)/.test(n)), ...(s.lasts ? [`Lasts ${s.lasts}`] : [])];
  const ta = box.querySelector('#aeNotes');
  // An older fill-in put "Speed doubled" in Notes: it's a number now.
  if (readModeRows(box).effects.some((x) => x.stat === 'speedMul')) ta.value = ta.value.replace(/\s*Speed doubled\.?/i, '').trim();
  const cur = ta.value.trim();
  const newNotes = notes.filter((n) => !cur.toLowerCase().includes(n.toLowerCase()));
  if (newNotes.length) { ta.value = [cur.replace(/[.\s]+$/, ''), newNotes.join('. ')].filter(Boolean).join('. ') + '.'; ta.classList.add('me-new'); added++; }
  const note = box.querySelector('#aeSugNote');
  note.hidden = false;
  note.innerHTML = added ? `<b>Added ${added} ${added === 1 ? 'thing' : 'things'} from its text</b> (highlighted; hover or long-press a line to see the words it came from). Check them, change or ✕ any that don't fit, then Save.`
    : (s.effects.length || s.adv.length || s.resist.length || s.notes.length) ? 'Everything its text suggests is already here.' : 'Nothing in its text that the sheet can work out. Add the lines yourself.';
}

async function actionAdd() {
  const v = await ask('Add an action', `<label>Name <input id="aaName" autocomplete="off"></label>
    <label>Group <select id="aaGroup">${A.GROUPS.map(([g, l]) => `<option value="${g}">${l}</option>`).join('')}</select></label>
    <div class="row wrap"><label class="grow">Range <input id="aaRange" placeholder="e.g. 30 ft"></label><label class="grow">Hit / DC <input id="aaHit" placeholder="STR+PROF, +5 or DC 8+WIS+PROF WIS"></label></div>
    <label>Effect <input id="aaEff" placeholder="1d8+STR Slashing, 2d6 Fire, or Prone"></label>
    <p class="small muted">STR, DEX… and PROF are worked out from your sheet, so they keep up as you level.</p>
    <label>Notes <textarea id="aaNotes" style="min-height:70px"></textarea></label>
    ${aaTkSel()}<p class="small muted">Its controls go on the row: Use for uses, the dice for rolled dice, Raise, Damage and Regain for a ward.</p>`,
  [{ label: 'Cancel', value: null }, { label: 'Add', value: 'add', kind: 'primary' }], { onOpen: (b) => b.querySelector('#aaName').focus() });
  if (v !== 'add') return;
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  if (!val('aaName')) return;
  return apply(A.addCustom(CL(), { name: val('aaName'), group: val('aaGroup'), range: val('aaRange'), hit: val('aaHit'), effect: val('aaEff'), notes: val('aaNotes'), ...(val('aaTk') ? { tracker: val('aaTk') } : {}) }));
}
/** The trackers a custom action can use. */
const aaTkSel = (sel = '') => `<label>Uses a tracker <select id="aaTk"><option value="">None</option>${(D.trackers || []).filter((t) => t.active).map((t) => `<option value="${esc(t.key)}" ${sel === t.key ? 'selected' : ''}>${esc(tkFull(t))}${t.type === 'ward' ? ' (ward)' : t.type === 'dice' ? ' (rolled dice)' : ''}</option>`).join('')}</select></label>`;
/** When something comes back, as one label used everywhere: words, a flat icon and its own colour, with a plain
 *  explanation on hover. Short Rest teal (hourglass), Long Rest purple (moon), Dawn amber (sun). */
const RESETS = {
  short: ['sr', 'fa:hourglass-half', 'Short Rest', 'Comes back when you finish a Short or Long Rest.'],
  short1: ['sr', 'fa:hourglass-half', 'Short Rest: 1', 'One comes back when you finish a Short Rest; all come back on a Long Rest.'],
  long: ['lr', 'fa:moon', 'Long Rest', 'Comes back only when you finish a Long Rest.'],
  dawn: ['dawn', 'fa:sun', 'Dawn', 'Comes back each day at dawn (for a magic item, often a die roll or a set number).'],
  dusk: ['dawn', 'fa:moon', 'Dusk', 'Comes back each day at dusk (for a magic item, often a die roll or a set number). The sheet gives it back on a Long Rest.'],
  midday: ['dawn', 'fa:sun', 'Midday', 'Comes back each day at midday (for a magic item, often a die roll or a set number). The sheet gives it back on a Long Rest.'],
  turn: ['turn', 'fa:rotate', 'Per turn', 'Comes back at the start of each of your turns.'],
};
function resetChip(r) {
  const k = String(r || '').toLowerCase(), x = RESETS[k] || (k.startsWith('short') ? RESETS.short : null);
  if (x) return `<span class="rb ${x[0]}" title="${esc(x[3])}">${ico(x[1])}<span>${esc(x[2])}</span></span>`;
  return r ? `<span class="rb" title="Comes back: ${esc(String(r))}">${esc(String(r))}</span>` : '<span class="rb" title="Doesn\'t come back by itself: set it yourself.">Manual</span>';
}
const levelChip = () => `<span class="rb lvl" title="The number goes up as you gain levels.">${ico('fa:arrow-trend-up')}<span>By level</span></span>`;
const trackerName = (label) => String(label || '').replace(/\s*:\s*charges$/i, '');
/** A tracker's name as shown: the friendly name you gave it, else its own. */
const tkName = (t) => (t?.nick || trackerName(t?.label || ''));
/** The friendly name with its own name after it: Horn (Horn of Silent Alarm). */
const tkFull = (t) => (t?.nick ? `${t.nick} (${trackerName(t.label)})` : trackerName(t?.label || ''));
const resetLabel = (r) => ({ short: 'Short Rest', short1: 'one back on a Short Rest', long: 'Long Rest', dawn: 'dawn', dusk: 'dusk', midday: 'midday' }[String(r).toLowerCase()] || String(r));

/* ----- stats column ----- */
/** Resistances, Immunities, Vulnerabilities (each with why), and what they are only when a feature is used. */
function defencesCardHtml(DF) {
  const chip = (e) => `<span class="df-chip${e.own ? ' own' : ''}" title="${esc(e.why + (e.note ? ': ' + e.note : ''))}">${esc(e.what)} <small>${esc(e.why)}</small>${e.own ? `<button class="x-sm" data-act="defDel" data-id="${esc(e.id)}" aria-label="Remove ${esc(e.what)}">×</button>` : ''}</span>`;
  const row = (label, list) => `<div class="df-row"><span class="df-k">${label}</span><span class="df-v">${list.length ? list.map(chip).join('') : '<span class="muted">None</span>'}</span></div>`;
  const KIND = { resist: 'Resistance', immune: 'Immunity', vuln: 'Vulnerability', saves: 'Saves' };
  const groups = new Map();
  for (const e of DF.when) { const k = `${e.kind}|${e.why}|${e.when}`; if (!groups.has(k)) groups.set(k, { ...e, whats: [] }); groups.get(k).whats.push(e.what); }
  const when = groups.size ? `<details class="df-when"><summary>Only sometimes (${groups.size})</summary>${[...groups.values()].map((g) => `<div class="df-w"><b>${KIND[g.kind]}</b>: ${esc(g.whats.join(', '))} <span class="muted small">· ${esc(g.why)} · ${esc(g.when)}</span></div>`).join('')}</details>` : '';
  return `<div class="card" id="defCard"><h3><span class="grow">Defences</span><button class="sm" data-act="defAdd">+ Add</button></h3>
    ${row('Resistances', DF.resist)}${row('Immunities', DF.immune)}${row('Vulnerabilities', DF.vuln)}${when}</div>`;
}
async function defAddDialog() {
  const v = await ask('Add a defence', `<label>Kind<select id="dfKind"><option value="resist">Resistance</option><option value="immune">Immunity</option><option value="vuln">Vulnerability</option><option value="saves">Saving throw note</option></select></label>
    <label>What<input id="dfWhat" placeholder="Fire · Charmed · Advantage on saves against spells"></label>
    <label>Why<input id="dfWhy" placeholder="Ring of Fire Resistance · a blessing · DM ruling"></label>`, [{ label: 'Cancel', value: null }, { label: 'Add', value: true, kind: 'primary' }]);
  if (!v) return;
  const what = document.getElementById('dfWhat')?.value.trim(); if (!what) return;
  const next = JSON.parse(JSON.stringify(CL()));
  next.defences = [...(next.defences || []), { id: 'df' + Date.now().toString(36), kind: document.getElementById('dfKind').value, what, why: document.getElementById('dfWhy')?.value.trim() || '' }];
  await apply({ character: next, events: [] });
}
/** The Stats column as the player laid it out (Menu → Customise layout): cards in their order, groups as one card. */
function statsHtml() {
  const map = sideCardMap();
  return LY.layoutOf(CL(), 'side').items.map((x) => {
    if (!LY.isGroup(x)) return map[x] || '';
    const inner = x.items.map((id) => map[id] || '').join('');
    return inner ? `<div class="card sgrp" data-sg="${esc(x.id)}"><h3><span class="sg-ic" aria-hidden="true">${ico(x.icon)}</span><span class="grow">${esc(x.name)}</span><span class="sg-n">${x.items.filter((id) => map[id]).length}</span></h3><div class="sg-body">${inner}</div></div>` : '';
  }).join('');
}
/** Every Stats column card, by id (see lib/layout.js SIDE_ITEMS). '' when it has nothing to show. */
function sideCardMap() {
  const c = state.char;
  const locked = !!c.locked;
  // As the old sheet: no rolling from these rows (the DICE box in Quick stats rolls). A and D mark a save or skill as
  // having Advantage or Disadvantage (from a feature, an item, a spell); the bonus shows green or red.
  // Your own marks first; otherwise what armour and conditions do (auto: dotted, with the reason on hover / tap of i).
  const own = c.adMarks || {}, auto = D.autoAd || {};
  const marks = Object.fromEntries([...new Set([...Object.keys(own), ...Object.keys(auto)])].map((k) => [k, own[k] || (auto[k] && auto[k].x !== 'none' ? auto[k].x : null)]));
  const why = (k) => (!own[k] && auto[k] ? auto[k].why.join(', ') : '');
  const ad0 = (k) => locked ? `<span class="ad${marks[k] === 'adv' ? ' on-a' : ''}" title="Locked">A</span><span class="ad${marks[k] === 'dis' ? ' on-d' : ''}" title="Locked">D</span>` : `<button class="ad${marks[k] === 'adv' ? ' on-a' : ''}" data-act="adMark" data-k="${esc(k)}" data-x="adv" aria-pressed="${marks[k] === 'adv'}" title="Has Advantage">A</button><button class="ad${marks[k] === 'dis' ? ' on-d' : ''}" data-act="adMark" data-k="${esc(k)}" data-x="dis" aria-pressed="${marks[k] === 'dis'}" title="Has Disadvantage">D</button>`;
  const ad = (k) => { const h = ad0(k); return why(k) ? `<span class="ad-auto" title="${esc(why(k))}">${h}</span>` : h; };
  const bcls = (k) => (marks[k] === 'adv' ? ' adv' : marks[k] === 'dis' || marks[k] === 'fail' ? ' dis' : '');
  const abil = `<div class="card" id="abilCard"><h3><span class="grow">Abilities</span>${locked ? '<span class="lock-note" title="Stats are locked">🔒</span>' : ''}</h3><div class="abil">${ABILITIES.map((k) => `<div class="ab-box"><span class="k">${k}</span><span class="m num">${sign(D.mods[k])}</span><span class="s num">${D.scores[k]}</span></div>`).join('')}</div></div>`;
  const saves = `<div class="card" id="savesCard"><h3>Saving throws</h3><div class="list">${ABILITIES.map((k) => `<div class="li"><span class="dot ${D.saves[k].prof ? 'p1' : ''}"></span><span class="lk"><b class="ab">${k}</b> ${ABILITY_NAMES[k]}</span>${ad('save:' + k)}<span class="b num${bcls('save:' + k)}" ${why('save:' + k) ? `title="${esc(why('save:' + k))}"` : ''}>${marks['save:' + k] === 'fail' ? 'Fail' : sign(D.saves[k].bonus)}</span></div>`).join('')}</div></div>`;
  const DF = defences(c, LB(), D);
  const svIcon = (x) => x === 'adv' ? '<span class="sv-ic a" title="Advantage">A</span>' : x === 'dis' ? '<span class="sv-ic d" title="Disadvantage">D</span>' : '<span class="sv-ic b" title="Bonus">+</span>';
  const svNotes = DF.saves.length ? `<div class="sv-notes">${DF.saves.map((e) => `<div class="sv-n">${svIcon(e.x)}<span>${esc(e.what.replace(/^(Advantage|Disadvantage) on /, ''))} <span class="muted small">${esc(e.why)}</span>${e.own ? ` <button class="x-sm" data-act="defDel" data-id="${esc(e.id)}" aria-label="Remove">×</button>` : ''}</span></div>`).join('')}</div>` : '';
  const savesAll = saves.replace(/<\/div>$/, svNotes + '</div>');
  const dot = (n, s) => { const cls = s.prof === 2 ? 'p2' : s.prof ? 'p1' : s.half ? 'half' : ''; const what = s.prof === 2 ? 'expertise' : s.prof ? 'proficient' : 'not proficient'; return locked ? `<span class="dot ${cls}" title="${esc(n)}: ${what}"></span>` : `<button class="dot ${cls}" data-act="skProf" data-skill="${esc(n)}" aria-label="${esc(n)}: ${what}. Change"></button>`; };
  const skills = `<div class="card" id="skillsCard"><h3>Skills<button class="hint-i" data-act="skInfo" aria-expanded="${!!state.skInfo}" aria-label="What the circles mean">i</button></h3>${state.skInfo ? `<p class="small muted">○ none · ● prof · ⊙ exp. A / D: has Advantage / Disadvantage. ${locked ? 'Locked: unlock at the top of the ⋯ menu to change these.' : 'Tap a circle or A / D to change it.'}</p>` : ''}<div class="list">${Object.entries(D.skills).map(([n, s]) => `<div class="li" title="${esc(skillWhy(c, n, s).text)}">${dot(n, s)}<span class="lk" data-act="skWhy" data-skill="${esc(n)}"><b class="ab">${s.ab}</b> ${esc(n)}${s.extra?.length ? ` <span class="sk-ex" title="Included in the total">${esc(s.extra.join(', '))}</span>` : ''}</span>${ad('skill:' + n)}<span class="b num${bcls('skill:' + n)}">${sign(s.bonus)}</span></div>`).join('')}</div></div>`;
  const pv = D.passives, pr = D.proficiencies || c.proficiencies || {};
  // One line per way of casting: each class, then each feat or species trait that gives spells (Magic Initiate, Elven
  // Lineage), named "<source> spells", even when its numbers match a class's.
  const casting = D.casting.map((x) => `<dt>${esc(x.type === 'other' ? `${x.cls} spells` : x.cls)}</dt><dd>spell DC ${x.dc} · attack ${sign(x.attack)} · ${x.ability || '?'}</dd>`).join('');
  const masteries = D.masteries || (c.custom?.features || []).filter((f) => /weapon mastery/i.test(f.group || '')).map((f) => f.name);
  const other = `<div class="card"><h3><span class="grow">Senses and proficiencies</span>${locked ? '' : '<button data-act="profEdit">✎ Edit</button>'}</h3>
    <dl class="kv">
    ${sensesList(c).length ? `<dt>Senses</dt><dd>${esc(sensesList(c).join(', '))}</dd>` : ''}
    ${casting}
    ${pr.armor?.length ? `<dt>Armour</dt><dd>${esc(pr.armor.join(', '))}</dd>` : ''}${pr.weapons?.length ? `<dt>Weapons</dt><dd>${esc(pr.weapons.join(', '))}</dd>` : ''}
    ${masteries.length ? `<dt>Weapon Mastery</dt><dd>${esc(masteries.join(', '))}</dd>` : ''}
    ${pr.tools?.length ? `<dt>Tools</dt><dd>${esc(pr.tools.join(', '))}</dd>` : ''}${pr.languages?.length ? `<dt>Languages</dt><dd>${esc(pr.languages.join(', '))}</dd>` : ''}
    </dl></div>`;
  const passives = `<div class="card pv-card" id="passivesCard"><h3>Passives</h3><div class="pv3">${[['Perception', pv.Perception], ['Investigation', pv.Investigation], ['Insight', pv.Insight]].map(([k, v]) => `<div class="qc"><span class="l">${k}</span><span class="v num">${v}</span></div>`).join('')}</div></div>`;
  return { death: deathSavesHtml(), quick: quickStatsHtml(), defences: defencesCardHtml(DF), spirits: spiritsCardHtml(), slots: slotsQsHtml(), abil, saves: savesAll, skills, passives, log: logCardHtml(), other };
}

/* ----- casting header, as the old sheet: CASTING · SAVE DC · ATK · MOD (Spells and Actions tabs) ----- */
/** Class casting, plus a feat's or species' (Magic Initiate) only where its DC or attack differs from a class's:
    with the same ability it is the same numbers, so it isn't listed twice. */
function castingShown() {
  const cls = D.casting.filter((x) => x.type !== 'other');
  return [...cls, ...D.casting.filter((x) => x.type === 'other' && !cls.some((k) => k.dc === x.dc && k.attack === x.attack))];
}
/** The different save DC / spell attack pairs, by spellcasting ability: Sorcerer and Bard (both CHA) are one, an
    Artificer (INT) another. [{ dc, attack, abil: 'CHA', cls: ['Bard', 'Sorcerer'], first }] */
function dcGroups() {
  const m = new Map();
  for (const x of castingShown()) {
    const k = `${x.dc}|${x.attack}`;
    if (!m.has(k)) m.set(k, { dc: x.dc, attack: x.attack, ab: new Set(), cls: [], first: x });
    const g = m.get(k); if (x.ability) g.ab.add(x.ability); g.cls.push(x.type === 'other' ? `${x.cls} spells` : x.cls);
  }
  return [...m.values()].map((g) => ({ ...g, abil: [...g.ab].join('/') || '?' }));
}
const dcMulti = () => dcGroups().length > 1;
/** The second, third… spellcasting ability's DC and attack in their own colour, the same everywhere (top bar, Quick
    stats, casting header, spell and action rows), so a glance says which a spell uses. '' for the first, or one. */
function dcCls(dc, attack = null) {
  if (dc == null && attack == null) return '';
  const gs = dcGroups(); if (gs.length < 2) return '';
  const i = gs.findIndex((g) => (dc == null || g.dc === dc) && (attack == null || g.attack === attack));
  return i > 0 ? ` dcg-${Math.min(i, 3)}` : '';
}
function castCardHtml() {
  if (!D.casting.length) return '';
  const pin = lsGet('castPin', true);
  return `<div class="card cast-card${pin ? ' pinned' : ''}">${castingHeaderHtml(pin)}</div>`;
}
function castingHeaderHtml(pin) {
  const all = castingShown();
  if (!all.length) return '';
  const gs = dcGroups();
  if (gs.length > 1) {
    return `<div class="cast-multi"><span class="l">Casting</span><span class="l">Save DC</span><span class="l">Atk</span><span class="l">Mod</span><button class="icon cast-pin" data-act="castPin" aria-pressed="${!!pin}" title="${pin ? 'Unpin: let this scroll away' : 'Pin to the top while you scroll'}" aria-label="${pin ? 'Unpin' : 'Pin'}">${ico('fa:thumbtack')}</button>
      ${gs.map((g, gi) => `<span class="cm-who${gi ? ` dcg-${Math.min(gi, 3)}` : ''}"><b>${esc(g.abil)}</b> <span class="muted">${esc(g.cls.join(', '))}</span></span><span class="box acc num${gi ? ` dcg-${Math.min(gi, 3)}` : ''}">${g.dc}</span><button class="box teal num${gi ? ` dcg-${Math.min(gi, 3)}` : ''}" data-act="spellAtk" data-v="${g.attack}" data-cls="${esc(g.first.cls)}" title="Roll a ${esc(g.abil)} spell attack">${sign(g.attack)}</button><span class="box num">${sign(D.mods[g.first.ability] ?? 0)}</span><span></span>`).join('')}</div>`;
  }
  const x = all.find((k) => k.cls === state.castCls) || all[0];
  const sel = all.length > 1
    ? `<select data-act="castCls" aria-label="Spellcasting class">${all.map((k) => `<option value="${esc(k.cls)}" ${k === x ? 'selected' : ''}>${esc(k.ability || '?')} · ${esc(k.cls)}</option>`).join('')}</select>`
    : `<span class="v small">${esc(x.ability || '?')}</span>`;
  // One slim line: ability · Save DC · Attack (tap to roll) · Mod. How each is worked out is on hover / long-press.
  return `<div class="cast-head slim"><span class="ch-ab">${sel}</span>
    <span class="ch" title="Spell save DC: 8 + ${esc(x.ability || 'ability')} modifier + Proficiency Bonus"><span class="l">Save DC</span><span class="box acc num">${x.dc}</span></span>
    <button class="ch" data-act="spellAtk" data-v="${x.attack}" data-cls="${esc(x.cls)}" title="Roll a spell attack: ${esc(x.ability || 'ability')} modifier + Proficiency Bonus"><span class="l">Attack</span><span class="box teal num">${sign(x.attack)}</span></button>
    <span class="ch" title="${esc(x.ability || 'Spellcasting ability')} modifier"><span class="l">Mod</span><span class="box num">${sign(D.mods[x.ability] ?? 0)}</span></span>
    <button class="icon cast-pin" data-act="castPin" aria-pressed="${!!pin}" title="${pin ? 'Unpin: let this scroll away' : 'Pin to the top while you scroll'}" aria-label="${pin ? 'Unpin' : 'Pin'}">${ico('fa:thumbtack')}</button></div>`;
}

/* ----- spells, as the old sheet's table: LV · NAME · A/BA/R · RANGE/AREA · HIT/DC, grouped by level with the
   slots for that level beside the heading. Tap the level badge to cast, the row for details. ----- */
const ORD = ['At Will', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];
const ECO = { action: 'A', bonus: 'BA', reaction: 'R' };
/** ∑ Totals, as the old sheet: per class cantrips and prepared spells against the limit, always-prepared
    spells, spells from species, feats and items, and every spell slot level with how many are left. */
function spellTotalsHtml(list, limits, left) {
  const num = (n, max) => max == null ? `<b class="teal">${n}</b>` : `<b class="${n >= max ? 'amber' : 'teal'}">${n}/${max}</b>`;
  const cls = D.casting.map((x) => { const l = limits[x.cls] || {}, n = prepCounts(list, x.cls); const lv = D.classes.find((k) => k.cls === x.cls)?.level; return `<div class="st-row"><div class="st-h">${esc(x.cls)} Lv${lv ?? ''}</div><div class="st-v">Cantrips: ${num(n.cantrips, l.cantrips)} <span title="2024 rules: one total, of any level you have spell slots for">Prepared, any level: ${num(n.prepared, l.prepared)}</span></div></div>`; }).join('');
  const classNames = new Set(D.casting.map((x) => fold(x.cls)));
  const always = list.filter((x) => x.always && x.level > 0).length;
  const other = list.filter((x) => !x.always && !classNames.has(fold(x.from || '')));
  const oc = other.filter((x) => x.level === 0).length, os = other.filter((x) => x.level > 0).length;
  const sl = (l, n) => `<b class="${l ? 'teal' : 'amber'}">${l}/${n}</b>`;
  const slots = D.slots.map((n, k) => `<span class="st-slot"><span>${ordinal(k + 1)}</span> ${sl(left.regular[k], n)}</span>`).join('') + (left.pact ? `<span class="st-slot"><span>Pact ${ordinal(left.pact.level)}</span> ${sl(left.pact.left, left.pact.count)}</span>` : '');
  const totalSlots = D.slots.reduce((a, b) => a + b, 0) + (left.pact?.count || 0), totalLeft = left.regular.reduce((a, b) => a + b, 0) + (left.pact?.left || 0);
  // Room to prepare more (or too many): the button lights up, and says how many.
  const room = D.casting.reduce((t, x) => { const l = limits[x.cls] || {}, n = prepCounts(list, x.cls); return t + Math.max(0, (l.cantrips ?? 0) - n.cantrips) + Math.max(0, (l.prepared ?? 0) - n.prepared); }, 0);
  const over = D.casting.some((x) => { const l = limits[x.cls] || {}, n = prepCounts(list, x.cls); return (l.cantrips != null && n.cantrips > l.cantrips) || (l.prepared != null && n.prepared > l.prepared); });
  return `<details class="sp-tot${room ? ' room' : ''}${over ? ' over' : ''}"><summary title="${room ? `You can add ${room} more` : over ? 'More than you can prepare' : 'Totals'}"><span class="st-i">∑</span><span>Totals</span>${room ? `<b class="st-room">+${room}</b>` : over ? '<b class="st-room">!</b>' : ''}</summary><div class="st-pop">${cls}
    ${always ? `<div class="st-row"><div class="st-h t">Subclass / always prepared</div><div class="st-v">Spells: <b class="teal">${always}</b></div></div>` : ''}
    ${oc || os ? `<div class="st-row"><div class="st-h p">Species / Feat / Item / Other</div><div class="st-v">${oc ? `Cantrips: <b class="teal">${oc}</b> ` : ''}${os ? `<span>Spells: <b class="teal">${os}</b></span>` : ''}</div></div>` : ''}
    ${totalSlots ? `<div class="st-row"><div class="st-h">Spell slots · ${totalLeft} of ${totalSlots} left</div><div class="st-v st-slots">${slots}</div></div>` : ''}</div></details>`;
}
function spellsHtml() {
  const c = state.char;
  const list = characterSpells(c, state.lib);
  if (!D.casting.length && !list.length) return '<div class="card"><h3>Spells</h3><p class="muted">No spellcasting.</p></div>';
  const limits = prepLimits(D);
  const counts = D.casting.map((x) => {
    const l = limits[x.cls], n = prepCounts(list, x.cls);
    return l ? `<span class="pill"><b>${esc(x.cls)}</b> ${[l.cantrips !== null ? `cantrips ${n.cantrips}/${l.cantrips}` : '', l.prepared !== null ? `prepared ${n.prepared}/${l.prepared}` : ''].filter(Boolean).join(' · ')}</span>` : '';
  }).join('');
  const left = P.slotsLeft(c, D);
  const showAll = !!state.spShowAll, q = fold((state.spQ || '').trim());
  const shown = list.filter((s) => (showAll || s.level === 0 || s.prepared || s.always || s.free || s.single) && (!q || fold(s.name).includes(q)));
  const hidden = list.length - list.filter((s) => s.level === 0 || s.prepared || s.always || s.free || s.single).length;
  const avail = showAll ? classPool(list, limits, q) : [];
  const byLevel = new Map(), availBy = new Map();
  for (const s of shown) { if (!byLevel.has(s.level)) byLevel.set(s.level, []); byLevel.get(s.level).push(s); }
  for (const a of avail) { if (!byLevel.has(a.lv)) byLevel.set(a.lv, []); if (!availBy.has(a.lv)) availBy.set(a.lv, []); availBy.get(a.lv).push(a); }
  const conc = (c.play || {}).concentration;
  const castFor = (from) => D.casting.find((x) => fold(x.cls) === fold(from || '')) || D.casting[0] || null;
  const slotBoxes = (lvl) => {
    const n = D.slots[lvl - 1] || 0;
    if (!n) return '';
    const used = n - left.regular[lvl - 1];
    return `<span class="pips sp-slots" style="--lc:${LEVEL_COLOURS[lvl] || '#8a8aaa'}">${Array.from({ length: n }, (_, k) => `<button class="pip sq" data-act="slot" data-level="${lvl}" data-i="${k}" aria-pressed="${k >= n - used}" aria-label="Level ${lvl} slot ${k + 1}"></button>`).join('')}</span>`;
  };
  // One class: "Bard" under every Bard spell says nothing; other sources (species, feats, items) still show.
  const soleClass = D.classes.length === 1 ? D.classes[0].cls : null;
  const row = (s) => {
    const e = s.entry || {}, f = e.fields || {}, cast = castFor(s.cls || s.from);
    const slots = castsWithSlots(c, D, s);
    // The same label as on Actions: a free or single use always shows as that, even when slots could cast it too.
    const atWill = s.grant === 'atWill' && s.level > 0, ritOnly = s.grant === 'ritual';
    const use = s.free || (!s.free && !atWill && !ritOnly && s.single) || null;
    // Free casts all spent, but spell slots can still cast it (Forest Gnome, Magic Initiate): the button is the slot level again.
    const freeGone = !!(s.free && s.level > 0 && !P.usesLeft(s.free) && slots);
    const badge = s.level === 0 ? ORD[0] : s.free && !freeGone ? 'Free' : freeGone ? ORD[s.fixedLevel || s.level] : atWill ? 'At Will' : ritOnly ? 'Ritual' : s.single ? '1×' : ORD[s.fixedLevel || s.level];
    const out = !!(use && use.used && !slots) || !!spCharge(s)?.low;
    const hit = A.spellHit(e, cast, formulaVars());
    const hitHtml = !hit ? '<span class="muted nil">—</span>' : hit.attack != null ? `<button class="box teal num${dcCls(null, hit.attack)}" data-act="spellAtk" data-v="${hit.attack}" data-cls="${esc(cast?.cls || '')}">${sign(hit.attack)}</button>` : hit.save ? `<span class="box sv${dcCls(hit.dc)}" title="${esc(hit.save)} save${hit.dc != null ? `, DC ${hit.dc}` : ''}"><small>${esc(hit.save)}</small>${hit.dc != null ? ` <span class="num hdc-dc">${hit.dc}</span>` : ''}</span>` : '<span class="muted nil">—</span>';
    const eco = A.economyOf('', f['Casting Time']);
    const lead = (s.concentration ? concTag() : '') + (s.ritual ? ritTag() : '');
    const tags = [
      s.free ? `<span class="tag free${s.free.used ? ' used' : ''}" title="Free cast, ${perRest(s.free).toLowerCase()}, then spell slots">Free${usesN(s.free) || (s.free.used ? ' · Used' : '')}</span>` : '',
      s.single ? `<span class="tag free${s.single.used ? ' used' : ''}" title="${perRest(s.single)}, uses no spell slot">${usesN(s.single) ? 'Uses' + usesN(s.single) : '1×' + (s.single.used ? ' · Used' : '')}</span>` : '',
      chargeTag(s),
      s.cost ? (() => { const tr = P.costTracker(D, s.cost); return `<span class="tag pts${tr && tr.left < s.cost.n ? ' used' : ''}" title="Casting it spends ${s.cost.n} ${esc(s.cost.label)}${tr ? ` (${tr.left}/${tr.max} left)` : ': no tracker for it yet'}, not a spell slot">${s.cost.n} ${esc(tr ? tkName(tr) : s.cost.label)}</span>`; })() : '',
      s.grant === 'atWill' && s.level > 0 ? `<span class="tag free" title="${esc(s.from || 'A feature')} casts it without a spell slot">Uses no spell slot</span>` : '',
      s.grant === 'ritual' ? `<span class="tag r" title="${esc(s.from || 'A feature')}: only as a Ritual">Ritual only</span>` : '',
      s.missing ? '<span class="tag miss">Not in database</span>' : '',
      s.limit ? `<span class="tag" title="Your subclass’s spell table limits it to this">${esc(cap(s.limit))}</span>` : '',
      s.itemOff ? `<span class="tag miss" title="${esc(cap(s.itemOff))}">${/^attune/.test(s.itemOff) ? 'Attune to cast' : 'Equip to cast'}</span>` : '',
      conc && conc.spell === s.name ? concTag(' Concentrating') : '',
    ].join('');
    const range = rangeShort(f.Range), area = A.spellArea(e.text, f);
    const fieldList = ['Casting Time', 'Range', 'Components', 'Duration', 'School'].filter((k) => f[k]).map((k) => `<dt>${k}</dt><dd>${esc(f[k])}</dd>`).join('');
    const fromItem = !slots && s.level > 0;
    return `<details data-side="sp:${s.index}" class="spr ${s.prepared || s.always || use || s.level === 0 ? '' : 'unprep'}${out ? ' out' : ''}${s.itemOff ? ' item-off' : ''}" data-name="${esc(fold(s.name))}"><summary>
      <span class="nr-cast"><button class="lv${(use && !freeGone) || atWill || ritOnly ? ' one' : ''}${s.level === 0 ? ' cantrip' : ''}" data-act="cast" data-i="${s.index}" title="Cast ${esc(s.name)}" ${out ? 'disabled' : ''}>${badge}</button><span class="eco">${f['Casting Time'] ? `<span class="box sm nr-time" title="${esc(f['Casting Time'])}">${esc(timeBox(f['Casting Time']))}</span>` : ''}</span></span>
      <span class="nm"><span class="nr-t"><span class="n">${glueName(s.name, lead)}</span>${tags}${featSpellList(s) ? `<button class="sp-sw" data-act="spSwap" data-i="${s.index}" title="Swap for another ${esc(featSpellList(s))} spell${/magic initiate/i.test(s.from || '') ? ' (2024 rules: when you gain a level)' : ''}" aria-label="Swap ${esc(s.name)} for another ${esc(featSpellList(s))} spell">⇄</button>` : ''}</span><span class="src nr-m">${[esc(f.School || ''), fromItem ? spellSrcHtml(s, { tagged: true }) || `<b class="itm-pill">${esc(s.from || 'Item')}</b>` : spellSrcHtml(s, { tagged: true })].filter(Boolean).join('<i class="nr-dot">·</i>')}</span></span>
      <span class="rng">${range ? rangeNice(f.Range) : '—'}${areaNice(area)}</span>
      <span class="hdc">${hitHtml}</span><span class="eff">${spellEffHtml(e, cast, s.index, s)}</span></summary>
      <div class="body"><dl class="fields">${fieldList}</dl>${paras(e.text)}${f['At Higher Levels'] ? `<p><b>Using a higher-level slot.</b> ${esc(f['At Higher Levels'])}</p>` : ''}${s.notes ? `<p class="muted">${esc(s.notes)}</p>` : ''}
      ${fromItem ? `<p class="small muted">Cast from ${esc(s.from || 'its item')}${s.single ? `, once per ${s.single.reset === 'short' ? 'Short' : 'Long'} Rest` : ''}: not with spell slots.</p>` : ''}
      <div class="row"><button class="primary" data-act="cast" data-i="${s.index}" ${out ? 'disabled' : ''}>Cast</button>${s.always ? '<span class="muted small">Always prepared</span>' : s.level > 0 ? `<button data-act="prep" data-i="${s.index}">${s.prepared ? 'Unprepare' : 'Prepare'}</button>` : ''}<button class="danger" data-act="spRemove" data-i="${s.index}">Remove</button></div></div></details>`;
  };
  // Drag a heading's right edge to size its column (double-click: back to normal); ⊞ Cols shows or hides them.
  const head = `<div class="spr-head nr-head k-s" aria-hidden="true"><span class="h-l"></span><span class="h-n">Name</span><span class="h-t eco">Time</span><span class="h-r rng">Range</span><span class="h-h hdc">Hit/DC</span><span class="h-e eff">Effect</span></div>`;
  // A spell on the class list that isn't on the sheet: + to take it, or ⇄ to swap it in when the class is full.
  const availRow = (a) => {
    const e = a.e, f = e.fields || {}, cast = castFor(a.cls), hit = A.spellHit(e, cast, formulaVars()), eco = A.economyOf('', f['Casting Time']);
    const hitHtml = !hit ? '<span class="muted nil">—</span>' : hit.attack != null ? `<span class="box teal num${dcCls(null, hit.attack)}">${sign(hit.attack)}</span>` : hit.save ? `<span class="box${dcCls(hit.dc)}">${esc(hit.save)}${dcMulti() && hit.dc != null ? `<small class="num hdc-dc">${hit.dc}</small>` : ''}</span>` : '<span class="muted nil">—</span>';
    const range = rangeShort(f.Range), area = A.spellArea(e.text, f);
    return `<details class="spr avail" data-lib="${esc(e.id)}" data-name="${esc(fold(e.name))}"><summary>
      <span class="nr-cast"><button class="lv add${a.all.every((o) => o.full) ? ' swap' : ''}" data-act="spLearn" data-cls="${esc(a.all.map((o) => o.cls).join('|'))}" data-id="${esc(e.id)}" title="${a.full ? `Your ${esc(a.cls)} ${a.lv ? 'prepared spells are' : 'cantrips are'} full: swap this in for one of yours` : a.lv ? 'Add and prepare this spell' : 'Learn this cantrip'}">${a.all.every((o) => o.full) ? '⇄' : '+'}</button><span class="eco">${f['Casting Time'] ? `<span class="box sm nr-time" title="${esc(f['Casting Time'])}">${esc(timeBox(f['Casting Time']))}</span>` : ''}</span></span>
      <span class="nm"><span class="nr-t"><span class="n">${glueName(e.name, (/concentration/i.test(f.Duration || '') ? concTag() : '') + (/ritual/i.test(f['Casting Time'] || '') || e.ritual ? ritTag() : ''))}</span>${srcTag(e.source)}</span><span class="src nr-m">${[esc(f.School || ''), esc(a.all.map((o) => o.cls).join(' · ') + ' list')].filter(Boolean).join('<i class="nr-dot">·</i>')}</span></span>
      <span class="rng">${range ? rangeNice(f.Range) : '—'}${areaNice(area)}</span><span class="hdc">${hitHtml}</span><span class="eff">${spellEffHtml(e, cast, null)}</span></summary>
      <div class="body"><div class="txt rt">${renderDesc(e.text || '', descCtx())}</div></div></details>`;
  };
  // Every slot level shows its pips, even with no spell of that level (for upcasting).
  if (!q) D.slots.forEach((n, k) => { if (n && !byLevel.has(k + 1)) byLevel.set(k + 1, []); });
  const groups = [...byLevel.entries()].sort((a, b) => a[0] - b[0]).map(([lvl, spells]) => `<details class="sp-group" data-lvl="${lvl}" open><summary><span class="t">▾ ${lvl === 0 ? 'Cantrips' : 'Level ' + lvl}</span><span class="muted">${spells.length}</span>${lvl ? slotBoxes(lvl) : ''}</summary>${spells.length || availBy.has(lvl) ? head + [...spells].sort((a, b) => a.name.localeCompare(b.name)).map(row).join('') + (availBy.has(lvl) ? `<div class="sp-avail-h small">Not on your sheet: ${availBy.get(lvl).length} on your class list</div>` + availBy.get(lvl).map(availRow).join('') : '') : '<p class="small muted sp-none">No spells of this level: use these slots to upcast.</p>'}</details>`).join('');
  const pact = left.pact ? `<div class="sp-pact small">Pact Magic: level ${left.pact.level} · ${left.pact.left}/${left.pact.count} <span class="pips sp-slots">${Array.from({ length: left.pact.count }, (_, k) => `<button class="pip sq pact" data-act="slot" data-level="pact" data-i="${k}" aria-pressed="${k >= left.pact.left}" aria-label="Pact slot ${k + 1}"></button>`).join('')}</span></div>` : '';
  const tools = `<div class="act-tools"><input id="spQ" type="search" placeholder="Search spells…" aria-label="Search spells" value="${esc(state.spQ || '')}">
    ${spellTotalsHtml(list, limits, left)}<button data-act="spAll" aria-pressed="${showAll}" title="Every spell you could pick: the ones you haven't prepared and the rest of your class list, to add or swap in">★ Show all${hidden && !showAll ? ` (${hidden} unprepared)` : ''}</button><button data-act="spAdd" title="Any spell from your database, on any list">+ Add spell</button>${spColsHtml()}</div>`;
  const spHide = lsGet('spCols', []);
  return `${castCardHtml()}<div class="card sp-card nrs v-${listView('sp')}${spHide.map((k) => ' hide-' + k).join('')}" data-cwbox="sp" style="${cwStyle('sp', spHide)}">${tools}${spBarsHtml()}${pact}${groups || '<p class="muted">No spells here.</p>'}</div>`;
}

const SP_COLS = [['eco', 'A / BA / R (casting time)'], ['rng', 'Range'], ['hdc', 'Hit / DC'], ['eff', 'Effect']];
const spColsHtml = () => { const h = new Set(lsGet('spCols', [])); return `<details class="tb-drop tb-view" id="spCols"><summary class="tb"><span class="tb-i">☰</span><span class="tb-l">View</span></summary><div class="tb-menu">${viewTop('sp')}<p class="tbm-h">Columns</p>${SP_COLS.map(([k, l]) => `<label class="row"><input type="checkbox" data-act="spCol" data-col="${k}" ${h.has(k) ? '' : 'checked'}> ${l}</label>`).join('')}${rowLookHtml(['sp'])}<button type="button" data-act="colReset" data-tbl="sp">Reset column widths</button>${spacingHtml('spells')}</div></details>`; };
/* Table columns (Spells, Actions, Items): drag a heading's right edge to size that column, double-click to reset.
   Widths are kept per table on this device, as CSS variables on the table's card (--c-<column>). */
const cwHandle = (tbl, k) => `<i class="cw" data-tbl="${tbl}" data-cw="${k}" title="Drag to resize · double-click to reset"></i>`;
const cwStyle = (tbl, hidden = []) => Object.entries(lsGet('colW.' + tbl, {})).map(([k, w]) => `--c-${k}:${+w}px`).concat(hidden.map((k) => `--c-${k}:0px`)).join(';');
function onColDown(ev) {
  const h = ev.target.closest('[data-cw]'); if (!h) return;
  ev.preventDefault(); ev.stopPropagation();
  const k = h.dataset.cw, tbl = h.dataset.tbl, box = h.closest('[data-cwbox]'), cell = h.parentElement, x0 = ev.clientX, w0 = cell.getBoundingClientRect().width;
  if (!box) return;
  h.setPointerCapture(ev.pointerId); document.body.classList.add('resizing');
  const move = (e) => { const w = Math.round(Math.max(/^(nm|an)$/.test(k) ? 100 : 28, Math.min(640, w0 + e.clientX - x0))); box.style.setProperty('--c-' + k, w + 'px'); };
  const up = () => { document.body.classList.remove('resizing'); h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
    const w = parseInt(box.style.getPropertyValue('--c-' + k), 10); if (w) lsSet('colW.' + tbl, { ...lsGet('colW.' + tbl, {}), [k]: w }); };
  h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}
/** Land type (Circle of the Land) and each feat that brings spells (Magic Initiate…), folded together into one small line:
    their names and choices in the line, the land buttons and the feat's spells (tap to swap) inside. Open while something is still to choose. */
function spBarsHtml() {
  const c = CL(), lib = LB();
  const parts = [];
  if (needsLand(c, lib)) {
    const land = c.play?.landType;
    parts.push({ key: 'land', need: !land, tag: land ? `${cap1(land)} land` : 'Choose land', title: `🌿 Land <span class="muted small">· ${land ? esc(cap1(land)) : 'not chosen'} · changes on a Long Rest</span>`,
      body: `<div class="seg">${LAND_TYPES.map((t) => `<button type="button" data-act="land" data-land="${t}" aria-pressed="${land === t}">${cap1(t)}</button>`).join('')}</div>` });
  }
  // A subclass whose spells follow a column you choose (Oath of the Ebon Blade's rune, Harvest Domain's aspect).
  for (const x of spellColumnChoices(c, lib)) {
    parts.push({ key: 'col:' + x.subclass, need: !x.chosen, tag: x.chosen || 'Choose', title: `${esc(x.feature)} <span class="muted small">· ${x.chosen ? esc(x.chosen) : 'not chosen'}</span>`,
      body: `<div class="seg">${x.options.map((o) => `<button type="button" data-act="spTable" data-sub="${esc(x.subclass)}" data-col="${esc(o)}" aria-pressed="${x.chosen === o}">${esc(o)}</button>`).join('')}</div>` });
  }
  const list = characterSpells(c, lib), pend = (c.pending || []).filter((p) => p.kind === 'spellpick' || (p.kind === 'castability' && (c.feats || []).some((f) => f.name === p.feature)));
  // Every feat that gives spells (Magic Initiate, Fey Touched…), with the spells it gave, and those still to pick.
  const names = [...new Set([...(c.feats || []).map((f) => f.name).filter((n) => list.some((s) => !s.auto && fold(s.from || '') === fold(n)) || pend.some((p) => p.feature === n)),
    ...pend.filter((p) => p.kind === 'spellpick').map((p) => p.feature)])];
  for (const n of names) {
    const mine = list.filter((s) => fold(s.from || '') === fold(n)).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    const todo = pend.filter((p) => p.feature === n);
    const ls = featSpellList({ from: n });
    const chips = mine.map((s) => featSpellList(s) ? `<button type="button" class="sf-sp" data-act="spSwap" data-i="${s.index}" title="Swap ${esc(s.name)} for another ${esc(featSpellList(s))} ${s.level ? 'spell' : 'cantrip'}">${esc(s.name)} <span aria-hidden="true">⇄</span></button>` : `<span class="sf-sp">${esc(s.name)}</span>`).join('');
    parts.push({ key: 'f:' + n, need: todo.length > 0, tag: n + (todo.length ? ' (to pick)' : ''), title: `✦ ${esc(n)}${ls ? ` <span class="muted small">· ${esc(ls)} list</span>` : ''}`,
      body: `<div class="seg">${chips}${todo.length ? `<button type="button" class="primary sm" data-act="resolve" data-id="${esc(todo[0].id)}">${todo[0].kind === 'castability' ? 'Pick ability' : mine.length ? 'Pick the rest' : 'Pick spells'}</button>` : ''}</div>` });
  }
  if (!parts.length) return '';
  const need = parts.some((x) => x.need), open = state.folds?.spbars ?? need;
  const sub = (x) => { const o = state.folds?.['spb:' + x.key] ?? (x.need || parts.length === 1); return `<details class="sb-sub${x.need ? ' need' : ''}" data-fold="spb:${esc(x.key)}"${o ? ' open' : ''}><summary><span>${x.title}</span><span class="muted chev" aria-hidden="true">▸</span></summary>${x.body}</details>`; };
  return `<details class="sp-bars${need ? ' need' : ''}" data-fold="spbars"${open ? ' open' : ''}><summary><b>Options</b><span class="muted small sb-tags">${parts.map((x) => `<span class="${x.need ? 'need' : ''}">${esc(x.tag)}</span>`).join(' · ')}</span><span class="muted chev" aria-hidden="true">▸</span></summary><div class="sb-body">${parts.map(sub).join('')}</div></details>`;
}

/** The Effect column of the spells table, as the old sheet: damage or healing dice (tap to roll) or the effect. */
/** A bonus that may apply, shown beside the damage and not added: "+3?" for Elemental Affinity until a type is
    chosen, or for Agonizing Blast when several cantrips could be the one. Tap it to choose. */
function maybeHtml(x) {
  // A type picked each time (Primal Strike): a small pick button beside the damage; the pick stays until changed.
  const pick = x.pick ? `<button class="maybe pick" data-act="dmgPick" data-src="${esc(x.pick.source)}" data-types="${esc(x.pick.types.join('|'))}" title="${esc(x.pick.source)}: you choose the damage type each time (${esc(x.pick.types.join(', '))})" aria-label="Damage types you can pick">◇ pick</button>` : '';
  return pick + (x.maybe || []).map((m) => {
    const why = m.pick?.owner ? `${m.source}: ${sign(m.value)} if this is the cantrip you chose for it. Tap to choose this one.`
      : `${m.source}: ${sign(m.value)} if ${m.type} is the damage type you chose. Tap to choose it.`;
    return `<button class="maybe" data-act="bonusPick" data-f="${esc(m.pick?.feature || '')}" data-owner="${esc(m.pick?.owner || '')}" data-spell="${esc(m.pick?.spell || '')}" title="${esc(why)}">${sign(m.value)} ${esc(m.source)}?</button>`;
  }).join('');
}
let _spMemo = null;
const spellsNow = () => (_spMemo && _spMemo.c === CL() && _spMemo.l === LB() ? _spMemo.v : (_spMemo = { c: CL(), l: LB(), v: characterSpells(CL(), LB()) }).v);
function spellEffHtml(e, cast, index, s = null) {
  const { effects, upcast } = A.spellEffect(e || {}, D.totalLevel, cast ? D.mods[cast.ability] : 0, s ? spellDamageBonus(D, s, e, spellsNow()) : null, null);
  if (!effects.length) return '<span class="muted nil">—</span>';
  return effects.map((x, i) => x.dice ? `<button class="dmg${x.type === 'heal' ? ' heal' : ''}" data-act="spDmg" data-id="${esc(e.id || '')}" data-cls="${esc(cast?.cls || '')}" data-i="${i}" title="Roll ${esc(x.dice)}${x.bonus ? ` (${esc(x.bonus)})` : ''}" data-si="${s ? s.index : ''}">${esc(x.dice)} <span class="dt">${dtIco(x.type)}${dtName(x.type)}</span>${upcast ? ' <span class="up" title="More with a higher slot">▲</span>' : ''}</button>${maybeHtml(x)}` : `<span class="eff-t">${esc(x.text).replace(/\//g, '/\u200b')}${upcast ? '<span class="up" title="More with a higher slot">▲</span>' : ''}</span>`).join('');
}

/** Every spell on the character's class lists (and lists a feature adds) that they don't have yet, up to the
    highest level they can cast: { cls, e, lv, full }, full when that class's cantrips or prepared spells are full. */
function classPool(list, limits, q) {
  const lib = LB(), have = new Set(list.map((s) => fold(s.name))), seen = new Map(), out = [];
  for (const x of D.casting) {
    const l = limits[x.cls]; if (!l) continue;
    const n = prepCounts(list, x.cls), maxL = classMaxSpell(x.cls);
    for (const e of dedupe([x.cls, ...extraSpellLists(x.cls)].flatMap((k) => classList(lib, k, maxL)))) {
      const k = fold(e.name);
      if (have.has(k) || (q && !k.includes(q))) continue;
      const lv = P.spellLevel(e), full = lv === 0 ? l.cantrips !== null && n.cantrips >= l.cantrips : l.prepared !== null && n.prepared >= l.prepared;
      // On more than one of your classes' lists: one row, which you can take as either class's spell.
      if (seen.has(k)) { const a = seen.get(k); if (!a.all.some((o) => o.cls === x.cls)) a.all.push({ cls: x.cls, full }); continue; }
      const a = { cls: x.cls, e, lv, full, all: [{ cls: x.cls, full }] };
      seen.set(k, a); out.push(a);
    }
  }
  return out.sort((a, b) => a.e.name.localeCompare(b.e.name));
}

/** Before swapping a prepared spell: the class's own rule (2024), as a warning the player can overrule. True to go on. */
async function swapOk(cls) {
  const k = D.classes.find((x) => fold(x.cls) === fold(cls));
  if (!k) return true;
  const w = P.swapWarning(CL(), k.cls, P.prepChangeRule(k.entry, k.subEntry, k.level), k.level);
  return !w || !!(await ask('Swap a spell?', `<p>${esc(w)}</p><p class="small muted">Your DM may allow it.</p>`, [{ label: 'Cancel', value: false }, { label: 'Swap anyway', value: true, kind: 'danger' }]));
}
const swapCount = (c, cls) => { const k = D.classes.find((x) => fold(x.cls) === fold(cls)); return k && P.prepChangeRule(k.entry, k.subEntry, k.level) !== 'any' ? P.recordSwap(c, k.cls, k.level) : c; };

/** Add a class spell from the Class list, or swap it in for one of the character's own when the class is full. */
/** A class's whole spell list: + where there's room, ⇄ to swap in where full. Stays open for several. */
async function classBrowseDialog(cls, q = '', sel = { lv: null, f: new Set() }) {
  const lib = LB(), maxL = classMaxSpell(cls);
  const lists = [...new Set([cls, ...extraSpellLists(cls)])];
  const all = dedupe(lists.flatMap((k) => classList(lib, k, maxL)));
  const levels = [...new Set(all.map((e) => P.spellLevel(e)))].sort((a, b) => a - b);
  const head = () => { const l = prepLimits(D)[cls] || {}, n = prepCounts(characterSpells(CL(), lib), cls);
    return [l.cantrips != null ? `Cantrips <b>${n.cantrips}/${l.cantrips}</b>${n.cantrips >= l.cantrips ? ' (full: ⇄ swaps)' : ''}` : '', l.prepared != null ? `Prepared <b>${n.prepared}/${l.prepared}</b>${n.prepared >= l.prepared ? ' (full: ⇄ swaps)' : ''}` : ''].filter(Boolean).join(' · '); };
  const html = () => {
    const have = new Set((CL().spells || []).map((s) => fold(s.name)));
    const l = prepLimits(D)[cls] || {}, n = prepCounts(characterSpells(CL(), lib), cls);
    const full = (lv) => (lv === 0 ? l.cantrips != null && n.cantrips >= l.cantrips : l.prepared != null && n.prepared >= l.prepared);
    const shown = filterSpells(all.filter((e) => (!q || fold(e.name).includes(fold(q))) && (sel.lv == null || P.spellLevel(e) === sel.lv)), sel.f);
    const byL = new Map();
    for (const e of shown) { const lv = P.spellLevel(e); if (!byL.has(lv)) byL.set(lv, []); byL.get(lv).push(e); }
    for (const xs of byL.values()) xs.sort(bookSort);
    return [...byL.entries()].sort((a, b) => a[0] - b[0]).map(([lv, xs]) => `<details class="ps-lvl" open><summary><span class="t">${lv ? `Level ${lv}` : 'Cantrips'}</span><span class="muted">${xs.length}</span><span class="line"></span></summary>${xs.sort((a, b) => a.name.localeCompare(b.name)).map((e) => {
      const h = have.has(fold(e.name));
      const ob = !h && !allowed(e) ? ` data-offbook="${esc(e.source || 'no book')}"` : '';
      const btn = h ? '<button type="button" class="sm" disabled>Have</button>' : full(lv) ? `<button type="button" class="sm" data-learn="${esc(e.id)}"${ob} title="Swap it in for one of yours">⇄ Swap</button>` : `<button type="button" class="sm primary-soft" data-learn="${esc(e.id)}"${ob}>+ Add</button>`;
      return `<div class="opt-row add-sp${h ? ' have' : ''}${ob ? ' offbook' : ''}">${btn}${spellPickRow(e, { have: h }).replace(/^<div class="opt-row[^"]*"><input[^>]*>/, '').replace(/<\/div>$/, '')}</div>`;
    }).join('')}</details>`).join('') || '<p class="muted">No matches.</p>';
  };
  const v = await ask(`${cls} spells`, `<p id="cbHead" class="pill-line">${head()}</p><input id="cbQ" type="search" placeholder="Search spells" aria-label="Search spells" value="${esc(q)}"><div id="cbBar" class="sf-bar">${finderBarHtml(levels, sel)}</div><div id="cbList" class="choice">${html()}</div>`,
    [{ label: 'Done', value: null, kind: 'primary' }], {
      onOpen: (body) => body.querySelector('#cbQ').addEventListener('input', (e) => { q = e.target.value; body.querySelector('#cbList').innerHTML = html(); }),
      onBody: (ev, finish) => {
        if (finderClick(ev, sel)) { $('#cbBar').innerHTML = finderBarHtml(levels, sel); $('#cbList').innerHTML = html(); return; }
        const b = ev.target.closest('[data-learn]'); if (b) finish('learn:' + b.dataset.learn);
      },
    });
  if (!v || !String(v).startsWith('learn:')) return;
  await learnClassSpell(cls, v.slice(6));
  return classBrowseDialog(cls, q, sel);
}

async function learnClassSpell(cls, id) {
  const e = LB().byId(id); if (!e) return;
  const list = characterSpells(CL(), LB()), l = prepLimits(D)[cls] || {}, n = prepCounts(list, cls);
  const lv = P.spellLevel(e), cantrip = lv === 0;
  const full = cantrip ? l.cantrips != null && n.cantrips >= l.cantrips : l.prepared != null && n.prepared >= l.prepared;
  if (!full) {
    await apply(editSpells((sp) => sp.push({ name: e.name, from: cls, prepared: true, always: false })));
    toast(`${esc(e.name)} ${cantrip ? 'learnt' : 'prepared'}`, '', 3000, true);
    return;
  }
  const mine = list.filter((s) => fold(s.from || '') === fold(cls) && !s.always && !s.auto && (cantrip ? s.level === 0 : s.level > 0 && s.prepared)).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  const v = await ask(`Swap in ${e.name}`, `<p>Your ${esc(cls)} ${cantrip ? 'cantrips are' : 'prepared spells are'} full (${cantrip ? `${n.cantrips}/${l.cantrips}` : `${n.prepared}/${l.prepared}`}). Which one does <b>${esc(e.name)}</b> replace?</p>
    <div class="choice">${mine.map((s) => `<button type="button" data-i="${s.index}"><span><b>${esc(s.name)}</b></span><span class="muted small">${s.level ? ORD[s.level] : 'Cantrip'}</span></button>`).join('') || '<p class="muted">Nothing of yours to swap.</p>'}</div>`,
  [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-i]'); if (b) finish(+b.dataset.i); } });
  if (v === null || v === undefined) return;
  if (!cantrip && !(await swapOk(cls))) return;
  const old = list.find((s) => s.index === v);
  // A Wizard keeps the old spell in the spellbook (unprepared); everyone else replaces it.
  const keep = /wizard/i.test(cls) && !cantrip;
  const r = editSpells((sp) => { if (keep) sp[v].prepared = false; else sp.splice(v, 1); sp.push({ name: e.name, from: cls, prepared: true, always: false }); });
  if (!cantrip) r.character = swapCount(r.character, cls);
  await apply(r, { snapshot: `Before swapping ${old?.name} for ${e.name}` });
  toast(`${esc(old?.name || '')} → ${esc(e.name)}`, '', 3000, true);
}

/* ----- features, as the old sheet: a list of rows (▶ · level · name · source) under small headers ----- */
/** A feature that offers options to pick from (Primal Order's roles, Elemental Fury, Elven Lineage, Giant Ancestry):
    what to offer, as a pending choice, or null. type: 'class' (with cls) or 'species'. */
function featureOptionSpec(f, type, cls) {
  if (type === 'species') {
    const e = CL().species ? resolve(CL(), LB(), 'species', CL().species).entry : null;
    const p = e ? B.speciesChoices(e).find((x) => x.kind === 'choice' && x.feature === f.name && x.feature !== 'Size') : null;
    return p && p.options?.length ? { ...p } : null;
  }
  if (!cls) return null;
  let n = 0; const levelIndex = (CL().levels || []).findIndex((l) => fold(l.cls) === fold(cls) && ++n === +f.level);
  const at = { cls, classLevel: +f.level || 1, ...(levelIndex >= 0 ? { levelIndex } : {}) };
  // "Choose one of those types: Acid, Cold, Fire, Lightning, or Poison." (Elemental Affinity)
  const lc = L.listChoice(f.text);
  if (lc) return { kind: 'choice', title: `${f.name}: choose a ${lc.what}`, feature: f.name, text: f.text, count: 1, what: lc.what, options: lc.options, ...at };
  const role = /\bone of the following ([a-z][a-z ]{1,30}?) of your choice/i.exec(f.text || '');
  const before = role ? String(f.text).slice(0, role.index) : '';
  if (!role || /(whenever|each time|when you|while)[^.]*$/i.test(before)) return null;
  const options = L.inlineOptions(f.text);
  if (!options || options.length < 2) return null;
  return { kind: 'choice', title: `${f.name}: choose one of the ${role[1]}`, feature: f.name, text: f.text, count: 1, what: 'following ' + role[1], options, ...at };
}
/** Choose (or change) a feature's option: the old pick and what it gave go, then the choice is offered again. */
async function changeFeatureOption(feature, type, cls) {
  const f = featureForOption(feature, type, cls); if (!f) return;
  const spec = featureOptionSpec(f, type, cls); if (!spec) return;
  const before = CL();
  const id = 'opt-' + Date.now().toString(36);
  const next = B.clearOption(before, LB(), feature, (spec.options || []).map((o) => o.name));
  next.pending = [...(next.pending || []).filter((p) => p.feature !== feature), { ...spec, id }];
  await apply({ character: next });
  const r = await resolvePending(id);
  if (r !== 'done') { await apply({ character: before }); toast('Nothing changed'); return; }
  // A lineage's spells need a spellcasting ability ("Intelligence, Wisdom, or Charisma … choose when you select the lineage").
  if (type === 'species' && !CL().castAbility?.[CL().species]) {
    const e = resolve(CL(), LB(), 'species', CL().species).entry;
    const cast = e ? B.speciesChoices(e).find((x) => x.kind === 'castability') : null;
    if (cast) { const cid = 'cab-' + Date.now().toString(36); await apply({ character: { ...CL(), pending: [...(CL().pending || []), { ...cast, id: cid }] } }); await resolvePending(cid); }
  }
  // What the new choice brings with it (an extra cantrip, a skill) is asked for now, not left on the to-do list.
  for (const p of (CL().pending || []).filter((x) => x.feature !== feature && x.id !== id && !(before.pending || []).some((b) => b.id === x.id))) {
    if ((await resolvePending(p.id)) === 'stop') break;
  }
  toast(`${esc(feature)}: ${esc((CL().custom?.features || []).filter((x) => x.group === feature).map((x) => x.name).join(', ') || 'done')}`);
}
function featureForOption(feature, type, cls) {
  const c = CL();
  if (type === 'species') { const e = c.species ? resolve(c, LB(), 'species', c.species).entry : null; const t = e ? B.speciesTraits(e).find((x) => x.name === feature) : null; return t ? { name: t.name, text: t.text } : null; }
  const k = D.classes.find((x) => fold(x.cls) === fold(cls)); if (!k) return null;
  for (const ent of [resolve(c, LB(), 'class', k.cls).entry, k.subclass ? resolve(c, LB(), 'subclass', k.subclass).entry : null]) {
    const f = ent ? featuresUpTo(ent, k.level).find((x) => x.name === feature) : null; if (f) return f;
  }
  return null;
}
/** How a skill's total is made, and where its proficiency or Expertise came from (hover, or tap the skill's name). */
function skillWhy(c, n, s) {
  const sign2 = (v) => (v >= 0 ? '+' : '') + v;
  const pb = D.pb, mod = D.mods[s.ab];
  const profPart = s.prof ? pb * s.prof : s.half ? Math.floor(pb / 2) : 0;
  const parts = [`${s.ab} ${sign2(mod)}`];
  const from = (SRC.proficiencySources(c).skills[n] || []);
  const where = (exp) => { const l = from.filter((x) => !!x.exp === exp).map((x) => x.label); return l.length ? l.join(', ') : 'source not recorded'; };
  if (s.prof === 2) parts.push(`Expertise ${sign2(profPart)} (proficiency: ${where(false)}; Expertise: ${where(true)})`);
  else if (s.prof) parts.push(`Proficiency ${sign2(profPart)} (${where(false)})`);
  else if (s.half) parts.push(`Jack of All Trades ${sign2(profPart)}`);
  let extra = 0;
  for (const e of s.extra || []) { parts.push(e); const m = /([+-]\d+)$/.exec(e); if (m) extra += +m[1]; }
  const rest = s.bonus - mod - profPart - extra;
  if (rest) parts.push(`Items, adjustments and modes ${sign2(rest)}`);
  return { total: `${n} ${sign2(s.bonus)}`, parts, text: `${n} ${sign2(s.bonus)} = ${parts.join(' · ')}` };
}

/** The first class's Core Traits as a feature row: what it gives, the picks made at level 1, and buttons to change them. */
function coreTraitsRow(ce) {
  const c = state.char, ct = SRC.coreTraits(c, LB()), f = ce.fields || {};
  const keys = ['Primary Ability', 'Saving Throw Proficiencies', 'Skill Proficiencies', 'Weapon Proficiencies', 'Tool Proficiencies', 'Armor Training'];
  const text = keys.filter((k) => f[k]).map((k) => `${k.replace('Saving Throw Proficiencies', 'Saving Throws')}: ${f[k]}`).join('\n');
  const lock = c.locked ? ico('fa:lock') + ' ' : '';
  const line = (k, label, x) => {
    if (!x) return '';
    const got = x.picked.length ? x.picked : x.prefill;
    const what = got.length ? esc(got.join(', ')) : `<span class="muted">${x.loose.length ? 'not recorded (imported character)' : 'none chosen'}</span>`;
    return `<div class="ct-pick"><span><b>${label}</b> <span class="small muted">(choose ${x.count})</span><br>${what}</span><button class="sm" data-act="coreChange" data-k="${k}">${lock}${got.length ? 'Change' : 'Choose'}</button></div>`;
  };
  const toolLabel = ct?.tools ? (/instrument/i.test(ct.tools.what || '') ? 'Musical Instruments' : cap1(ct.tools.what || 'Tools')) : '';
  const chips = ct ? [...(ct.skills ? (ct.skills.picked.length ? ct.skills.picked : ct.skills.prefill) : []), ...(ct.tools ? (ct.tools.picked.length ? ct.tools.picked : ct.tools.prefill) : [])] : [];
  return { name: `Core ${ce.name} Traits`, level: 1, text, chips, extraHtml: ct && (ct.skills || ct.tools) ? `<div class="ct-picks">${line('skills', 'Skills', ct.skills)}${line('tools', toolLabel, ct.tools)}</div>` : '' };
}

/** Change the skills or tools picked with the first class's Core Traits at level 1. */
/**
 * Tick boxes for a pick made once (Core Traits, a background's tool, its Origin feat's instruments or skills).
 * old: the earlier picks (ticked); loose: proficient with no record of where from (tickable, noted); others(n):
 * where else n comes from (then it can't be picked; ticked from before, it must be unticked). Returns the picks or null.
 */
async function pickBoxesDialog({ title, intro, banner = '', count, groups, old, loose = new Set(), others, allowOther = false, foot = '', expOf = () => false }) {
  const isOn = (n) => old.some((o) => fold(o) === fold(n));
  const box = (n) => {
    const o = others(n);
    const note = o.length ? `from ${o.join(', ')}` : loose.has(fold(n)) && !isOn(n) ? 'proficient, source not recorded' : '';
    // Already given by something else: can't be picked again. Ticked from before (a double): untick it and choose another.
    const dup = o.length && isOn(n);
    const bits = [dup ? `already from ${o.join(', ')}: untick and choose another` : note, expOf(n) ? 'Expertise' : ''].filter(Boolean).join(' · ');
    return `<label class="row ct-l${o.length && !dup ? ' ct-off' : ''}${dup ? ' ct-dup' : ''}"><input type="checkbox" data-ct="${esc(n)}" ${dup ? 'data-dup="1"' : ''} ${isOn(n) ? 'checked' : ''} ${o.length && !isOn(n) ? 'disabled' : ''}><span>${esc(n)}${bits ? `<small class="${dup ? 'ct-dupn' : 'muted'} ct-n">${esc(bits)}</small>` : ''}</span></label>`;
  };
  const v = await ask(title, `<p>${intro} <span id="ctCount" class="muted"></span></p>${banner}
    ${groups.map(([gn, list]) => `${gn ? `<h4 class="small muted">${esc(gn)}</h4>` : ''}<div class="choice cols">${list.map(box).join('')}</div>`).join('')}
    ${allowOther ? '<label class="small">Something else <input id="ctOther" placeholder="Type a name" autocomplete="off"></label>' : ''}
    <p class="small muted">Unticking one you had takes its proficiency away (unless something else gives it)${foot}. A copy from before goes into History.</p>`,
  [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], {
    onOpen: (body) => { const upd = () => { const n = body.querySelectorAll('[data-ct]:checked').length + (body.querySelector('#ctOther')?.value.trim() ? 1 : 0); body.querySelector('#ctCount').textContent = `${n} of ${count} picked`; body.querySelectorAll('[data-ct]').forEach((i) => { if (others(i.dataset.ct).length) { i.disabled = !i.checked; i.closest('label').classList.toggle('ct-off', !i.checked); return; } i.disabled = !i.checked && n >= count; }); }; body.addEventListener('change', upd); body.addEventListener('input', upd); upd(); },
    check: () => { const dups = [...document.querySelectorAll('#dlgBody [data-dup]:checked')].map((i) => i.dataset.ct); if (dups.length) return `${dups.join(', ')} already comes from ${others(dups[0]).join(', ')}: untick it and choose another.`; const n = document.querySelectorAll('#dlgBody [data-ct]:checked').length + ($('#ctOther')?.value.trim() ? 1 : 0); return n === count ? '' : `Pick ${count} (${n} picked).`; },
  });
  if (v !== 'ok') return null;
  const picks = [...document.querySelectorAll('#dlgBody [data-ct]:checked')].map((i) => i.dataset.ct);
  const other = $('#ctOther')?.value.trim(); if (other) picks.push(other);
  return picks;
}
/** Tool groups for a pick, with the character's own tools not in them first. */
const pickToolGroups = (what, have) => {
  const groups = toolGroups(what);
  const listed = new Set(groups.flatMap(([, l]) => l).map(fold));
  const mine = have.filter((t) => !listed.has(fold(t)));
  return mine.length ? [['Yours already', mine], ...groups] : groups;
};

async function coreTraitsDialog(kind) {
  const c = CL(), ct = SRC.coreTraits(c, LB()); const x = ct?.[kind]; if (!x) return;
  const src = SRC.proficiencySources(c)[kind], core = `Core ${ct.cls} Traits`;
  const old = x.picked.length ? x.picked : x.prefill;
  const others = (n) => { const k = Object.keys(src).find((y) => fold(y) === fold(n)); return (src[k] || []).filter((y) => y.label !== core && !y.exp).map((y) => y.label); };
  const groups = kind === 'skills' ? [['', x.from]] : pickToolGroups(x.what, Object.keys(src));
  const label = kind === 'skills' ? 'skills' : /instrument/i.test(x.what || '') ? 'Musical Instruments' : (x.what || 'tools');
  const picks = await pickBoxesDialog({ title: `${core}: ${kind === 'skills' ? 'Skills' : label}`, intro: `Pick ${x.count} ${esc(label)} <span class="muted">(${esc(x.text)})</span>.`, count: x.count, groups, old, loose: new Set(x.loose.map(fold)), others, allowOther: kind === 'tools',
    banner: !x.picked.length && x.loose.length ? '<p class="banner small">Imported character: the sheet doesn’t know which of these came from your class. Tick the ones that did; anything you don’t tick stays as it is.</p>' : '',
    foot: kind === 'skills' ? '; Expertise in it is then chosen again' : '', expOf: (n) => kind === 'skills' && c.proficiencies?.skills?.[n] === 2 });
  if (!picks) return;
  const res = SRC.changeCoreTraits(c, kind === 'skills' ? { skills: picks, oldSkills: old } : { tools: picks, oldTools: old });
  await apply({ character: res.character }, { snapshot: `Before changing ${core}` });
  for (const p of res.pending) if ((await resolvePending(p.id)) === 'stop') break;
  // Expertise with no record of the level that gave it (imported): chosen again here, one for each that went.
  const lostN = res.lostExpertise.length - res.pending.length;
  if (lostN > 0) {
    const can = Object.entries(profsOf().skills || {}).filter(([, v]) => v === 1).map(([k]) => k).sort();
    const v2 = await ask('Expertise: choose again', `<p>${esc(res.lostExpertise.join(', '))} had Expertise and is no longer one of your skills. Pick ${lostN} skill${lostN > 1 ? 's' : ''} you’re proficient in to have Expertise instead.</p><div class="choice cols">${can.map((n) => `<label class="row"><input type="checkbox" data-ex="${esc(n)}"> ${esc(n)}</label>`).join('')}</div>`,
      [{ label: 'Later', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], { check: () => (document.querySelectorAll('#dlgBody [data-ex]:checked').length === lostN ? '' : `Pick ${lostN}.`) });
    if (v2 === 'ok') {
      const next = JSON.parse(JSON.stringify(CL()));
      for (const i of document.querySelectorAll('#dlgBody [data-ex]:checked')) next.proficiencies.skills[i.dataset.ex] = 2;
      await apply({ character: next });
    } else toast(`Expertise in ${res.lostExpertise.join(', ')} went: pick another from the Skills circles when you’re ready.`, 'warn', 6000);
  }
  toast(`${core}: ${picks.join(', ')}${res.lostExpertise.length ? `. Expertise in ${res.lostExpertise.join(', ')} went with it` : ''}`, 'done');
}

/** The background's picks as a feature row at the top of the Background card: each with its own Change button. */
function backgroundPicksRow() {
  const c = state.char, bp = SRC.backgroundPicks(c, LB(), L.featChoicesAs);
  if (!bp || (!bp.abilities && !bp.picks.length)) return null;
  const lock = c.locked ? ico('fa:lock') + ' ' : '';
  const line = (label, need, got, act, f = '') => `<div class="ct-pick"><span><b>${esc(label)}</b> <span class="small muted">(${esc(need)})</span><br>${got ? esc(got) : '<span class="muted">not recorded</span>'}</span><button class="sm" data-act="${act}" data-f="${esc(f)}">${lock}${got ? 'Change' : 'Choose'}</button></div>`;
  const incs = bp.abilities?.current.map((x) => `${x.ab} +${x.value}`).join(', ');
  const setTxt = (l) => l.map((x) => `${x.ab} +${x.value}`).join(', ');
  const bad = bp.abilities && !bp.abilities.valid ? `<div class="banner small warn-b"><p><b>Your background’s increases are recorded twice</b> (${esc(incs)}). A background gives one set. ${bp.abilities.sets.length ? 'Keep the one you chose: the other goes back onto your base scores, so your scores stay the same.' : 'Check creation choices records them once, from your current scores.'}</p>
    <p class="ct-keep">${bp.abilities.sets.length ? bp.abilities.sets.map((l, k) => `<button class="primary" data-act="bgKeep" data-k="${k}">Keep ${esc(setTxt(l))}</button>`).join('') : `<button data-act="creationCheck">${ico('fa:list-check')} Check creation choices</button>`}</p></div>` : '';
  const html = [bad, bp.abilities ? line('Ability increases', `+2 and +1, or +1 to each: ${bp.abilities.allowed.join(', ')}`, incs, bp.abilities.valid ? 'bgInc' : 'creationCheck') : '',
    ...bp.picks.map((x) => line(x.feature === 'Tool Proficiencies' ? `${c.background}’s own tool` : x.feature === 'Skill Proficiencies' ? x.label : `${x.label} (Origin feat)`, x.kind === 'spells' ? x.text : `choose ${x.count}${x.what ? ' ' + x.what : x.tools ? ' skills or tools' : ' skills'}`, x.current.join(', '), 'bgPick', x.feature))].join('')
    // The background's own tool and its Origin feat both asking for the same kind (Entertainer and Musician): say they add up.
    + (() => { const own = bp.picks.find((x) => x.feature === 'Tool Proficiencies' && x.what), feat = own && bp.picks.find((x) => x !== own && x.kind !== 'spells' && x.what && fold(x.what).replace(/s$/, '') === fold(own.what).replace(/s$/, ''));
      return feat ? `<p class="small muted">${esc(`${own.count + feat.count} ${feat.what.replace(/s?$/, 's')} in all: ${own.count} from ${c.background} itself and ${feat.count} from ${feat.label}. Your database lists both, as the 2024 rules do.`)}</p>` : ''; })();
  const chips = [incs, ...bp.picks.flatMap((x) => x.current)].filter(Boolean);
  return { name: `Your ${bp.name} choices`, level: null, text: 'What you picked when you took this background. Each can be changed on its own; the background, its skills, equipment and gold stay.', chips, extraHtml: `<div class="ct-picks">${html}</div>` };
}

/** New ability increases from the background. */
async function bgIncDialog() {
  const c = CL(), bp = SRC.backgroundPicks(c, LB(), L.featChoicesAs); const ab = bp?.abilities; if (!ab) return;
  const cur = ab.current, two = cur.find((x) => x.value === 2), one = cur.find((x) => x.value === 1 && x !== two);
  const mode = cur.length === 3 ? '111' : '21';
  const sel = (id, def) => `<select id="${id}">${ab.allowed.map((a) => `<option value="${a}" ${a === def ? 'selected' : ''}>${ABILITY_NAMES[a]}</option>`).join('')}</select>`;
  const v = await ask(`${bp.name}: ability increases`, `<p>Increase these: ${ab.allowed.map((a) => ABILITY_NAMES[a]).join(', ')}. Now: ${esc(cur.map((x) => `${x.ab} +${x.value}`).join(', ') || 'not recorded')}.</p>
    <label class="row"><input type="radio" name="bgm" value="21" ${mode === '21' ? 'checked' : ''}> +2 to ${sel('bgA', two?.ab || ab.allowed[0])} and +1 to ${sel('bgB', one?.ab || ab.allowed[1])}</label>
    <label class="row"><input type="radio" name="bgm" value="111" ${mode === '111' ? 'checked' : ''}> +1 to all three</label>
    ${cur.length ? '' : '<p class="banner small">Imported character: these increases aren’t recorded yet, so saving adds them on top of your scores. If your scores already include them, use Menu → Set up level by level → Origin → Check creation choices instead.</p>'}
    <p class="small muted">No score can go above 20. A copy from before goes into History.</p>`,
  [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], { check: () => (document.querySelector('[name="bgm"]:checked')?.value === '21' && $('#bgA').value === $('#bgB').value ? 'The +2 and the +1 go to different scores.' : '') });
  if (v !== 'ok') return;
  const m = document.querySelector('[name="bgm"]:checked').value;
  const incs = m === '111' ? ab.allowed.map((a) => ({ ab: a, value: 1 })) : [{ ab: $('#bgA').value, value: 2 }, { ab: $('#bgB').value, value: 1 }];
  await apply({ character: SRC.setBackgroundIncreases(c, incs) }, { snapshot: `Before changing ${bp.name}'s ability increases` });
  toast(`${bp.name}: ${incs.map((x) => `${x.ab} +${x.value}`).join(', ')}`, 'done');
}

/** Change one of the background's picks: its tool, or its Origin feat's instruments, skills or spells. */
async function bgPickDialog(feature) {
  const c = CL(), bp = SRC.backgroundPicks(c, LB(), L.featChoicesAs); const x = bp?.picks.find((p) => p.feature === feature); if (!x) return;
  if (x.kind === 'spells') {
    const fe = LB().find('feat', feature.replace(/\s*\([^)]*\)\s*$/, '')) || LB().find('feat', feature);
    if (!fe) return;
    const v = await ask(`${feature}: spells`, `<p>Now: ${esc(x.current.join(', ') || 'none recorded')}.</p><p>These go and ${esc(feature)}’s spells are chosen again${x.current.length ? '' : ' (spells you already have from elsewhere stay)'}.</p><p class="small muted">A copy from before goes into History.</p>`, [{ label: 'Cancel', value: null }, { label: 'Choose again', value: 'go', kind: 'primary' }]);
    if (v !== 'go') return;
    await Store.snapshot(c, `Before changing ${feature}'s spells`);
    const r = SRC.reopenOriginSpells(c, 'background', feature, L.featChoicesAs(fe, feature));
    await apply({ character: r.character });
    for (const [i, p] of r.pending.entries()) {
      const res = await resolvePending(p.id);
      if (res === 'done') continue;
      if (i === 0) { await apply({ character: c }); toast('Nothing changed'); return; }   // the first pick cancelled: as it was
      toast('The rest wait with your other choices.', 'warn'); break;
    }
    return;
  }
  const src = SRC.proficiencySources(c), mine = SRC.featureLabel(c, 'background', feature);
  const srcOf = (n) => { const kind = SKILLS[n] ? 'skills' : 'tools'; const k = Object.keys(src[kind]).find((y) => fold(y) === fold(n)); return src[kind][k] || []; };
  // Elsewhere: anything but this pick (an unsorted background record could be this pick, so it doesn't count).
  const others = (n) => srcOf(n).filter((y) => !y.exp && y.label !== mine && !(y.loose && y.origin === 'background')).map((y) => y.label);
  const looseOf = (n) => { const l = srcOf(n); return l.length && l.every((y) => y.exp || (y.loose && y.origin === 'background')) || !l.length; };
  const groups = x.kind === 'skills' ? [['Skills', x.from || Object.keys(SKILLS)], ...(x.tools ? pickToolGroups('', Object.keys(src.tools)) : [])] : pickToolGroups(x.what, Object.keys(src.tools));
  const have = new Set([...Object.keys(src.skills), ...Object.keys(src.tools)].map(fold));
  const loose = new Set(groups.flatMap(([, l]) => l).filter((n) => have.has(fold(n)) && looseOf(n)).map(fold));
  const old = x.current;
  const what = x.kind === 'skills' ? (x.tools ? 'skills or tools' : 'skills') : (x.what || 'tools');
  const picks = await pickBoxesDialog({ title: `${feature === 'Tool Proficiencies' ? bp.name : feature}: ${x.kind === 'tools' && /instrument/i.test(what) ? (x.count === 1 ? 'Musical Instrument' : 'Musical Instruments') : cap1(what)}`, intro: `Pick ${x.count} ${esc(what)}.`, count: x.count, groups, old, loose, others, allowOther: x.kind === 'tools' || x.tools,
    banner: !old.length && loose.size ? `<p class="banner small">The sheet doesn’t know which of these ${esc(feature === 'Tool Proficiencies' ? bp.name : feature)} gave. Tick the ones it did; anything you don’t tick stays as it is.</p>` : '',
    expOf: (n) => c.proficiencies?.skills?.[n] === 2 });
  if (!picks) return;
  await apply({ character: SRC.changeOriginPick(c, 'background', feature, { picks, old }) }, { snapshot: `Before changing ${feature === 'Tool Proficiencies' ? bp.name + "'s tool" : feature}` });
  toast(`${feature === 'Tool Proficiencies' ? `${bp.name}: tool` : feature}: ${picks.join(', ')}`, 'done');
}

/** Take back the Expertise picked at a level and choose it again. */
async function changeExpertiseDialog(i) {
  const before = CL(), r = SRC.reopenExpertise(before, i); if (!r) return;
  await Store.snapshot(before, 'Before changing Expertise');
  await apply({ character: r.character });
  const done = await resolvePending(r.pending.id);
  if (done !== 'done') { await apply({ character: before }); toast('Nothing changed'); return; }
  toast(`Expertise: ${(CL().levels[i].choices?.expertise || []).join(', ')}`, 'done');
}

function featuresHtml() {
  const c = state.char, blocks = [];
  // Choices made for a feature (Fighting Style, Weapon Mastery…) show on its row in amber, as the old sheet.
  const own = new Map();
  for (const f of c.custom?.features || []) { const g = f.group || 'Your own features'; if (!own.has(g)) own.set(g, []); own.get(g).push({ name: f.name, text: f.text || f.description || '', level: f.level || null }); }
  const used = new Set();
  // What was picked at each class level (from the level-up record): shown on the feature that asked for it.
  const atLevel = new Map(), count = {};
  (c.levels || []).forEach((l, i) => { count[l.cls] = (count[l.cls] || 0) + 1; atLevel.set(`${fold(l.cls)}:${count[l.cls]}`, { ...(l.choices || {}), index: i }); });
  const picksFor = (f, cls) => {
    const ch = cls && f.level ? atLevel.get(`${fold(cls)}:${f.level}`) : null;
    if (!ch) return [];
    const out = [];
    if (/expertise/i.test(f.name) && ch.expertise?.length) out.push(...ch.expertise);
    if (/ability score|epic boon|^feat$/i.test(f.name) && ch.feats?.length) out.push(...ch.feats.map((n) => { const b = (c.abilities?.bonuses || []).filter((x) => x.source === n && x.levelIndex === ch.index); return b.length ? `${n} (${b.map((x) => `${x.ab} +${x.value}`).join(', ')})` : n; }));
    if (/ability score/i.test(f.name) && !ch.feats?.length) { const b = (c.abilities?.bonuses || []).filter((x) => x.levelIndex === ch.index); if (b.length) out.push(b.map((x) => `${x.ab} +${x.value}`).join(', ')); }
    if (/subclass/i.test(f.name) && ch.subclass) out.push(ch.subclass.name || String(ch.subclass));
    return out;
  };
  const row = (title, src, cls, type) => (f) => {
    const ch = own.get(f.name) || own.get(cleanName(f.name));
    const spec = !c.locked && (type === 'species' || cls) ? featureOptionSpec(f, type === 'species' ? 'species' : 'class', cls) : null;
    if (ch) used.add(own.get(f.name) ? f.name : cleanName(f.name));
    const picked = f.chips || picksFor(f, cls);
    const exAt = cls && f.level && /expertise/i.test(f.name) ? atLevel.get(`${fold(cls)}:${f.level}`) : null;
    const exBtn = exAt?.expertise?.length ? `<p><button class="sm" data-act="exChange" data-i="${exAt.index}">${c.locked ? ico('fa:lock') + ' ' : ''}Change Expertise</button></p>` : '';
    // A picked option already in the feature's own text (Primal Order: Magician / Warden) isn't repeated under it.
    const inText = (x) => spec?.options?.some((o) => fold(o.name) === fold(x.name));
    const text = [f.text, ...(ch || []).filter((x) => !inText(x)).map((x) => `${x.name}. ${x.text}`)].filter(Boolean).join('\n\n');
    const lvOf = (x) => x.levelIndex != null ? ` (level ${x.levelIndex + 1})` : '';
    // A choice made more than once (Expertise at 2 and 9, more maneuvers…) says the level of each pick.
    const chips = [...picked, ...(ch || []).map((x) => x.name + ((ch || []).some((y) => y.levelIndex !== x.levelIndex) ? lvOf(x) : ''))];
    return `<details class="feat ft-row" data-side="ft:${esc(title)}:${esc(f.name)}" data-name="${esc(fold(f.name))}" data-chosen="${esc((ch || []).map((x) => x.name).join('|'))}"><summary><span class="ft-ar" aria-hidden="true">▶</span><span class="ft-lv num">${f.level || '–'}</span><span class="nm"><b>${esc(f.name)}</b>${chips.length ? `<span class="ft-ch">${esc(chips.join(', '))}</span>` : spec ? '<span class="ft-ch need">not chosen</span>' : ''}</span><span class="ft-src">${esc(f.src || src)}</span></summary><div class="txt">${esc(text)}</div>${f.extraHtml || ''}${exBtn}${f.remove ? `<p><button class="sm danger" data-act="ftRemove" data-name="${esc(f.remove)}">Remove ${esc(f.remove)}</button></p>` : ''}${spec ? `<p><button class="sm${ch ? '' : ' primary'}" data-act="ftOpt" data-f="${esc(f.name)}" data-t="${type === 'species' ? 'species' : 'class'}" data-cls="${esc(cls || '')}">${ch ? 'Change choice' : 'Choose'}</button></p>` : ''}</details>`;
  };
  const rows = (title, src, items, cls, type) => items.map(row(title, src, cls, type)).join('');
  const missingNote = (name) => `<p class="small muted ft-miss">${esc(name)}: not in your database yet.</p>`;
  const section = (title, body, key, add = '') => body || add ? `<div class="card ft-card" data-ft="${esc(key)}"><h3><span class="grow">${esc(title)}</span>${add}${body ? '<button class="sm" data-act="ftCollapse">⊟ Collapse all</button>' : ''}</h3>${body || ''}</div>` : '';

  // Class info & progression (level up / down, the class line), folded away as the old sheet.
  const infoOpen = !!state.folds?.clsinfo;
  blocks.push(`<input id="ftQ" class="ft-q" type="search" placeholder="Search features…" aria-label="Search features" value="${esc(state.ftQ || '')}">
    <details class="cls-info" data-fold="clsinfo"${infoOpen ? ' open' : ''}><summary>▸ Class info &amp; progression</summary>${levelCardHtml()}</details>`);

  const cls = D.classes.map((k) => {
    const ce = resolve(c, state.lib, 'class', k.cls).entry;
    const se = k.subclass ? resolve(c, state.lib, 'subclass', k.subclass).entry : null;
    const open = state.folds?.['ftg:' + k.cls] !== false;
    return `<details class="ft-grp" data-fold="ftg:${esc(k.cls)}"${open ? ' open' : ''}><summary>${esc(k.cls)}${k.subclass ? ` · ${esc(k.subclass)}` : ''} <span class="muted">${k.level}</span></summary>
      <button type="button" class="ft-ahead" data-act="roadmap" data-cls="${esc(k.cls)}">📖 ${esc(k.cls)} table, levels 1-20${k.subclass ? '' : ', and the subclasses'} ▸</button>
      ${ce ? rows(`${k.cls} ${k.level}`, k.cls, [...(fold(k.cls) === fold(c.levels?.[0]?.cls || '') ? [coreTraitsRow(ce)] : []), ...featuresUpTo(ce, k.level)], k.cls) : missingNote(k.cls)}
      ${k.subclass ? `<div class="ft-sub">${esc(k.subclass)}</div>${se ? rows(k.subclass, k.subclass, featuresUpTo(se, k.level), k.cls) : own.has(k.subclass) ? (used.add(k.subclass), `<p class="small muted ft-miss">Not in your database yet: features from the old sheet.</p>${rows(k.subclass, 'Old sheet', own.get(k.subclass))}`) : missingNote(k.subclass)}` : ''}</details>`;
  }).join('');
  if (CC.needsCreationCheck(c) && state.lib) blocks.push(`<p class="banner small cc-nudge">Imported character: the sheet doesn’t know where its feats and ability increases came from. <button class="sm" data-act="creationCheck">${ico('fa:list-check')} Check creation choices</button></p>`);
  blocks.push(section('Class & subclass features', cls, 'class'));

  for (const [type, name, label] of [['species', c.species, 'Species traits'], ['background', c.background, 'Background']]) {
    if (!name) { if (state.lib) blocks.push(section(label === 'Species traits' ? 'Species' : label, `<p class="small muted ft-miss">No ${type} chosen.</p>`, type, `<button class="sm" data-act="originChange" data-kind="${type}">+ Choose</button>`)); continue; }
    const e = resolve(c, state.lib, type, name).entry;
    let items = e ? (e.sections || []).flatMap((s) => s.items || []).map((i) => ({ name: i.name, text: i.text })) : [];
    if (e && type === 'species' && !items.length) items = B.speciesTraits(e).map((t) => ({ name: t.name, text: [t.text, ...t.options.map((o) => `${o.name}. ${o.text}`)].join('\n') }));
    const bgRow = type === 'background' && e ? backgroundPicksRow() : null;
    blocks.push(section(label, e ? rows(name, name, [...(bgRow ? [bgRow] : []), ...(items.length ? items : [{ name, text: e.text || '' }])], null, type) : missingNote(name), type, `<button class="sm" data-act="originChange" data-kind="${type}">${c.locked ? ico('fa:lock') + ' ' : '⇄ '}Change</button>`));
  }
  const feats = (c.feats || []).map((f) => {
    const e = resolve(c, state.lib, 'feat', f.name).entry || resolve(c, state.lib, 'feat', f.name.replace(/\s*\([^)]*\)\s*$/, '')).entry;
    const hand = String(f.origin || '').startsWith('manual:');
    const cat = String(e?.fields?.Category || '').replace(/\s*Feat$/i, '');
    return { name: f.name + (e || f.text ? '' : ' (not in database)'), level: f.levelIndex != null ? f.levelIndex + 1 : null, src: [cat, hand ? 'By hand' : f.origin ? cap1(f.origin) : f.from || ''].filter(Boolean).join(' · ') || 'Feat', remove: !c.locked ? f.name : '',
      text: e ? [e.text, ...(e.sections || []).flatMap((s) => (s.items || []).map((i) => `${i.name}. ${i.text}`))].filter(Boolean).join('\n') : f.text ? `${f.name}. ${f.text}` : '' };
  });
  blocks.push(section('Feats', rows('Feats', 'Feat', feats), 'feats', `<button class="sm" data-act="ftAdd">${c.locked ? ico('fa:lock') + ' ' : '+ '}Add</button>`));
  // Anything chosen that didn't match a feature row, and the player's own features.
  const rest = [...own].filter(([g]) => !used.has(g));
  blocks.push(section('Your own features and choices', rest.map(([g, list]) => `${g === 'Your own features' ? '' : `<div class="ft-sub">${esc(g)}</div>`}${rows(g === 'Your own features' ? g : `${g}: your choices`, g === 'Your own features' ? 'Yours' : g, list)}`).join(''), 'own'));
  return blocks.join('');
}

/* ----- notes ----- */
function notesHtml() {
  const c = state.char;
  const k = state.lib ? MT.checkCounts(c, LB()) : { match: 0, confirm: 0, notes: 0 }, left = k.match + k.confirm + k.notes;
  const ic = c.importCheck || left ? `<div class="card ic-card"><h3>Import check</h3><p class="small">${c.importCheck?.from ? `From ${esc(c.importCheck.from)}${c.importCheck.at ? `, ${esc(c.importCheck.at)}` : ''}: ` : ''}${left ? `${[k.match && `${k.match} to match`, k.confirm && `${k.confirm} to check`, k.notes && `${k.notes} to tick off`].filter(Boolean).join(' · ')}.` : '✓ All sorted.'} <button class="sm" data-act="importCheck">Open</button></p></div>` : '';
  return ic + `<div class="card"><h3>Notes</h3><p class="small muted">Statblocks, session reminders, familiar info, anything useful. Rest notes: Menu → Rest notes (also in Quick stats → Adjustments).</p><textarea data-act="notes" data-field="notes" aria-label="Notes" style="min-height:300px">${esc(c.custom?.notes || '')}</textarea></div>`;
}

/* ----- nothing loaded yet ----- */
function renderEmpty() {
  $('#charName').textContent = 'Character Sheet';
  $('#charLine').textContent = '';
  $('#tabs').innerHTML = '';
  const step1 = state.lib ? `<p>✓ Library loaded: ${state.lib.all().length} entries${state.libInfo?.exportedAt ? ` (${state.libInfo.fromDm ? 'from your DM, ' : ''}exported ${dateTime(state.libInfo.exportedAt)})` : ''}.</p>`
    : `<div class="who-pick">
        <div class="who-card"><div class="who-ic">${ico('fa:dice-d20')}</div><h3>I'm a player</h3>
          <p class="small">Open the file your DM sent you, or your own backup. It then asks for the library if it needs it.</p>
          <button class="primary" data-act="import">${ico('fa:file-import')} Open a file</button>
          <p class="small muted">Or get the library your DM keeps in GitHub (you need the password from your DM):</p>
          <button data-act="libGet">${ico('fa:cloud-arrow-down')} Get the library from GitHub</button>
          <p class="small muted">Starting from nothing?</p>
          <button data-act="newChar">${ico('fa:user-plus')} New character</button></div>
        <div class="who-card"><div class="who-ic">${ico('fa:user-shield')}</div><h3>I'm the DM</h3>
          <p class="small">Load your DM database: a saved copy of the D&amp;D Reference app, or its JSON export. It is only read, never changed.</p>
          <button class="primary" data-act="dmLoad">${ico('fa:database')} Load DM database</button></div>
      </div>`;
  const step2 = state.lib ? (state.chars.length ? `<p><b>2.</b> Choose a character, or build a new one.</p><div class="row"><button class="primary" data-act="characters">Characters</button><button data-act="newChar">${ico('fa:user-plus')} New character</button></div>` : '<p><b>2.</b> Build a new character, or import one: a file from the old sheet (for example <code>lemmy.json</code>) or one saved from this sheet.</p><div class="row"><button class="primary" data-act="newChar">New character</button><button data-act="import">Import character</button></div>') : '';
  const waiting = !state.lib && state.chars.length ? `<div class="banner">${state.chars.map((c) => esc(c.name)).join(', ')} ${state.chars.length === 1 ? 'is' : 'are'} saved on this device. The sheet shows once the library is here: get it from GitHub with the party password from your DM.</div>` : '';
  $('#main').innerHTML = `<div class="empty"><h2>Character Sheet</h2>${waiting}${state.lib ? `<div class="card">${step1}${step2}</div>` : `<p class="who-q">Who's using this sheet?</p>${step1}${step2 ? `<div class="card">${step2}</div>` : ''}`}</div>`;
  $('#main').style.display = 'block';
  renderSaveState();
}

/* ---------- actions ---------- */
const CL = () => state.char, LB = () => state.lib;

/** A tap outside the detail panel or an open menu closes it (a tap on something that opens a panel swaps it). */
function onOutside(ev) {
  const t = ev.target;
  if (t.closest('#dlg, #slotChooser, .sc-back, [data-split]')) return;
  const sp = $('#searchPane'); if (sp && !sp.hidden && !sp.contains(t) && !t.closest('[data-act="search"], .top-search')) sp.hidden = true;
  document.querySelectorAll('details.tb-drop[open], details.sp-tot[open]').forEach((d) => { if (!d.contains(t)) d.open = false; });
  if (!state.side) return;
  if (t.closest('#battleDock, #detail, #sideSlot, [data-side] > summary, [data-act="aInfo"], [data-act="tInfo"], [data-act="condInfo"], .qr, .tk-n, [data-act="tDetails"]')) return;
  state.side = null; renderSide();
}
async function onClick(ev) {
  state.tapOpen = { at: Date.now(), out: !ev.target.closest('#detail, #sideSlot, #dlg') };
  if (ev.target.closest('[data-drag]')) { ev.preventDefault(); return; }
  const sum = ev.target.closest('.c-main details[data-side] > summary');
  if (sum && !ev.target.closest('[data-act]') && detailOn()) {
    ev.preventDefault();
    const id = sum.parentElement.dataset.side;
    if (state.side?.kind === 'details' && state.side.id === id) { state.side = null; renderSide(); return; }
    openSide({ kind: 'details', id }); return;
  }
  const lsum = ev.target.closest('.c-main details[data-lib] > summary');
  if (lsum && !ev.target.closest('[data-act]') && detailOn()) { ev.preventDefault(); openSide({ kind: 'lib', id: lsum.parentElement.dataset.lib }); return; }
  // The whole header bar of a box folds it (not only the ▾).
  const hd = ev.target.closest('#main .card[data-card] > h3');
  if (hd && !ev.target.closest('button, input, select, a, label, [data-act]')) { if (colCardOf(hd.parentElement)) return; toggleCard(hd.parentElement.dataset.card); return; }   // Quick stats / Trackers on a wide screen: only their ▾ and ◀ ▶ act (a stray click on the header hid the whole column)
  const el = ev.target.closest('[data-act]');
  if (!el || el.closest('#dlgBody')) return;
  const act = el.dataset.act;
  if (['dockTiny', 'dockMin', 'dockFull', 'endBattle'].includes(act)) dockPeek = null;   // the player has chosen a size themselves
  if (['aInfo', 'battleItem', 'searchFeat'].includes(act) && el.closest('#battleDock')) {
    dockPeekOpen();
    setTimeout(() => { if (state.side) return; const dl = $('#dlg'); if (dl?.open) dl.addEventListener('close', dockPeekClose, { once: true }); else dockPeekClose(); }, 60);
  }
  // Tap to roll switched off (Menu → Layout and look): the numbers are just numbers.
  if (!tapRoll() && TAP_ROLL.has(act)) return;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
  if (act === 'cast' || (el.closest('summary') && el.tagName !== 'SUMMARY')) ev.preventDefault();   // a button in a row's summary doesn't open the row
  const amount = () => Math.floor(+($('#hpAmt')?.value || 0));
  if (/^c[A-Z]/.test(act)) { await companionClick(act, el); return; }
  if (ROLL_ACTS.has(act)) { rollSrc = el; rollSrcAt = Date.now(); }
  if (el.classList?.contains('pip') || el.classList?.contains('tpip')) { state.popSel = pipSel(el); }
  switch (act) {
    case 'tab': {
      const t = el.dataset.tab;
      if ((t === 'stats' && isWide()) || (t === 'trackers' && isWider())) { toggleColumn(t); return; }
      state.tab = t; state.keepTop = true; render(); window.scrollTo({ top: 0 }); setTimeout(() => { state.keepTop = false; }, 120); return;
    }
    case 'advCycle': {
      const m = P.nextRollMode(CL().play?.rollMode);
      await apply(P.setRollMode(CL(), m));
      // Only switches the mode on: the next d20 (DICE, an attack) is rolled twice. Nothing is rolled here.
      if (m) toast(`${m === 'adv' ? 'Advantage' : 'Disadvantage'} on <span class="muted">for your next d20 rolls, until you change it or End battle.</span>`, '', 3500, true);
      return;
    }
    case 'newTurn': return nextTurn();
    case 'dice': return diceDialog();
    case 'initAdv': return apply(P.setInitAdv(CL(), !CL().play?.initAdv));
    case 'qsAdjReset': return setQuickAdjust(el.dataset.k, 0);
    case 'menu': return openMenu();
    case 'saveNow': return saveNow();
    case 'backupNow': if (!state.char) return; exportCharacter(); return toast('Backup saved. Keep it somewhere safe (Files, Drive, email to yourself).', '', 5000);
    case 'spSwap': return swapFeatSpellDialog(+el.dataset.i);
    case 'land': return setLand(el.dataset.land);
    case 'spTable': { const next = JSON.parse(JSON.stringify(CL())); next.play = { ...(next.play || {}), spellColumn: { ...(next.play?.spellColumn || {}), [el.dataset.sub]: el.dataset.col } }; await apply({ character: next, events: [] }); return toast(`${esc(el.dataset.sub)}: ${esc(el.dataset.col)} spells`); }
    case 'cardFold': return toggleCard(el.dataset.card);
    case 'ftCollapse': { const card = el.closest('.ft-card'); const ds = [...card.querySelectorAll('details.ft-row[open], details.ft-grp')]; const anyOpen = ds.some((d) => d.open); ds.forEach((d) => { d.open = !anyOpen && d.classList.contains('ft-grp'); }); el.textContent = anyOpen ? '⊞ Expand all' : '⊟ Collapse all'; return; }
    case 'colMin': return toggleColumn(el.dataset.col);
    case 'sideClose': state.side = null; state.searchBack = null; renderSide(); return;
    case 'searchBack': return searchBack();
    case 'ovFoldAll': { const box = el.closest('.ov-inner'); const ds = [...(box?.querySelectorAll('.feat-desc details') || [])]; const open = !ds.every((d) => d.open); ds.forEach((d) => { d.open = open; }); el.textContent = open ? '⊟ All' : '⊞ All'; return; }
    case 'ovFoldDesc': { const d = el.closest('.ov-inner')?.querySelector('.ov-desc'); if (d) { d.open = !d.open; el.textContent = d.open ? '⊟' : '⊞'; } return; }
    case 'aModeSetup': { const r = (state.actRows && state.actRows.length ? state.actRows : A.actionRows(CL(), LB(), D)).find((x) => x.key === el.dataset.key); if (r) return actionEdit(r, { mode: true }); return; }
    case 'spEdit': return spellEditDialog(+el.dataset.i);
    case 'tInfo': { const t = D.trackers.find((x) => x.key === el.dataset.key); if (!t) return; if (openSide({ kind: 'tracker', key: t.key })) return; return ask(tkFull(t), trackerInfoHtml(t)); }
    case 'syncInfo': return syncSettingsDialog();
    case 'reloadSheet': if (unsaved() && syncOn()) await runSync(); location.reload(); return;
    case 'sideBar': { if (isWide()) return toggleColumn('stats'); const go = document.createElement('button'); go.hidden = true; go.dataset.act = 'tab'; go.dataset.tab = 'stats'; document.body.appendChild(go); go.click(); go.remove(); window.scrollTo(0, 0); return; }
    case 'notesFold': { const m = !notesMin(); lsSet('notesMin', m); document.querySelectorAll('.my-notes').forEach((x) => { x.classList.toggle('min', m); x.querySelector('.mn-fold')?.setAttribute('aria-expanded', String(!m)); }); return; }
    case 'party': return setPartyOpen(!document.body.classList.contains('party-open'));
    case 'partyClose': return setPartyOpen(false);
    case 'partyView': return partyView(el.dataset.rid);
    case 'partyAll': return partyOverview();
    case 'partyOpen': {
      const c = state.chars.find((x) => x.id === el.dataset.id); if (!c) return;
      state.char = c; state.savedAt = c.savedAt; await Store.setMeta('lastChar', c.id);
      if (!matchMedia('(min-width: 1400px)').matches) setPartyOpen(false);
      state.keepTop = true; render(); window.scrollTo({ top: 0 }); setTimeout(() => { state.keepTop = false; }, 120); return;
    }
    case 'aStar': setScrollAnchor(el, act); return apply(A.toggleStar(CL(), el.dataset.key));
    case 'aQuick': setScrollAnchor(el, act); return apply(A.toggleQuick(CL(), el.dataset.key));
    case 'aFilters': state.actFiltersOpen = !state.actFiltersOpen; return render();
    case 'aType': state.actType = el.dataset.f; return render();
    case 'aFlat': lsSet('actFlat', !lsGet('actFlat', false)); return render();
    case 'aScroll': lsSet('actScroll', !lsGet('actScroll', false)); return render();
    case 'viewDone': { const d = el.closest('details'); if (d) d.open = false; return; }
    case 'listView': { lsSet('listView', { ...lsGet('listView', {}), [el.dataset.pg]: el.dataset.v }); render(); const d = $(el.dataset.pg === 'act' ? '#actCols' : '#spCols'); if (d) d.open = true; return; }
    case 'rowLook': lsSet(el.dataset.k, el.dataset.v); if (el.dataset.k === 'metaSize') { lsSet('metaSize.act', el.dataset.v); lsSet('metaSize.sp', el.dataset.v); } el.parentElement?.querySelectorAll('[data-act="rowLook"]').forEach((b) => b.setAttribute('aria-pressed', String(b === el))); return render();
    case 'dtAbbrEdit': return dtAbbrEdit();
    case 'aShowHidden': state.actShowHidden = !state.actShowHidden; return render();
    case 'aCollapse': { const open = A.GROUPS.some(([g]) => state.folds?.['ag:' + g] !== false); state.folds = state.folds || {}; for (const [g] of A.GROUPS) state.folds['ag:' + g] = !open; return render(); }
    case 'aMode': { const r = actRow(el.dataset.key), was = !!r?.modeOn; await modeToggle(el.dataset.key); return !was && r ? markEco(r.group) : undefined; }   // switching one on uses its part of the turn
    case 'aFilter': state.actFilter = el.dataset.f; return render();
    case 'aAdd': return actionAdd();
    case 'aWeapon': return addItemDialog({ cat: 'weapon', equip: true, title: 'Add a weapon' });
    case 'aInfo': { const r = actRow(el.dataset.key); return r && actionInfo(r); }
    case 'aEdit': { const r = actRow(el.dataset.key); return r && actionEdit(r); }
    case 'aHit': { const r = actRow(el.dataset.key); if (r && r.hit) { const ad = r.kind === 'spell' ? spAdFor(r.from || D.casting[0]?.cls) : r.attackKey ? atkAdFor(D.attacks.find((x) => x.key === r.attackKey)) : D.attackAd?.x === 'none' ? null : D.attackAd?.x || null; const t = rollTest(`${r.name}`, r.hit.attack, ad); if (t.nat20) toast('Natural 20: tap the damage for critical damage (dice doubled)', 'alert', 4000); if (r.attackKey && r.group === 'action') await markAttack(D.attacks.find((x) => x.key === r.attackKey)); else await markEco(r.group); } return; }
    case 'spDmg': { const e = LB().byId(el.dataset.id); if (!e) return; const cast = D.casting.find((x) => x.cls === el.dataset.cls) || D.casting[0]; const sl = characterSpells(CL(), LB()), sp = el.dataset.si !== '' && el.dataset.si != null ? sl.find((x) => x.index === +el.dataset.si) : null; const { effects } = A.spellEffect(sp?.entry || e, D.totalLevel, cast ? D.mods[cast.ability] : 0, sp ? spellDamageBonus(D, sp, e, sl) : null, null); return rollEffect({ name: e.name, effects }, +el.dataset.i); }
    case 'spOwn': return spellOwnDialog(+el.dataset.i);
    case 'aDmg': { const r = actRow(el.dataset.key); if (!r) return; await rollEffect(r, +el.dataset.i); return r.attackKey && r.group === 'action' ? markAttack(D.attacks.find((x) => x.key === r.attackKey), 'dmg') : markEco(r.group); }
    case 'spellAtk': rollTest(`${el.dataset.cls} spell attack`, +el.dataset.v, spAdFor(el.dataset.cls)); return;
    case 'characters': return openCharacters();
    case 'loadLib': return loadLibrary();
    case 'dmLoad': return loadLibrary();   // the picker opens straight from the tap (phones block it otherwise)
    case 'import': return importCharacter();
    case 'reimport': return reimportCharacter();
    case 'newChar': return newCharacterDialog();
    case 'resolveAll': return resolveAll();
    case 'topQClear': { ev?.preventDefault?.(); const q = $('#topQ'); if (q) { q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); q.focus(); } el.hidden = true; return; }
    case 'libGet': return checkSharedLibrary({ ask: true });
    case 'classCheck': return classCheckReport(!!el.dataset.last);
    case 'editAbilities': if (CL().locked) { toast('Character choices are locked: unlock them in the ⋯ menu.', 'warn'); return; } return abilitiesDialog(null);
    case 'lock': return toggleLock();
    case 'damage': { const n = amount(); if (!(n > 0)) return; const type = $('#hpAmtT')?.value || ''; if (!type) return takeDamage(n);
      // A conditional defence (while raging…): ask whether it applies, then take what's left.
      const defs = dmgDefs(), conds = conditionalAgainst(type, defs); let on = [];
      if (conds.length) { const a = await ask(`${type} damage`, conds.map((e, i) => `<label class="row"><input type="checkbox" data-dcond="${i}"> ${esc(e.kind === 'resist' ? 'Resistance' : e.kind === 'immune' ? 'Immunity' : 'Vulnerability')} ${esc(e.when ? `(${e.when})` : '')}: ${esc(e.why || '')} applies now</label>`).join(''), [{ label: 'Cancel', value: false }, { label: 'Take damage', value: true, kind: 'primary' }]); if (!a) return; on = conds.filter((_, i) => $(`#dlg [data-dcond="${i}"]`)?.checked); }
      const r = damageAfterDefences(n, type, defs, on); $('#hpAmtT').value = ''; return takeDamage(r.amount, { type, raw: n, steps: r.steps }); }
    case 'heal': { const n = amount(); if (n > 0) await apply(P.heal(CL(), LB(), n)); return; }
    case 'temp': { const n = amount(); if (n >= 0) await apply(P.setTempHp(CL(), n, { replace: true })); return; }
    case 'hpAdjust': return hpAdjustDialog();
    case 'hpPad': return hpPadDialog();
    case 'vitalsMin': lsSet('vitalsMin', !lsGet('vitalsMin', false)); return applyTopBar();
    case 'topBarEdit': return topBarDialog();
    case 'tkActsAll': lsSet('tkActsHide', !lsGet('tkActsHide', false)); return render();
    case 'tkActsFold': { const m0 = lsGet('tkActsMin', {}), m = m0 && typeof m0 === 'object' ? { ...m0 } : {}; if (m[el.dataset.key]) delete m[el.dataset.key]; else m[el.dataset.key] = 1; lsSet('tkActsMin', m); return render(); }
    case 'roadmap': return roadmapDialog(el.dataset.cls);
    case 'ctRead': return ctRead(el);
    case 'portrait': return portraitDialog();
    case 'hpCheck': {
      const next = JSON.parse(JSON.stringify(CL())), chk = D.hpCheck;
      next.adjust = next.adjust || {};
      if (el.dataset.keep === 'old') next.adjust.hpMax = (+next.adjust.hpMax || 0) + chk.oldSheet - chk.calculated;
      delete next.hpFromOldSheet;
      return apply({ character: next, events: [] }, { snapshot: 'Before HP check' });
    }
    case 'acInfo': return acDialog();
    case 'acCheck': {
      const next = JSON.parse(JSON.stringify(CL()));
      next.acSource = el.dataset.keep;
      if (el.dataset.keep === 'calc') next.acBonuses = (next.acBonuses || []).filter((b) => b.manual);
      return apply({ character: next, events: [] }, { snapshot: 'Before Armor Class check' });
    }
    case 'atkRoll': { const a = D.attacks.find((x) => x.key === el.dataset.key); if (a) { const r = rollTest(`${a.name} attack`, a.attack, atkAdFor(a)); if (r.nat20) toast('Natural 20: tap the damage for critical damage (dice doubled)', 'alert', 4000); const g = (state.actRows?.length ? state.actRows : A.actionRows(CL(), LB(), D)).find((x) => x.attackKey === a.key)?.group || 'action'; await (g === 'action' ? markAttack(a) : markEco(g)); } return; }
    case 'dmgRoll': {
      const a = D.attacks.find((x) => x.key === el.dataset.key); if (!a) return;
      const crit = state.rolls[0] && /natural 20/.test(state.rolls[0]) && state.rolls[0].startsWith(a.name) ? true : false;
      rollDamage(a, !!el.dataset.two, crit); { const g = (state.actRows?.length ? state.actRows : A.actionRows(CL(), LB(), D)).find((r) => r.attackKey === a.key)?.group || 'action'; return g === 'action' ? markAttack(a, 'dmg') : markEco(g); }
    }
    case 'itAdd': return addItemDialog();
    case 'itView': state.itView = el.dataset.v; return render();
    case 'piView': state.piView = el.dataset.v; return render();
    case 'piAdd': return addItemDialog({ party: true, title: 'Add to the party inventory' });
    case 'piWho': return partyWhoDialog(el.dataset.id);
    case 'piEdit': return partyEditDialog(el.dataset.id);
    case 'piTake': return partyTake(el.dataset.id);
    case 'importCheck': return importCheckDialog();
    case 'spirit': return void toggleSpirit(el.dataset.name);
    case 'spiritInfo': return void spiritDialog(el.dataset.name);
    case 'mastInfo': {   // a weapon mastery badge: what it does, and which of your weapons have it
      const m = el.dataset.m, ws = D.attacks.filter((a) => a.mastery === m).map((a) => a.name);
      return ask(`Mastery: ${m}`, `<p>${esc(masteryText(m) || 'See your Weapon Mastery feature.')}</p>${ws.length ? `<p class="small muted">Your weapons with it: ${esc(ws.join(', '))}.</p>` : ''}<p class="small muted">${esc(masteryWhy(m))}</p>`);
    }
    case 'attSecret': {   // hidden: five quick taps on "Attunement" (the DM's control)
      const t = Date.now(); state.attTaps = (state.attTaps || []).filter((x) => t - x < 2500).concat(t);
      if (state.attTaps.length >= 5) { state.attTaps = []; return attuneSlotsDialog(); }
      return;
    }
    case 'defAdd': return defAddDialog();
    case 'defDel': { const next = JSON.parse(JSON.stringify(CL())); next.defences = (next.defences || []).filter((x) => x.id !== el.dataset.id); return apply({ character: next, events: [] }); }
    case 'piSettle': return saveParty(PI.settleClash(state.party, el.dataset.id, state.char?.name || ''));
    case 'itParty': return itemToParty(el.dataset.id);
    case 'piRemove': { const it = PI.liveItems(state.party).find((x) => x.id === el.dataset.id); if (it && await ask('Remove from the party inventory', `<p>Remove <b>${esc(it.name)}</b>${it.qty > 1 ? ` (all ${it.qty})` : ''} for everyone?</p>`, [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, kind: 'danger' }])) await saveParty(PI.removePartyItem(state.party, it.id, state.char?.name || '')); return; }
    case 'itMode': {   // an item as a ⚡ mode: its row in Actions (made if it had none), with the mode set-up open
      const it = CL().inventory.find((x) => x.id === el.dataset.id); if (!it) return;
      const rows = A.actionRows(CL(), LB(), D), key = 'i:' + fold(it.name).replace(/[^a-z0-9]+/g, '-');
      const r = rows.find((x) => x.itemId === it.id || x.key === key) || { key, kind: 'item', tag: 'Item', name: it.name, group: 'bonus', range: '', hit: null, effects: [], comp: '', text: [Q.resolveItem(LB(), Q.equipmentTables(LB()), it).magic?.text || it.desc || '', it.notes || ''].filter(Boolean).join('\n'), itemId: it.id };
      return actionEdit(r, { mode: true });
    }
    case 'itEdit': return editItemDialog(el.dataset.id, !!el.dataset.fx);
    case 'itSelMode': state.itSel = state.itSel ? null : new Set(); return render();
    case 'itPick': { ev.preventDefault(); ev.stopPropagation(); const id = el.dataset.id; if (state.itSel.has(id)) state.itSel.delete(id); else state.itSel.add(id); return render(); }
    case 'itSelAll': { const q = fold(state.itQ || ''); state.itSel = new Set((CL().inventory || []).filter((x) => !q || fold(x.name).includes(q)).map((x) => x.id)); return render(); }
    case 'itSelNone': state.itSel = new Set(); return render();
    case 'itSelDelete': {
      const gone = (CL().inventory || []).filter((x) => state.itSel.has(x.id));
      if (!gone.length) return;
      if (!(await ask(`Delete ${gone.length} item${gone.length > 1 ? 's' : ''}`, `<p>Delete these from your inventory?</p><ul class="changes">${gone.map((x) => `<li>${esc(x.name)}${x.qty > 1 ? ` × ${x.qty}` : ''}</li>`).join('')}</ul><p class="small muted">A copy is kept in History.</p>`, [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'danger' }]))) return;
      let c = CL();
      for (const x of gone) c = I.removeItem(c, x.id).character;
      state.itSel = null;
      await apply({ character: c, events: [] }, { snapshot: `Before deleting ${gone.length} items` });
      toast(`Deleted ${gone.length} item${gone.length > 1 ? 's' : ''}`);
      return;
    }
    case 'itRemove': { const it = CL().inventory.find((x) => x.id === el.dataset.id); if (it && await ask('Remove item', `<p>Remove <b>${esc(it.name)}</b>${it.qty > 1 ? ` (all ${it.qty})` : ''}?</p>`, [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, kind: 'danger' }])) await apply(I.removeItem(CL(), it.id), { snapshot: `Before removing ${it.name}` }); return; }
    case 'itEquip': {
      const it = CL().inventory.find((x) => x.id === el.dataset.id);
      let r = I.updateItem(CL(), LB(), it.id, { equipped: !it.equipped });
      // A Shield taken up: a Versatile weapon set to two hands goes to one hand.
      if (!it.equipped && Q.resolveItem(LB(), Q.equipmentTables(LB()), it).kind === 'shield') {
        const two = D.attacks.filter((a) => a.gripChoice && a.grip === 'two');
        for (const a of two) r = I.updateItem(r.character, LB(), a.itemId || a.key, { grip: 'one' });
        if (two.length) toast(`${esc(two.map((a) => a.name).join(', '))}: now in one hand, with the Shield`);
      }
      return apply(r);
    }
    case 'attOpen': { const id = `it:${el.dataset.id}`; if (!openSide({ kind: 'details', id })) { const d = document.querySelector(`details[data-side="${CSS.escape(id)}"]`); if (d) { d.open = true; d.scrollIntoView({ block: 'center' }); } } return; }
    case 'itSpells': return offerItemSpells([el.dataset.id], { asked: true });
    case 'itAttune': { const it = CL().inventory.find((x) => x.id === el.dataset.id); return apply(I.updateItem(CL(), LB(), it.id, { attuned: !it.attuned, ...(!it.attuned ? { equipped: true } : {}) })); }
    case 'itQty': { const it = CL().inventory.find((x) => x.id === el.dataset.id); return apply(I.updateItem(CL(), LB(), it.id, { qty: it.qty + +el.dataset.d })); }
    case 'itDrink': {
      const it = CL().inventory.find((x) => x.id === el.dataset.id), expr = I.potionHealing(LB(), it), r = rollExpr(expr);
      let next = I.updateItem(CL(), LB(), it.id, { qty: it.qty - 1 }).character;
      const healed = P.heal(next, LB(), r.total);
      await apply({ character: healed.character, events: healed.events });
      toast(`${esc(it.name)}: healed <b>${r.total}</b> <span class="muted">(${esc(expr)})</span>`, 'roll', 4500, true); return;
    }
    case 'gold': return goldDialog(+el.dataset.d);
    case 'shortRest': closeBarDrop(); return shortRestDialog();
    case 'longRest': closeBarDrop(); return longRestDialog();
    case 'endBattle': { const r = P.endBattle(CL()); r.character.play = { ...(r.character.play || {}), turn: {}, battle: null, condSaves: {} }; r.character.stamps = { ...(r.character.stamps || {}), turn: new Date().toISOString(), battle: new Date().toISOString(), condSaves: new Date().toISOString() }; return apply({ ...r, character: RM.endBattleReminders(r.character) }, { snapshot: 'Before end of battle' }).then(() => toast('Battle over: temporary adjustments cleared')); }
    case 'undo': return undoLast();
    case 'oaMade': { const on = !CL().play?.turn?.oaMade; return setTurn(on ? { oaMade: true, reaction: true } : { oaMade: false }); }
    case 'battlePin': return toggleBattlePin(el.dataset.key);
    case 'battleConnect': return battleConnect(el.dataset.to || '');
    case 'battleNote': return battleNote(el.dataset.key);
    case 'battleItem': {   // an item kept in the battle box: its description in the side panel (from the Items page)
      const id = `it:${el.dataset.id}`; let d = document.querySelector(`#main [data-side="${CSS.escape(id)}"]`);
      if (!d) { state.tab = 'items'; render(); d = document.querySelector(`#main [data-side="${CSS.escape(id)}"]`); }
      if (d && !openSide({ kind: 'details', id })) { d.open = true; d.scrollIntoView({ block: 'center' }); }
      return;
    }
    case 'searchFeat': {   // a feature kept in the battle box: open its details (from the Features page)
      const find = () => [...document.querySelectorAll('[data-side^="ft:"]')].find((e) => fold(e.dataset.side.split(':').pop()) === fold(el.dataset.name));
      let f = find(); if (!f) { state.tab = 'features'; render(); f = find(); }
      if (!f) return;
      if (!openSide({ kind: 'details', id: f.dataset.side })) { f.open = true; f.scrollIntoView({ block: 'center' }); }
      return;
    }
    case 'dkRemAdd': return dockReminderAdd();
    case 'oaVs': return setTurn({ oaVs: CL().play?.turn?.oaVs ? 0 : 1 });
    case 'oaPop': return oaPopup();
    case 'dkFold': {
      if (el.closest('.dk-card')?.classList.contains('dk-spent')) { const o = state.dkSpentOpen || (state.dkSpentOpen = new Set()); o.has(el.dataset.k) ? o.delete(el.dataset.k) : o.add(el.dataset.k); return renderDock(); }
      const fo = lsGet('dockFold', {}); fo[el.dataset.k] = !fo[el.dataset.k]; lsSet('dockFold', fo); return renderDock(); }
    case 'dkFoldAll': { const open = !!document.querySelector('#battleDock .dk-card:not(.folded)'); lsSet('dockFold', open ? Object.fromEntries(DOCK_SECS.map(([, k]) => [k, true])) : {}); return renderDock(); }
    case 'turnTick': { const k = el.dataset.k, on = !CL().play?.turn?.[k]; return setTurn({ [k]: on, ...(k === 'action' && !on ? { atk: 0, atkPend: null, lightKey: null, lightExtra: null } : {}), ...(k === 'action2' && !on ? { atk2: 0 } : {}), ...(k === 'surge' && !on ? { action2: false, atk2: 0 } : {}) }); }
    case 'dockMin': document.body.classList.remove('dock-full'); if (lsGet('dockTiny', false)) { lsSet('dockTiny', false); return renderDock(); } lsSet('dockMin', !lsGet('dockMin', false)); return renderDock();
    case 'dockTiny': document.body.classList.remove('dock-full'); lsSet('dockTiny', !lsGet('dockTiny', false)); return renderDock();
    case 'dockFull': { const on = !document.body.classList.contains('dock-full'); document.body.classList.toggle('dock-full', on); if (on && lsGet('dockMin', false)) lsSet('dockMin', false); return renderDock(); }
    case 'tabMore': return tabMoreDialog();
    case 'barTk': {
      const tr = D.trackers.find((x) => x.key === el.dataset.key); if (!tr) return;
      // Rolled dice and wards have their own controls: the tracker's Details.
      if (tr.type === 'dice' || tr.type === 'ward') { if (openSide({ kind: 'tracker', key: tr.key })) return; return ask(tkFull(tr), `<div class="ov-userow">${specialCtl(tr)}</div>`, [{ label: 'Close', value: null }]); }
      const back = tr.reset === 'short' ? 'Comes back on a Short or Long Rest.' : tr.reset === 'long' ? 'Comes back on a Long Rest.' : /^(dawn|dusk|midday)$/.test(tr.reset) ? `Comes back at ${tr.reset}.` : tr.reset ? `Comes back: ${esc(String(tr.reset))}.` : '';
      // "Undo a use" is only a correction for a mis-tap (not a rule): shown only once one has been used.
      const v = await ask(tr.label, `<p class="tk-big num">${tr.left} <small class="muted">of ${tr.max} left</small></p>${back ? `<p class="small muted">${back}</p>` : ''}${tr.left < tr.max ? '<p class="small muted">Tapped Use by mistake? Undo a use puts it back.</p>' : ''}`,
        [{ label: 'Close', value: null }, ...(tr.left < tr.max ? [{ label: 'Undo a use', value: -1 }] : []), ...(tr.left > 0 ? [{ label: 'Use one', value: 1, kind: 'primary' }] : [])]);
      if (v) return apply(P.useTracker(CL(), LB(), tr.key, v));
      return;
    }
    case 'dockTurn': return nextTurn();
    case 'dkComp': return compQuickLook(el.dataset.id);
    case 'condSaveSet': return condSaveSet(el.dataset.name);
    case 'condSave': return condSave(el.dataset.name);
    case 'remAdd': return reminderDialog({ link: el.dataset.link || '', when: el.dataset.when || '' });
    case 'remEdit': return reminderDialog({ id: el.dataset.id, link: el.dataset.link, text: el.dataset.text, when: el.dataset.when });
    case 'revive': {
      const p = CL().play || {};
      const v = await ask('Revive', `<p>${p.dead ? 'Brought back from the dead (Revivify, Raise Dead…)' : 'Back up from 0 HP (healing, a potion, Spare the Dying is only stable)'}: death saves are cleared and Dead taken off.</p><label>HP to come back with <input id="rvHp" type="number" inputmode="numeric" min="1" value="1" style="width:80px"></label>${+p.exhaustion >= 6 ? '<p class="small">Exhaustion goes down to 5, or you would die again straight away.</p>' : ''}`,
        [{ label: 'Cancel', value: null }, { label: 'Revive', value: 'ok', kind: 'primary' }]);
      if (v !== 'ok') return;
      return apply(P.revive(CL(), LB(), +($('#rvHp')?.value || 1)), { snapshot: 'Before reviving' });
    }
    case 'deathRoll': { const r = d20(0, 'normal'); toast(`Death save: <b>${r.kept}</b>`, r.kept < 10 ? 'bad' : '', 4000, true); return apply(P.deathSaveRoll(CL(), LB(), r.kept)); }
    case 'ds': { const ds = CL().play?.deathSaves || { pass: 0, fail: 0 }; const i = +el.dataset.i, cur = +ds[el.dataset.kind] || 0, v = i < cur ? i : i + 1; return apply(el.dataset.kind === 'pass' ? P.setDeathSaves(CL(), v, ds.fail) : P.setDeathSaves(CL(), ds.pass, v)); }
    case 'slot': { const lvl = el.dataset.level, i = +el.dataset.i, left = P.slotsLeft(CL(), D); const used = lvl === 'pact' ? left.pact.count - left.pact.left : D.slots[lvl - 1] - left.regular[lvl - 1]; const gone = el.getAttribute('aria-pressed') === 'true'; return apply(P.setSlotsUsed(CL(), LB(), lvl === 'pact' ? 'pact' : +lvl, Math.max(0, used + (gone ? -1 : 1)))); }
    case 'tDie': { const r = (CL().play?.trackerRolls?.[el.dataset.key] || [])[+el.dataset.i]; return apply(P.useDie(CL(), el.dataset.key, +el.dataset.i, !r?.used)); }
    case 'tDiceRec': { const t = D.trackers.find((x) => x.key === el.dataset.key); if (t) await diceRecordDialog([{ key: t.key, label: t.label, n: t.max, die: t.die }]); return; }
    case 'wardRaise': { const r = P.raiseWard(CL(), LB(), el.dataset.key); await apply(r); return; }
    case 'wardHit': return wardDialog(el.dataset.key, 'hit');
    case 'wardHeal': return wardDialog(el.dataset.key, 'heal');
    case 'tpip': { const t = D.trackers.find((x) => x.key === el.dataset.key); const gone = el.getAttribute('aria-pressed') === 'true'; return apply(P.useTracker(CL(), LB(), t.key, gone ? -1 : 1)); }
    case 'tUse': {
      // An item's charges spent on its spells (the Mac-Fuirmidh Cittern): Use picks the spell, and casting spends the charge with it.
      if (+el.dataset.d > 0) { const sp = itemChargeSpells(el.dataset.key); if (sp) return itemSpellPick(sp); }
      const eco = el.dataset.eco, tk = (D.trackers || []).find((x) => x.key === el.dataset.key);
      if (tk && isSurge(tk.label)) {
        if (inBattle() && CL().play?.turn?.surge) return toast('Action Surge: 1/turn', 'warn', 3000);
        await apply(P.useTracker(CL(), LB(), el.dataset.key, +el.dataset.d));
        if (inBattle()) { await setTurn({ surge: true }); toast('Action Surge: +1 Action (A2)', '', 3000); }
        return;
      }
      await apply(P.useTracker(CL(), LB(), el.dataset.key, +el.dataset.d)); return eco ? markEco(eco) : undefined; }
    case 'hmMove': {
      if (!hmActive()) return toast('Hunter’s Mark isn’t on', 'warn', 3000);
      if (inBattle() && CL().play?.turn?.bonus) return toast('BA already used this turn', 'warn', 3000);
      addLog('use', 'Moved Hunter’s Mark to a new creature');
      if (inBattle()) await setTurn({ bonus: true });
      return toast(`Hunter’s Mark moved${inBattle() ? ' · BA used' : ''}`, '', 3000); }
    case 'hmDmg': { const h = hmInfo(); if (!h.dice) return; return rollEffect({ name: 'Hunter’s Mark', effects: [{ dice: h.dice, type: h.type }] }, 0); }
    case 'dkSections': return battleSectionsDialog();
    case 'dkMore': state.dkMore = !state.dkMore; return renderDock();
    case 'atkUse': { const r = actRow(el.dataset.key), a = r && D.attacks.find((x) => x.key === r.attackKey); if (!a) return;
      if (!inBattle()) return toast(`No battle on, so there's no turn to mark. Start one with ⚔ to count your attacks.`, '', 4000);
      return r.group === 'action' ? markAttack(a, 'hit') : markEco(r.group); }
    case 'ecoUse': { const k = el.dataset.k;
      if (!inBattle()) return toast(`No battle on, so there's no turn to mark. Start one with ⚔ to track your ${ECO_NAME[k]}.`, '', 4000);
      return setTurn({ [k]: !CL().play?.turn?.[k] }); }
    case 'tkCtl': state.tkCtl = state.tkCtl === el.dataset.key ? null : el.dataset.key; return render();
    case 'tkMove': return apply(T.moveTracker(CL(), el.dataset.key, +el.dataset.d));
    case 'tkDel': return trackerDelete(el.dataset.key);
    case 'tEdit': return trackerEditDialog(el.dataset.key);
    case 'tAdd': return trackerEditDialog(null);
    case 'tkCatAdd': { let n = ''; const v = await ask('New category', '<label>Name <input id="tcName" placeholder="e.g. Items, Chaos, Class"></label>', [{ label: 'Cancel', value: null }, { label: 'Add', value: 'add', kind: 'primary' }], { onOpen: (b) => { const i = b.querySelector('#tcName'); i.focus(); i.addEventListener('input', () => { n = i.value.trim(); }); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); b.closest('dialog').querySelector('#dlgBtns .primary')?.click(); } }); } }); if (v !== 'add') return; if (!n) return toast('A category needs a name', 'warn'); await apply(T.addCategory(CL(), n)); toast(`Category “${esc(n)}” added. Drag trackers into it, or use a tracker’s ⋯ menu.`); return; }
    case 'tkCatMove': return apply(T.moveCategory(CL(), el.dataset.id, +el.dataset.d));
    case 'tkCatMenu': return trackerCategoryMenu(el.dataset.id);
    case 'tkSync': { const r = B.syncTrackers(CL(), LB()); if (!r.added.length) { toast('No missing trackers found'); return apply({ character: r.character, events: [] }); } await apply({ character: r.character, events: [] }); return toast(`Added: ${r.added.map((t) => esc(t.label)).join(', ')}`, '', 6000, true); }
    case 'hd': { const die = el.dataset.die, h = P.hitDiceLeft(CL(), D)[die], used = h.total - h.left, i = +el.dataset.i; return apply(P.setHitDiceUsed(CL(), LB(), die, i < used ? i : i + 1)); }
    case 'hdSpend': return apply(P.spendHitDie(CL(), LB(), el.dataset.die, rollDie(+el.dataset.die)));
    case 'cond': { const r = P.toggleCondition(CL(), el.dataset.name); const cs = r.character.play?.condSaves; if (cs?.[el.dataset.name] && !(r.character.play.conditions || []).some((x) => (typeof x === 'string' ? x : x.name) === el.dataset.name)) { const n = { ...cs }; delete n[el.dataset.name]; r.character.play.condSaves = n; } return apply(r); }
    case 'condInfo': return conditionInfo(el.dataset.name);
    case 'exh': { const n = +el.dataset.n; return apply(P.setExhaustion(CL(), n === D.exhaustion ? n - 1 : n)); }
    case 'insp': return apply(P.setInspiration(CL(), !CL().play?.inspiration));
    case 'endConc': return apply(P.setConcentration(CL(), null)).then(() => toast('Concentration ended'));
    case 'attacksSet': {
      let n = ''; const v = await ask('Attacks per Attack action', `<label>Attacks <input id="atkN" type="number" min="1" max="8" inputmode="numeric" value="${D.attacksPerAction}" style="width:80px"></label><p class="small muted">From your features: <b>${D.autoAttacks}</b>${D.autoAttacks > 1 ? ' (Extra Attack)' : ''}. Set another number if a feature the sheet can't read gives more.</p>`,
        [{ label: 'Use features', value: 'auto' }, { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }], { onOpen: (b) => { const i = b.querySelector('#atkN'); n = i.value; i.addEventListener('input', () => { n = i.value; }); } });
      if (v === 'auto') return apply({ character: { ...CL(), attacksPerAction: null }, events: [] });
      if (v === 'save') return apply({ character: { ...CL(), attacksPerAction: Math.max(1, Math.min(8, +n || 1)) === D.autoAttacks ? null : Math.max(1, Math.min(8, +n || 1)) }, events: [] });
      return;
    }
    case 'startBattle': lsSet('dockMin', false); lsSet('dockTiny', false); await setPlay({ battle: { round: 1 }, turn: {} }, ['battle', 'turn']); return;
    case 'rollInit': { const a = [CL().play?.initAdv ? 'adv' : null, D.initAd && D.initAd.x !== 'none' ? D.initAd.x : null].filter(Boolean); rollTest('Initiative', D.initiative, a.length === 2 && a[0] !== a[1] ? null : a[0] || null);
      // Rolling Initiative starts a battle: the battle bar comes up (once; a re-roll keeps the round).
      if (!inBattle()) { lsSet('dockMin', false); await setPlay({ battle: { round: 1 }, turn: {} }, ['battle', 'turn']); }
      return; }
    case 'check': { const ab = el.dataset.ab, own = (CL().adMarks || {})['check:' + ab], auto = D.autoAd?.['check:' + ab]?.x, x = own || (auto === 'adv' || auto === 'dis' ? auto : null); rollTest(`${ABILITY_NAMES[ab]} check`, D.checkBonus?.[ab] ?? D.mods[ab] + D.d20Penalty, x); return; }
    case 'save': rollTest(`${ABILITY_NAMES[el.dataset.ab]} save`, D.saves[el.dataset.ab].bonus, el.dataset.x || null); return;
    case 'skill': rollTest(el.dataset.skill, D.skills[el.dataset.skill].bonus, el.dataset.x || null); return;
    case 'wpProf': case 'wpMast': {
      const it = (CL().inventory || []).find((x) => x.id === el.dataset.id); if (!it) return;
      const a = D.attacks.find((x) => x.key === it.id);
      const k = a === undefined ? null : act === 'wpProf' ? 'proficient' : 'mastery';
      if (!k) return;
      const now = k === 'proficient' ? !!a.proficient : !!a.mastery;
      return apply(I.updateItem(CL(), LB(), it.id, { [k]: !now }));
    }
    case 'wpGrip': {
      const it = (CL().inventory || []).find((x) => x.id === el.dataset.id); if (!it) return;
      const a = D.attacks.find((x) => x.key === it.id);
      const want = el.dataset.g || (a?.grip === 'two' ? 'one' : 'two');
      const shield = (CL().inventory || []).find((x) => x.equipped && Q.resolveItem(LB(), Q.equipmentTables(LB()), x).kind === 'shield');
      if (want === 'two' && shield) {
        const v = await ask('Two hands', `<p>Holding ${esc(it.name)} in two hands leaves no hand for your ${esc(shield.name)}. Put the Shield away (your AC goes down)?</p>`, [{ label: 'Cancel', value: null }, { label: 'Put the Shield away', value: 'ok', kind: 'primary' }]);
        if (v !== 'ok') return;
        let r = I.updateItem(CL(), LB(), shield.id, { equipped: false });
        r = I.updateItem(r.character, LB(), it.id, { grip: 'two' });
        return apply(r);
      }
      return apply(I.updateItem(CL(), LB(), it.id, { grip: want }));
    }
    case 'profEdit': return profEditDialog();
    case 'ftAdd': if (CL().locked && !(await unlockFirst())) return; return addFeatDialog();
    case 'skWhy': { const sk = D.skills[el.dataset.skill]; if (!sk) return; const w = skillWhy(CL(), el.dataset.skill, sk); await ask(w.total, `<ul class="sk-why">${w.parts.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><p class="small muted">Change a skill’s picks from Features: Core ${esc(CL().levels?.[0]?.cls || '')} Traits, Expertise, your background, or Menu → Set up level by level → Origin → Check creation choices.</p>`, [{ label: 'Close', value: null }]); return; }
    case 'bgInc': if (CL().locked && !(await unlockFirst())) return; return bgIncDialog();
    case 'bgKeep': {
      if (CL().locked && !(await unlockFirst())) return;
      const bp = SRC.backgroundPicks(CL(), LB(), L.featChoicesAs), l = bp.abilities?.sets?.[+el.dataset.k]; if (!l) return;
      await apply({ character: SRC.keepBackgroundSet(CL(), +el.dataset.k) }, { snapshot: 'Before keeping one set of background increases' });
      toast(`Kept ${l.map((x) => `${x.ab} +${x.value}`).join(', ')}; your scores are unchanged`, 'done'); return;
    }
    case 'bgPick': if (CL().locked && !(await unlockFirst())) return; return bgPickDialog(el.dataset.f);
    case 'coreChange': if (CL().locked && !(await unlockFirst())) return; return coreTraitsDialog(el.dataset.k);
    case 'exChange': if (CL().locked && !(await unlockFirst())) return; return changeExpertiseDialog(+el.dataset.i);
    case 'originChange': return changeOriginDialog(el.dataset.kind);
    case 'creationCheck': return creationCheckDialog();
    case 'levelPages': return levelPagesDialog(el.dataset.i == null ? null : el.dataset.i === 'origin' ? 'origin' : +el.dataset.i);
    case 'ftOpt': state.side = null; renderSide(); return changeFeatureOption(el.dataset.f, el.dataset.t, el.dataset.cls);
    case 'ftRemove': {
      const n = el.dataset.name;
      const f = (CL().feats || []).find((x) => x.name === n);
      if (!f) return;
      const hand = String(f.origin || '').startsWith('manual:');
      const where = f.levelIndex != null ? `the feat choice at level ${f.levelIndex + 1} opens again, so you can pick another feat or the ability increase`
        : f.origin === 'background' ? 'your background’s feat choice opens again, so you can pick another' : '';
      if (await ask(`Remove ${n}?`, `<p>Takes away ${esc(n)} and what it gave: ability increases, spells and its uses${hand ? ' and proficiencies' : ''}.${where ? ` Then ${where}.` : ''}</p>${hand ? '' : '<p class="small muted">Proficiencies it gave stay, as they may come from elsewhere too: change them in Proficiencies if needed.</p>'}<p class="small muted">Undo brings it back.</p>`, [{ label: 'Cancel', value: null }, { label: 'Remove', value: 'ok', kind: 'danger' }]) !== 'ok') return;
      state.side = null;
      if (hand) { await apply({ character: B.removeHandFeat(CL(), n) }, { snapshot: `Before removing ${n}` }); return toast(`Removed ${n}`); }
      const r = L.removeFeat(CL(), LB(), n);
      await apply({ character: r.character }, { snapshot: `Before removing ${n}` });
      toast(`Removed ${n}`);
      if (r.reopened) await resolvePending(r.reopened);
      return;
    }
    case 'logF': state.logF = el.dataset.k; return render();
    case 'skInfo': state.skInfo = !state.skInfo; return render();
    case 'logMore': return logAllDialog();
    case 'dmgPick': {
      // Information only: the types you can choose from when you use it. Nothing is chosen or saved.
      const src = el.dataset.src, types = el.dataset.types.split('|');
      await ask(src, `<p>You choose the damage type each time you use ${esc(src)}:</p><div class="pick-types">${types.map((t) => `<span class="pill">${esc(t)}</span>`).join('')}</div>`, [{ label: 'OK', value: null, kind: 'primary' }]);
      return;
    }
    case 'bonusPick': {
      if (el.dataset.owner) {
        // Agonizing Blast and the like: which cantrip it was chosen for, kept as the option's note.
        const owner = el.dataset.owner, sp = el.dataset.spell;
        if (!(await ask(owner, `<p>Use <b>${esc(owner)}</b> on <b>${esc(sp)}</b>?</p>`, [{ label: 'Cancel', value: false }, { label: `Choose ${sp}`, value: true, kind: 'primary' }]))) return;
        const next = JSON.parse(JSON.stringify(CL())), f = (next.custom?.features || []).find((x) => x.name === owner);
        if (f) f.note = sp;
        return apply({ character: next });
      }
      const f = el.dataset.f; if (!f) return;
      const k = D.classes.find((x) => (D.features || []).some((y) => y.name === f && (y.from === x.cls || y.from === x.subclass)));
      return changeFeatureOption(f, 'class', k?.cls || '');
    }
    case 'logClear': if (await ask('Clear the log?', '<p>Rolls and uses for this character are cleared from this device.</p>', [{ label: 'Cancel', value: null }, { label: 'Clear', value: true, kind: 'danger' }])) { state.ulog = []; state.rolls = []; lsSet('log.' + state.char.id, []); const g = $('#rollLog'); if (g) g.innerHTML = rollLogHtml(); } return;
    case 'search': return openSearch();
    case 'sClose': return closeSearch();
    case 'sKind': state.sk = el.dataset.k; state.scur = 0; return redrawSearch();
    case 'sGo': return searchGo(+el.dataset.i);
    case 'sAdd': return addFromSearch(el.dataset.id);
    case 'partyAddLib': { const e = LB().byId(el.dataset.id); if (e) await addToParty(e.name, e); return; }
    case 'sDym': state.sq = el.dataset.q; return redrawSearch();
    case 'layoutEdit': closeBarDrop(); return layoutDialog(el.dataset.where || 'bar');
    case 'sPage': closeSearch(); document.activeElement?.blur?.(); return void setTimeout(jumpToMatches, 60);
    case 'qrTip': lsSet('qrTipSeen', true); return render();
    case 'barDrop': state.barOpen = state.barOpen === el.dataset.k ? null : el.dataset.k; { const vt = $('#vitals'); if (vt) vt.innerHTML = vitalsHtml(); } return renderBarDrop();
    case 'topMin': return setTopMin(false);
    case 'wpAuto': return apply(I.updateItem(CL(), LB(), el.dataset.id, { proficient: null, mastery: null }));
    case 'adMark': {
      if (CL().locked) { toast('Character choices are locked: unlock them in the ⋯ menu.', 'warn'); return; }
      const m = { ...(CL().adMarks || {}) };
      if (m[el.dataset.k] === el.dataset.x) delete m[el.dataset.k]; else m[el.dataset.k] = el.dataset.x;
      return apply({ character: { ...CL(), adMarks: m } });
    }
    case 'skProf': if (CL().locked) { toast('Character choices are locked: unlock them in the ⋯ menu.', 'warn'); return; } {
      const n = el.dataset.skill, cur = +(CL().proficiencies?.skills || {})[n] || 0, nxt = (cur + 1) % 3;
      const next = JSON.parse(JSON.stringify(CL()));
      next.proficiencies = next.proficiencies || {}; next.proficiencies.skills = next.proficiencies.skills || {};
      if (nxt) next.proficiencies.skills[n] = nxt; else delete next.proficiencies.skills[n];
      await apply({ character: next, events: [] });
      toast(`${esc(n)}: ${['not proficient', 'proficient', 'Expertise'][nxt]}`); return;
    }
    case 'cast': return castDialog(+el.dataset.i);
    case 'prep': {
      const i = +el.dataset.i, sp = CL().spells[i];
      if (!sp) return;
      if (!sp.prepared && sp.level > 0) {
        // Preparing one: past the class's number asks first; for a class that swaps one at a time, it counts as the swap.
        const l = prepLimits(D)[sp.from] || {}, n = prepCounts(characterSpells(CL(), LB()), sp.from);
        if (l.prepared != null && n.prepared >= l.prepared && !(await ask('Over your prepared spells', `<p>${esc(sp.from)}: ${n.prepared} of ${l.prepared} prepared already. Unprepare one first, or prepare this one anyway?</p>`, [{ label: 'Cancel', value: false }, { label: 'Prepare anyway', value: true, kind: 'danger' }]))) return;
        else if (l.prepared != null && n.prepared < l.prepared && n.prepared >= l.prepared - 1 && !(await swapOk(sp.from))) return;
        const r = editSpell(i, (s) => { s.prepared = true; });
        if (l.prepared != null && n.prepared >= l.prepared - 1) r.character = swapCount(r.character, sp.from);
        return apply(r);
      }
      return apply(editSpell(i, (s) => { s.prepared = !s.prepared; }));
    }
    case 'spRemove': { const s = CL().spells[+el.dataset.i]; if (await ask('Remove spell', `<p>Remove <b>${esc(s.name)}</b> from ${esc(CL().name)}'s spells?</p>`, [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, kind: 'danger' }])) await apply(editSpells((list) => list.splice(+el.dataset.i, 1)), { snapshot: `Before removing ${s.name}` }); return; }
    case 'spAdd': return addSpellDialog();
    case 'castPin': lsSet('castPin', !lsGet('castPin', true)); return render();
    case 'spLearn': {
      ev.preventDefault();
      const opts = el.dataset.cls.split('|');
      if (opts.length < 2) return learnClassSpell(opts[0], el.dataset.id);
      // On several of your lists: which class's spell (its DC, attack and count) it becomes.
      const e = LB().byId(el.dataset.id), byCls = Object.fromEntries(D.casting.map((x) => [x.cls, x]));
      return ask(`Add ${e?.name || 'spell'} as…`, '<p class="small muted">It counts towards that class\'s prepared spells and uses its save DC and spell attack.</p>',
        [...opts.map((k) => ({ label: `${k}${byCls[k] ? ` (${byCls[k].ability} · DC ${byCls[k].dc})` : ''}`, value: k, kind: 'primary' })), { label: 'Cancel', value: null }])
        .then((k) => k && learnClassSpell(k, el.dataset.id));
    }
    case 'colReset': lsSet('colW.' + el.dataset.tbl, {}); return render();
    case 'spAll': state.spShowAll = !state.spShowAll; return render();
    case 'levelUp': return levelUpDialog();
    case 'levelDown': return levelDownDialog();
    case 'resolve': return resolvePending(el.dataset.id);
    case 'subChange': return changeSubclassDialog(el.dataset.cls);
    case 'clsChange': return changeClassDialog(el.dataset.cls);
    case 'subReq': {
      const r = L.requestSubclass(CL(), LB(), el.dataset.cls);
      if (!r.pending) { toast(`${esc(el.dataset.cls)} gets its subclass at level ${r.needLevel || 3}`, 'warn'); return; }
      if (r.character !== CL()) await apply({ character: r.character, events: [] });
      return resolvePending(r.pending.id);
    }
    case 'pendingList': state.tab = 'features'; state.keepTop = true; render(); window.scrollTo({ top: 0 }); setTimeout(() => { state.keepTop = false; }, 120); return;
  }
}

function editSpell(i, fn) { const next = JSON.parse(JSON.stringify(CL())); fn(next.spells[i]); return { character: next, events: [] }; }
function editSpells(fn) { const next = JSON.parse(JSON.stringify(CL())); fn(next.spells); return { character: next, events: [] }; }

let notesTimer = null;
document.addEventListener('input', (ev) => { if (ev.target.classList?.contains('sp-range')) { setAppearance((ev.target.dataset.ax || 'sp') + ':' + ev.target.value + (ev.target.dataset.pg ? '@' + ev.target.dataset.pg : '')); syncSpacingUi(); } });
function onInput(ev) {
  const el = ev.target;
  if (el.id === 'actQ') {
    state.actQ = el.value; applyActSearch(); return;
  }
  if (el.id === 'itQ') {
    state.itQ = el.value;
    const q = fold(el.value.trim());
    document.querySelectorAll('.it-row').forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
    return;
  }
  if (el.id === 'ftQ') {
    state.ftQ = el.value;
    const q = fold(el.value.trim());
    document.querySelectorAll('.ft-row').forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
    document.querySelectorAll('.ft-card').forEach((g) => { g.hidden = !!q && !g.querySelector('.ft-row:not([hidden])'); });
    if (q) document.querySelectorAll('.ft-grp').forEach((g) => { g.open = true; });
    return;
  }
  if (el.id === 'spQ') {
    state.spQ = el.value;
    const q = fold(el.value.trim());
    document.querySelectorAll('.sp-card .spr').forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
    document.querySelectorAll('.sp-card .sp-group').forEach((g) => { g.hidden = !!q && !g.querySelector('.spr:not([hidden])'); });
    return;
  }
  if (el.dataset.act === 'noteFor') {
    const val = el.isContentEditable ? (el.textContent.trim() || el.querySelector('li') ? cleanNote(el.innerHTML) : '') : el.value;
    const next = JSON.parse(JSON.stringify(CL()));
    next.custom = next.custom || {}; next.custom.notesFor = { ...(next.custom.notesFor || {}), [el.dataset.key]: val };
    if (!val) delete next.custom.notesFor[el.dataset.key];
    state.char = next;
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => persist(), 500);
    return;
  }
  if (el.dataset.act === 'notes') {
    const next = JSON.parse(JSON.stringify(CL()));
    next.custom = next.custom || {}; next.restNotes = next.restNotes || {};
    if (el.dataset.field === 'notes') next.custom.notes = el.value; else next.restNotes[el.dataset.field] = el.value;
    state.char = next;
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => persist(), 500);
  }
}
async function onChange(ev) {
  const el = ev.target;
  if (el.dataset.cset) {   // a companion's AC / HP / max / temp typed on its card
    const comp = compById(el.dataset.id); if (!comp) return;
    const n = el.value === '' ? null : Math.max(0, Math.floor(+el.value || 0));
    const v = compView(comp.id), patch = {};
    if (el.dataset.cset === 'ac') patch.ac = n;
    if (el.dataset.cset === 'temp') patch.temp = n || 0;
    if (el.dataset.cset === 'hpMax') { patch.hpMax = n; if (n != null && comp.hp != null && comp.hp > n) patch.hp = n; }
    if (el.dataset.cset === 'hp') patch.hp = n == null || (v?.hpMax != null && n >= v.hpMax) ? null : n;
    await apply(C.updateCompanion(CL(), comp.id, patch)); return;
  }
  if (el.dataset.act === 'castCls') { state.castCls = el.value; render(); return; }
  if (el.dataset.act === 'spCol') { const h = new Set(lsGet('spCols', [])); if (el.checked) h.delete(el.dataset.col); else h.add(el.dataset.col); lsSet('spCols', [...h]); render(); const d = $('#spCols'); if (d) d.open = true; return; }
  if (el.dataset.act === 'aCol') { const h = new Set(lsGet('actCols', [])); if (el.checked) h.delete(el.dataset.col); else h.add(el.dataset.col); lsSet('actCols', [...h]); render(); const d = $('#actCols'); if (d) d.open = true; return; }
  if (el.dataset.act === 'tkCat') { await apply(T.editTracker(CL(), el.dataset.key, { category: el.value || null })); return; }
  if (el.dataset.act === 'qsAdj') { await setQuickAdjust(el.dataset.k, Math.floor(+el.value || 0)); return; }
  if (el.dataset.act === 'coin') { await apply(I.setCurrency(CL(), { [el.dataset.coin]: el.value })); return; }
  if (el.dataset.act === 'cVariant') { await apply(C.updateCompanion(CL(), el.dataset.id, { variant: el.value || null })); return; }
  if (el.dataset.act === 'cLevel') { await apply(C.updateCompanion(CL(), el.dataset.id, { spellLevel: el.value ? +el.value : null })); return; }
  if (el.dataset.act === 'tLeft') {
    const t = D.trackers.find((x) => x.key === el.dataset.key);
    const left = Math.max(0, Math.min(t.max, Math.floor(+el.value || 0)));
    await apply(P.useTracker(CL(), LB(), t.key, (t.max - left) - t.used));
  }
}

/** The Adjustments boxes in Quick stats. AC, Speed and Save DC last the fight; Max HP stays. */
async function setQuickAdjust(k, v) {
  if (k === 'temp') return apply(P.setTempHp(CL(), Math.max(0, v), { replace: true }));
  if (k === 'hpMax') {
    // A new change lasts until a Long Rest unless chosen otherwise (Set HP exactly); an existing one keeps its setting.
    const a = CL().adjust || {};
    return apply(P.setMaxHpAdjust(CL(), v, a.hpMax ? (a.hpMaxReset || 'never') : 'long'));
  }
  return apply(P.setTempAdjust(CL(), k, v));
}

/** Dice roller, as the old sheet's Dice button: pick how many of each die, a modifier, then roll. */
async function diceDialog() {
  const dice = [4, 6, 8, 10, 12, 20, 100];
  const st = state.diceRoller = state.diceRoller || { n: {}, mod: 0 };
  const body = () => {
    const m = CL()?.play?.rollMode;
    return `<div class="dice-grid">${dice.map((d) => `<div class="dice-cell"><span class="l">d${d}</span><span class="pool"><button type="button" data-dr="${d}" data-d="-1" aria-label="One fewer d${d}">−</button><span class="num">${st.n[d] || 0}</span><button type="button" data-dr="${d}" data-d="1" aria-label="One more d${d}">+</button></span></div>`).join('')}
      <div class="dice-cell"><span class="l">Modifier</span><input id="drMod" type="number" inputmode="numeric" value="${st.mod || ''}" placeholder="0"></div></div>
      <p class="small muted">${m ? `${m === 'adv' ? 'Advantage' : 'Disadvantage'} is on: a single d20 is rolled twice.` : 'Adv / Disadv from Quick stats applies to a single d20.'}</p>
      <div class="row"><button type="button" data-dr="clear">Clear</button><button type="button" class="primary grow" data-dr="roll">Roll</button></div>
      <div id="drOut" class="dice-out">${state.diceLast ? state.diceLast : ''}</div>`;
  };
  await ask('Dice', body(), [{ label: 'Close', value: null }], {
    onBody: (ev) => {
      const b = ev.target.closest('[data-dr]'); if (!b) return;
      st.mod = Math.floor(+($('#drMod')?.value || 0));
      const k = b.dataset.dr;
      if (k === 'clear') { st.n = {}; st.mod = 0; state.diceLast = ''; }
      else if (k === 'roll') {
        const parts = dice.filter((d) => st.n[d]).map((d) => `${st.n[d]}d${d}`);
        if (!parts.length) { toast('Pick some dice first', 'warn'); return; }
        const m = CL()?.play?.rollMode;
        let total = 0, detail = [];
        if (parts.length === 1 && st.n[20] === 1 && m) {
          const r = d20(st.mod, m); total = r.total; detail.push(`d20 ${m === 'adv' ? 'adv' : 'dis'} ${r.rolls.join(' / ')}`);
        } else {
          const r = rollExpr(parts.join('+') + (st.mod ? (st.mod > 0 ? '+' : '') + st.mod : ''));
          total = r.total; detail = r.parts.map((p) => p.rolls ? `${p.dice}: ${p.rolls.join(' + ')}` : sign(p.flat));
        }
        const label = parts.join(' + ') + (st.mod ? ' ' + sign(st.mod) : '');
        state.diceLast = `<div class="big num">${total}</div><div class="small muted">${esc(label)} · ${esc(detail.join(' · '))}</div>`;
        logRoll(`Dice ${label}: ${total} (${detail.join(' · ')})`); state.rolls = state.rolls.slice(0, 30);
      } else st.n[k] = Math.max(0, (st.n[k] || 0) + +b.dataset.d);
      $('#dlgBody').innerHTML = body();
    },
  });
}

/* ---------- dialogs ---------- */
/** ✎ Edit Spell, as the old sheet: prepared or not, which class it counts for, its uses, or remove it. */
async function spellEditDialog(i) {
  const c = CL(), s = characterSpells(c, LB()).find((x) => x.index === i);
  if (!s) return;
  const raw = { ...c.spells[i], single: s.single ?? null, charge: s.charge ?? null };   // as cast now: what its item's text sets, unless set here
  const classes = D.classes.map((k) => k.cls);
  const v = await ask(`Edit: ${s.name}`, `
    ${s.always ? '<p class="small muted">Always prepared (from a feature): it doesn’t count against your prepared spells.</p>' : s.level > 0 ? `<label class="row"><input type="checkbox" id="seP" ${raw.prepared ? 'checked' : ''}> Prepared</label>` : ''}
    <label>Counts as a spell of <select id="seFrom"><option value="">${esc(raw.from || '(nothing)')}</option>${classes.filter((k) => k !== raw.from).map((k) => `<option>${esc(k)}</option>`).join('')}</select></label>
    ${s.level === 0 ? '<p class="small muted">A cantrip: cast at will.</p>' : `<label>How it’s cast <select id="seUse"><option value="">With spell slots</option><option value="free" ${raw.free ? 'selected' : ''}>Free casts first, then spell slots</option><option value="single" ${raw.single ? 'selected' : ''}>Only its free uses (never a spell slot)</option></select></label>
    <div class="se-uses" id="seUses" ${raw.free || raw.single ? '' : 'hidden'}><label>How many <input type="number" id="seN" min="1" max="20" inputmode="numeric" value="${P.usesMax(raw.free || raw.single || {})}"></label>
    <label>Back on <select id="seR"><option value="long">a Long Rest</option><option value="short" ${(raw.free || raw.single)?.reset === 'short' ? 'selected' : ''}>a Short or Long Rest</option></select></label></div>`}
    ${s.level > 0 ? (() => { const src = fold(raw.from || ''), tks = [...D.trackers].sort((a, b) => (fold(b.label).startsWith(src) && src ? 1 : 0) - (fold(a.label).startsWith(src) && src ? 1 : 0)); return `<label>Also spends <select id="seCk"><option value="">Nothing else</option>${tks.map((t) => `<option value="${esc(t.key)}" ${raw.charge?.key === t.key ? 'selected' : ''}>${esc(tkName(t))} (${t.left}/${t.max})</option>`).join('')}</select></label>
    <label class="se-ckn" ${raw.charge?.key ? '' : 'hidden'}>How many each cast <input type="number" id="seCkN" min="1" max="20" inputmode="numeric" value="${Math.max(1, +raw.charge?.n || 1)}"></label>
    ${raw.from && c.spells.filter((x, j) => j !== i && x.from === raw.from).length ? `<label class="row"><input type="checkbox" id="seCkAll"> The same for every spell from ${esc(raw.from)} (${c.spells.filter((x) => x.from === raw.from).length})</label>` : ''}
    <p class="small muted">For an item spell that costs a charge as well as its own use. Casting it is blocked when there aren’t enough.</p>`; })() : ''}
    <p class="small muted">Notes go in the My notes box on the spell’s page.</p>`,
  [{ label: 'Remove spell', value: 'del', kind: 'danger' }, { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }],
  { onOpen: () => { const sel = document.getElementById('seUse'), box = document.getElementById('seUses'); if (sel && box) sel.addEventListener('change', () => { box.hidden = !sel.value; }); const ck = document.getElementById('seCk'), ckn = document.querySelector('.se-ckn'); if (ck && ckn) ck.addEventListener('change', () => { ckn.hidden = !ck.value; }); } });
  if (v === 'del') { if (await ask('Remove spell', `<p>Remove <b>${esc(s.name)}</b> from ${esc(c.name)}'s spells?</p>`, [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, kind: 'danger' }])) { state.side = null; await apply(editSpells((list) => list.splice(i, 1)), { snapshot: `Before removing ${s.name}` }); } return; }
  if (v !== 'save') return;
  const prep = document.getElementById('seP')?.checked, from = document.getElementById('seFrom')?.value, use = document.getElementById('seUse')?.value;
  const n = Math.max(1, Math.min(20, Math.floor(+document.getElementById('seN')?.value || 1))), reset = document.getElementById('seR')?.value === 'short' ? 'short' : 'long';
  const ck = document.getElementById('seCk')?.value, ckN = Math.max(1, Math.min(20, Math.floor(+document.getElementById('seCkN')?.value || 1)));
  const ckAll = !!document.getElementById('seCkAll')?.checked, fromSrc = c.spells[i].from;
  if (ckAll && ck !== undefined) await apply(editSpells((list) => list.forEach((x, j) => { if (j === i || x.from !== fromSrc) return; if (ck) x.charge = { key: ck, n: ckN }; else x.charge = null; })));
  return apply(editSpell(i, (x) => {
    if (prep !== undefined) x.prepared = prep;
    if (ck !== undefined) { if (ck) x.charge = { key: ck, n: ckN }; else if (s.itemRule?.charges) x.charge = null; else delete x.charge; }   // null: none, even though its item names a cost
    if (from) x.from = from;
    if (use === undefined) return;   // a cantrip: nothing to change
    // Free casts (then slots) or only free uses: how many, and the rest that brings them back. What's spent stays spent.
    const was = x.free || x.single, spent = was ? Math.min(P.usesSpent(was), n) : 0;
    const u = { reset, ...(n > 1 ? { n, usedN: spent } : {}), used: spent >= n };
    delete x.free; delete x.single;
    if (use === 'free') x.free = u; else if (use === 'single') x.single = u; else if (s.itemRule?.once) x.single = null;
  }));
}

/* The slot chooser, as the old sheet's: the spell's name, "1st-level spell · choose a slot", what a higher
   slot does, then one row per slot level (base level or upcast, how many left), then Cancel. */
const LEVEL_COLOURS = { 0: '#8a8aaa', 1: '#5b8ef0', 2: '#4ba87a', 3: '#c97b4a', 4: '#9c6be0', 5: '#c94a4a', 6: '#4aacbe', 7: '#be7c4a', 8: '#be4ab8', 9: '#c94a6a' };
function slotChooser(s, rows, hint, warn) {
  return new Promise((resolveP) => {
    document.getElementById('slotChooser')?.remove();
    const m = document.createElement('div');
    m.id = 'slotChooser'; m.className = 'sc-back';
    m.innerHTML = `<div class="sc-box" role="dialog" aria-modal="true" aria-label="Cast ${esc(s.name)}">
      <div class="sc-head"><div><div class="sc-name">${esc(s.name)}</div><div class="sc-sub">${esc(s._sub || `${ordinal(s.level)}-level spell · choose a slot`)}</div></div><button class="sc-x" data-sc="x" aria-label="Close">×</button></div>
      ${warn || ''}${hint ? `<div class="sc-hint">${esc(hint)}</div>` : ''}
      ${rows.length ? rows.map((r, k) => `<button class="sc-row${r.free ? ' sc-free' : ''}" data-sc="${k}" ${r.disabled ? 'disabled' : ''} style="--lc:${r.free ? 'var(--free)' : r.colour || LEVEL_COLOURS[r.level] || '#8a8aaa'}"><span class="sc-l"><span class="sc-ord">${esc(r.tag)}</span>${r.note}${r.fx || ''}</span><span class="sc-left">${esc(r.left || '')}</span></button>`).join('') : (/not with a spell slot/.test(warn || '') ? '' : '<div class="sc-none">No spell slots available at this level or above.</div>')}
      <button class="sc-cancel" data-sc="x">Cancel</button></div>`;
    const done = (v) => { m.remove(); document.removeEventListener('keydown', esc_); resolveP(v); };
    const esc_ = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    m.addEventListener('click', (e) => { if (e.target === m) return done(null); const b = e.target.closest('[data-sc]'); if (!b || b.disabled) return; done(b.dataset.sc === 'x' ? null : rows[+b.dataset.sc].value); });
    document.addEventListener('keydown', esc_);
    document.body.appendChild(m);
    m.querySelector('.sc-row:not([disabled])')?.focus();
  });
}
/** The spells an item's charges pay for: its spells that spend this tracker. Null when there are none (the charges are for something else). */
function itemChargeSpells(key) {
  const c = CL(), it = (c.inventory || []).find((x) => x.chargesKey === key) || (c.inventory || []).find((x) => (c.trackers || []).some((t) => t.key === key && t.item === x.id));
  if (!it) return null;
  const list = characterSpells(c, LB()).filter((s) => s.level > 0 && fold(s.from || '') === fold(it.name) && (s.charge?.key === key || s.itemRule?.key === key || s.itemLevels));
  return list.length ? { item: it, list } : null;
}
/** Use on an item with spells: choose which spell, then the cast pop-up as from the Spells page. */
async function itemSpellPick({ item, list }) {
  const tr = D.trackers.find((t) => t.key === (item.chargesKey || '')) || null;
  const row = (s) => { const g = spCharge(s), used = s.single?.used, low = g?.low;
    return `<button type="button" class="isp-b" data-isp="${s.index}" ${used || low ? 'disabled' : ''}><b>${esc(s.name)}</b><small>${s.itemLevels ? `level ${s.itemLevels[0].level}–${s.itemLevels[s.itemLevels.length - 1].level}` : ordinal(s.fixedLevel || s.level)}${g ? ` · ${g.n} ${g.n === 1 ? 'charge' : 'charges'}` : ''}${s.single ? ` · ${used ? 'used, back at dawn' : 'once per dawn'}` : ''}${low && !used ? ' · not enough charges' : ''}</small></button>`; };
  const v = await ask(item.name, `<p class="small muted">Its charges are spent by casting one of its spells${tr ? ` (${tr.left}/${tr.max} left)` : ''}. Which one?</p><div class="isp-list">${list.map(row).join('')}</div>`,
    [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-isp]'); if (b && !b.disabled) finish(+b.dataset.isp); } });
  if (v == null) return;
  return castDialog(v);
}
async function castDialog(i) {
  if (D.cantCast && (await ask('Can’t cast in this armour', `<p>${esc(D.effects.find((x) => /^Untrained/.test(x)) || 'You’re untrained with the armour you wear: you can’t cast spells.')}</p>`, [{ label: 'Cancel', value: null }, { label: 'Cast anyway (DM says so)', value: 'go' }])) !== 'go') return;
  const s = characterSpells(CL(), LB()).find((x) => x.index === i);
  if (!s) return;
  if (s.itemOff) { toast(cap(s.itemOff), 'warn'); return; }   // its item isn't attuned or equipped
  if (s.level === 0) { await apply(P.castSpell(CL(), LB(), i, {})); remindAfterCast(s.name); return; }
  const left = P.slotsLeft(CL(), D);
  const rows = [];
  // The same spell twice on the sheet (e.g. from your class and your species): its free cast is used first, whichever copy you tapped.
  const all = characterSpells(CL(), LB());
  const sib = !s.free ? all.find((x) => x.index !== i && x.level > 0 && fold(x.name) === fold(s.name) && x.free && !x.free.used) : null;
  if (sib) rows.push({ level: s.level, free: true, tag: 'Free', note: `<span class="sc-note">Free cast (from ${esc(sib.from || 'its source')}) · Uses no spell slot · Once per ${sib.free.reset === 'short' ? 'Short' : 'Long'} Rest</span>`, left: '1/1 left', value: { free: true, index: sib.index } });
  const costTr = s.cost && s.level > 0 ? P.costTracker(D, s.cost) : null;
  const freeFirst = (s.free && !s.free.used) || !!sib || !!(costTr && costTr.left >= (s.cost.n || 1));
  const slots = castsWithSlots(CL(), D, s);
  // What it does at each slot level (upcast dice added), from the same effects the Actions and Spells lists show.
  const baseFx = (() => { try { return ((state.actRows && state.actRows.length ? state.actRows : A.actionRows(CL(), LB(), D)).find((r) => r.spellIndex === i) || {}).effects || []; } catch { return []; } })();
  const fxAt = (lv) => { const fx = A.upcastEffects(s.entry, baseFx, s.level, lv).filter((x) => x.dice); return fx.length ? `<span class="sc-fx${fx.some((x) => x.upcast) ? ' up' : ''}">${fx.map((x) => `${esc(x.dice)} ${x.type === 'heal' ? 'heal' : esc(x.type === 'damage' ? '' : x.type)}`).join(' + ')}</span>` : ''; };
  // A spell your feature casts with its points (Psionic Prowess: 2 Focus Points): that row first.
  if (s.cost && s.level > 0) { const tr = P.costTracker(D, s.cost); rows.unshift({ level: s.level, free: true, tag: `${s.cost.n} ${tr ? tkName(tr).replace(/\s*points?$/i, '') : ''}`.trim() || 'Pts', note: `<span class="sc-note">Spend ${s.cost.n} ${esc(s.cost.label)} · Uses no spell slot</span>`, left: tr ? `${tr.left}/${tr.max} left` : 'no tracker', value: { cost: true }, disabled: !tr || tr.left < s.cost.n }); }
  // A feature casts it with no slot (Zone of Truth for Oath of Zeal), or only as a ritual (Banneret's Comprehend Languages).
  if (s.grant === 'atWill' && s.level > 0) rows.unshift({ level: s.level, free: true, tag: 'Free', note: `<span class="sc-note">Uses no spell slot · from ${esc(s.from || 'a feature')}</span>`, left: '', value: { atWill: true } });
  if (s.grant === 'ritual') rows.push({ level: 0, colour: '#8a8aaa', tag: 'Ritual', note: `<span class="sc-note">Only as a ritual (${esc(s.from || 'a feature')}) · Uses no spell slot · Takes 10 minutes longer</span>`, left: '', value: { ritual: true } });
  // A free cast comes first, picked out: it costs nothing.
  if (s.free) rows.push({ level: s.level, free: true, tag: 'Free', note: `<span class="sc-note">Free cast · Uses no spell slot · ${perRest(s.free)}${s.free.used ? ' (used)' : ''}</span>`, left: `${P.usesLeft(s.free)}/${P.usesMax(s.free)} left`, value: { free: true }, disabled: s.free.used });
  // Cast from its item: at the level the item says (never upcast), and its charge as well when the item names one.
  const chg = spCharge(s), itemLv = s.fixedLevel || s.level, chgNote = chg ? ` · ${chg.n} ${chg.n === 1 ? 'charge' : 'charges'} (${chg.tr ? `${chg.tr.left}/${chg.tr.max} left` : 'tracker gone'})` : '';
  if (s.single) rows.push({ level: itemLv, free: true, tag: P.usesMax(s.single) > 1 ? `${P.usesMax(s.single)}×` : '1×', note: `<span class="sc-note">${slots ? 'Free cast' : `From ${esc(s.from || 'its item')}`} · Uses no spell slot · ${perRest(s.single)}${chgNote}</span>`, left: s.single.used ? 'used' : chg?.low ? 'no charges' : `${P.usesLeft(s.single)}/${P.usesMax(s.single)} left`, value: { single: true }, disabled: P.usesLeft(s.single) < 1 || !!chg?.low });
  else if (s.itemLevels && !s.free && !s.cost && !s.grant && s.level > 0) {
    // Its item lets you choose the level, at that many charges.
    const r = s.itemRule, tr = r?.key && D.trackers.find((t) => t.key === r.key);
    s.itemLevels.forEach((x) => rows.push({ level: x.level, free: true, tag: ordinal(x.level), note: `<span class="sc-note">From ${esc(s.from || 'its item')} · ${x.n} ${x.n === 1 ? 'charge' : 'charges'}${tr ? ` (${tr.left}/${tr.max} left)` : ' · tracker gone'}</span>`, left: tr && tr.left < x.n ? 'not enough' : '', value: { item: true, at: x.level }, disabled: !tr || tr.left < x.n }));
  }
  else if (!slots && !s.free && !s.cost && !s.grant && s.level > 0) rows.push({ level: itemLv, free: true, tag: ordinal(itemLv), note: `<span class="sc-note">From ${esc(s.from || 'its item')} · Uses no spell slot${chgNote || (s.itemRule?.charges === 0 ? ' · No charges' : ' · Tick its charges on Trackers if it uses any')}</span>`, left: chg?.low ? 'no charges' : '', value: { item: true }, disabled: !!chg?.low });
  if (slots) D.slots.forEach((max, k) => {
    const lv = k + 1, n = left.regular[k];
    if (lv < s.level || !max) return;
    rows.push({ level: lv, tag: ordinal(lv), note: freeFirst ? `<span class="sc-note">${costTr && costTr.left >= (s.cost.n || 1) && !(s.free && !s.free.used) && !sib ? `Use ${esc(tkName(costTr))} first (${costTr.left} left)` : 'Use the free cast first'}</span>` : lv === s.level ? '<span class="sc-note">Base level</span>' : `<span class="sc-note up">Upcast <span>(+${lv - s.level} level${lv - s.level > 1 ? 's' : ''})</span></span>`, fx: fxAt(lv), left: `${n}/${max} left`, value: { slot: lv }, disabled: freeFirst || !n });
  });
  if (slots && left.pact && left.pact.level >= s.level) rows.push({ level: left.pact.level, tag: ordinal(left.pact.level), note: `<span class="sc-note">Pact slot${left.pact.level !== s.level ? ` (upcast from ${ordinal(s.level)})` : ''}</span>`, left: `${left.pact.left}/${left.pact.count} left`, value: { pact: true }, disabled: freeFirst || !left.pact.left });
  if (canRitual(CL(), D, s) && !s.single && s.grant !== 'ritual') rows.push({ level: 0, colour: '#8a8aaa', tag: 'Ritual', note: '<span class="sc-note">Uses no spell slot · Takes 10 minutes longer</span>', left: '', value: { ritual: true } });
  if (!rows.length || rows.every((o) => o.disabled)) {
    { const g = spCharge(s); if (g?.low && !(s.single?.used)) { toast(`${esc(s.name)}: not enough ${esc(g.tr ? tkName(g.tr) : 'charges')} (${g.tr ? g.tr.left : 0} left).`, 'warn', 4000, true); return; } }
    if (s.single?.used || s.free?.used) { toast(`${esc(s.name)}: already used. It comes back on a ${s.single?.reset === 'short' || s.free?.reset === 'short' ? 'Short' : 'Long'} Rest.`, 'warn', 4000, true); return; }
  }
  const conc = CL().play?.concentration;
  let warn = s.concentration && conc && conc.spell !== s.name ? `<div class="sc-warn">Casting this ends Concentration on <b>${esc(conc.spell)}</b>.</div>` : '';
  // Cast from an item: its charges (Trackers), never a spell slot.
  if (!slots && !rows.length && s.level > 0 && !s.cost) {
    const it = (CL().inventory || []).find((x) => fold(x.name) === fold(s.from || ''));
    const tr = it?.chargesKey && (CL().trackers || []).find((t) => t.key === it.chargesKey);
    warn += `<div class="sc-hint">Cast from ${esc(it?.name || s.from || 'its item')}, not with a spell slot${tr ? `: use its charges on Trackers (${esc(tr.label)})` : ''}.${s.notes ? ` <span class="muted">${esc(s.notes)}</span>` : ''}</div>`;
  }
  // Cast from an item it can't be upcast: no "at higher levels", and the item's own level in the title.
  const fromIt = !slots && s.level > 0 && s.from && (CL().inventory || []).some((x) => fold(x.name) === fold(s.from));
  const how = await slotChooser(fromIt ? { ...s, _sub: s.itemLevels ? `From ${s.from} · choose the level: each costs its charges` : `${ordinal(s.fixedLevel || s.level)}-level spell · from ${s.from} · can’t be upcast` } : s, rows, fromIt ? '' : s.entry?.fields?.['At Higher Levels'] || '', warn);
  if (!how) return;
  await apply(P.castSpell(CL(), LB(), how.index ?? i, how));
  await wardOnCast(s.name, how);
  remindAfterCast(s.name);
}
/** An Abjuration spell cast with a spell slot: the ward (Arcane Ward) regains twice the slot's level, or, not up yet,
    can be raised now (once a Long Rest). */
async function wardOnCast(name, how) {
  const lv = how?.pact ? (D.pact?.level || 0) : +how?.slot || 0;
  if (!lv || !/abjuration/i.test(LB()?.find?.('spell', name)?.fields?.School || '')) return;
  for (const t of D.trackers.filter((x) => x.type === 'ward' && x.active)) {
    if (t.up) { await apply(P.wardChange(CL(), LB(), t.key, -2 * lv)); toast(`${esc(t.label)} +${2 * lv} HP (${Math.min(t.max, t.left + 2 * lv)}/${t.max})`); continue; }
    if (await ask(t.label, `<p>You cast an Abjuration spell with a spell slot. Raise your ${esc(t.label)} now, at ${t.max} Hit Points? It lasts until you finish a Long Rest, and you can raise it once a Long Rest.</p>`, [{ label: 'Not now', value: false }, { label: 'Raise it', value: true, kind: 'primary' }])) await apply(P.raiseWard(CL(), LB(), t.key));
  }
}
/** After a cast: its "when I cast it" reminders, and what the spell you now concentrate on asks of you each turn. */
async function remindAfterCast(name) {
  // In a battle, a spell without Concentration that asks for something on later turns (Animate Dead's command,
  // Produce Flame's attack) goes on the battle bar until End battle. Concentration spells add theirs already.
  const e = LB()?.find?.('spell', name);
  if (inBattle() && e && !/concentration/i.test(e.fields?.Duration || '')) {
    const have = new Set((CL().reminders || []).filter((r) => fold(r.link || '') === fold(name)).map((r) => fold(r.text)));
    const add = RM.hintsFrom(e.text).filter((h) => h.when === 'turn' && !have.has(fold(h.text)));
    let c = CL(); for (const h of add) c = RM.addReminder(c, { text: h.text, when: 'turn', link: name, until: 'battle' }).character;
    if (add.length) await apply({ character: c, events: [] });
  }
  const rs = RM.remindersAt(CL(), LB(), 'cast', name);
  const conc = CL().play?.concentration?.spell;
  const auto = inBattle() && conc && fold(conc) === fold(name) ? RM.activeReminders(CL(), LB()).filter((r) => r.auto && fold(r.link) === fold(name)) : [];
  remindNow(name, [...rs.map((r) => ({ ...r, link: '' })), ...auto.map((r) => ({ ...r, link: '', text: `${r.when === 'always' ? 'While it lasts' : RM.whenLabel(r.when)}: ${r.text}` }))]);
}

async function hpAdjustDialog() {
  const c = CL(), p = c.play || {}, t = p.tempAdjust || {};
  const v = await ask('Set HP exactly', `
    <label>Current HP <input id="aHp" type="number" inputmode="numeric" value="${P.currentHp(c, D)}" min="0"></label>
    <label>Temporary HP <input id="aTemp" type="number" inputmode="numeric" value="${+p.temp || 0}" min="0"></label>
    <div class="row wrap"><label>Max HP change ± <input id="aMax" type="number" inputmode="numeric" value="${+(c.adjust?.hpMax) || 0}" style="width:90px"></label>
      <label>Ends <select id="aMaxR">${P.HP_MAX_RESETS.map(([k, l]) => `<option value="${k}" ${(c.adjust?.hpMax ? (c.adjust.hpMaxReset || 'never') : 'long') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <p class="small muted" id="aMaxNow"></p>
    <p class="small muted">For this fight (cleared by a Long Rest or End battle):</p>
    <div class="row"><label>AC <input id="aAc" type="number" value="${t.ac || 0}" style="width:80px"></label><label>Speed <input id="aSpd" type="number" value="${t.speed || 0}" style="width:80px"></label><label>Save DC <input id="aDc" type="number" value="${t.saveDc || 0}" style="width:80px"></label></div>
    `,
  [{ label: 'Cancel', value: null }, { label: 'Save', value: true, kind: 'primary' }], {
    onOpen: (body) => {
      const base = D.hpMax - (+(c.adjust?.hpMax) || 0);
      const show = () => { const m = Math.floor(+body.querySelector('#aMax').value || 0); body.querySelector('#aMaxNow').innerHTML = `HP maximum <b>${base}</b>${m ? ` → <b>${Math.max(1, base + m)}</b> until it ends` : ''}.`; };
      body.querySelector('#aMax').addEventListener('input', show); show();
    },
  });
  if (!v) return;
  const hp = +$('#aHp').value, temp = +$('#aTemp').value, ac = +$('#aAc').value, spd = +$('#aSpd').value, dc = +$('#aDc').value;
  const mx = +$('#aMax').value || 0, mr = $('#aMaxR').value;
  // The new maximum first, so current HP can be set up to it.
  let r = (mx !== (+(CL().adjust?.hpMax) || 0) || (mx && mr !== (CL().adjust?.hpMaxReset || 'never'))) ? P.setMaxHpAdjust(CL(), mx, mr).character : CL();
  r = P.setHp(r, LB(), hp).character;
  r = P.setTempHp(r, temp, { replace: true }).character;
  r = P.setTempAdjust(r, 'ac', ac).character;
  r = P.setTempAdjust(r, 'speed', spd).character;
  r = P.setTempAdjust(r, 'saveDc', dc).character;
  await apply({ character: r, events: [] });
}

/** What a Short Rest would bring back, worked out on a copy before you take it. */
const srPreview = () => { try { const ch = (P.shortRest(CL(), LB(), { endConcentration: false }).events.find((e) => e.type === 'rest') || {}).changes || []; return `<p class="small"><b>Comes back:</b> ${ch.length ? ch.map(esc).join(' · ') : '<span class="muted">nothing (no short-rest uses spent)</span>'}</p>`; } catch { return ''; } };
/** What a Long Rest would bring back, worked out by the rest itself on a copy (nothing is changed). */
const lrPreview = () => { try { const ev = P.longRest(CL(), LB(), { endConcentration: false }).events[0] || {}; if (ev.type === 'blocked') return `<p class="small warn-t"><b>No benefit:</b> ${esc(ev.reason)}.</p>`; const ch = (ev.changes || []); return `<div class="rest-pv lr">${ico('fa:moon')}<div><b>Comes back:</b> ${ch.length ? ch.map((x) => esc(x.replace(/:\s*charges back to/i, ' back to'))).join(' · ') : '<span class="muted">nothing: you are already rested</span>'}</div></div>`; } catch { return ''; } };
const restRemHtml = (kind) => { const rs = RM.remindersAt(CL(), LB(), kind); return rs.length ? `<div class="rem-rest"><b>🔔 Reminders</b><ul>${rs.map((r) => `<li>${r.link ? `<b>${esc(r.link)}:</b> ` : ''}${esc(r.text)}</li>`).join('')}</ul></div>` : ''; };
/** Short and Long Rest notes in one place (Menu → Rest notes): shown in the Short Rest and Long Rest pop-ups. */
async function restNotesDialog() {
  const rn = CL().restNotes || {};
  const v = await ask('Rest notes', `<p class="small muted">Shown in the Short Rest and Long Rest pop-ups, so you don't forget them.</p>
    <label>${ico('fa:hourglass-half')} Short Rest <textarea id="rnShort" rows="3" placeholder="e.g. Recharge the Cittern, update the Portent dice">${esc(rn.short || '')}</textarea></label>
    <label>${ico('fa:moon')} Long Rest <textarea id="rnLong" rows="3" placeholder="e.g. New Portent rolls, swap prepared spells">${esc(rn.long || '')}</textarea></label>`,
  [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], { onOpen: (b) => b.querySelector('#rnShort')?.focus() });
  if (v !== 'ok') return;
  const next = JSON.parse(JSON.stringify(CL()));
  next.restNotes = { ...(next.restNotes || {}), short: ($('#rnShort')?.value ?? rn.short ?? '').trim(), long: ($('#rnLong')?.value ?? rn.long ?? '').trim() };
  await apply({ character: next, events: [] });
  toast('Rest notes saved');
}
const restNotesField = (kind) => `<details class="qs-fold"${(CL().restNotes || {})[kind] ? ' open' : ''}><summary><span class="grow">${kind === 'short' ? 'Short' : 'Long'} rest notes</span></summary><textarea data-act="notes" data-field="${kind}" rows="3" aria-label="${kind === 'short' ? 'Short' : 'Long'} rest notes" placeholder="Reminders shown when you finish this rest">${esc((CL().restNotes || {})[kind] || '')}</textarea></details>`;
async function shortRestDialog() {
  await Store.snapshot(CL(), 'Before Short Rest');
  const body = () => {
    const hd = P.hitDiceLeft(CL(), derive(CL(), LB())), dd = derive(CL(), LB());
    return `<p>HP <b>${P.currentHp(CL(), dd)}</b> / ${dd.hpMax}. Spend Hit Dice to heal (roll + CON ${sign(dd.mods.CON)} each).</p>
      <div class="choice">${Object.entries(hd).map(([die, h]) => `<button type="button" data-hd="${die}" ${h.left ? '' : 'disabled'}><span>Roll a d${die}</span><span class="muted">${h.left} of ${h.total} left</span></button>`).join('')}</div>
      ${CL().play?.concentration ? `<label class="row"><input type="checkbox" id="srConc"> Stop concentrating on ${esc(CL().play.concentration.spell)}</label>` : ''}${srPreview()}${restRemHtml('short')}${restNotesField('short')}`;
  };
  const v = await ask('Short Rest', body(), [{ label: 'Cancel', value: false }, { label: 'Finish Short Rest', value: true, kind: 'primary' }], {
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
  { const sr = P.shortRest(CL(), LB(), { endConcentration: endConc }); await apply(sr); const dr = sr.events.find((e) => e.type === 'diceRoll'); if (dr) await diceRecordDialog(dr.rolls); }
}

async function setLand(t) {
  const next = JSON.parse(JSON.stringify(CL()));
  next.play = { ...(next.play || {}), landType: t };
  await apply({ character: next, events: [] });
  toast(`Circle Spells: ${cap1(t)} land`);
}
/** Maximums an update changed, waiting for this Long Rest. */
function heldRestHtml() {
  const h = CL().play?.held; if (!h) return '';
  const out = [];
  if (h.hpMax) out.push(`Max HP ${h.hpMax.old} → ${h.hpMax.new}`);
  if (h.pact) out.push(`Pact slots ${h.pact.old} → ${h.pact.new}`);
  for (const [k, v] of Object.entries(h.slots || {})) out.push(`Level ${k} slots ${v.old} → ${v.new}`);
  for (const [k, v] of Object.entries(h.trackers || {})) out.push(`${esc((D.trackers || []).find((t) => t.key === k)?.label || k)} ${v.old} → ${v.new}`);
  for (const [k, v] of Object.entries(h.hitDice || {})) out.push(`Hit dice (${k}) ${v.old} → ${v.new}`);
  return out.length ? `<p class="small"><b>Updates that apply now:</b> ${out.join(', ')}</p>` : '';
}

async function longRestDialog() {
  const conc = CL().play?.concentration;
  const land = needsLand(CL(), LB()) ? `<label>Circle of the Land: land for today's Circle Spells <select id="lrLand">${LAND_TYPES.map((t) => `<option value="${t}" ${CL().play?.landType === t ? 'selected' : ''}>${cap1(t)}</option>`).join('')}</select></label>` : '';
  const v = await ask('Long Rest', `<p class="small muted">${ico('fa:moon')} A Long Rest restores everything: HP, every spell slot, every hit die, and anything that comes back on a Short <i>or</i> Long Rest; it also removes one level of Exhaustion.</p>${lrPreview()}${conc ? `<label class="row"><input type="checkbox" id="lrConc" checked> Stop concentrating on ${esc(conc.spell)}</label>` : ''}${land}${heldRestHtml()}${restRemHtml('long')}${restNotesField('long')}`,
    [{ label: 'Cancel', value: false }, { label: 'Take Long Rest', value: true, kind: 'primary' }]);
  if (!v) return;
  const endConc = conc ? !!$('#lrConc')?.checked : true;
  const landPick = $('#lrLand')?.value;
  const res = P.longRest(CL(), LB(), { endConcentration: endConc });
  await apply(res, { snapshot: 'Before Long Rest' });
  const rr = res.events.find((e) => e.type === 'regainRoll');
  if (rr) await dawnRollDialog(rr.rolls);
  const dr = res.events.find((e) => e.type === 'diceRoll');
  if (dr) await diceRecordDialog(dr.rolls);
  setTimeout(() => backupReminder('rest'), 600);
  if (landPick && landPick !== CL().play?.landType) await setLand(landPick);
}

/** Items whose charges come back by a roll at dawn ("regains 1d4 expended charges"): roll here, or type your own roll. */
async function dawnRollDialog(rolls) {

  const row = (r, i) => `<div class="dawn-row"><span class="grow"><b>${esc(r.label)}</b><br><span class="small muted">${ico('fa:sun')} regains ${esc(r.dice)}${r.when && r.when !== 'dawn' ? ` at ${esc(r.when)}` : ''} · ${r.max - r.used}/${r.max} now</span></span>
    <input type="number" inputmode="numeric" class="num" min="0" placeholder="Your roll" data-rg="${i}" aria-label="Your roll for ${esc(r.label)}" style="width:92px"><button type="button" class="sm" data-reroll="${i}" title="Let the sheet roll ${esc(r.dice)}">${ico('fa:dice')} Roll for me</button></div>`;
  const v = await ask('Charges back', `<p class="small muted">These items get back a roll's worth of charges (at dawn, dusk or midday, given back here on a Long Rest), not all of them. Type what you rolled at the table, or tap <b>Roll for me</b>. Up to what's been used comes back.</p>${rolls.map(row).join('')}`,
    [{ label: 'Skip', value: false }, { label: 'Add charges', value: true, kind: 'primary' }], {
      onBody: (ev) => { const b = ev.target.closest('[data-reroll]'); if (!b) return; const i = +b.dataset.reroll, inp = b.parentElement.querySelector('[data-rg]'); const r = rollExpr(rolls[i].dice); inp.value = r?.total ?? ''; b.innerHTML = `${ico('fa:dice')} Rolled ${r?.total ?? '?'} (${esc(rolls[i].dice)})`; },
    });
  if (!v) return;
  const got = rolls.map((r, i) => Math.max(0, Math.min(r.used, Math.floor(+($(`[data-rg="${i}"]`)?.value || 0)))));
  if (!got.some(Boolean)) return toast('No charges added: nothing typed or rolled', 'warn');
  let c = CL();
  for (let i = 0; i < rolls.length; i++) if (got[i]) c = P.useTracker(c, LB(), rolls[i].key, -got[i]).character;
  await apply({ character: c, events: [] });
  toast(rolls.map((r, i) => `${r.label} +${got[i]}`).join(' · '));
}

/** Dice to roll and record (Portent: two d20s after a Long Rest): type them as rolled at the table, or Roll for me. */
async function diceRecordDialog(list) {
  const row = (r, i) => `<div class="dawn-row"><span class="grow"><b>${esc(r.label)}</b><br><span class="small muted">${r.n}${esc(r.die)}, each used once</span></span>
    <span class="row">${Array.from({ length: r.n }, (_, k) => `<input type="number" inputmode="numeric" class="num" min="1" max="${esc(r.die.slice(1))}" data-dr="${i}" data-k="${k}" aria-label="${esc(r.label)} roll ${k + 1}" style="width:64px">`).join('')}<button type="button" class="sm" data-droll="${i}">${ico('fa:dice')} Roll for me</button></span></div>`;
  const v = await ask(list.length > 1 ? 'Record your rolls' : `${list[0].label}: record your rolls`, `<p class="small muted">Type what you rolled at the table, or tap <b>Roll for me</b>.</p>${list.map(row).join('')}`,
    [{ label: 'Later', value: false }, { label: 'Record', value: true, kind: 'primary' }], {
      onBody: (ev) => { const b = ev.target.closest('[data-droll]'); if (!b) return; const i = +b.dataset.droll; document.querySelectorAll(`[data-dr="${i}"]`).forEach((inp) => { inp.value = rollExpr('1' + list[i].die)?.total ?? ''; }); },
    });
  if (!v) return;
  let c = CL(), n = 0;
  list.forEach((r, i) => {
    const vals = [...document.querySelectorAll(`[data-dr="${i}"]`)].map((x) => Math.floor(+x.value)).filter((x) => x >= 1 && x <= +r.die.slice(1));
    if (vals.length === r.n) { c = P.recordDice(c, r.key, vals).character; n++; }
  });
  if (!n) return toast('Nothing recorded: type each roll, or tap Roll for me', 'warn');
  await apply({ character: c, events: [] });
  toast(list.map((r) => r.label).join(', ') + ': recorded');
}
/** The ward takes damage (yours comes off it by itself: this is for a creature it protects, Projected Ward) or regains
    Hit Points: an amount, or a spell slot spent for twice its level (a Bonus Action). */
async function wardDialog(key, how) {
  const t = D.trackers.find((x) => x.key === key); if (!t) return;
  const left = P.slotsLeft(CL(), D).regular;
  const slotBtns = how === 'heal' ? left.map((n, i) => n ? `<button type="button" class="sm" data-wslot="${i + 1}">Spend a level ${i + 1} slot (+${2 * (i + 1)})</button>` : '').join('') : '';
  const v = await ask(`${t.label}: ${how === 'hit' ? 'damage' : 'regain Hit Points'}`, `<p class="small muted">${how === 'hit' ? 'Damage you take comes off the ward by itself. Use this for damage it takes for someone else (Projected Ward): what’s left over is theirs.' : 'An Abjuration spell cast with a slot gives back twice the slot’s level by itself. Here: any amount, or spend a slot as a Bonus Action.'}</p>
    <label>${how === 'hit' ? 'Damage' : 'Hit Points back'} <input id="wdN" type="number" inputmode="numeric" min="0" class="num" style="width:90px"></label>${slotBtns ? `<div class="row wrap" style="margin-top:8px">${slotBtns}</div>` : ''}`,
    [{ label: 'Cancel', value: null }, { label: how === 'hit' ? 'Take it' : 'Regain', value: 'n', kind: 'primary' }], {
      onBody: (ev, finish) => { const b = ev.target.closest('[data-wslot]'); if (b) finish('slot:' + b.dataset.wslot); },
    });
  if (!v) return;
  if (v.startsWith('slot:')) {
    const lv = +v.slice(5), c1 = P.setSlotsUsed(CL(), LB(), lv, (+(CL().play?.slotsUsed || {})[lv] || 0) + 1).character;
    await apply(P.wardChange(c1, LB(), key, -2 * lv));
    return toast(`${esc(t.label)} +${2 * lv} (level ${lv} slot spent)`);
  }
  const n = Math.floor(+$('#wdN')?.value || 0); if (!n) return;
  const over = how === 'hit' ? Math.max(0, n - t.left) : 0;
  await apply(P.wardChange(CL(), LB(), key, how === 'hit' ? n : -n));
  if (over) toast(`${esc(t.label)} is at 0: ${over} damage goes through to them`, 'warn', 6000);
}

/** Other classes' spell lists a class's features open up (Magical Secrets and the like). */
/** A class's spell list for this character: a Sojourner's spirits add their expanded spells. */
const classList = (lib, cls, maxL = 9) => classSpellList(lib, cls, maxL, fold(cls) === fold(SPIRIT_CLASS) ? spiritListSpells(CL(), lib) : []);
function extraSpellLists(cls) {
  const k = D.classes.find((x) => x.cls === cls);
  if (!k) return [];
  const feats = [...featuresUpTo(resolve(CL(), LB(), 'class', cls).entry, k.level), ...(k.subclass ? featuresUpTo(resolve(CL(), LB(), 'subclass', k.subclass).entry, k.level) : [])];
  const out = [];
  for (const f of feats) {
    const m = /from the ((?:[A-Z][a-z]+,?\s+)+(?:and|or)\s+[A-Z][a-z]+) spell lists/.exec(f.text || '');
    if (m) out.push(...m[1].split(/,?\s+(?:and|or)\s+|,\s*/).map((x) => x.trim()).filter((x) => LB().find('class', x)));
  }
  return out;
}

/** + Add spell on the Spells tab: a class's spells, within what it can prepare; or a spell from somewhere else. */
/** Choose a Mystic Arcanum spell: one of each level it gives, from its class's list, cast once per Long Rest without a slot. */
async function arcanumDialog(a) {
  const lib = LB(), have = new Set((CL().spells || []).map((x) => fold(x.name)));
  const all = classList(lib, a.list, 9).filter((e) => a.open.includes(P.spellLevel(e)) && !have.has(fold(e.name)));
  const html = a.open.map((lv) => {
    const xs = all.filter((e) => P.spellLevel(e) === lv).sort(bookSort);
    return `<p class="small"><b>Level ${lv}</b></p><div class="choice">${xs.map((e) => `<button type="button" data-arcpick="${esc(e.id)}"><span><b>${esc(e.name)}</b></span><span class="muted small">${esc(spellGist(e))}</span></button>`).join('') || '<p class="muted small">None in your database.</p>'}</div>`;
  }).join('');
  const id = await ask(a.feature, `<p class="small muted">One ${esc(a.list)} spell of each level. You cast it once without a spell slot, and regain that when you finish a Long Rest. When you gain a ${esc(a.cls)} level, you can replace one: remove it, then choose again here.</p>${html}`,
    [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-arcpick]'); if (b) finish(b.dataset.arcpick); } });
  const e = id && lib.byId(id);
  if (!e) return;
  const lv = P.spellLevel(e);
  await apply(editSpells((sp) => sp.push({ name: e.name, from: a.cls, prepared: true, always: true, arcanum: lv, single: { reset: 'long', used: false } })));
  toast(`${esc(e.name)} is your level ${lv} arcanum: once per Long Rest`, '', 4000, true);
}

async function addSpellDialog() {
  const list = characterSpells(CL(), LB()), limits = prepLimits(D);
  const rows = D.casting.map((x) => {
    const l = limits[x.cls] || {}, n = prepCounts(list, x.cls);
    const need = { cantrips: l.cantrips != null ? Math.max(0, l.cantrips - n.cantrips) : 0, prepared: l.prepared != null ? Math.max(0, l.prepared - n.prepared) : 0 };
    return { x, need, l, n };
  }).filter((r) => r.l.cantrips != null || r.l.prepared != null);   // a species or feat's spells are set by the trait, not picked here
  // Mystic Arcanum: one spell of each level it has reached, chosen here (not a prepared spell, and never cast with a slot).
  const arc = arcanumLevels(CL(), LB()).map((a) => ({ ...a, open: a.levels.filter((lv) => !(CL().spells || []).some((x) => x.arcanum === lv && fold(x.from || '') === fold(a.cls))) }));
  const v = await ask('Add spell', `<div class="choice">${rows.map((r, i) => `<button type="button" data-i="${i}"><span><b>${esc(r.x.cls)}</b></span><span class="muted small">${r.l.cantrips != null ? `cantrips ${r.n.cantrips}/${r.l.cantrips}` : ''}${r.l.prepared != null ? ` · prepared ${r.n.prepared}/${r.l.prepared}` : ''}${r.need.cantrips + r.need.prepared ? (r.l.cantrips != null && !r.need.cantrips ? ' · cantrips full' : r.l.prepared != null && !r.need.prepared ? ' · prepared full' : '') : ' · full: tap to swap one'}</span></button>`).join('')}
    ${arc.map((a, i) => `<button type="button" data-arc="${i}"${a.open.length ? '' : ' disabled'}><span><b>${esc(a.feature)}</b></span><span class="muted small">${a.open.length ? `level ${a.open.join(', ')} ${esc(a.list)} spell${a.open.length > 1 ? 's' : ''} to choose` : 'all chosen'} · once per Long Rest each</span></button>`).join('')}
    <button type="button" data-other><span><b>From something else</b></span><span class="muted small">a feat, an item, or your DM said so</span></button></div>
    <p class="small muted">A class that's full: tap it to see its whole list, then ⇄ on a spell to swap it in for one of yours.</p>`,
  [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-i],[data-other],[data-arc]'); if (b && !b.disabled) finish(b.dataset.arc != null ? 'arc' + b.dataset.arc : b.dataset.i ?? 'other'); } });
  if (v === null || v === undefined) return;
  if (v === 'other') return addOtherSpellDialog();
  if (/^arc/.test(v)) return arcanumDialog(arc[+v.slice(3)]);
  const r = rows[+v];
  // Full, or full on one side (prepared full, a cantrip free): the whole list, to add where there's room and swap where not.
  if ((r.l.cantrips != null && !r.need.cantrips) || (r.l.prepared != null && !r.need.prepared)) return classBrowseDialog(r.x.cls);
  const names = await classSpellPicker({ cls: r.x.cls, title: `Add ${r.x.cls} spells`, need: r.need });
  if (!Array.isArray(names) || !names.length) return;
  await apply(editSpells((sp) => { for (const n of names) sp.push({ name: n, from: r.x.cls, prepared: true, always: false }); }));
  toast(`Added ${names.map(esc).join(', ')}`, '', 4000, true);
}

async function addOtherSpellDialog(opts = {}) {
  const c = CL();
  const classes = opts.cls ? [opts.cls] : D.casting.map((x) => x.cls);
  const maxLvl = maxSpellLevel(D);
  const have = new Set((c.spells || []).map((s) => fold(s.name)));
  // Features such as Magical Secrets open other classes' lists: "from the Bard, Cleric, Druid, and Wizard spell lists".
  const lists = [...new Set(classes.flatMap((k) => [k, ...extraSpellLists(k)]))];
  let pool = 'all', q = '';
  const sel = { lv: null, f: new Set() };
  const list = () => {
    let src = pool === 'all' ? LB().all('spell') : [...new Map(lists.flatMap((k) => classList(LB(), k, maxLvl).map((e) => [e.id, e]))).values()];
    if (q) src = src.filter((e) => fold(e.name).includes(fold(q)));
    if (sel.lv != null) src = src.filter((e) => P.spellLevel(e) === sel.lv);
    src = filterSpells(src, sel.f);
    // The character keeps a spell by name, so the same name from two books is listed once.
    src = [...new Map(src.map((e) => [fold(e.name), e])).values()];
    src = src.sort((a, b) => P.spellLevel(a) - P.spellLevel(b) || bookSort(a, b)).slice(0, 120);
    return src.map((e) => `<div class="opt-row add-sp${have.has(fold(e.name)) ? ' have' : ''}${!have.has(fold(e.name)) && !allowed(e) ? ' offbook' : ''}"><button type="button" class="sm" data-add="${esc(e.id)}" ${have.has(fold(e.name)) ? 'disabled' : ''}${!have.has(fold(e.name)) && !allowed(e) ? ` data-offbook="${esc(e.source || 'no book')}"` : ''}>${have.has(fold(e.name)) ? 'Have' : 'Add'}</button>${spellPickRow(e).replace(/^<div class="opt-row"><input[^>]*>/, '').replace(/<\/div>$/, '')}</div>`).join('') || '<p class="muted">No matches.</p>';
  };
  const fromSel = `<label>Where it comes from <input id="asFrom" placeholder="e.g. Fey Touched, Wand of Web, DM gift"></label><label class="row small"><input type="checkbox" id="asOnce"> Once per Long Rest only (an item's or feat's single use, not with spell slots)</label>`;
  await ask(opts.title || 'Add spell', `${opts.intro || ''}${fromSel}<input id="asQ" type="search" placeholder="Search spells" aria-label="Search spells">
    <label class="row small"><input type="checkbox" id="asAll" checked> Show every spell, not just ${esc(lists.join(' / ') || 'class')} spells up to level ${maxLvl}</label>
    <div id="asBar" class="sf-bar">${finderBarHtml([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], sel)}</div>
    <div id="asList" class="choice">${list()}</div>`, [{ label: 'Done', value: true, kind: 'primary' }], {
    onOpen: (body) => {
      body.addEventListener('click', (ev) => { if (finderClick(ev, sel)) { body.querySelector('#asBar').innerHTML = finderBarHtml([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], sel); body.querySelector('#asList').innerHTML = list(); } });
      body.querySelector('#asQ').addEventListener('input', (e) => { q = e.target.value; body.querySelector('#asList').innerHTML = list(); });
      body.querySelector('#asAll').addEventListener('change', (e) => { pool = e.target.checked ? 'all' : 'class'; body.querySelector('#asList').innerHTML = list(); });
    },
    onBody: async (ev, finish) => {
      const b = ev.target.closest('[data-add]');
      if (!b) return;
      const e = LB().byId(b.dataset.add);
      const from = ($('#asFrom')?.value || '').trim() || 'Other';
      const once = !!$('#asOnce')?.checked;
      await apply(editSpells((sp) => sp.push({ name: e.name, from, prepared: true, always: true, ...(once ? { single: { reset: 'long', used: false }, origin: 'item' } : {}), ...(opts.levelIndex !== undefined ? { levelIndex: opts.levelIndex } : {}) })));
      have.add(fold(e.name));
      b.disabled = true;
      toast(`Added ${e.name}`);
    },
  });
}

/* Appearance, as the old sheet's Options: font size 75–150 %, dark or light, normal or high contrast. Kept on this device. */
const fontPct = () => Math.round((+document.documentElement.style.zoom || 1) * 100);
const appearanceLabel = (k) => k === 'theme' ? (document.documentElement.dataset.theme === 'light' ? '☀ Light' : '🌙 Dark') : (document.documentElement.dataset.contrast === 'high' ? '◑ High contrast' : '◑ Normal');
function setAppearance(what) {
  const r = document.documentElement, put = (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } };
  if (what === 'theme') { r.dataset.theme = r.dataset.theme === 'light' ? 'dark' : 'light'; put('elarun.sheet.theme', r.dataset.theme); }
  if (what === 'contrast') { if (r.dataset.contrast === 'high') delete r.dataset.contrast; else r.dataset.contrast = 'high'; put('elarun.sheet.contrast', r.dataset.contrast || 'normal'); }
  if (what === 'font+' || what === 'font-') {
    const f = Math.max(75, Math.min(150, fontPct() + (what === 'font+' ? 5 : -5)));
    setTimeout(() => { const b = document.getElementById('apBase'); if (b) b.textContent = fontPct() + '%'; document.querySelectorAll('#apAreaSize [data-areasize]').forEach((x) => { const e = x.querySelector('.as-eff'); if (e) { e.textContent = Math.round(+x.dataset.areasize.split(':')[1] * fontPct() / 100) + '%'; e.hidden = fontPct() === 100; } }); }, 0);
    r.style.zoom = f === 100 ? '' : String(f / 100); put('elarun.sheet.font', String(f)); zoomVars();
  }
  // Spacing: 'sp' rows (up and down), 'sh' columns (side to side), each kept on its own.
  if (/^s[ph].*@/.test(what)) {   // one page's own spacing: 'sp+@spells', 'sh:1.25@actions', 'sp=@spells' (back to all pages')
    const [w, pg] = what.split('@'), ax = w.slice(0, 2), m = pageSp(); m[pg] = { ...(m[pg] || {}) };
    if (w === ax + '=') delete m[pg][ax];
    else { const cur = spacing(ax, pg); m[pg][ax] = Math.round(Math.max(0.25, Math.min(2.5, w === ax + '+' ? cur + 0.25 : w === ax + '-' ? cur - 0.25 : +w.slice(3))) * 100) / 100; }
    if (!Object.keys(m[pg]).length) delete m[pg];
    lsSet('pageSpacing', m); applyPageSpacing(); return;
  }
  if (what.startsWith('sp') || what.startsWith('sh')) { const ax = what.slice(0, 2), cur = spacing(ax); const v = Math.round(Math.max(0.25, Math.min(2.5, what === ax + '+' ? cur + 0.25 : what === ax + '-' ? cur - 0.25 : +what.slice(3))) * 100) / 100; r.style.setProperty(ax === 'sp' ? '--sp' : '--sph', v); put(ax === 'sp' ? 'elarun.sheet.density' : 'elarun.sheet.hspacing', String(v)); }
  if (what.startsWith('detail:')) { put('elarun.sheet.detail', what.slice(7)); state.side = null; if (state.char && state.lib) render(); }
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = getComputedStyle(r).getPropertyValue('--panel').trim() || '#0f1117';
}

/* Spacing control (Menu, and the Actions/Spells tools): a slider and −/+, applied as you move it. */
/** Spacing: all pages' (on the root), or one page's own when it has one (Menu → Text and spacing, or a page's View). */
const pageSp = () => lsGet('pageSpacing', {});
const spacing = (ax = 'sp', pg = null) => { const o = pg ? pageSp()[pg]?.[ax] : null; return o != null ? o : (+(getComputedStyle(document.documentElement).getPropertyValue(ax === 'sp' ? '--sp' : '--sph') || 1) || 1); };
/** Each page's own spacing as CSS on its column. */
function applyPageSpacing() {
  let el = document.getElementById('pageSpStyle'); if (!el) { el = document.createElement('style'); el.id = 'pageSpStyle'; document.head.appendChild(el); }
  el.textContent = Object.entries(pageSp()).map(([pg, o]) => {
    const v = `${o.sp != null ? `--sp:${o.sp};` : ''}${o.sh != null ? `--sph:${o.sh};` : ''}`;
    const sel = pg === 'stats' ? `.col.c-stats, body[data-tab="stats"] .c-main` : pg === 'trackers' ? `.col.c-trackers, body[data-tab="trackers"] .c-main` : `body[data-tab="${pg}"] .c-main`;
    return v ? `${sel}{${v}}` : '';
  }).join('\n');
}
/** How Actions and Spells list their rows: full, compact (one line, numbers boxed) or names (just the names; tap for the rest). */
const LIST_VIEWS = [['full', 'Full'], ['compact', 'Compact'], ['names', 'Names']];
const listView = (pg) => lsGet('listView', {})[pg] || 'full';
const viewTop = (pg) => `<div class="tbm-top"><b>View · ${pg === 'act' ? 'Actions' : 'Spells'}</b><button type="button" class="primary tbm-done" data-act="viewDone">Done</button></div><p class="tbm-h">List</p><div class="seg lv-seg">${LIST_VIEWS.map(([k, l]) => `<button type="button" data-act="listView" data-pg="${pg}" data-v="${k}" aria-pressed="${listView(pg) === k}">${l}</button>`).join('')}</div><p class="small muted lv-help">Full: everything. Compact: one line each, the numbers boxed. Names: just the names; tap one for the rest.</p>`;
const SP_PAGES = () => [...TABS.map(([k, l]) => [k, l])];
const spacingLabel = (v) => v <= 0.5 ? 'Tight' : v < 1 ? 'Compact' : v === 1 ? 'Normal' : v <= 1.5 ? 'Roomy' : 'Very roomy';
const spacingRow = (ax, pg = null) => { const v = spacing(ax, pg), rows = ax === 'sp', at = pg ? '@' + pg : ''; return `<div class="sp-ctl"><span class="sp-t" title="${rows ? 'Up and down: row height and the gaps between rows' : 'Side to side: the gaps between columns and the padding at the sides'}">${rows ? '⇕ Rows' : '⇔ Columns'}</span><button type="button" data-ap="${ax}-${at}" aria-label="${rows ? 'Rows' : 'Columns'} tighter">−</button><input type="range" class="sp-range" data-ax="${ax}" data-pg="${pg || ''}" min="0.25" max="2.5" step="0.25" value="${v}" aria-label="${rows ? 'Spacing between rows' : 'Spacing between columns'}"><button type="button" data-ap="${ax}+${at}" aria-label="${rows ? 'Rows' : 'Columns'} roomier">+</button><span class="sp-v" data-ax="${ax}" data-pg="${pg || ''}">${spacingLabel(v)}</span></div>`; };
const spacingHtml = (pg = null) => !pg ? `<div class="sp-two">${spacingRow('sp')}${spacingRow('sh')}</div>`
  : `${pageSpHtml(pg).replace('>Only on ', '>Spacing on ')}<p class="small muted">Every page at once: Menu → Layout → Spacing.</p>`;
const pageSpHtml = (pg) => { const o = pageSp()[pg] || {}, name = (SP_PAGES().find(([k]) => k === pg) || [pg, pg])[1];
  return `<div class="pg-sp" data-pgsp="${pg}"><p class="tbm-h">Only on ${esc(name)}${o.sp != null || o.sh != null ? ` <button type="button" class="sm ghost pg-sp-reset" data-ap="sp=@${pg}" data-ap2="sh=@${pg}">Same as every page</button>` : ''}</p><div class="sp-two">${spacingRow('sp', pg)}${spacingRow('sh', pg)}</div></div>`; };
/** Row look, on Actions and Spells: how damage shows, and how big the details line under a name is. */
/** How damage types show on a page ('act' Actions, 'sp' Spells): the icon on or off, and the words in full, short, none or
 * Auto (full; on a phone, spells show none). Before v131 one setting (dmgShow) did both pages: it's the starting point. */
const dtLook = (pg) => { const old = { auto: ['on', 'auto'], both: ['on', 'full'], icon: ['on', 'none'], name: ['off', 'full'] }[lsGet('dmgShow', 'auto')] || ['on', 'auto'];
  const icon = lsGet(`dtIcon.${pg}`, old[0]) !== 'off'; let text = lsGet(`dtText.${pg}`, old[1]); if (!icon && text === 'none') text = 'short';   // never nothing at all
  return { icon, text }; };
const dtLookHtml = (pg, label) => { const d = dtLook(pg), ic = lsGet(`dtIcon.${pg}`, d.icon ? 'on' : 'off'), tx = lsGet(`dtText.${pg}`, d.text);
  return `<p class="tbm-h">${label}</p><div class="seg">${[['on', 'Icon'], ['off', 'No icon']].map(([k, l]) => `<button type="button" data-act="rowLook" data-k="dtIcon.${pg}" data-v="${k}" aria-pressed="${ic === k}">${l}</button>`).join('')}</div>
    <div class="seg">${[['auto', 'Auto'], ['full', 'Bludgeoning'], ['short', esc(dtShort('bludgeoning'))], ['none', 'No words']].map(([k, l]) => `<button type="button" data-act="rowLook" data-k="dtText.${pg}" data-v="${k}" aria-pressed="${tx === k}" title="${k === 'auto' ? 'The full name; on a phone, spells show the icon only' : k === 'short' ? 'Short forms: change them below' : ''}">${l}</button>`).join('')}</div>`; };
const metaSize = (pg) => lsGet(`metaSize.${pg}`, lsGet('metaSize', 'm'));
const rowLookHtml = (pages = ['act', 'sp']) => { const one = pages.length === 1 ? pages[0] : null, ms = metaSize(one || 'act');
  return `<div class="row-look">${pages.map((pg) => dtLookHtml(pg, pages.length > 1 ? `Damage types on ${pg === 'act' ? 'Actions' : 'Spells'}` : 'Damage types')).join('')}<button type="button" class="sm" data-act="dtAbbrEdit">Short forms…</button>
    <p class="tbm-h">Details text</p><div class="seg">${[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']].map(([k, l]) => `<button type="button" data-act="rowLook" data-k="${one ? `metaSize.${one}` : 'metaSize'}" data-v="${k}" aria-pressed="${ms === k}">${l}</button>`).join('')}</div>
    ${one === 'sp' ? '' : `<p class="tbm-h">A / BA / R on a spell (phone and tablet)</p><div class="seg">${[['icon', 'Under the icon'], ['btn', 'Under its cast button']].map(([k, l]) => `<button type="button" data-act="rowLook" data-k="ecoPos" data-v="${k}" aria-pressed="${ecoPos() === k}">${l}</button>`).join('')}</div>`}</div>`; };
/** Where a spell row's A / BA / R box sits on a phone or tablet: under the row's icon, beside the cast button (one line less), or under the cast button. */
const ecoPos = () => lsGet('ecoPos', 'icon');   // Actions only: the Spells page has no row icon
function syncSpacingUi() { document.querySelectorAll('.sp-range').forEach((x) => { x.value = spacing(x.dataset.ax, x.dataset.pg || null); }); document.querySelectorAll('.sp-v').forEach((x) => { x.textContent = spacingLabel(spacing(x.dataset.ax, x.dataset.pg || null)); });
  document.querySelectorAll('.pg-sp[data-pgsp]').forEach((b) => { const pg = b.dataset.pgsp, o = pageSp()[pg] || {}, has = o.sp != null || o.sh != null, h = b.querySelector('.tbm-h'); if (h && !!h.querySelector('.pg-sp-reset') !== has) b.outerHTML = b.closest('.tb-menu') ? pageSpHtml(pg).replace('>Only on ', '>Spacing on ') : pageSpHtml(pg); }); }
/** Reset look: sizes, spacing, colours, icons and layout as they came (theme, rolling and pop-up choices kept). */
async function lookReset() {
  const ok = await ask('Reset look?', '<p>Text sizes, spacing, battle box colours and position, bottom buttons (size, icons, where they go), numbers bar style, box style and how details open go back to how they came.</p><p class="small muted">Your theme, contrast, rolling and pop-up choices stay. The page reloads.</p>', [{ label: 'Cancel', value: null }, { label: 'Reset look', value: 'go', kind: 'primary' }]);
  if (ok !== 'go') return;
  for (const k of ['font', 'density', 'hspacing', 'detail', 'areaSize', 'tabIcons', 'tabSize', 'tabShow', 'tabZoom', 'tabPlace', 'pageSpacing', 'listView', 'vtInline', 'vtFlow', 'dockColours', 'boxColours', 'levelHeadCols', 'barIcons', 'iconColours', 'dockNudge', 'dockPos', 'dockFold', 'ovStyle', 'lookOpen']) { try { localStorage.removeItem('elarun.sheet.' + k); } catch { /* blocked */ } }
  location.reload();
}
async function deletePickDialog() {
  const v = await ask('Delete a character', `<p>Pick the character to delete. You'll be asked again before anything goes.</p><div class="choice">${state.chars.map((c) => `<button type="button" data-del="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`, [{ label: 'Cancel', value: null }],
    { onBody: (ev, finish) => { const d = ev.target.closest('[data-del]'); if (d) finish(d.dataset.del); } });
  if (v) return deleteCharacterDialog(v);
}
/** The single-file sheet keeps itself up to date from GitHub (tools/boot.js): which copy is running, check now, or use the file's own copy. */
async function sheetVersionDialog() {
  const b = window.__elarunBoot; if (!b) return;
  const line = b.fromUpdate ? `Running <b>v${b.build}</b>, updated from GitHub (your file is v${b.fileBuild}).` : `Running <b>v${b.build}</b>, the copy inside your file.`;
  const v = await ask('Sheet version', `<p>${line}</p><p class="small muted">When you're online the sheet looks for a newer version on GitHub and uses it the next time it opens. Your characters stay on this device whichever version runs. If a new version ever fails to start, the copy inside your file opens instead.</p>${b.pinned ? '<p class="small"><b>Updates are off on this device</b>: the copy inside your file always opens.</p>' : ''}`,
    [{ label: 'Close', value: null }, b.pinned ? { label: 'Turn updates back on', value: 'on' } : { label: "Use my file's own copy", value: 'file' }, { label: 'Check now', value: 'check', kind: 'primary' }]);
  if (v === 'file') return b.useFileCopy();
  if (v === 'on') return b.useUpdates();
  if (v !== 'check') return;
  toast('Looking for a newer version…');
  const r = await b.check();
  if (r.state === 'downloaded') updateReadyToast(r.version);
  else if (r.state === 'current') toast(`Up to date (v${r.version})${r.version > b.build ? ': that version opens next time' : ''}.`);
  else if (r.state === 'offline') toast('Offline: it checks again when you are online.', 'warn');
  else toast(`Couldn't check: ${r.error || 'no connection'}`, 'warn', 6000);
}
function updateReadyToast(version) {
  toast(`Sheet v${+version} is ready: it opens next time. <button class="sm" data-act="reloadSheet">Use it now</button>`, '', 9000, true);
}
/** A DM action that writes to GitHub, on a device without sync set up: say why, and offer to set it up. */
async function needSyncDialog(what) {
  const go = await ask('GitHub sync needed', `<p>To ${esc(what)}, this device writes to your party's GitHub repository, so it needs GitHub sync set up with your access token. Players don't need a token to read; you do to write.</p><p class="small muted">Menu → Sync with GitHub. Once it's on, this works straight away.</p>`,
    [{ label: 'Not now', value: false }, { label: 'Set up sync', value: true, kind: 'primary' }]);
  if (go) return syncSettingsDialog();
}

/** The ⋯ menu: search, four quick actions, then sections (Character, Save and sync, Books, Layout and look, DM, About). */
async function openMenu(startAt = null) {
  const C = state.char, dm = state.dm, tok = !!state.sync?.token;
  const it = (m, icon, label, sub = '', o = {}) => ({ m, icon, label, sub, ...o });
  const S = [
    { k: 'char', icon: 'fa:user', name: 'Character', items: [
      it('undo', 'fa:rotate-left', `Undo${(state.undo || []).filter((u) => u.id === C?.id).length > 1 ? ` (${(state.undo || []).filter((u) => u.id === C?.id).length})` : ''}`, (state.undo || []).some((u) => u.id === C?.id) ? 'See your changes and go back as many as you like' : 'Nothing to undo since the sheet opened: History has earlier versions', { dis: !(state.undo || []).some((u) => u.id === C?.id) }),
      it('levelPages', 'fa:list-check', 'Set up level by level', (C?.pending || []).length ? `${C.pending.length} choice${C.pending.length === 1 ? '' : 's'} open · one page per level` : 'Every choice, one page per level', { dis: !(C && state.lib) }),
      it('characters', 'fa:users', 'Characters', 'Switch between your characters'),
      it('new', 'fa:user-plus', 'New character'),
      it('levelUp', 'fa:arrow-trend-up', 'Level up', '', { dis: !C }),
      it('levelDown', 'fa:arrow-trend-down', 'Level down', '', { dis: !(C && C.levels.length) }),
      it('clsChange', 'fa:shuffle', 'Change class', '', { dis: !(C?.levels?.length && state.lib) }),
      it('subChange', 'fa:shuffle', 'Change subclass', '', { dis: !Object.keys(C?.subclasses || {}).length }),
      it('spChange', 'fa:shuffle', 'Change species', C?.species || '', { dis: !(C && state.lib) }),
      it('bgChange', 'fa:shuffle', 'Change background', C?.background || '', { dis: !(C && state.lib) }),
      it('featAdd', 'fa:plus', 'Add a feat', 'Origin, General, Fighting Style or Epic Boon', { dis: !(C && state.lib) }),
      it('profEdit', 'fa:pen', 'Proficiencies and languages', 'Armour, weapons, tools, languages, senses', { dis: !C }),
      it('abilities', 'fa:dumbbell', 'Edit ability scores', '', { dis: !C }),
      it('lockStats', C?.locked ? 'fa:lock' : 'fa:unlock', lockLabel(C?.locked), LOCK_SUB, { dis: !C, short: C?.locked ? 'Locked' : 'Lock' }),
      it('carry', 'fa:weight-hanging', `Carrying capacity: ${lsGet('carry', false) ? 'on' : 'off'}`, 'Show weight carried on Items'),
      it('restNotes', 'fa:moon', 'Rest notes', 'What to remember on a Short or Long Rest', { dis: !C }),
      it('history', 'fa:clock-rotate-left', 'History', 'Restore an earlier version', { dis: !C }),
      it('delete', 'fa:trash-can', 'Delete a character…', '', { dis: !state.chars.length, danger: true }),
    ] },
    { k: 'files', icon: 'fa:cloud-arrow-up', name: 'Save, sync and files', items: [
      it('sync', 'fa:arrows-rotate', 'Sync with GitHub', syncStateText() || 'Off'),
      it('history', 'fa:clock-rotate-left', 'History', 'Earlier versions, here or on GitHub', { dis: !C }),
      it('export', 'fa:floppy-disk', 'Save a backup of this character', '', { dis: !C }),
      it('import', 'fa:file-import', 'Open a character file', 'From your DM, a backup or the old sheet'),
      it('ddbPdf', 'fa:file-pdf', 'Import from D&D Beyond', 'Its character sheet PDF'),
      it('reimport', 'fa:rotate', 'Re-read its file', 'The old-sheet file or D&D Beyond PDF again: what you’ve played and set up stays', { dis: !C }),
      it('loadLib', 'fa:database', 'Load D&D database file', state.libInfo ? `${state.lib.all().length} entries, ${dateTime(state.libInfo.loadedAt)}` : 'The DM\u2019s reference file (.html)'),
      ...(!dm && tok ? [it('msgDm', 'fa:comments', 'Message your DM', 'A note that pops up on your DM’s sheet')] : []),
      it('libGet', 'fa:cloud-arrow-down', 'Update library from GitHub', state.libInfo?.shared ? `${state.libInfo.count} entries, ${dateTime(state.libInfo.loadedAt)}` : 'Encrypted, from your DM', { badge: state.libUpdate ? 'new' : '' }),
    ] },
    { k: 'books', icon: 'fa:book', name: 'Books and rules', items: [
      it('sources', 'fa:book-bookmark', 'Books this character can use', C?.allowedSources ? `${C.allowedSources.length} chosen${(C.sourcesLock || C.sourcesLocked) ? ', locked' : ''}` : 'All books', { dis: !(C && state.lib) }),
      it('classCheck', 'fa:list-check', 'Check classes and subclasses', 'What the sheet reads from each one, and anything it missed', { dis: !state.lib }),
      it('bookTags', 'fa:tags', 'Books and their tags', `PHB, DMG… what each tag means${dm ? '; set friendly tags' : ''}`, { dis: !state.lib }),
    ] },
    { k: 'look', icon: 'fa:palette', name: 'Layout and look', items: [
      it('layout', 'fa:sliders', 'Customise layout', 'Numbers bar and Stats column: order, groups, icons, pins', { dis: !C, inLook: true }),
      it('topbar', 'fa:table-cells-large', 'Top bar: choose what shows', 'On this device', { inLook: true }),
    ], extra: true },
    ...(dm ? [{ k: 'dm', icon: 'fa:user-shield', name: 'DM tools', items: [
      it('partyAll', 'fa:users', 'Party overview', tok ? 'Every player: HP, slots, trackers, stat blocks' : 'This device\u2019s characters; GitHub sync adds the rest'),
      it('rulings', 'fa:scale-balanced', 'Rulings for every player', `${Object.keys(state.rulings?.flags || {}).length} choices, ${Object.keys(state.rulings?.modes || {}).length} modes`),
      it('dmExport', 'fa:file-export', 'Export for a player…', C?.dmExport?.lastExport ? `Last ${dateTime(C.dmExport.lastExport)}` : '', { dis: !(C && state.lib) }),
      ...(tok ? [it('pullAll', 'fa:cloud-arrow-down', 'Pull all players from GitHub')] : []),
      it('book', 'fa:address-book', 'Player address book', 'Your names for players\u2019 codes'),
      it('send', 'fa:paper-plane', 'Send to a player…', tok ? 'Items, gold, a note, library entries' : 'Needs GitHub sync: tap to set it up'),
      it('libPublish', 'fa:cloud-arrow-up', 'Publish library to GitHub', tok ? 'Encrypted, for every player' : 'Needs GitHub sync: tap to set it up', { dis: !state.lib }),
      it('partyPw', 'fa:key', 'Party password', state.sync?.private && state.sync.privateFor === `${state.sync.owner}/${state.sync.repo}` ? 'Not needed: the repository is private' : state.sync?.libKey ? 'Locks sends and the library: tap to see it' : 'Not set yet: asked the first time you send'),
      it('booksPw', 'fa:lock', 'Books password', state.booksPwSet ? 'Set: locks which books players can use' : 'Not set'),
      it('dm', 'fa:user-shield', 'DM mode: on', 'Tap to switch off'),
    ] }] : []),
    { k: 'about', icon: 'fa:circle-info', name: 'More', items: [
      ...(dm ? [] : [it('dm', 'fa:user-shield', 'DM mode: off', 'For the Dungeon Master')]),
      ...(window.__elarunBoot ? [it('sheetVersion', 'fa:code-branch', 'Sheet version', `v${window.__elarunBoot.build}${window.__elarunBoot.fromUpdate ? ', updated from GitHub' : ''}`)] : []),
    ] },
  ];
  const byM = (m) => S.flatMap((x) => x.items).find((x) => x.m === m);
  const quick = [...(dm ? [{ ...byM('send'), label: 'Send to a player' }] : tok ? [{ m: 'msgDm', icon: 'fa:comments', label: 'Message your DM' }] : []), ...['levelUp', 'lockStats', 'sync', 'export'].map(byM).filter(Boolean), ...(C ? [{ m: 'partyOpen', icon: 'fa:people-group', label: 'Party' }, { m: 'restNotes', icon: 'fa:moon', label: 'Rest notes' }] : [])];
  const row = (x) => `<button type="button" class="mn-it${x.danger ? ' danger-t' : ''}" data-m="${x.m}" ${x.dis ? 'disabled' : ''}><span class="mn-ic">${ico(x.icon)}</span><span class="mn-tx"><b>${esc(x.label)}${x.badge ? ` <span class="pill sm">${esc(x.badge)}</span>` : ''}${LOCK_GUARDED.includes(x.m) ? ` <span class="pill sm mn-lock">${ico('fa:lock')} Locked</span>` : ''}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span></button>`;
  // Layout and look, in groups you open one at a time (the last ones open are remembered), and Reset look at the end.
  const lkOpen = {};   // every section starts closed, so it's easy to see them all and jump to one
  const lk = (k, icon, title, sub, body) => `<details class="lk-g" data-lk="${k}" ${lkOpen[k] ? 'open' : ''}><summary><span class="lk-ic">${ico(icon)}</span><span class="lk-t"><b>${title}</b><small>${sub}</small></span></summary><div class="lk-b">${body}</div></details>`;
  const sub = (t, d = '') => `<div class="lk-sub"><b>${t}</b>${d ? `<span>${d}</span>` : ''}</div>`;
  const lookHtml = `<div class="lk-groups">
    <p class="small muted lk-intro">Tap a section to open it. Text size and light or dark first, then the sheet from top to bottom.</p>
    ${lk('text', 'fa:text-height', 'Text size', 'Bigger or smaller: everything, or one part', `${sub('Overall text size', 'Everything on the sheet, bigger or smaller.')}
    <div class="ap-row"><button type="button" data-ap="font-" aria-label="Smaller">A−</button><span id="apFont" class="num">${fontPct()}%</span><button type="button" data-ap="font+" aria-label="Bigger">A+</button></div>
    ${sub('One part bigger or smaller', `Starts from the size above (<b id="apBase">${fontPct()}%</b>). Actions and Spells match Main page until you pick.`)}
    <div class="as-pick" id="apAreaSize">${AREA_SIZES.map(([k, l]) => { const cur = areaCur(k); return `<div class="as-row"><span class="as-n">${esc(l)}${PAGE_AREAS.includes(k) ? `<small class="muted as-follow" data-areafollow="${k}"${lsGet('areaSize', {})[k] != null ? ' hidden' : ''}>Same as Main page</small>` : ''}</span><span class="as-steps">${SIZE_STEPS.map((v) => `<button type="button" class="as-b" data-areasize="${k}:${v}" aria-pressed="${cur === v}" aria-label="${esc(l)} ${v}%" title="${v}%"><span style="font-size:${Math.round(14 * v / 100)}px">Aa</span><small>${v === 100 ? 'Normal' : v + '%'}</small><i class="as-eff"${fontPct() === 100 ? ' hidden' : ''}>${Math.round(v * fontPct() / 100)}%</i></button>`).join('')}</span></div>`; }).join('')}</div>`)}
    ${lk('colour', 'fa:moon', 'Light or dark', 'Dark or light, and stronger contrast', `${sub('Theme', 'Dark or light, and stronger contrast if text is hard to read.')}
    <div class="ap-row"><button type="button" data-ap="theme" id="apTheme">${appearanceLabel('theme')}</button><button type="button" data-ap="contrast" id="apContrast">${appearanceLabel('contrast')}</button></div>`)}
    ${lk('top', 'fa:table-cells-large', 'Top of the sheet', 'The name row and the numbers bar', `${sub('What shows', 'Choose the buttons in the name row, and what is on the numbers bar (AC, HP, trackers...).')}
    <div class="ovs-pick lk-links">
      <button type="button" class="ovs-opt pv-opt" data-m="topbar"><span class="pv-mock" aria-hidden="true"><span class="pv-bar pv-name"><span class="pv-nm"><b>Elarun</b><i>Lv 5 Monk</i></span><em>🔍</em><em>⇅</em><em>⋯</em><em>▴</em></span></span><span class="ovs-l">${ico('fa:table-cells-large')} Name row buttons <small class="muted">search, sync, backup, ▴ hide…</small></span></button>
      <button type="button" class="ovs-opt pv-opt" data-m="layout" ${C ? '' : 'disabled'}><span class="pv-mock" aria-hidden="true"><span class="pv-bar">${['18|AC', '75|HP', '30|SPD', '6|Rage'].map((x) => { const [n, l] = x.split('|'); return `<span class="pv-c"><b>${n}</b><i>${l}</i></span>`; }).join('')}</span></span><span class="ovs-l">${ico('fa:sliders')} Numbers bar <small class="muted">AC, HP, trackers… and the Stats column</small></span></button>
    </div>
    ${sub('Numbers bar', 'How AC, HP, Speed and the rest along the top are labelled.')}
    <div class="ovs-pick" id="apVtStyle">${[['under', 'Labels under'], ['inline', 'Icons beside (shorter)']].map(([k, l]) => pvOpt(`data-vtstyle="${k}"`, lsGet('vtInline', false) === (k === 'inline'), PV.vt[k], l)).join('')}</div>
    ${sub('When the numbers bar is full', 'If you have added more than fits on one line.')}
    <div class="ovs-pick pv3" id="apVtFlow">${[['fit', 'Squeeze to fit'], ['scroll', 'Scroll sideways'], ['wrap', 'Two rows']].map(([k, l]) => pvOpt(`data-vtflow="${k}"`, lsGet('vtFlow', 'fit') === k, PV.flow[k], l)).join('')}</div>

    ${sub('Numbers bar icons', 'Tap one, then pick its icon. Its own icon puts it back.')}
    <div class="ti-pv" id="apBarIcons">${barIconStrip()}</div>
    <div id="apBarGal"></div>
`)}
    ${lk('panels', 'fa:table-columns', 'Side panels', 'Where details open, and the boxes at their top', `${sub('Details open as', 'Where an item, spell or feature opens when you tap its name.')}
    <div class="ovs-pick pv3" id="apDetail">${[['page', 'A page over the sheet'], ['side', 'Right-hand column'], ['inline', 'In place']].map(([k, l]) => pvOpt(`data-ap="detail:${k}"`, detailMode() === k, PV.detail[k], l)).join('')}</div>
    ${sub('Boxes at the top of side panels', 'The style of the Casting, Range, Duration boxes in a spell or feature.')}
    <div class="ovs-pick" id="apBoxes">${[['cards', 'Boxed'], ['plain', 'Plain grid']].map(([k, l]) => `<button type="button" class="ovs-opt" data-ovstyle="${k}" aria-pressed="${lsGet('ovStyle', 'cards') === k}"><span class="ovs-mock ${k}" aria-hidden="true">${[['Casting', 'Action'], ['Range', '120 ft'], ['Duration', 'Instant'], ['Save', 'DC 18']].map(([a, b]) => `<span class="ovs-c"><i>${a}</i><b>${b}</b></span>`).join('')}</span><span class="ovs-l">${l}</span></button>`).join('')}</div>`)}
    ${lk('battle', 'fa:khanda', 'Battle box', 'Where it sits, and its colours', `${sub('When a side panel opens', 'While a battle is on, and you open a spell or item beside it.')}
    <div class="ovs-pick" id="apNudge">${[['1', 'Move it aside'], ['0', 'Leave it where it is']].map(([k, l]) => pvOpt(`data-docknudge="${k}"`, lsGet('dockNudge', true) === (k === '1'), PV.nudge[k], l)).join('')}</div>
    ${sub('Battle box colours', 'The coloured edge of each section in the battle box.')}
    <div class="dc-pick" id="apDockCols">${DOCK_COLS.map(([k, l, d]) => { const v = lsGet('dockColours', {})[k] || d; return `<label class="dc-it"><input type="color" data-dockcol="${k}" value="${v}" aria-label="${l} colour"><span>${l}</span><button type="button" class="sm ghost" data-dockcolreset="${k}" ${v === d ? 'hidden' : ''} title="Back to its own colour">Reset</button></label>`; }).join('')}</div>
`)}
    ${lk('pages', 'fa:list', 'Pages: spacing and rows', 'Room between rows, how Actions and Spells rows look', `${sub('Spacing', 'Room between rows (up and down) and between columns (side to side).')}${spacingHtml()}
    ${sub('One page its own spacing', 'Choose a page: what you set here is for that page only; the rest keep the spacing above.')}
    <div class="seg ap-seg sp-pages">${SP_PAGES().map(([k, l]) => `<button type="button" data-sppg="${k}" aria-pressed="${k === 'spells'}">${esc(l)}${pageSp()[k] ? ' •' : ''}</button>`).join('')}</div><div id="apPageSp">${pageSpHtml('spells')}</div>
    ${sub('Actions and Spells rows', 'How damage shows, and the size of the details line under each name.')}${rowLookHtml()}`)}
    ${lk('lvlheads', 'fa:layer-group', 'Spell level headers', 'The colour of Cantrips, Level 1…', `${sub('Header colours', 'White unless you choose. Pick every level at once, or one level; one you set for a level wins over every level. Slot boxes keep their own colours.')}
    <div class="dc-pick" id="apLhCols">${levelHeadRows()}</div>
`)}
    ${lk('boxes', 'fa:list-check', 'Slot and tracker boxes', 'The colour of a box you still have', `${sub('Filled boxes', 'A spell slot or a use you still have is a filled box; one you’ve used is empty.')}
    <div class="dc-pick" id="apBoxCols">${boxColourRows()}</div>
`)}
    ${lk('icons', 'fa:palette', 'Icon colours', 'Concentration, Ritual and any other icon', `${sub('Icon colours', 'White (your text colour) unless you choose. Pick one icon, or every icon at once; one you set yourself wins over every icon.')}
    <div class="dc-pick" id="apIconCols">${iconColourRows()}</div>
    <div class="row wrap ic-add"><select id="apIconPick" aria-label="Icon to colour"><option value="">Choose another icon…</option>${[['x:conc', 'Concentration'], ['x:ritual', 'Ritual'], ...FA_GALLERY.flatMap(([, ns]) => ns.map((n) => ['fa:' + n, n.replace(/-/g, ' ')]))].filter(([k]) => !(k in lsGet('iconColours', {})) && k !== 'x:conc' && k !== 'x:ritual').map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></div>
`)}
    ${lk('bottom', 'fa:table-cells-large', 'Bottom buttons', 'Size, where they go, their icons', `${sub('Size', 'How big the buttons along the bottom are.')}
    <div class="ovs-pick pv3" id="apTabs">${[['normal', 'Normal'], ['small', 'Smaller'], ['icons', 'Icons only']].map(([k, l]) => pvOpt(`data-tabsize="${k}"`, (tabShow() === 'icon' ? 'icons' : tabSz()) === k, PV.tabs[k], l)).join('')}</div>
    <div class="ap-tz">${tabZoomHtml()}</div>
    ${sub('On the bar, in More, or hidden', 'Choose for each device. More gathers buttons into one.')}
    <div class="seg ap-seg" id="apTabDev">${TAB_DEVICES.map(([k, l]) => `<button type="button" data-tabdev="${k}" aria-pressed="${k === tabDevice()}">${l}${k === tabDevice() ? ' (now)' : ''}</button>`).join('')}</div>
    <div id="apTabPlace">${tabPlaceRows(tabDevice())}</div>
    ${sub('Icons', 'Tap a button below, then pick its icon.')}

    <div class="ti-pv" id="apTabIcons">${[...TABS.map(([k, l]) => [k, l]), ['party', 'Party']].map(([k, l]) => `<button type="button" class="ti-b" data-tabicon="${k}"><span class="ti-i">${ico(tabIcon(k) || 'fa:list')}</span><i>${esc(l)}</i></button>`).join('')}</div>
    <div id="apTabGal"></div>`)}
    ${lk('roll', 'fa:dice-d20', 'Rolling and messages', 'Tap to roll, which pop-ups show', `${sub('Rolling', 'What happens when you tap a number.')}
    <label class="tk-opt" id="apTapRoll"><input type="checkbox" data-taproll ${tapRoll() ? 'checked' : ''}><span><b>Tap a number to roll it</b><small class="muted">To hit, damage, saves, skills and checks. Off: they're just numbers, with no highlight, for rolling real dice.</small></span></label>
    ${sub('Pop-up messages', 'Which short messages appear at the bottom. Item added is always shown.')}
    <div id="apToasts">${TOAST_KINDS.map(([k, l, h]) => `<label class="tk-opt"><input type="checkbox" data-toastk="${k}" ${toastWant()[k] ? 'checked' : ''}><span><b>${l}</b><small class="muted">${h}</small></span></label>`).join('')}</div>`)}
    <div class="lk-reset"><button type="button" class="sm" data-lookreset>${ico('fa:rotate')} Reset look</button><small class="muted">Sizes, spacing, colours, icons and layout back to how they came. Keeps your theme, rolling and pop-up choices.</small></div>
    </div><p class="small muted">${Store.mem ? 'This browser is blocking storage: changes are kept only until the page closes.' : `Saved on this device${Store.persisted ? ' (protected from clean-up)' : ''}. On iPhone or iPad, add this page to your Home Screen so Safari keeps your data.`}</p>`;
  let at = startAt, q = '';
  const draw = (body) => {
    const code = C ? `<div class="mn-who">${C.portrait ? `<img src="${esc(C.portrait)}" alt="">` : `<span class="mn-av">${ico('fa:user')}</span>`}<span><b>${esc(C.name)}</b><small>Character code <b class="num">${codeOf(C.id)}</b> · for your DM</small></span></div>` : '';
    if (q) {
      const f = fold(q), hits = S.flatMap((sec) => sec.items.filter((x) => fold(`${x.label} ${x.sub} ${sec.name}`).includes(f))).filter((x, i, a) => a.findIndex((y) => y.m === x.m) === i);
      body.querySelector('.mn-view').innerHTML = hits.length ? `<div class="mn-list">${hits.map(row).join('')}</div>` : '<p class="small muted">Nothing in the menu matches.</p>';
      return;
    }
    const sec = S.find((x) => x.k === at);
    body.querySelector('.mn-view').innerHTML = sec
      ? `<button type="button" class="mn-back" data-mnback>${ico('fa:chevron-left')} Menu</button><h3 class="mn-h">${ico(sec.icon)} ${esc(sec.name)}</h3><div class="mn-list">${sec.items.filter((x) => !x.inLook).map(row).join('')}</div>${sec.extra ? `<div class="mn-look">${lookHtml}</div>` : ''}${sec.k === 'about' ? '<p class="small muted mn-credit">Icons: Font Awesome Free (fontawesome.com), CC BY 4.0.</p>' : ''}`
      : `${code}${importCheckLeft().total ? `<div class="mn-it mn-ic-row"><button type="button" class="mn-ic" data-m="importCheck" aria-label="Open the import check">${ico('fa:list-check')}</button><span class="mn-tx"><button type="button" class="mn-ic-t" data-m="importCheck"><b>Import check</b></button><span class="mn-ic-secs">${importCheckLeft().secs.map(([n, l, sec]) => `<button type="button" class="ic-chip" data-m="importCheck:${sec}">${n} ${esc(l)}</button>`).join('')}</span></span></div>` : ''}<div class="mn-quick">${quick.map((x) => `<button type="button" data-m="${x.m}" ${x.dis ? 'disabled' : ''}>${ico(x.icon)}<span>${esc(x.short || x.label.replace(/ with GitHub| of this character/, '').replace('Save a backup', 'Backup').replace('Customise layout', 'Layout'))}</span></button>`).join('')}${S.map((x) => `<button type="button" class="mn-tsec" data-mnsec="${x.k}" title="${esc(x.items.filter((y) => !y.dis).slice(0, 4).map((y) => y.label.replace(/:.*$/, '')).join(' · '))}">${ico(x.icon)}<span>${esc(x.name)}</span></button>`).join('')}</div>`;
    if (sec?.extra) syncSpacingUi();
  };
  const v = await ask('Menu', `<input type="search" class="mn-q" placeholder="Search the menu…" aria-label="Search the menu"><div class="mn-view"></div>`,
  [{ label: 'Close', value: null }], {
    onOpen: (body) => {
      body.classList.add('mn-body'); draw(body);
      body.querySelector('.mn-q').addEventListener('input', (e) => { q = e.target.value.trim(); draw(body); });
      // One section open at a time: tapping a section's heading closes the others and brings it into view.
      body.addEventListener('click', (e) => {
        const sm = e.target.closest('.lk-g > summary'); if (!sm) return;
        const g = sm.parentElement; if (g.open) return;
        body.querySelectorAll('.lk-g[open]').forEach((x) => { if (x !== g) x.open = false; });
        setTimeout(() => g.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30);
      });
      // A battle box colour, as you pick it.
      body.addEventListener('input', (e) => { const ik = e.target.dataset?.iconcol; if (ik) { lsSet('iconColours', { ...lsGet('iconColours', {}), [ik]: e.target.value }); applyIconColours(); return; } });
      body.addEventListener('change', (e) => {
        if (e.target.dataset?.iconcol) { const box = body.querySelector('#apIconCols'); if (box) box.innerHTML = iconColourRows(); }
        if (e.target.id === 'apIconPick' && e.target.value) { lsSet('iconColours', { ...lsGet('iconColours', {}), [e.target.value]: '#ffffff' }); e.target.querySelector(`option[value="${CSS.escape(e.target.value)}"]`)?.remove(); e.target.value = ''; const box = body.querySelector('#apIconCols'); if (box) box.innerHTML = iconColourRows(); applyIconColours(); }
      });
      body.addEventListener('input', (e) => { const lk2 = e.target.dataset?.lhcol; if (!lk2) return; lsSet('levelHeadCols', { ...lsGet('levelHeadCols', {}), [lk2]: e.target.value }); applyLevelHeadColours(); const r = e.target.parentElement.querySelector('[data-lhcolreset]'); if (r) r.hidden = false; const sm = e.target.parentElement.querySelector('small'); if (sm) sm.remove(); });
      body.addEventListener('change', (e) => { if (e.target.dataset?.lhcol === 'all') { const box = document.querySelector('#apLhCols'); if (box) box.innerHTML = levelHeadRows(); } });
      body.addEventListener('input', (e) => { const bk = e.target.dataset?.boxcol; if (bk) { lsSet('boxColours', { ...lsGet('boxColours', {}), [bk]: e.target.value }); applyBoxColours(); const r = e.target.parentElement.querySelector('[data-boxcolreset]'); if (r) r.hidden = false; const sm = e.target.parentElement.querySelector('small'); if (sm) sm.remove(); return; } });
      body.addEventListener('input', (e) => { const k = e.target.dataset?.dockcol; if (!k) return; lsSet('dockColours', { ...lsGet('dockColours', {}), [k]: e.target.value }); applyDockColours(); const r = e.target.parentElement.querySelector('[data-dockcolreset]'); if (r) r.hidden = false; });
    },
    onBody: (ev, finish) => {
      const body = ev.currentTarget;
      const sb = ev.target.closest('[data-mnsec]'); if (sb) { at = sb.dataset.mnsec; draw(body); body.scrollTop = 0; return; }
      if (ev.target.closest('[data-mnback]')) { at = null; draw(body); return; }
      const tr = ev.target.closest('[data-taproll]');
      if (tr && tr.tagName === 'INPUT') { lsSet('tapRoll', tr.checked); render(); return; }
      const tk = ev.target.closest('[data-toastk]');
      if (tk && tk.tagName === 'INPUT') { lsSet('toastKinds', { ...toastWant(), [tk.dataset.toastk]: tk.checked }); return; }
      const td = ev.target.closest('[data-tabdev]');
      if (td) { body.querySelectorAll('[data-tabdev]').forEach((b) => b.setAttribute('aria-pressed', String(b === td))); body.querySelector('#apTabPlace').innerHTML = tabPlaceRows(td.dataset.tabdev); return; }
      const tp = ev.target.closest('[data-tabplace]');
      if (tp) {
        const [dev, k, v] = tp.dataset.tabplace.split(':');
        const left = [...TABS.map(([x]) => x), 'party'].filter((x) => x !== k && tabPlace(x, dev) === 'bar').length;
        if (v !== 'bar' && left < 2) return toast('Keep at least two buttons on the bar', 'warn');
        setTabPlace(dev, k, v); body.querySelector('#apTabPlace').innerHTML = tabPlaceRows(dev); if (state.char) renderTabs(); return;
      }
      const vf = ev.target.closest('[data-vtflow]');
      if (vf) { lsSet('vtFlow', vf.dataset.vtflow); body.querySelectorAll('[data-vtflow]').forEach((b) => b.setAttribute('aria-pressed', String(b === vf))); applyVtFlow(); return; }
      const vs = ev.target.closest('[data-vtstyle]');
      if (vs) { lsSet('vtInline', vs.dataset.vtstyle === 'inline'); body.querySelectorAll('[data-vtstyle]').forEach((b) => b.setAttribute('aria-pressed', String(b === vs))); document.body.classList.toggle('vt-inline', lsGet('vtInline', false)); return; }
      const lr = ev.target.closest('[data-lookreset]');
      if (lr) { finish(null); lookReset(); return; }
      const az = ev.target.closest('[data-areasize]');
      if (az) { const [k, v] = az.dataset.areasize.split(':'); setAreaSize(k, +v); return; }
      if (tabIconClick(ev, '#apTabGal', '#apTabIcons')) return;
      if (barIconClick(ev)) return;
      if (tabZoomClick(ev)) return;
      const spg = ev.target.closest('[data-sppg]');
      if (spg) { spg.parentElement.querySelectorAll('[data-sppg]').forEach((x) => x.setAttribute('aria-pressed', String(x === spg))); const box = $('#apPageSp'); if (box) box.innerHTML = pageSpHtml(spg.dataset.sppg); return; }
      const icr = ev.target.closest('[data-iconcolreset]');
      if (icr) { ev.preventDefault(); const m = lsGet('iconColours', {}); delete m[icr.dataset.iconcolreset]; lsSet('iconColours', m); applyIconColours(); const box = body.querySelector('#apIconCols'); if (box) box.innerHTML = iconColourRows(); return; }
      const lhr = ev.target.closest('[data-lhcolreset]');
      if (lhr) { const m = lsGet('levelHeadCols', {}); delete m[lhr.dataset.lhcolreset]; lsSet('levelHeadCols', m); applyLevelHeadColours(); const box = document.querySelector('#apLhCols'); if (box) box.innerHTML = levelHeadRows(); return; }
      const br = ev.target.closest('[data-boxcolreset]');
      if (br) { const m = lsGet('boxColours', {}); delete m[br.dataset.boxcolreset]; lsSet('boxColours', m); applyBoxColours(); const box = document.querySelector('#apBoxCols'); if (box) box.innerHTML = boxColourRows(); return; }
      const dr = ev.target.closest('[data-dockcolreset]');
      if (dr) { const m = lsGet('dockColours', {}); delete m[dr.dataset.dockcolreset]; lsSet('dockColours', m); applyDockColours(); const d = DOCK_COLS.find((x) => x[0] === dr.dataset.dockcolreset)[2]; const inp = dr.parentElement.querySelector('input'); if (inp) inp.value = d; dr.hidden = true; return; }
      const dn = ev.target.closest('[data-docknudge]');
      if (dn) { lsSet('dockNudge', dn.dataset.docknudge === '1'); dn.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === dn))); placeDock(); return; }
      const tz = ev.target.closest('[data-tabsize]');
      if (tz) { if (tz.dataset.tabsize === 'icons') { lsSet('tabShow', 'icon'); lsSet('tabSize', 'normal'); } else { lsSet('tabSize', tz.dataset.tabsize); if (tabShow() === 'icon') lsSet('tabShow', 'both'); } tz.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === tz))); render(); return; }
      const ob = ev.target.closest('[data-ovstyle]');
      if (ob) { lsSet('ovStyle', ob.dataset.ovstyle); ob.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === ob))); render(); return; }
      const a = ev.target.closest('[data-ap]');
      if (a) { setAppearance(a.dataset.ap); if (a.dataset.ap2) setAppearance(a.dataset.ap2); syncSpacingUi(); if (/^(detail):/.test(a.dataset.ap)) a.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === a))); const f = $('#apFont'); if (f) f.textContent = fontPct() + '%'; const th = $('#apTheme'); if (th) th.textContent = appearanceLabel('theme'); const ct = $('#apContrast'); if (ct) ct.textContent = appearanceLabel('contrast'); return; }
      // Actions and Spells rows: the page's own click handler skips dialogs, so the menu handles these itself.
      const rl = ev.target.closest('[data-act="rowLook"]');
      if (rl) { lsSet(rl.dataset.k, rl.dataset.v); rl.parentElement.querySelectorAll('[data-act="rowLook"]').forEach((x) => x.setAttribute('aria-pressed', String(x === rl))); render(); return; }
      if (ev.target.closest('[data-act="dtAbbrEdit"]')) { finish('dtAbbr'); return; }
      const b = ev.target.closest('[data-m]'); if (!b) return;
      if (b.dataset.m === 'lockStats') { toggleLock().then(() => syncLockUi(body)); return; }
      // A phone only opens a file picker straight from a tap, so these start it here, before the menu closes.
      if (b.dataset.m === 'import') { finish(null); importCharacter(); return; }
      if (b.dataset.m === 'ddbPdf') { finish(null); importDdbFile(); return; }
      if (b.dataset.m === 'reimport') { finish(null); reimportCharacter(); return; }
      if (b.dataset.m === 'loadLib') { finish(null); loadLibrary(); return; }
      finish(b.dataset.m);
    },
  });
  // Whatever opens next from here gets a "‹ Menu" back to this section of the menu.
  if (v) { state.menuBack = at ?? ''; setTimeout(() => { state.menuBack = null; }, 600); }
  if (v === 'characters') return openCharacters();
  if (v === 'restNotes') return restNotesDialog();
  if (v === 'dtAbbr') return dtAbbrEdit();
  if (v === 'topbar') return topBarDialog();
  if (v === 'layout') return layoutDialog();
  if (v === 'importCheck' || String(v).startsWith('importCheck:')) return importCheckDialog({ jump: String(v).split(':')[1] });
  if (v === 'partyOpen') return setPartyOpen(true);
  if (v === 'lockStats') return toggleLock();
  if (v === 'delete') return deletePickDialog();
  if (v === 'new') return newCharacterDialog();
  if (v === 'levelUp') return levelUpDialog();
  if (v === 'levelDown') return levelDownDialog();
  if (LOCK_GUARDED.includes(v) && CL()?.locked && !(await unlockFirst())) return;
  if (v === 'subChange') return changeSubclassDialog();
  if (v === 'clsChange') return changeClassDialog();
  if (v === 'spChange') return changeOriginDialog('species');
  if (v === 'bgChange') return changeOriginDialog('background');
  if (v === 'featAdd') return addFeatDialog();
  if (v === 'creationCheck') return creationCheckDialog();
  if (v === 'levelPages') return levelPagesDialog();
  if (v === 'profEdit') return profEditDialog();
  if (v === 'abilities') { if (CL().locked) { toast('Character choices are locked: unlock them in the ⋯ menu.', 'warn'); return; } return abilitiesDialog(null); }
  if (v === 'import') return importCharacter();
  if (v === 'history') return openHistory();
  if (v === 'undo') return undoListDialog();
  if (v === 'sources') return sourcesDialog();
  if (v === 'booksPw') return booksPasswordDialog();
  if (v === 'partyPw') return partyPasswordDialog();
  if (['send', 'libPublish'].includes(v) && !state.sync?.token) return needSyncDialog(v === 'send' ? 'send things to players' : 'publish the library');
  if (v === 'send') return sendToPlayerDialog();
  if (v === 'msgDm') return messageDmDialog();
  if (v === 'book') return addressBookDialog();
  if (v === 'libGet') return checkSharedLibrary({ ask: true });
  if (v === 'libPublish') return publishSharedLibrary();
  if (v === 'export') return exportCharacter();
  if (v === 'loadLib') return loadLibrary();
  if (v === 'dmExport') return exportForPlayerDialog();
  if (v === 'dm') return setDmMode(!state.dm);
  if (v === 'rulings') return rulingsDialog();
  if (v === 'bookTags') return bookTagsDialog();
  if (v === 'carry') { lsSet('carry', !lsGet('carry', false)); render(); toast(`Carrying capacity ${lsGet('carry', false) ? 'shown on Items' : 'hidden'}`); return; }
  if (v === 'sync') return syncSettingsDialog();
  if (v === 'sheetVersion') return sheetVersionDialog();
  if (v === 'partyAll') return partyOverview();
  if (v === 'pullAll') { const r = await runSync({ pullAll: true, quiet: false }); if (r) toast(`Players: ${state.chars.length} on this device${r.added.length ? `, new: ${r.added.join(', ')}` : ''}${r.taken.length ? `, updated: ${r.taken.join(', ')}` : ''}`, '', 5000); return; }
}

/**
 * Which books a character's choices come from (classes, subclasses, species, backgrounds, feats, spells, items).
 * The DM can lock the list; a player then sees it but can't change it. null = every book in the library.
 */
/** A salted SHA-256 of a password, for the books lock (the password itself is never stored). */
async function pwHash(pw, salt) {
  const data = new TextEncoder().encode(`${salt}:${pw}`);
  if (globalThis.crypto?.subtle) { try { const buf = await crypto.subtle.digest('SHA-256', data); return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''); } catch { /* not a secure page: below */ } }
  return sha256Hex(data);
}
/** SHA-256 in plain JavaScript, for a page opened as a file where Web Crypto isn't offered. */
function sha256Hex(bytes) {
  const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = bytes.length, total = Math.ceil((len + 9) / 64) * 64, m = new Uint8Array(total);
  m.set(bytes); m[len] = 0x80; const dv = new DataView(m.buffer); dv.setUint32(total - 4, len * 8); dv.setUint32(total - 8, Math.floor(len / 0x20000000));
  const r = (x, n) => (x >>> n) | (x << (32 - n)), w = new Uint32Array(64);
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(b, 17) ^ r(b, 19) ^ (b >>> 10))) >>> 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) >>> 0; });
  }
  return H.map((v) => v.toString(16).padStart(8, '0')).join('');
}
async function sourcesDialog({ fresh = false } = {}) {
  let c = CL(); const lib = LB();
  state.srcOpen = state.srcOpen || {};
  // Locked with a password (set by the DM): the list only changes after the password is given.
  const dmLock = state.dm ? await Store.getMeta('booksLock') : null;
  if (c.sourcesLock && dmLock && dmLock.hash === c.sourcesLock.hash) state.srcOpen[c.id] = true;   // the DM's device, with the DM's password
  if (c.sourcesLock && !state.srcOpen[c.id]) {
    let pw = '';
    const v = await ask('Books: locked', '<p>Your DM locked the books this character can use.</p><label>Password <input id="srcPw" type="password" autocomplete="off"></label>',
      [{ label: 'Just look', value: 'look' }, { label: 'Cancel', value: null }, { label: 'Unlock', value: 'go', kind: 'primary' }],
      { onOpen: (b) => { const i = b.querySelector('#srcPw'); i.focus(); i.addEventListener('input', () => { pw = i.value; }); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); b.closest('dialog').querySelector('#dlgBtns .primary')?.click(); } }); } });
    if (!v) return;
    if (v === 'go') {
      if ((await pwHash(pw, c.sourcesLock.salt)) !== c.sourcesLock.hash) { toast('Wrong password', 'warn'); return; }
      state.srcOpen[c.id] = true;
    }
  }
  c = CL();
  const locked = (!!c.sourcesLock && !state.srcOpen[c.id]) || (!!c.sourcesLocked && !c.sourcesLock && !state.dm);
  const types = ['class', 'subclass', 'species', 'background', 'feat', 'spell', 'item'];
  const count = new Map();
  // One row per book, however its name is spelt (Player's / Player’s Handbook): shown with the commonest spelling.
  for (const e of lib.all()) { if (!types.includes(e.type) || !e.source) continue; const k = fold(e.source); const x = count.get(k) || { n: 0, kinds: new Set(), names: new Map() }; x.n++; x.kinds.add(e.type); x.names.set(e.source, (x.names.get(e.source) || 0) + 1); count.set(k, x); }
  const books = [...count.values()].map((x) => [[...x.names].sort((a, b) => b[1] - a[1])[0][0], x]).sort((a, b) => (/player.?s handbook/i.test(b[0]) - /player.?s handbook/i.test(a[0])) || b[1].n - a[1].n || a[0].localeCompare(b[0]));
  const on = new Set(c.allowedSources ? c.allowedSources.map(fold) : books.map(([k]) => fold(k)));
  const used = new Set();
  for (const [type, name] of [['species', c.species], ['background', c.background], ...D.classes.map((k) => ['class', k.cls]), ...Object.values(c.subclasses || {}).map((n) => ['subclass', n]), ...(c.feats || []).map((f) => ['feat', f.name])]) { const e = name && resolve(c, lib, type, name).entry; if (e?.source) used.add(fold(e.source)); }
  const kindName = { class: 'classes', subclass: 'subclasses', species: 'species', background: 'backgrounds', feat: 'feats', spell: 'spells', item: 'items' };
  const v = await ask('Books this character can use', `${locked ? '<div class="banner">Locked by your DM. Ask them if you want another book.</div>' : `<p class="small muted">Only these books are offered when you level up, pick feats, spells and items, or build. ${state.dm ? 'Lock the list so the player can’t change it.' : ''}</p>`}
    ${locked ? '' : '<div class="row"><button type="button" data-src="all">Select all</button><button type="button" data-src="none">Deselect all</button><button type="button" data-src="phb">Player’s Handbook only</button></div>'}
    <div class="choice" id="srcList">${books.map(([k, x]) => `<label class="row"><input type="checkbox" data-book="${esc(k)}" ${on.has(fold(k)) ? 'checked' : ''} ${locked ? 'disabled' : ''}> <span class="grow">${esc(k)}${used.has(fold(k)) ? ' <span class="tag">In use</span>' : ''}<span class="small muted" style="display:block">${x.n} · ${[...x.kinds].map((t) => kindName[t]).join(', ')}</span></span></label>`).join('')}</div>
    ${locked ? '' : dmLock ? `<div class="src-lock"><label class="row"><input type="checkbox" id="srcDmLock" ${!c.sourcesLock || c.sourcesLock.hash === dmLock.hash ? (c.sourcesLock || state.dm ? 'checked' : '') : ''}> 🔒 Lock with your books password <span class="small muted">(the player then can’t change this list)</span></label></div>` : `<div class="src-lock"><label>🔒 Lock with a password <span class="small muted">(${c.sourcesLock ? 'locked now: type a new one to change it' : 'for the DM: the player then can’t change this list'})</span><input id="srcPw2" type="password" autocomplete="new-password" placeholder="${c.sourcesLock ? 'Leave empty to keep the same password' : 'No lock'}"></label>${c.sourcesLock ? '<label class="row small"><input type="checkbox" id="srcUnlock"> Remove the lock</label>' : ''}</div>`}`,
  locked ? [{ label: 'Close', value: null }] : [{ label: fresh ? 'Skip' : 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], {
    onBody: (ev) => {
      const b = ev.target.closest('[data-src]'); if (!b) return;
      document.querySelectorAll('#srcList [data-book]').forEach((x) => { x.checked = b.dataset.src === 'all' || (b.dataset.src === 'phb' && /player.?s handbook/i.test(x.dataset.book)); });
    },
  });
  if (v !== 'ok') return;
  const picked = [...document.querySelectorAll('#srcList [data-book]:checked')].map((x) => x.dataset.book);
  const next = JSON.parse(JSON.stringify(CL()));
  next.allowedSources = picked.length === books.length ? null : picked;
  const pw2 = $('#srcPw2')?.value || '';
  delete next.sourcesLocked;   // the old DM-mode lock: replaced by the password
  const dmBox = $('#srcDmLock');
  if (dmBox) { if (dmBox.checked) next.sourcesLock = { ...dmLock }; else delete next.sourcesLock; }
  else if ($('#srcUnlock')?.checked) delete next.sourcesLock;
  else if (pw2) { const salt = Math.random().toString(36).slice(2, 10); next.sourcesLock = { salt, hash: await pwHash(pw2, salt) }; }
  next.stamps = { ...(next.stamps || {}) };
  const lost = [...used].filter((u) => !picked.some((p) => fold(p) === u));
  await apply({ character: next, events: [] });
  toast(`${next.allowedSources ? `${picked.length} book${picked.length === 1 ? '' : 's'}` : 'Every book'}${next.sourcesLock ? ', locked with a password' : ''}${lost.length ? '. Things already chosen from other books are kept.' : ''}`, '', 4500);
}

/** The DM's own control: how many items this character can attune to. Behind the DM's password: the books password
    on this sheet (or this device's, in DM mode), else a DM password made here for this sheet. */
async function attuneSlotsDialog() {
  const c = CL(), dev = state.dm ? await Store.getMeta('booksLock') : null;
  const locks = [c.sourcesLock, c.dmLock, dev].filter((l) => l?.hash && l?.salt);
  if (locks.length) {
    const pw = await askPassword('DM only', '<p>Your DM’s password, please.</p>');
    if (pw == null) return;
    let ok = false; for (const l of locks) if ((await pwHash(pw, l.salt)) === l.hash) { ok = true; break; }
    if (!ok) { toast('Wrong password', 'warn'); return; }
  } else {
    const pw = await askPassword('DM only: set a password', '<p>This sheet has no DM password yet. For the DM: make one now. It is asked for whenever this is changed.</p>', { confirm: true, min: 4 });
    if (pw == null) return;
    const salt = Math.random().toString(36).slice(2, 10);
    const next = JSON.parse(JSON.stringify(CL())); next.dmLock = { salt, hash: await pwHash(pw, salt) };
    await apply({ character: next, events: [] });
  }
  const cur = Q.attuneLimit(CL());
  const v = await ask('Attunement slots', `<p>How many magic items ${esc(CL().name)} can attune to at once. The rules say 3; some features and DM rewards change it.</p>
    <label>Slots <input id="attN" type="number" min="0" max="20" step="1" value="${cur}" class="num" style="width:90px"></label>
    ${CL().attuneSlots ? `<p class="small muted">Set by the DM${CL().attuneSlots.at ? ` on ${esc(CL().attuneSlots.at)}` : ''}.</p>` : ''}`,
  [...(CL().attuneSlots ? [{ label: 'Back to 3', value: 'reset' }] : []), { label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }]);
  if (!v) return;
  const next = JSON.parse(JSON.stringify(CL()));
  if (v === 'reset') delete next.attuneSlots;
  else { const n = Math.max(0, Math.min(20, Math.round(+$('#attN').value))); if (!Number.isFinite(n)) return; if (n === 3) delete next.attuneSlots; else next.attuneSlots = { n, at: new Date().toISOString().slice(0, 10) }; }
  await apply({ character: next, events: [] });
  toast(`Attunement slots: ${Q.attuneLimit(next)}`);
}

/** DM: one books password for this device. Only a salted hash is kept (here and on each locked character). */
async function booksPasswordDialog() {
  const cur = await Store.getMeta('booksLock');
  const others = state.chars.filter((c) => c.sourcesLock && (!cur || c.sourcesLock.hash !== cur.hash)).length;
  const v = await ask('Books password', `<p>Locks the list of books each player can use (Menu → Books this character can use), so only you can change it. ${cur ? 'A password is set on this device.' : 'None set on this device yet.'}</p>
    <label>Password <input id="bp1" type="password" autocomplete="new-password"></label><label>Again <input id="bp2" type="password" autocomplete="new-password"></label>
    <label class="row small"><input type="checkbox" id="bpAll" checked> Lock every character on this device with it now (${state.chars.length})${others ? `: replaces ${others} other lock${others === 1 ? '' : 's'}` : ''}</label>
    <p class="small muted">Not stored as typed: only a salted hash. Players' sheets get the lock with the character (sync or your export). It stops changes in the sheet; it isn't encryption.</p>`,
  [...(cur ? [{ label: 'Remove', value: 'rm', kind: 'danger' }] : []), { label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }]);
  if (v === 'rm') { await Store.setMeta('booksLock', null); state.booksPwSet = false; toast('Books password removed from this device (characters keep their locks until you change them)', '', 5000); return; }
  if (v !== 'ok') return;
  const a = $('#bp1').value, b = $('#bp2').value, all = $('#bpAll').checked;
  if (a.length < 4) { toast('At least 4 characters', 'warn'); return booksPasswordDialog(); }
  if (a !== b) { toast('The two passwords don’t match', 'warn'); return booksPasswordDialog(); }
  const salt = Math.random().toString(36).slice(2, 10), lock = { salt, hash: await pwHash(a, salt) };
  await Store.setMeta('booksLock', lock); state.booksPwSet = true;
  let n = 0;
  if (all) for (const c of state.chars) {
    const next = { ...JSON.parse(JSON.stringify(c)), sourcesLock: { ...lock } }; delete next.sourcesLocked;
    if (state.char && c.id === state.char.id) { state.char = next; await persist(); }
    else { next.savedAt = await Store.saveCharacter(next); state.chars[state.chars.indexOf(c)] = next; }
    n++;
  }
  if (n) scheduleSync();
  render();
  toast(`Books password saved${n ? `; ${n} character${n === 1 ? '' : 's'} locked` : ''}`, '', 4500);
}

async function openCharacters() {
  if (!state.chars.length) return newCharacterDialog();
  const rows = () => state.chars.map((c) => { let line = ''; try { const d = derive(c, state.lib); line = `Level ${d.totalLevel} ${d.classes.map((k) => k.cls).join('/')}`; } catch { /* ignore */ } return `<div class="opt-row"><button type="button" class="grow" data-open="${esc(c.id)}"><span><b>${esc(c.name)}</b> <span class="muted small">${esc(line)} · code ${codeOf(c.id)}</span></span><span class="muted small">${dateTime(c.savedAt)}</span></button></div>`; }).join('');
  const v = await ask('Characters', `<div class="choice" id="chList">${rows()}</div><p class="small muted">To delete a character: Menu ⋯ → Delete a character.</p>`, [{ label: 'New character', value: 'new' }, { label: 'Import character', value: 'import' }, { label: 'Close', value: null }],
    { onBody: (ev, finish) => { const b = ev.target.closest('[data-open]'); if (b) finish('open:' + b.dataset.open); const d = ev.target.closest('[data-del]'); if (d) finish('del:' + d.dataset.del); } });
  if (v === 'import') return importCharacter();
  if (v === 'new') return newCharacterDialog();
  if (v && v.startsWith('del:')) { await deleteCharacterDialog(v.slice(4)); return openCharacters(); }
  if (v && v.startsWith('open:')) { state.char = state.chars.find((c) => c.id === v.slice(5)); state.savedAt = state.char.savedAt; await Store.setMeta('lastChar', state.char.id); state.tab = 'features'; $('#main').style.display = ''; render(); }
}

async function deleteCharacterDialog(id) {
  const c = state.chars.find((x) => x.id === id); if (!c) return;
  const ok = await ask(`Delete ${c.name}?`, `<p>This removes <b>${esc(c.name)}</b> and its history from this device.</p>
    <label class="row"><input type="checkbox" id="delCopy" checked> Download a copy first (you can import it again)</label>
    ${state.sync?.token ? '<p class="small muted">Its file on GitHub is left alone: delete that on GitHub if you want it gone everywhere, or another device will bring it back.</p>' : ''}`,
  [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'danger' }]);
  if (!ok) return;
  if ($('#delCopy')?.checked) downloadJson(c, `${c.name.replace(/[^\w-]+/g, '_')}.json`);
  await Store.deleteCharacter(id);
  state.chars = state.chars.filter((x) => x.id !== id);
  if (state.char?.id === id) { state.char = state.chars[0] || null; state.savedAt = state.char?.savedAt || null; await Store.setMeta('lastChar', state.char?.id || null); }
  render();
  toast(`${esc(c.name)} deleted`);
}

async function openHistory() {
  const snaps = await Store.snapshots(CL().id);
  const gh = state.sync?.token ? [{ label: 'Versions on GitHub', value: 'gh' }] : [];
  if (!snaps.length) { if ((await ask('History', '<p class="muted">No earlier versions on this device yet. One is kept automatically before rests, battles ending, imports and other big changes.</p>', [...gh, { label: 'Close', value: null }])) === 'gh') return gitHubHistory(); return; }
  const v = await ask('History', `<p class="small muted">Kept on this device. Restoring keeps a copy of how things are now, so you can undo it.</p><div class="choice">${snaps.map((s) => `<button type="button" data-sid="${s.sid}"><span>${esc(s.reason)}</span><span class="muted small">${dateTime(s.at)}</span></button>`).join('')}</div>`,
    [...gh, { label: 'Close', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-sid]'); if (b) finish(+b.dataset.sid); } });
  if (v === 'gh') return gitHubHistory();
  if (!v) return;
  const snap = snaps.find((s) => s.sid === v);
  if (!(await ask('Restore', `<p>Go back to <b>${esc(snap.reason)}</b> (${dateTime(snap.at)})?</p>`, [{ label: 'Cancel', value: false }, { label: 'Restore', value: true, kind: 'primary' }]))) return;
  await apply({ character: snap.data, events: [] }, { snapshot: 'Before restoring ' + dateTime(snap.at) });
  toast('Restored');
}

/* ----- "Saved" means two things: on this device (every change, at once) and somewhere else (GitHub sync, or a
   downloaded copy). The header's Save button and the leave-the-page warning are about the second. ----- */
const backedUp = () => lsGet('backedUp', {});
function markBackedUp(c) { if (!c) return; const b = backedUp(); b[c.id] = c.savedAt || new Date().toISOString(); lsSet('backedUp', b); }
function unsaved(c = state.char) { if (!c || !c.savedAt) return false; const t = backedUp()[c.id]; return !t || t < c.savedAt; }
async function saveNow() {
  if (syncOn() && navigator.onLine) { toast('Syncing…', '', 1500); await runSync({ quiet: false }); if (!unsaved()) toast('Synced: your DM can see it'); return; }
  if (syncOn()) return toast('Offline: it syncs by itself when you’re back online. Backup saves a file now.', 'warn', 6000);
  const v = await ask('Sync isn’t on', `<p>This device doesn’t sync yet. The file your DM sends with sync switched on turns it on (Menu → Open a file), or set it up yourself.</p><p class="small muted">Backup saves a file of ${esc(state.char?.name || 'this character')} you can open on any device.</p>`,
    [{ label: 'Cancel', value: null }, { label: 'Backup instead', value: 'bk' }, { label: 'Set up sync', value: 'sync', kind: 'primary' }]);
  if (v === 'sync') return syncSettingsDialog();
  if (v === 'sheetVersion') return sheetVersionDialog();
  if (v !== 'bk') return;
  exportCharacter();
  toast(syncOn() ? 'Offline: downloaded a copy. It syncs when you’re back online.' : 'Downloaded a copy of this character. Import it on any device. (Turn on GitHub sync in the Menu to skip this.)', '', 6000);
}
/** Without GitHub sync, nothing is kept off this device: after a Long Rest, or when the sheet opens, a gentle
    reminder to save a copy (at most once a day per character, and only when there are changes since the last copy).
    The same file opens the character on another device (Menu → Open a file). */
async function backupReminder(when, tries = 0) {
  const c = state.char;
  if (!c || syncOn() || !unsaved(c)) return;
  // After whatever is showing (the rest summary) is closed.
  if (document.querySelector('dialog[open]')) { if (tries < 60) setTimeout(() => backupReminder(when, tries + 1), 1500); return; }
  const last = backedUp()[c.id], days = last ? Math.floor((Date.now() - Date.parse(last)) / 864e5) : null;
  if (when === 'open' && days !== null && days < 7) return;   // on opening: only once a week has gone by
  const nag = lsGet('backupNag', {}); if (nag[c.id] && Date.now() - nag[c.id] < 864e5) return;
  nag[c.id] = Date.now(); lsSet('backupNag', nag);
  const v = await ask('Save a copy?', `<p>${esc(c.name)} ${days === null ? 'has never been saved off this device' : `hasn't been saved off this device for ${days === 0 ? 'less than a day' : days + ' day' + (days === 1 ? '' : 's')}`}. If this ${/iphone|ipad|android/i.test(navigator.userAgent) ? 'phone' : 'device'} is lost or the browser clears its data, it's gone.</p>
    <p class="small muted">The file also opens ${esc(c.name)} on another device: send it to yourself, then on the other device Menu → Open a file. Sync with GitHub (Menu) does this by itself and keeps every device up to date.</p>`,
  [{ label: 'Not now', value: null }, { label: 'Save a copy', value: 'go', kind: 'primary' }]);
  if (v === 'go') { exportCharacter(); toast('Saved a copy. Keep it somewhere safe (Files, Drive, email to yourself).', '', 6000); }
}

function exportCharacter() {
  const c = CL();
  markBackedUp(c); setTimeout(renderSaveState, 0);
  const blob = new Blob([JSON.stringify({ format: 'elarun-character', version: 1, exportedAt: new Date().toISOString(), character: c }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fold(c.name).replace(/[^a-z0-9]+/g, '-') + '-character.json';
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ---------- levelling ---------- */
const KIND_ORDER = { equipment: 8, class0: -10, background: -9, species: -8, abilities: -7, languages: -6, castability: -1, subclass: 0, skills: 1, feat: 2, expertise: 3, choice: 4, tools: 5, spellpick: 6, spells: 7 };
/** The main button of a choice: Next while more steps follow in a run-through, Done on the last. */
const doneLabel = () => (state.inFlow && state.flowHasMore ? 'Next ▶' : 'Done');
// Getting started first, in order (class, then its subclass straight after, background, species, scores, languages); then the rest by level.
const FIRST = { class0: 0, subclass: 1, background: 2, species: 3, abilities: 4, languages: 5 };
const pendingSort = (a, b) => (FIRST[a.kind] ?? 9) - (FIRST[b.kind] ?? 9) || (a.levelIndex ?? -1) - (b.levelIndex ?? -1) || (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9);
/** Choices of the same sort shown and made together: all of a class's new spells, all musical instruments... */
const groupKey = (p) => p.kind === 'spells' ? 'spells:' + p.cls : p.kind === 'spirits' ? 'spirits:' + p.cls : p.kind === 'tools' && p.what ? 'tools:' + fold(p.what).replace(/s$/, '') + ':' + fold(p.feature || '') + ':' + (p.origin || p.levelIndex) : null;   // each source's instruments asked on their own, so it's clear which pick is which
function pendingGroup(p, list = CL().pending || []) {
  const k = groupKey(p);
  return k ? list.filter((x) => groupKey(x) === k).sort(pendingSort) : [p];
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function groupTitle(g) {
  const p = g[0];
  if (g.length === 1) return p.title;
  if (p.kind === 'spells') { const c = g.reduce((a, x) => a + (x.spells?.cantrips || 0), 0), n = g.reduce((a, x) => a + (x.spells?.prepared || 0), 0); return `${p.cls} spells: ${[c ? plural(c, 'cantrip') : '', n ? plural(n, 'spell') : ''].filter(Boolean).join(' and ')}`; }
  if (p.kind === 'tools') return `${p.what.replace(/s?$/, 's')}: choose ${g.reduce((a, x) => a + (x.count || 1), 0)}`;
  return p.title;
}
const groupWhere = (g) => { if (g[0].kind === 'spells' && g.every((x) => x.classLevel)) { const l = g.map((x) => x.classLevel); return `${g[0].cls} level${l.length > 1 ? 's' : ''} ${Math.min(...l)}${l.length > 1 ? '–' + Math.max(...l) : ''}`; } return [...new Set(g.map(pendingWhereShort))].join(', '); };
const pendingWhereShort = (p) => p.kind === 'spells' ? (p.classLevel ? `${p.cls} ${p.classLevel}` : p.cls) : p.cls && !p.origin ? `${p.cls}${p.classLevel ? ' ' + p.classLevel : ''}` : ((p.title || '').split(':')[0].replace(/\s*\(.*$/, '') || pendingWhere(p));
/** One line per group of choices: "7 Bard spells · 2 feats · Expertise". */
function pendingFlags(list) {
  const seen = new Set(), out = [];
  for (const p of list.slice().sort(pendingSort)) {
    if (seen.has(p.id)) continue;
    const g = pendingGroup(p, list); g.forEach((x) => seen.add(x.id));
    out.push(groupTitle(g));
  }
  return out;
}
const pendingWhere = (p) => p.build ? 'getting started' : p.origin ? ({ background: 'background', species: 'species' }[p.origin] || p.origin) : p.cls ? `${p.cls} level ${p.classLevel}` : '';

function pendingCardHtml() {
  const list = (state.char.pending || []).slice().sort(pendingSort);
  if (!list.length) return '';
  const seen = new Set(), rows = [];
  for (const p of list) { if (seen.has(p.id)) continue; const g = pendingGroup(p, list); g.forEach((x) => seen.add(x.id)); rows.push(g); }
  return `<div class="card todo"><h3><span class="grow">Choices to make</span><button data-act="levelPages">Level by level</button>${rows.length > 1 ? '<button data-act="resolveAll">Go through them</button>' : ''}</h3>${rows.map((g) => `<div class="track"><span><span class="name">${esc(groupTitle(g))}</span> <span class="sub">${esc(g.length > 1 ? groupWhere(g) : pendingWhere(g[0]))}</span></span><button class="primary" data-act="resolve" data-id="${esc(g[0].id)}">Choose</button></div>`).join('')}</div>`;
}

function levelCardHtml() {
  const c = state.char;
  const subs = D.classes.map((k) => {
    const sc = (c.subclasses || {})[k.cls] || k.subclass;
    const open = (c.pending || []).find((q) => q.kind === 'subclass' && q.cls === k.cls);
    return `<div class="track"><span><span class="name">${esc(k.cls)} ${k.level}</span> <span class="sub">${sc ? esc(sc) : k.level >= 3 ? 'no subclass yet' : 'subclass at level 3'}</span></span><span class="lv-btns"><button class="sm" data-act="clsChange" data-cls="${esc(k.cls)}">Change class</button>${sc ? `<button class="sm" data-act="subChange" data-cls="${esc(k.cls)}">Change subclass</button>` : ''}</span>${!sc && open ? `<button class="primary" data-act="resolve" data-id="${esc(open.id)}">Choose subclass</button>` : !sc && k.level >= 3 ? `<button class="primary" data-act="subReq" data-cls="${esc(k.cls)}">Choose subclass</button>` : ''}</div>`;
  }).join('');
  return `<div class="card"><h3><span class="grow">Level ${D.totalLevel}</span><button data-act="levelPages">Level by level</button><button data-act="levelDown" ${c.levels.length ? '' : 'disabled'}>Level down</button><button class="primary" data-act="levelUp">Level up</button></h3>
    ${subs}<p class="small muted">${c.levels.length ? c.levels.map((l, i) => `${i + 1}: ${esc(l.cls)}${l.hp?.method === 'roll' ? ` (rolled ${l.hp.value})` : ''}`).join(' · ') : 'No levels yet.'}</p></div>${classTablesHtml()}`;
}
/** Every level of a class, 1-20: what you have (✓) and what's ahead, each feature readable; the subclass's too,
 * or, before you choose one, every subclass you could pick with its features. */
async function roadmapDialog(cls) {
  const c = CL(), lib = LB(), k = D.classes.find((x) => x.cls === cls) || { cls, level: 0 };
  const sub = (c.subclasses || {})[cls] || k.subclass || null;
  const subs = sub ? [] : (lib.subclassesOf?.(cls) || []).filter(allowed).sort(bySub);
  const subRows = (e) => (e.sections || []).flatMap((s0) => s0.items || []).filter((i) => +i.level).sort((a, b) => a.level - b.level)
    .map((i) => `<details class="rm-f"><summary><span class="num muted">${i.level}</span> <b>${esc(i.name)}</b></summary><div class="txt">${esc(i.text || '')}</div></details>`).join('');
  const table = classTablesHtml(cls, { fade: false });
  await ask(`${cls}: levels 1-20`, `<p class="small muted">Tap a feature to read it${sub ? `; <span class="ct-key">${esc(sub)}</span> features in blue` : ''}. Your level is highlighted.</p>
    ${table || '<p class="muted">Your database has no table for this class.</p>'}
    ${subs.length ? `<h4 class="rm-h">Subclasses you could choose</h4>${subs.map((e) => `<details class="rm-sub"><summary><b>${esc(e.name)}</b>${e.fields?.Tagline ? ` <span class="muted small">${esc(e.fields.Tagline)}</span>` : ''}</summary>${e.text ? `<div class="txt small">${esc(e.text)}</div>` : ''}${subRows(e)}</details>`).join('')}` : ''}`,
  [{ label: 'Close', value: null, kind: 'primary' }], { onOpen: (b) => { const d = $('#dlg'); d.classList.add('wide'); d.addEventListener('close', () => d.classList.remove('wide'), { once: true }); const now = b.querySelector('tr.now'); if (now) now.scrollIntoView({ block: 'center' }); }, onBody: (ev) => { const l = ev.target.closest('[data-act="ctRead"]'); if (l) ctRead(l); } });
}
/** Each class's table as the database has it (and a subclass's, if it has one), this level's row picked out. */
function classTablesHtml(only = null, { fade = true } = {}) {
  const c = state.char, out = [];
  for (const k of D.classes.filter((x) => !only || x.cls === only)) {
    const sub = (c.subclasses || {})[k.cls] || k.subclass || null;
    for (const [name, e] of [[k.cls, resolve(c, LB(), 'class', k.cls).entry], [k.subclass, k.subclass ? resolve(c, LB(), 'subclass', k.subclass).entry : null]]) {
      const t = e?.table;
      if (!t?.headers?.length || !t.rows?.length) continue;
      // Spell slot columns ("1"…"9") under one heading, as the book prints them.
      const slotAt = t.headers.findIndex((h) => /^1$/.test(String(h).trim()));
      const fCol = t.headers.findIndex((h) => /feature/i.test(String(h)));
      const top = slotAt > 0 ? `<tr class="ct-grp">${t.headers.slice(0, slotAt).map(() => '<th></th>').join('')}<th colspan="${t.headers.length - slotAt}">Spell slots per spell level</th></tr>` : '';
      out.push(`<div class="ct-wrap"><div class="ct-h">${esc(name)}</div><div class="ct-scroll"><table class="ct"><thead>${top}<tr>${t.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr class="${+r[0] === k.level ? 'now' : +r[0] > k.level && fade ? 'later' : ''}" data-ctlv="${esc(r[0])}">${r.map((x, i) => `<td${i === fCol ? ' class="ct-f"' : ''}>${i === fCol && name === k.cls ? featCell(k.cls, +r[0], sub, x) : esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`);
    }
  }
  return out.join('');
}

/** A level's features in the class table, each one tappable to read; the subclass's added in its colour. */
function featCell(cls, lvl, sub, raw) {
  const fs = lvl ? L.classLevelFeatures(state.char, LB(), cls, lvl, sub) : [];
  if (!fs.length) return esc(raw);
  const links = fs.map((f, i) => `<button type="button" class="ct-link${f.kind === 'subclass' ? ' sub' : ''}" data-act="ctRead" data-cls="${esc(cls)}" data-lv="${lvl}" data-i="${i}">${esc(f.name)}</button>`);
  // "Subclass feature" with no subclass yet stays as words.
  if (!sub && /subclass feature/i.test(raw)) links.push('<span class="muted">Subclass feature</span>');
  return links.join('<span class="ct-sep">, </span>');
}
/** Open (or close) a feature's text in a row under its level. */
function ctRead(el) {
  const tr = el.closest('tr'), open = tr.nextElementSibling?.classList.contains('ct-read') ? tr.nextElementSibling : null;
  const key = `${el.dataset.lv}:${el.dataset.i}`;
  if (open) { open.remove(); tr.querySelectorAll('.ct-link').forEach((b) => b.classList.remove('on')); if (open.dataset.key === key) return; }
  const cls = el.dataset.cls, sub = (state.char.subclasses || {})[cls] || D.classes.find((k) => k.cls === cls)?.subclass || null;
  const f = L.classLevelFeatures(state.char, LB(), cls, +el.dataset.lv, sub)[+el.dataset.i]; if (!f) return;
  el.classList.add('on');
  tr.insertAdjacentHTML('afterend', `<tr class="ct-read" data-key="${key}"><td colspan="${tr.children.length}"><b>${esc(f.name)}</b>${f.kind === 'subclass' ? ` <span class="rm-tag">${esc(f.source)}</span>` : ''}<div class="txt">${esc(f.text || 'No text in your database.')}</div></td></tr>`);
}

const allowed = (e) => !state.char?.allowedSources || state.char.allowedSources.some((s) => fold(s) === fold(e.source || ''));
/** Anything from a book that isn't on this character's list: only after "Check with your DM". Resolves true to go ahead. */
async function offBookOk(list, what = '', { book = false } = {}) {
  const c = CL();
  const off = (list || []).filter((e) => e && c.allowedSources && !allowed(e));
  if (!off.length) return true;
  const books = [...new Set(off.map((e) => e.source || 'no book'))];
  const names = what || off.map((e) => e.name).join(', ');
  const v = await ask('Check with your DM', book ? `<p>Add <b>${esc(books[0])}</b> to this character’s books?</p><p>Only go ahead if your DM has agreed.</p>` : `<p><b>${esc(names)}</b> ${off.length > 1 && !what ? 'are' : 'is'} from <b>${esc(books.join(', '))}</b>, which isn’t on this character’s books.</p><p>Only go ahead if your DM has agreed.</p>`,
    [{ label: 'Cancel', value: null }, { label: 'My DM agreed', value: 'ok', kind: 'danger' }]);
  return v === 'ok';
}
/* Off-book picks inside an open picker: the first tap warns in place ("check with your DM"), the second goes ahead. */
document.addEventListener('click', (ev) => {
  const b = ev.target.closest?.('[data-offbook]');
  if (!b || b.dataset.warned) return;
  ev.preventDefault(); ev.stopImmediatePropagation();
  b.dataset.warned = '1';
  const row = b.closest('.opt-row, .row, details') || b.parentElement;
  row.insertAdjacentHTML('afterend', `<div class="offbook-note">⚠ From <b>${esc(b.dataset.offbook)}</b>, which isn’t on this character’s books. Check with your DM, then tap again to add it.</div>`);
  if (b.tagName === 'BUTTON') b.classList.add('offbook-armed');
}, true);
/** A to Z, with anything from a book off this character's list after the rest (shown faded). */
const bookSort = (x, y) => (!allowed(x) - !allowed(y)) || x.name.localeCompare(y.name);
const featText = (e) => [e?.text, ...(e?.sections || []).flatMap((s) => (s.items || []).map((i) => `${i.name}. ${i.text}`))].filter(Boolean).join('\n');

async function levelUpDialog(opts = {}) {
  const c = CL(), lib = LB();
  const room = 20 - D.totalLevel;
  if (room <= 0) { toast('Already level 20', 'warn'); return; }
  // 1. Which class, and how many levels.
  const current = D.classes.map((k) => k.cls);
  const known = (cls) => !!resolve(c, lib, 'class', cls).entry;
  // One per name: the entry the sheet will really use for it (as lib.find picks).
  const others = [...new Map(lib.all('class').filter(allowed).filter((e) => !current.some((x) => fold(x) === fold(e.name))).map((e) => [fold(e.name), lib.find('class', e.name) || e])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const libNote = `<p class="small muted lu-lib">${ico('fa:database')} From your library${state.libInfo?.exportedAt ? ` of ${esc(dateTime(state.libInfo.exportedAt))}` : state.libInfo?.loadedAt ? `, loaded ${esc(dateTime(state.libInfo.loadedAt))}` : ''}. A class missing or out of date? ${state.dm ? 'Load your newest DM database (Menu → Save, sync and files).' : 'Ask your DM to publish the library again, then Menu → Update library from GitHub.'}</p>`;
  // Classes in books this character's book list doesn't have (a book added to the database after the list was made):
  // shown, so they aren't silently missing, with a tap to allow the book.
  const hiddenCls = [...new Map(lib.all('class').filter((e) => !allowed(e) && !current.some((x) => fold(x) === fold(e.name))).map((e) => [fold(e.name), e])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const hiddenHtml = hiddenCls.length ? `<div class="lu-hidden"><p class="small muted">Not on this character's books (Menu → Books this character can use):</p><div class="choice">${hiddenCls.map((e) => `<button type="button" data-allowbook="${esc(e.source || '')}"><span>${esc(e.name)} <span class="muted small">${esc(e.source || 'no book')}</span></span><span class="small">Allow this book</span></button>`).join('')}</div></div>` : '';
  const rows = current.map((cls) => {
    const k = D.classes.find((x) => x.cls === cls);
    return `<button type="button" data-cls="${esc(cls)}" ${known(cls) ? '' : 'disabled'}><span><b>${esc(cls)}</b> ${k.level} → <span class="lu-to" data-from="${k.level}">${k.level + 1}</span></span><span class="muted small">${known(cls) ? '' : 'not in your database yet'}</span></button>`;
  }).join('');
  const multi = others.map((e) => {
    const chk = c.levels.length ? L.multiclassCheck(c, lib, D, e.name) : { ok: true, problems: [] };
    return `<button type="button" data-cls="${esc(e.name)}"><span>${esc(e.name)} <span class="muted small">${esc(e.source || '')}</span></span><span class="small ${chk.ok ? 'muted' : 'warn-text'}">${chk.ok ? (c.levels.length ? 'multiclass' : '') : esc(chk.problems.join('; '))}</span></button>`;
  }).join('');
  const startN = c.levels.length ? 1 : Math.max(1, Math.min(20, +opts.startLevel || 1));
  const howMany = `<label class="row lu-n">${c.levels.length ? 'Levels to add' : 'Starting level'} <input id="luN" type="number" inputmode="numeric" min="1" max="${room}" value="${startN}" style="width:80px"><span class="small muted">${c.levels.length ? `now level ${D.totalLevel}` : 'you can level up or down later'}</span></label>`;
  let n = startN;
  const cls = await ask(c.levels.length ? `Level up from ${D.totalLevel}` : 'Choose a class',
    howMany + (!c.levels.length ? `<div class="choice">${others.map((e) => `<button type="button" data-cls="${esc(e.name)}"><span><b>${esc(e.name)}</b> <span class="muted small">${esc(e.source || '')}</span></span><span class="muted small">d${hitDie(e) || '?'} · ${esc(e.fields?.['Primary Ability'] || '')}</span></button>`).join('')}</div>`
    : `${rows ? `<div class="choice">${rows}</div>` : ''}${others.length ? `<details><summary>A level in a new class (multiclass)</summary><p class="small muted">2024 rules: you need 13 or more in the primary ability of every class you have and of the new one. Your DM can allow it anyway.</p><div class="choice">${multi}</div></details>` : ''}`) + hiddenHtml + libNote,
    [...(opts.inFlow && state.flowCanBack ? [{ label: '◀ Back', value: '__back' }] : []), { label: 'Cancel', value: null }], {
      onOpen: (body) => body.querySelector('#luN').addEventListener('input', (e) => { n = Math.max(1, Math.min(room, Math.floor(+e.target.value || 1))); body.querySelectorAll('.lu-to').forEach((x) => { x.textContent = +x.dataset.from + n; }); }),
      onBody: (ev, finish) => { const a = ev.target.closest('[data-allowbook]'); if (a) return finish('__book:' + a.dataset.allowbook); const b = ev.target.closest('[data-cls]'); if (b && !b.disabled) finish(b.dataset.cls); },
    });
  if (cls === '__back') return 'back';
  if (cls && cls.startsWith('__book:')) {
    const book = cls.slice(7), locked = (!!c.sourcesLock && !state.srcOpen?.[c.id]) || (!!c.sourcesLocked && !c.sourcesLock && !state.dm);
    if (locked) { toast(`Your DM has locked this character's books. Unlock them in Menu → Books this character can use to add ${esc(book)}.`, 'warn', 7000); return levelUpDialog(opts); }
    if (!(await offBookOk([{ name: book, source: book }], '', { book: true }))) return levelUpDialog(opts);
    const next = JSON.parse(JSON.stringify(CL()));
    next.allowedSources = [...(next.allowedSources || []), book];
    apply({ character: next });
    toast(`${esc(book)} added to this character's books.`);
    return levelUpDialog(opts);
  }
  if (!cls) return;
  n = Math.max(1, Math.min(room, n));

  // 2. Hit points: the character's first level is always the maximum; each later level is average or rolled.
  const die = hitDie(resolve(c, lib, 'class', cls).entry) || 8, avg = Math.floor(die / 2) + 1, con = D.mods.CON;
  const extra = c.levels.length ? n : n - 1;   // levels that need an HP choice
  let hpMode = 'avg', rolled = null;
  if (extra > 0) {
    const body = () => extra === 1
      ? `<p>Hit points for this level: your d${die} plus Constitution (${sign(con)}).</p>
      <div class="choice"><label class="row"><input type="radio" name="hpm" value="avg" ${rolled === null ? 'checked' : ''}> Average: ${avg} ${sign(con)} = <b>${Math.max(1, avg + con)}</b></label>
      <label class="row"><input type="radio" name="hpm" value="roll" ${rolled !== null ? 'checked' : ''}> Roll: ${rolled === null ? `<button type="button" data-roll>Roll d${die}</button>` : `rolled <b>${rolled}</b> ${sign(con)} = <b>${Math.max(1, rolled + con)}</b>`}</label></div>
      <p class="small muted">Feats and traits that add HP per level (Tough, Dwarven Toughness) are added for you.</p>`
      : `<p>${c.levels.length ? `${n} levels of ${esc(cls)}` : `Levels 2 to ${n} of ${esc(cls)} (level 1 is the full d${die})`}: Hit Points for each.</p>
      <div class="choice"><label class="row"><input type="radio" name="hpm" value="avg" checked> Average each level: ${avg} ${sign(con)} = <b>${Math.max(1, avg + con)}</b></label>
      <label class="row"><input type="radio" name="hpm" value="roll"> Roll a d${die} for each level (rolled for you, shown afterwards)</label></div>`;
    const v = await ask(`${cls}: Hit Points`, body(), [{ label: 'Cancel', value: null }, { label: n > 1 ? `Take ${n} levels` : 'Take the level', value: 'go', kind: 'primary' }], {
      onBody: (ev) => { if (ev.target.closest('[data-roll]')) { rolled = rollDie(die); $('#dlgBody').innerHTML = body(); } },
    });
    if (v !== 'go') return;
    hpMode = document.querySelector('input[name="hpm"]:checked')?.value || 'avg';
  }

  // 3. Apply each level, then show what changed.
  let cur = c, first = null, last = null;
  const features = [], pending = [], trackers = [], rolls = [];
  for (let i = 0; i < n; i++) {
    let hp = { method: 'avg' };
    if (cur.levels.length && hpMode === 'roll') { const v = extra === 1 && rolled !== null ? rolled : rollDie(die); rolls.push(v); hp = { method: 'roll', value: v }; }
    const r = L.levelUp(cur, lib, cls, hp);
    cur = r.character; first = first || r; last = r;
    features.push(...r.features); pending.push(...r.pending); trackers.push(...r.trackers);
  }
  await apply({ character: cur, events: [] }, { snapshot: `Before level ${D.totalLevel + 1}` });
  if (n === 1) return levelSummary(last, opts);
  const sum = { ...last.summary };
  for (const k of ['pb', 'hpMax', 'totalLevel']) if (first.summary[k] && last.summary[k]) sum[k] = { from: first.summary[k].from, to: last.summary[k].to };
  const feats = features.length ? `<h4>New features</h4>${features.map((f) => `<details class="feat"><summary>${esc(f.name)} <span class="lv">${esc(f.source)}</span></summary><div class="txt rt">${renderDesc(f.text || 'No text in your database.')}</div></details>`).join('')}` : '';
  const choices = pending.length ? `<h4>To choose</h4><ul class="changes">${pendingFlags(pending).map((t) => `<li>${esc(t)}</li>`).join('')}</ul><p class="small muted">Flagged under <b>Choices to make</b> on your sheet until you've made them, in any order.</p>` : '';
  const v = await ask(`Now level ${D.totalLevel}: ${esc(cls)} ${D.classes.find((k) => k.cls === cls)?.level ?? ''}`,
    (rolls.length ? `<p class="small">HP rolls: ${rolls.map((x) => `<b>${x}</b>`).join(', ')} (each ${sign(con)})</p>` : '') + summaryHtml(sum, { trackers }) + feats + choices,
    pending.length && !opts.inFlow ? [{ label: 'Choose now', value: 'go' }, { label: 'OK', value: null, kind: 'primary' }] : [{ label: opts.inFlow ? 'Next ▶' : 'OK', value: null, kind: 'primary' }]);
  if (v === 'go') await resolveAll();
}

function summaryHtml(sum, extra = {}) {
  const out = [];
  if (sum.pb) out.push(`<li class="hl">Proficiency Bonus ${sign(sum.pb.from)} → <b>${sign(sum.pb.to)}</b> (saves, skills, attacks and spell DCs go up)</li>`);
  if (sum.hpMax && sum.hpMax.from !== sum.hpMax.to) out.push(`<li>HP maximum ${sum.hpMax.from} → <b>${sum.hpMax.to}</b></li>`);
  // A new spell level is the big news: a banner of its own, above the list.
  const newLv = (sum.slots || []).filter((x) => !+x.from && +x.to > 0);
  const banner = newLv.length ? `<div class="lv-new">✨ New: <b>${newLv.map((x) => `${ordinal(x.level)}-level`).join(' and ')} spells</b> unlocked${newLv.length === 1 ? ` (${newLv[0].to} slot${newLv[0].to > 1 ? 's' : ''})` : ''}. You can prepare and cast them now.</div>` : '';
  for (const x of sum.slots || []) if (!newLv.includes(x)) out.push(`<li class="hl">Level ${x.level} spell slots: ${x.from} → <b>${x.to}</b></li>`);
  if (sum.pact) out.push(`<li class="hl">Pact Magic: ${sum.pact.from ? `${sum.pact.from.count} × level ${sum.pact.from.level}` : 'none'} → <b>${sum.pact.to ? `${sum.pact.to.count} × level ${sum.pact.to.level}` : 'none'}</b></li>`);
  for (const x of sum.casting || []) out.push(`<li class="hl">Spellcasting (${esc(x.cls)}): spell save DC ${x.dc}, attack ${sign(x.attack)}</li>`);
  const oneClass = new Set((sum.columns || []).map((x) => x.cls)).size <= 1 && D.classes.length <= 1;
  for (const x of sum.columns || []) out.push(`<li>${oneClass || fold(x.name).startsWith(fold(x.cls)) ? '' : esc(x.cls) + ' '}${esc(x.name)}: ${esc(x.from ?? '–')} → <b>${esc(x.to ?? '–')}</b></li>`);
  const g = sum.grants || {};
  for (const k of ['armor', 'weapons', 'tools']) for (const x of g[k] || []) out.push(`<li>Proficiency: <b>${esc(x)}</b></li>`);
  for (const t of extra.trackers || []) out.push(`<li>New tracker: <b>${esc(t.label)}</b> (${resetLabel(t.reset)})</li>`);
  return banner + (out.length ? `<ul class="changes">${out.join('')}</ul>` : '');
}

async function levelSummary(r, opts = {}) {
  const feats = r.features.length ? `<h4>New features</h4>${r.features.map((f) => `<details class="feat"><summary>${esc(f.name)} <span class="lv">${esc(f.source)}</span></summary><div class="txt rt">${renderDesc(f.text || 'No text in your database.')}</div></details>`).join('')}` : '';
  const choices = r.pending.length ? `<h4>To choose</h4><ul class="changes">${pendingFlags(r.pending).map((t) => `<li>${esc(t)}</li>`).join('')}</ul><p class="small muted">Flagged under <b>Choices to make</b> on your sheet until you've made them, in any order.</p>` : '';
  const v = await ask(`Level ${r.summary.totalLevel?.to ?? r.character.levels.length}: ${r.character.levels[r.levelIndex].cls} ${L.classLevelAt(r.character, r.levelIndex)}`,
    summaryHtml(r.summary, { trackers: r.trackers }) + feats + choices,
    r.pending.length && !opts.inFlow ? [{ label: 'Choose now', value: 'go' }, { label: 'OK', value: null, kind: 'primary' }] : [{ label: opts.inFlow ? 'Next ▶' : 'OK', value: null, kind: 'primary' }]);
  if (v === 'go') await resolveAll();
}

/** Go through every choice in order. ◀ Back undoes the last step and opens it again; Skip ▶ leaves it for later. */
async function resolveAll(opts = {}) {
  const sorted = () => (CL().pending || []).filter((x) => !opts.kinds || opts.kinds.includes(x.kind)).sort(pendingSort);
  const hist = [], seen = new Set();
  state.inFlow = true;
  try {
    let p = sorted()[0];
    while (p) {
      state.flowCanBack = hist.length > 0 || !!opts.onBack;
      { const g = new Set(pendingGroup(p).map((x) => x.id)); state.flowHasMore = sorted().some((x) => !g.has(x.id) && !seen.has(x.id)); }
      const before = JSON.parse(JSON.stringify(CL()));
      const done = await resolvePending(p.id);
      if (done === 'stop') return;
      if (done === 'back') {
        const prev = hist.pop();
        if (prev) {
          state.char = prev.before; await persist(); render();
          seen.delete(prev.id);
          p = (CL().pending || []).find((x) => x.id === prev.id) || sorted().find((x) => !seen.has(x.id));
          continue;
        }
        // Back from the first step: the step before the flow (the books to use).
        if (opts.onBack) { await opts.onBack(); p = (CL().pending || []).find((x) => x.id === p.id) || sorted().find((x) => !seen.has(x.id)); continue; }
      }
      hist.push({ id: p.id, before });
      for (const x of pendingGroup(p, before.pending || [])) seen.add(x.id);
      p = sorted().find((x) => !seen.has(x.id));
    }
  } finally { state.inFlow = false; state.flowCanBack = false; }
}

async function levelDownDialog() {
  const c = CL();
  if (!c.levels.length) return;
  let n = 1;
  const preview = (k) => {
    let cur = c; const lost = [], undone = [], removed = [];
    for (let i = 0; i < k && cur.levels.length; i++) { const r = L.levelDown(cur, LB()); cur = r.character; lost.push(...r.summary.lost); undone.push(...r.undone); removed.push(r.removed.cls); }
    return { cur, lost, undone, removed };
  };
  const prev = () => {
    const x = preview(n);
    return `<p>Level ${D.totalLevel} → <b>${D.totalLevel - n}</b>. Removes ${x.removed.map((k, i) => `level ${D.totalLevel - i} (${esc(k)})`).join(', ')}.</p>
      ${x.lost.length ? `<h4>Features you lose</h4><ul class="changes">${x.lost.map((f) => `<li>${esc(f.name)} <span class="muted small">${esc(f.from)}</span></li>`).join('')}</ul>` : ''}
      ${x.undone.length ? `<h4>Choices undone</h4><ul class="changes">${x.undone.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}`;
  };
  const body = `<label class="row">Levels to remove <input id="ldN" type="number" inputmode="numeric" min="1" max="${c.levels.length}" value="${n}" style="width:80px"></label>
    <div id="ldPrev">${prev()}</div><p class="small muted">A copy is kept in History. Level up again any time.</p>`;
  const upd = (e) => { if (e.target.id !== 'ldN' || e.target.value === '') return; n = Math.max(1, Math.min(c.levels.length, Math.floor(+e.target.value || 1))); $('#ldPrev').innerHTML = prev(); };
  const ok = await ask('Level down', body, [{ label: 'Cancel', value: false }, { label: 'Remove levels', value: true, kind: 'danger' }], {
    onOpen: (b) => { b.addEventListener('input', upd); b.addEventListener('change', upd); },
  });
  if (!ok) return;
  const from = D.totalLevel;
  await apply({ character: preview(n).cur, events: [] }, { snapshot: `Before level down from ${from}` });
  toast(`Now level ${D.totalLevel}`);
}

/** Open the right chooser for a pending choice. Resolves 'done', 'later' or 'stop'. */
async function resolvePending(id) {
  const p = (CL().pending || []).find((x) => x.id === id);
  if (!p) return 'done';
  const dmNote = p.dmNote ? `<div class="banner small"><b>Your DM:</b> ${esc(p.dmNote)}</div>` : '';
  const about = dmNote + (p.text ? `<details class="feat about"${String(p.text).length < 600 ? ' open' : ''}><summary>What ${esc(p.feature)} says</summary><div class="txt rt">${renderDesc(p.text)}</div></details>` : '');
  const later = state.inFlow
    ? [...(state.flowCanBack ? [{ label: '◀ Back', value: 'back' }] : []), { label: 'Stop for now', value: 'stop' }, { label: 'Skip', value: 'later' }]
    : [{ label: 'Stop for now', value: 'stop' }, { label: 'Later', value: 'later' }];
  const run = { subclass: chooseSubclassDialog, feat: chooseFeatDialog, expertise: chooseSkillsDialog, skills: chooseSkillsDialog, choice: chooseOptionsDialog, spells: chooseSpellsDialog,
    confirm: confirmDialog, tools: chooseToolsDialog, spellpick: pickSpellsDialog, castability: castAbilityDialog, equipment: startingEquipmentDialog,
    class0: async () => { const before = CL().levels.length; const r = await levelUpDialog({ inFlow: true }); if (r === 'back') return 'back'; return CL().levels.length > before ? 'done' : 'later'; },
    background: chooseBackgroundDialog, species: chooseSpeciesDialog, abilities: (q) => abilitiesDialog(q), languages: languagesDialog, spirits: chooseSpiritsDialog }[p.kind];
  return run ? run(p, about, later, pendingGroup(p)) : 'later';
}

/** Change class: which class (if more than one), the new one, what goes; then its choices, as a level up. */
async function changeClassDialog(from) {
  const c = CL(), lib = LB();
  const have = [...new Set((c.levels || []).map((l) => l.cls))];
  if (!from) {
    if (have.length > 1) {
      const v = await ask('Change class', `<p>Which class?</p><div class="choice">${have.map((k) => `<button type="button" data-c="${esc(k)}"><span><b>${esc(k)}</b> <span class="muted small">level ${c.levels.filter((l) => l.cls === k).length}</span></span></button>`).join('')}</div>`,
        [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-c]'); if (b) finish(b.dataset.c); } });
      if (!v) return;
      from = v;
    } else from = have[0];
  }
  if (!from) return;
  const n = c.levels.filter((l) => l.cls === from).length;
  const pool = lib.all('class').filter(allowed).filter((e) => fold(e.name) !== fold(from));
  const opts = [...new Map(pool.map((e) => [fold(e.name), e])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const to = await ask(`Change ${esc(from)}`, `<p>Your ${n} ${esc(from)} level${n > 1 ? 's' : ''} become levels of:</p><div class="choice">${opts.map((e) => `<button type="button" data-to="${esc(e.name)}"><span><b>${esc(e.name)}</b> <span class="muted small">${esc(e.source || '')}</span></span><span class="muted small">${esc(e.fields?.['Hit Point Die'] || '')}</span></button>`).join('') || '<p class="muted">No other classes in your database.</p>'}</div>`,
    [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-to]'); if (b) finish(b.dataset.to); } });
  if (!to) return;
  const r = L.changeClass(CL(), lib, from, to);
  const old = !(c.levels || []).some((l) => Object.keys(l.choices || {}).length);
  const ok = await ask(`${esc(from)} → ${esc(to)}`, `<p>Everything your ${esc(from)} levels gave goes${r.removed.length ? ':' : '.'}</p>${r.removed.length ? `<ul class="changes small">${r.removed.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    <p>You keep your items, gold, background, species, HP rolls and anything from other classes. ${r.pending.length ? `Then you choose what ${esc(to)} brings at each level (${r.pending.length} choice${r.pending.length > 1 ? 's' : ''}), as on a level up.` : ''}</p>
    ${old ? `<div class="banner small">This character came from the old sheet, which didn't record which level gave what. Ability Score Improvements, feats, skills and Expertise from your ${esc(from)} levels stay: if a new choice repeats one, change it or skip it.</div>` : ''}
    <p class="small muted">A copy is kept in History.</p>`,
    [{ label: 'Cancel', value: false }, { label: `Change to ${esc(to)}`, value: true, kind: 'primary' }]);
  if (!ok) return;
  state.tkChecked?.delete(c.id);
  await apply({ character: r.character, events: [] }, { snapshot: `Before changing ${from} to ${to}` });
  toast(`${esc(from)} is now ${esc(to)}`);
  if (r.pending.length && await ask('Choices to make', `<ul class="changes">${pendingFlags(r.pending).map((t) => `<li>${esc(t)}</li>`).join('')}</ul><p class="small muted">Flagged under <b>Choices to make</b> until you've made them.</p>`, [{ label: 'Later', value: false }, { label: 'Choose now', value: true, kind: 'primary' }])) await resolveAll();
}

/** Change subclass: pick the class (if more than one has a subclass), say what goes, then choose the new one.
    Cancelling the new choice puts the old subclass back as it was. */
async function changeSubclassDialog(cls) {
  const have = Object.keys(CL().subclasses || {});
  if (!cls) {
    if (have.length > 1) {
      const v = await ask('Change subclass', `<div class="choice">${have.map((k) => `<button type="button" data-c="${esc(k)}"><span><b>${esc(k)}</b> <span class="muted small">${esc(CL().subclasses[k])}</span></span></button>`).join('')}</div>`,
        [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-c]'); if (b) finish(b.dataset.c); } });
      if (!v) return;
      cls = v;
    } else cls = have[0];
  }
  if (!cls) return;
  const before = CL(), old = before.subclasses?.[cls];
  const r = L.changeSubclass(before, LB(), cls);
  if (!r.pending) { toast(`${esc(cls)} gets its subclass at level ${r.needLevel || 3}`, 'warn'); return; }
  const ok = await ask(`Change ${esc(old)}`, `<p>Choose a new ${esc(cls)} subclass. Everything ${esc(old)} gave goes${r.removed?.length ? `: <span class="small">${esc(r.removed.join(', '))}</span>` : ''}. Your other choices stay.</p><p class="small muted">A copy is kept in History, and cancelling the next step keeps ${esc(old)}.</p>`,
    [{ label: 'Cancel', value: false }, { label: 'Choose new subclass', value: true, kind: 'primary' }]);
  if (!ok) return;
  state.char = r.character; render();
  const p = (CL().pending || []).find((x) => x.id === r.pending.id);
  const v = await chooseSubclassDialog(p, '', [{ label: 'Cancel', value: 'later' }], { snapshotOf: before });
  if (v !== 'done') { state.char = before; await persist(); render(); toast(`Kept ${esc(old)}`); }
}

async function chooseSubclassDialog(p, about, later, opts = {}) {
  const lib = LB();
  const subs = lib.subclassesOf(p.cls).filter(allowed).sort(bySub);
  if (!subs.length) { await ask(p.title, `<p>Your database has no ${esc(p.cls)} subclasses yet.</p>`, later); return 'later'; }
  const v = await ask(p.title, `${about}<div class="choice">${subs.map((e) => `<details class="opt"><summary><span><b>${esc(e.name)}</b> <span class="muted small">${esc(e.source || '')}</span></span></summary>
      ${e.fields?.Tagline ? `<p class="muted">${esc(e.fields.Tagline)}</p>` : ''}<ul class="small">${(e.sections || []).flatMap((s) => s.items || []).filter((i) => +i.level).map((i) => `<li>${esc(i.name)} <span class="muted">level ${i.level}</span></li>`).join('')}</ul>
      <button type="button" class="primary" data-sub="${esc(e.name)}">Choose ${esc(e.name)}</button></details>`).join('')}</div>`, later,
  { onBody: (ev, finish) => { const b = ev.target.closest('[data-sub]'); if (b) finish('sub:' + b.dataset.sub); } });
  if (!v || !v.startsWith('sub:')) return v || 'later';
  const r = L.chooseSubclass(CL(), lib, p.id, v.slice(4));
  if (opts.snapshotOf) await Store.snapshot(opts.snapshotOf, `Before changing to ${v.slice(4)}`);
  await apply({ character: r.character, events: [] }, opts.snapshotOf ? {} : { snapshot: `Before choosing ${v.slice(4)}` });
  const bits = [r.gained.length ? `<h4>Features</h4><ul class="changes">${r.gained.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '',
    r.casting.length ? summaryHtml({ casting: r.casting }) : '', r.trackers.length ? summaryHtml({}, { trackers: r.trackers }) : '',
    r.pending.length ? `<h4>New choices</h4><ul class="changes">${r.pending.map((x) => `<li>${esc(x.title)}</li>`).join('')}</ul>` : ''].join('');
  if (bits) await ask(v.slice(4), bits);
  return 'done';
}

async function chooseFeatDialog(p, about, later) {
  const lib = LB(), c = CL();
  let showAll = false, q = '';
  const cats = p.categories || [];
  const pool = () => lib.all('feat').filter((e) => showAll || allowed(e))
    .filter((e) => !q || fold(e.name).includes(fold(q)))
    .filter((e) => showAll || !cats.length || e.name === p.suggest || cats.includes(e.fields?.Category))
    .filter((e) => showAll || !p.only || p.only.includes(e.name))   // the feature names its options (College of Swords: Dueling or Two-Weapon Fighting)
    .map((e) => ({ e, qual: L.featQualifies(c, lib, D, e), rank: e.name === p.suggest ? -1 : cats.includes(e.fields?.Category) ? cats.indexOf(e.fields.Category) : 99 }))
    .sort((a, b) => (a.rank === -1 ? -1 : b.rank === -1 ? 1 : 0) || (b.qual.ok - a.qual.ok) || (a.rank - b.rank) || a.e.name.localeCompare(b.e.name));
  const mineOf = (e) => (c.feats || []).filter((f) => L.featKey(f.name) === L.featKey(e.name));
  const haveHtml = (e) => { const m = mineOf(e); if (!m.length) return ''; const sp = characterSpells(c, lib);
    return `<div class="banner">You have ${m.map((f) => { const ls = featSpellList({ from: f.name }); const names = sp.filter((s) => L.featKey(s.from) === L.featKey(f.name) && (!ls || !featSpellList(s) || featSpellList(s) === ls)).map((s) => s.name);
      return `<b>${esc(f.name)}</b>${ls ? ` (${esc(ls)} list)` : ''}${names.length ? `: ${esc(names.join(', '))}` : ''}`; }).join('; ')}.${L.featRepeatable(e) ? ' You can take it again: choose a different list.' : ''}</div>`; };
  const featRow = ({ e, qual }) => `<details class="opt ${qual.ok ? '' : 'no'}"><summary><span><b>${esc(e.name)}</b> <span class="muted small">${esc(e.source || '')}</span>${allowed(e) ? '' : ' <span class="pill sm warn-text">Not on your books</span>'}${mineOf(e).length ? ' <span class="pill sm">Taken</span>' : ''}</span><span class="small ${qual.ok ? 'muted' : 'warn-text'}">${qual.ok ? (qual.unchecked.length ? 'check: ' + esc(qual.unchecked.join(', ')) : '') : 'needs ' + esc(qual.reasons.join(', '))}</span></summary>
      ${haveHtml(e)}${e.fields?.Prerequisite ? `<p class="small muted">Prerequisite: ${esc(e.fields.Prerequisite)}</p>` : ''}<div class="txt rt">${renderDesc(featText(e))}</div>
      <button type="button" class="primary" data-feat="${esc(e.id)}" ${qual.ok || showAll ? '' : 'disabled'}>Take ${esc(e.name)}</button></details>`;
  // Grouped by category, each A to Z: the suggested feat (Ability Score Improvement) first, then the categories this
  // choice allows in their order, then the rest. Feats you don't qualify for stay in place, greyed.
  const list = () => {
    const rows = [...new Map(pool().map((x) => [fold(x.e.name), x])).values()].sort((a, b) => a.e.name.localeCompare(b.e.name));
    const sug = rows.filter((x) => x.rank === -1);
    const groups = new Map();
    for (const x of rows) { if (x.rank === -1) continue; const g = x.e.fields?.Category || 'Other'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); }
    // The choice's own categories first; then the 2024 order: Origin, General, Fighting Style, Epic Boon.
    const STD = ['Origin Feat', 'General Feat', 'Fighting Style Feat', 'Epic Boon Feat'];
    const order = [...groups.keys()].sort((a, b) => ((cats.indexOf(a) + 1 || 99) - (cats.indexOf(b) + 1 || 99)) || ((STD.indexOf(a) + 1 || 50) - (STD.indexOf(b) + 1 || 50)) || a.localeCompare(b));
    const html = (sug.length ? `<h4 class="small muted">Suggested</h4>${sug.map(featRow).join('')}` : '') + order.map((g) => `<h4 class="small muted">${esc(g.replace(/\s*Feat$/i, ''))} feats <span class="muted">${groups.get(g).length}</span></h4>${groups.get(g).map(featRow).join('')}`).join('');
    return html || '<p class="muted">No matches.</p>';
  };
  const v = await ask(p.title, `${about}<input id="ftPickQ" type="search" placeholder="Search feats" aria-label="Search feats">
    <div id="ftList" class="choice">${list()}</div>
    <button type="button" class="link-btn ft-all" id="ftAll">Show other books, and let me take feats I don't qualify for (with your DM's say-so)</button>`, later, {
    onOpen: (body) => {
      body.querySelector('#ftPickQ').addEventListener('input', (e) => { q = e.target.value; body.querySelector('#ftList').innerHTML = list(); });
      body.querySelector('#ftAll').addEventListener('click', (e) => { showAll = !showAll; e.currentTarget.textContent = showAll ? 'Back to the feats you can take from your books' : 'Show other books, and let me take feats I don\'t qualify for (with your DM\'s say-so)'; body.querySelector('#ftList').innerHTML = list(); });
    },
    onBody: (ev, finish) => { const b = ev.target.closest('[data-feat]'); if (b && !b.disabled) finish('feat:' + b.dataset.feat); },
  });
  if (!v || !v.startsWith('feat:')) return v || 'later';
  const e = lib.byId(v.slice(5));
  if (!(await offBookOk([e]))) return 'later';
  const rule = L.featAbilityRule(e);
  let inc = [];
  if (rule) { inc = await abilityIncreaseDialog(e, rule); if (!inc) return 'later'; }
  await apply({ character: L.chooseFeat(CL(), lib, p.id, e.name, inc).character, events: [] }, { snapshot: `Before taking ${e.name}` });
  toast(`Took ${e.name}${inc.length ? ': ' + inc.map((x) => `${x.ab} +${x.value}`).join(', ') : ''}`);
  return 'done';
}

/** Ability increases for a feat. Resolves [{ ab, value }] or null if cancelled. */
async function abilityIncreaseDialog(e, rule) {
  const cur = D.scores;
  const opt = (ab, add) => `<option value="${ab}" ${cur[ab] + add > rule.max ? 'disabled' : ''}>${ABILITY_NAMES[ab]} (${cur[ab]} → ${Math.min(rule.max, cur[ab] + add)})</option>`;
  const sel = (id, add, abs = rule.abilities) => `<select id="${id}">${abs.map((ab) => opt(ab, add)).join('')}</select>`;
  const html = rule.mode === 'asi'
    ? `<label class="row"><input type="radio" name="asim" value="two" checked> +2 to one: ${sel('asA', 2)}</label>
       <label class="row"><input type="radio" name="asim" value="one"> +1 to two: ${sel('asB', 1)} ${sel('asC', 1).replace('<option value="DEX"', '<option selected value="DEX"')}</label>`
    : `<label>+${rule.amount}: ${sel('asA', rule.amount, rule.saveProf ? rule.abilities.filter((ab) => !D.saves[ab]?.prof) : rule.abilities)}</label>${rule.saveProf ? '<p class="small">You also gain proficiency in that ability’s saving throw.</p>' : ''}`;
  const v = await ask(`${e.name}: ability scores`, `${html}<p class="small muted">Not above ${rule.max}.</p>`, [{ label: 'Cancel', value: null }, { label: 'Done', value: true, kind: 'primary' }]);
  if (!v) return null;
  if (rule.mode === 'asi' && document.querySelector('input[name="asim"]:checked')?.value === 'one') {
    const a = $('#asB').value, b = $('#asC').value;
    if (a === b) return [{ ab: a, value: Math.min(2, rule.max - cur[a]) }];
    return [{ ab: a, value: 1 }, { ab: b, value: 1 }];
  }
  const a = $('#asA').value, amount = rule.mode === 'asi' ? 2 : rule.amount;
  return [{ ab: a, value: Math.max(0, Math.min(amount, rule.max - cur[a])) }];
}

async function chooseSkillsDialog(p, about, later) {
  const expertise = p.kind === 'expertise';
  const all = (expertise ? Object.entries(D.skills).filter(([, s]) => s.prof >= 1).map(([n]) => n).filter((n) => !p.from || p.from.includes(n)) : [...(p.from || Object.keys(SKILLS))]).sort((a, b) => a.localeCompare(b));
  // Observant, Keen Mind: a skill you already have can still be picked, for Expertise.
  const taken = (n) => (expertise || p.expertIfHave ? D.skills[n]?.prof === 2 : !!D.skills[n]?.prof);
  const skills = all.filter((n) => !taken(n));
  const need = p.tools ? p.count : Math.min(p.count, skills.length);
  const html = `${about}<p><b>${expertise ? `Pick ${p.count} skill${p.count > 1 ? 's' : ''} to gain Expertise in` : `Pick ${p.count} skill${p.count > 1 ? 's' : ''} to become proficient in`}</b>${expertise ? ' (your Proficiency Bonus is doubled for them)' : ''}. Tick ${p.count > 1 ? 'them' : 'one'}, then Done.</p>
    <div class="choice">${all.map((n) => `<label class="row"><input type="checkbox" data-sk="${esc(n)}" ${taken(n) ? 'disabled checked' : ''}> ${esc(n)} <span class="muted small">${D.skills[n]?.ab || ''} ${D.skills[n] ? sign(D.skills[n].bonus) : ''}</span>${taken(n) ? ` <span class="muted small">(${expertise ? 'already Expertise' : 'already proficient'})</span>` : ''}</label>`).join('') || '<p class="muted">No skills to choose from.</p>'}</div>
    ${p.tools ? `<p class="small">Or tools instead (one per line), each counting as one of the ${p.count}:</p><textarea id="skTools" style="min-height:50px" placeholder="For example: Thieves’ Tools"></textarea>` : ''}`;
  const toolList = () => String($('#skTools')?.value || '').split(/\n|,/).map((x) => x.trim()).filter(Boolean);
  const picked = () => [...document.querySelectorAll('#dlgBody [data-sk]:checked')].map((x) => x.dataset.sk).filter((n) => !taken(n));
  const v = await ask(p.title, html, [...later, { label: doneLabel(), value: 'ok', kind: 'primary' }], {
    onOpen: (body) => { const upd = () => {
      const n = picked().length + toolList().length;
      body.querySelectorAll('[data-sk]').forEach((x) => { x.disabled = taken(x.dataset.sk) || (!x.checked && n >= need); });
    }; body.addEventListener('change', upd); body.addEventListener('input', upd); },
  });
  if (v !== 'ok') return v || 'later';
  const tools = toolList().slice(0, Math.max(0, need - picked().length));
  const list = picked();
  if (list.length + tools.length < need && !(await ask('Fewer than allowed', `<p>You picked ${list.length} of ${need}. Finish anyway?</p>`, [{ label: 'Back', value: false }, { label: 'Finish', value: true, kind: 'primary' }]))) return chooseSkillsDialog(p, about, later);
  await apply({ character: (expertise ? L.chooseExpertise(CL(), p.id, list) : L.chooseSkills(CL(), p.id, list, tools)).character, events: [] });
  return 'done';
}

async function chooseOptionsDialog(p, about, later) {
  const have = new Set((CL().custom?.features || []).filter((f) => f.group === p.feature).map((f) => fold(f.name)));
  const again = (o) => /more than once|repeatable/i.test(o.text || '');
  // A feat's Weapon Mastery (Weapon Master): the weapons with a mastery property, from your database.
  // "provided you have proficiency with it": the weapons you're proficient with first, the others marked.
  const wm = p.what === 'weapon mastery', wt = wm ? Q.equipmentTables(LB()) : null;
  const wprof = (o) => !wm || Q.weaponProficient(profsOf().weapons || [], Q.mundane(wt, o.name));
  const opts = (p.options || (wm ? (L.masteryOptions(LB()) || []).map((o) => ({ ...o, cost: null, mastery: o.cost, notProf: !wprof(o) })) : null) || []).filter((o) => !have.has(fold(o.name)) || again(o)).sort((a, b) => (a.notProf ? 1 : 0) - (b.notProf ? 1 : 0) || a.name.localeCompare(b.name));
  const totalLevel = (CL().levels || []).length;
  const cando = (o) => !o.prereq || !p.cls || L.optionLevelOk(o, p.cls, p.classLevel, totalLevel);
  const optRow = (o, i) => {
    const ok = cando(o);
    return `<div class="opt-row ${ok ? '' : 'no'}"><input type="checkbox" data-op="${i}" aria-label="${esc(o.name)}" ${ok ? '' : 'disabled data-locked'}><details class="opt"><summary><span><b>${esc(o.name)}</b>${have.has(fold(o.name)) ? ' <span class="muted small">(again)</span>' : ''}${o.prereq ? `<span class="small ${ok ? 'muted' : 'warn-text'}" style="display:block">Prerequisite: ${esc(o.prereq)}</span>` : ''}${o.mastery ? `<span class="small muted" style="display:block">${esc(o.mastery)}${o.notProf ? ' · <span class="warn-text">not proficient: the mastery needs proficiency with it</span>' : ''}</span>` : ''}${o.cost ? `<span class="small muted" style="display:block">Cost: ${esc(o.cost)}</span>` : ''}</span><span class="info" aria-hidden="true">i</span></summary><div class="txt rt">${renderDesc(o.text || 'No description in your database.')}</div></details></div>`;
  };
  const html = `${about}${opts.length ? `<p>Choose ${p.count}${have.size ? ` (you already have ${have.size})` : ''}. Tap a name to read it.</p><div class="choice">${opts.map(optRow).join('')}</div>${opts.some((o) => !cando(o)) ? '<p class="small muted">Greyed-out options need a higher level. Other prerequisites (a pact, a cantrip) are shown for you to check.</p>' : ''}` : `<p>Your database doesn't list the options for this, so write down what you chose (it goes on your Features).</p>`}
    <label class="small">Notes${opts.length ? ' (optional)' : ''}<textarea id="opNote" style="min-height:60px" placeholder="${opts.length ? '' : 'For example: Agonizing Blast, Pact of the Tome'}"></textarea></label>`;
  const picked = () => [...document.querySelectorAll('#dlgBody [data-op]:checked')].map((x) => opts[+x.dataset.op]);
  const v = await ask(p.title, html, [...later, { label: doneLabel(), value: 'ok', kind: 'primary' }], {
    onOpen: (body) => body.addEventListener('change', () => {
      const n = picked().length;
      body.querySelectorAll('[data-op]').forEach((x) => { x.disabled = x.hasAttribute('data-locked') || (!x.checked && n >= p.count); });
    }),
  });
  if (v !== 'ok') return v || 'later';
  const picks = picked(), note = $('#opNote')?.value || '';
  if (!picks.length && !note.trim() && !(await ask('Nothing chosen', '<p>Mark this as done without recording a choice?</p>', [{ label: 'Back', value: false }, { label: 'Mark done', value: true, kind: 'primary' }]))) return chooseOptionsDialog(p, about, later);
  let next = L.chooseOptions(CL(), p.id, picks, note).character;
  // A species choice: size sets the character's size; a lineage, legacy or ancestry brings its spells and uses.
  if (p.origin === 'species' && p.feature === 'Size' && picks[0]) next = { ...next, size: picks[0].name };
  else if (p.origin === 'species') for (const o of picks) next = B.applySpeciesOption(next, LB(), o);
  await apply({ character: next, events: [] });
  return 'done';
}

/** The highest spell level a class can prepare by itself (2024 multiclassing: each class's spells as if single-classed). */
function classMaxSpell(cls) {
  const k = D.classes.find((x) => x.cls === cls), e = resolve(CL(), LB(), 'class', cls).entry, cast = D.casting.find((x) => x.cls === cls);
  if (!k || !e || !cast) return maxSpellLevel(D);
  if (cast.type === 'pact') return pactSlots(e, k.level)?.level || 1;
  const t = tableSlots(e, k.level);
  return t && t.length ? t.length : maxSpellLevel(D);
}

/** A spell's line in a picker: level, school, casting time and the C / R flags, with its description to open. */
/* The spell finder used by the pickers: level chips, quick filters, and what's picked so far. */
function finderBarHtml(levels, sel, { showLevels = true } = {}) {
  const lv = showLevels && levels.length > 1 ? `<div class="sf-row">${[['', 'All'], ...levels.map((l) => [String(l), l ? `Level ${l}` : 'Cantrips'])].map(([k, l]) => `<button type="button" class="sf-chip${String(sel.lv ?? '') === k ? ' on' : ''}" data-sf-lv="${k}">${l}</button>`).join('')}</div>` : '';
  return `${lv}<div class="sf-row">${SPELL_FILTERS.map(([k, l, t]) => `<button type="button" class="sf-chip sm${sel.f.has(k) ? ' on' : ''}" data-sf-f="${k}"${t ? ` title="${t}" aria-label="${t}"` : ''}>${l}</button>`).join('')}</div>`;
}
/** A tap on the finder's chips: true when something changed (the list is then drawn again). */
function finderClick(ev, sel) {
  const lv = ev.target.closest('[data-sf-lv]'), f = ev.target.closest('[data-sf-f]');
  if (lv) { sel.lv = lv.dataset.sfLv === '' ? null : +lv.dataset.sfLv; return true; }
  if (f) { const k = f.dataset.sfF; if (sel.f.has(k)) sel.f.delete(k); else sel.f.add(k); return true; }
  return false;
}
const trayHtml = (names) => names.length ? `<div class="sf-tray">${names.map(([id, n]) => `<button type="button" class="sf-pick" data-unpick="${esc(id)}" title="Tap to take it back">${esc(n)} ✕</button>`).join('')}</div>` : '';
function spellPickRow(e, { have = false, attr = '' } = {}) {
  const f = e.fields || {}, lvl = P.spellLevel(e);
  const tags = [P.isConcentration(e) ? concTag() : '', P.isRitual(e) ? ritTag() : ''].join('');
  const fl = ['Casting Time', 'Range', 'Components', 'Duration'].filter((k) => f[k]).map((k) => `<dt>${k}</dt><dd>${esc(f[k])}</dd>`).join('');
  return `<div class="opt-row${!have && !allowed(e) ? ' offbook' : ''}"><input type="checkbox" ${attr} ${have ? 'disabled checked' : ''}${!have && !allowed(e) ? ` data-offbook="${esc(e.source || 'no book')}"` : ''} aria-label="${esc(e.name)}"><details class="opt"><summary><span><b>${esc(e.name)}</b> ${tags}${srcTag(e.source)} <span class="muted small">${lvl ? ORD[lvl] : 'Cantrip'}${f.School ? ' · ' + esc(f.School) : ''}${have ? ' · you have it' : ''}</span><span class="ps-gist">${esc(spellGist(e))}</span></span><span class="info" aria-hidden="true">i</span></summary>
    <dl class="fields">${fl}</dl>${paras(e.text) || '<p class="muted">No description.</p>'}${f['At Higher Levels'] ? `<p><b>Using a higher-level slot.</b> ${esc(f['At Higher Levels'])}</p>` : ''}</details></div>`;
}

/**
 * Pick a class's spells with the numbers enforced: `need` = { cantrips, prepared } to add now.
 * Only that class's list (and lists its features open, such as Magical Secrets), up to the level it can cast.
 * Returns the names picked, or a button value ('back', 'stop', 'later') / null.
 */
async function classSpellPicker({ cls, title, need, intro = '', buttons = [{ label: 'Cancel', value: null }] }) {
  const lib = LB(), have = new Set((CL().spells || []).map((s) => fold(s.name)));
  const maxL = classMaxSpell(cls);
  const lists = [...new Set([cls, ...extraSpellLists(cls)])];
  const all = dedupe(lists.flatMap((k) => classList(lib, k, maxL)));
  const picked = { cantrips: new Set(), prepared: new Set() };
  const bucket = (e) => (P.spellLevel(e) === 0 ? 'cantrips' : 'prepared');
  let q = '';
  const sel = { lv: null, f: new Set() };
  const levels = [...new Set(all.filter((e) => need[bucket(e)] > 0).map((e) => P.spellLevel(e)))].sort((a, b) => a - b);
  const counter = () => [need.cantrips ? `Cantrips <b>${picked.cantrips.size} of ${need.cantrips}</b>` : '', need.prepared ? `Spells <b>${picked.prepared.size} of ${need.prepared}</b>` : ''].filter(Boolean).join(' · ');
  const html = () => {
    const shown = filterSpells(all.filter((e) => (need[bucket(e)] > 0) && (!q || fold(e.name).includes(fold(q))) && (sel.lv == null || P.spellLevel(e) === sel.lv)), sel.f);
    const byL = new Map();
    for (const e of shown) { const l = P.spellLevel(e); if (!byL.has(l)) byL.set(l, []); byL.get(l).push(e); }
    for (const xs of byL.values()) xs.sort(bookSort);
    return [...byL.entries()].sort((a, b) => (b[0] || -1) - (a[0] || -1)).map(([l, list]) => `<details class="ps-lvl" data-l="${l}" ${state.psClosed?.has(l) && sel.lv == null ? '' : 'open'}><summary><span class="t">${l ? `Level ${l}` : 'Cantrips'}</span><span class="muted">${list.length}</span><span class="line"></span></summary>${list.map((e) => spellPickRow(e, { have: have.has(fold(e.name)), attr: `data-ps="${esc(e.id)}"` })).join('')}</details>`).join('') || (sel.f.size || sel.lv != null || q ? '<p class="muted">No spells match. Tap a filter again to switch it off.</p>' : '<p class="muted">No spells to choose.</p>');
  };
  const sync = (body) => {
    body.querySelectorAll('[data-ps]').forEach((x) => {
      const e = lib.byId(x.dataset.ps); if (!e || have.has(fold(e.name))) return;
      const b = bucket(e);
      x.checked = picked[b].has(e.id);
      x.disabled = !x.checked && picked[b].size >= (need[b] || 0);
    });
    body.querySelector('#psCount').innerHTML = counter();
    body.querySelector('#psTray').innerHTML = trayHtml([...picked.cantrips, ...picked.prepared].map((id) => [id, lib.byId(id)?.name || id]));
  };
  const v = await ask(title, `${intro}<p>From the <b>${esc(lists.join(' / '))}</b> list${lists.length > 1 ? 's' : ''}, up to level ${maxL}. Tap a name to read it; tick to pick. <span class="small muted">Tags: C = Concentration, R = Ritual. Filters: A / BA / R = cast with an Action / Bonus Action / Reaction.</span></p>
    <div class="sf-top"><p id="psCount" class="pill-line">${counter()}</p><div id="psTray"></div></div><input id="psQ" type="search" placeholder="Search spells" aria-label="Search spells">
    <div id="psBar" class="sf-bar">${finderBarHtml(levels, sel)}</div>
    <div id="psList" class="choice">${html()}</div>`, [...buttons, { label: doneLabel(), value: 'ok', kind: 'primary' }], {
    onOpen: (body) => {
      body.addEventListener('click', (ev) => {
        const un = ev.target.closest('[data-unpick]');
        if (un) { picked.cantrips.delete(un.dataset.unpick); picked.prepared.delete(un.dataset.unpick); sync(body); return; }
        if (finderClick(ev, sel)) { body.querySelector('#psBar').innerHTML = finderBarHtml(levels, sel); body.querySelector('#psList').innerHTML = html(); sync(body); }
      });
      body.querySelector('#psQ').addEventListener('input', (e) => { q = e.target.value; body.querySelector('#psList').innerHTML = html(); sync(body); });
      body.addEventListener('change', (ev) => { const x = ev.target.closest('[data-ps]'); if (!x) return; const e = lib.byId(x.dataset.ps), b = bucket(e); if (x.checked) picked[b].add(e.id); else picked[b].delete(e.id); sync(body); });
      sync(body);
    },
  });
  if (v !== 'ok') return v;
  const short = (need.cantrips || 0) - picked.cantrips.size + (need.prepared || 0) - picked.prepared.size;
  if (short > 0 && !(await ask('Not all picked', `<p>You still have ${short} to pick. Finish anyway? You can add the rest later from the Spells tab.</p>`, [{ label: 'Back', value: false }, { label: 'Finish', value: true, kind: 'primary' }]))) return classSpellPicker({ cls, title, need, intro, buttons });
  return [...picked.cantrips, ...picked.prepared].map((id) => lib.byId(id).name);
}

/** Spells still to pick for a class: what its limits allow minus what it has. */
function spellsLeft(c, cls) {
  const l = prepLimits(D)[cls] || {}, n = prepCounts(characterSpells(c, LB()), cls);
  return { cantrips: l.cantrips != null ? Math.max(0, l.cantrips - n.cantrips) : null, prepared: l.prepared != null ? Math.max(0, l.prepared - n.prepared) : null };
}
/** Pending spell picks, cut down to what each class still has room for. */
function settleSpellPending(c) {
  let next = c;
  for (const cls of new Set((c.pending || []).filter((q) => q.kind === 'spells').map((q) => q.cls))) {
    const left = spellsLeft(c, cls);
    let room = { ...left };
    for (const q of (next.pending || []).filter((x) => x.kind === 'spells' && x.cls === cls)) {
      const want = { cantrips: q.spells?.cantrips || 0, prepared: q.spells?.prepared || 0 };
      const keep = { cantrips: room.cantrips == null ? want.cantrips : Math.min(want.cantrips, room.cantrips), prepared: room.prepared == null ? want.prepared : Math.min(want.prepared, room.prepared) };
      if (room.cantrips != null) room.cantrips -= keep.cantrips;
      if (room.prepared != null) room.prepared -= keep.prepared;
      if (keep.cantrips === want.cantrips && keep.prepared === want.prepared) continue;
      if (next === c) next = JSON.parse(JSON.stringify(c));
      if (!keep.cantrips && !keep.prepared) { next.pending = next.pending.filter((x) => x.id !== q.id); continue; }
      const t = next.pending.find((x) => x.id === q.id);
      t.spells = keep;
      t.title = `${cls} spells: ${[keep.cantrips ? `${keep.cantrips} cantrip${keep.cantrips > 1 ? 's' : ''}` : '', keep.prepared ? `${keep.prepared} spell${keep.prepared > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ')} more`;
    }
  }
  return next;
}

async function chooseSpellsDialog(p, about, later, g = [p]) {
  const need = { cantrips: g.reduce((a, x) => a + (x.spells?.cantrips || 0), 0), prepared: g.reduce((a, x) => a + (x.spells?.prepared || 0), 0) };
  if (!need.cantrips && !need.prepared) { let c = CL(); for (const x of g) c = L.completePending(c, x.id).character; await apply({ character: c, events: [] }); return 'done'; }
  const names = await classSpellPicker({ cls: p.cls, title: groupTitle(g), need, buttons: later, intro: `<p class="small muted">${g.length > 1 ? `Everything your ${esc(p.cls)} levels so far give, in one go. ` : ''}Spells you pick here are removed again if you level down.</p>` });
  if (!Array.isArray(names)) return names || 'later';
  // Share the picks out between the levels that gave them, so a level down removes the right ones.
  const isCantrip = (n) => { const e = LB().find('spell', n); return e ? P.spellLevel(e) === 0 : false; };
  const cants = names.filter(isCantrip), preps = names.filter((n) => !isCantrip(n));
  let next = JSON.parse(JSON.stringify(CL()));
  next.spells = next.spells || [];
  for (const x of g) {
    const mine = [...cants.splice(0, x.spells?.cantrips || 0), ...preps.splice(0, x.spells?.prepared || 0)];
    for (const n of mine) next.spells.push({ name: n, from: p.cls, prepared: true, always: false, levelIndex: x.levelIndex });
    next = L.completePending(next, x.id).character;
  }
  for (const n of [...cants, ...preps]) next.spells.push({ name: n, from: p.cls, prepared: true, always: false, levelIndex: g[g.length - 1].levelIndex });
  await apply({ character: next, events: [] });
  if (names.length) toast(`Added ${names.map(esc).join(', ')}`, '', 4000, true);
  return 'done';
}

/* ---------- equipment and inventory ---------- */
const plus = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '');
const lb = (n) => (n == null ? '' : `${Math.round(n * 100) / 100} lb`);
const gpText = (n) => (n == null ? '' : n >= 1 ? `${Math.round(n * 100) / 100} GP` : n >= 0.1 ? `${Math.round(n * 10)} SP` : `${Math.round(n * 100)} CP`);

/** One hand or two, for a Versatile weapon: tap to switch. */
// Versatile: both damages ("1d6+1 (1H) / 1d8+1 (2H)"), the grip you hold picked out; tap to switch.
const gripBtn = (a) => { const f = a.flat ? (a.flat > 0 ? `+${a.flat}` : `−${Math.abs(a.flat)}`) : ''; const one = `${a.oneHand}${f}`, two = `${a.twoHand}${f}`;
  return `<button class="grip-b both" data-act="wpGrip" data-id="${esc(a.itemId || a.key)}" title="Versatile: ${esc(one)} in one hand, ${esc(two)} in two. You hold it in ${a.grip === 'two' ? 'two hands' : 'one hand'}: tap to switch.">${a.grip !== 'two' ? '<b>' : ''}${esc(one)} (1H)${a.grip !== 'two' ? '</b>' : ''} / ${a.grip === 'two' ? '<b>' : ''}${esc(two)} (2H)${a.grip === 'two' ? '</b>' : ''}</button>`; };
function attacksCardHtml() {
  const rows = D.attacks.map((a) => `<div class="atk">
    <span class="nm"><b>${esc(a.name)}</b><span class="sub">${esc([a.range, a.mastery ? `Mastery: ${a.mastery}` : '', a.properties.filter((p) => !/^(ammunition|thrown)/i.test(p)).join(', ')].filter(Boolean).join(' · '))}</span>${a.notes.length ? `<span class="sub warn-text">${esc(a.notes.join('; '))}</span>` : ''}</span>
    <button class="hit" data-act="atkRoll" data-key="${esc(a.key)}" aria-label="Attack roll for ${esc(a.name)}">${sign(a.attack)}</button>
    <button class="dmg" data-act="dmgRoll" data-key="${esc(a.key)}" aria-label="Damage for ${esc(a.name)}">${esc(a.damage)} <span class="muted small">${dtIco(a.damageType)}${esc(a.damageType)}</span></button>
    ${a.gripChoice ? gripBtn(a) : ''}</div>`).join('');
  return `<div class="card"><h3><span class="grow">Attacks</span>${state.tab === 'items' ? '' : '<button data-act="tab" data-tab="items">Items</button>'}</h3>${rows}<p class="small muted">Tap the bonus to roll to hit (Adv / Dis at the top apply), the damage to roll it; a critical hit doubles the dice.</p></div>`;
}

function rollDamage(a, two, crit) {
  const dice = a.dice;   // one hand or two is the weapon's grip, already in its dice
  if (!dice) { toast(`${esc(a.name)}: <b>${a.flat}</b> ${esc(a.damageType)}`, 'roll', 4000, true); return; }
  const m = /^(\d+)d(\d+)$/i.exec(dice);
  const expr = m ? `${(crit ? 2 : 1) * +m[1]}d${m[2]}` : dice;
  const r = rollExpr(`${expr}${a.flat ? (a.flat > 0 ? '+' : '-') + Math.abs(a.flat) : ''}`);
  if (!r) return;
  const detail = r.parts.filter((p) => p.rolls).map((p) => p.rolls.join(' + ')).join(' + ');
  const line = `${a.name}${crit ? ' (critical)' : ''}: ${r.total} ${a.damageType} (${detail}${a.flat ? ' ' + sign(a.flat) : ''})`;
  logRoll(line); state.rolls = state.rolls.slice(0, 30);
  toast(`${esc(a.name)}${crit ? ' critical' : ''}: <b>${r.total}</b> ${esc(a.damageType)} <span class="muted">(${esc(detail)}${a.flat ? ' ' + sign(a.flat) : ''})</span>`, 'roll', 5000, true);
  const log = $('#rollLog'); if (log) log.innerHTML = rollLogHtml();
}

async function acDialog() {
  const parts = D.acParts.map((p) => `<li>${esc(p.source)}: <b>${p.value}</b></li>`).join('');
  const extra = [...(state.char.acBonuses || []).filter((b) => b.manual).map((b) => `<li>${esc(b.source)}: <b>${sign(b.value)}</b></li>`), ...(+state.char.adjust?.ac ? [`<li>Adjustment: <b>${sign(+state.char.adjust.ac)}</b></li>`] : []), ...(+state.char.play?.tempAdjust?.ac ? [`<li>Temporary: <b>${sign(+state.char.play.tempAdjust.ac)}</b></li>`] : [])].join('');
  await ask(`Armor Class ${D.ac}`, `<ul class="changes">${parts}${extra}</ul>${D.acNotes.map((n) => `<p class="small warn-text">${esc(n)}</p>`).join('')}
    <p class="small muted">Worked out from what you have equipped on the Gear tab. ${state.char.acBase && state.char.acSource !== 'calc' ? 'This character still uses the old sheet’s number.' : ''}</p>`);
}

function gearHtml() {
  const c = state.char, lib = LB(), tables = Q.equipmentTables(lib);
  const cur = c.currency || {};
  const noTables = !tables.loaded ? '<div class="banner">Your saved library doesn’t include the Weapons, Armor, Adventuring Gear and Tools chapters yet. Load the DM database again (Menu → Load library) to get them.</div>' : '';
  const acCheck = D.acCheck ? `<div class="banner">Armor Class: the old sheet said <b>${D.acCheck.oldSheet}</b>; from your equipped gear it works out at <b>${D.acCheck.calculated}</b>.
    <div class="row" style="margin-top:6px"><button data-act="acCheck" data-keep="old">Keep ${D.acCheck.oldSheet}</button><button data-act="acCheck" data-keep="calc">Use ${D.acCheck.calculated}</button></div></div>` : '';
  // Money, as the old sheet: one compact row of coins above the list.
  const coinsRow = `<div class="coins-row"><div class="coins">${I.COINS.filter((k) => ['pp', 'gp', 'sp'].includes(k) || +cur[k]).map((k) => `<label><span>${k.toUpperCase()}</span><input type="number" inputmode="numeric" min="0" class="num" data-act="coin" data-coin="${k}" value="${+cur[k] || 0}"></label>`).join('')}</div>
    <div class="row coin-btns"><span class="small muted num">${gpText(Q.wealthGp(cur)) || '0 GP'} in all</span><button class="sm" data-act="gold" data-d="-1">Spend…</button><button class="sm" data-act="gold" data-d="1">Receive…</button></div></div>`;
  const items = (c.inventory || []).map((it) => ({ it, r: Q.resolveItem(lib, tables, it) }));
  const wear = (r) => ['weapon', 'armor', 'shield'].includes(r.kind) || r.magic;
  const line = ({ it, r }) => {
    const bits = [];
    if (r.kind === 'weapon' && r.rec) bits.push(`${r.rec.damage} ${r.rec.damageType}`, r.rec.mastery ? `mastery ${r.rec.mastery}` : '');
    if (r.kind === 'armor' && r.rec) bits.push(`AC ${r.rec.base}${r.rec.dexCap ? ' + Dex' + (Number.isFinite(r.rec.dexCap) ? ` (max ${r.rec.dexCap})` : '') : ''}`);
    if (r.kind === 'shield') bits.push(`AC +${(r.rec?.base || 2)}`);
    if (r.bonus) bits.push(`${plus(r.bonus)} magic`);
    if (r.magic) bits.push(r.magic.rarity);
    const charge = it.chargesKey ? D.trackers.find((t) => t.key === it.chargesKey) : null;
    if (charge) bits.push(`${charge.left}/${charge.max} charges`);
    const detail = [
      r.rec && r.rec.kind === 'weapon' ? `${r.rec.category} ${r.rec.ranged ? 'ranged' : 'melee'} weapon · ${r.rec.damage} ${r.rec.damageType}${r.rec.properties.length ? ' · ' + r.rec.properties.join(', ') : ''}${r.rec.mastery ? ' · Mastery: ' + r.rec.mastery : ''}` : '',
      r.rec && r.rec.kind === 'armor' ? `${r.rec.category} armor · AC ${r.rec.base}${r.rec.dexCap ? ' + Dex' + (Number.isFinite(r.rec.dexCap) ? ` (max ${r.rec.dexCap})` : '') : ''}${r.rec.strength ? ` · Strength ${r.rec.strength}` : ''}${r.rec.stealthDisadvantage ? ' · Stealth Disadvantage' : ''}` : '',
      r.magic ? `${r.magic.type} · ${r.magic.rarity}${r.magic.attunement ? ` · attunement ${r.magic.attunement === 'Required' ? 'required' : r.magic.attunement}` : ''}${it.base && it.base !== it.name ? ` · ${it.base}` : ''}` : '',
      [r.unitWeight != null ? lb(r.unitWeight) + (it.qty > 1 ? ' each' : '') : '', r.rec?.cost != null ? gpText(r.rec.cost) : ''].filter(Boolean).join(' · '),
      it.pack ? `From ${it.pack}` : '', it.custom ? 'Your own item (not in the database)' : '',
    ].filter(Boolean);
    const potion = r.magic && I.potionHealing(lib, it);
    // What the sheet can't settle about it by itself: a ⚠ by its name, the reasons and what to do in its details.
    const flags = (() => { try { return itemFlags(c, lib, it, r); } catch { return []; } })();
    const flagBox = flags.length ? `<div class="it-flags" role="note"><b>⚠ Needs a person</b><ul>${flags.map((f) => `<li>${esc(f.text)} <span class="muted">→ ${esc(f.fix)}</span></li>`).join('')}</ul></div>` : '';
    // As the old sheet: name in its rarity colour (▲ needs attunement), its type and rarity under it, then TYPE and EFFECT.
    const rar = String(it.rarity || r.magic?.rarity || '').toLowerCase().replace(/[^a-z]/g, '').replace(/varies.*/, '');
    const type = it.base || r.rec?.name || r.magic?.type || it.type || { weapon: 'Weapon', armor: 'Armour', shield: 'Shield', gear: 'Gear', magic: 'Magic item' }[r.kind] || 'Gear';
    const effect = r.kind === 'weapon' && r.rec ? `${r.rec.damage}${r.bonus ? plus(r.bonus) : ''} ${r.rec.damageType}` : r.kind === 'armor' && r.rec ? `AC ${r.rec.base + (r.bonus || 0)}${r.rec.dexCap ? ' + Dex' + (Number.isFinite(r.rec.dexCap) ? ` (max ${r.rec.dexCap})` : '') : ''}` : r.kind === 'shield' ? `+${(r.rec?.base || 2) + (r.bonus || 0)} AC` : potion ? `Heals ${potion}` : '—';
    // Under the name, "Weapon (Glaive, Greatsword, Longsword, or Scimitar)" is just "Weapon": the list is in the details.
    const magicType = String(r.magic?.type || '').replace(/\s*\([^)]*,[^)]*\)/, '');
    const sub = [r.magic?.type && type !== r.magic.type && type !== magicType ? magicType : r.rec?.category ? `${r.rec.category}${r.kind === 'weapon' ? (r.rec.ranged ? ' ranged' : ' melee') : ''}` : '', charge ? `${charge.left}/${charge.max} charges` : ''].filter(Boolean).join(' · ');
    return `<details data-side="it:${esc(it.id)}" class="item it-row ${it.equipped ? 'on' : ''}" data-name="${esc(fold(it.name))}"><summary>${state.itSel ? `<button class="it-sq pick${state.itSel.has(it.id) ? ' sel' : ''}" data-act="itPick" data-id="${esc(it.id)}" aria-pressed="${state.itSel.has(it.id)}" aria-label="Select ${esc(it.name)}">${state.itSel.has(it.id) ? '✓' : ''}</button>` : true ? `<button class="it-sq${it.equipped ? ' on' : ''}" data-act="itEquip" data-id="${esc(it.id)}" aria-pressed="${!!it.equipped}" title="${it.equipped ? 'Equipped: tap to unequip' : 'Tap to equip'}"></button>` : '<span class="it-sq none"></span>'}
      <span class="nm"><b class="rar-${rar || 'none'}">${esc(it.name)}${it.nick ? ` <span class="small muted" title="Its friendly name, shown on its spells">(${esc(it.nick)})</span>` : ''}${r.needsAttunement ? `<span class="att-mk${it.attuned ? ' on' : ''}" title="${it.attuned ? 'Attuned' : 'Needs attunement'}">▲</span>` : ''}${flags.length ? `<span class="it-flag" title="${esc(flags.map((f) => f.text).join(' · '))}" aria-label="Needs a person: ${flags.length}">⚠</span>` : ''}</b>${it.qty > 1 ? ` <span class="num qty">× ${it.qty}</span>` : ''}<span class="sub">${esc(sub)}${(it.rarity || r.magic?.rarity) ? ` <span class="rar">${esc(it.rarity || r.magic?.rarity)}</span>` : ''}</span></span>
      <span class="it-type">${esc(type)}</span><span class="it-eff">${esc(effect)}</span></summary>
      <div class="body">${flagBox}${detail.map((d) => `<p class="small muted">${esc(d)}</p>`).join('')}${(it.effects || []).length ? `<p class="small it-fx"><b>Gives:</b> ${esc(it.effects.map((e) => e.stat === 'speedMul' ? `Speed ×${e.value}` : `${modeStatLabel(e.stat)} ${/^[+-]/.test(String(e.value)) ? e.value : (+e.value > 0 ? '+' + e.value : e.value)}`).join(' · '))}${it.equipped && (!r.needsAttunement || it.attuned) ? '' : ` <span class="muted">(counts when ${it.equipped ? '' : 'equipped'}${!it.equipped && r.needsAttunement && !it.attuned ? ' and ' : ''}${r.needsAttunement && !it.attuned ? 'attuned' : ''})</span>`}</p>` : ''}${it.notes ? `<p class="small">${esc(it.notes)}</p>` : ''}${r.text || it.desc ? `<div class="txt rt">${renderDesc(r.magic?.text || it.desc || r.text)}</div>` : ''}
      <div class="row wrap">
        ${wear(r) ? `<button data-act="itEquip" data-id="${esc(it.id)}" aria-pressed="${!!it.equipped}">${it.equipped ? 'Unequip' : 'Equip'}</button>` : ''}
        ${r.needsAttunement ? `<button data-act="itAttune" data-id="${esc(it.id)}" aria-pressed="${!!it.attuned}">${it.attuned ? 'End attunement' : 'Attune'}</button>` : ''}
        ${(() => { try { const m = itemSpellsFor(CL(), lib, it).missing.length; return m ? `<button data-act="itSpells" data-id="${esc(it.id)}">Add its spells (${m})</button>` : ''; } catch { return ''; } })()}
        ${potion ? `<button class="ok" data-act="itDrink" data-id="${esc(it.id)}">Drink (${esc(potion)})</button>` : r.magic?.consumable ? `<button data-act="itQty" data-id="${esc(it.id)}" data-d="-1">Use one</button>` : ''}
        <span class="pool"><button data-act="itQty" data-id="${esc(it.id)}" data-d="-1" aria-label="One fewer">−</button><span class="num">${it.qty}</span><button data-act="itQty" data-id="${esc(it.id)}" data-d="1" aria-label="One more">+</button></span>
        ${pinBtn(`it:${it.id}`, '')}<button data-act="itEdit" data-id="${esc(it.id)}">Edit</button><button data-act="itEdit" data-fx="1" data-id="${esc(it.id)}" title="Add changes it gives: Speed, AC, saves, skills...">± Adjust</button><button data-act="itMode" data-id="${esc(it.id)}" title="A mode you switch on when you use it (Boots of Speed: Speed doubled), with a tracker if it has uses">⚡ Mode</button><button data-act="itParty" data-id="${esc(it.id)}">→ Party</button><button class="danger" data-act="itRemove" data-id="${esc(it.id)}">Remove</button></div></div></details>`;
  };
  // As the old sheet: rarest first (artifact, legendary ... common, then plain gear), then A-Z.
  const RANK = { artifact: 6, legendary: 5, veryrare: 4, rare: 3, uncommon: 2, common: 1 };
  const rank = ({ it, r }) => RANK[String(it.rarity || r.magic?.rarity || '').toLowerCase().replace(/[^a-z]/g, '').replace(/varies.*/, '')] || 0;
  const sorted = [...items].sort((a, b) => rank(b) - rank(a) || a.it.name.localeCompare(b.it.name));
  const att = D.attune, carry = D.carry;
  // Carrying capacity only if the table uses it (Menu); the attunement count lives in the attunement box.
  const status = !lsGet('carry', false) ? '' : `<p class="small ${carry.over ? 'warn-text' : 'muted'}">Carrying ${carry.total} lb of ${carry.capacity} lb${carry.coins ? ` (coins ${Math.round(carry.coins / 50 * 10) / 10} lb)` : ''}${carry.over ? ': over your carrying capacity' : ''}</p>`;
  const list = `<div class="card inv-card" data-cwbox="it" style="${cwStyle('it')}"><h3><span class="grow">Inventory</span>${items.length ? `<button data-act="itSelMode" aria-pressed="${!!state.itSel}">${state.itSel ? 'Done selecting' : 'Select'}</button>` : ''}<button data-act="aWeapon">+ Weapon</button><button class="primary" data-act="itAdd">+ Add item</button></h3>
    <p class="small muted">Equipment, consumables, magic items. ▲ = requires attunement; the square equips.</p>
    <input id="itQ" type="search" class="it-q" placeholder="Search items…" aria-label="Search items" value="${esc(state.itQ || '')}">
    ${state.itSel ? `<div class="it-selbar"><span class="grow small"><b class="num">${state.itSel.size}</b> selected</span><button class="sm" data-act="itSelAll">All</button><button class="sm" data-act="itSelNone">None</button><button class="sm danger" data-act="itSelDelete" ${state.itSel.size ? '' : 'disabled'}>Delete ${state.itSel.size || ''}</button></div>` : coinsRow}
    ${status}
    ${items.length ? `<div class="it-head"><span></span><span>Name${cwHandle('it', 'nm')}</span><span>Type${cwHandle('it', 'ty')}</span><span>Effect${cwHandle('it', 'ef')}</span></div>${sorted.map(line).join('')}` : '<p class="muted">Nothing yet.</p>'}</div>`;
  // Attunement: the three slots, what fills them, and anything carried that needs attuning.
  const needs = items.filter((x) => x.r.needsAttunement), on = needs.filter((x) => x.it.attuned), off = needs.filter((x) => !x.it.attuned);
  const full = on.length >= att.limit;
  // As the old sheet: one box, the slots as tiles along the top, then every item that needs attuning, in rarity colours.
  const rarCls = ({ it, r }) => 'rar-' + (String(it.rarity || r.magic?.rarity || '').toLowerCase().replace(/[^a-z]/g, '').replace(/varies.*/, '') || 'none');
  const attType = ({ it, r }) => r.magic?.type || it.type || it.base || r.rec?.name || 'Wondrous item';
  const empty = Math.max(0, att.limit - on.length);
  const tile = (x) => `<button class="att-tile" data-act="attOpen" data-id="${esc(x.it.id)}"><b class="${rarCls(x)}">${esc(x.it.name)}</b><span>${esc(attType(x))}</span></button>`;
  const attRow = (x) => `<div class="att-row${x.it.attuned ? ' on' : ''}"><button class="linkish att-n ${rarCls(x)}" data-act="attOpen" data-id="${esc(x.it.id)}">${esc(x.it.name)}</button><span class="att-t">${esc(attType(x))}${x.r.magic?.attunement && x.r.magic.attunement !== 'Required' ? ` · ${esc(x.r.magic.attunement)}` : ''}</span><button class="sm att-b" data-act="itAttune" data-id="${esc(x.it.id)}" aria-pressed="${!!x.it.attuned}" ${!x.it.attuned && full ? 'disabled title="All three slots are full: end one first"' : ''}>${x.it.attuned ? 'Attuned' : 'Needs'}</button></div>`;
  const attCard = !needs.length && !on.length ? '' : `<div class="att-box"><p class="att-h"><span data-act="attSecret">Attunement</span> - <span class="${att.over ? 'warn-text' : ''}">${on.length}/${att.limit} slots used</span>${att.byDm ? ' <span class="small muted">(set by your DM)</span>' : ''}</p>
    <div class="att-tiles">${on.map(tile).join('')}${Array.from({ length: empty }, () => '<div class="att-tile empty">Empty slot</div>').join('')}</div>
    <p class="att-h sub">Requires attunement</p>${needs.map(attRow).join('')}
    <p class="small muted">Attuning takes a Short Rest focused on the item. Three items at most.</p></div>`;
  const seg = `<div class="seg it-view">${[['mine', 'My items'], ['party', `Party${PI.liveItems(state.party).length ? ` <span class="num muted">${PI.liveItems(state.party).length}</span>` : ''}`]].map(([k, l]) => `<button type="button" data-act="itView" data-v="${k}" aria-pressed="${(state.itView || 'mine') === k}">${l}</button>`).join('')}</div>`;
  if (state.itView === 'party') return seg + partyInvHtml();
  // Items not linked to the database (on a character never imported, where the Import check bar doesn't count them).
  const unlinked = !CL().importCheck ? MT.toMatch(CL(), LB()).filter((x) => x.kind === 'item').length : 0;
  const linkLine = unlinked ? `<button class="banner ic-bar" data-act="importCheck">${unlinked} item${unlinked === 1 ? '' : 's'} not linked to your database: <u>find a match or keep as your own</u></button>` : '';
  return seg + noTables + acCheck + linkLine + list + attCard;
}

/* ----- party inventory (the old sheet's Group items): one list for everyone, with who has what ----- */
const holderKey = (c) => Y.fileId(c.id);
/** A character's code (from its id: kept when the name changes), the same on every device. */
const codeOf = (id) => PI.charCode(Y.fileId(id));
function partyMembers() {
  const out = new Map();
  for (const c of state.chars) out.set(holderKey(c), { id: holderKey(c), name: c.name });
  for (const [id, x] of Object.entries(state.partyCache || {})) if (!out.has(id) && x.name) out.set(id, { id, name: x.name });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
const holderName = (h) => (h.id && partyMembers().find((m) => m.id === h.id)?.name) || h.name;
async function saveParty(p) { state.party = p; await Store.setMeta('party', p); render(); scheduleSync(); }
function partyInvHtml() {
  const lib = LB(), tables = Q.equipmentTables(lib), items = PI.liveItems(state.party);
  const rarOf = (it) => { const r = Q.resolveItem(lib, tables, { name: it.name, entry: it.entry }); return String(it.rarity || r.magic?.rarity || ''); };
  const rk = (x) => String(x).toLowerCase().replace(/[^a-z]/g, '').replace(/varies.*/, '');
  const RANK = { artifact: 6, legendary: 5, veryrare: 4, rare: 3, uncommon: 2, common: 1 };
  const sorted = [...items].sort((a, b) => (RANK[rk(rarOf(b))] || 0) - (RANK[rk(rarOf(a))] || 0) || a.name.localeCompare(b.name));
  const chips = (it) => (it.holders || []).map((h) => `<span class="pill sm">${esc(holderName(h))}${h.qty > 1 ? ` ×${h.qty}` : ''}</span>`).join('') || '<span class="muted small">Nobody yet</span>';
  const row = (it) => { const rar = rarOf(it); const r = Q.resolveItem(lib, tables, { name: it.name, entry: it.entry });
    return `<details class="item pi-row" data-name="${esc(fold(it.name))}"><summary><span class="nm"><b class="rar-${rk(rar) || 'none'}">${esc(it.name)}</b>${it.qty > 1 ? ` <span class="num qty">× ${it.qty}</span>` : ''}${rar ? `<span class="sub"><span class="rar rar-${rk(rar)}">${esc(rar)}</span></span>` : ''}${it.notes ? `<span class="sub">${esc(it.notes)}</span>` : ''}</span><span class="pi-who">${chips(it)}</span></summary>
      <div class="body">${r.magic?.text || it.desc ? `<div class="txt rt">${renderDesc(r.magic?.text || it.desc)}</div>` : ''}
      <div class="row wrap"><button data-act="piWho" data-id="${esc(it.id)}">Who has it?</button>${state.char ? `<button data-act="piTake" data-id="${esc(it.id)}">→ To ${esc(state.char.name)}'s items</button>` : ''}<button data-act="piEdit" data-id="${esc(it.id)}">Edit</button><button class="danger" data-act="piRemove" data-id="${esc(it.id)}">Remove</button></div>
      ${it.by ? `<p class="small muted">Last changed ${esc(dateTime(it.at))}${it.by ? ' by ' + esc(it.by) : ''}</p>` : ''}</div></details>`; };
  const view = state.piView || 'item';
  const toggle = `<div class="seg pi-view">${[['item', 'By item'], ['who', 'Who has it']].map(([k, l]) => `<button type="button" data-act="piView" data-v="${k}" aria-pressed="${view === k}">${l}</button>`).join('')}</div>`;
  let body;
  if (!items.length) body = '<p class="muted">Nothing in the party inventory yet.</p>';
  else if (view === 'item') body = sorted.map(row).join('');
  else {
    const g = PI.byHolder(state.party, holderName);
    body = g.groups.map((x) => `<div class="pi-grp"><div class="ft-sub">${esc(x.holder.name)} <span class="muted">${x.items.reduce((t, y) => t + y.qty, 0)}</span></div>${x.items.map((y) => `<div class="pi-line"><span class="rar-${rk(rarOf(y.item)) || 'none'}">${esc(y.item.name)}</span><span class="num muted">${y.qty > 1 ? '×' + y.qty : ''}</span><button class="sm" data-act="piWho" data-id="${esc(y.item.id)}">Change</button></div>`).join('')}</div>`).join('')
      + (g.nobody.length ? `<div class="pi-grp"><div class="ft-sub">Nobody yet</div>${g.nobody.map((it) => `<div class="pi-line"><span class="rar-${rk(rarOf(it)) || 'none'}">${esc(it.name)}</span><span class="num muted">${it.qty > 1 ? '×' + it.qty : ''}</span><button class="sm" data-act="piWho" data-id="${esc(it.id)}">Who has it?</button></div>`).join('')}</div>` : '');
  }
  return `<div class="card inv-card"><h3><span class="grow">Party inventory</span><button class="primary" data-act="piAdd">+ Add</button></h3>
    <p class="small muted">Shared with the whole party${syncOn() ? ' through GitHub; changes reach everyone when they sync' : ' (on this device only: switch on Sync with GitHub to share it)'}.</p>${clashHtml()}${toggle}${body}</div>`;
}
/** Taken more than there were (two players took the last one while offline): say who, for the party to sort out. */
function clashHtml() {
  return PI.clashes(state.party).map((x) => `<div class="banner warn pi-clash">⚠ <b>${esc(x.item.name)}</b>: taken ${x.over === 1 ? 'once' : x.over + ' times'} more than there were${x.takers.length ? ` (${x.takers.map(esc).join(', ')} each took one while apart)` : ''}. Someone gives it back with <i>→ Party</i> on their item, then tap Sorted.
    <div class="row" style="margin-top:6px"><button class="sm" data-act="piSettle" data-id="${esc(x.item.id)}">Sorted</button></div></div>`).join('');
}
async function partyWhoDialog(id) {
  const it = PI.liveItems(state.party).find((x) => x.id === id); if (!it) return;
  const members = partyMembers();
  const others = (it.holders || []).filter((h) => !h.id || !members.some((m) => m.id === h.id));
  const qtyOf = (m) => (it.holders || []).find((h) => (m.id ? h.id === m.id : !h.id && h.name === m.name))?.qty || 0;
  const v = await ask(`Who has ${it.name}?`, `<p class="small muted">${it.qty} in all.</p><div class="choice">${[...members, ...others.map((h) => ({ id: null, name: h.name }))].map((m, i) => `<label class="row"><span class="grow">${esc(m.name)}</span><input type="number" min="0" max="${it.qty}" value="${qtyOf(m)}" data-pw="${i}" style="width:70px"></label>`).join('')}</div>
    <label>Someone else (a companion, an NPC…) <input id="pwOther" placeholder="Name"></label>`,
  [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }]);
  if (v !== 'ok') return;
  const list = [...members, ...others.map((h) => ({ id: null, name: h.name }))];
  let p = state.party; const by = state.char?.name || '';
  list.forEach((m, i) => { const n = Math.max(0, +$(`#dlgBody [data-pw="${i}"]`)?.value || 0); if (n !== qtyOf(m)) p = PI.setHolder(p, id, m, n, by); });
  const o = $('#pwOther').value.trim(); if (o) p = PI.setHolder(p, id, { id: null, name: o }, 1, by);
  await saveParty(p);
}
async function partyEditDialog(id) {
  const it = id ? PI.liveItems(state.party).find((x) => x.id === id) : { name: '', qty: 1, notes: '' };
  if (!it) return;
  const v = await ask(id ? `Edit ${it.name}` : 'Party item', `<label>Name <input id="peName" value="${esc(it.name)}"></label><label>Quantity <input id="peQty" type="number" min="1" value="${it.qty}" style="width:80px"></label>
    <label>Notes <input id="peNotes" value="${esc(it.notes || '')}"></label>${!it.entry ? `<label>Description <textarea id="peDesc" rows="3">${esc(it.desc || '')}</textarea></label>` : ''}`,
  [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }]);
  if (v !== 'ok') return;
  const patch = { name: $('#peName').value.trim() || it.name || 'Item', qty: +$('#peQty').value || 1, notes: $('#peNotes').value.trim(), ...($('#peDesc') ? { desc: $('#peDesc').value.trim() } : {}) };
  const by = state.char?.name || '';
  await saveParty(id ? PI.editPartyItem(state.party, id, patch, by) : PI.addPartyItem(state.party, patch, by).party);
}
/** Into this character's own items: how many, then fewer left in the party's. */
async function partyTake(id) {
  const it = PI.liveItems(state.party).find((x) => x.id === id); if (!it || !state.char) return;
  let n = 1;
  if (it.qty > 1) { const v = await ask(`Take ${it.name}`, `<label>How many? <input id="ptN" type="number" min="1" max="${it.qty}" value="${it.qty}" style="width:80px"></label>`, [{ label: 'Cancel', value: null }, { label: 'Take', value: 'ok', kind: 'primary' }]); if (v !== 'ok') return; n = Math.max(1, Math.min(it.qty, +$('#ptN').value || 1)); }
  // Claimed on the shared file first, so two players can't both take the last one; then into this character's items.
  const got = await partyCommit((p) => { const ok = PI.canTake(p, id, n); return ok.ok ? { party: PI.takeOut(p, id, n, holderKey(state.char), state.char.name) } : { refuse: ok.msg }; });
  if (got.refuse) { await ask(`Can't take ${it.name}`, `<p>${esc(got.refuse)}</p><p class="small muted">The party inventory has been brought up to date.</p>`); return; }
  await apply(I.addItem(CL(), LB(), { name: it.name, qty: n, ...(it.entry ? { entry: it.entry } : {}), ...(it.desc ? { desc: it.desc, custom: true } : {}), ...(it.notes ? { notes: it.notes } : {}), from: 'party' }));
  toast(`${n > 1 ? n + ' × ' : ''}${esc(it.name)} moved to ${esc(state.char.name)}'s items${got.offline ? '. Offline: if someone else took it meanwhile, the party inventory will show a clash.' : ''}`, got.offline ? 'warn' : '', got.offline ? 7000 : 3500);
}
/** One of this character's items into the party's, with this character down as having it. */
async function itemToParty(itemId) {
  const it = CL().inventory.find((x) => x.id === itemId); if (!it) return;
  const { party } = PI.addPartyItem(state.party, { name: it.name, qty: it.qty, entry: it.entry, rarity: it.rarity, notes: it.notes, desc: it.custom ? it.desc : undefined, holders: [{ id: holderKey(state.char), name: state.char.name, qty: it.qty }] }, state.char.name);
  await apply(I.removeItem(CL(), it.id), { snapshot: `Before moving ${it.name} to the party` });
  await saveParty(party);
  toast(`${esc(it.name)} is in the party inventory now (held by ${esc(state.char.name)})`);
}
/**
 * A change to the party inventory made against the shared file: read it fresh, merge, check and change, write it
 * straight back (again, from a fresh read, if someone wrote in between). change(p) → { party } or { refuse: message }.
 * Offline or without sync: made here, merged on the next sync. Returns { refuse?, offline? }.
 */
async function partyCommit(change) {
  if (!syncOn() || !navigator.onLine) {
    const r = change(state.party || PI.emptyParty()); if (r.refuse) return r;
    await saveParty(r.party); return { offline: syncOn() };
  }
  const gh = ghFor(), path = `${state.sync.folder || 'sheet-data'}/party.json`;
  for (let i = 0; i < 4; i++) {
    let got;
    try { got = await gh.read(path); } catch { const r = change(state.party || PI.emptyParty()); if (r.refuse) return r; await saveParty(r.party); return { offline: true }; }
    const merged = PI.mergeParty(state.party || PI.emptyParty(), got ? JSON.parse(got.text) : null);
    const r = change(merged);
    if (r.refuse) { await saveParty(merged); return r; }
    try { await gh.write(path, JSON.stringify(r.party), got?.sha || null, `Party inventory${state.sync?.device ? ` from ${state.sync.device}` : ''}`); }
    catch (err) { if (err.status === 409 || err.status === 422) continue; await saveParty(r.party); return { offline: true }; }
    await saveParty(r.party); return {};
  }
  const r = change(state.party); if (r.refuse) return r; await saveParty(r.party); return { offline: true };
}
/** Sync: the party inventory file, put together with this device's copy. Returns true when it changed here. */
async function syncPartyInventory(gh, folder) {
  const path = `${folder}/party.json`;
  const got = await gh.read(path);
  const remote = got ? JSON.parse(got.text) : null;
  const local = state.party || PI.emptyParty();
  if (!remote && !PI.liveItems(local).length && !local.items.length) return false;
  const merged = PI.mergeParty(local, remote);
  if (!remote || !PI.sameParty(merged, remote)) {
    try { await gh.write(path, JSON.stringify(merged), got?.sha || null, `Party inventory${state.sync?.device ? ` from ${state.sync.device}` : ''}`); }
    catch (err) { if (err.status === 409 || err.status === 422) { syncRun.again = true; } else throw err; }
  }
  if (PI.sameParty(merged, local)) return false;
  state.party = merged; await Store.setMeta('party', merged);
  return true;
}

async function addItemDialog(opts = {}) {
  const lib = LB(), tables = Q.equipmentTables(lib);
  let q = '', cat = opts.cat || 'all';
  const pool = () => {
    const out = [];
    const want = (k) => cat === 'all' || cat === k;
    if (want('weapon')) for (const w of tables.weapons.values()) out.push({ k: 'weapon', name: w.name, sub: `${w.category} ${w.ranged ? 'ranged' : 'melee'} · ${w.damage} ${w.damageType} · ${gpText(w.cost)}`, rec: w });
    if (want('armor')) for (const a of tables.armor.values()) out.push({ k: 'armor', name: a.name, sub: `${a.category} · AC ${a.base}${a.dexCap ? ' + Dex' : ''} · ${gpText(a.cost)}`, rec: a });
    if (want('gear')) for (const g of tables.gear.values()) out.push({ k: 'gear', name: g.name, sub: [lb(g.weight), gpText(g.cost)].filter(Boolean).join(' · '), rec: g });
    if (want('tool')) for (const t of tables.tools.values()) out.push({ k: 'tool', name: t.name, sub: [t.group || '', lb(t.weight), gpText(t.cost)].filter(Boolean).join(' · '), rec: t });
    // Magic items first, rarest first then A-Z (as Actions), so the database's items show without searching.
    const magic = [];
    if (want('magic')) for (const e of dedupe(lib.all('item'))) { const m = Q.magicInfo(e); magic.push({ k: 'magic', name: e.name, sub: `${m.type} · ${m.rarity}${m.attunement ? ' · attunement' : ''}`, entry: e, rank: A.rarityRank(CL(), lib, { name: e.name }) }); }
    magic.sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
    const all = [...magic, ...out];
    const hit = all.filter((x) => !q || fold(x.name).includes(fold(q)));
    // Not by name: an item whose text names it ("Mac-Fuirmidh Cittern" is one of the Instruments of the Bards).
    if (q.trim().length >= 4) for (const x of magic) if (!hit.includes(x) && fold(x.entry.text || '').includes(fold(q.trim()))) hit.push({ ...x, sub: `${x.sub} · mentions “${q.trim()}”` });
    return hit;
  };
  const descOf = (x) => renderDesc(x.entry ? (x.entry.text || '') : (x.rec.text || [x.rec.properties?.join(', '), x.rec.mastery ? 'Mastery: ' + x.rec.mastery : '', x.rec.strength ? 'Strength ' + x.rec.strength : '', x.rec.stealthDisadvantage ? 'Stealth Disadvantage' : ''].filter(Boolean).join(' · ')));
  const html = () => `<p class="small muted ai-count">${current.length} item${current.length === 1 ? '' : 's'}${q ? ` for “${esc(q)}”` : ' (magic items first: rarest, then A-Z)'}</p>` + current.map((x, i) => `<details class="opt"><summary><span><b>${esc(x.name)}</b> <span class="muted small" style="display:block">${esc(x.sub)}${srcTag(x.entry?.source || x.rec?.source)}</span></span><span class="info" aria-hidden="true">i</span></summary>
      <div class="txt rt" data-desc="${i}"></div>
      <div class="row"><label class="small">Qty <input type="number" min="1" value="${x.rec?.kind === 'ammunition' ? x.rec.amount || 1 : 1}" data-qty="${i}" style="width:70px"></label><button type="button" class="primary" data-addit="${i}"${x.entry && !allowed(x.entry) ? ` data-offbook="${esc(x.entry.source || 'no book')}"` : ''}>Add</button>${x.rec?.cost && !opts.party ? `<button type="button" data-buy="${i}">Buy (${esc(gpText(x.rec.cost * (x.rec.kind === 'ammunition' ? x.rec.amount || 1 : 1)))})</button>` : ''}</div></details>`).join('') || '<p class="muted">No matches.</p>';
  const cats = [['all', 'All'], ['weapon', 'Weapons'], ['armor', 'Armour'], ['gear', 'Gear'], ['tool', 'Tools'], ['magic', 'Magic items']];
  let current = [];
  const v = await ask(opts.title || 'Add item', `${opts.equip ? '<p class="small muted">Weapons you add here are equipped, so they appear in your Actions with their attack and damage.</p>' : ''}<div class="seg" id="aiCats">${cats.map(([k, l]) => `<button type="button" data-cat="${k}" aria-pressed="${cat === k}">${l}</button>`).join('')}</div>
    <input id="aiQ" type="search" placeholder="Search items" aria-label="Search items"><div id="aiList" class="choice"></div>`,
  [...(opts.party ? [] : [{ label: 'Paste a list…', value: 'paste' }]), { label: 'Your own item…', value: 'custom' }, { label: 'Done', value: null, kind: 'primary' }], {
    onOpen: (body) => {
      const redraw = () => { current = pool(); body.querySelector('#aiList').innerHTML = html(); };
      // A description is drawn when its row is opened (hundreds of items).
      body.addEventListener('toggle', (e) => { const d = e.target; if (!d.open) return; const t = d.querySelector('[data-desc]'); if (t && !t.innerHTML) t.innerHTML = descOf(current[+t.dataset.desc]); }, true);
      redraw();
      body.querySelector('#aiQ').addEventListener('input', (e) => { q = e.target.value; redraw(); });
      body.querySelector('#aiCats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (!b) return; cat = b.dataset.cat; body.querySelectorAll('[data-cat]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); redraw(); });
    },
    onBody: async (ev, finish) => {
      const b = ev.target.closest('[data-addit],[data-buy]');
      if (!b) return;
      const i = +(b.dataset.addit ?? b.dataset.buy), x = current[i];
      const qty = Math.max(1, +$(`#dlgBody [data-qty="${i}"]`)?.value || 1);
      if (opts.party) {
        const m = x.entry ? Q.magicInfo(x.entry) : null;
        await saveParty(PI.addPartyItem(state.party, { name: x.name, qty, ...(x.entry ? { entry: x.entry.name, rarity: m?.rarity } : {}) }, state.char?.name || '').party);
        toast(`Added ${qty > 1 ? qty + ' × ' : ''}${esc(x.name)} to the party inventory`, 'ok done'); return;
      }
      if (x.entry) { finish({ magic: x.entry, qty }); return; }
      let next = CL();
      if (b.dataset.buy !== undefined) {
        const cost = (x.rec.cost || 0) * qty;
        const paid = I.addGold(next, -cost);
        if (paid.events.length) { toast(`Not enough money for ${esc(x.name)} (${gpText(cost)})`, 'warn'); return; }
        next = paid.character;
      }
      await apply(I.addItem(next, LB(), { name: x.name, qty, from: b.dataset.buy !== undefined ? 'bought' : undefined, ...(opts.equip && x.k === 'weapon' ? { equipped: true } : {}) }));
      toast(`Added ${qty > 1 ? qty + ' × ' : ''}${esc(x.name)} to Items`, 'ok done');
      const was = b.innerHTML; b.innerHTML = '✓ Added'; b.classList.add('ok-flash'); setTimeout(() => { b.innerHTML = was; b.classList.remove('ok-flash'); }, 1500);
    },
  });
  if (v === 'custom') return opts.party ? partyEditDialog(null) : editItemDialog(null);
  if (v === 'paste') return pasteItemsDialog();
  if (v && v.magic) return addMagicItem(v.magic, v.qty);
}

/** A list of items pasted from anywhere: each line matched to your database (magic items, weapons, armour, gear,
    tools), shown to check, then all added in one go. Anything not found can go in as your own item, or be left out. */
async function pasteItemsDialog(text = '') {
  const c0 = CL(), lib = LB(); if (!c0 || !lib) return;
  const t = await ask('Paste a list of items', `<p class="small muted">One item per line, or several with commas. A number before or after a name is the quantity (2 Daggers, Dagger x2); “+1” is kept as the bonus. Copied from a table (D&amp;D Beyond, a spreadsheet)? The first column is the name.</p>
    <textarea id="piText" rows="10" placeholder="Rapier&#10;2 Daggers&#10;Longsword +1&#10;Potion of Healing x3&#10;Backpack, 10 Torches, Rope">${esc(text)}</textarea>`,
    [{ label: 'Cancel', value: null }, { label: 'Match ▶', value: 'go', kind: 'primary' }], { check: () => ($('#piText').value.trim() ? '' : 'Paste at least one item.') });
  if (t !== 'go') return;
  const raw = $('#piText')?.value || text;
  return pasteItemsCheck(raw);
}
async function pasteItemsCheck(raw) {
  const lib = LB(), tables = Q.equipmentTables(lib);
  const rows = I.parseItemList(lib, raw);
  if (!rows.length) { toast('Nothing to add in that list', 'warn'); return; }
  const carried = new Set((CL().inventory || []).map((x) => fold(x.name)));
  const own = '__own__';
  const pick = rows.map((r) => {
    const m = r.match, e = m?.entry ? lib.find('item', m.entry) : null, mi = e ? Q.magicInfo(e) : null;
    const baseOpts = mi && !m.base ? Q.baseOptions(tables, mi) : [];
    const sugg = m ? [] : I.itemSuggestions(lib, r.name, 6);
    return { ...r, e, mi, baseOpts, sugg, have: carried.has(fold(r.name)) };
  });
  const what = (x) => x.e ? `${x.mi?.rarity || 'Magic item'}${x.mi?.attunement ? ' · attunement' : ''}` : x.match?.base ? (mundaneKind(tables, x.match.base) || 'Gear') : '';
  const row = (x, i) => `<div class="pi-row${x.match ? '' : ' pi-miss'}">
    <label class="pi-tick"><input type="checkbox" data-pi="${i}" ${x.have ? '' : 'checked'} aria-label="Add ${esc(x.name)}"></label>
    <div class="pi-main"><div><b>${esc(x.name)}</b>${x.have ? ' <span class="pill sm">already in Items</span>' : ''}</div>
      ${x.match ? `<div class="small">✓ ${esc(x.e ? x.e.name : x.match.base)}${x.match.bonus ? ` +${x.match.bonus}` : ''} <span class="muted">${esc(what(x))}</span></div>`
        : `<label class="small">Not in your database: <select data-pis="${i}"><option value="${own}">Add as my own item</option>${x.sugg.map((n) => `<option value="${esc(n)}">Did you mean ${esc(n)}?</option>`).join('')}</select></label>`}
      ${x.baseOpts.length ? `<label class="small">Which ${x.mi.baseChoices.kind === 'weapon' ? 'weapon' : 'armour'}? <select data-pib="${i}">${x.baseOpts.map((o) => `<option>${esc(o.name)}</option>`).join('')}</select></label>` : ''}</div>
    <label class="small pi-qty">Qty <input type="number" min="1" value="${x.qty}" data-piq="${i}"></label></div>`;
  const found = pick.filter((x) => x.match).length;
  const v = await ask('Paste a list: check and add', `<p class="small"><b>${found} of ${pick.length}</b> found in your database.${pick.length - found ? ' The rest can go in as your own items (name only, no numbers) or be left out: untick them.' : ''}</p><div class="pi-list">${pick.map(row).join('')}</div>`,
    [{ label: '◀ Back', value: 'back' }, { label: 'Add ticked items', value: 'add', kind: 'primary' }], {
      check: (val) => (val === 'add' && !document.querySelectorAll('#dlgBody [data-pi]:checked').length ? 'Tick at least one item.' : ''),
      onOpen: (body) => {
        const upd = () => { const n = body.querySelectorAll('[data-pi]:checked').length; const b = [...document.querySelectorAll('#dlg button')].find((x) => /Add ticked|Add \d/.test(x.textContent)); if (b) b.textContent = `Add ${n} item${n === 1 ? '' : 's'}`; };
        body.addEventListener('change', upd); upd();
      },
    });
  if (v === 'back') return pasteItemsDialog(raw);
  if (v !== 'add') return;
  let next = CL(); const added = [], own2 = [];
  for (const [i, x] of pick.entries()) {
    if (!$(`#dlgBody [data-pi="${i}"]`)?.checked && !document.querySelector(`[data-pi="${i}"]:checked`)) continue;
    const qty = Math.max(1, +(document.querySelector(`[data-piq="${i}"]`)?.value) || x.qty);
    let m = x.match;
    const s = document.querySelector(`[data-pis="${i}"]`)?.value;
    if (!m && s && s !== own) m = I.matchItem(lib, s, tables) || null;
    if (!m) { next = I.addItem(next, lib, { name: x.name, qty, custom: true }).character; own2.push(x.name); continue; }
    const base = document.querySelector(`[data-pib="${i}"]`)?.value || m.base;
    const e = m.entry ? lib.find('item', m.entry) : null, mi = e ? Q.magicInfo(e) : null;
    let name = !x.match && s ? s : x.name;
    if (mi?.baseChoices && base && !new RegExp(base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(name)) name = `${name} (${base})`;
    const r = I.addItem(next, lib, { name, qty, ...(e && fold(e.name) !== fold(name) ? { entry: e.name } : {}), ...(base && fold(base) !== fold(name) ? { base } : {}), ...(m.bonus ? { bonus: m.bonus } : {}) });
    next = r.character; added.push(name);
  }
  if (!added.length && !own2.length) return;
  await apply({ character: next, events: [] }, { snapshot: 'Before adding a pasted list of items' });
  toast(`Added ${added.length + own2.length} item${added.length + own2.length === 1 ? '' : 's'} to Items${own2.length ? ` (${own2.length} as your own: ${own2.join(', ')})` : ''}`, 'done', 7000);
}
const mundaneKind = (tables, name) => { const r = Q.mundane(tables, name); return r ? ({ weapon: 'Weapon', armor: 'Armour', shield: 'Shield', ammunition: 'Ammunition' }[r.kind] || (tables.tools.has(fold(r.name)) ? 'Tool' : 'Gear')) : ''; };

/** One of something into the party inventory (held by this character), from search or a database panel. */
async function addToParty(name, entry = null) {
  const m = entry && !Q.mundane(Q.equipmentTables(LB()), entry.name) ? Q.magicInfo(entry) : null;
  await saveParty(PI.addPartyItem(state.party, { name, qty: 1, ...(m ? { entry: entry.name, rarity: m.rarity } : {}) }, state.char?.name || '').party);
  toast(`Added ${esc(name)} to the party inventory`, 'ok done');
}
/** + Add on a search result: mundane gear by its name, a magic item through its own questions (which weapon, +1/+2/+3). */
async function addFromSearch(id) {
  if (!CL()) return;
  if (String(id).startsWith('eq:')) { const name = id.slice(3); await apply(I.addItem(CL(), LB(), { name, qty: 1 })); toast(`Added ${esc(name)} to Items`, 'ok done'); return; }
  const e = LB().byId(id); if (!e) return;
  if (fold(Q.mundane(Q.equipmentTables(LB()), e.name)?.name || '') === fold(e.name)) { await apply(I.addItem(CL(), LB(), { name: e.name, qty: 1 })); toast(`Added ${esc(e.name)} to Items`, 'ok done'); return; }
  return addMagicItem(e, 1);
}

/** A magic item that is "Any Simple or Martial weapon" asks which weapon, and its +1/+2/+3 where that varies. */
async function addMagicItem(entry, qty) {
  const lib = LB(), tables = Q.equipmentTables(lib), m = Q.magicInfo(entry);
  let base, bonus, name = entry.name;
  const opts = Q.baseOptions(tables, m);
  if (opts.length || m.variableBonus) {
    const v = await ask(entry.name, `${opts.length ? `<label>Which ${m.baseChoices.kind === 'weapon' ? 'weapon' : 'armour'}? <select id="mbBase">${opts.map((o) => `<option>${esc(o.name)}</option>`).join('')}</select></label>` : ''}
      ${m.variableBonus ? `<label>Bonus <select id="mbBonus"><option value="1">+1 (${esc((/(\w[\w ]*?) \(\+1\)/.exec(m.rarity) || [])[1] || '')})</option><option value="2">+2</option><option value="3">+3</option></select></label>` : ''}`,
    [{ label: 'Cancel', value: null }, { label: 'Add', value: true, kind: 'primary' }]);
    if (!v) return;
    base = $('#mbBase')?.value; bonus = m.variableBonus ? +$('#mbBonus').value : undefined;
    if (m.variableBonus) name = `${base || entry.name.replace(/,.*$/, '')} ${plus(bonus)}`;
    else if (base) name = `${entry.name} (${base})`;
  }
  const r = I.addItem(CL(), lib, { name, entry: entry.name, base, bonus, qty });
  await apply(r);
  toast(`Added ${esc(name)} to Items${r.events.some((e) => e.type === 'tracker') ? ' (charges tracked on Trackers)' : ''}`, 'ok done');
}

/* "Add to hit / damage / DC" boxes take what the bonus is made of (+DEX, +PROF), never a plain number:
   checked as you type (the box turns red, its value shows beside it) and again on Save, which then stays open. */
const ADJ_SEL = '#ieHitAdj, #ieDmgAdj, #soHitAdj, #soDcAdj, #foDc, #foAtk, #foAdd';
function adjCheck(sels) {
  for (const sel of sels) { const el = $(sel); if (el && !isBonusFormula(el.value, formulaVars())) { el.focus(); return `“${el.value.trim()}”: write what it is made of, like +DEX or +PROF, not a plain number`; } }
  return '';
}
function adjLive(root) {
  for (const el of root.querySelectorAll(ADJ_SEL)) {
    const out = document.createElement('span'); out.className = 'small muted adj-now'; el.after(out);
    const show = () => { const ok = isBonusFormula(el.value, formulaVars()); el.classList.toggle('bad', !ok);
      out.textContent = !el.value.trim() ? '' : ok ? ` = ${adjValue(el.value, formulaVars()) >= 0 && el.id !== 'foDc' ? '+' : ''}${adjValue(el.value, formulaVars())} now` : ' use +DEX, +PROF…'; };
    el.addEventListener('input', show); show();
  }
}
/** A feature's or item use's numbers, added by the player (the sheet reads none from the text): save or attack,
    DC / attack and damage written from the character's own numbers, dice, range. Saved per row, for you only. */
async function featOwnDialog(r) {
  const c = CL(), own = (A.actionPrefs(c).own || {})[r.key] || {};
  const opt = (v, l, cur) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`;
  const v = await ask(`Adjust: ${r.name}`, `<p class="small muted">The sheet reads a feature's numbers from its text only when it is clear (a save with damage on a failure, like Breath Weapon); add or correct them here. Write what they are made of, never a plain number: a DC like <b>8+CON+PROF</b> or <b>SPELLDC</b> (your spell save DC), an attack like <b>DEX+PROF</b>, damage like <b>+CHA</b>. They keep up as you level. For you only; the database stays as it is.</p>
    ${r.auto ? `<p class="small">The sheet read this feature's save, DC, dice and area from its text (shown on its row). Anything you set here replaces what it read.</p>` : ''}
    ${r.text ? `<div class="me-suggest"><button type="button" class="primary sm" data-fo-suggest>✨ Fill in from its text</button><span class="small muted">Check each box; nothing is saved until Save.</span></div>` : ''}
    <div class="row wrap"><label>Uses <select id="foHit">${opt('', 'Nothing to roll against', own.hit)}${opt('save', 'A saving throw', own.hit)}${opt('attack', 'An attack roll', own.hit)}</select></label>
    <label>Save <select id="foSave">${ABILITIES.map((k) => opt(k, k, own.save || 'DEX')).join('')}</select></label></div>
    <div class="row wrap"><label>Save DC <input id="foDc" value="${esc(own.dc || '')}" placeholder="e.g. 8+CON+PROF" style="width:130px" autocomplete="off"></label>
    <label>Attack <input id="foAtk" value="${esc(own.atk || '')}" placeholder="e.g. DEX+PROF" style="width:130px" autocomplete="off"></label></div>
    <div class="row wrap"><label>Damage dice <input id="foDice" value="${esc(own.dice || '')}" placeholder="e.g. 1d10" style="width:90px"></label>
    <label>Add <input id="foAdd" value="${esc(own.dmgAdd || '')}" placeholder="e.g. +CHA" style="width:100px" autocomplete="off"></label>
    <label>Type <select id="foType"><option value="">–</option>${opt('heal', 'Healing', own.type)}${DAMAGE_TYPES.map((t) => opt(t, t, own.type)).join('')}</select></label></div>
    <label>Range or area <input id="foRange" value="${esc(own.range || '')}" placeholder="e.g. 15 ft cone" style="width:160px"></label>
    <div class="row wrap"><label>Extra damage <input id="foX" value="${esc(own.xDice || '')}" placeholder="e.g. 1d6" style="width:90px"></label>
    <label>Its type <select id="foXT"><option value="">–</option>${DAMAGE_TYPES.map((t) => opt(t, t, own.xType)).join('')}</select></label></div>`,
    [...(Object.keys(own).length ? [{ label: 'Remove my numbers', value: 'reset', kind: 'danger' }] : []), { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }],
    { onOpen: adjLive, check: (val) => val !== 'save' ? '' : adjCheck(['#foDc', '#foAtk', '#foAdd'])
        || (['#foDice', '#foX'].map((s) => $(s).value.trim()).some((x) => x && !/^\d*d\d+$/i.test(x)) ? 'Dice like 1d10 (the sheet adds the rest)' : ''),
      onBody: (ev) => {
        if (!ev.target.closest('[data-fo-suggest]')) return;
        const s = A.suggestOwnNumbers(r.text), set = (sel, x) => { if (x && !$(sel).value) { $(sel).value = x; $(sel).classList.add('me-new'); $(sel).dispatchEvent(new Event('input')); } };
        if (s.hit && !$('#foHit').value) $('#foHit').value = s.hit; if (s.save) $('#foSave').value = s.save;
        set('#foDc', s.dc); set('#foDice', s.dice); set('#foAdd', s.dmgAdd); set('#foRange', s.range); if (s.type && !$('#foType').value) $('#foType').value = s.type;
        toast(Object.keys(s).length ? 'Filled in what the text says: check it' : 'Nothing found in its text to fill in');
      } });
  if (!v) return;
  const o = v === 'reset' ? {} : { hit: $('#foHit').value, save: $('#foHit').value === 'save' ? $('#foSave').value : '', dc: $('#foDc').value.trim(), atk: $('#foAtk').value.trim(), dice: $('#foDice').value.trim(), dmgAdd: $('#foAdd').value.trim(), type: $('#foType').value, range: $('#foRange').value.trim(), xDice: $('#foX').value.trim(), xType: $('#foXT').value };
  if (o.type === 'heal') { o.heal = true; delete o.type; }
  for (const k of Object.keys(o)) if (o[k] === '' || o[k] == null) delete o[k];
  await apply({ character: A.setOwnNumbers(CL(), r.key, o).character, events: [] });
  toast(Object.keys(o).length ? `${esc(r.name)}: your numbers saved` : `${esc(r.name)}: numbers removed`);
}
/** A spell's own numbers for this character: damage dice and type, range, an extra die. Blank keeps the spell's. */
async function spellOwnDialog(index) {
  const c = CL(), raw = (c.spells || [])[index]; if (!raw) return;
  const sp = characterSpells(c, LB()).find((x) => x.index === index), base = LB().find('spell', raw.name) || raw.data || {};
  const fx = A.spellEffect(base, D.totalLevel, 0, null, null).effects.find((x) => x.type !== 'heal') || {};
  const own = raw.own || {};
  const hit0 = A.spellHit(base, null), abOpt = (k) => `<option value="${k}" ${own.save === k ? 'selected' : ''}>${k}</option>`;
  const v = await ask(`Adjust: ${raw.name}`, `<p class="small muted">Put right what the sheet read wrong, for you only; the database stays as it is. Blank or Automatic keeps the spell's own. The sheet still works out your spell attack and save DC; to add what it misses, write what it is made of (+STR … +CHA, +PROF, +LVL, or − to take it off), never a plain number, so it keeps up as you level. Cantrip dice you set are used as written (they stop growing with your level).</p>
    <div class="row wrap"><label>Uses <select id="soHit"><option value="">Automatic (${hit0 ? (hit0.save ? `${hit0.save} save` : 'spell attack') : 'neither'})</option><option value="attack" ${own.hit === 'attack' ? 'selected' : ''}>A spell attack</option><option value="save" ${own.hit === 'save' ? 'selected' : ''}>A saving throw</option><option value="none" ${own.hit === 'none' ? 'selected' : ''}>Neither</option></select></label>
    <label>Save <select id="soSave"><option value="">Automatic</option>${ABILITIES.map(abOpt).join('')}</select></label></div>
    <div class="row wrap"><label>Add to attack <input id="soHitAdj" value="${esc(own.hitAdj ?? '')}" placeholder="e.g. +PROF" style="width:110px" autocomplete="off"></label><label>Add to save DC <input id="soDcAdj" value="${esc(own.dcAdj ?? '')}" placeholder="e.g. +WIS" style="width:110px" autocomplete="off"></label></div>
    <div class="row wrap"><label>Damage dice <input id="soDice" value="${esc(own.dice || '')}" placeholder="${esc(fx.dice || 'e.g. 2d8')}" style="width:100px"></label>
    <label>Damage type <select id="soType"><option value="">${esc(fx.type && fx.type !== 'damage' ? fx.type : 'As the spell')}</option>${DAMAGE_TYPES.map((t) => `<option ${own.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label></div>
    <label>Range <input id="soRange" value="${esc(own.range || '')}" placeholder="${esc(base.fields?.Range || '')}" style="width:160px"></label>
    <div class="row wrap"><label>Extra damage <input id="soX" value="${esc(own.xDice || '')}" placeholder="e.g. 1d6" style="width:100px"></label>
    <label>Its type <select id="soXT"><option value="">–</option>${DAMAGE_TYPES.map((t) => `<option ${own.xType === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label></div>`,
    [...(raw.own ? [{ label: 'Reset to the spell', value: 'reset', kind: 'danger' }] : []), { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }],
    { onOpen: adjLive, check: (val) => val === 'save' ? adjCheck(['#soHitAdj', '#soDcAdj']) : '' });
  if (!v) return;
  const o = v === 'reset' ? {} : { hit: $('#soHit').value, save: $('#soSave').value, hitAdj: $('#soHitAdj').value.trim(), dcAdj: $('#soDcAdj').value.trim(), dice: $('#soDice').value.trim(), type: $('#soType').value, range: $('#soRange').value.trim(), xDice: $('#soX').value.trim(), xType: $('#soXT').value };
  if (o.dice && !/^\d*d\d+$/i.test(o.dice)) return toast('Damage dice like 2d8 (the sheet adds the rest)', 'warn');
  if (o.xDice && !/^\d*d\d+$/i.test(o.xDice)) return toast('Extra damage like 1d6', 'warn');
  for (const k of Object.keys(o)) if (o[k] === '' || o[k] == null) delete o[k];
  const next = JSON.parse(JSON.stringify(c)); if (Object.keys(o).length) next.spells[index].own = o; else delete next.spells[index].own;
  await apply({ character: next, events: [] });
  toast(Object.keys(o).length ? `${esc(raw.name)}: your numbers saved` : `${esc(raw.name)}: back to the spell's own`);
  void sp;
}
async function editItemDialog(id, toFx = false) {
  const it = id ? CL().inventory.find((x) => x.id === id) : { name: '', qty: 1, notes: '', weight: '' };
  if (!it) return;
  const tables = Q.equipmentTables(LB());
  const v = await ask(id ? `Edit ${it.name}` : 'Your own item', `<label>Name <input id="ieName" value="${esc(it.name)}"></label>
    <label>Friendly name <input id="ieNick" value="${esc(it.nick || '')}" placeholder="Optional: shown on its spells, e.g. Cittern"></label>
    <div class="row"><label>Quantity <input id="ieQty" type="number" min="1" value="${it.qty || 1}" style="width:80px"></label><label>Weight each (lb) <input id="ieW" type="number" min="0" step="0.01" value="${it.weight ?? ''}" style="width:90px" placeholder="from table"></label><label>Magic bonus <select id="ieBonus"><option value="">none</option>${[1, 2, 3].map((n) => `<option value="${n}" ${+it.bonus === n ? 'selected' : ''}>+${n}</option>`).join('')}</select></label></div>
    <label>Works as (weapon or armour from the tables) <select id="ieBase"><option value="">–</option>${[...tables.weapons.values(), ...tables.armor.values()].map((w) => `<option ${it.base === w.name ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>
    <label>Needs attunement <select id="ieAtt"><option value="">Automatic${id ? ` (${Q.resolveItem(LB(), tables, { ...it, attune: undefined }).needsAttunement ? 'yes' : 'no'})` : ''}</option><option value="yes" ${it.attune === true ? 'selected' : ''}>Yes</option><option value="no" ${it.attune === false ? 'selected' : ''}>No</option></select></label>
    <label>Rarity <select id="ieRar"><option value="">${(() => { const m = Q.resolveItem(LB(), tables, { ...it, rarity: undefined }).magic; return m?.rarity ? `From the database (${esc(m.rarity)})` : 'None'; })()}</option>${['common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact'].map((x) => `<option value="${x}" ${String(it.rarity || '').toLowerCase() === x ? 'selected' : ''}>${x[0].toUpperCase() + x.slice(1)}</option>`).join('')}</select></label>
    ${(() => { const rr = id ? Q.resolveItem(LB(), tables, it) : null; if (!(rr?.kind === 'weapon' || (it.base && [...tables.weapons.values()].some((w) => w.name === it.base)))) return '';
      const w = rr?.rec || {};
      const abOpt = (k) => `<option value="${k}" ${it.ability === k ? 'selected' : ''}>${k}</option>`;
      return `<fieldset class="ie-atk"><legend>Attack: put right what the sheet read wrong <span class="small muted">(blank or Automatic keeps its own)</span></legend>
      <div class="row wrap"><label>Ability <select id="ieAb"><option value="">Automatic</option>${ABILITIES.map(abOpt).join('')}</select></label>
      <label>Proficient <select id="ieProf"><option value="">Automatic</option><option value="yes" ${it.proficient === true ? 'selected' : ''}>Yes</option><option value="no" ${it.proficient === false ? 'selected' : ''}>No</option></select></label></div>
      <div class="row wrap"><label>Add to hit <input id="ieHitAdj" value="${esc(it.hitAdj ?? '')}" placeholder="e.g. +PROF" style="width:110px" autocomplete="off"></label>
      <label>Add to damage <input id="ieDmgAdj" value="${esc(it.dmgAdj ?? '')}" placeholder="e.g. +DEX" style="width:110px" autocomplete="off"></label></div>
      <div class="row wrap"><label>Damage dice <input id="ieDice" value="${esc(it.dmgDice || '')}" placeholder="${esc(w.damage || 'e.g. 1d8')}" style="width:90px"></label>
      <label>Damage type <select id="ieDtype"><option value="">${esc(w.damageType || 'As the weapon')}</option>${DAMAGE_TYPES.map((t) => `<option ${it.dmgType === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <label>Range <input id="ieRange" value="${esc(it.atkRange || '')}" placeholder="${esc(w.range || '5 ft')}" style="width:100px"></label></div>
      <div class="row wrap"><label>Extra damage <input id="ieXDice" value="${esc(it.xDice || '')}" placeholder="e.g. 1d6" style="width:90px"></label>
      <label>Its type <select id="ieXType"><option value="">–</option>${DAMAGE_TYPES.map((t) => `<option ${it.xType === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label></div>
      <p class="small muted">The sheet still adds your ability, Proficiency Bonus and the magic bonus. To add what it misses, write what it is made of: +STR, +DEX, +CON, +INT, +WIS, +CHA, +PROF or +LVL (or − to take it off), so it keeps up as you level.</p></fieldset>`; })()}
    <fieldset class="ie-fx"><legend>Changes it gives <span class="small muted">(while equipped${id && Q.resolveItem(LB(), tables, it).needsAttunement ? ' and attuned' : ''})</span></legend>
      <div id="ieFx">${(it.effects || []).map((e) => modeRowHtml('num', e.stat, e.value, '', e.only)).join('')}</div>
      <button type="button" class="sm" data-ie-fx>+ Add a change</button>
      <p class="small muted">For example <b>Speed</b> <b>+10</b>, <b>AC</b> <b>+1</b>, <b>One skill</b> Stealth <b>+2</b>, <b>All saving throws</b> <b>+1</b>. A number, or an ability modifier or Proficiency Bonus (<b>CHA</b>, <b>PB</b>) worked out from your sheet. It shows in the numbers and their breakdowns.</p>
      <datalist id="meVals">${['+1', '+2', '+5', '+10', 'STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA', 'PB'].map((x) => `<option value="${x}">`).join('')}</datalist></fieldset>
    <label>Description <span class="small muted">(what the item does; shown in its panel)</span><textarea id="ieDesc" style="min-height:90px">${esc(it.desc || '')}</textarea></label>
    <label>Notes <textarea id="ieNotes" style="min-height:70px">${esc(it.notes || '')}</textarea></label>`, [{ label: 'Cancel', value: null }, { label: 'Save', value: true, kind: 'primary' }],
    { onOpen: (el) => { adjLive(el); if (toFx) { const f = el.querySelector('#ieFx'); if (f && !f.children.length) f.insertAdjacentHTML('beforeend', modeRowHtml('num', 'speed', '')); setTimeout(() => el.querySelector('.ie-fx')?.scrollIntoView({ block: 'start' }), 50); } el.addEventListener('change', (e) => { if (e.target.classList.contains('me-stat')) { const sub = e.target.parentElement.querySelector('.me-sub'), h = modeSubOptions(e.target.value, ''); sub.innerHTML = h; sub.hidden = !h; } }); },
      onBody: (ev) => { if (ev.target.closest('[data-ie-fx]')) document.getElementById('ieFx').insertAdjacentHTML('beforeend', modeRowHtml('num', 'speed', '')); const del = ev.target.closest('[data-me-del]'); if (del) del.closest('.me-row').remove(); },
      check: () => adjCheck(['#ieHitAdj', '#ieDmgAdj']) });
  if (!v) return;
  const fx = readModeRows(document.getElementById('ieFx') || document.createElement('div')).effects.filter((e) => e.stat !== 'tempHp' && !A.isModeDie(e.value));
  const patch = { name: $('#ieName').value.trim() || it.name || 'Item', nick: $('#ieNick').value.trim(), qty: Math.max(1, +$('#ieQty').value || 1), weight: $('#ieW').value === '' ? '' : +$('#ieW').value, bonus: $('#ieBonus').value === '' ? '' : +$('#ieBonus').value, base: $('#ieBase').value, notes: $('#ieNotes').value.trim(), effects: fx.length ? fx : '', desc: $('#ieDesc').value.trim(), attune: $('#ieAtt').value === 'yes' ? true : $('#ieAtt').value === 'no' ? false : '', rarity: $('#ieRar').value,
    ...($('#ieDice') ? { dmgDice: $('#ieDice').value.trim(), dmgType: $('#ieDtype').value, atkRange: $('#ieRange').value.trim(), xDice: $('#ieXDice').value.trim(), xType: $('#ieXType').value,
      ability: $('#ieAb').value, proficient: $('#ieProf').value === 'yes' ? true : $('#ieProf').value === 'no' ? false : '', hitAdj: $('#ieHitAdj').value.trim(), dmgAdj: $('#ieDmgAdj').value.trim() } : {}) };
  if (patch.dmgDice && !/^\d*d\d+$/i.test(patch.dmgDice)) return toast('Damage dice like 1d8 or 2d6', 'warn');
  if (patch.xDice && !/^\d*d\d+$/i.test(patch.xDice)) return toast('Extra damage like 1d6', 'warn');
  // Made here on purpose: your own, so the Import check doesn't ask to match it.
  if (!id) { const own = !Q.mundane(tables, patch.name) && !LB().find('item', patch.name); await apply(I.addItem(CL(), LB(), { ...patch, custom: own ? true : undefined, ownOk: own ? true : undefined })); return; }
  await apply(I.updateItem(CL(), LB(), id, patch));
}

async function goldDialog(dir) {
  const v = await ask(dir > 0 ? 'Receive money' : 'Spend money', `<div class="coins">${I.COINS.map((k) => `<label><span>${k.toUpperCase()}</span><input type="number" min="0" class="num" data-g="${k}" value="0"></label>`).join('')}</div>
    <p class="small muted">${dir > 0 ? 'Added to your purse as these coins.' : 'Paid from your coins; change comes back as gold, silver and copper.'}</p>`, [{ label: 'Cancel', value: null }, { label: dir > 0 ? 'Receive' : 'Spend', value: true, kind: 'primary' }]);
  if (!v) return;
  const amt = Object.fromEntries(I.COINS.map((k) => [k, Math.max(0, +document.querySelector(`#dlgBody [data-g="${k}"]`)?.value || 0)]));
  if (dir > 0) { const cur = { ...(CL().currency || {}) }; for (const k of I.COINS) cur[k] = (+cur[k] || 0) + amt[k]; await apply(I.setCurrency(CL(), cur)); return; }
  const r = I.addGold(CL(), -Q.wealthGp(amt));
  await apply(r);
}

async function startingEquipmentDialog(p, about, later) {
  const lib = LB();
  const opts = I.equipmentChoices(lib, p.source === 'background' ? 'background' : 'class', p.source === 'background' ? CL().background : p.cls);
  if (!opts.length) { await apply({ character: L.completePending(CL(), p.id).character, events: [] }); return 'done'; }
  const other = p.source === 'background' ? 'class' : 'background';
  const v = await ask(p.title, `<p class="small">${p.source === 'background' ? `From your background, <b>${esc(CL().background || '')}</b>.` : `From your class, <b>${esc(p.cls)}</b>.`} You get your ${other}'s starting equipment as well: under the 2024 rules you take both. Pick one option.</p><div class="choice">${opts.map((o) => `<details class="opt"><summary><span><b>Option ${o.label}</b> <span class="muted small" style="display:block">${esc(o.text)}</span></span><span class="info" aria-hidden="true">i</span></summary>
      <ul class="small">${o.items.map((it) => `<li>${it.qty > 1 ? it.qty + ' × ' : ''}${esc(it.name)}${it.detail ? ` (${esc(it.detail)})` : ''}</li>`).join('')}${o.gp ? `<li>${o.gp} GP</li>` : ''}</ul>
      <button type="button" class="primary" data-opt="${o.label}">Take option ${o.label}</button></details>`).join('')}</div><p class="small muted">Packs are opened into their contents. Armour, a Shield and weapons from your class are put on for you.</p>`, later,
  { onBody: (ev, finish) => { const b = ev.target.closest('[data-opt]'); if (b) finish('opt:' + b.dataset.opt); } });
  if (!v || !v.startsWith('opt:')) return v || 'later';
  const r = L.chooseStartingEquipment(CL(), lib, p.id, v.slice(4));
  await apply({ character: r.character, events: [] }, { snapshot: `Before ${p.title}` });
  toast(`${r.added.length} item${r.added.length === 1 ? '' : 's'}${r.gp ? ` and ${r.gp} GP` : ''} added to Items`, 'ok done', 4500);
  return 'done';
}

/* ---------- companions, familiars, summons and Wild Shape forms ---------- */
let lastCompCrit = null;   // "id|item" after a companion's natural 20
const compViews = () => (state.char.companions || []).map((comp) => sbEdited(C.companionView(state.char, LB(), D, comp)));
const compById = (id) => (state.char.companions || []).find((x) => x.id === id);
const compView = (id) => { const comp = compById(id); return comp ? sbEdited(C.companionView(state.char, LB(), D, comp)) : null; };
/* A stat block's text tweaked by hand: kept on this device only (not in the character file, so never synced or sent). */
const sbEditKey = (id) => `sbEdit:${state.char?.id}:${id}`;
function sbEdited(v) {
  const ed = v && !v.missing && lsGet(sbEditKey(v.comp.id), null);
  if (!ed) return v;
  const b = { ...v.block, lines: (v.block.lines || []).map(([l, t]) => [l, ed['line|' + l] ?? t]),
    sections: (v.block.sections || []).map((sec) => ({ ...sec, items: (sec.items || []).map((it) => ({ ...it, text: ed[`${sec.heading}|${it.name}`] ?? it.text })) })) };
  if (ed.speed != null) b.speed = ed.speed;
  return { ...v, block: b, edited: true };
}
async function sbTextDialog(id) {
  const v = compView(id); if (!v || v.missing) return;
  const raw = C.companionView(state.char, LB(), D, compById(id));
  const ed = lsGet(sbEditKey(id), {}) || {};
  const ta = (k, label, text) => `<label class="small"><b>${esc(label)}</b><textarea data-sbk="${esc(k)}" rows="${Math.min(8, Math.max(2, Math.ceil(String(text || '').length / 60)))}">${esc(ed[k] ?? text ?? '')}</textarea></label>`;
  const b = raw.block;
  const html = `<p class="small muted">Changes stay on this device only: they aren't saved in the character, synced or sent to your DM. Reset puts the stat block back.</p>
    ${ta('speed', 'Speed', b.speed)}${(b.lines || []).map(([l, t]) => ta('line|' + l, l, t)).join('')}
    ${(b.sections || []).map((sec) => `<h4 class="small muted">${esc(sec.heading)}</h4>${(sec.items || []).map((it) => ta(`${sec.heading}|${it.name}`, it.name, it.text)).join('')}`).join('')}`;
  const r = await ask(`Edit text: ${v.name}`, html, [{ label: 'Cancel', value: null }, ...(v.edited ? [{ label: 'Reset', value: 'reset', kind: 'danger' }] : []), { label: 'Save', value: 'save', kind: 'primary' }]);
  if (r === 'reset') { localStorage.removeItem('elarun.sheet.' + sbEditKey(id)); render(); return toast('Stat block back to the original'); }
  if (r !== 'save') return;
  const out = {};
  const orig = { speed: b.speed, ...Object.fromEntries((b.lines || []).map(([l, t]) => ['line|' + l, t])), ...Object.fromEntries((b.sections || []).flatMap((sec) => (sec.items || []).map((it) => [`${sec.heading}|${it.name}`, it.text]))) };
  document.querySelectorAll('[data-sbk]').forEach((x) => { const k = x.dataset.sbk; if (x.value !== (orig[k] ?? '')) out[k] = x.value; });
  if (Object.keys(out).length) lsSet(sbEditKey(id), out); else localStorage.removeItem('elarun.sheet.' + sbEditKey(id));
  render(); toast('Saved on this device');
}

/** Action text with its attack bonuses and damage dice as buttons. */
function compTextHtml(id, item, text) {
  return S.rollableParts(text).map((p) => p.t === 'text' ? esc(p.v)
    : p.t === 'hit' ? `<button class="inl" data-act="cRoll" data-id="${esc(id)}" data-k="hit" data-v="${p.v}" data-item="${esc(item)}" aria-label="Attack roll ${esc(p.raw)}">${esc(p.raw)}</button>`
    : `<button class="inl dmg" data-act="cRoll" data-id="${esc(id)}" data-k="dmg" data-v="${esc(p.v)}" data-type="${esc(p.type)}" data-item="${esc(item)}" aria-label="Roll ${esc(p.raw)}">${esc(p.raw)}</button>`).join('').replace(/\n/g, '<br>');
}

function compHpHtml(v) {
  if (v.comp.kind === 'form') {
    // In a Wild Shape form you're still on your own Hit Points: damage, healing and temp HP go to you.
    if (state.char.play?.form !== v.comp.id) return '';
    const id = esc(v.comp.id);
    return `<div class="comp-hp"><div class="hp-ctl"><input type="number" inputmode="numeric" min="0" placeholder="Amount" data-camt="${id}" aria-label="Amount">
    <button class="danger" data-act="cDmg" data-id="${id}">Damage</button><button class="ok" data-act="cHeal" data-id="${id}">Heal</button><button data-act="cTemp" data-id="${id}">Temp</button></div></div>`;
  }
  if (v.hpMax == null) return '';
  const id = esc(v.comp.id), pct = v.hpMax ? Math.round(v.hp / v.hpMax * 100) : 0;
  return `<div class="comp-hp">
    <span class="hp-bar ${hpBand(pct)}"><i style="width:${pct}%"></i></span>
    <div class="hp-ctl"><input type="number" inputmode="numeric" min="0" placeholder="Amount" data-camt="${id}" aria-label="Amount for ${esc(v.name)}">
    <button class="danger" data-act="cDmg" data-id="${id}">Damage</button><button class="ok" data-act="cHeal" data-id="${id}">Heal</button><button data-act="cTemp" data-id="${id}">Temp</button></div></div>`;
}

/** A stat block as the old sheet drew it: a parchment card, name in red, AC / HP / Speed boxes, the six
    abilities in a row, then properties and traits on the left, actions on the right. Numbers are buttons that roll. */
function compBlockHtml(v) {
  const b = v.block, id = esc(v.comp.id), used = v.comp.used || {};
  const chk = (ab) => b.mods[ab] + (b.bond ? D.pb : 0);
  const box = (l, val, extra = '') => val === '' || val == null ? '' : `<div class="sb-box"${extra}><span class="l">${l}</span><span class="v">${val}</span></div>`;
  const head = `<div class="sb-top"><div class="sb-name"><div class="n">${esc(v.blockName || v.name)}</div>${b.meta ? `<div class="m">${esc(b.meta)}</div>` : ''}</div>
    <div class="sb-boxes">${box('AC', esc(b.acValue ?? b.ac ?? '–'))}${box('HP', esc(v.hpMax != null ? v.hpMax : b.hp || '–'))}${box('Speed', esc(b.speed || '–'))}
    <button class="sb-box" data-act="cRoll" data-id="${id}" data-k="init" data-v="${b.initiative}" title="Roll initiative"><span class="l">Init</span><span class="v">${sign(b.initiative)}</span></button>${b.pb != null ? box('PB', sign(b.pb)) : ''}</div></div>`;
  const scores = `<div class="sb-abil">${ABILITIES.map((ab) => `<div class="sb-ab"><span class="l">${ab}</span><button data-act="cRoll" data-id="${id}" data-k="check" data-ab="${ab}" data-v="${chk(ab)}" title="${ABILITY_NAMES[ab]} check">${b.scores[ab] ?? '–'} (${sign(chk(ab))})</button><button class="sv" data-act="cRoll" data-id="${id}" data-k="save" data-ab="${ab}" data-v="${b.saveMods[ab]}" title="${ABILITY_NAMES[ab]} save">save ${sign(b.saveMods[ab])}</button></div>`).join('')}</div>`;
  const lines = b.lines.filter(([l]) => l !== 'Saving Throws').map(([l, val]) => `<p class="sb-p"><b>${esc(l === 'CR' ? 'Challenge' : l)}</b> ${esc(val)}${l === 'CR' && b.pb != null && !/PB/.test(val) ? ` · <b>PB</b> ${sign(b.pb)}` : ''}</p>`).join('');
  const item = (it) => {
    const u = it.uses, n = used[it.name] || 0;
    const pips = u ? ` <span class="pips inline">${Array.from({ length: u.max }, (_, k) => `<button class="pip sq" data-act="cUse" data-id="${id}" data-item="${esc(it.name)}" data-max="${u.max}" data-i="${k}" aria-pressed="${k < n}" aria-label="${esc(it.name)} use ${k + 1}"></button>`).join('')}${u.recharge && n ? `<button class="inl" data-act="cRecharge" data-id="${id}" data-item="${esc(it.name)}" data-r="${u.recharge}">Roll recharge</button>` : ''}</span>` : '';
    return `<p class="sb-p"><b><i>${esc(it.name)}.</i></b>${pips} ${compTextHtml(v.comp.id, it.name, it.text)}</p>`;
  };
  const sec = (s) => `<div class="sb-sec"><div class="sb-h">${esc(s.heading)}</div>${s.intro ? `<p class="sb-p">${compTextHtml(v.comp.id, s.heading, s.intro)}</p>` : ''}${s.items.map(item).join('')}</div>`;
  const isAct = (h) => /action|reaction|legendary|lair|bonus/i.test(h);
  const left = lines + b.sections.filter((s) => !isAct(s.heading)).map(sec).join('');
  const right = b.sections.filter((s) => isAct(s.heading)).map(sec).join('');
  const formNote = v.comp.kind === 'form' ? `<p class="small muted">In this form you keep your own HP, Hit Point Dice, Intelligence, Wisdom and Charisma, class features, languages, feats and proficiencies (use the higher of yours and the form's).</p>` : '';
  return `<div class="sb">${head}<div class="sb-rule"></div>${scores}${right ? `<div class="sb-cols"><div>${left}</div><div>${right}</div></div>` : left}</div>${formNote}`;
}

function compChoicesHtml(v) {
  const id = esc(v.comp.id);
  const bits = [];
  if (v.variants.length) bits.push(`<label class="small">${v.needsVariant ? '<b>Choose:</b> ' : ''}Form <select data-act="cVariant" data-id="${id}"><option value="">–</option>${v.variants.map((x) => `<option ${x === v.variant ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`);
  if (v.comp.spell || v.needsLevel || v.comp.spellLevel) bits.push(`<label class="small">${v.needsLevel ? '<b>Choose:</b> ' : ''}Cast at level <select data-act="cLevel" data-id="${id}"><option value="">–</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option ${n === +v.comp.spellLevel ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`);
  return bits.length ? `<div class="row wrap comp-choices${v.needsVariant || v.needsLevel ? ' banner' : ''}">${bits.join('')}</div>` : '';
}

function companionCardHtml(v, { play = false } = {}) {
  const comp = v.comp, id = esc(comp.id);
  const kind = C.KINDS[comp.kind] || 'Companion';
  if (v.missing) return `<div class="card comp"><h3><span class="grow">${esc(v.name)}</span><span class="tag">${esc(kind)}</span></h3>
    <div class="banner">Its stat block (${esc(v.label)}) isn't in your library. Load the DM database again, or link it to another stat block.</div>
    <div class="row wrap"><button data-act="cLink" data-id="${id}">Link to a stat block…</button><button class="danger" data-act="cRemove" data-id="${id}">Remove</button></div></div>`;
  const inForm = state.char.play?.form === comp.id;
  const sub = [v.nicknamed ? v.blockName : '', kind, comp.spell ? `${comp.spell}${comp.spellLevel ? ' (level ' + comp.spellLevel + ')' : ''}` : '', v.variant || ''].filter(Boolean).join(' · ');
  const top = comp.kind === 'form'
    ? `<button class="${inForm ? '' : 'primary'}" data-act="${inForm ? 'cRevert' : 'cTransform'}" data-id="${id}">${inForm ? 'Revert' : 'Transform'}</button>`
    : `<button data-act="cActive" data-id="${id}" aria-pressed="${!!comp.active}" title="${comp.active ? 'With you now. Tap if it’s elsewhere: it moves to the Away line (tap its name there to bring it back).' : 'Away. Tap when it’s back with you.'}">${comp.active ? '✓ With you' : 'Away'}</button>`;
  const b = v.block || {};
  // AC, HP (now / most) and temp HP can be typed straight in, as on the old sheet. A Wild Shape form uses your own HP (2024).
  const num = (k, val, lab, w = 46) => `<input type="number" inputmode="numeric" class="cq-in num" data-cset="${k}" data-id="${id}" value="${val ?? ''}" aria-label="${lab} of ${esc(v.name)}" style="width:${w}px">`;
  const hpCell = comp.kind === 'form'
    ? `<span class="cq"><span class="l">HP (yours)</span><span class="v num">${P.currentHp(state.char, D)}<span class="muted">/${D.hpMax}</span>${+state.char.play?.temp ? ` <span class="temp">+${+state.char.play.temp}</span>` : ''}</span></span>`
    : v.hpMax != null ? `<span class="cq"><span class="l">HP</span><span class="v num">${num('hp', v.hp, 'Hit points')}<span class="muted">/</span>${num('hpMax', v.hpMax, 'Hit point maximum')}${v.hpMaxSet ? `<button class="cq-reset" data-act="cReset" data-k="hpMax" data-id="${id}" title="Back to the stat block's HP${v.hpMaxBlock != null ? ` (${v.hpMaxBlock})` : ''}" aria-label="Reset HP maximum">↺</button>` : ''}</span></span><span class="cq"><span class="l">Temp</span><span class="v">${num('temp', v.temp || 0, 'Temporary Hit Points', 40)}</span></span>`
    : `<span class="cq"><span class="l">HP</span><span class="v num">${esc(b.hp || '–')}</span></span>`;
  const quick = `<div class="comp-quick"><span class="cq"><span class="l">AC</span><span class="v">${num('ac', b.acValue ?? b.ac ?? '', 'Armor Class', 44)}${v.acSet ? `<button class="cq-reset" data-act="cReset" data-k="ac" data-id="${id}" title="Back to the stat block's AC${v.acBlock != null ? ` (${v.acBlock})` : ''}" aria-label="Reset AC">↺</button>` : ''}</span></span>${hpCell}<span class="cq wide"><span class="l">Speed</span><span class="v">${esc(b.speed || '–')}</span></span></div>`;
  const order = play ? '' : `<span class="comp-ord"><span class="drag" data-drag title="Drag to reorder" aria-hidden="true">⠿</span><button class="icon sm" data-act="cMove" data-id="${id}" data-d="-1" aria-label="Move ${esc(v.name)} up">▲</button><button class="icon sm" data-act="cMove" data-id="${id}" data-d="1" aria-label="Move ${esc(v.name)} down">▼</button></span>`;
  const head = `<h3>${order}<span class="grow"><span>${esc(v.name)}</span><span class="sub">${esc(sub)}</span></span>${top}</h3>${quick}`;
  const fk = `comp:${comp.id}${play ? ':play' : ''}`, open = state.folds?.[fk] ?? (play ? inForm : false);
  const body = compBlockHtml(v);
  const tools = `<div class="row wrap" style="margin-top:8px"><button data-act="cEdit" data-id="${id}">Edit</button><button data-act="cText" data-id="${id}" title="Change the stat block's wording, on this device only">Edit text${v.edited ? ' <span class="pill sm">Changed</span>' : ''}</button><button data-act="cLink" data-id="${id}">Change stat block…</button><button class="danger" data-act="cRemove" data-id="${id}">Remove</button></div>`;
  const notes = comp.notes ? `<p class="small">${esc(comp.notes)}</p>` : '';
  const more = `<details class="comp-more" data-fold="${esc(fk)}"${open ? ' open' : ''}><summary>Stat block</summary>${body}</details>`;
  if (play) return `<div class="card comp ${inForm ? 'form-on' : ''}">${head}${compChoicesHtml(v)}${compHpHtml(v)}${more}</div>`;
  return `<div class="card comp ${inForm ? 'form-on' : ''}" data-dkind="comp" data-dkey="${id}">${head}${compChoicesHtml(v)}${compHpHtml(v)}${more}${notes}${tools}</div>`;
}

function companionsHtml() {
  const views = compViews();
  const lim = C.wildShapeLimits(LB(), D);
  const forms = views.filter((v) => v.comp.kind === 'form');
  const shape = lim ? `<p class="small muted">Wild Shape: ${forms.length} of ${lim.known} known forms · up to CR ${lim.maxCr < 1 ? `1/${Math.round(1 / lim.maxCr)}` : lim.maxCr}${lim.fly ? ', Fly Speed allowed' : ', no Fly Speed'}.</p>` : '';
  const anyOpen = views.some((v) => state.folds?.['comp:' + v.comp.id]);
  const head = `<div class="card"><h3><span class="grow">Companions</span>${views.length ? `<button data-act="cFoldAll" data-open="${anyOpen ? 0 : 1}">${anyOpen ? '⊟ Collapse all' : '⊞ Expand all'}</button>` : ''}<button class="primary" data-act="cAdd">Add</button></h3>${shape}
    ${views.length ? '' : '<p class="muted">Familiars, summons, companions such as a Beast Master’s beast, and Wild Shape forms go here. Their numbers come from the stat block and your level.</p>'}</div>`;
  // Familiars and companions first, then Wild Shape forms; each in the player's order (drag ⠿ or ▲▼).
  const pals = views.filter((v) => v.comp.kind !== 'form');
  return head + pals.map((v) => companionCardHtml(v)).join('') + (forms.length ? `${pals.length ? '<h4 class="small muted comp-grp">Wild Shape forms</h4>' : ''}${forms.map((v) => companionCardHtml(v)).join('')}` : '');
}

/** On the Play screen: companions marked "with you", and the form you're in. */
function playCompanionsHtml() {
  const form = state.char.play?.form;
  const views = compViews();
  const cards = views.filter((v) => (v.comp.kind === 'form' ? v.comp.id === form : v.comp.active)).map((v) => companionCardHtml(v, { play: true })).join('');
  // Away (elsewhere): one slim line, so marking one Away never makes it vanish; tap a name to bring it back.
  const away = views.filter((v) => v.comp.kind !== 'form' && !v.comp.active);
  const awayLine = away.length ? `<div class="comp-away"><span class="ca-l">Away</span>${away.map((v) => `<button type="button" class="ca-b" data-act="cActive" data-id="${esc(v.comp.id)}" title="${esc(v.name)} is away. Tap when it’s back with you.">${ico('fa:paw')} ${esc(v.name)}</button>`).join('')}</div>` : '';
  return cards + awayLine;
}

function rollCompDamage(v, dice, type, item) {
  const key = `${v.comp.id}|${item}`, crit = lastCompCrit === key;
  const expr = crit ? dice.replace(/(\d+)d(\d+)/g, (m, a, s) => `${2 * a}d${s}`) : dice;
  const r = rollExpr(expr);
  if (!r) return;
  if (crit) lastCompCrit = null;
  const detail = r.parts.map((p) => p.rolls ? p.rolls.join(' + ') : sign(p.flat)).join(' ');
  const label = `${v.name}: ${item}${crit ? ' (critical)' : ''}`;
  logRoll(`${label}: ${r.total} ${type} (${detail})`); state.rolls = state.rolls.slice(0, 30);
  toast(`${esc(label)}: <b>${r.total}</b> ${esc(type)} <span class="muted">(${esc(detail)})</span>`, 'roll', 5000, true);
  const log = $('#rollLog'); if (log) log.innerHTML = rollLogHtml();
}

async function companionClick(act, el) {
  const id = el.dataset.id, v = id ? compView(id) : null;
  const amt = () => Math.floor(+(document.querySelector(`[data-camt="${CSS.escape(id)}"]`)?.value || 0));
  switch (act) {
    case 'cAdd': return addCompanionDialog();
    case 'cMove': return apply(C.moveCompanion(CL(), id, +el.dataset.d));
    case 'cRoll': {
      const k = el.dataset.k, n = +el.dataset.v;
      if (k === 'dmg') return rollCompDamage(v, el.dataset.v, el.dataset.type || '', el.dataset.item || '');
      const label = k === 'hit' ? `${v.name}: ${el.dataset.item} attack` : k === 'init' ? `${v.name}: initiative` : `${v.name}: ${ABILITY_NAMES[el.dataset.ab]} ${k === 'save' ? 'save' : 'check'}`;
      const r = rollTest(label, n);
      if (k === 'hit') { lastCompCrit = r.nat20 ? `${id}|${el.dataset.item}` : null; if (r.nat20) toast('Natural 20: tap the damage for critical damage (dice doubled)', 'alert', 4000); }
      return;
    }
    case 'cDmg': if (compById(id)?.kind === 'form') { const a = amt(); if (a > 0) await apply(P.damage(CL(), LB(), a)); return; } { const a = amt(); if (a > 0) { await apply(C.companionDamage(CL(), id, a, v.hpMax)); const after = compView(id); if (after?.hp === 0) toast(`${esc(v.name)} is down`, 'bad', 4500); } return; }
    case 'cHeal': if (compById(id)?.kind === 'form') { const a = amt(); if (a > 0) await apply(P.heal(CL(), LB(), a)); return; } { const a = amt(); if (a > 0) await apply(C.companionHeal(CL(), id, a, v.hpMax)); return; }
    case 'cTemp': if (compById(id)?.kind === 'form') { const a = amt(); if (a >= 0) await apply(P.setTempHp(CL(), a, { replace: true })); return; } { const a = amt(); if (a > 0) await apply(C.companionTemp(CL(), id, a)); return; }
    case 'cUse': {
      const used = (compById(id).used || {})[el.dataset.item] || 0, k = +el.dataset.i;
      const want = k < used ? k : k + 1;
      await apply(C.useCompanionAbility(CL(), id, el.dataset.item, want - used, +el.dataset.max));
      return;
    }
    case 'cRecharge': {
      const roll = rollDie(6), ok = roll >= +el.dataset.r;
      toast(`${esc(el.dataset.item)}: rolled ${roll}, ${ok ? 'recharged' : 'not yet'}`, ok ? 'roll' : 'roll bad');
      if (ok) await apply(C.useCompanionAbility(CL(), id, el.dataset.item, -99, 99));
      return;
    }
    case 'cActive': return apply(C.updateCompanion(CL(), id, { active: !compById(id).active }));
    case 'cReset': return apply(C.updateCompanion(CL(), id, el.dataset.k === 'ac' ? { ac: null } : { hpMax: null, hp: null }));
    case 'cTransform': {
      const r = C.transform(CL(), D, id);
      await apply(r);
      if (!r.events.some((e) => e.type === 'blocked')) toast(`${esc(state.char.name)} becomes ${esc(v.name)}${r.events.find((e) => e.type === 'temp') ? ` (+${r.events.find((e) => e.type === 'temp').value} temp HP)` : ''}`);
      else toast(esc(r.events.find((e) => e.type === 'blocked').text), 'warn');
      return;
    }
    case 'cRevert': return apply(C.revert(CL()));
    case 'cEdit': return editCompanionDialog(id);
    case 'cText': return sbTextDialog(id);
    case 'cFoldAll': { state.folds = state.folds || {}; const open = el.dataset.open === '1'; for (const x of state.char.companions || []) state.folds['comp:' + x.id] = open; return render(); }
    case 'cLink': return linkCompanionDialog(id);
    case 'cRemove': {
      if (await ask(`Remove ${v ? v.name : 'companion'}?`, '<p>It goes from this character. Undo with History.</p>', [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, kind: 'danger' }]))
        await apply(C.removeCompanion(CL(), id), { snapshot: `Before removing ${v ? v.name : 'a companion'}` });
      return;
    }
  }
}

/** A searchable list of stat blocks; resolves with { ref, label, kind?, spell?, spellLevel?, cls? } or a pasted block. */
function statBlockPicker(title, { suggestions = [], forms = null, allowPaste = true, extraButtons = [] } = {}) {
  const lib = LB();
  const monsters = lib.all('monster').filter(allowed);
  const blocks = new Map();
  const blockOf = (e) => { if (!blocks.has(e.id)) blocks.set(e.id, S.blockFromEntry(e)); return blocks.get(e.id); };
  const tabs = [suggestions.length ? ['sugg', 'Yours'] : null, forms ? ['forms', 'Wild Shape'] : null, ['all', 'All'], ['beast', 'Beasts'], allowPaste ? ['paste', 'Paste'] : null].filter(Boolean);
  let tab = tabs[0][0], q = '', current = [];
  const crText = (b) => { const cr = S.crValue(b); return cr == null ? '' : `CR ${cr > 0 && cr < 1 ? '1/' + Math.round(1 / cr) : cr}`; };
  const pool = () => {
    if (tab === 'sugg') return suggestions.map((o) => ({ ...o, sub: o.from }));
    const list = [];
    for (const e of monsters) {
      if (q && !fold(e.name).includes(fold(q))) continue;
      if (tab !== 'all' && !/beast/i.test(e.fields?.['Creature Type'] || '') && !/\bBeast\b/.test(String(e.raw || '').slice(0, 300))) continue;
      const b = blockOf(e);
      if (!b) continue;
      if (tab === 'forms' && !C.formFits(b, forms)) continue;
      list.push({ label: S.titleName(e.name), ref: { type: 'monster', name: e.name, source: e.source }, sub: [b.meta, crText(b), e.source].filter(Boolean).join(' · '), kind: tab === 'forms' ? 'form' : null, block: b });
      if (list.length >= 80) break;
    }
    return list.sort((a, b) => a.label.localeCompare(b.label));
  };
  const preview = (x) => {
    const b = x.block || (x.ref.type === 'monster' ? blockOf(lib.find('monster', x.ref.name, x.ref.source)) : null);
    if (!b) return '';
    const items = b.sections.flatMap((s) => s.items.map((it) => `<b>${esc(it.name)}.</b> ${esc(it.text.slice(0, 160))}${it.text.length > 160 ? '…' : ''}`)).slice(0, 4);
    return `<div class="small"><b>AC</b> ${esc(b.ac)} · <b>HP</b> ${esc(b.hp)} · <b>Speed</b> ${esc(b.speed)}</div>${items.map((t) => `<p class="small">${t}</p>`).join('')}`;
  };
  const html = () => {
    if (tab === 'paste') return `<textarea id="sbPaste" style="min-height:180px" placeholder="Paste a stat block: name, size and type line, AC, HP, Speed, ability scores, traits and actions"></textarea><div id="sbPrev" class="small"></div><button type="button" class="primary" data-sbpaste="1">Use this stat block</button>`;
    current = pool();
    return current.map((x, i) => `<details class="opt"><summary><span><b>${esc(x.label)}</b> <span class="muted small" style="display:block">${esc(x.sub || '')}</span></span><span class="info" aria-hidden="true">i</span></summary>
      ${preview(x)}<button type="button" class="primary" data-sbpick="${i}">Choose ${esc(x.label)}</button></details>`).join('') || `<p class="muted">${tab === 'sugg' ? 'Nothing found in your features and spells.' : 'No matches.'}</p>`;
  };
  return ask(title, `<div class="seg" id="sbTabs">${tabs.map(([k, l]) => `<button type="button" data-sbt="${k}" aria-pressed="${k === tab}">${l}</button>`).join('')}</div>
    <input id="sbQ" type="search" placeholder="Search stat blocks" aria-label="Search stat blocks" style="${tab === 'sugg' || tab === 'paste' ? 'display:none' : ''}"><div id="sbList" class="choice"></div>`,
  [...extraButtons, { label: 'Cancel', value: null }], {
    onOpen: (body) => {
      const redraw = () => { body.querySelector('#sbQ').style.display = tab === 'sugg' || tab === 'paste' ? 'none' : ''; body.querySelector('#sbList').innerHTML = html(); };
      redraw();
      body.querySelector('#sbQ').addEventListener('input', (e) => { q = e.target.value; redraw(); });
      body.querySelector('#sbTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-sbt]'); if (!b) return; tab = b.dataset.sbt; body.querySelectorAll('[data-sbt]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); redraw(); });
      body.addEventListener('input', (e) => {
        if (e.target.id !== 'sbPaste') return;
        const b = S.parseBlocks(e.target.value)[0];
        body.querySelector('#sbPrev').innerHTML = b ? `Read as <b>${esc(b.name || 'unnamed')}</b>: AC ${esc(b.ac || '?')}, HP ${esc(b.hp || '?')}, ${Object.keys(b.scores).length} ability scores, ${b.sections.reduce((t, s) => t + s.items.length, 0)} traits and actions.` : '<span class="warn-text">Not read as a stat block yet: it needs at least AC or HP, and ability scores or actions.</span>';
      });
    },
    onBody: (ev, finish) => {
      const p = ev.target.closest('[data-sbpick]');
      if (p) { finish({ pick: current[+p.dataset.sbpick] }); return; }
      if (ev.target.closest('[data-sbpaste]')) {
        const b = S.parseBlocks($('#sbPaste').value)[0];
        if (b) finish({ own: b }); else toast('That text isn’t read as a stat block yet', 'warn');
      }
    },
  });
}

async function addCompanionDialog() {
  const lib = LB(), c = CL();
  const suggestions = C.companionOptions(c, lib, D);
  const lim = C.wildShapeLimits(lib, D);
  const v = await statBlockPicker('Add a companion', { suggestions, forms: lim });
  if (!v) return;
  const pick = v.pick || null;
  const base = pick ? { kind: pick.kind || 'companion', ref: pick.ref, spell: pick.spell || null, spellLevel: pick.spellLevel || null, cls: pick.cls || null }
    : { kind: 'companion', ref: { type: 'own' }, own: v.own };
  const name = pick ? pick.label : v.own.name;
  const f = await ask(`Add ${name}`, `<label>Nickname (optional) <input id="cpNick" placeholder="${esc(name)}"></label>
    <label>Kind <select id="cpKind">${Object.entries(C.KINDS).map(([k, l]) => `<option value="${k}" ${k === base.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <p class="small muted">${base.spell ? `From ${esc(base.spell)}: choose the level you cast it at on its card.` : 'Its numbers come from the stat block and your level.'}</p>`,
  [{ label: 'Cancel', value: null }, { label: 'Add', value: true, kind: 'primary' }]);
  if (!f) return;
  const r = C.addCompanion(CL(), { ...base, nickname: $('#cpNick').value.trim(), kind: $('#cpKind').value });
  await apply(r);
  toast(`Added ${esc(r.companion.nickname || name)}`);
}

async function linkCompanionDialog(id) {
  const comp = compById(id);
  if (!comp) return;
  const back = comp.own && comp.ref?.type !== 'own' ? [{ label: `Use the old sheet's copy`, value: 'own' }] : [];
  const v = await statBlockPicker(`Stat block for ${comp.nickname || comp.own?.name || 'companion'}`, { suggestions: C.companionOptions(CL(), LB(), D), forms: comp.kind === 'form' ? C.wildShapeLimits(LB(), D) : null, extraButtons: back });
  if (!v) return;
  if (v === 'own') { await apply(C.relinkCompanion(CL(), id, { type: 'own' }), { snapshot: 'Before changing a stat block' }); return; }
  if (v.own) { const next = C.relinkCompanion(CL(), id, { type: 'own' }); next.character.companions.find((x) => x.id === id).own = v.own; await apply(next, { snapshot: 'Before changing a stat block' }); return; }
  await apply(C.relinkCompanion(CL(), id, v.pick.ref, { spellLevel: v.pick.spellLevel ?? undefined }), { snapshot: 'Before changing a stat block' });
  toast(`${esc(compView(id)?.name || '')} now uses ${esc(v.pick.label)}`);
}

async function editCompanionDialog(id) {
  const comp = compById(id), v = compView(id);
  if (!comp) return;
  const r = await ask(`Edit ${v?.name || ''}`, `<label>Nickname <input id="ceNick" value="${esc(comp.nickname)}" placeholder="${esc(v?.blockName || '')}"></label>
    <label>Kind <select id="ceKind">${Object.entries(C.KINDS).map(([k, l]) => `<option value="${k}" ${k === comp.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <label>HP maximum <input id="ceMax" type="number" min="1" value="${comp.hpMax ?? ''}" placeholder="${v?.block?.hpMax ?? ''} from the stat block" style="width:160px"></label>
    <label>Notes <textarea id="ceNotes" style="min-height:70px">${esc(comp.notes || '')}</textarea></label>`, [{ label: 'Cancel', value: null }, { label: 'Save', value: true, kind: 'primary' }]);
  if (!r) return;
  await apply(C.updateCompanion(CL(), id, { nickname: $('#ceNick').value.trim(), kind: $('#ceKind').value, hpMax: $('#ceMax').value === '' ? null : Math.max(1, +$('#ceMax').value), notes: $('#ceNotes').value.trim() }));
}

/* ---------- DM mode: export for a player ---------- */
function downloadJson(obj, name) {
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const kb = (n) => n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
const TYPE_LABEL = { class: 'classes', subclass: 'subclasses', species: 'species', background: 'backgrounds', feat: 'feats', spell: 'spells', item: 'magic items', monster: 'stat blocks', other: 'equipment tables' };

async function exportForPlayerDialog() {
  const c = CL(), lib = LB();
  const saved = c.dmExport || {};
  let sources = saved.sources || X.defaultSources(c, lib);
  let monsters = [...(saved.monsters || [])];
  let formsFrom = saved.formsFrom || 'all';
  let includeCharacter = true;
  const books = X.librarySources(lib).filter((s) => s.player > 0);
  const isDruid = (c.levels || []).some((l) => /^druid$/i.test(l.cls));
  const monsterPool = lib.all('monster');
  const body = `<p class="small muted">Makes one file for ${esc(c.name)}'s player: the character and only the parts of your database they can use or pick later. Your database isn't changed.</p>
    <div class="seg" id="exWhat"><button type="button" data-what="all" aria-pressed="true">Character and library</button><button type="button" data-what="lib" aria-pressed="false">Library update only</button></div>
    <p class="small muted" id="exWhatNote">Use this the first time, or to replace their character with yours.</p>
    <div class="cat">Books</div><div class="choice ex-books">${books.map((b) => `<label class="row"><input type="checkbox" data-src="${esc(b.source)}" ${sources.some((s) => fold(s) === fold(b.source)) ? 'checked' : ''}> <span class="grow">${esc(b.source)}</span> <span class="muted small num">${b.player}</span></label>`).join('')}</div>
    ${isDruid ? `<div class="cat">Wild Shape</div><label class="row small"><input type="checkbox" id="exMM" ${formsFrom === 'mm' ? 'checked' : ''}> Beasts from the Monster Manual only</label>` : ''}
    <div class="cat">Extra stat blocks (companions)</div><div id="exChips" class="row wrap"></div>
    <input id="exQ" type="search" placeholder="Search stat blocks to add" aria-label="Search stat blocks to add"><div id="exHits" class="choice"></div>
    ${state.sync?.token ? `<div class="cat">Sync</div>${state.sync.playerToken ? `<label class="row small"><input type="checkbox" id="exSync"> Put sync settings in the file (the player token, locked with a password you tell them)</label>` : '<p class="small muted">To set up sync for the player too, add a “Token for players” in Sync with GitHub.</p>'}
    <p class="small muted">“Publish to GitHub” sends the library part to ${esc(state.sync.owner)}/${esc(state.sync.repo)}, and the player's sheet adds it by itself. The character syncs anyway.</p>` : ''}
    <div class="banner" id="exSum" style="margin-top:10px">Working out…</div>`;
  let withSync = false;
  let timer = null, hits = [];
  const opts = () => ({ sources, monsters, formsFrom, includeCharacter });
  const v = await ask(`Export for a player: ${c.name}`, body, [{ label: 'Cancel', value: null }, ...(state.sync?.token ? [{ label: 'Publish to GitHub', value: 'publish' }] : []), { label: 'Download file', value: 'go', kind: 'primary' }], {
    onOpen: (el) => {
      const chips = () => { el.querySelector('#exChips').innerHTML = monsters.length ? monsters.map((m, i) => `<button type="button" class="pill" data-rmm="${i}">${esc(S.titleName(m.name))} <span class="x">×</span></button>`).join('') : '<span class="muted small">None. Add any your player needs, such as a Hell Hound for a pet.</span>'; };
      const summary = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const { summary: s } = X.buildExport(c, lib, opts());
          const parts = Object.entries(s.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n} ${TYPE_LABEL[t] || t}`).join(', ');
          el.querySelector('#exSum').innerHTML = `<b>${kb(s.bytes)}</b>: ${esc(parts)}.<br>${s.wildShape ? `Wild Shape: ${s.wildShape.count} Beasts up to CR ${s.wildShape.cap} (the most this Druid can reach; the sheet only offers what their level allows). ` : 'No Wild Shape Beasts (not a Druid). '}${s.autoMonsters.length ? `Named by their spells and features: ${s.autoMonsters.length} stat blocks.` : ''}`;
        }, 150);
      };
      chips(); summary();
      el.addEventListener('change', (e) => {
        if (e.target.dataset.src !== undefined) sources = [...el.querySelectorAll('[data-src]')].filter((x) => x.checked).map((x) => x.dataset.src);
        if (e.target.id === 'exMM') formsFrom = e.target.checked ? 'mm' : 'all';
        if (e.target.id === 'exSync') { withSync = e.target.checked; return; }
        summary();
      });
      el.querySelector('#exQ').addEventListener('input', (e) => {
        const q = fold(e.target.value.trim());
        hits = q.length < 2 ? [] : monsterPool.filter((m) => fold(m.name).includes(q)).slice(0, 12);
        el.querySelector('#exHits').innerHTML = hits.map((m, i) => `<button type="button" data-addm="${i}"><span><b>${esc(S.titleName(m.name))}</b> <span class="muted small">${esc(m.source)}</span></span><span>Add</span></button>`).join('');
      });
      el.addEventListener('click', (e) => {
        const w = e.target.closest('[data-what]');
        if (w) { includeCharacter = w.dataset.what === 'all'; el.querySelectorAll('[data-what]').forEach((x) => x.setAttribute('aria-pressed', String(x === w))); el.querySelector('#exWhatNote').textContent = includeCharacter ? 'Use this the first time, or to replace their character with yours.' : 'Adds new things (books, subclasses, homebrew, stat blocks) without touching the character they have.'; summary(); return; }
        const a = e.target.closest('[data-addm]');
        if (a) { const m = hits[+a.dataset.addm]; if (!monsters.some((x) => x.name === m.name && x.source === m.source)) monsters.push({ name: m.name, source: m.source }); chips(); summary(); return; }
        const r = e.target.closest('[data-rmm]');
        if (r) { monsters.splice(+r.dataset.rmm, 1); chips(); summary(); }
      });
    },
  });
  clearTimeout(timer);
  if (v !== 'go' && v !== 'publish') return;
  if (!sources.length && !(await ask('No books ticked', '<p>Only the entries the character already uses will go in. Carry on?</p>', [{ label: 'Back', value: false }, { label: 'Carry on', value: true, kind: 'primary' }]))) return;
  if (v === 'publish') {
    const { file, summary: s } = X.buildExport(c, lib, { ...opts(), includeCharacter: false });
    try { if (!(await publishLibrary(file, c))) return; } catch (err) { await ask('Couldn’t publish', `<p>${esc(err.message)}</p>`); return; }
    await apply({ character: { ...CL(), dmExport: { sources, monsters, formsFrom, lastExport: file.exportedAt } }, events: [] });
    toast(`Published ${c.name}'s library to GitHub (${kb(s.bytes)}). Their sheet adds it next time it syncs.`, '', 6000);
    return;
  }
  const { file, summary: s } = X.buildExport(c, lib, opts());
  if (Object.keys(state.rulings?.flags || {}).length || Object.keys(state.rulings?.modes || {}).length || Object.keys(state.rulings?.tags || {}).length) file.rulings = RU.cleanRulings(state.rulings);
  if (withSync) {
    // The party password: the same one opens the library and the DM's sends, so the player types one password per device.
    const pw = await partyPassword();
    if (!pw) return;
    const { owner, repo, branch, folder } = state.sync;
    // Private repository: the token goes in as it is (the file is handed over privately), so the player types nothing.
    file.sync = pw === NO_LOCK ? { owner, repo, branch, folder, plainToken: state.sync.playerToken } : { owner, repo, branch, folder, token: await encryptText(state.sync.playerToken, pw) };
  }
  await apply({ character: { ...CL(), dmExport: { sources, monsters, formsFrom, lastExport: file.exportedAt } }, events: [] });
  downloadJson(file, `${fold(c.name).replace(/[^a-z0-9]+/g, '-')}-${includeCharacter ? 'character' : 'library-update'}.json`);
  toast(`Saved ${includeCharacter ? 'the character and library' : 'a library update'} for ${esc(c.name)} (${kb(s.bytes)}). Send it to the player; they open it with “Open a file from your DM”.`, '', 7000);
}

/** Ask for a password (twice when confirm). Resolves with it, or null. */
async function askPassword(title, intro, { confirm = false, min = confirm ? 10 : 1 } = {}) {
  for (;;) {
    let a = '', b = '';
    const v = await ask(title, `${intro}<label>Password <input id="pw1" type="password" autocomplete="new-password"></label>${confirm ? '<label>Again <input id="pw2" type="password" autocomplete="new-password"></label>' : ''}`,
      [{ label: 'Cancel', value: null }, { label: 'OK', value: 'ok', kind: 'primary' }],
      { onOpen: (el) => { el.querySelector('#pw1').focus(); el.addEventListener('input', () => { a = el.querySelector('#pw1').value; b = el.querySelector('#pw2')?.value ?? a; }); } });
    if (v !== 'ok') return null;
    if (a.length < min) { toast(`At least ${min} characters, please`, 'warn'); continue; }
    if (confirm && a !== b) { toast('The two passwords don’t match', 'warn'); continue; }
    return a;
  }
}

async function setDmMode(on) {
  state.dm = on; await Store.setMeta('dmMode', on);
  if (!on) state.srcOpen = {};   // books opened with the DM's password lock again
  toast(on ? 'DM mode on: Export for a player and Load DM database are in the menu' : 'DM mode off');
  render();
}

/* ---------- GitHub sync ----------
   Settings live on this device only (meta 'sync'); the token never goes into a character or to GitHub.
   Saves always happen on the device first; sync runs a few seconds after a change, every minute while
   the sheet is open, when it comes back into view and when the connection returns. */
const SYNC_DEFAULT = { owner: 'cf190rd22', repo: 'chaotic-elarun', branch: '', folder: 'sheet-data', token: '', device: '', auto: true, playerToken: '' };
const syncRun = { timer: null, busy: false, again: false, status: null, at: null, msg: '' };
const syncOn = () => !!(state.sync && state.sync.token && state.sync.owner && state.sync.repo && state.sync.auto !== false);
const ghFor = (cfg = state.sync) => Y.github({ owner: cfg.owner, repo: cfg.repo, branch: cfg.branch || '', token: cfg.token });
const guessDevice = () => { const u = navigator.userAgent; return /iPad/.test(u) ? 'iPad' : /iPhone/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'browser'; };

function scheduleSync(ms = 8000) {
  if (!syncOn()) return;
  clearTimeout(syncRun.timer);
  syncRun.timer = setTimeout(() => runSync(), ms);
  if (!syncRun.busy) { syncRun.status = 'pending'; renderSaveState(); }
}

/** One round: every character on this device, new ones from GitHub (DM mode, or asked), library updates. */
async function runSync({ pullAll = false, quiet = true } = {}) {
  if (!syncOn()) return null;
  if (syncRun.busy) { syncRun.again = true; return null; }
  if (!navigator.onLine) { syncRun.status = 'offline'; renderSaveState(); return null; }
  clearTimeout(syncRun.timer);
  syncRun.busy = true; syncRun.status = 'busy'; renderSaveState();
  const cfg = state.sync, gh = ghFor(cfg), folder = cfg.folder || 'sheet-data';
  const report = { pushed: [], taken: [], merged: [], added: [], library: 0 };
  try {
    const states = (await Store.getMeta('syncState')) || {};
    const remote = new Map((await Y.listCharacters(gh, folder)).map((x) => [x.id, x]));
    let current = null;
    for (const local of [...state.chars]) {
      const known = remote.get(Y.fileId(local.id));
      const r = await Y.syncCharacter(gh, folder, local, states[local.id] || {}, cfg.device || guessDevice(), known ? known.sha : null, partySummary);
      const before = states[local.id];
      states[local.id] = { ...r.st, at: new Date().toISOString() };
      if (r.action === 'push') report.pushed.push(local.name);
      if (r.action === 'take' || r.action === 'merge') {
        // Changed on this device while GitHub was being asked: leave it for the next round, which merges.
        const now = state.chars.find((x) => x.id === local.id);
        if (!now || now.savedAt !== local.savedAt) { if (before) states[local.id] = before; else delete states[local.id]; syncRun.again = true; continue; }
        if (r.action === 'merge') { await Store.snapshot(local, 'Before merging with GitHub'); report.merged.push(local.name); } else report.taken.push(local.name);
        const c = r.character;
        await Store.saveCharacter(c, { keepTime: true });
        const i = state.chars.findIndex((x) => x.id === c.id); state.chars[i] = c;
        if (state.char && state.char.id === c.id) { state.char = c; state.savedAt = c.savedAt; current = c; }
      }
    }
    // Characters on GitHub that aren't here: the DM's device takes them all; a player's only when asked.
    if (state.dm || pullAll) {
      for (const [id, f] of remote) {
        if (state.chars.some((c) => Y.fileId(c.id) === id)) continue;
        const got = await gh.read(f.path);
        if (!got) continue;
        const c = Y.readSyncFile(got.text).character;
        await Store.saveCharacter(c, { keepTime: true });
        state.chars.push(c); states[c.id] = { sha: got.sha, savedAt: c.savedAt, at: new Date().toISOString() };
        report.added.push(c.name);
      }
    }
    await Store.setMeta('syncState', states);
    const partyChanged = await syncPartyInventory(gh, folder);
    // The rest of the party: read only, refreshed when their files change.
    const others = [...remote.values()].filter((f) => !state.chars.some((c) => Y.fileId(c.id) === f.id));
    state.partyCache = await Y.readParty(gh, others, state.partyCache || {});
    await Store.setMeta('partyCache', state.partyCache);
    renderParty();
    // Library updates the DM published for characters on this device (players only: the DM has the database).
    if (!state.dm) report.library = await pullLibraries(gh, folder);
    else await pullDmMessages(gh, folder).catch(() => {});   // players' messages to the DM
    syncRun.status = 'ok'; syncRun.at = new Date().toISOString(); syncRun.msg = '';
    for (const c of state.chars) markBackedUp(c);
    if (current || report.added.length || report.library || partyChanged) render(); else renderSaveState();
    if (report.merged.length) toast(`${report.merged.join(', ')}: changed here and on another device, so both were put together. The version from before is in History.`, 'warn', 7000);
    else if (report.taken.length && !quiet) toast(`Updated from GitHub: ${report.taken.join(', ')}`);
    if (report.added.length) toast(`From GitHub: ${report.added.join(', ')}`, '', 5000);
    return report;
  } catch (err) {
    syncRun.status = err.status === 0 ? 'offline' : 'error'; syncRun.msg = err.message;
    renderSaveState();
    if (!quiet) toast('Sync: ' + err.message, 'bad', 6000);
    return null;
  } finally {
    syncRun.busy = false;
    if (syncRun.again) { syncRun.again = false; scheduleSync(1000); }
  }
}

async function pullLibraries(gh, folder, pw = state.sync?.libKey) {
  const seen = (await Store.getMeta('syncLib')) || {};
  const files = await Y.listLibraries(gh, folder);
  let added = 0, nagged = false;
  // Each character's inbox, and its by-code inbox (sent by a DM who doesn't have this character on their device).
  const boxes = [];
  for (const c0 of [...state.chars]) for (const [fid, key] of [[Y.fileId(c0.id), c0.id], [codeBoxId(c0.id), c0.id + '#code']]) { const f = files.find((x) => x.id === fid); if (f) boxes.push({ c0, f, key }); }
  for (const { c0, f, key } of boxes) {
    if (seen[key] === f.sha) continue;
    const got = await gh.read(f.path);
    let inbox;
    try { inbox = await N.unpackInbox(got.text, pw); } catch { seen[key] = f.sha; continue; }
    if (!inbox) {
      // Locked with a party password this device doesn't have (never typed, lost, or a different one): asked for here,
      // once a session, so syncing is enough to get what the DM sent.
      if (!state.boxAsked && !document.querySelector('dialog[open]')) {
        state.boxAsked = true;
        for (let tries = 0; tries < 4 && !inbox; tries++) {
          const p = await askPassword('Your DM sent you something', `<p>It’s locked with the party password (your DM tells you it). Type it once on this device.</p>${tries ? '<div class="banner bad">That password didn’t work.</div>' : ''}`);
          if (!p) break;
          inbox = await N.unpackInbox(got.text, p).catch(() => null);
          if (inbox) { pw = p; state.sync = { ...state.sync, libKey: p }; await Store.setMeta('sync', state.sync); }
        }
      }
      if (!inbox) { if (!nagged && !state.libNagged) { nagged = state.libNagged = true; toast('Your DM’s send is locked with a different password from the one typed. Your DM can see theirs in Menu → DM tools → Party password.', 'warn', 10000); } continue; }
    }
    try {
    const c = state.chars.find((x) => x.id === c0.id) || c0;
    // The sends' items and gold first: they need no library, and nothing after can hold them up.
    const r = N.takeMessages(c, state.lib || createLibrary({ entries: [] }), inbox);
    if (r.applied.length) {
      const next = r.character;
      next.savedAt = await Store.saveCharacter(next);
      const i = state.chars.findIndex((x) => x.id === next.id); state.chars[i] = next;
      if (state.char && state.char.id === next.id) { state.char = next; state.savedAt = next.savedAt; }
      syncRun.again = true;   // send the character back with the gifts (and which sends it took)
      state.giftQueue = [...(state.giftQueue || []), ...r.applied.map((m) => ({ ...m, who: next.name }))];
    }
    // Library entries for this player, and those the sends bring.
    const done = new Set(c.inboxDone || []);
    const incoming = [...(inbox.library?.entries || []), ...(inbox.messages || []).filter((m) => !done.has(m.id)).flatMap((m) => m.entries || [])];
    if (incoming.length) {
      const cur = await Store.getMeta('library');
      const entries = X.mergeLibrary(cur?.entries, incoming);
      const info = { ...(cur?.info || {}), name: 'GitHub', exportedAt: inbox.libraryAt || cur?.info?.exportedAt, loadedAt: new Date().toISOString(), count: entries.length, fromDm: true };
      const n = Math.max(0, entries.length - (cur?.entries?.length || 0));
      await Store.setMeta('library', { entries, info });
      state.lib = createLibrary({ entries }); state.libInfo = info; await relinkAll();
      added += n;
      if (n) toast(`Library updated by your DM: ${n} new entries`, '', 5000);
      if (r.applied.length) await relinkAll();
    }
    seen[key] = f.sha;
    } catch (err) {
      // Said out loud: a send that fails quietly looks like nothing was sent.
      toast(`Something your DM sent couldn’t be saved on this device: ${err.message || err}`, 'bad', 10000);
    }
  }
  await Store.setMeta('syncLib', seen);
  if (state.giftQueue?.length) setTimeout(showGifts, 300);
  return added || (state.giftQueue?.length ? 1 : 0);
}

/** What the DM sent, shown once it has arrived. */
async function showGifts() {
  const q = state.giftQueue || []; if (!q.length || document.querySelector('dialog[open]')) return;
  state.giftQueue = [];
  const html = q.map((m) => `<div class="card"><p class="small muted">To ${esc(m.who)} · ${esc(dateTime(m.at))}</p>${m.note ? `<div class="msg-note">${esc(m.note)}</div>` : ''}${m.items?.length || m.gp ? `<ul class="changes">${(m.items || []).map((x) => `<li>${esc(x.name)}${x.qty > 1 ? ` ×${x.qty}` : ''}</li>`).join('')}${m.gp ? `<li>${m.gp} gp</li>` : ''}</ul>` : ''}${m.entryCount || m.entries?.length ? `<p class="small muted">Added to your library: ${m.entryCount > 20 ? `${m.entryCount} entries, including ` : ''}${esc((m.entryNames || (m.entries || []).map((e) => e.name)).join(', '))}</p>` : ''}</div>`).join('');
  render();
  await ask('From your DM', html + '<p class="small muted">Items are in your inventory, gold in your purse.</p>');
}

/** The top bar's one status: [text, act to open, 'off' | 'due' | '']. */
function statusLine(off = !navigator.onLine) {
  if (Store.mem) return ['Not saving: storage blocked', '', 'off'];
  if (state.sync?.token) {
    const s = syncRun.status;
    if (state.sync.auto === false) return ['Sync paused', 'syncInfo', 'due'];
    if (s === 'error') return ['Sync problem', 'syncInfo', 'off'];
    if (s === 'busy') return ['Syncing…', 'syncInfo', ''];
    if (s === 'offline' || off) return ['Offline: syncs later', 'syncInfo', 'off'];
    if (s === 'pending') return ['Sync soon', 'syncInfo', ''];
    if (s === 'ok') return [`Synced ${time(syncRun.at)}`, 'syncInfo', ''];
    return ['Sync on', 'syncInfo', ''];
  }
  // No sync: nothing is kept off this device, so a backup is due once there are changes and a week has gone by (or never).
  const c = state.char;
  if (c && unsaved(c)) { const last = backedUp()[c.id]; if (!last || Date.now() - Date.parse(last) > 7 * 864e5) return ['Backup due', 'backupNow', 'due']; }
  return [state.savedAt ? `Saved ${time(state.savedAt)}` : off ? 'Offline' : '', '', off ? 'off' : ''];
}
function syncStateText() {
  if (!state.sync?.token) return '';
  if (state.sync.auto === false) return 'sync paused';
  const s = syncRun.status;
  if (s === 'busy') return 'syncing…';
  if (s === 'pending') return 'sync soon';
  if (s === 'offline' || !navigator.onLine) return 'offline: will sync';
  if (s === 'error') return 'sync problem';
  if (s === 'ok') return `synced ${time(syncRun.at)}`;
  return 'sync on';
}

async function syncSettingsDialog(draft = null) {
  // draft: what was typed before Check, shown again rather than the saved settings.
  const cur = { ...SYNC_DEFAULT, device: guessDevice(), ...(state.sync || {}), ...(draft || {}) };
  const states = (await Store.getMeta('syncState')) || {};
  const last = state.char && states[state.char.id]?.at;
  const body = `<p class="small muted">Keeps your characters in a GitHub repository so you can switch devices, and your DM sees how you're doing. Everything is still saved on this device first, so it works with no signal and catches up later.</p>
    ${syncRun.status === 'error' && !draft ? `<div class="banner bad">Last try: ${esc(syncRun.msg)}</div>` : ''}
    ${last ? `<p class="small">This character last synced ${dateTime(last)}.</p>` : ''}
    <div class="row wrap"><label class="grow">Owner <input id="syOwner" value="${esc(cur.owner)}" autocomplete="off"></label><label class="grow">Repository <input id="syRepo" value="${esc(cur.repo)}" autocomplete="off"></label></div>
    <div class="row wrap"><label class="grow">Folder <input id="syFolder" value="${esc(cur.folder)}" autocomplete="off"></label><label class="grow">Branch <input id="syBranch" value="${esc(cur.branch)}" placeholder="default" autocomplete="off"></label></div>
    <label>Token <input id="syToken" type="password" value="${esc(cur.token)}" autocomplete="off" placeholder="github_pat_…"></label>
    <p class="small muted">Kept on this device only. It is never put in a character, a file or on GitHub.</p>
    <label>This device <input id="syDevice" value="${esc(cur.device)}" autocomplete="off"></label>
    <label class="row small"><input type="checkbox" id="syAuto" ${cur.auto !== false ? 'checked' : ''}> Sync automatically</label>
    ${state.dm ? `<div class="cat">DM</div><label>Token for players <input id="syPlayerToken" type="password" value="${esc(cur.playerToken)}" autocomplete="off" placeholder="a separate token with Contents read and write"></label>
    <p class="small muted">Only on this device. “Export for a player” can put it in the player's file, locked with a password you tell them.</p>` : ''}
    <div id="syCheck" class="small"></div>`;
  const read = (el) => ({ owner: el.querySelector('#syOwner').value.trim(), repo: el.querySelector('#syRepo').value.trim(), folder: el.querySelector('#syFolder').value.trim().replace(/^\/+|\/+$/g, '') || 'sheet-data',
    branch: el.querySelector('#syBranch').value.trim(), token: el.querySelector('#syToken').value.trim(), device: el.querySelector('#syDevice').value.trim() || guessDevice(),
    auto: el.querySelector('#syAuto').checked, playerToken: el.querySelector('#syPlayerToken')?.value.trim() ?? cur.playerToken,
    // The party password isn't on this form: kept, or the library and the DM's sends could no longer be opened.
    ...(cur.libKey ? { libKey: cur.libKey } : {}) });
  let form = null;
  const v = await ask('Sync with GitHub', body, [
    ...(state.sync?.token ? [{ label: 'Turn off', value: 'off', kind: 'danger' }, { label: 'Get a character', value: 'get' }] : []),
    { label: 'Check', value: 'check' }, { label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary' }], {
    onOpen: (el) => { el.addEventListener('input', () => { form = read(el); }); form = read(el); },
  });
  if (!v) return;
  if (v === 'off') { state.sync = { ...state.sync, token: '', auto: false }; await Store.setMeta('sync', state.sync); syncRun.status = null; renderSaveState(); toast('Sync off on this device: the token is removed from it'); return; }
  if (v === 'get') return getCharacterFromGitHub();
  if (v === 'check' || v === 'save') {
    if (!form.token) { await ask('Sync with GitHub', '<p>Add a token first (your DM gives you one, or make a fine-grained token on GitHub with Contents: read and write for this repository only).</p>'); return syncSettingsDialog(form); }
    let info;
    try { info = await ghFor(form).check(form.folder); } catch (err) { await ask('Couldn’t reach the repository', `<p>${esc(err.message)}</p><p class="small muted">Your settings were not changed.</p>`); return syncSettingsDialog(form); }
    if (!info.canWrite) { await ask('Read only', `<p>This token can read the repository but not save to it, so your changes can’t be sent.</p><p>On GitHub, edit the token: <b>Repository access</b> → Only select repositories → add <b>${esc(form.repo)}</b> (resource owner <b>${esc(form.owner)}</b>), and <b>Contents: Read and write</b>.</p>`); return; }
    if (!info.private && !(await ask('This repository is public', `<p><b>${esc(form.owner)}/${esc(form.repo)}</b> is public: anyone can read the character files in it (no tokens or passwords are ever written there).</p><p class="small muted">A private repository just for sheet data is safer. Carry on anyway?</p>`,
      [{ label: 'Back', value: false }, { label: 'Use it', value: true, kind: 'primary' }]))) return syncSettingsDialog(form);
    if (v === 'check') { toast(`Connected to ${form.owner}/${form.repo} (${info.private ? 'private' : 'public'}): it works. Press Save to use it.`, '', 6000); return syncSettingsDialog(form); }
    const changedRepo = !state.sync || ['owner', 'repo', 'folder', 'branch'].some((k) => (state.sync[k] || '') !== (form[k] || ''));
    state.sync = form; await Store.setMeta('sync', form);
    if (changedRepo) { await Store.setMeta('syncState', {}); await Store.setMeta('syncLib', {}); }
    const r = await runSync({ quiet: false });
    if (r) toast(`Synced${r.pushed.length ? `: sent ${r.pushed.join(', ')}` : ''}`);
  }
}

async function getCharacterFromGitHub() {
  let list;
  try { list = await Y.listCharacters(ghFor(), state.sync.folder); } catch (err) { await ask('Sync', `<p>${esc(err.message)}</p>`); return; }
  const missing = list.filter((f) => !state.chars.some((c) => Y.fileId(c.id) === f.id));
  if (!missing.length) { await ask('Get a character', '<p class="muted">Every character on GitHub is already on this device.</p>'); return; }
  const gh = ghFor(), rows = [];
  for (const f of missing) { try { const got = await gh.read(f.path); rows.push({ f, got, c: Y.readSyncFile(got.text).character }); } catch { /* skip unreadable */ } }
  const v = await ask('Get a character from GitHub', `<div class="choice">${rows.map((x, i) => `<button type="button" data-gi="${i}"><span><b>${esc(x.c.name)}</b></span><span class="muted small">${dateTime(x.c.savedAt)}</span></button>`).join('')}</div>`,
    [{ label: 'Close', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-gi]'); if (b) finish(rows[+b.dataset.gi]); } });
  if (!v) return;
  await Store.saveCharacter(v.c, { keepTime: true });
  state.chars.push(v.c);
  const states = (await Store.getMeta('syncState')) || {};
  states[v.c.id] = { sha: v.got.sha, savedAt: v.c.savedAt, at: new Date().toISOString() };
  await Store.setMeta('syncState', states);
  state.char = v.c; state.savedAt = v.c.savedAt; await Store.setMeta('lastChar', v.c.id);
  state.tab = 'features'; $('#main').style.display = ''; render();
  toast(`${v.c.name} is on this device now`);
}

/** A DM's file can carry sync settings, with the token locked by a password the DM tells the player. */
async function takeSyncFromFile(fs) {
  if (state.sync?.token && state.sync.owner === fs.owner && state.sync.repo === fs.repo) return;   // already set up here
  if (fs.plainToken) {
    state.sync = { ...SYNC_DEFAULT, owner: fs.owner, repo: fs.repo, branch: fs.branch || '', folder: fs.folder || 'sheet-data', token: fs.plainToken, device: guessDevice(), auto: true };
    await Store.setMeta('sync', state.sync);
    toast('Sync is on for this device');
    return;
  }
  for (let tries = 0; tries < 5; tries++) {
    const pw = await askPassword('Switch on sync?', `<p>Your DM's file can keep this sheet in step across your devices (and lets your DM see how you're doing). Type the password your DM gave you.</p>${tries ? '<div class="banner bad">That password didn’t work.</div>' : ''}<p class="small muted">Cancel to skip: you can still play, it just stays on this device.</p>`);
    if (!pw) return;
    const token = await decryptText(fs.token, pw);
    if (!token) continue;
    state.sync = { ...SYNC_DEFAULT, owner: fs.owner, repo: fs.repo, branch: fs.branch || '', folder: fs.folder || 'sheet-data', token, device: guessDevice(), auto: true, libKey: pw };
    await Store.setMeta('sync', state.sync);
    toast('Sync is on for this device');
    return;
  }
}

/* ---------- Party panel, as the old sheet's left column: this device's characters to switch between,
   and (with sync) everyone else's live state from GitHub, read only ---------- */
function partySummary(c) {
  try {
    const d = derive(c, state.lib), p = c.play || {};
    return { level: d.totalLevel, line: d.classes.map((k) => `${k.cls} ${k.level}`).join(' / '), species: c.species || '', hp: P.currentHp(c, d), hpMax: d.hpMax, temp: +p.temp || 0, ac: d.ac,
      conditions: (p.conditions || []).map(condName).filter(Boolean), exhaustion: d.exhaustion || 0, concentration: p.concentration?.spell || null, inspiration: !!p.inspiration,
      dead: !!p.dead, deathSaves: p.deathSaves || null, perception: d.passives?.Perception ?? null };
  } catch { return null; }
}
const ago = (iso) => { if (!iso) return ''; const s = (Date.now() - new Date(iso)) / 1000; return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : dateTime(iso); };
function partyCardHtml(name, sm, { id = null, current = false, remote = null } = {}) {
  if (!sm) return `<button class="pc${current ? ' on' : ''}" ${id ? `data-act="partyOpen" data-id="${esc(id)}"` : 'disabled'}><b>${esc(name)}</b></button>`;
  const pct = sm.hpMax ? Math.max(0, Math.min(100, Math.round(sm.hp / sm.hpMax * 100))) : 0;
  const flags = [sm.dead ? 'Dead' : sm.hp === 0 ? 'Down' : '', ...(sm.conditions || []), sm.exhaustion ? `Exhaustion ${sm.exhaustion}` : '', sm.concentration ? `◈ ${sm.concentration}` : ''].filter(Boolean);
  return `<button class="pc${current ? ' on' : ''}${sm.hp === 0 ? ' down' : ''}" ${id ? `data-act="partyOpen" data-id="${esc(id)}"` : `data-act="partyView" data-rid="${esc(remote)}"`}>
    <span class="pc-top"><b>${esc(name)}</b>${sm.inspiration ? '<span class="pc-insp" title="Heroic Inspiration">◆</span>' : ''}<span class="pc-ac num" title="Armor Class">AC ${sm.ac}</span></span>
    <span class="pc-line">${esc([sm.species, sm.line].filter(Boolean).join(' '))}</span>
    <span class="pc-hp num"><span>${sm.hp}/${sm.hpMax}${sm.temp ? ` <span class="teal">+${sm.temp}</span>` : ''}</span><span class="hp-bar ${hpBand(pct)}"><i style="width:${pct}%"></i></span></span>
    ${flags.length ? `<span class="pc-flags">${flags.map((f) => `<span class="tag ${/^(dead|down)$/i.test(f) ? 'miss' : /^◈/.test(f) ? 'c' : 'r'}">${esc(f)}</span>`).join('')}</span>` : ''}
    ${remote ? `<span class="pc-when">${esc(ago(state.partyCache?.[remote]?.savedAt))}${state.partyCache?.[remote]?.device ? ` · ${esc(state.partyCache[remote].device)}` : ''}</span>` : ''}</button>`;
}
function renderParty() {
  const el = $('#party');
  if (!el) return;
  const mine = state.chars.filter((c) => !poHidden()[Y.fileId(c.id)] || (state.char && c.id === state.char.id)).map((c) => partyCardHtml(c.name, partySummary(c), { id: c.id, current: state.char && c.id === state.char.id })).join('');
  const others = Object.entries(state.partyCache || {}).filter(([id]) => !state.chars.some((c) => Y.fileId(c.id) === id) && !poHidden()[id]).sort((a, b) => (a[1].name || '').localeCompare(b[1].name || ''));
  el.innerHTML = `<div class="party-head"><span class="grow">Party</span><button class="sm" data-act="partyAll" title="Everyone's HP, slots, trackers and stat blocks">Overview</button><button class="sm" data-act="newChar">+ New</button><button class="sm ghost" data-act="partyClose" aria-label="Close party panel">◀</button></div>
    <div class="party-list">${mine || '<p class="muted small">No characters on this device.</p>'}</div>
    ${state.sync?.token ? `<div class="party-sub">On GitHub ${syncRun.at ? `<span class="muted">· ${esc(ago(syncRun.at))}</span>` : ''}</div><div class="party-list">${others.length ? others.map(([id, x]) => partyCardHtml(x.name, x.summary, { remote: id })).join('') : '<p class="muted small">No one else yet.</p>'}</div>` : '<p class="muted small party-sub">Switch on Sync with GitHub to see the rest of the party live.</p>'}
    ${(() => { const n = Object.keys(poHidden()).filter((id) => state.chars.some((c) => Y.fileId(c.id) === id) || state.partyCache?.[id]).length; return n ? `<button class="sm ghost party-hid" data-act="partyAll">${ico('fa:eye-slash')} ${n} hidden · show in Overview</button>` : ''; })()}
    <div class="party-foot"><button class="sm" data-act="import">Open a file</button></div>`;
}
function setPartyOpen(on) {
  document.body.classList.toggle('party-open', on);
  try { localStorage.setItem('elarun.sheet.party', on ? '1' : '0'); } catch { /* blocked */ }
  if (on) renderParty();
}
async function partyView(rid) {
  const x = state.partyCache?.[rid];
  if (!x) return;
  // Their whole sheet came with the sync: everything in play. Older caches only have the summary below.
  const st = x.character && statusOf(x.character);
  if (st) { await ask(x.name, `<div class="po-list">${partyStatusHtml(st, { when: x.savedAt, device: x.device, code: codeOf(x.character.id) })}</div><p class="small muted">Read only: it's their sheet, as of their last sync.</p>`, [{ label: 'Close', value: null }], { onOpen: () => { const d = $('#dlg'); d.classList.add('wide'); d.addEventListener('close', () => d.classList.remove('wide'), { once: true }); } }); return; }
  const sm = x.summary;
  await ask(x.name, sm ? `<p class="muted small">${esc([sm.species, sm.line].filter(Boolean).join(' '))} · updated ${esc(ago(x.savedAt))}${x.device ? ` on ${esc(x.device)}` : ''}</p>
    <dl class="kv"><dt>Hit points</dt><dd class="num">${sm.hp} / ${sm.hpMax}${sm.temp ? ` (+${sm.temp} temp)` : ''}</dd><dt>Armor Class</dt><dd class="num">${sm.ac}</dd>${sm.perception !== null ? `<dt>Passive Perception</dt><dd class="num">${sm.perception}</dd>` : ''}
    <dt>Conditions</dt><dd>${esc((sm.conditions || []).join(', ') || 'none')}${sm.exhaustion ? `, Exhaustion ${sm.exhaustion}` : ''}</dd><dt>Concentration</dt><dd>${esc(sm.concentration || 'none')}</dd>
    ${sm.hp === 0 && sm.deathSaves ? `<dt>Death saves</dt><dd>${sm.deathSaves.pass || 0} successes, ${sm.deathSaves.fail || 0} failures</dd>` : ''}</dl>
    <p class="small muted">Read only: it's their sheet.${state.dm ? ' As DM, “Pull all players” in the menu brings a full copy to this device.' : ''}</p>` : '<p class="muted">No details yet: they appear after this character next saves with the new sheet.</p>');
}

/* ---------- Party overview: every player's sheet in play, side by side (DM) ---------- */
const statusOf = (c) => { try { return partyStatus(c, state.lib || LB()); } catch { return null; } };
const RESET_SHORT = { short: 'SR', short1: 'SR', long: 'LR', dawn: 'dawn', dusk: 'dusk', midday: 'midday' };
function partyStatusHtml(st, { when = null, device = '', code = '', here = false, alias = '', id = '', folded = false, backup = undefined } = {}) {
  const pct = st.hpMax ? Math.max(0, Math.min(100, Math.round(st.hp / st.hpMax * 100))) : 0;
  const flags = [st.dead ? 'Dead' : st.hp === 0 ? 'Down' : '', st.deathSaves ? `Death saves ${st.deathSaves.pass}✓ ${st.deathSaves.fail}✗` : '', ...st.conditions, st.exhaustion ? `Exhaustion ${st.exhaustion}` : '', st.concentration ? `◈ ${st.concentration}` : '', st.inspiration ? '◆ Heroic Inspiration' : ''].filter(Boolean);
  const slots = [...st.slots.map((x) => `<span class="po-slot${x.left ? '' : ' out'}">${ordinal(x.level)} <b>${x.left}</b>/${x.max}</span>`), ...(st.pact ? [`<span class="po-slot${st.pact.left ? '' : ' out'}">Pact (${ordinal(st.pact.level)}) <b>${st.pact.left}</b>/${st.pact.count}</span>`] : [])];
  const tk = st.trackers.map((t) => {
    const val = t.type === 'dice' ? (t.recorded ? t.rolls.map((r) => `<span class="po-die${r.used ? ' used' : ''}">${r.v}</span>`).join('') : '<span class="muted">not rolled</span>')
      : t.type === 'ward' ? (t.up ? `<b>${t.left}</b>/${t.max} HP` : `<span class="muted">down (${t.max} HP)</span>`)
      : t.type === 'up' ? `<b>${t.left}</b>/${t.max} held` : `<b>${t.left}</b>/${t.max}`;
    return `<li class="${t.left === 0 && t.type !== 'up' && t.type !== 'ward' ? 'out' : ''}"><span class="grow">${esc(t.name)}</span><span class="num">${val}</span>${t.reset ? `<span class="po-rs muted">${esc(RESET_SHORT[t.reset] || t.reset)}</span>` : ''}</li>`;
  }).join('');
  const comps = st.companions.map((m) => `<li class="${m.active ? '' : 'muted'}"><span class="grow">${esc(m.name)}${m.block && m.block !== m.name ? ` <span class="muted small">(${esc(m.block)})</span>` : ''}${m.form ? ' <span class="small muted">Wild Shape form</span>' : ''}${m.active ? ' <span class="tag c">out</span>' : ''}</span>
    <span class="num">${m.missing ? '<span class="muted">stat block not in your database</span>' : `${m.hpMax != null ? `<b>${m.hp}</b>/${m.hpMax}${m.temp ? ` <span class="teal">+${m.temp}</span>` : ''} HP` : 'uses their HP'}${m.ac != null ? ` · AC ${m.ac}` : ''}`}</span></li>`).join('');
  // Where its numbers come from: this device (and when it was last backed up to GitHub), or the player's last sync.
  const whenTxt = here ? (backup === undefined ? 'on this device' : backup ? `on this device · backed up to GitHub ${esc(ago(backup))}` : 'on this device · not on GitHub yet') : `synced ${esc(ago(when))}${device ? ` on ${esc(device)}` : ''}`;
  const ctl = id ? `<button type="button" class="po-b" data-po-fold="${esc(id)}" aria-expanded="${!folded}" title="${folded ? 'Show in full' : 'Minimise'}" aria-label="${folded ? 'Show' : 'Minimise'} ${esc(alias || st.name)}">${folded ? '▸' : '▾'}</button><button type="button" class="po-b" data-po-hide="${esc(id)}" title="Hide from the overview" aria-label="Hide ${esc(alias || st.name)}">${ico('fa:eye-slash')}</button>` : '';
  return `<section class="po-card${st.hp === 0 ? ' down' : ''}${folded ? ' folded' : ''}">
    <header class="po-head"><b>${esc(alias || st.name)}</b>${alias && alias !== st.name ? ` <span class="muted">(${esc(st.name)})</span>` : ''}<span class="grow"></span>${code ? `<span class="num small muted" title="Character code">${esc(code)}</span>` : ''}${ctl}</header>
    <p class="small muted po-line">${esc([st.species, st.line].filter(Boolean).join(' · '))} · ${whenTxt}</p>
    <div class="po-hp num"><span><b>${st.hp}</b>/${st.hpMax} HP${st.temp ? ` <span class="teal">+${st.temp} temp</span>` : ''}</span><span class="hp-bar ${hpBand(pct)}"><i style="width:${pct}%"></i></span></div>
    <div class="po-more"${folded ? ' hidden' : ''}>
    <p class="po-stats num small">AC <b>${st.ac}</b>${st.speed != null ? ` · Speed ${st.speed} ft` : ''}${st.perception != null ? ` · Passive Perception ${st.perception}` : ''}${st.insight != null ? ` · Insight ${st.insight}` : ''}${st.investigation != null ? ` · Investigation ${st.investigation}` : ''}</p>
    ${flags.length ? `<p class="pc-flags">${flags.map((f) => `<span class="tag ${/^(dead|down|death)/i.test(f) ? 'miss' : /^◈/.test(f) ? 'c' : 'r'}">${esc(f)}</span>`).join('')}</p>` : ''}
    ${slots.length ? `<h4>Spell slots</h4><p class="po-slots num">${slots.join('')}</p>` : ''}
    ${st.hitDice.length ? `<p class="small num">Hit Point Dice: ${st.hitDice.map((h) => `${h.left}/${h.total} ${h.die}`).join(', ')}</p>` : ''}
    ${tk ? `<h4>Trackers</h4><ul class="po-tk">${tk}</ul>` : ''}
    ${comps ? `<h4>Stat blocks</h4><ul class="po-tk">${comps}</ul>` : ''}
    </div>
  </section>`;
}
/** The DM's choices in the Party overview, kept on this device: players minimised, and players hidden. */
const poFolded = () => lsGet('poFold', {}) || {};
const poHidden = () => lsGet('poHide', {}) || {};
async function partyOverview() {
  const book = await getBook(), syncSt = (await Store.getMeta('syncState')) || {};
  const aliasOf = (code) => book.find((b) => b.code === code.replace('-', ''))?.name || '';
  const all = () => {
    const rows = [];
    for (const c of state.chars) {
      const st = statusOf(c), code = codeOf(c.id), id = Y.fileId(c.id);
      if (st) rows.push({ id, name: aliasOf(code) || st.name, st, opts: { here: true, code, alias: aliasOf(code), backup: state.sync?.token ? (syncSt[c.id]?.at || null) : undefined } });
    }
    for (const [id, x] of Object.entries(state.partyCache || {})) {
      if (state.chars.some((c) => Y.fileId(c.id) === id)) continue;
      const st = x.character && statusOf(x.character), code = PI.charCode(id);
      rows.push({ id, name: aliasOf(code) || x.name, st, code, opts: { when: x.savedAt, device: x.device, code, alias: aliasOf(code) } });
    }
    return rows.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  };
  const build = () => {
    const rows = all(), hid = poHidden(), fold = poFolded();
    const shown = rows.filter((r) => !hid[r.id]), hidden = rows.filter((r) => hid[r.id]);
    const cards = shown.map((r) => r.st ? partyStatusHtml(r.st, { ...r.opts, id: r.id, folded: !!fold[r.id] })
      : `<section class="po-card"><header class="po-head"><b>${esc(r.name)}</b><span class="grow"></span><span class="num small muted">${esc(r.code)}</span><button type="button" class="po-b" data-po-hide="${esc(r.id)}" aria-label="Hide ${esc(r.name)}">${ico('fa:eye-slash')}</button></header><p class="small muted">Sync again to read their whole sheet.</p></section>`).join('');
    const bar = `<div class="po-bar row wrap">${shown.length ? `<button type="button" class="sm" data-po-all="fold">▸ Minimise all</button><button type="button" class="sm" data-po-all="open">▾ Show all in full</button>` : ''}${hidden.length ? `<span class="small muted po-hidlab">Hidden:</span>${hidden.map((r) => `<button type="button" class="sm ghost" data-po-show="${esc(r.id)}" title="Show again">${ico('fa:eye')} ${esc(r.name)}</button>`).join('')}` : ''}</div>`;
    return bar + `<div class="po-list">${cards || `<p class="muted">${rows.length ? 'Everyone is hidden: tap a name above to show them again.' : 'No characters yet.'}</p>`}</div>`;
  };
  const note = state.sync?.token ? `Everyone who syncs with GitHub, as of their last sync${syncRun.at ? ` (checked ${esc(ago(syncRun.at))})` : ''}, and the characters on this device. Names from your address book. Minimised and hidden players are remembered on this device.` : 'Only the characters on this device. With GitHub sync (Menu → Sync with GitHub), every player who syncs shows here too.';
  const redraw = () => { const el = document.getElementById('poWrap'); if (el) el.innerHTML = build(); };
  const v = await ask('Party overview', `<p class="small muted">${note}</p><div id="poWrap">${build()}</div>`,
    [...(state.sync?.token ? [{ label: 'Sync now', value: 'refresh' }] : []), { label: 'Close', value: null, kind: 'primary' }], {
      onOpen: () => { const d = $('#dlg'); d.classList.add('wide'); d.addEventListener('close', () => d.classList.remove('wide'), { once: true }); },
      onBody: (ev) => {
        const t = ev.target.closest('[data-po-fold],[data-po-hide],[data-po-show],[data-po-all]'); if (!t) return;
        if (t.dataset.poFold) { const f = poFolded(); if (f[t.dataset.poFold]) delete f[t.dataset.poFold]; else f[t.dataset.poFold] = true; lsSet('poFold', f); }
        else if (t.dataset.poHide) { lsSet('poHide', { ...poHidden(), [t.dataset.poHide]: true }); }
        else if (t.dataset.poShow) { const h = poHidden(); delete h[t.dataset.poShow]; lsSet('poHide', h); }
        else if (t.dataset.poAll) { const f = {}; if (t.dataset.poAll === 'fold') for (const r of all()) f[r.id] = true; lsSet('poFold', f); }
        redraw(); renderParty();
      },
    });
  if (v === 'refresh') { await runSync({ quiet: false }); return partyOverview(); }
}

/** Earlier versions on GitHub: every sync is kept there. */
async function gitHubHistory() {
  const c = CL(), gh = ghFor(), path = Y.charPath(state.sync.folder, c.id);
  let list;
  try { list = await gh.history(path, 30); } catch (err) { await ask('Versions on GitHub', `<p>${esc(err.message)}</p>`); return; }
  if (!list.length) { await ask('Versions on GitHub', '<p class="muted">None yet: this character hasn’t been synced.</p>'); return; }
  const v = await ask('Versions on GitHub', `<p class="small muted">Newest first. Restoring keeps a copy of how things are now.</p><div class="choice">${list.map((x, i) => `<button type="button" data-gv="${i}"><span>${esc(x.message.replace(/^[^:]*:\s*/, ''))}</span><span class="muted small">${dateTime(x.date)}</span></button>`).join('')}</div>`,
    [{ label: 'Close', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-gv]'); if (b) finish(list[+b.dataset.gv]); } });
  if (!v) return;
  let old;
  try { const got = await gh.read(path, v.sha); old = got && Y.readSyncFile(got.text).character; } catch (err) { await ask('Versions on GitHub', `<p>${esc(err.message)}</p>`); return; }
  if (!old) return;
  if (!(await ask('Restore', `<p>Go back to the version from <b>${dateTime(v.date)}</b>?</p>`, [{ label: 'Cancel', value: false }, { label: 'Restore', value: true, kind: 'primary' }]))) return;
  const keep = { legacy: c.legacy, dmExport: c.dmExport };
  await apply({ character: { ...old, ...Object.fromEntries(Object.entries(keep).filter(([, x]) => x !== undefined)) }, events: [] }, { snapshot: 'Before restoring from GitHub' });
  toast('Restored');
}

/** DM: the party password (asked for and kept on this device the first time). The shared library, players'
    inboxes and the sync settings in an export are all locked with it, so a player types one password per device. */
async function partyPassword() {
  if (await repoPrivate()) return NO_LOCK;   // GitHub keeps the files private: nothing to lock, no password for anyone
  if (state.sync?.libKey) return state.sync.libKey;
  const pw = await askPassword('Party password', '<p>Locks the library and anything you send to players in GitHub (the repository is public). Players type it once per device. Tell it to them separately. At least 10 characters.</p>', { confirm: true });
  if (!pw) return null;
  state.sync = { ...state.sync, libKey: pw }; await Store.setMeta('sync', state.sync);
  return pw;
}

/** Is the party's repository private? Then sends and the library aren't locked, and nobody types a password.
    Asked of GitHub once per repository and kept on this device. */
async function repoPrivate() {
  const cfg = state.sync; if (!cfg?.token || !cfg.owner || !cfg.repo) return false;
  const k = `${cfg.owner}/${cfg.repo}`;
  if (cfg.privateFor === k) return !!cfg.private;
  try {
    const r = await ghFor(cfg).check();
    state.sync = { ...state.sync, private: !!r.private, privateFor: k }; await Store.setMeta('sync', state.sync);
    return !!r.private;
  } catch { return false; }
}

/** DM: the party password this device locks sends with, shown so the DM can tell players exactly that. */
async function partyPasswordDialog() {
  if (await repoPrivate()) { await ask('Party password', `<p>Not needed: ${esc(state.sync.owner)}/${esc(state.sync.repo)} is private, so your sends and the library aren’t locked and players never type a password.</p>`); return; }
  const pw = state.sync?.libKey;
  if (!pw) { if (await partyPassword()) toast('Party password kept on this device'); return; }
  await ask('Party password', `<p>Your sends and the library are locked with this. Players type exactly this, once per device.</p>
    <p><input id="ppShow" type="password" value="${esc(pw)}" readonly style="width:100%"></p>
    <p><label><input type="checkbox" id="ppReveal"> Show it</label></p>`,
    [{ label: 'Close', value: null, kind: 'primary' }],
    { onOpen: (el) => el.querySelector('#ppReveal').addEventListener('change', (e) => { el.querySelector('#ppShow').type = e.target.checked ? 'text' : 'password'; }) });
}

/** DM: read a player's inbox from GitHub, change it, write it back (encrypted). */
async function updateInbox(c, change) {
  const pw = await partyPassword(); if (!pw) return false;
  const gh = ghFor(), path = Y.libPath(state.sync.folder, c.id);
  let sha = null, inbox = N.emptyInbox();
  try {
    const f = (await Y.listLibraries(gh, state.sync.folder)).find((x) => x.id === Y.fileId(c.id));
    if (f) { const got = await gh.read(f.path); sha = got.sha; const old = await N.unpackInbox(got.text, pw); if (old) inbox = { ...old, old: undefined }; else if (!(await ask('Start a new inbox?', `<p>${esc(c.name)}'s inbox in GitHub is locked with another password. Replace it? Anything not yet taken from it is lost.</p>`, [{ label: 'Cancel', value: false }, { label: 'Replace', value: true, kind: 'danger' }]))) return false; }
  } catch (err) { if (err.status !== 404) throw err; }
  const next = change(inbox);
  await gh.write(path, await N.packInbox(next, pw), sha, `To ${c.name}${state.sync.device ? ` from ${state.sync.device}` : ''}`);
  return true;
}

/** DM: put a library update where the player's sheet picks it up by itself. */
async function publishLibrary(file, c = CL()) {
  return updateInbox(c, (inbox) => N.setInboxLibrary(inbox, file.library, file.exportedAt));
}

/* ---------- DM's address book: your names for players' character codes (kept on this device) ---------- */
const fmtCode = (c) => `${c.slice(0, 3)}-${c.slice(3)}`;
const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const validCode = (c) => /^[A-HJ-NP-Z2-9]{6}$/.test(c);
async function getBook() { return (await Store.getMeta('dmBook')) || []; }
async function saveBook(b) { await Store.setMeta('dmBook', b); }
async function askName(title, intro, value = '') {
  const v = await ask(title, `<p class="small muted">${intro}</p><input id="anName" value="${esc(value)}" autocomplete="off" maxlength="40">`,
    [{ label: 'Skip', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], { onOpen: (el) => setTimeout(() => el.querySelector('#anName')?.focus(), 50) });
  return v === 'ok' ? ($('#anName')?.value || '').trim() || null : null;
}
async function addressBookDialog() {
  let book = await getBook();
  const rows = () => book.length ? book.map((b, i) => `<div class="sn-row"><input data-bn="${i}" value="${esc(b.name)}" aria-label="Name" class="grow" style="flex:1;min-width:0"><span class="num small muted">${fmtCode(b.code)}</span><button type="button" class="sm" data-brm="${i}" aria-label="Remove">✕</button></div>`).join('') : '<p class="small muted">No one yet.</p>';
  const v = await ask('Player address book', `<p class="small muted">Your own names for players' character codes (each player's Menu shows theirs). Send to a player then lists them by these names. Only on this device; players don't see them.</p>
    <div id="bkRows">${rows()}</div>
    <div class="row wrap" style="margin-top:8px"><input id="bkCode" placeholder="Code, e.g. 645-4YB" maxlength="7" style="width:130px;text-transform:uppercase"><input id="bkName" placeholder="Your name for them" style="flex:1;min-width:120px"><button type="button" data-badd>Add</button></div><p id="bkMsg" class="small"></p>`,
    [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }], {
      onBody: (ev) => {
        const el = ev.currentTarget || document.querySelector('dialog[open]');
        const rm = ev.target.closest('[data-brm]'); if (rm) { book.splice(+rm.dataset.brm, 1); document.querySelector('#bkRows').innerHTML = rows(); return; }
        if (ev.target.closest('[data-badd]')) {
          const c = cleanCode($('#bkCode').value), n = $('#bkName').value.trim(), msg = $('#bkMsg');
          if (!validCode(c)) { msg.textContent = 'That isn’t a character code: 6 letters and numbers, as in their Menu.'; return; }
          if (book.some((b) => b.code === c)) { msg.textContent = `${fmtCode(c)} is already in the book.`; return; }
          book.push({ code: c, name: n || fmtCode(c) }); $('#bkCode').value = ''; $('#bkName').value = ''; msg.textContent = '';
          document.querySelector('#bkRows').innerHTML = rows();
        }
      },
      onOpen: (el) => el.addEventListener('input', (e) => { if (e.target.dataset.bn !== undefined) book[+e.target.dataset.bn].name = e.target.value; }),
    });
  if (v !== 'ok') return;
  // Typed but not added: added on Save.
  const pc = cleanCode($('#bkCode')?.value), pn = ($('#bkName')?.value || '').trim();
  if (validCode(pc) && !book.some((b) => b.code === pc)) book.push({ code: pc, name: pn || fmtCode(pc) });
  await saveBook(book.map((b) => ({ ...b, name: b.name.trim() || fmtCode(b.code) })));
  toast(`Address book saved: ${book.length} player${book.length === 1 ? '' : 's'}`);
}

/** The inbox a DM can send to with only a character's code: library/code-ABC123.json. */
const codeBoxId = (id) => 'code-' + PI.charCode(id).replace('-', '');

/** DM: send one player items, gold, a note and library entries (picked ones, whole books or everything);
    their sheet takes them on its next sync. Players are chosen by name or by their character code. */
/* ---------- Players' messages to the DM: one file per character in to-dm/, read by the DM's sheet when it syncs ---------- */
const toDmPath = (folder, id) => `${folder || 'sheet-data'}/to-dm/${Y.fileId(id)}.json`;
async function messageDmDialog() {
  const c = CL(); if (!c) return;
  if (!state.sync?.token) return needSyncDialog('message your DM');
  const v = await ask('Message your DM', `<p class="small muted">From ${esc(c.name)}. It pops up on your DM’s sheet next time it syncs.</p><textarea id="mdText" rows="5" maxlength="2000" placeholder="Your message…" style="width:100%"></textarea>`,
    [{ label: 'Cancel', value: null }, { label: 'Send', value: 'send', kind: 'primary' }],
    { onOpen: (el) => setTimeout(() => el.querySelector('#mdText')?.focus(), 50) });
  if (v !== 'send') return;
  const note = ($('#mdText')?.value || '').trim();
  if (!note) { toast('Nothing to send', 'warn'); return; }
  try {
    const pw = (await repoPrivate()) ? NO_LOCK : state.sync.libKey;
    if (!pw) { await ask('Message your DM', '<p>Your DM’s repository is public, so messages are locked with the party password, and this device doesn’t have it yet. Menu → Update library from GitHub asks for it.</p>'); return; }
    const gh = ghFor(), path = toDmPath(state.sync.folder, c.id);
    const sha = await gh.sha(path).catch(() => null);
    let box = N.emptyInbox();
    if (sha) { const old = await N.unpackInbox((await gh.read(path)).text, pw).catch(() => null); if (old) box = old; }
    const msg = { id: 'm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString(), from: c.name, charId: c.id, note };
    box = { ...box, messages: [...(box.messages || []), msg].slice(-50) };
    await gh.write(path, await N.packInbox(box, pw), sha, `${c.name}: message to the DM`);
    toast('Sent to your DM', '', 4000);
  } catch (err) { await ask('Couldn’t send', `<p>${esc(err.message)}</p>`); }
}
/** DM: players' new messages, shown once each (ids kept on this device). */
async function pullDmMessages(gh, folder) {
  const files = (await gh.list(`${folder || 'sheet-data'}/to-dm`)).filter((f) => f.name.endsWith('.json'));
  const seen = (await Store.getMeta('dmMsgSeen')) || { shas: {}, ids: [] };
  const ids = new Set(seen.ids || []), fresh = [];
  for (const f of files) {
    if (seen.shas[f.path] === f.sha) continue;
    const box = await N.unpackInbox((await gh.read(f.path)).text, state.sync?.libKey || NO_LOCK).catch(() => null);
    if (!box) continue;
    for (const m of box.messages || []) if (!ids.has(m.id)) { fresh.push(m); ids.add(m.id); }
    seen.shas[f.path] = f.sha;
  }
  await Store.setMeta('dmMsgSeen', { shas: seen.shas, ids: [...ids].slice(-1000) });
  if (fresh.length) { state.dmMsgQueue = [...(state.dmMsgQueue || []), ...fresh.sort((a, b) => (a.at > b.at ? 1 : -1))]; setTimeout(showDmMessages, 300); }
}
async function showDmMessages() {
  const q = state.dmMsgQueue || []; if (!q.length) return;
  if (document.querySelector('dialog[open]')) { setTimeout(showDmMessages, 2000); return; }
  state.dmMsgQueue = [];
  await ask(q.length === 1 ? `From ${q[0].from}` : 'From your players', q.map((m) => `<div class="card"><p class="small muted">${esc(m.from)} · ${esc(dateTime(m.at))}</p><div class="msg-note">${esc(m.note)}</div></div>`).join(''));
}

async function sendToPlayerDialog() {
  if (!state.sync?.token) { await ask('Sync first', '<p>Sending needs GitHub sync (Menu → Sync with GitHub).</p>'); return; }
  const lib = LB();
  const book = await getBook();
  const known = partyMembers().map((m) => ({ ...m, code: PI.charCode(m.id) }));
  // The address book's players, unless the same character is already here under its own file.
  const people = [...known, ...book.filter((b) => !known.some((m) => m.code.replace('-', '') === b.code)).map((b) => ({ id: 'code-' + b.code, name: b.name, code: fmtCode(b.code), book: true }))].sort((a, b) => a.name.localeCompare(b.name));
  let byCode = null;   // a code typed that's no character on this device: sent to that code's inbox
  let who = state.char ? Y.fileId(state.char.id) : people[0]?.id;
  const items = [], picked = new Map();
  let hits = [], libHits = [], libMode = 'none', types = new Set(), books = new Set();
  const TYPES = [['item', 'Items'], ['class', 'Classes'], ['subclass', 'Subclasses'], ['species', 'Species'], ['background', 'Backgrounds'], ['feat', 'Feats'], ['spell', 'Spells'], ['monster', 'Stat blocks']];
  const all = lib.all().filter((e) => keepForPlayers(e) && TYPES.some(([t]) => t === e.type));
  const typeOk = (e) => !types.size || types.has(e.type);
  const bookList = X.librarySources(lib).filter((b) => b.player + b.monsters > 0);
  const sameBook = (a, b) => fold(a).replace(/[^a-z0-9]/g, '') === fold(b).replace(/[^a-z0-9]/g, '');
  const chosen = () => libMode === 'pick' ? [...picked.values()] : libMode === 'books' ? all.filter((e) => typeOk(e) && [...books].some((b) => sameBook(b, e.source || ''))) : libMode === 'all' ? all.filter(typeOk) : [];
  const itemPool = () => [...lib.all('item'), ...(() => { const t = Q.equipmentTables(lib); return [t.weapons, t.armor, t.gear, t.tools, t.packs].flatMap((m) => [...(m?.values() || [])]).map((r) => ({ name: r.name, type: 'gear' })); })()];
  const draw = (el) => {
    el.querySelector('#snItems').innerHTML = items.length ? items.map((x, i) => `<div class="sn-row"><span class="grow">${esc(x.name)}</span><input type="number" min="1" value="${x.qty}" data-qty="${i}" aria-label="How many"><button type="button" class="sm" data-rmi="${i}" aria-label="Remove">✕</button></div>`).join('') : '<p class="small muted">No items.</p>';
    el.querySelectorAll('[data-lm]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lm === libMode)));
    el.querySelector('#snLibBody').hidden = libMode === 'none';
    el.querySelector('#snPick').hidden = libMode !== 'pick';
    el.querySelector('#snBooks').hidden = libMode !== 'books';
    el.querySelector('#snPicked').innerHTML = picked.size ? [...picked.values()].map((e) => `<button type="button" class="pill sm" data-rme="${esc(e.id)}">${esc(e.name)} <span class="muted">${esc(e.type)}</span> <span class="x">×</span></button>`).join('') : '';
    const n = chosen();
    const by = {}; for (const e of n) by[e.type] = (by[e.type] || 0) + 1;
    el.querySelector('#snCount').innerHTML = libMode === 'none' ? '' : `<b>${n.length}</b> library entr${n.length === 1 ? 'y' : 'ies'}${n.length ? ': ' + esc(TYPES.filter(([t]) => by[t]).map(([t, l]) => `${by[t]} ${l.toLowerCase()}`).join(', ')) : ''}${n.length > 1500 ? ' <span class="small muted">(a big send: a few MB, encrypted)</span>' : ''}`;
  };
  const searchItems = (el) => { const q = fold(el.querySelector('#snQ').value.trim()); hits = q.length < 2 ? [] : itemPool().filter((e) => fold(e.name).includes(q)).slice(0, 12);
    el.querySelector('#snHits').innerHTML = hits.map((e, i) => `<button type="button" data-hit="${i}"><span><b>${esc(e.name)}</b> <span class="muted small">${esc(e.type === 'gear' ? 'equipment' : 'magic item')}${e.fields?.Rarity ? ' · ' + esc(e.fields.Rarity) : ''}</span></span><span>Add</span></button>`).join(''); };
  const searchLib = (el) => { const q = fold(el.querySelector('#snLQ').value.trim()); libHits = all.filter((e) => typeOk(e) && (!q || fold(e.name).includes(q))); const shown = q.length >= 2 || types.size ? libHits.slice(0, 30) : [];
    el.querySelector('#snLHits').innerHTML = shown.map((e, i) => `<button type="button" data-lhit="${i}" ${picked.has(e.id) ? 'disabled' : ''}><span><b>${esc(e.name)}</b> <span class="muted small">${esc(e.type)}${e.source ? ' · ' + esc(e.source) : ''}</span></span><span>${picked.has(e.id) ? 'Added' : 'Add'}</span></button>`).join('')
      + (libHits.length > 1 && (q.length >= 2 || types.size) ? `<button type="button" data-lall><span>Add all <b>${libHits.length}</b> that match</span></button>` : ''); };
  const v = await ask('Send to a player', `<p class="small muted">Arrives on their sheet next time it's online and synced, once, on whichever of their devices gets it first. Locked with the party password in GitHub.</p>
    <label>To <select id="snWho">${people.map((m) => `<option value="${esc(m.id)}" ${m.id === who ? 'selected' : ''}>${esc(m.name)} · ${m.code}</option>`).join('')}</select></label>
    <label class="small">or their character code <input id="snCode" placeholder="e.g. ${people[0]?.code || 'ABC-123'}" maxlength="7" style="width:110px;text-transform:uppercase"></label> <span id="snCodeInfo" class="small muted"></span>
    <label>Note <textarea id="snNote" rows="2" placeholder="e.g. You find a map tucked in the book"></textarea></label>
    <div class="cat">Items</div><div id="snItems"></div>
    <input id="snQ" type="search" placeholder="Find an item to give" aria-label="Find an item"><div id="snHits" class="choice"></div>
    <details class="opt"><summary>An item that isn't in your database</summary><label>Name <input id="snOwn"></label><label>Description <textarea id="snOwnD" rows="2"></textarea></label><button type="button" data-own>Add it</button></details>
    <label class="row small">Gold <input id="snGp" type="number" min="0" step="1" value="0" style="width:90px"> gp</label>
    <div class="cat">Library</div>
    <div class="seg">${[['none', 'Nothing'], ['pick', 'Picked entries'], ['books', 'Whole books'], ['all', 'Everything']].map(([k, l]) => `<button type="button" data-lm="${k}">${l}</button>`).join('')}</div>
    <div id="snLibBody" hidden>
      <div class="row wrap sn-types">${TYPES.map(([t, l]) => `<button type="button" class="sm" data-ty="${t}" aria-pressed="false">${l}</button>`).join('')}<span class="small muted">none ticked = every type</span></div>
      <div id="snPick"><input id="snLQ" type="search" placeholder="Search your database" aria-label="Search the library"><div id="snLHits" class="choice"></div><div id="snPicked" class="row wrap"></div></div>
      <div id="snBooks" class="choice">${bookList.map((b) => `<label class="row"><input type="checkbox" data-bk="${esc(b.source)}"> <span class="grow">${esc(b.source)}</span> <span class="small muted num">${b.player + b.monsters}</span></label>`).join('')}</div>
    </div>
    <p class="small" id="snCount"></p>`,
  [{ label: 'Cancel', value: null }, { label: 'Send', value: 'ok', kind: 'primary' }], {
    onOpen: (el) => {
      draw(el);
      el.querySelector('#snQ').addEventListener('input', () => searchItems(el));
      el.querySelector('#snLQ').addEventListener('input', () => searchLib(el));
      el.querySelector('#snCode').addEventListener('input', (e) => {
        const c = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); const m = c.length === 6 && people.find((x) => x.code.replace('-', '') === c);
        const info = el.querySelector('#snCodeInfo');
        byCode = null;
        if (m) { who = m.id; el.querySelector('#snWho').value = m.id; e.target.style.borderColor = 'var(--ok)'; info.textContent = `${m.name}`; }
        else if (c.length === 6 && /^[A-HJ-NP-Z2-9]{6}$/.test(c)) { byCode = c; e.target.style.borderColor = 'var(--ok)'; info.textContent = `Code ${c.slice(0, 3)}-${c.slice(3)}: not on this device, sent by code`; }
        else { e.target.style.borderColor = ''; info.textContent = ''; }
        el.querySelector('#snWho').disabled = !!byCode;
      });
      el.addEventListener('change', (e) => {
        if (e.target.id === 'snWho') who = e.target.value;
        if (e.target.dataset.qty) items[+e.target.dataset.qty].qty = Math.max(1, +e.target.value || 1);
        if (e.target.dataset.bk !== undefined) { if (e.target.checked) books.add(e.target.dataset.bk); else books.delete(e.target.dataset.bk); draw(el); }
      });
      el.addEventListener('click', (e) => {
        const lm = e.target.closest('[data-lm]'); if (lm) { libMode = lm.dataset.lm; draw(el); return; }
        const ty = e.target.closest('[data-ty]'); if (ty) { const t = ty.dataset.ty; if (types.has(t)) types.delete(t); else types.add(t); ty.setAttribute('aria-pressed', String(types.has(t))); searchLib(el); draw(el); return; }
        const h = e.target.closest('[data-hit]'); if (h) { const x = hits[+h.dataset.hit]; items.push({ name: x.name, qty: 1, ...(x.type === 'item' ? { entry: x.name, id: x.id } : {}) }); draw(el); return; }
        const lh = e.target.closest('[data-lhit]'); if (lh) { const x = libHits[+lh.dataset.lhit]; picked.set(x.id, x); searchLib(el); draw(el); return; }
        if (e.target.closest('[data-lall]')) { for (const x of libHits) picked.set(x.id, x); searchLib(el); draw(el); return; }
        if (e.target.closest('[data-own]')) { const n = el.querySelector('#snOwn').value.trim(); if (!n) return; items.push({ name: n, qty: 1, notes: el.querySelector('#snOwnD').value.trim() }); el.querySelector('#snOwn').value = ''; el.querySelector('#snOwnD').value = ''; draw(el); return; }
        const ri = e.target.closest('[data-rmi]'); if (ri) { items.splice(+ri.dataset.rmi, 1); draw(el); return; }
        const re = e.target.closest('[data-rme]'); if (re) { picked.delete(re.dataset.rme); searchLib(el); draw(el); }
      });
    },
  });
  if (v !== 'ok') return;
  const note = $('#snNote').value, gp = Math.max(0, +$('#snGp').value || 0);
  // The database entries the items come from go too, so the player's sheet can show them.
  const entries = [...new Map([...chosen(), ...items.filter((x) => x.id).map((x) => lib.byId(x.id)).filter(Boolean)].map((e) => [e.id, e])).values()];
  if (!note.trim() && !items.length && !gp && !entries.length) { toast('Nothing to send', 'warn'); return; }
  const to = byCode ? { id: 'code-' + byCode, name: `code ${byCode.slice(0, 3)}-${byCode.slice(3)}`, code: `${byCode.slice(0, 3)}-${byCode.slice(3)}` } : people.find((m) => m.id === who);
  if (!to) { toast('Choose who to send to, or type their character code', 'warn'); return; }
  toast('Encrypting and sending…', '', 3000);
  try {
    const ok = await updateInbox({ id: to.id, name: to.name }, (inbox) => N.addMessage(inbox, { note, gp, from: 'DM', items: items.map(({ id, ...x }) => x), entries }).inbox);
    if (ok && byCode && !book.some((b) => b.code === byCode)) {
      const name = await askName(`Add ${to.code} to your address book?`, 'Your name for this player, so next time you pick them from the list.', '');
      if (name) { await saveBook([...book, { code: byCode, name }]); to.name = name; }
    }
    if (ok) toast(`Sent to ${esc(to.name)} (${to.code})${entries.length ? `: ${entries.length} library entries` : ''}. It arrives when their sheet next syncs.`, '', 5000);
  } catch (err) { await ask('Couldn’t send', `<p>${esc(err.message)}</p>`); }
}

/* ---------- shared library: one encrypted file in the repository; the DM publishes, every sheet keeps a copy ---------- */
/** DM: write this device's library (player-facing entries only) to GitHub, encrypted with the party password. */
async function publishSharedLibrary() {
  if (!state.sync?.token || !state.sync.owner) { await ask('Sync first', '<p>Set up GitHub sync (Menu → Sync with GitHub) with a token that can write to the repository first.</p>'); return; }
  if (!state.lib) return;
  let pw = (await repoPrivate()) ? NO_LOCK : state.sync.libKey;
  if (pw !== NO_LOCK && (!pw || !(await ask('Publish library', `<p>Encrypt with the party password you already use?</p>`, [{ label: 'Use another', value: false }, { label: 'Yes', value: true, kind: 'primary' }])))) {
    pw = await askPassword('Party password for the library', '<p>Players type this once per device (it’s the same one as for sync, if you give them sync). The file in GitHub can’t be read without it. At least 10 characters.</p>', { confirm: true });
    if (!pw) return;
  }
  const entries = state.lib.all().filter(keepForPlayers);
  toast('Encrypting and uploading the library…', '', 4000);
  try {
    const text = await SL.packLibrary(entries, pw, undefined, RU.cleanRulings(state.rulings));
    const gh = ghFor(), path = SL.sharedPath(state.sync.folder);
    let sha = null; try { sha = await gh.sha(path); } catch (err) { if (err.status !== 404) throw err; }
    const newSha = await gh.write(path, text, sha, `Library: ${entries.length} entries${state.sync.device ? ` from ${state.sync.device}` : ''}`);
    if (pw !== NO_LOCK) { state.sync = { ...state.sync, libKey: pw }; await Store.setMeta('sync', state.sync); }
    await Store.setMeta('sharedLib', { sha: newSha, at: new Date().toISOString(), count: entries.length });
    toast(`Library published to GitHub${pw === NO_LOCK ? '' : ', encrypted'} (${entries.length} entries, ${kb(text.length)}). Players’ sheets say a new one is there; they download it from the Menu when they choose.`, '', 7000);
  } catch (err) { await ask('Couldn’t publish the library', `<p>${esc(err.message)}</p>`); }
}

/** Player (and DM's other devices): fetch the shared library if it changed since last time, and add it. Quiet unless asked. */
async function checkSharedLibrary({ ask: asking = false } = {}) {
  // Without sync set up, the party's repository (public) is read without a token.
  const cfg = state.sync || (asking ? { ...SYNC_DEFAULT } : null);
  if (!cfg?.owner || !cfg.repo || !navigator.onLine) { if (asking) toast('Not online, or no GitHub repository set', 'warn'); return; }
  const gh = ghFor(cfg), path = SL.sharedPath(cfg.folder);
  if (asking) toast('Checking GitHub for the library…', '', 2500);
  const askPw = (bad) => askPassword('Library password', `<p>Your DM keeps the library in GitHub, locked with a password (the same one as for sync, normally). Type it once on this device.</p>${bad ? '<div class="banner bad">That password didn’t work.</div>' : ''}`);
  try {
    const sha = await gh.sha(path);
    const meta = (await Store.getMeta('sharedLib')) || {};
    let pw = cfg.libKey, got = null;
    // The library is only downloaded when asked (it is big): otherwise this just says a new one is there.
    state.libUpdate = !!sha && meta.sha !== sha;
    if (state.libUpdate && !asking && !state.libNagged) { state.libNagged = true; toast(meta.sha ? 'Your DM has updated the library. Menu → Update library from GitHub when you’re ready.' : 'Your DM has put a library in GitHub. Menu → Update library from GitHub to add it (it asks for the password once).', '', 8000); }
    if (sha && asking) {
      toast('Downloading the library…', '', 3000);
      const file = await gh.read(path);
      got = await SL.unpackLibrary(file.text, pw || NO_LOCK);   // a private repository's library opens without one
      for (let tries = 0; !got && asking && tries < 4; tries++) {
        pw = await askPw(tries > 0 || !!cfg.libKey);
        if (!pw) return;
        got = await SL.unpackLibrary(file.text, pw);
      }
      if (!got) return;
      const cur = await Store.getMeta('library');
      const entries = X.mergeLibrary(cur?.entries, got.entries);
      const info = { ...(cur?.info || {}), name: 'GitHub (shared library)', exportedAt: got.exportedAt, loadedAt: new Date().toISOString(), count: entries.length, shared: true };
      await Store.setMeta('library', { entries, info });
      state.lib = createLibrary({ entries }); state.libInfo = info; await relinkAll();
      if (got.rulings) { const g = RU.cleanRulings(got.rulings); state.rulings = state.dm ? { flags: { ...g.flags, ...state.rulings.flags }, modes: { ...g.modes, ...state.rulings.modes }, tags: { ...g.tags, ...state.rulings.tags } } : g; await Store.setMeta('rulings', state.rulings); A.setSharedModes(state.rulings.modes); setSourceTags(state.rulings.tags); }
      await Store.setMeta('sharedLib', { sha, at: new Date().toISOString(), count: got.entries.length }); state.libUpdate = false;
      toast(`Library updated from GitHub: ${got.entries.length} entries${got.exportedAt ? ` (published ${dateTime(got.exportedAt)})` : ''}`, '', 5000);
    }
    // Without sync, this device still reads its characters' own boxes from the DM (library entries, items, messages);
    // with sync but no party password (lost, or never typed), this is where it's asked for, so the sends can be opened.
    let fromInbox = 0, mine = [];
    if ((!syncOn() || asking) && !state.dm && state.chars.length) {
      mine = (await Y.listLibraries(gh, cfg.folder)).filter((f) => state.chars.some((c) => Y.fileId(c.id) === f.id || codeBoxId(c.id) === f.id));
      // The stored password is tried on the player's own box too: it may be missing, or not the one the DM used.
      const first = mine.length ? (await gh.read(mine[0].path)).text : '';
      const open = mine.length && !!(await N.unpackInbox(first, pw || NO_LOCK).catch(() => null));
      if (mine.length && asking && !open) pw = null;
      if (mine.length && !pw && !open && asking) {
        const text = (await gh.read(mine[0].path)).text;
        for (let tries = 0; tries < 4; tries++) {
          const p = await askPw(tries > 0); if (!p) break;
          if (await N.unpackInbox(text, p).catch(() => null)) { pw = p; break; }
        }
      }
      if (mine.length && (pw || open)) fromInbox = await pullLibraries(gh, cfg.folder, pw || NO_LOCK);
    }
    if (!sha && !fromInbox && !mine.length && asking) toast(state.dm ? 'No library in GitHub yet: Menu → Publish library to GitHub puts yours there.' : 'No library in GitHub yet: your DM publishes it from their sheet.', 'warn', 7000);
    if (pw && pw !== state.sync?.libKey) { state.sync = { ...cfg, libKey: pw }; await Store.setMeta('sync', state.sync); }
    if (got || fromInbox) render();
  } catch (err) { if (asking) await ask('Couldn’t get the library', `<p>${esc(err.message)}</p>`); }
}

function startSyncLoop() {
  setInterval(() => { if (document.visibilityState === 'visible') runSync(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') runSync(); else if (syncRun.status === 'pending') runSync(); });
  addEventListener('online', () => { runSync(); checkSharedLibrary(); });
  runSync();
  checkSharedLibrary();
}

/* ---------- building a character from scratch ---------- */
const TOOL_SUGGEST = {
  'musical instrument': ['Bagpipes', 'Drum', 'Dulcimer', 'Flute', 'Horn', 'Lute', 'Lyre', 'Pan Flute', 'Shawm', 'Viol'],
  'gaming set': ['Dice Set', 'Dragonchess Set', 'Playing Card Set', 'Three-Dragon Ante Set'],
  "artisan's tools": ["Alchemist's Supplies", "Brewer's Supplies", "Calligrapher's Supplies", "Carpenter's Tools", "Cartographer's Tools", "Cobbler's Tools", "Cook's Utensils", "Glassblower's Tools", "Jeweler's Tools", "Leatherworker's Tools", "Mason's Tools", "Painter's Supplies", "Potter's Tools", "Smith's Tools", "Tinker's Tools", "Weaver's Tools", "Woodcarver's Tools"],
};
/* Instruments from other books (the Forgotten Realms ones and other common ones): the 2024 Player’s Handbook lists
   only the ten above, so these sit in their own group, for the DM to allow. */
const MORE_INSTRUMENTS = ['Birdpipes', 'Fiddle', 'Glaur', 'Hand Drum', 'Harp', 'Longhorn', 'Songhorn', 'Tantan', 'Thelarr', 'Tocken', 'Wargong', 'Yarting', 'Zulkoon'];
const MORE_GROUP = ['Other instruments (not in the 2024 Player’s Handbook: ask your DM)', MORE_INSTRUMENTS];
/** Tools to offer for "Artisan’s Tools or Musical Instrument" and the like: every kind named, grouped. */
const toolGroups = (what) => {
  const g = toolGroups0(what);
  const i = g.findIndex(([n]) => /instrument/i.test(n));
  if (i >= 0) g.splice(i + 1, 0, MORE_GROUP);
  return g;
};
const toolGroups0 = (what) => {
  const parts = String(what || '').split(/\s*(?:,|\bor\b|\band\b)\s*/i).map((x) => fold(x).replace(/[’']/g, "'").trim()).filter(Boolean);
  const keys = Object.keys(TOOL_SUGGEST).filter((x) => parts.some((k) => k.replace(/s$/, '').includes(x.replace(/s$/, '')) || x.replace(/s$/, '').includes(k.replace(/s$/, ''))));
  if (keys.length) return keys.map((k) => [k.replace(/\b\w/g, (m) => m.toUpperCase()).replace(/'S\b/, '’s').replace(/'/, '’') + (k === 'gaming set' || k === 'musical instrument' ? 's' : ''), [...TOOL_SUGGEST[k]].sort()]);
  return [["Artisan’s Tools", [...TOOL_SUGGEST["artisan's tools"]].sort()], ['Gaming Sets', [...TOOL_SUGGEST['gaming set']].sort()], ['Musical Instruments', [...TOOL_SUGGEST['musical instrument']].sort()], ['Other tools', ['Disguise Kit', 'Forgery Kit', 'Herbalism Kit', "Navigator's Tools", "Poisoner's Kit", "Thieves' Tools"]]];
};
const dedupe = (list) => [...new Map(list.map((e) => [fold(e.name), e])).values()].sort((a, b) => a.name.localeCompare(b.name));
const bonusOf = (c, ab) => (c.abilities?.bonuses || []).filter((b) => b.ab === ab).reduce((t, b) => t + (+b.value || 0), 0);

async function newCharacterDialog() {
  if (!state.lib) {
    await ask('Library first', `<p>Classes, backgrounds, species, feats and spells all come from a library. Open one first:</p>
      <div class="menu-list"><button type="button" data-lf="gh">Get the library from GitHub (password from your DM)</button><button type="button" data-lf="import">Open a file from your DM</button><button type="button" data-lf="dm">Load DM database</button></div>`,
    [{ label: 'Cancel', value: null }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-lf]'); if (!b) return; finish(null); if (b.dataset.lf === 'dm') loadLibrary().then(() => { if (state.lib) newCharacterDialog(); }); else if (b.dataset.lf === 'gh') { const g = document.createElement('button'); g.dataset.act = 'libGet'; g.hidden = true; document.body.appendChild(g); g.click(); g.remove(); } else importCharacter(); } });
    return;
  }
  const v = await ask('New character', `<label>Character name <input id="ncName" autocomplete="off"></label><label>Player <input id="ncPlayer" autocomplete="off"></label>
    ${state.dm ? '<p class="small">DM mode: you choose (and can lock) the books this character may use first.</p>' : '<label class="row small"><input type="checkbox" id="ncBooks"> Choose which books to use first (otherwise every book in your library)</label>'}
    <p class="small muted">Next you choose a class and starting level (and subclass, if that level has one), then background, species, ability scores, languages, skills and equipment. Use ◀ Back to change an earlier step. Spells, feats and Expertise are then flagged on your sheet under “Choices to make”, to do in any order.</p>`,
  [{ label: 'Cancel', value: null }, { label: 'Start', value: 'go', kind: 'primary' }], { onOpen: (b) => b.querySelector('#ncName').focus() });
  if (v !== 'go') return;
  const books = $('#ncBooks')?.checked;
  const c = B.startCharacter({ name: $('#ncName').value.trim() || 'New character', player: $('#ncPlayer').value.trim() });
  state.char = c; await persist();
  state.tab = 'features'; $('#main').style.display = ''; render();
  toast(`${esc(c.name)}'s character code: ${codeOf(c.id)}. Give it to your DM: it stays the same if the name changes (Menu shows it).`, '', 9000);
  if (state.dm || books) await sourcesDialog({ fresh: true });
  // The basics, step by step; spells, feats, Expertise and the like are flagged on the sheet to do in any order.
  await resolveAll({ kinds: ['class0', 'subclass', 'background', 'species', 'abilities', 'languages', 'skills', 'tools', 'equipment', 'castability'], onBack: () => sourcesDialog({ fresh: true }) });
  const left = CL().pending || [];
  if (left.length && !left.some((x) => x.build)) {
    const v = await ask(`${esc(CL().name)} is ready to play`, `<p>Still to choose, flagged under <b>Choices to make</b> on your sheet:</p><ul class="changes">${pendingFlags(left).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`,
      [{ label: 'Choose now', value: 'go' }, { label: 'OK', value: null, kind: 'primary' }]);
    if (v === 'go') await resolveAll();
  }
}

/** A list of database entries, each opening to its details, with a button to pick it. */
function entryListHtml(list, detail, pickLabel) {
  return [...list].sort((a, b) => String(a.name).localeCompare(String(b.name))).map((e) => `<details class="opt"><summary><span><b>${esc(e.name)}</b> <span class="muted small">${esc(e.source || '')}</span></span><span class="info" aria-hidden="true">i</span></summary>
    ${detail(e)}<button type="button" class="primary" data-pick="${esc(e.id)}">${esc(pickLabel)} ${esc(e.name)}</button></details>`).join('') || '<p class="muted">Nothing in your database.</p>';
}
const fieldsHtml = (e, keys) => `<dl class="kv small">${keys.filter((k) => e.fields?.[k]).map((k) => `<dt>${esc(k)}</dt><dd>${esc(e.fields[k])}</dd>`).join('')}</dl>`;

async function pickEntryDialog(title, intro, list, detail, pickLabel, later) {
  let q = '';
  list = [...list].sort((a, b) => a.name.localeCompare(b.name));
  const html = () => entryListHtml(list.filter((e) => !q || fold(e.name).includes(fold(q))), detail, pickLabel);
  const v = await ask(title, `${intro}<input id="peQ" type="search" placeholder="Search" aria-label="Search"><div id="peList" class="choice">${html()}</div>`, later, {
    onOpen: (body) => body.querySelector('#peQ').addEventListener('input', (e) => { q = e.target.value; body.querySelector('#peList').innerHTML = html(); }),
    onBody: (ev, finish) => { const b = ev.target.closest('[data-pick]'); if (b) finish('pick:' + b.dataset.pick); if (ev.target.closest('[data-custom]')) finish('custom'); },
  });
  return v && v.startsWith('pick:') ? LB().byId(v.slice(5)) : (v || 'later');
}

/* ---------- Creation check (imported characters) ---------- */
/** What was read from D&D Beyond, in a line. */
function ddbLine(f) {
  const inc = (o) => Object.entries(o).map(([a, v]) => `${a} +${v}`).join(', ');
  const parts = [`Read ${f.abilities.join(', ')}: base ${f.abilities.map((a) => `${a} ${f.base[a]}`).join(', ')}`];
  if (Object.keys(f.bg).length) parts.push(`${esc(f.background || 'Background')}: ${inc(f.bg)}`);
  for (const [n, o] of Object.entries(f.feat)) parts.push(`${esc(n)}: ${inc(o)}`);
  if (Object.keys(f.asi).length) parts.push(`Ability Score Improvements: ${inc(f.asi)}`);
  return parts.join(' · ') + (f.unmatched.length ? `<br><span class="warn-text">Not matched: ${esc(f.unmatched.join('; '))}</span>` : '');
}
/** Walks the 2024 creation choices for a character that came from an import, pre-filled from what it has, and
    records where each feat and increase came from. Totals stay as they are; History keeps the version from before. */
/* ---------- Set up level by level ----------
   One page for your origin (species, background, the base scores) and one for each level: what that level gives (the
   same features as the Features tab), what was picked there, and what's still open, each with its own button. A
   picker opens over the page and comes back to it; Back / Next and the level strip move between pages. Nothing new is
   worked out here: every button uses the same choice and change as the rest of the sheet. */
const LP_FEAT = /^(ability score improvement|epic boon|fighting style|feat)$/i;
function lpOpen(c, i) { return (c.pending || []).filter((p) => (i === 'origin' ? p.levelIndex == null : p.levelIndex === i)); }
function lpPageHtml(i) {
  const c = CL(), lib = LB(), lock = c.locked ? ico('fa:lock') + ' ' : '';
  const btn = (act, label, data = {}, primary = false) => `<button type="button" class="sm${primary ? ' primary' : ''}" data-lp="${act}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(String(v))}"`).join(' ')}>${label}</button>`;
  const pick = (label, got, act) => `<div class="ct-pick"><span><b>${esc(label)}</b><br>${got || '<span class="muted">not recorded</span>'}</span>${act || ''}</div>`;
  const openRow = (g) => `<div class="ct-pick lp-todo"><span><b>${esc(groupTitle(g))}</b>${g.length > 1 ? `<br><span class="small muted">${esc(groupWhere(g))}: chosen together</span>` : ''}</span>${btn('resolve', 'Choose', { id: g[0].id }, true)}</div>`;
  const groups = (list) => { const seen = new Set(), out = []; for (const p of list.slice().sort(pendingSort)) { if (seen.has(p.id)) continue; const g = pendingGroup(p); g.forEach((x) => seen.add(x.id)); out.push(g); } return out; };
  const open = lpOpen(c, i), shown = new Set();
  const openFor = (pred) => { const g = groups(open.filter((p) => !shown.has(p.id) && pred(p))); g.flat().forEach((p) => shown.add(p.id)); return g.map(openRow).join(''); };
  const about = (name, text) => text ? `<details class="lp-f"><summary><b>${esc(name)}</b></summary><div class="txt rt small">${renderDesc(text)}</div></details>` : `<div class="lp-f"><b>${esc(name)}</b></div>`;
  let body = '';
  if (i === 'origin') {
    const spE = c.species ? resolve(c, lib, 'species', c.species).entry : null, bgE = c.background ? resolve(c, lib, 'background', c.background).entry : null;
    const featsOf = (o) => (c.feats || []).filter((f) => f.origin === o).map((f) => esc(f.name)).join(', ');
    const bgRow = backgroundPicksRow();
    body += `<section class="lp-sec"><h4>Species</h4>${pick('Species', c.species ? esc(c.species) + (featsOf('species') ? ` · feat: ${featsOf('species')}` : '') : '', btn('originChange', `${lock}${c.species ? 'Change' : 'Choose'}`, { kind: 'species' }))}
      ${spE ? about(`What ${spE.name} gives`, [spE.text, ...(spE.sections || []).flatMap((x) => (x.items || []).map((i) => `**${i.name}.** ${i.text || ''}`))].filter(Boolean).join('\n\n') || 'Nothing listed in your database.') : ''}${openFor((p) => p.origin === 'species' || p.kind === 'species')}</section>
      <section class="lp-sec"><h4>Background</h4>${pick('Background', c.background ? esc(c.background) + (featsOf('background') ? ` · Origin feat: ${featsOf('background')}` : '') : '', btn('originChange', `${lock}${c.background ? 'Change' : 'Choose'}`, { kind: 'background' }))}
      ${bgE ? about(`What ${bgE.name} gives`, [bgE.text, ...Object.entries(bgE.fields || {}).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join('\n')) : ''}${bgRow ? bgRow.extraHtml : ''}${openFor((p) => p.origin === 'background' || p.kind === 'background')}</section>
      <section class="lp-sec"><h4>Ability scores</h4><p class="small">${ABILITIES.map((a) => `${a} ${c.abilities?.base?.[a] ?? '?'}`).join(' · ')} <span class="muted">base, before increases</span></p>
      <div class="ct-pick"><span class="small">Where each feat and ability increase came from, level by level, for an imported character: the background’s increases, then each feat or Ability Score Improvement.</span>${btn('creationCheck', `${ico('fa:list-check')} Check creation choices`)}</div></section>`;
    const rest = openFor(() => true);
    if (rest) body += `<section class="lp-sec"><h4>Also to choose</h4>${rest}</section>`;
    return body;
  }
  const lv = c.levels[i], cls = lv.cls, cl = L.classLevelAt(c, i), ch = lv.choices || {};
  const sub = (c.subclasses || {})[cls];
  const feats = (c.feats || []).filter((f) => f.levelIndex === i);
  const incs = (c.abilities?.bonuses || []).filter((b) => b.levelIndex === i);
  const incTxt = (name) => incs.filter((b) => !name || b.source === name).map((b) => `${b.ab} +${b.value}`).join(', ');
  const feats0 = L.levelFeatures(c, lib, i);
  const ce = resolve(c, lib, 'class', cls).entry;
  if (i === 0 && ce) { const ct = coreTraitsRow(ce); body += `<section class="lp-sec">${about(ct.name, ct.text)}${ct.extraHtml || ''}${openFor((p) => /core|skills|tools|saves/.test(p.kind + ' ' + (p.feature || '')) && p.classLevel === 1 && p.kind !== 'spells')}</section>`; }
  for (const f of feats0) {
    let picks = '';
    const nm = String(f.name || '').replace(/\s*\([^)]*\)\s*$/, '');
    if (/subclass$/i.test(nm)) picks = pick('Subclass', sub ? esc(sub) : '', sub ? btn('subChange', `${lock}Change`, { cls }) : '');
    else if (LP_FEAT.test(nm)) {
      picks = feats.length ? feats.map((x) => pick(nm === 'Ability Score Improvement' && x.name !== nm ? 'Feat instead of the increase' : 'Chosen', `${esc(x.name)}${incTxt(x.name) ? ` <span class="muted">(${esc(incTxt(x.name))})</span>` : ''}`, btn('ftChange', `${lock}Change`, { name: x.name }))).join('')
        : open.some((p) => p.kind === 'feat') ? '' : pick('Chosen', '', btn('ccSlot', `${lock}Record`, { i }));
    } else if (/expertise/i.test(nm) && !/^core/i.test(nm)) {
      picks = pick('Expertise', ch.expertise?.length ? esc(ch.expertise.join(', ')) : '', ch.expertise?.length ? btn('exChange', `${lock}Change`, { i }) : '');
    } else {
      const got = [...(ch[f.name] || []), ...(c.custom?.features || []).filter((x) => x.group === f.name && x.levelIndex === i && !(ch[f.name] || []).includes(x.name)).map((x) => x.name)];
      const spec = featureOptionSpec({ ...f, level: cl }, 'class', cls);
      if (got.length || spec) picks = pick('Chosen', got.length ? esc(got.join(', ')) : '', spec ? btn('ftOpt', `${lock}${got.length ? 'Change' : 'Choose'}`, { f: f.name, cls }) : '');
    }
    body += `<section class="lp-sec">${about(f.name, f.text)}${f.kind === 'subclass' ? `<span class="pill sm">${esc(f.source)}</span>` : ''}${picks}${openFor((p) => p.feature === f.name || (LP_FEAT.test(nm) && p.kind === 'feat') || (/subclass$/i.test(nm) && p.kind === 'subclass'))}</section>`;
  }
  const rec = [['Skills', ch.skills], ['Tools', ch.tools], ['Saving throws', ch.saves], ['Spells', ch.spells], ['Armour', ch.grants?.armor], ['Weapons', ch.grants?.weapons]].filter(([, v]) => v?.length);
  // Anything else chosen at this level (a feat's own picks: its Weapon Mastery, damage type, instruments…), by what it was for.
  const known = new Set(['feats', 'grants', 'subclass', 'skills', 'tools', 'saves', 'spells', 'expertise', ...feats0.map((f) => f.name)]);
  for (const [k, v] of Object.entries(ch)) if (!known.has(k) && (Array.isArray(v) ? v.length : typeof v === 'string' && v)) rec.push([k, Array.isArray(v) ? v : [v]]);
  const byGroup = new Map();
  for (const x of c.custom?.features || []) if (x.levelIndex === i && x.group && !known.has(x.group) && !rec.some(([k]) => k === x.group)) byGroup.set(x.group, [...(byGroup.get(x.group) || []), x.name]);
  for (const [k, v] of byGroup) rec.push([k, v]);
  const rest = openFor(() => true);
  if (rest) body += `<section class="lp-sec"><h4>Also to choose at this level</h4>${rest}</section>`;
  if (rec.length || (incs.length && !feats.length)) body += `<section class="lp-sec"><h4>Also recorded at this level</h4>${rec.map(([k, v]) => `<p class="small"><b>${esc(k)}:</b> ${esc(v.join(', '))}</p>`).join('')}${incs.length && !feats.length ? `<p class="small"><b>Ability increases:</b> ${esc(incTxt())}</p>` : ''}</section>`;
  if (!feats0.length && !body) body = '<p class="muted">Your database lists no features for this level.</p>';
  return body;
}
function lpTitle(i) {
  const c = CL();
  if (i === 'origin') return 'Origin: species and background';
  const lv = c.levels[i], cl = L.classLevelAt(c, i), sub = (c.subclasses || {})[lv.cls];
  return `Level ${i + 1}: ${lv.cls} ${cl}${sub && cl >= 3 ? ` (${sub})` : ''}`;
}
function lpStrip(cur) {
  const c = CL(), pages = ['origin', ...c.levels.map((_, k) => k)];
  return `<div class="lp-strip" role="tablist">${pages.map((p) => { const n = lpOpen(c, p).length; return `<button type="button" role="tab" data-lp="go" data-i="${p}" aria-selected="${p === cur}" class="${p === cur ? 'on' : ''}${n ? ' open' : ''}" title="${esc(lpTitle(p))}${n ? `: ${n} to choose` : ''}">${p === 'origin' ? 'Origin' : p + 1}${n ? '<span class="lp-dot" aria-label="to choose"></span>' : ''}</button>`; }).join('')}</div>`;
}
async function levelPagesDialog(start = null) {
  if (!CL() || !LB()) return;
  const pages = () => ['origin', ...CL().levels.map((_, k) => k)];
  let i = start ?? (pages().find((p) => lpOpen(CL(), p).length) ?? 'origin');
  for (;;) {
    const ps = pages(); if (!ps.includes(i)) i = 'origin';
    const k = ps.indexOf(i), left = (CL().pending || []).length;
    const v = await ask(lpTitle(i), `${lpStrip(i)}<p class="small muted lp-hint">${left ? `${left} choice${left === 1 ? '' : 's'} still open across your levels (dotted). ` : 'Nothing waiting in Choices to make. Anything “not recorded” can still be set. '}Each button opens its picker and comes back here. Tap a feature to read it.</p>${lpPageHtml(i)}`,
      [...(k > 0 ? [{ label: '◀ Back', value: 'prev' }] : []), { label: 'Close', value: null }, ...(k < ps.length - 1 ? [{ label: 'Next ▶', value: 'next', kind: 'primary' }] : [])], {
        onOpen: () => { const d = $('#dlg'); d.classList.add('wide', 'lp'); d.addEventListener('close', () => d.classList.remove('wide', 'lp'), { once: true }); $('#dlg .lp-strip .on')?.scrollIntoView({ block: 'nearest', inline: 'center' }); },
        onBody: (ev, finish) => { const b = ev.target.closest('[data-lp],[data-act]'); if (!b || b.disabled) return; ev.preventDefault(); finish({ act: b.dataset.lp || b.dataset.act, ds: { ...b.dataset } }); },
      });
    if (!v) return;
    if (v === 'prev') { i = ps[k - 1]; continue; }
    if (v === 'next') { i = ps[k + 1]; continue; }
    const { act, ds } = v;
    if (act === 'go') { i = ds.i === 'origin' ? 'origin' : +ds.i; continue; }
    const guarded = !['resolve', 'go', 'creationCheck', 'ccSlot'].includes(act);
    if (guarded && CL().locked && !(await unlockFirst())) continue;
    if (act === 'resolve') await resolvePending(ds.id);
    else if (act === 'originChange') await changeOriginDialog(ds.kind);
    else if (act === 'subChange') await changeSubclassDialog(ds.cls);
    else if (act === 'coreChange') await coreTraitsDialog(ds.k);
    else if (act === 'exChange') await changeExpertiseDialog(+ds.i);
    else if (act === 'ftOpt') await changeFeatureOption(ds.f, 'class', ds.cls);
    else if (act === 'bgInc') await bgIncDialog();
    else if (act === 'bgPick') await bgPickDialog(ds.f);
    else if (act === 'bgKeep') { const bp = SRC.backgroundPicks(CL(), LB(), L.featChoicesAs), l = bp.abilities?.sets?.[+ds.k]; if (l) { await apply({ character: SRC.keepBackgroundSet(CL(), +ds.k) }, { snapshot: 'Before keeping one set of background increases' }); toast(`Kept ${l.map((x) => `${x.ab} +${x.value}`).join(', ')}; your scores are unchanged`, 'done'); } }
    else if (act === 'creationCheck') await creationCheckDialog();
    else if (act === 'ccSlot') await creationCheckDialog({ startLevel: +ds.i });
    else if (act === 'ftChange') {
      // A feat taken at this level: it goes (with what it gave), and this level's choice opens again for another.
      const n = ds.name, before = CL();
      const r = L.removeFeat(before, LB(), n);
      await apply({ character: r.character }, { snapshot: `Before changing ${n}` });
      const done = r.reopened ? await resolvePending(r.reopened) : 'later';
      if (done !== 'done') { await apply({ character: before }); toast(`Nothing changed: ${esc(n)} kept`); }
    }
  }
}

async function creationCheckDialog({ startLevel = null } = {}) {
  const c0 = CL(), lib = LB();
  if (!c0 || !lib) return;
  if (c0.locked && !(await unlockFirst())) return;
  const c = CL();
  let ans = CC.creationGuess(c, lib);
  const feats = (c.feats || []).map((f) => f.name);
  const incTxt = (l) => (l || []).map((x) => `${ABILITY_NAMES[x.ab]} +${x.value}`).join(', ') || 'None';
  const key = (l) => (l || []).map((x) => x.ab + x.value).join('|');
  const sel = (attr, opts, cur) => `<select ${attr}>${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const catOf = (n) => { const e = resolve(c, lib, 'feat', n).entry || resolve(c, lib, 'feat', n.replace(/\s*\([^)]*\)\s*$/, '')).entry; return e?.fields?.Category ? e.fields.Category.replace(/\s*Feat$/, '') : 'not in database'; };
  const featOpts = (none) => [['', none], ...feats.map((n) => [n, `${n} (${catOf(n)})`])];
  const incOpts = (list) => list.map((o) => [key(o), incTxt(o)]);
  const bgE = () => (ans.background ? resolve(c, lib, 'background', ans.background).entry : null);
  const spE = () => (ans.species ? resolve(c, lib, 'species', ans.species).entry : null);
  const featEntry = (n) => (n ? resolve(c, lib, 'feat', n).entry || resolve(c, lib, 'feat', n.replace(/\s*\([^)]*\)\s*$/, '')).entry : null);
  const slotOpts = (s) => s.feat ? CC.featOptions(featEntry(s.feat)) : s.asi ? CC.asiOptions() : [];
  const used = () => new Set([ans.originFeat, ans.speciesFeat, ...ans.slots.map((x) => x.feat)].filter(Boolean));
  const others = () => feats.filter((n) => !used().has(n)).map((name) => ({ name, from: (ans.others.find((o) => o.name === name) || {}).from || 'dm' }));
  const baseLine = () => { const b = CC.baseAfter(c, ans), m = CC.baseMethod(b);
    return `<p class="cc-base"><b>Base scores at level 1:</b> ${ABILITIES.map((a) => `${a} ${b[a]}`).join(' · ')} <span class="pill sm ${m ? '' : 'warn-text'}">${m || 'rolled or set by hand'}</span></p>`; };
  // Level by level: each level that gave a feat choice is its own step, with only what that level allows.
  const asiFeat = lib.find('feat', 'Ability Score Improvement');
  for (const s of ans.slots) if (s.asi && !s.feat && asiFeat) { s.feat = asiFeat.name; s.asi = null; }
  const repeatable = (n) => L.featRepeatable(featEntry(n));
  const usedFor = (n, k) => { if (repeatable(n)) return ''; const same = (m) => m && L.featKey(m) === L.featKey(n);
    if (same(ans.originFeat)) return 'your background'; if (same(ans.speciesFeat)) return 'your species';
    const j = ans.slots.findIndex((x, jj) => jj !== k && same(x.feat)); return j < 0 ? '' : `${ans.slots[j].cls} ${ans.slots[j].classLevel}`; };
  const slotFits = (s, e) => s.only ? s.only.includes(e.name) : !s.categories.length || s.categories.includes(e.fields?.Category);
  const slotSelect = (s, k) => {
    const mine = [...new Set(feats)].filter((n) => { const e = featEntry(n); return e ? slotFits(s, e) : !s.only; });
    const db = dedupe(lib.all('feat')).filter((e) => slotFits(s, e) && !mine.some((n) => L.featKey(n) === L.featKey(e.name)));
    const order = [...new Set([...(s.categories || []), ...db.map((e) => e.fields?.Category || 'Other')])];
    const opt = (n, label) => { const u = usedFor(n, k); return `<option value="${esc(n)}" ${n === s.feat ? 'selected' : ''} ${u && n !== s.feat ? 'disabled' : ''}>${esc(label)}${u ? ` (used for ${esc(u)})` : ''}</option>`; };
    const groups = [mine.length ? `<optgroup label="On your sheet">${mine.map((n) => opt(n, n)).join('')}</optgroup>` : '',
      ...order.map((cat) => { const l = db.filter((e) => (e.fields?.Category || 'Other') === cat).sort((a, b) => (b.name === 'Ability Score Improvement') - (a.name === 'Ability Score Improvement') || a.name.localeCompare(b.name));
        return l.length ? `<optgroup label="${esc(cat.replace(/ Feat$/, ''))} feats">${l.map((e) => opt(e.name, e.name)).join('')}</optgroup>` : ''; })];
    return `<select data-cc="slot" data-k="${k}"><option value="" ${s.feat || s.asi ? '' : 'selected'}>Not recorded: leave as it is</option>${!asiFeat && !s.only && !/fighting style/i.test(s.title) ? `<option value="asi" ${s.asi ? 'selected' : ''}>Ability Score Improvement</option>` : ''}${groups.join('')}</select>`;
  };
  const steps = ['species', 'background', ...ans.slots.map((_, k) => 'slot:' + k), 'others', 'summary'];
  const intro = '<p class="small muted">Pre-filled from your character. Fix anything that’s wrong, then Next. Your ability scores stay as they are: the increases are taken off the base scores.</p>';
  let i = 0, again = false;
  // Opened from a level's page: straight to that level's feat step.
  if (startLevel != null) { const k = ans.slots.findIndex((x) => x.levelIndex === startLevel); if (k >= 0) i = steps.indexOf('slot:' + k); }
  for (;;) {
    again = false;
    const st = steps[i], btns = [...(i ? [{ label: '◀ Back', value: 'back' }] : [{ label: 'Cancel', value: null }]), st === 'summary' ? { label: '✓ Save', value: 'save', kind: 'primary' } : { label: 'Next ▶', value: 'next', kind: 'primary' }];
    // From a level's page: straight to the summary (every level is saved together, so it's shown before saving).
    if (startLevel != null && st !== 'summary') btns.splice(btns.length - 1, 0, { label: 'Review and save', value: 'review' });
    let html = '', title = `Creation check ${i + 1}/${steps.length}: `;
    if (st === 'species') {
      title += 'Species';
      html = `${intro}<label>Species ${sel('data-cc="species"', dedupe(lib.all('species')).map((e) => [e.name, e.name]).concat(ans.species && !lib.find('species', ans.species) ? [[ans.species, ans.species + ' (not in database)']] : []), ans.species)}</label>
        ${CC.speciesGivesFeat(spE()) ? `<label>Its Origin feat ${sel('data-cc="speciesFeat"', featOpts('Not on this character'), ans.speciesFeat || '')}</label>` : ''}
        <p class="small muted">Speed, senses and other traits come from the species’ entry in your database.</p>
        <details class="opt cc-ddb" ${ans.ddb ? 'open' : ''}><summary><b>From D&amp;D Beyond?</b> <span class="small muted">Paste ability score details</span></summary>
          <p class="small muted">On D&amp;D Beyond, open an ability score’s details (Base Score, Bonus and where each bonus came from), copy all of it and paste here. One ability or all six; you can paste more than one at a time. The sheet then uses those instead of guessing.</p>
          <textarea data-cc-ddbtext rows="5" placeholder="Dexterity 16 (+3) … Base Score 14 … Entertainer Ability Score Improvements (Entertainer) (+1) …">${esc(ans.ddbText || '')}</textarea>
          <p><button type="button" class="sm primary" data-cc-ddb>Use these</button></p>
          ${ans.ddb ? `<div class="banner small">${ddbLine(ans.ddb)}</div>` : ''}
          ${CC.ddbDiffers(c, ans).length ? `<label class="row cc-tot"><input type="checkbox" data-cc="ddbTotals" ${ans.ddbTotals ? 'checked' : ''}> Your sheet has ${CC.ddbDiffers(c, ans).map((a) => `${a} ${CC.totalsOf(c)[a]}`).join(', ')}; D&amp;D Beyond says ${CC.ddbDiffers(c, ans).map((a) => `${a} ${ans.ddb.total[a]}`).join(', ')}. Use D&amp;D Beyond’s.</label>` : ''}
        </details>`;
    } else if (st === 'background') {
      title += 'Background';
      const e = bgE(), abs = e ? B.backgroundAbilities(e) : [], bf = e ? CC.backgroundFeat(e) : '';
      html = `<label>Background ${sel('data-cc="background"', [['', 'Choose…'], ...dedupe(lib.all('background')).map((x) => [x.name, x.name])], ans.background)}</label>
        ${e ? `<p class="small muted">${esc(e.name)} gives: ability increases to ${abs.map((a) => ABILITY_NAMES[a]).join(', ')} · ${esc(bf || 'an Origin feat')} · ${esc(CC.backgroundSkills(e).join(', ') || 'two skills')} · ${esc(e.fields?.['Tool Proficiencies'] || 'a tool')}</p>
          <label>Its ability increases ${sel('data-cc="bgInc"', incOpts(CC.bgOptions(abs)), key(ans.bgInc))}</label>
          <label>Its Origin feat${bf ? ` (${esc(bf)})` : ''} ${sel('data-cc="originFeat"', featOpts('Not on this character'), ans.originFeat || '')}</label>` : '<p class="small muted">No background yet: choose the one your character took.</p>'}
        ${baseLine()}`;
    } else if (st.startsWith('slot:')) {
      const k = +st.slice(5), s = ans.slots[k], e = featEntry(s.feat), io = slotOpts(s);
      title += `${s.cls} ${s.classLevel}: ${s.title}`;
      const allows = s.only ? `${esc(s.feature)} names its options: ${s.only.map(esc).join(' or ')}.` : `Allowed: ${(s.categories || []).map((x) => esc(x.replace(/ Feat$/, ''))).join(' or ')} feats${asiFeat && (s.categories || []).includes('General Feat') ? ', including Ability Score Improvement' : ''}.`;
      html = `<p class="small muted">Level ${s.levelIndex + 1} (${esc(s.cls)} ${s.classLevel}) gave a choice. ${allows} Feats already on your sheet are listed first.</p>
        <label>Chosen ${slotSelect(s, k)}</label>
        ${io.length ? `<label>Its ability increase ${sel(`data-cc="slotInc" data-k="${k}"`, incOpts(io), key(s.inc))}</label>` : ''}
        ${s.feat && !feats.includes(s.feat) ? `<p class="banner small">${esc(s.feat)} isn’t on your sheet yet: saving adds it${e && L.featChoicesAs(e, s.feat).length ? ', and its own choices go to Choices to make' : ''}.</p>` : ''}
        ${e ? `<details class="opt"><summary>About ${esc(e.name)}</summary>${e.fields?.Prerequisite ? `<p class="small muted">Prerequisite: ${esc(e.fields.Prerequisite)}</p>` : ''}<div class="txt rt">${renderDesc(featText(e))}</div></details>` : ''}
        ${io.length ? '<p><button type="button" class="sm" data-cc-guess>Guess the increases again</button></p>' : ''}${baseLine()}`;
    } else if (st === 'others') {
      title += 'Other feats';
      ans.others = others();
      html = ans.others.length ? `<p class="small muted">Feats not from your background, species or a level. Where did each come from?</p>${ans.others.map((o, k) => `<label class="cc-oth">${esc(o.name)} <span class="small muted">(${esc(catOf(o.name))})</span> ${sel(`data-cc="other" data-k="${k}"`, [['dm', 'Your DM'], ['item', 'An item'], ['other', 'Other']], o.from)}</label>`).join('')}` : '<p class="muted">Every feat has a place. Nothing to do here.</p>';
    } else {
      title += 'Check and save';
      ans.others = others();
      const dup = (() => { const seen = new Set(), d = []; for (const n of [ans.originFeat, ans.speciesFeat, ...ans.slots.map((x) => x.feat)].filter(Boolean)) { if (seen.has(n) && !repeatable(n)) d.push(n); seen.add(n); } return d; })();
      const b = CC.baseAfter(c, ans), low = ABILITIES.filter((a) => b[a] < 3);
      const off = ans.ddb ? ans.ddb.abilities.filter((a) => ans.ddb.base[a] != null && b[a] !== ans.ddb.base[a]) : [];
      html = `<ul class="cc-sum">${CC.creationSummary(c, ans).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${baseLine()}
        ${dup.length ? `<p class="banner small warn-text">Used twice: ${esc(dup.join(', '))}. Go back and pick another for one of them.</p>` : ''}
        ${low.length ? `<p class="banner small warn-text">${low.join(', ')} would start below 3: too many increases on it.</p>` : ''}
        ${off.length ? `<p class="banner small warn-text">Not what D&amp;D Beyond says for ${off.map((a) => `${a} (base ${ans.ddb.base[a]}, here ${b[a]})`).join(', ')}. Check the increases, or your scores on the sheet.</p>` : ans.ddb ? '<p class="small">✓ Matches D&amp;D Beyond for the abilities you pasted.</p>' : ''}
        <p class="small muted">Saving keeps your scores, feats and proficiencies; it records where each came from, so changing background or species later takes off the right things. History keeps the sheet as it was before.</p>`;
      btns[1].disabled = !!(dup.length || low.length);
    }
    const v = await ask(title, `<div class="cc">${html}</div>`, btns, { onOpen: (body) => {
      body.addEventListener('change', (ev) => {
        const el = ev.target.closest('[data-cc]'); if (!el) return;
        const k = +el.dataset.k, val = el.value, find = (list) => list.find((o) => key(o) === val) || [];
        const kind = el.dataset.cc;
        if (kind === 'ddbTotals') { ans = CC.withGuessedIncreases(c, lib, { ...ans, ddbTotals: el.checked }); redraw(); return; }
        if (kind === 'species') ans.species = val;
        else if (kind === 'speciesFeat') ans.speciesFeat = val || null;
        else if (kind === 'background') { ans = CC.withGuessedIncreases(c, lib, { ...ans, background: val }); const bf = bgE() ? CC.backgroundFeat(bgE()) : ''; const m = feats.find((n) => bf && L.featKey(n) === L.featKey(bf)); if (m) ans.originFeat = m; redraw(); return; }
        else if (kind === 'bgInc') ans.bgInc = find(CC.bgOptions(bgE() ? B.backgroundAbilities(bgE()) : []));
        else if (kind === 'originFeat') ans.originFeat = val || null;
        else if (kind === 'slot') {
          // Only this level changes: its increase stays if the new choice allows it, else this one is guessed. The
          // background's and other levels' increases stay as they are.
          const s = ans.slots[k]; s.feat = val && val !== 'asi' ? val : null; s.asi = val === 'asi' ? [] : null;
          const io = slotOpts(s);
          if (!io.some((o) => key(o) === key(s.inc))) { s.inc = io[0] || []; if (io.length) s.inc = CC.withGuessedIncreases(c, lib, ans).slots[k].inc || io[0]; }
          redraw(); return;
        }
        else if (kind === 'slotInc') ans.slots[k].inc = find(slotOpts(ans.slots[k]));
        else if (kind === 'other') ans.others[k].from = val;
        const bl = body.querySelector('.cc-base'); if (bl) bl.outerHTML = baseLine();
      });
      body.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-cc-guess]')) { ans = CC.withGuessedIncreases(c, lib, ans); redraw(); return; }
        if (ev.target.closest('[data-cc-ddb]')) {
          const text = body.querySelector('[data-cc-ddbtext]')?.value || '';
          const parsed = CC.parseDdbAbilities(text);
          if (!Object.keys(parsed).length) { dlgWarn('Nothing read: copy the whole details box for an ability, from its name down to Base Score and the bonuses.'); return; }
          const prev = ans.ddb;
          const all = { ...(prev?.parsed || {}), ...parsed };
          const facts = CC.ddbFacts(all, { background: ans.background, feats, backgrounds: lib.all('background').map((e) => e.name) });
          facts.parsed = all;
          if (facts.background && !ans.background) { ans.background = facts.background; const bf = bgE() ? CC.backgroundFeat(bgE()) : ''; const m = feats.find((n) => bf && L.featKey(n) === L.featKey(bf)); if (m) ans.originFeat = m; }
          // A feat D&D Beyond says gave an increase, not yet at a level: put it in the first free level that allows it.
          for (const n of Object.keys(facts.feat)) if (n !== ans.originFeat && n !== ans.speciesFeat && !ans.slots.some((x) => x.feat === n)) { const free = ans.slots.find((x) => !x.feat && !/fighting style/i.test(x.title)); if (free) { free.feat = n; free.asi = null; } }
          ans = CC.withGuessedIncreases(c, lib, { ...ans, ddb: facts, ddbText: '' });
          redraw();
        }
      });
      // A choice that changes the rest of the step (background, a level's feat) draws the step again.
      const redraw = () => { again = true; body.closest('dialog')?.close(); };
    } });
    if (again) continue;
    if (v === null || v === undefined) return;
    if (v === 'back') { i = Math.max(0, i - 1); continue; }
    if (v === 'next') { i += 1; continue; }
    if (v === 'review') { i = steps.length - 1; continue; }
    if (v === 'save') break;
  }
  await apply({ character: CC.applyCreationCheck(CL(), lib, ans) }, { snapshot: 'Before the creation check' });
  toast('Creation check saved: feats and increases now say where they came from', '', 5000);
}
/** Change species or background after creation: what the old one gave goes, then the new one and its choices
    (its Origin feat, skills, tool, lineage…), as at creation. Cancelling at any point before the new one is picked changes nothing. */
async function changeOriginDialog(kind) {
  const c = CL(), old = c[kind], word = kind === 'species' ? 'species' : 'background';
  if (c.locked && !(await unlockFirst())) return;
  const o = (c.origins || {})[kind] || {};
  const feats = (c.feats || []).filter((f) => f.origin === kind).map((f) => f.name);
  const incs = (c.abilities?.bonuses || []).filter((b) => b.origin === kind).map((b) => `${b.ab} +${b.value}`);
  const spells = (c.spells || []).filter((x) => x.origin === kind).map((x) => x.name);
  const gives = [incs.length ? `ability increases (${incs.join(', ')})` : '', feats.length ? `${feats.join(', ')} (and the spells, uses and choices it gave)` : '',
    (o.skills || []).length ? `skills: ${o.skills.join(', ')}` : '', (o.tools || []).length ? `tools: ${o.tools.join(', ')}` : '', (o.languages || []).length ? `languages: ${o.languages.join(', ')}` : '',
    spells.length ? `spells: ${spells.join(', ')}` : '', (c.trackers || []).some((t) => t.origin === kind) ? 'its uses (trackers)' : ''].filter(Boolean);
  const gear = kind === 'background' && ((c.inventory || []).some((x) => x.origin === 'background') || o.gp);
  const v = await ask(old ? `Change ${word}: ${old}` : `Choose a ${word}`, `${old ? `<p>What ${esc(old)} gave goes:</p>${gives.length ? `<ul class="small">${gives.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}
    ${gives.length ? '' : `<p class="banner small">This character came from an import, so the sheet can’t tell what ${esc(old)} gave. Those stay. Best first: <b>Menu → Set up level by level → Origin → Check creation choices</b>, which records where each came from; then a change takes off the right things.</p>`}` : ''}
    <p>${old ? `Then choose the new ${word}` : `Choose one`} and what it asks for${kind === 'background' ? ' (ability increases, its Origin feat, skills and a tool)' : ' (lineage, size, an Origin feat if it gives one…)'}.</p>
    ${gear ? '<label class="row"><input type="checkbox" id="ocGear"> Also take away the starting equipment and gold it gave</label>' : ''}
    <p class="small muted">Your DM’s call: the 2024 rules don’t cover changing these after creation. History keeps the sheet as it was before.</p>`,
  [{ label: 'Cancel', value: null }, { label: 'Choose', value: 'go', kind: 'primary' }]);
  if (v !== 'go') return;
  const keepGear = !!gear && !$('#ocGear')?.checked;
  if (keepGear) {
    // Keep the gear: it stops being "from the background", so the change leaves it alone, and no new starting equipment is asked for.
    const next = JSON.parse(JSON.stringify(CL()));
    next.inventory = (next.inventory || []).map((x) => { if (x.origin !== 'background') return x; const y = { ...x }; delete y.origin; return y; });
    if (next.origins?.background) delete next.origins.background.gp;
    await apply({ character: next });
  }
  const before = CL()[kind];
  const run = kind === 'species' ? chooseSpeciesDialog : chooseBackgroundDialog;
  const r = await run({ title: `New ${word}` }, '', [{ label: 'Cancel', value: 'later' }]);
  if (r !== 'done') { toast(`${cap1(word)} not changed`); return; }
  // The new one's choices, straight away; "Later" leaves them with your other choices.
  if (keepGear) { const n = JSON.parse(JSON.stringify(CL())); n.pending = (n.pending || []).filter((p) => !(p.origin === 'background' && p.kind === 'equipment')); await apply({ character: n }); }
  toast(`${cap1(word)}: ${before} → ${CL()[kind]}`, '', 4000);
  for (const p of (CL().pending || []).filter((x) => x.origin === kind)) { const res = await resolvePending(p.id); if (res === 'stop') break; }
}
async function chooseBackgroundDialog(p, about, later) {
  const lib = LB();
  let e = await pickEntryDialog(p.title, `<p class="small muted">Your background gives ability score increases, an Origin feat, two skills and a tool.</p><p><button type="button" data-custom>✎ Make a custom background</button> <span class="small muted">with your DM's agreement</span></p>`,
    dedupe(lib.all('background').filter(allowed)), (x) => fieldsHtml(x, ['Ability Scores', 'Feat', 'Skill Proficiencies', 'Tool Proficiencies', 'Equipment']) + (x.text ? `<div class="txt rt">${renderDesc(x.text)}</div>` : ''), 'Choose', later);
  let custom = null;
  if (e === 'custom') { custom = await customBackgroundDialog(); if (!custom) return chooseBackgroundDialog(p, about, later); e = custom; }
  if (typeof e === 'string') return e;
  const abs = B.backgroundAbilities(e);
  let inc = [];
  if (abs.length) {
    const sel = (id, def) => `<select id="${id}">${abs.map((ab) => `<option value="${ab}" ${ab === def ? 'selected' : ''}>${ABILITY_NAMES[ab]}</option>`).join('')}</select>`;
    const v = await ask(`${e.name}: ability scores`, `<p>Increase these: ${abs.map((a) => ABILITY_NAMES[a]).join(', ')}.</p>
      <label class="row"><input type="radio" name="bgm" value="21" checked> +2 to ${sel('bgA', abs[0])} and +1 to ${sel('bgB', abs[1])}</label>
      <label class="row"><input type="radio" name="bgm" value="111"> +1 to all three</label><p class="small muted">No score can go above 20.</p>`,
    [{ label: 'Cancel', value: null }, { label: 'Done', value: true, kind: 'primary' }]);
    if (!v) return 'later';
    if (document.querySelector('input[name="bgm"]:checked')?.value === '111') inc = abs.map((ab) => ({ ab, value: 1 }));
    else {
      const a = $('#bgA').value, b = $('#bgB').value;
      inc = a === b ? [{ ab: a, value: 2 }, { ab: abs.find((x) => x !== a), value: 1 }] : [{ ab: a, value: 2 }, { ab: b, value: 1 }];
    }
  }
  const r = B.chooseBackground(CL(), lib, e.name, inc, custom);
  await apply({ character: r.character, events: [] }, { snapshot: `Before choosing ${e.name}` });
  toast(`${e.name}: ${inc.map((x) => `${x.ab} +${x.value}`).join(', ')}${r.feat ? ` · ${r.feat}` : ''}`, '', 5000);
  return 'done';
}

/* A custom background, as every 2024 background is made: three ability scores, an Origin feat, two skills,
   a tool, 50 GP. Nothing in the database describes making one, so it's marked as needing the DM's say-so. */
async function customBackgroundDialog() {
  const lib = LB();
  const feats = dedupe(lib.all('feat').filter(allowed).filter((x) => /origin/i.test(x.fields?.Category || '')));
  const tools = toolGroups('').flatMap(([, l]) => l).sort();
  const v = await ask('Custom background', `<p class="small">The 2024 backgrounds all follow one pattern; build yours the same way. <b>Check with your DM first</b>: your database has no rule for custom backgrounds.</p>
    <label>Name <input id="cbName" placeholder="For example: Ship's Cook"></label>
    <p><b>Ability scores</b> <span class="small muted">(pick 3; you then increase them +2/+1 or +1/+1/+1)</span></p><div class="choice cols">${ABILITIES.map((a) => `<label class="row"><input type="checkbox" data-cb-ab="${a}"> ${ABILITY_NAMES[a]}</label>`).join('')}</div>
    <label>Origin feat <select id="cbFeat">${feats.map((f) => `<option>${esc(f.name)}</option>`).join('')}</select></label>
    <p><b>Skills</b> <span class="small muted">(pick 2)</span></p><div class="choice cols">${Object.keys(SKILLS).sort().map((n) => `<label class="row"><input type="checkbox" data-cb-sk="${esc(n)}"> ${esc(n)}</label>`).join('')}</div>
    <label>Tool <select id="cbTool"><option value="">None</option>${tools.map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>
    <label>Story <span class="small muted">(optional)</span><textarea id="cbText" rows="3"></textarea></label>
    <p class="small muted">Equipment: 50 GP to spend, as every background's option B.</p>`,
  [{ label: 'Back', value: null }, { label: 'Use this background', value: 'ok', kind: 'primary' }], {
    onOpen: (b) => b.addEventListener('change', () => {
      const lim = (sel, n) => { const xs = [...b.querySelectorAll(sel)]; const k = xs.filter((x) => x.checked).length; xs.forEach((x) => { x.disabled = !x.checked && k >= n; }); };
      lim('[data-cb-ab]', 3); lim('[data-cb-sk]', 2);
    }),
  });
  if (v !== 'ok') return null;
  const abilities = [...document.querySelectorAll('[data-cb-ab]:checked')].map((x) => x.dataset.cbAb);
  const skills = [...document.querySelectorAll('[data-cb-sk]:checked')].map((x) => x.dataset.cbSk);
  const name = $('#cbName').value.trim() || 'Custom background';
  if (abilities.length !== 3 || skills.length !== 2) { await ask('Not finished', `<p>Pick exactly 3 ability scores and 2 skills (you picked ${abilities.length} and ${skills.length}).</p>`); return customBackgroundDialog(); }
  return B.customBackground({ name, abilities, feat: $('#cbFeat').value, skills, tool: $('#cbTool').value, text: $('#cbText').value.trim() });
}
async function chooseSpeciesDialog(p, about, later) {
  const lib = LB();
  const e = await pickEntryDialog(p.title, '', dedupe(lib.all('species').filter(allowed)),
    (x) => fieldsHtml(x, ['Creature Type', 'Size', 'Speed']) + `<ul class="small">${B.speciesTraits(x).map((t) => `<li><b>${esc(t.name)}.</b> ${esc(t.text.split('\n')[0])}</li>`).join('')}</ul>`, 'Choose', later);
  if (typeof e === 'string') return e;
  const r = B.chooseSpecies(CL(), lib, e.name);
  await apply({ character: r.character, events: [] }, { snapshot: `Before choosing ${e.name}` });
  return 'done';
}

/** Ability scores: standard array, point buy, rolling or typing them in. p is null when editing from Stats. */
async function abilitiesDialog(p) {
  const c = CL();
  let method = p ? 'standard' : (c.abilities?.method && c.abilities.method !== 'standard' && c.abilities.method !== 'roll' ? c.abilities.method : 'manual');
  const cur = { ...(c.abilities?.base || {}) };
  let rolled = c.abilities?.rolledSets?.length ? c.abilities.rolledSets : null;
  let assign = {};   // standard / roll: ability -> index into the value list
  let pb = c.abilities?.method === 'pointbuy' && B.pointsSpent(cur) !== null ? { ...cur } : Object.fromEntries(ABILITIES.map((a) => [a, 8]));
  let manual = Object.fromEntries(ABILITIES.map((a) => [a, +cur[a] || 10]));
  const values = () => (method === 'standard' ? B.STANDARD_ARRAY : (rolled || []).map((x) => x.total));
  const base = () => {
    if (method === 'pointbuy') return pb;
    if (method === 'manual') return manual;
    const vals = values();
    return Object.fromEntries(ABILITIES.map((a) => [a, assign[a] !== undefined ? vals[assign[a]] : null]));
  };
  const methods = [['standard', 'Standard array'], ['pointbuy', 'Point buy'], ['roll', 'Roll 4d6'], ['manual', 'Type them in']];
  const body = () => {
    const b = base();
    const head = `<div class="seg">${methods.map(([k, l]) => `<button type="button" data-meth="${k}" aria-pressed="${method === k}">${l}</button>`).join('')}</div>`;
    let rows = '', note = '';
    if (method === 'standard' || method === 'roll') {
      const vals = values(), used = new Set(Object.values(assign));
      if (method === 'roll') note = rolled ? `<p class="small">Rolled: ${rolled.map((x) => `<b>${x.total}</b> <span class="muted">(${x.dice.map((d, i) => i === x.dropped ? `<s>${d}</s>` : d).join(' ')})</span>`).join(' · ')}</p>` : '<p><button type="button" class="primary" data-roll6>Roll six times</button></p>';
      else note = '<p class="small muted">Give each of 15, 14, 13, 12, 10 and 8 to one ability.</p>';
      if (vals.length) rows = ABILITIES.map((a) => `<label class="row"><span style="width:110px">${ABILITY_NAMES[a]}</span><select data-as="${a}"><option value="">–</option>${vals.map((v, i) => `<option value="${i}" ${assign[a] === i ? 'selected' : ''} ${used.has(i) && assign[a] !== i ? 'disabled' : ''}>${v}</option>`).join('')}</select>${fin(a, b)}</label>`).join('');
    } else if (method === 'pointbuy') {
      const spent = B.pointsSpent(pb);
      note = `<p>Points left: <b class="num">${B.POINT_BUDGET - spent}</b> of ${B.POINT_BUDGET} <span class="small muted">(8 to 15; 14 costs 7, 15 costs 9)</span></p>`;
      rows = ABILITIES.map((a) => `<div class="row"><span style="width:110px">${ABILITY_NAMES[a]}</span><button type="button" data-pb="${a}" data-d="-1" ${pb[a] <= 8 ? 'disabled' : ''} aria-label="Lower">−</button><b class="num" style="width:28px;text-align:center">${pb[a]}</b><button type="button" data-pb="${a}" data-d="1" ${pb[a] >= 15 || B.POINT_COST[pb[a] + 1] - B.POINT_COST[pb[a]] > B.POINT_BUDGET - spent ? 'disabled' : ''} aria-label="Raise">+</button>${fin(a, b)}</div>`).join('');
    } else {
      rows = ABILITIES.map((a) => `<label class="row"><span style="width:110px">${ABILITY_NAMES[a]}</span><input type="number" data-man="${a}" value="${manual[a]}" min="1" max="30" style="width:70px">${fin(a, b)}</label>`).join('');
    }
    return `${head}${note}${rows}<p class="small muted">Final scores include your background${bonusOf(c, 'STR') || ABILITIES.some((a) => bonusOf(c, a)) ? '' : ' (not chosen yet)'} and feat increases.</p>`;
  };
  const fin = (a, b) => { const v = b[a]; if (v === null || v === undefined) return ''; const t = v + bonusOf(c, a); return `<span class="muted small" style="margin-left:auto">→ <b class="num">${t}</b> (${sign(abilityMod(t))})</span>`; };
  const redraw = () => { $('#dlgBody').innerHTML = body(); };
  const v = await ask(p ? p.title : 'Ability scores', body(), [...(p && state.flowCanBack ? [{ label: '◀ Back', value: 'back' }] : []), { label: p ? (state.flowCanBack !== undefined && state.inFlow ? 'Skip' : 'Later') : 'Cancel', value: null }, { label: doneLabel(), value: 'ok', kind: 'primary' }], {
    onBody: (ev) => {
      const m = ev.target.closest('[data-meth]'); if (m) { method = m.dataset.meth; assign = {}; redraw(); return; }
      if (ev.target.closest('[data-roll6]')) { rolled = Array.from({ length: 6 }, () => B.roll4d6(rollDie)); assign = {}; redraw(); return; }
      const q = ev.target.closest('[data-pb]'); if (q) { pb[q.dataset.pb] += +q.dataset.d; redraw(); }
    },
    onOpen: (bodyEl) => bodyEl.addEventListener('change', (ev) => {
      const s = ev.target.closest('[data-as]'); if (s) { if (s.value === '') delete assign[s.dataset.as]; else assign[s.dataset.as] = +s.value; redraw(); }
      const n = ev.target.closest('[data-man]'); if (n) { manual[n.dataset.man] = Math.max(1, Math.min(30, +n.value || 10)); redraw(); }
    }),
  });
  if (v !== 'ok') return v === 'back' ? 'back' : 'later';
  const b = base();
  if (ABILITIES.some((a) => b[a] === null || b[a] === undefined)) { await ask('Not finished', '<p>Give every ability a score first.</p>'); return abilitiesDialog(p); }
  await apply({ character: B.setAbilities(CL(), method, b, method === 'roll' ? rolled : null).character, events: [] }, { snapshot: 'Before changing ability scores' });
  return 'done';
}

async function languagesDialog(p, about, later) {
  const have = new Set((CL().proficiencies.languages || []).map(fold));
  const box = (n) => `<label class="row"><input type="checkbox" data-lang="${esc(n)}" ${have.has(fold(n)) ? 'checked disabled' : ''}> ${esc(n)}</label>`;
  const picked = () => [...document.querySelectorAll('#dlgBody [data-lang]:checked:not([disabled])')].map((x) => x.dataset.lang);
  const others = () => String($('#lgOther')?.value || '').split(/,|\n/).map((x) => x.trim()).filter(Boolean);
  const v = await ask(p.title, `${p.feature ? about : ''}<p>${p.feature ? `Choose ${p.count}.` : `You know Common and ${p.count} more.`} Standard languages:</p><div class="choice cols">${[...B.STANDARD_LANGUAGES].sort().map(box).join('')}</div>
    <details><summary>Rare languages (with your DM’s say-so)</summary><div class="choice cols">${[...B.RARE_LANGUAGES].sort().map(box).join('')}</div></details>
    <label class="small">Other<input id="lgOther" placeholder="For example a language from your setting"></label>`, [...later, { label: doneLabel(), value: 'ok', kind: 'primary' }], {
    onOpen: (body) => { const upd = () => { const n = picked().length + others().length; body.querySelectorAll('[data-lang]:not([data-had])').forEach((x) => { if (!have.has(fold(x.dataset.lang))) x.disabled = !x.checked && n >= p.count; }); }; body.addEventListener('change', upd); body.addEventListener('input', upd); },
  });
  if (v !== 'ok') return v || 'later';
  let next = B.chooseLanguages(CL(), [...picked(), ...others()]).character;
  if (p.id && (next.pending || []).some((x) => x.id === p.id)) next = L.completePending(next, p.id).character;
  await apply({ character: next, events: [] });
  return 'done';
}

/** A choice in a feature that the sheet couldn't read for certain: the player checks it and records it by hand. */
async function confirmDialog(p, about, later) {
  const where = /spell|cantrip|arcanum/i.test((p.sentences || []).join(' ')) ? 'Add spells on the Spells page (+ Add spell).'
    : /language/i.test((p.sentences || []).join(' ')) ? 'Add languages in Senses and proficiencies (✎ Edit).'
    : /skill|proficien|expertise/i.test((p.sentences || []).join(' ')) ? 'Set skills in Senses and proficiencies (✎ Edit), or tap a skill’s circle.'
    : 'If it changes your numbers, note it on the feature or add a mode.';
  const key = RU.flagKey(p), had = state.rulings?.flags?.[key] || null;
  // DM mode: decide once for every player. It goes out with the library when it's published.
  const dm = state.dm ? `<details class="dm-rule"${had ? ' open' : ''}><summary><b>DM: decide this for every player</b>${had ? ' <span class="pill sm">Decided</span>' : ''}</summary>
    <label>It is <select id="ruAs">${RU.RULING_KINDS.map(([k, l]) => `<option value="${k}" ${(had?.as || 'note') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <div class="row wrap" id="ruQ"><label>How many <input id="ruN" type="number" min="1" max="6" value="${esc(had?.count || 1)}" style="width:64px"></label>
      <label class="grow" data-ru="skills expertise">From (empty: any) <input id="ruFrom" value="${esc((had?.from || []).join(', '))}" placeholder="e.g. Arcana, History"></label>
      <label class="grow" data-ru="tools">What <input id="ruWhat" value="${esc(had?.what || '')}" placeholder="e.g. Artisan’s Tools"></label>
      <label data-ru="spells">Level <input id="ruLv" value="${esc(had?.level ?? '')}" placeholder="0 = cantrip" style="width:90px"></label>
      <label class="grow" data-ru="spells">Spell lists <input id="ruLists" value="${esc((had?.lists || []).join(', '))}" placeholder="e.g. Wizard"></label></div>
    <label>Note to players <input id="ruNote" value="${esc(had?.note || '')}" placeholder="e.g. Pick any standard language"></label>
    <p class="small muted">Saved with your rulings and sent to every player with the library (Menu → Publish library to GitHub). Your database isn’t changed.</p>
    <div class="row wrap"><button type="button" class="primary sm" data-ru-save>Save for every player</button>${had ? '<button type="button" class="sm danger" data-ru-del>Remove this ruling</button>' : ''}</div></details>` : '';
  const html = `<p>This looks like a choice you make when you gain <b>${esc(p.feature)}</b>, but the sheet can’t read it for certain, so it doesn’t ask or apply anything for it:</p>
    <ul class="changes small">${(p.sentences || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <p class="small">If it is a choice, make it and record it yourself. ${esc(where)} If it isn’t (it’s chosen each time you use it, for example), just tap Checked.</p>${about}${dm}`;
  const show = (body) => { const as = body.querySelector('#ruAs')?.value; if (!as) return; body.querySelector('#ruQ').hidden = ['none', 'note'].includes(as); body.querySelectorAll('[data-ru]').forEach((x) => { x.hidden = !x.dataset.ru.split(' ').includes(as); }); };
  const v = await ask(p.title, html, [...later, { label: 'Checked', value: 'ok', kind: 'primary' }], {
    onOpen: (body) => { show(body); body.addEventListener('change', (e) => { if (e.target.id === 'ruAs') show(body); }); },
    onBody: (ev, finish) => {
      if (ev.target.closest('[data-ru-del]')) finish('ruDel');
      if (!ev.target.closest('[data-ru-save]')) return;
      const val = (id) => String(document.getElementById(id)?.value || '').trim(), list = (id) => val(id).split(/,\s*/).map((x) => x.trim()).filter(Boolean);
      const as = val('ruAs');
      const r = { as, at: new Date().toISOString(), ...(val('ruNote') ? { note: val('ruNote') } : {}), ...(['none', 'note'].includes(as) ? {} : { count: Math.max(1, +val('ruN') || 1) }),
        ...(as === 'skills' || as === 'expertise' ? { from: list('ruFrom').map((x) => Object.keys(SKILLS).find((k) => fold(k) === fold(x)) || x) } : {}),
        ...(as === 'tools' ? { what: val('ruWhat') || 'Tools' } : {}), ...(as === 'spells' ? { level: val('ruLv') === '' ? null : +val('ruLv'), lists: list('ruLists') } : {}) };
      state.ruleNew = r; finish('ruSave');
    },
  });
  if (v === 'ruSave' || v === 'ruDel') {
    const flags = { ...(state.rulings.flags || {}) };
    if (v === 'ruSave') flags[key] = state.ruleNew; else delete flags[key];
    state.rulings = { ...state.rulings, flags }; await Store.setMeta('rulings', state.rulings);
    if (v === 'ruDel') { const back = { ...p }; delete back.dmNote; await apply({ character: { ...CL(), pending: CL().pending.map((x) => (x.id === p.id ? back : x)) } }); }
    else render();
    await offerPublishRulings(v === 'ruSave' ? 'Ruling saved for every player.' : 'Ruling removed.');
    return 'later';
  }
  if (v !== 'ok') return v || 'later';
  await apply({ character: L.completePending(CL(), p.id).character });
  return 'done';
}
/** Every book in the library with its tag. In DM mode, a friendly tag can be typed for any book: kept with the
    rulings and sent to every player with the library. The database itself isn't changed. */
async function bookTagsDialog() {
  const lib = LB(); if (!lib) return;
  const books = new Map();
  for (const e of lib.all()) { if (!e.source) continue; const k = RU.sourceKey(e.source); const b = books.get(k) || { name: e.source, n: 0, kinds: new Set() }; b.n++; b.kinds.add(e.type); books.set(k, b); }
  const list = [...books.entries()].sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name));
  const tags = state.rulings.tags || {};
  const v = await ask('Books and their tags', `<p class="small muted">The short tag beside each spell, item and feat says which book it’s from.${state.dm ? ' Type a friendlier tag for any book (leave it empty for the usual one). Saved with your rulings: players get it with the library next time you publish it (Menu → Publish library to GitHub). Your database isn’t changed.' : ' Your DM can set friendlier tags.'}</p>
    <div class="bt-list">${list.map(([k, b]) => `<div class="bt-row"><span class="bt-name">${esc(b.name)} <small class="muted">${b.n} entr${b.n === 1 ? 'y' : 'ies'}</small></span>${state.dm
      ? `<input class="bt-in" data-bt="${esc(k)}" value="${esc(tags[k] || '')}" placeholder="${esc(defaultShortSource(b.name))}" maxlength="16" aria-label="Tag for ${esc(b.name)}">`
      : `<span class="srctag">${esc(shortSource(b.name))}</span>`}</div>`).join('')}</div>`,
  state.dm ? [{ label: 'Cancel', value: null }, { label: 'Save', value: 'ok', kind: 'primary' }] : [{ label: 'Close', value: null }]);
  if (v !== 'ok') return;
  const next = {};
  document.querySelectorAll('#dlgBody [data-bt]').forEach((i) => { const t = i.value.trim(); if (t) next[i.dataset.bt] = t.slice(0, 16); });
  state.rulings = { ...state.rulings, tags: next }; await Store.setMeta('rulings', state.rulings); setSourceTags(next); render();
  toast(`${Object.keys(next).length} friendly tag${Object.keys(next).length === 1 ? '' : 's'} saved. Publish the library to send them to players.`, '', 5000);
}

/** DM: the rulings every player's sheet follows (choices decided, modes shared), to look over and take back. */
async function rulingsDialog() {
  for (;;) {
    const f = Object.entries(state.rulings.flags || {}), m = Object.entries(state.rulings.modes || {});
    const AS = Object.fromEntries(RU.RULING_KINDS);
    const row = (kind, k, title, sub) => `<div class="row ru-row"><span class="grow"><b>${esc(title)}</b><br><span class="small muted">${esc(sub)}</span></span><button type="button" class="sm danger" data-ru-rm="${kind}" data-k="${esc(k)}">Remove</button></div>`;
    const v = await ask('Rulings for every player', `<p class="small muted">Decided in DM mode: in a “check your choice” item, or a mode’s ✎ (Share this mode with every player). They go out with the library when you publish it; your database isn’t changed.</p>
      <h4>Choices</h4>${f.length ? f.map(([k, r]) => row('flag', k, k.split('|')[0].replace(/\b\w/g, (x) => x.toUpperCase()), `${AS[r.as] || r.as}${r.count ? ` · ${r.count}` : ''}${r.note ? ` · “${r.note}”` : ''}`)).join('') : '<p class="small muted">None yet.</p>'}
      <h4>Modes</h4>${m.length ? m.map(([k, x]) => row('mode', k, x?.label || k, A.modeNowText ? (A.modeNowText(x, {}, { mods: D?.mods || {}, pb: D?.pb || 2 }) || x?.notes || '') : '')).join('') : '<p class="small muted">None yet.</p>'}`,
      [{ label: 'Close', value: null }, { label: 'Publish library now', value: 'pub', kind: 'primary' }], { onBody: (ev, finish) => { const b = ev.target.closest('[data-ru-rm]'); if (b) finish({ rm: b.dataset.ruRm, k: b.dataset.k }); } });
    if (v === 'pub') return publishSharedLibrary();
    if (!v?.rm) return;
    const next = { flags: { ...state.rulings.flags }, modes: { ...state.rulings.modes }, tags: { ...(state.rulings.tags || {}) } };
    if (v.rm === 'flag') delete next.flags[v.k]; else delete next.modes[v.k];
    state.rulings = next; await Store.setMeta('rulings', next); A.setSharedModes(next.modes); setSourceTags(state.rulings.tags); render();
  }
}
/** After the DM changes a ruling: it reaches players with the library. Publish now, if GitHub is set up. */
async function offerPublishRulings(what) {
  if (!state.sync?.token) { toast(`${what} It reaches players the next time you publish the library (needs GitHub sync).`, '', 6000); return; }
  if (await ask('Send to players?', `<p>${esc(what)} Players get it with the library. Publish the library to GitHub now?</p><p class="small muted">You can also do it later: Menu → Publish library to GitHub.</p>`, [{ label: 'Later', value: false }, { label: 'Publish now', value: true, kind: 'primary' }])) await publishSharedLibrary();
}
async function chooseToolsDialog(p, about, later, g = [p]) {
  // Tools whose source is recorded can't be picked again; an imported character's own (no record) can be ticked as this pick.
  const tsrc = SRC.proficiencySources(CL()).tools;
  const traced = (n) => { const k = Object.keys(tsrc).find((x) => fold(x) === fold(n)); return (tsrc[k] || []).some((y) => !y.loose); };
  const untraced = new Set((CL().proficiencies?.tools || []).filter((x) => !traced(x)).map((x) => fold(x)));
  const have = new Set((CL().proficiencies?.tools || []).filter((x) => traced(x)).map((x) => fold(x)));
  // The character's own unrecorded tools that aren't in the lists (a Clarinet): offered too, if they could be this kind.
  const known = new Set(toolGroups('').filter(([gn]) => !/instrument/i.test(gn)).flatMap(([, l]) => l).map(fold));
  const own = (CL().proficiencies?.tools || []).filter((x) => untraced.has(fold(x)) && (!/instrument/i.test(p.what || '') || !known.has(fold(x))));
  const groups = pickToolGroups(p.what, own);
  const count = g.reduce((a, x) => a + (x.count || 1), 0);
  // Whose pick this is, in the database's own words: a background's tool, a feat's instruments, a class's.
  const bgE = p.origin === 'background' && CL().background ? resolve(CL(), LB(), 'background', CL().background).entry : null;
  const bgFeat = bgE ? CC.backgroundFeat(bgE) : '';
  const whose = bgE && !/musician|crafter|skilled/i.test(p.feature || '') && p.feature !== bgFeat
    ? `<p class="banner small">${esc(bgE.name)}’s own tool proficiency. Its entry in your database says: “${esc(bgE.fields?.['Tool Proficiencies'] || p.what || '')}”.${bgFeat ? ` ${esc(bgFeat)}’s picks are asked separately.` : ''}</p>`
    : p.origin === 'background' && p.feature ? `<p class="banner small">${esc(p.feature)} (${esc(CL().background || 'your background')}’s Origin feat): ${esc(String(p.title || '').replace(/^[^:]*:\s*/, ''))}. This is separate from ${esc(CL().background || 'the background')}’s own tool.</p>` : '';
  const from = g.length > 1 ? `<p class="small muted">From ${g.map((x) => `${esc(pendingWhereShort(x))} (${x.count || 1})`).join(', ')}.</p>` : '';
  const v = await ask(groupTitle(g), `<p><b>Pick ${count} tool${count > 1 ? 's' : ''} to be proficient with</b>${p.what ? ` (${esc(p.what)})` : ''}. <span id="tlCount" class="muted">0 of ${count}</span></p>${whose}${from}
    ${groups.map(([gn, list]) => `<h4 class="small muted">${esc(gn)}</h4><div class="choice cols">${list.map((n) => `<label class="row ct-l"><input type="checkbox" data-tool="${esc(n)}" ${have.has(fold(n)) ? 'disabled checked' : ''}><span>${esc(n)}${have.has(fold(n)) ? '<small class="muted ct-n">already have</small>' : untraced.has(fold(n)) ? '<small class="muted ct-n">proficient, source not recorded: tick if this is where it came from</small>' : ''}</span></label>`).join('')}</div>`).join('')}
    <label class="small">Something else<input id="tlOther" placeholder="Type a name"></label>${g.length > 1 ? '' : about}`, [...later, { label: doneLabel(), value: 'ok', kind: 'primary' }], {
    onOpen: (body) => { const upd = () => { const n = body.querySelectorAll('[data-tool]:checked:not(:disabled), [data-tool].pick:checked').length + (body.querySelector('#tlOther').value.trim() ? 1 : 0); body.querySelectorAll('[data-tool]').forEach((x) => { if (have.has(fold(x.dataset.tool))) return; x.disabled = !x.checked && n >= count; x.classList.toggle('pick', x.checked); }); const c = body.querySelector('#tlCount'); if (c) c.textContent = `${n} of ${count}`; }; body.addEventListener('change', upd); body.addEventListener('input', upd); },
  });
  if (v !== 'ok') return v || 'later';
  const names = [...document.querySelectorAll('#dlgBody [data-tool]:checked')].filter((x) => !have.has(fold(x.dataset.tool))).map((x) => x.dataset.tool);
  const other = $('#tlOther')?.value.trim(); if (other) names.push(other);
  if (!names.length) return 'later';
  let c = CL();
  for (const x of g) { const mine = names.splice(0, x.count || 1); if (!mine.length) break; c = L.chooseTools(c, x.id, mine).character; }
  await apply({ character: c, events: [] });
  return 'done';
}

async function pickSpellsDialog(p, about, later) {
  const lib = LB();
  // Free spells for the spellbook (a Wizard's Savant): one already in the book can be ticked, to record it as this free
  // pick (it isn't added twice); only one already taken as a free pick is shut.
  const have = new Set((CL().spells || []).filter((s) => !p.book || s.book).map((s) => fold(s.name)));
  const inBook = new Set(p.book ? (CL().spells || []).filter((s) => !s.book && !s.always && fold(s.from || p.cls || '') === fold(p.cls || '')).map((s) => fold(s.name)) : []);
  // A feat that offers several lists (Magic Initiate): the list is chosen once, here, and kept for its other picks.
  const live = () => (CL().pending || []).find((x) => x.id === p.id) || p;
  const chosenList = () => CL().featLists?.[live().feature] || null;
  // Taken more than once (Magic Initiate): a different list each time, so lists another copy has are greyed out.
  const fbase = (n) => fold(String(n || '').replace(/\s*\([^)]*\)\s*$/, '')).trim();
  const usedLists = () => { const me = live().feature; return new Set((CL().feats || []).filter((f) => f.name !== me && fbase(f.name) === fbase(me)).map((f) => featSpellList({ from: f.name })).filter(Boolean)); };
  let lists = (live().lists || []).filter(Boolean);
  const offer = p.chooseList ? (p.lists || []).filter(Boolean) : [];
  if (p.chooseList && chosenList()) lists = [chosenList()];
  let q = '', all = false;
  const sel = { lv: null, f: new Set() };
  const pool = () => {
    if (p.chooseList && !chosenList() && !all) return [];
    let src = lists.length && !all ? lists.flatMap((k) => classList(lib, k, 9)) : lib.all('spell');
    if (p.level !== null && p.level !== undefined) src = src.filter((e) => (p.orLower ? P.spellLevel(e) >= 1 && P.spellLevel(e) <= p.level : P.spellLevel(e) === p.level));
    if (p.ritual && !all) src = src.filter((e) => e.ritual || /ritual/i.test(`${e.fields?.['Casting Time'] || ''} ${(e.tags || []).join(' ')}`));
    if (p.school && !all) src = src.filter((e) => new RegExp(p.school, 'i').test(`${e.fields?.School || ''} ${e.fields?.Level || ''} ${(e.tags || []).join(' ')}`));
    if (q) src = src.filter((e) => fold(e.name).includes(fold(q)));
    if (sel.lv != null) src = src.filter((e) => P.spellLevel(e) === sel.lv);
    src = filterSpells(src, sel.f);
    return dedupe(src).sort((x, y) => P.spellLevel(x) - P.spellLevel(y) || x.name.localeCompare(y.name)).slice(0, 200);
  };
  const html = () => {
    const list = pool();
    if (p.chooseList && !chosenList() && !all) return '<p class="muted">Choose a spell list above first.</p>';
    const byL = new Map(); for (const e of list) { const l = P.spellLevel(e); if (!byL.has(l)) byL.set(l, []); byL.get(l).push(e); }
    const row = (e) => `<div class="opt-row"><input type="checkbox" data-sp="${esc(e.name)}" ${have.has(fold(e.name)) ? 'disabled' : ''}${!have.has(fold(e.name)) && !allowed(e) ? ` data-offbook="${esc(e.source || 'no book')}"` : ''} aria-label="${esc(e.name)}"><details class="opt"><summary><span><b>${esc(e.name)}</b>${srcTag(e.source)} <span class="ps-gist">${esc(spellGist(e))}</span> <span class="muted small">${esc([e.fields?.School, e.fields?.['Casting Time']].filter(Boolean).join(' · '))}${have.has(fold(e.name)) ? ' · you have it' : inBook.has(fold(e.name)) ? ' · in your book' : ''}</span></span><span class="info" aria-hidden="true">i</span></summary><div class="txt rt">${renderDesc(featText(e) || 'No description.')}</div></details></div>`;
    return [...byL.entries()].map(([l, xs]) => (byL.size > 1 ? `<h4 class="ps-h">${l ? `Level ${l}` : 'Cantrips'}</h4>` : '') + xs.map(row).join('')).join('') || '<p class="muted">No matches.</p>';
  };
  const listBar = () => {
    if (!offer.length) return p.listFixed ? `<p class="small banner">${esc(live().feature)} comes from your background, so the list is <b>${esc(p.listFixed)}</b>. Taken as a feat later, you choose the list yourself.</p>` : '';
    const cur = chosenList(), used = usedLists();
    return `<div class="fl-pick${cur ? '' : ' need'}"><span class="fl-t">Spell list for ${esc(live().feature)}</span><div class="seg">${offer.map((k) => `<button type="button" data-fl="${esc(k)}" aria-pressed="${cur === k}" >${esc(k)}${used.has(k) ? ' <span class="muted small">(again)</span>' : ''}</button>`).join('')}</div>${used.size ? `<span class="small muted">You already have ${esc([...used].join(', '))}: you can take the same list again.</span>` : ''}${cur ? `<span class="small muted">Its other spells come from the ${esc(cur)} list too.</span>` : '<span class="small">Choose one: every spell from this feat comes from it.</span>'}</div>`;
  };
  const chosen = new Set();
  const fLevels = () => { const keep = { ...sel }; sel.lv = null; const f = sel.f; sel.f = new Set(); const l = [...new Set(pool().map((e) => P.spellLevel(e)))].sort((a, b) => a - b); sel.lv = keep.lv; sel.f = f; return l; };
  const v = await ask(p.title, `${about}<div id="flBar">${listBar()}</div><p id="psWhat">Choose ${p.count}${lists.length && (!p.chooseList || chosenList()) ? ` from the <b>${esc(lists.join(' / '))}</b> list` : ''}${p.school ? ` (${esc(p.school)})` : ''}.</p>
    <div class="sf-top"><div id="psTray"></div></div><input id="psQ" type="search" placeholder="Search spells" aria-label="Search spells"><label class="row small"><input type="checkbox" id="psAll"> Show spells from every list</label>
    <div id="psBar" class="sf-bar">${finderBarHtml(fLevels(), sel, { showLevels: p.level == null })}</div>
    <div id="psList" class="choice">${html()}</div>`, [...later, { label: doneLabel(), value: 'ok', kind: 'primary' }], {
    onOpen: (body) => {
      const sync = () => { body.querySelectorAll('[data-sp]').forEach((x) => { if (have.has(fold(x.dataset.sp))) return; x.checked = chosen.has(x.dataset.sp); x.disabled = !x.checked && chosen.size >= p.count; }); body.querySelector('#psTray').innerHTML = trayHtml([...chosen].map((n) => [n, n])); };
      const redraw = () => { body.querySelector('#psList').innerHTML = html(); sync(); };
      body.querySelector('#psQ').addEventListener('input', (e) => { q = e.target.value; redraw(); });
      body.querySelector('#psAll').addEventListener('change', (e) => { all = e.target.checked; redraw(); });
      body.addEventListener('change', (e) => { const x = e.target.closest('[data-sp]'); if (!x) return; if (x.checked) chosen.add(x.dataset.sp); else chosen.delete(x.dataset.sp); sync(); });
      body.addEventListener('click', async (e) => {
        const un = e.target.closest('[data-unpick]');
        if (un) { chosen.delete(un.dataset.unpick); sync(); return; }
        if (finderClick(e, sel)) { body.querySelector('#psBar').innerHTML = finderBarHtml(fLevels(), sel, { showLevels: p.level == null }); redraw(); return; }
        const b = e.target.closest('[data-fl]'); if (!b) return;
        e.preventDefault();
        if (b.disabled) return;
        await apply(L.chooseFeatList(CL(), live().feature, b.dataset.fl));
        lists = [b.dataset.fl]; chosen.clear();
        body.querySelector('#flBar').innerHTML = listBar();
        body.querySelector('#psWhat').innerHTML = `Choose ${p.count} from the <b>${esc(b.dataset.fl)}</b> list.`;
        redraw();
      });
    },
  });
  if (v !== 'ok') return v || 'later';
  if (!chosen.size) return 'later';
  await apply({ character: L.chooseSpells(CL(), p.id, [...chosen]).character, events: [] });
  toast(`Added ${[...chosen].join(', ')}`);
  return 'done';
}

async function castAbilityDialog(p, about, later) {
  const v = await ask(p.title, `<p>${esc(p.text)} for these spells.</p><div class="choice">${p.options.map((o) => `<button type="button" data-ab="${o.ab}"><span><b>${esc(o.name)}</b></span><span class="muted">${D.scores[o.ab]} (${sign(D.mods[o.ab])})</span></button>`).join('')}</div>`, later,
    { onBody: (ev, finish) => { const b = ev.target.closest('[data-ab]'); if (b) finish('ab:' + b.dataset.ab); } });
  if (!v || !v.startsWith('ab:')) return v || 'later';
  await apply({ character: L.chooseCastAbility(CL(), p.id, v.slice(3)).character, events: [] });
  return 'done';
}

/* ---------- files: library and characters ---------- */
function pickFile(accept) {
  return new Promise((res) => {
    const inp = $('#fileIn');
    inp.value = ''; inp.accept = accept;
    // A PDF (D&D Beyond's character sheet) is read as bytes; everything else as text.
    inp.onchange = () => { const f = inp.files[0]; if (!f) return res(null); (/\.pdf$/i.test(f.name) || f.type === 'application/pdf' ? f.arrayBuffer().then((b) => res({ name: f.name, bytes: new Uint8Array(b), text: '' })) : f.text().then((t) => res({ name: f.name, text: t }))); };
    inp.click();
  });
}

/** The DM database's data from a JSON export or a saved copy of the app. Only player content is kept. */
function parseLibraryFile(text) {
  let payload;
  if (/^\s*\{/.test(text)) payload = JSON.parse(text);
  else {
    payload = seedFromHtml(text);
  }
  if (!Array.isArray(payload.entries)) throw new Error('This file is not a DM database export');
  return { entries: payload.entries.filter(keepForPlayers), exportedAt: payload.exportedAt || null };
}

async function loadLibrary() {
  const f = await pickFile('.html,.htm,.json,application/json,text/html');
  if (f) return loadLibraryFrom(f);
}
async function loadLibraryFrom(f) {
  try {
    const lib = parseLibraryFile(f.text);
    const info = { name: f.name, exportedAt: lib.exportedAt, loadedAt: new Date().toISOString(), count: lib.entries.length };
    await Store.setMeta('library', { entries: lib.entries, info });
    state.lib = createLibrary(lib); state.libInfo = info; await relinkAll();
    toast(`Library loaded: ${lib.entries.length} entries`);
    render();
    if (state.dm && state.sync?.token && await ask('Publish to players?', '<p>Put this library in GitHub (encrypted) so players can download it from their Menu (their sheets tell them it’s there)?</p>', [{ label: 'Not now', value: false }, { label: 'Publish', value: true, kind: 'primary' }])) await publishSharedLibrary();
  } catch (err) { await ask('Could not load the library', `<p>${esc(err.message)}</p>`); }
}

/** Characters from a file: this sheet's own format, or the old sheet's { db: { characters } } (JSON or HTML). */
function parseCharacterFile(text) {
  if (/^\s*\{/.test(text)) {
    const j = JSON.parse(text);
    if (j.format === 'elarun-character' && j.character) return { kind: 'new', list: [j.character] };
    if (j.format === X.EXPORT_FORMAT) return { kind: 'export', file: j, list: j.character ? [j.character] : [] };
    const db = j.db || j;
    if (Array.isArray(db.characters)) return { kind: 'old', db, list: db.characters };
  } else {
    const line = text.split('\n').find((l) => l.startsWith('let db = '));
    if (line) { const db = JSON.parse(line.slice(9).replace(/;\s*(\/\*.*)?$/, '')); if (Array.isArray(db.characters)) return { kind: 'old', db, list: db.characters }; }
  }
  throw new Error('No characters found in this file');
}

/** A file from the DM: its library is added to the one on this device (same entry: the file's copy). */
async function takeDmLibrary(file, name) {
  const cur = await Store.getMeta('library');
  const entries = X.mergeLibrary(cur?.entries, file.library?.entries);
  const added = entries.length - (cur?.entries?.length || 0);
  const info = { name, exportedAt: file.exportedAt, loadedAt: new Date().toISOString(), count: entries.length, fromDm: true, for: file.for };
  await Store.setMeta('library', { entries, info });
  state.lib = createLibrary({ entries }); state.libInfo = info; await relinkAll();
  if (file.rulings && !state.dm) { state.rulings = RU.cleanRulings(file.rulings); await Store.setMeta('rulings', state.rulings); A.setSharedModes(state.rulings.modes); setSourceTags(state.rulings.tags); }
  if (file.sync?.token || file.sync?.plainToken) await takeSyncFromFile(file.sync);
  return { entries, added };
}

async function importCharacter() {
  const f = await pickFile('.json,.html,.htm,.pdf,application/json,text/html,application/pdf');
  if (!f) return;
  if (f.bytes) return importDdbPdf(f);
  let parsed;
  try { parsed = parseCharacterFile(f.text); } catch (err) {
    try { parseLibraryFile(f.text); return loadLibraryFrom(f); } catch { /* not a database either */ }
    await ask('Could not open', `<p>${esc(err.message)}</p>`); return;
  }
  if (parsed.kind === 'export') {
    const { entries, added } = await takeDmLibrary(parsed.file, f.name);
    if (!parsed.list.length) { toast(`Library updated from your DM: ${entries.length} entries${added > 0 ? ` (${added} new)` : ''}`, '', 5000); render(); return; }
  } else if (!state.lib && parsed.kind === 'old') {
    // An old-sheet file is turned into the new format with the library's help, so the library comes first.
    if (!(await libraryFirst('To bring in a file from the old sheet, this sheet needs your DM’s library first.'))) return;
  }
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
    if (parsed.kind === 'old' && c.migrationNotes?.length && !c.importCheck) c.importCheck = { from: 'the old sheet', at: new Date().toISOString().slice(0, 10), items: c.migrationNotes.map((text) => ({ text, done: false })) };
    const existing = state.chars.find((x) => x.id === c.id);
    if (existing && !(await ask('Replace?', parsed.kind === 'export'
      ? `<p>${esc(c.name)} is already on this device. Replace it with the version your DM sent? If you've played since, choose <b>Keep mine</b>: the DM's library is added either way. The current one is kept in History.</p>`
      : `<p>${esc(c.name)} is already on this device. Replace it with the version from the file? The current one is kept in History.</p>`, [{ label: parsed.kind === 'export' ? 'Keep mine' : 'Keep current', value: false }, { label: 'Replace', value: true, kind: 'primary' }]))) { if (parsed.kind === 'export') { toast('Kept your character; library updated'); render(); } continue; }
    if (existing) await Store.snapshot(existing, 'Before import');
    state.char = c; await persist({ keepTime: parsed.kind === 'export' }); await Store.snapshot(c, 'Imported from ' + f.name); markBackedUp(state.char); renderSaveState();
    last = c;
    if (parsed.kind === 'old' && c.migrationNotes?.length) toast(`${esc(c.name)}: ${c.migrationNotes.length} thing${c.migrationNotes.length === 1 ? '' : 's'} to check: see Import check.`, 'warn', 7000);
  }
  if (last) {
    state.tab = 'features'; $('#main').style.display = ''; render(); toast(`Imported ${picks.length} character${picks.length === 1 ? '' : 's'}`);
    if (syncOn()) runSync();
    else if (!state.lib) await libraryFirst(`${esc(last.name)} is saved on this device. To show the sheet it needs your DM’s library.`);
    else if (state.sync?.libKey) checkSharedLibrary();   // anything the DM sent to this character
  }
}

/** A character sheet PDF from D&D Beyond: read its form, build the character with the library's help, show what was assumed. */
/** Menu: Import from D&D Beyond: pick its character sheet PDF. */
async function importDdbFile() {
  const f = await pickFile('.pdf,application/pdf');
  if (!f) return;
  if (!f.bytes) return ask('Not a PDF', '<p>Choose the character sheet PDF that D&D Beyond exports (Export to PDF on the character page).</p>');
  return importDdbPdf(f);
}
async function importDdbPdf(f) {
  let fields;
  try { fields = await DDB.pdfFields(f.bytes); } catch (err) { await ask('Could not open', `<p>${esc(err.message)}</p>`); return; }
  if (!DDB.isDdbSheet(fields)) { await ask('Could not open', '<p>This PDF isn’t a D&D Beyond character sheet (it has no filled-in character form). In D&D Beyond: your character → Manage → Export to PDF.</p>'); return; }
  if (!state.lib && !(await libraryFirst('To bring in a D&D Beyond character, this sheet needs your DM’s library first.'))) return;
  const { character: c, notes } = DDB.fromDdb(fields, state.lib);
  const same = state.chars.find((x) => x.importedFrom === 'D&D Beyond' && fold(x.name) === fold(c.name));
  if (same) {
    const v = await ask('Replace?', `<p>${esc(c.name)} is already on this device from D&D Beyond. Replace it with this PDF? The current one is kept in History.</p>`, [{ label: 'Keep both', value: 'both' }, { label: 'Replace', value: 'replace', kind: 'danger' }]);
    if (!v) return;
    if (v === 'replace') { await Store.snapshot(same, 'Before import'); c.id = same.id; }
  }
  state.char = c; await persist(); await Store.snapshot(c, 'Imported from ' + f.name); renderSaveState();
  state.tab = 'stats'; $('#main').style.display = ''; render();
  await importCheckDialog({ intro: `<p class="ic-intro"><b>${esc(c.name)}</b> imported: ${esc(D.classes.map((k) => `${k.cls} ${k.level}${k.subclass ? ` (${k.subclass})` : ''}`).join(' / '))}, ${esc(c.species || '')}. Sort these now or later (the <b>Import check</b> bar).</p>` });
  if (syncOn()) runSync();
}

/** What play and set-up a re-read keeps from the character on the sheet; everything else comes from the file. */
const REIMPORT_KEEP = ['id', 'play', 'reminders', 'battlePins', 'battleOAPins', 'battleHide', 'battleOrder', 'battleNotes', 'battleOA', 'actionPrefs', 'companions', 'notes', 'portrait', 'restNotes', 'trackerCats', 'allowedSources', 'sourcesLock', 'sourcesLocked', 'dmLock', 'locked', 'adjust', 'spiritsAway', 'stamps'];
/** Menu: Re-read its file. The old-sheet file or D&D Beyond PDF the character came from, read again with today's
    importer (what it reads has improved), keeping what's been played and set up here. The current version goes to History. */
async function reimportCharacter() {
  const cur = CL(); if (!cur) return;
  if (!LB() && !(await libraryFirst('To re-read a file, this sheet needs your DM’s library first.'))) return;
  const f = await pickFile('.json,.pdf,application/json,application/pdf');
  if (!f) return;
  let fresh = null, notes = [];
  try {
    if (f.bytes) {
      const fields = await DDB.pdfFields(f.bytes);
      if (!DDB.isDdbSheet(fields)) throw new Error('This PDF isn’t a D&D Beyond character sheet.');
      ({ character: fresh, notes = [] } = DDB.fromDdb(fields, LB()));
    } else {
      const parsed = parseCharacterFile(f.text);
      const list = parsed.list || [];
      const raw = list.find((x) => x.id === cur.id) || list.find((x) => fold(x.name || '') === fold(cur.name || '')) || (list.length === 1 ? list[0] : null);
      if (raw) fresh = parsed.kind === 'old' ? migrateOldCharacter(raw, parsed.db, LB()) : raw;
      if (fresh && parsed.kind === 'old') notes = fresh.migrationNotes || [];
    }
  } catch (err) { await ask('Could not read it', `<p>${esc(err.message)}</p>`); return; }
  if (!fresh) { await ask('Not in this file', `<p>${esc(cur.name)} isn’t in that file. Choose the file ${esc(cur.name)} was imported from.</p>`); return; }
  const other = fold(fresh.name || '') !== fold(cur.name || '');
  const ok = await ask('Re-read its file', `${other ? `<p class="warn"><b>That file is ${esc(fresh.name)}, not ${esc(cur.name)}.</b></p>` : ''}
    <p>Read <b>${esc(f.name)}</b> again for <b>${esc(cur.name)}</b>: class, level, species, abilities, skills, spells, items and features come from the file as today’s sheet reads it.</p>
    <p><b>Kept:</b> HP, slots, uses and everything else in play; notes and reminders; the battle box; stars, Quick ref, modes and your own actions; companions; your own trackers; books and locks.</p>
    <p class="small muted">Changes you made to the build here (spells or items added, numbers adjusted on a spell) come from the file instead. The current version is kept in History, and Undo puts it back.</p>`,
    [{ label: 'Cancel', value: null }, { label: 'Re-read', value: true, kind: 'primary' }]);
  if (!ok) return;
  const next = { ...JSON.parse(JSON.stringify(fresh)) };
  for (const k of REIMPORT_KEEP) { if (cur[k] !== undefined) next[k] = JSON.parse(JSON.stringify(cur[k])); else delete next[k]; }
  // Your own trackers (not made by the sheet) stay; the sheet's own come from the file.
  const freshT = next.trackers || [];
  next.trackers = [...freshT, ...(cur.trackers || []).filter((t) => !t.auto && !freshT.some((x) => x.key === t.key))];
  if (cur.custom?.notes) next.custom = { ...(next.custom || {}), notes: cur.custom.notes };
  if (notes.length) next.importCheck = { from: f.bytes ? 'D&D Beyond' : 'the old sheet', at: new Date().toISOString().slice(0, 10), items: notes.map((x) => ({ text: typeof x === 'string' ? x : x.text || String(x), done: false })) };
  delete next.migrationNotes;
  await Store.snapshot(cur, 'Before re-reading its file');
  await apply({ character: next, events: [] });
  await Store.snapshot(CL(), 'Re-read from ' + f.name);
  toast(`${esc(cur.name)}: re-read from ${esc(f.name)}${notes.length ? `. ${notes.length} thing${notes.length === 1 ? '' : 's'} to check: see Import check` : ''}`, notes.length ? 'warn' : '', 6000);
}

/** No library on this device: get it from GitHub (party password; also this device's characters' own sends) or from a DM file. True once there is one. */
async function libraryFirst(why) {
  const v = await ask('Get the library', `<p>${why}</p><p>Your DM keeps it in GitHub, locked with the party password. Ask your DM for the password, or for a file.</p>`,
    [{ label: 'Later', value: null }, { label: 'Open a DM file', value: 'file' }, { label: 'Get it from GitHub', value: 'gh', kind: 'primary' }]);
  if (v === 'gh') await checkSharedLibrary({ ask: true });
  else if (v === 'file') {
    const f = await pickFile('.json,application/json');
    let parsed = null; try { parsed = f && parseCharacterFile(f.text); } catch { /* not a character file */ }
    if (parsed?.kind === 'export') { const { entries } = await takeDmLibrary(parsed.file, f.name); toast(`Library from your DM: ${entries.length} entries`, '', 5000); }
    else if (f) await ask('Not a DM file', '<p>That isn’t a file your DM made for you from their sheet (Menu → Export for a player).</p>');
  }
  render();
  return !!state.lib;
}

/* ---------- start ---------- */
/* ----- drag to reorder, as the old sheet's ⠿ handles: trackers (also into another category), tracker
   categories and companions. Pointer events, so it works with a mouse and on a phone. ----- */
function initDragSort() {
  let drag = null;
  const clear = () => document.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into'));
  document.addEventListener('pointerdown', (ev) => {
    const h = ev.target.closest('[data-drag]'); if (!h || ev.button > 0) return;
    const item = h.closest('[data-dkind]'); if (!item) return;
    ev.preventDefault();
    drag = { kind: item.dataset.dkind, key: item.dataset.dkey, item, target: null, after: false, cat: undefined, y: ev.clientY, moved: false };
    item.classList.add('dragging');
    try { h.setPointerCapture(ev.pointerId); } catch { /* old browsers */ }
  });
  document.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    if (Math.abs(ev.clientY - drag.y) > 4) drag.moved = true;
    clear();
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const t = under?.closest(`[data-dkind="${drag.kind}"]`);
    drag.target = null; drag.cat = undefined;
    if (t && t !== drag.item) {
      const r = (drag.kind === 'tkcat' ? t.querySelector(':scope > summary') || t : t).getBoundingClientRect();
      drag.target = t.dataset.dkey; drag.after = ev.clientY > r.top + r.height / 2;
      t.classList.add(drag.after ? 'drop-after' : 'drop-before');
    } else if (drag.kind === 'tk') {
      const cat = under?.closest('[data-dcat]');
      if (cat) { drag.cat = cat.dataset.dcat; cat.classList.add('drop-into'); }
    }
    if (ev.clientY < 60) scrollBy(0, -12); else if (ev.clientY > innerHeight - 80) scrollBy(0, 12);
  });
  const end = async () => {
    if (!drag) return;
    const d = drag; drag = null; clear(); d.item.classList.remove('dragging');
    if (!d.moved || (!d.target && d.cat === undefined)) return;
    if (d.kind === 'tk') await apply(T.placeTracker(CL(), d.key, d.target, d.after, d.cat === '' ? null : d.cat));
    else if (d.kind === 'tkcat' && d.target) await apply(T.placeCategory(CL(), d.key, d.target, d.after));
    else if (d.kind === 'comp' && d.target) await apply(C.placeCompanion(CL(), d.key, d.target, d.after));
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', () => { if (drag) { drag.item.classList.remove('dragging'); drag = null; clear(); } });
}

async function boot() {
  // iPhone and iPad zoom in on a text box with small text and stay zoomed: maximum-scale stops that (pinch to zoom still works in Safari).
  if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) { const vp = document.querySelector('meta[name=viewport]'); if (vp) vp.content = 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover'; }
  await Store.open();
  const lib = await Store.getMeta('library');
  if (lib && lib.entries) { state.lib = createLibrary(lib); state.libInfo = lib.info || null; }
  state.dm = !!(await Store.getMeta('dmMode'));
  state.sync = (await Store.getMeta('sync')) || null;
  state.booksPwSet = !!(await Store.getMeta('booksLock'));
  state.party = (await Store.getMeta('party')) || PI.emptyParty();
  state.rulings = RU.cleanRulings(await Store.getMeta('rulings')); A.setSharedModes(state.rulings.modes); setSourceTags(state.rulings.tags);
  state.partyCache = (await Store.getMeta('partyCache')) || {};
  try { if (localStorage.getItem('elarun.sheet.party') === '1' || (localStorage.getItem('elarun.sheet.party') === null && matchMedia('(min-width: 1400px)').matches)) document.body.classList.add('party-open'); } catch { /* blocked */ }
  state.chars = await Store.characters();
  const last = await Store.getMeta('lastChar');
  state.char = state.chars.find((c) => c.id === last) || state.chars[0] || null;
  state.savedAt = state.char?.savedAt || null;
  if (state.lib && state.char) D = derive(state.char, state.lib);
  await relinkAll();   // a library newer than these characters: what it now has is linked
  applyTopBar();
  document.addEventListener('click', onClick);
  // A dropped-down group closes when you tap elsewhere, press Escape, or the window changes size.
  document.addEventListener('click', (ev) => { if (state.barOpen && !ev.target.closest('#barDrop, [data-act="barDrop"], #dlg')) closeBarDrop(); }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && state.barOpen && !$('#dlg')?.open) closeBarDrop(); });
  addEventListener('resize', () => placeBarDrop());
  addEventListener('scroll', () => placeBarDrop(), { passive: true });
  // Long-press (or right-click) a row on Actions or Spells: a short menu of what you can do with it.
  {
    let timer = null, startXY = null, fired = 0, held = false;
    const rowAt = (t) => {
      if (t.closest('input, select, textarea, [contenteditable], #dlg')) return null;
      const a = t.closest('#main .ar[data-key]:not(.ar-head)'); if (a) return actRow(a.dataset.key);
      const sp = t.closest('#main details.spr[data-side^="sp:"]'); if (sp) { const i = +sp.dataset.side.slice(3); return (state.actRows || []).find((x) => x.kind === 'spell' && x.spellIndex === i) || { kind: 'spell', spellIndex: i, name: sp.querySelector('summary')?.textContent?.trim() || 'Spell', key: '' }; }
      return null;
    };
    const cancel = () => { clearTimeout(timer); timer = null; };
    const open = (r) => { fired = Date.now(); held = true; cancel(); navigator.vibrate?.(15); rowMenu(r); };
    document.addEventListener('pointerdown', (e) => { if (e.button > 0) return; const r = rowAt(e.target); if (!r) return; startXY = [e.clientX, e.clientY]; timer = setTimeout(() => open(r), 550); });
    document.addEventListener('pointermove', (e) => { if (timer && startXY && Math.hypot(e.clientX - startXY[0], e.clientY - startXY[1]) > 10) cancel(); });
    const lift = () => { cancel(); if (held) { held = false; fired = Date.now(); } };
    document.addEventListener('pointerup', lift); document.addEventListener('pointercancel', lift);
    document.addEventListener('click', (e) => { if (Date.now() - fired < 700 && rowAt(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
    document.addEventListener('contextmenu', (e) => { const r = rowAt(e.target); if (!r) return; e.preventDefault(); if (Date.now() - fired > 700) open(r); });
  }
  // Long-press (or right-click) the numbers bar or a Stats column card's heading: Customise layout.
  {
    let timer = null, startXY = null, fired = 0, held = false;
    const zone = (t) => (t.closest('#vitals') ? 'bar' : t.closest('#main .c-stats .card > h3, #main .c-stats .sgrp > h3') ? 'side' : null);
    const cancel = () => { clearTimeout(timer); timer = null; };
    document.addEventListener('pointerdown', (e) => {
      const z = zone(e.target); if (!z || e.button > 0) return;
      if (e.pointerType !== 'mouse' && e.target.closest('#vitals .vc')) return;   // holding a button shows its name instead
      startXY = [e.clientX, e.clientY];
      timer = setTimeout(() => { timer = null; fired = Date.now(); held = true; navigator.vibrate?.(15); layoutDialog(z); }, 600);
    });
    document.addEventListener('pointermove', (e) => { if (timer && startXY && Math.hypot(e.clientX - startXY[0], e.clientY - startXY[1]) > 10) cancel(); });
    const lift = () => { cancel(); if (held) { held = false; fired = Date.now(); } };
    document.addEventListener('pointerup', lift); document.addEventListener('pointercancel', lift);
    document.addEventListener('click', (e) => { if (Date.now() - fired < 700 && zone(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
    document.addEventListener('contextmenu', (e) => { const z = zone(e.target); if (!z || (e.target.closest('#vitals .vc') && matchMedia('(pointer: coarse)').matches)) return; e.preventDefault(); if (Date.now() - fired > 700) { fired = Date.now(); cancel(); layoutDialog(z); } });
  }
  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.id === 'syncDot') { e.preventDefault(); e.stopPropagation(); syncSettingsDialog(); } }, true);
  document.addEventListener('change', (e) => { if (e.target.matches?.('[data-pf]')) { const f = e.target.files[0]; e.target.value = ''; setPortraitFrom(f); } });
  setupToTop();
  setupDockDrag();
  { const onScroll = () => { const sr = $('#searchRow'), hd = $('header.top'); if (!sr || !hd) return; document.body.classList.toggle('scrolled', sr.offsetHeight > 0 && sr.getBoundingClientRect().bottom <= hd.getBoundingClientRect().bottom + 1); };
    addEventListener('scroll', onScroll, { passive: true }); addEventListener('resize', onScroll); }
  { let dev = tabDevice(); addEventListener('resize', () => { const d = tabDevice(); if (d !== dev) { dev = d; if (state.char) renderTabs(); } }); }
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('pointerdown', onSplitDown);
  document.addEventListener('pointerdown', onColDown);
  document.addEventListener('dblclick', (ev) => { const h = ev.target.closest('[data-cw]'); if (!h) return; const key = 'colW.' + h.dataset.tbl, w = lsGet(key, {}); delete w[h.dataset.cw]; lsSet(key, w); render(); });
  document.addEventListener('keydown', (ev) => { if (ev.target.id === 'dkRem' && ev.key === 'Enter') { ev.preventDefault(); dockReminderAdd(); } });
  document.addEventListener('input', (ev) => { if (ev.target.id === 'topQ') { const x = document.querySelector('.tq-x'); if (x) x.hidden = !ev.target.value; state.sq = ev.target.value; state.scur = 0; clearTimeout(state.sT); setPageQuery(ev.target.value); if (!ev.target.value.trim()) { closeSearch(); return; } state.sT = setTimeout(showTopResults, 120); return; }
    if (ev.target.id === 'sQ') { state.sq = ev.target.value; state.scur = 0; setPageQuery(ev.target.value); clearTimeout(state.sT); state.sT = setTimeout(redrawSearch, 120); } });
  // The search box: in the top bar on a wide screen; on a phone its own row that stays at the top as you scroll.
  const placeSearch = () => { const box = $('.top-search'); if (!box) return; const narrow = matchMedia('(max-width: 700px)').matches;
    if (narrow && box.parentElement.id !== 'searchRow') $('#searchRow').appendChild(box);
    else if (!narrow && box.parentElement.id === 'searchRow') $('#charBtn').after(box); };
  placeSearch(); matchMedia('(max-width: 700px)').addEventListener('change', placeSearch);
  document.addEventListener('focusin', (ev) => { if (ev.target.id === 'topQ' && ev.target.value.trim()) { state.sq = ev.target.value; showTopResults(); } });
  document.addEventListener('keydown', (ev) => {
    const pane = $('#searchPane'), open = pane && !pane.hidden;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if (ev.key === 'z' && (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !typing && !$('#dlg').open && state.char) { ev.preventDefault(); undoLast(); return; }
    if (((ev.key === 'k' && (ev.ctrlKey || ev.metaKey)) || (ev.key === '/' && !typing)) && !$('#dlg').open && state.char) { ev.preventDefault(); openSearch(); return; }
    if (!open || (ev.target.id !== 'sQ' && ev.target.id !== 'topQ')) return;
    const n = (state.sres || []).length;
    if (ev.key === 'Escape') { ev.preventDefault(); closeSearch(); }
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); state.scur = Math.max(0, Math.min(n - 1, (state.scur || 0) + (ev.key === 'ArrowDown' ? 1 : -1))); pane.querySelectorAll('.sr-row').forEach((r, i) => r.classList.toggle('cur', i === state.scur)); pane.querySelector('.sr-row.cur')?.scrollIntoView({ block: 'nearest' }); }
    else if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(state.sT); redrawSearch(); searchGo(state.scur || 0); }
  });
  setTopMin(false, true);
  document.addEventListener('dblclick', onSplitReset);
  applySplits();
  document.addEventListener('click', (ev) => { const a = ev.target.closest('[data-ap^="sp"], [data-ap^="sh"]'); if (a && !a.closest('#dlgBody')) { setAppearance(a.dataset.ap); if (a.dataset.ap2) setAppearance(a.dataset.ap2); syncSpacingUi(); } });
  // Before leaving: browsers show their own "Leave site?" box (they don't allow our wording); it shows when
  // this character has changes that aren't on GitHub or in a downloaded copy. Sync is started straight away too.
  addEventListener('beforeunload', (ev) => { if (!unsaved()) return; if (syncOn()) runSync(); ev.preventDefault(); ev.returnValue = ''; });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && syncOn() && unsaved()) runSync(); });
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  initDragSort();
  // My notes toolbar: Bold, Italic, List act on the notes box next to it (mousedown keeps the caret there).
  document.addEventListener('mousedown', (ev) => { if (ev.target.closest('[data-fmt]')) ev.preventDefault(); });
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-fmt]'); if (!b) return;
    const ed = b.closest('.my-notes')?.querySelector('.mn-ed'); if (!ed) return;
    if (document.activeElement !== ed) ed.focus();
    document.execCommand(b.dataset.fmt, false, null);
    ed.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // Remember which folds are open across redraws (Adjustments, Rest notes, Hit dice…).
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && state.side && !$('#dlg').open) { state.side = null; renderSide(); } });
  document.addEventListener('toggle', (ev) => { const d = ev.target; if (d.classList?.contains('ps-lvl')) { state.psClosed = state.psClosed || new Set(); if (d.open) state.psClosed.delete(+d.dataset.l); else state.psClosed.add(+d.dataset.l); } if (d.dataset?.fold) {
    // A box drawn open by default isn't remembered as opened: only a tap, a close, or reopening one closed before.
    state.folds = state.folds || {};
    if (d.open && !d._tapped && state.folds[d.dataset.fold] === undefined) return;
    d._tapped = false; state.folds[d.dataset.fold] = d.open;
  } }, true);
  document.addEventListener('click', (ev) => { const sm = ev.target.closest?.('summary'); if (sm && sm.parentElement?.dataset?.fold) sm.parentElement._tapped = true; }, true);
  addEventListener('online', renderSaveState);   // sync also restarts then (startSyncLoop)
  addEventListener('offline', renderSaveState);
  for (const q of ['(min-width: 760px)', '(min-width: 1180px)']) matchMedia(q).addEventListener?.('change', () => render());
  render();
  window.__elarunBoot?.ready?.();   // the single-file start-up: this version works
  addEventListener('elarun-update', (e) => updateReadyToast(e.detail?.version));
  startSyncLoop();
  setTimeout(() => backupReminder('open'), 4000);
  // Offline copy of the sheet itself (characters are already kept on the device).
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline copy not available:', err));
}
boot().catch((err) => { console.error(err); document.body.insertAdjacentHTML('beforeend', `<div class="banner bad" style="margin:10px">The sheet could not start: ${esc(err.message)}</div>`); });
window.__sheet = { state, derive: () => D, render: () => render(), apply: (x, o) => apply(x, o) };   // for checks in tests and the console

/* ----- phone: swipe the details page down (from its top) or to the right to close it. While it's open the page
   underneath stays where it is: the drag is the panel's own, never a scroll of the sheet. ----- */
(() => {
  let x0 = null, y0 = null, dx = 0, dy = 0, pg = null, way = null, canDown = false;
  document.addEventListener('touchstart', (e) => {
    pg = e.target.closest?.('#detail'); if (!pg || isWide() || e.touches.length !== 1) { pg = null; return; }
    if (e.target.closest('input, textarea, select, [contenteditable="true"], .mn-ed, .ar-scroll, .ct-scroll')) { pg = null; return; }
    const body = pg.querySelector('.detail-body');
    canDown = !!e.target.closest('.ov-handle') || !body || body.scrollTop <= 0;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; dy = 0; way = null;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!pg || y0 == null) return;
    dx = e.touches[0].clientX - x0; dy = e.touches[0].clientY - y0;
    if (!way && Math.hypot(dx, dy) > 8) way = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'no') : (dy > 0 && canDown ? 'down' : 'no');
    if (way !== 'right' && way !== 'down') return;   // still deciding, or a scroll of the panel's own text (up, or down when not at the top)
    e.preventDefault();   // ours: not a scroll of the panel or of the sheet behind it
    pg.style.transition = 'none';
    pg.style.transform = way === 'down' ? `translateY(${Math.max(0, dy)}px)` : `translateX(${Math.max(0, dx)}px)`;
  }, { passive: false });
  document.addEventListener('touchend', () => {
    if (!pg || y0 == null) return;
    const p = pg, w = way; pg = null; y0 = null; way = null;
    p.style.transition = 'transform .18s ease';
    const go = (w === 'down' && dy > 90) || (w === 'right' && dx > 80);
    if (go) { p.style.transform = w === 'down' ? 'translateY(100%)' : 'translateX(100%)'; setTimeout(() => { p.style.transform = ''; p.style.transition = ''; p.querySelector('[data-act="sideClose"]')?.click(); }, 170); }
    else { p.style.transform = ''; setTimeout(() => { p.style.transition = ''; }, 200); }
  });
})();

/* ----- the battle box, open: swipe it down (from its top) or tap away from it to minimise it, as the side panel closes. ----- */
(() => {
  const openDock = () => { const d = $('#battleDock'); return d && !d.classList.contains('min') && !d.classList.contains('tiny') && !document.body.classList.contains('dock-full') ? d : null; };
  let y0 = null, dy = 0, dk = null, way = null;
  document.addEventListener('touchstart', (e) => {
    // Only from its header row: a drag anywhere else in the box is a scroll, and must never fold it.
    dk = e.touches.length === 1 && e.target.closest?.('#battleDock .dk-head') ? openDock() : null;
    if (!dk || e.target.closest('[data-dockgrip], input, textarea, select, [contenteditable="true"]')) { dk = null; return; }
    y0 = e.touches[0].clientY; dy = 0; way = null;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!dk || y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (!way && Math.abs(dy) > 8) way = dy > 0 ? 'down' : 'no';
    if (way !== 'down') return;
    e.preventDefault();
    dk.style.transition = 'none'; dk.style.translate = `0 ${Math.max(0, dy)}px`;
  }, { passive: false });
  document.addEventListener('touchend', () => {
    if (!dk || y0 == null) return;
    const d = dk, go = way === 'down' && dy > 70; dk = null; y0 = null; way = null;
    d.style.transition = 'translate .16s ease'; d.style.translate = '';
    setTimeout(() => { d.style.transition = ''; if (go) { lsSet('dockMin', true); renderDock(); } }, go ? 0 : 180);
  });
  // A tap anywhere else: minimised (and the tap still does what it does). Not dialogs, toasts, Undo or menus over it.
  // A tap, not a scroll: the finger must lift where it went down, without the browser taking it as a scroll.
  let tap = null;
  document.addEventListener('pointerdown', (e) => {
    tap = null; const d = openDock(); if (!d || !e.isPrimary) return;
    if (e.target.closest('#battleDock, dialog, .toast, #toasts, #undoBtn, #barDrop, .ctx-menu, .dk-pop, header, #vitals')) return;   // the name row and numbers bar (HP, rests) are used mid-battle
    tap = { x: e.clientX, y: e.clientY, sy: scrollY, at: Date.now() };
  }, true);
  document.addEventListener('pointercancel', () => { tap = null; }, true);
  document.addEventListener('pointerup', (e) => {
    const t = tap; tap = null; if (!t || !e.isPrimary || !openDock()) return;
    if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > 10 || Math.abs(scrollY - t.sy) > 2 || Date.now() - t.at > 600) return;
    lsSet('dockMin', true); renderDock();
  }, true);
})();

/* The screen's size in the page's own (zoomed) pixels, for dialogs and pop-ups: Safari's zoom doesn't scale vw/vh,
   so "94vw" inside a zoomed page runs off the screen. Pixels are zoomed the same way in every browser. */
function zoomVars() {
  const z = +document.documentElement.style.zoom || 1, r = document.documentElement.style;
  r.setProperty('--zw', `${Math.round(innerWidth / z)}px`); r.setProperty('--zh', `${Math.round((visualViewport?.height || innerHeight) / z)}px`);
}
zoomVars(); addEventListener('resize', zoomVars); visualViewport?.addEventListener('resize', zoomVars);

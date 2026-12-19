/* Trackers the player manages by hand, as the old sheet: add, edit, delete, reorder, categories.
   Every change returns { character, events } and never edits the character passed in. */
const clone = (o) => JSON.parse(JSON.stringify(o));
const newKey = () => 'tk-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const ok = (character, events = []) => ({ character, events });

/** t: { label, max?, maxFormula?, reset, type?, category?, link?, minLevel?, levelFrom? } */
export function addTracker(c, t) {
  const next = clone(c);
  next.trackers = next.trackers || [];
  const tr = { key: newKey(), type: 'boxes', max: 1, maxFormula: null, reset: 'long', minLevel: null, maxLevel: null, levelFrom: null, category: null, custom: true, ...t };
  next.trackers.push(tr);
  return ok(next, [{ type: 'tracker-added', key: tr.key }]);
}

export function editTracker(c, key, patch) {
  const next = clone(c);
  const t = (next.trackers || []).find((x) => x.key === key);
  if (!t) return ok(c);
  Object.assign(t, patch);
  // A tracker set by hand no longer follows a class table column.
  if ('max' in patch || 'maxFormula' in patch) delete t.column;
  return ok(next);
}

/** Delete; a tracker the sheet made itself stays deleted (it isn't added again on the next check). */
export function deleteTracker(c, key) {
  const next = clone(c);
  const t = (next.trackers || []).find((x) => x.key === key);
  next.trackers = (next.trackers || []).filter((x) => x.key !== key);
  if (t && !t.custom) next.trackerDismissed = [...new Set([...(next.trackerDismissed || []), key])];
  if (next.play?.trackerUsed) delete next.play.trackerUsed[key];
  return ok(next);
}

/** Move up (-1) or down (+1) among the trackers of the same category. */
export function moveTracker(c, key, dir) {
  const next = clone(c);
  const list = next.trackers || [];
  const i = list.findIndex((x) => x.key === key);
  if (i < 0) return ok(c);
  const cat = String(list[i].category ?? '');
  let j = i + dir;
  while (j >= 0 && j < list.length && String(list[j].category ?? '') !== cat) j += dir;
  if (j < 0 || j >= list.length) return ok(c);
  [list[i], list[j]] = [list[j], list[i]];
  return ok(next);
}

/**
 * Drag and drop: put a tracker before or after another, and into that tracker's category; with no
 * target it goes to the end of `category` (dropped on a category's heading). category null = Other.
 */
export function placeTracker(c, key, targetKey, after = false, category) {
  const next = clone(c);
  const list = next.trackers || [];
  const i = list.findIndex((x) => x.key === key);
  if (i < 0 || key === targetKey) return ok(c);
  const [t] = list.splice(i, 1);
  const target = targetKey ? list.find((x) => x.key === targetKey) : null;
  t.category = target ? (target.category ?? null) : (category ?? null);
  let j;
  if (target) j = list.indexOf(target) + (after ? 1 : 0);
  else { const same = list.map((x, k) => (String(x.category ?? '') === String(t.category ?? '') ? k : -1)).filter((k) => k >= 0); j = same.length ? same[same.length - 1] + 1 : list.length; }
  list.splice(j, 0, t);
  return ok(next);
}

/** Move a category up (-1) or down (+1), or before/after another (drag). */
export function placeCategory(c, id, targetId, after = false) {
  const next = clone(c);
  const list = next.trackerCats || [];
  const i = list.findIndex((x) => String(x.id) === String(id));
  if (i < 0 || String(id) === String(targetId)) return ok(c);
  const [k] = list.splice(i, 1);
  let j = list.findIndex((x) => String(x.id) === String(targetId));
  if (j < 0) j = list.length; else if (after) j++;
  list.splice(j, 0, k);
  return ok(next);
}
export function moveCategory(c, id, dir) {
  const list = c.trackerCats || [];
  const i = list.findIndex((x) => String(x.id) === String(id)), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return ok(c);
  return placeCategory(c, id, list[j].id, dir > 0);
}

export function addCategory(c, name) {
  const next = clone(c);
  const id = 'cat-' + Date.now().toString(36);
  next.trackerCats = [...(next.trackerCats || []), { id, name: String(name).trim() }];
  return ok(next);
}
export function renameCategory(c, id, name) {
  const next = clone(c);
  const k = (next.trackerCats || []).find((x) => String(x.id) === String(id));
  if (k) k.name = String(name).trim();
  return ok(next);
}
/** Delete a category; its trackers move to Other. */
export function deleteCategory(c, id) {
  const next = clone(c);
  next.trackerCats = (next.trackerCats || []).filter((x) => String(x.id) !== String(id));
  for (const t of next.trackers || []) if (String(t.category) === String(id)) t.category = null;
  return ok(next);
}

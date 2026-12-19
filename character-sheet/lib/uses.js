/* Limited uses read from a name or text, ported from the D&D Reference database's
   Uses.spec(): "(3/Day)", "(2/Long Rest)", "Uses: 3", "Legendary Action Uses: 3",
   "(Recharge 5-6)". Returns { of, rc? } or null. Same behaviour as the original. */
export function usesSpec(name, text = '') {
  const n = String(name || '');
  const rc = /\(Recharge (\d)(?:[-–]\d)?\)/i.exec(n);
  if (rc) return { of: 1, rc: +rc[1] };
  const d = /\b(\d+)\/(?:Day|Long Rest|Short Rest|Rest|Encounter|Turn|Round)\b/i.exec(n)
    || /\bUses:\s*(\d+)/i.exec(n)
    || /^Legendary Action Uses:?\s*(\d+)/i.exec(n + ' ' + String(text).slice(0, 40));
  return d ? { of: Math.min(+d[1], 9) } : null;
}

/* Dice. Uses the browser's cryptographic random numbers where available. */
export function rollDie(sides) {
  const n = Math.max(1, Math.floor(+sides || 20));
  if (globalThis.crypto && crypto.getRandomValues) {
    const max = Math.floor(0x100000000 / n) * n;    // avoid bias
    const buf = new Uint32Array(1);
    do crypto.getRandomValues(buf); while (buf[0] >= max);
    return (buf[0] % n) + 1;
  }
  return Math.floor(Math.random() * n) + 1;
}

/** A d20 test: { rolls, kept, total, mode } with advantage / disadvantage. */
export function d20(bonus = 0, mode = 'normal') {
  const a = rollDie(20), b = mode === 'normal' ? null : rollDie(20);
  const kept = b === null ? a : mode === 'adv' ? Math.max(a, b) : Math.min(a, b);
  return { rolls: b === null ? [a] : [a, b], kept, total: kept + bonus, bonus, mode, nat20: kept === 20, nat1: kept === 1 };
}

/** Roll an expression such as "2d6+3", "1d8 + 1d6 - 1". Returns { total, parts } or null if unreadable. */
export function rollExpr(expr) {
  const src = String(expr || '').replace(/\s+/g, '').replace(/−/g, '-');
  if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/i.test(src)) return null;
  const parts = [];
  let total = 0;
  for (const m of src.matchAll(/([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/gi)) {
    if (m[3]) {
      const sign = m[1] === '-' ? -1 : 1, count = Math.min(100, +(m[2] || 1)), sides = +m[3];
      const rolls = Array.from({ length: count }, () => rollDie(sides));
      const sum = rolls.reduce((a, b) => a + b, 0) * sign;
      parts.push({ dice: `${count}d${sides}`, rolls, sign, sum });
      total += sum;
    } else if (m[5]) {
      const v = (m[4] === '-' ? -1 : 1) * +m[5];
      parts.push({ flat: v });
      total += v;
    }
  }
  return { total, parts };
}

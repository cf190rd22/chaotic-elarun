/* Tracker and bonus formulas: "3", "CHA", "PROF", "LVL*5", "LVL*2+CON", "TIER(LVL, 6:1, 14:2, 20:3)",
   "LVL >= 11 ? 3 : 2", "MAX(1, WIS)". Same syntax and results as the old sheet's evalTrackerFormula,
   but parsed safely instead of run as code. Variables are case-insensitive.

   evaluate(formula, vars, { min = 1 }) -> integer (rounded; never below `min`, never above 999;
   1 when the formula can't be read, as the old sheet did). */

const FUNCS = {
  MIN: (...a) => Math.min(...a), MAX: (...a) => Math.max(...a),
  FLOOR: (x) => Math.floor(x), CEIL: (x) => Math.ceil(x), ROUND: (x) => Math.round(x),
};

function tokenise(src) {
  const out = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(>=|<=|==|!=|&&|\|\||[-+*/()?:,<>!]))/y;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new Error('Unexpected "' + src.slice(i, i + 8) + '"');
    if (m[1] !== undefined) out.push({ t: 'num', v: +m[1] });
    else if (m[2] !== undefined) out.push({ t: 'id', v: m[2].toUpperCase() });
    else out.push({ t: 'op', v: m[3] });
    i = re.lastIndex;
  }
  return out;
}

function parse(tokens, vars) {
  let p = 0;
  const peek = () => tokens[p];
  const isOp = (v) => peek() && peek().t === 'op' && peek().v === v;
  const take = (v) => { if (!isOp(v)) throw new Error('Expected ' + v); p++; };

  function ternary() {
    const c = or();
    if (isOp('?')) { p++; const a = ternary(); take(':'); const b = ternary(); return c ? a : b; }
    return c;
  }
  function or() { let v = and(); while (isOp('||')) { p++; const r = and(); v = v || r; } return v; }
  function and() { let v = cmp(); while (isOp('&&')) { p++; const r = cmp(); v = v && r; } return v; }
  function cmp() {
    let v = add();
    while (peek() && peek().t === 'op' && ['>', '<', '>=', '<=', '==', '!='].includes(peek().v)) {
      const op = tokens[p++].v, r = add();
      v = op === '>' ? v > r : op === '<' ? v < r : op === '>=' ? v >= r : op === '<=' ? v <= r : op === '==' ? v === r : v !== r;
    }
    return v;
  }
  function add() {
    let v = mul();
    while (isOp('+') || isOp('-')) { const op = tokens[p++].v, r = mul(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  function mul() {
    let v = unary();
    while (isOp('*') || isOp('/')) { const op = tokens[p++].v, r = unary(); v = op === '*' ? v * r : v / r; }
    return v;
  }
  function unary() {
    if (isOp('-')) { p++; return -unary(); }
    if (isOp('+')) { p++; return unary(); }
    if (isOp('!')) { p++; return !unary(); }
    return primary();
  }
  function primary() {
    const tk = tokens[p++];
    if (!tk) throw new Error('Formula ends too early');
    if (tk.t === 'num') return tk.v;
    if (tk.t === 'op' && tk.v === '(') { const v = ternary(); take(')'); return v; }
    if (tk.t === 'id') {
      if (tk.v === 'TIER' && isOp('(')) {
        // TIER(value, threshold:result, ...): the first threshold the value doesn't exceed wins; past them all, the last result.
        p++;
        const val = ternary();
        let chosen, last;
        while (isOp(',')) {
          p++;
          const th = add(); take(':'); const res = add();
          last = res;
          if (chosen === undefined && val <= th) chosen = res;
        }
        take(')');
        return chosen !== undefined ? chosen : (last !== undefined ? last : 1);
      }
      if (FUNCS[tk.v] && isOp('(')) {
        p++;
        const args = [];
        if (!isOp(')')) { args.push(ternary()); while (isOp(',')) { p++; args.push(ternary()); } }
        take(')');
        return FUNCS[tk.v](...args);
      }
      if (Object.prototype.hasOwnProperty.call(vars, tk.v)) return +vars[tk.v] || 0;
      throw new Error('Unknown name ' + tk.v);
    }
    throw new Error('Unexpected "' + tk.v + '"');
  }
  const v = ternary();
  if (p < tokens.length) throw new Error('Unexpected "' + tokens[p].v + '"');
  return v;
}

/** Upper-case the variable names once so look-ups are case-insensitive. */
const upperKeys = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k.toUpperCase(), v]));

export function evaluate(formula, vars = {}, { min = 1 } = {}) {
  const src = String(formula ?? '').trim();
  if (!src) return min;
  if (/^\d+$/.test(src)) return Math.max(min, parseInt(src, 10));
  try {
    const n = Math.round(Number(parse(tokenise(src), upperKeys(vars))));
    if (!Number.isFinite(n) || n > 999) return min;
    return Math.max(min, n);
  } catch {
    return min;
  }
}

/** Like evaluate, but reports why a formula can't be read (for the tracker editor). */
export function check(formula, vars = {}) {
  try { return { ok: true, value: Math.round(Number(parse(tokenise(String(formula)), upperKeys(vars)))) }; }
  catch (err) { return { ok: false, error: err.message }; }
}

/** A player's adjustment made of the character's own numbers: "+DEX", "+PROF", "-STR", "CHA+PROF". 0 when blank or
    unreadable. Plain numbers are refused (isBonusFormula), so the result keeps up as the character changes. */
export function bonusOf(formula, vars = {}) {
  const s = String(formula ?? '').replace(/[\u2212\u2013]/g, '-').trim().replace(/^\+\s*/, '');
  if (!s) return 0;
  const r = check(s, vars);
  return r.ok && Number.isFinite(r.value) ? r.value : 0;
}
export const isBonusFormula = (formula, vars = {}) => {
  const s = String(formula ?? '').replace(/[\u2212\u2013]/g, '-').trim().replace(/^\+\s*/, '');
  return !s || (/[A-Za-z]/.test(s) && check(s, vars).ok);
};

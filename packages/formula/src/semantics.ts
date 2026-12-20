// Number semantics. The parser and compiler are shared; what +, //, **, truthiness and the
// built-in functions mean is decided here, by one of three implementations:
//   PythonSemantics  bit-for-bit what finance-o-matic's engine does today (CPython rules)
//   FloatSemantics   the proposed spec on IEEE doubles
//   DecimalSemantics the proposed spec on decimal.js (precision 28, round-half-even)
import { Decimal } from "decimal.js";
import { FormulaEvaluationError } from "./errors.js";
import type { CmpOp } from "./parser.js";

export type Thunk<V> = () => V;

export interface Semantics<V> {
  readonly name: string;
  readonly lazyCalls: boolean;           // spec: if/case/bracket only evaluate what they need
  num(raw: string, kind: "int" | "float"): V;
  bool(b: boolean): V;
  fromFloat(x: number): V;               // a variable or a resolved hist value
  fnRef(name: string): V;                // python only: a bare function name as a value
  unary(op: "-" | "+", v: V): V;
  bin(op: "+" | "-" | "*" | "/" | "//" | "%" | "**", a: V, b: V): V;
  cmp(op: CmpOp, a: V, b: V): boolean;
  truthy(v: V): boolean;
  call(name: string, args: Thunk<V>[]): V;
  result(v: V): number | string;          // the formula's final value (string for decimals)
  toFloat(v: V): number;                  // for chaining results between concepts
}

const err = (m: string) => new FormulaEvaluationError(m);
const evalErr = (m: string) => new FormulaEvaluationError(`Error while evaluating formula: ${m}`);
const stripUnderscore = (raw: string) => raw.replace(/_/g, "");

// ============================================================================ python

export class Complex {
  constructor(public re: number, public im: number) {}
}
export class FnRef {
  constructor(public name: string) {}
}
export type PyValue = bigint | number | boolean | Complex | FnRef;

const kindOf = (v: PyValue): "int" | "float" | "complex" | "fn" =>
  typeof v === "bigint" || typeof v === "boolean" ? "int" : typeof v === "number" ? "float" : v instanceof Complex ? "complex" : "fn";
const asInt = (v: PyValue): bigint => (typeof v === "boolean" ? (v ? 1n : 0n) : (v as bigint));
const MAX_FLOAT_INT = 179769313486231580793728971405303415079934132710037826936173778980444968292764750946649017977587207096330286416692887910946555547851940402630657488671505820681908902000708383676273854845817711531764475730270069855571366959622842914819860834936475292719074168444365510704342711559699508093042880177904174497791n;

function intToFloat(i: bigint): number {
  if (i > MAX_FLOAT_INT || i < -MAX_FLOAT_INT) throw evalErr("int too large to convert to float");
  return Number(i);
}
function pyFloat(v: PyValue): number {
  const k = kindOf(v);
  if (k === "int") return intToFloat(asInt(v));
  if (k === "float") return v as number;
  throw evalErr(k === "complex" ? "float() argument must be a string or a real number, not 'complex'" :
    "float() argument must be a string or a real number, not 'function'");
}
const typeName = (v: PyValue) => ({ int: typeof v === "boolean" ? "bool" : "int", float: "float", complex: "complex", fn: "function" })[kindOf(v)];

// CPython float_rem / float_divmod / float_pow, transcribed.
function floatMod(vx: number, wx: number): number {
  if (wx === 0) throw evalErr("float modulo");
  let mod = vx % wx; // JS % is C fmod
  if (mod) { if ((wx < 0) !== (mod < 0)) mod += wx; } else mod = wx < 0 ? -0 : 0;
  return mod;
}
function floatFloorDiv(vx: number, wx: number): number {
  if (wx === 0) throw evalErr("float floor division by zero");
  let mod = vx % wx;
  let div = (vx - mod) / wx;
  if (mod) { if ((wx < 0) !== (mod < 0)) { mod += wx; div -= 1.0; } }
  let floordiv: number;
  if (div) { floordiv = Math.floor(div); if (div - floordiv > 0.5) floordiv += 1.0; } else {
    const q = vx / wx; // copysign(0.0, vx / wx)
    floordiv = q < 0 || Object.is(q, -0) ? -0 : 0;
  }
  return floordiv;
}
const isOddInteger = (x: number) => Number.isInteger(x) && Math.abs(x % 2) === 1;
function floatPow(iv: number, iw: number): number | Complex {
  if (iw === 0) return 1.0;
  if (Number.isNaN(iv)) return iv;
  if (Number.isNaN(iw)) return iv === 1.0 ? 1.0 : iw;
  if (!Number.isFinite(iw)) {
    const a = Math.abs(iv);
    if (a === 1.0) return 1.0;
    return (iw > 0) === (a > 1.0) ? Math.abs(iw) : 0.0;
  }
  if (!Number.isFinite(iv)) {
    const odd = isOddInteger(iw);
    if (iw > 0) return odd ? iv : Math.abs(iv);
    return odd ? (iv < 0 ? -0 : 0) : 0.0;
  }
  if (iv === 0.0) {
    if (iw < 0.0) throw evalErr("0.0 cannot be raised to a negative power");
    return isOddInteger(iw) ? iv : 0.0;
  }
  let negate = false;
  if (iv < 0.0) {
    if (iw !== Math.floor(iw)) return complexPow(new Complex(iv, 0), new Complex(iw, 0));
    iv = -iv;
    negate = isOddInteger(iw);
  }
  if (iv === 1.0) return negate ? -1.0 : 1.0;
  let ix = Math.pow(iv, iw);
  if (!Number.isFinite(ix)) throw evalErr("(34, 'Numerical result out of range')");
  return negate ? -ix : ix;
}

// CPython complexobject.c: _Py_c_quot, c_powu/c_powi, _Py_c_pow, complex_pow
const cprod = (a: Complex, b: Complex) => new Complex(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
function cquot(a: Complex, b: Complex): Complex {
  const abr = Math.abs(b.re), abi = Math.abs(b.im);
  if (abr >= abi) {
    if (abr === 0.0) throw evalErr("complex division by zero");
    const ratio = b.im / b.re, denom = b.re + b.im * ratio;
    return new Complex((a.re + a.im * ratio) / denom, (a.im - a.re * ratio) / denom);
  }
  if (abi >= abr) {
    const ratio = b.re / b.im, denom = b.re * ratio + b.im;
    return new Complex((a.re * ratio + a.im) / denom, (a.im * ratio - a.re) / denom);
  }
  return new Complex(NaN, NaN);
}
function complexPow(a: Complex, b: Complex): Complex {
  let r: Complex;
  if (b.im === 0 && b.re === Math.floor(b.re) && Math.abs(b.re) <= 100) {
    const n = b.re;
    const powu = (x: Complex, m: number) => {
      let res = new Complex(1, 0), p = x, mask = 1;
      while (mask > 0 && m >= mask) { if (m & mask) res = cprod(res, p); mask <<= 1; p = cprod(p, p); }
      return res;
    };
    if (n > 0) r = powu(a, n);
    else {
      const d = powu(a, -n);
      if (d.re === 0 && d.im === 0) throw evalErr("0.0 to a negative or complex power");
      r = cquot(new Complex(1, 0), d);
    }
  } else if (b.re === 0 && b.im === 0) r = new Complex(1, 0);
  else if (a.re === 0 && a.im === 0) {
    if (b.im !== 0 || b.re < 0) throw evalErr("0.0 to a negative or complex power");
    r = new Complex(0, 0);
  } else {
    const vabs = Math.hypot(a.re, a.im);
    let len = Math.pow(vabs, b.re);
    const at = Math.atan2(a.im, a.re);
    let phase = at * b.re;
    if (b.im !== 0) { len /= Math.exp(at * b.im); phase += b.im * Math.log(vabs); }
    r = new Complex(len * Math.cos(phase), len * Math.sin(phase));
  }
  if (!Number.isFinite(r.re) || !Number.isFinite(r.im)) throw evalErr("complex exponentiation");
  return r;
}
const toComplex = (v: PyValue): Complex => (v instanceof Complex ? v : new Complex(pyFloat(v), 0));

// exact int-vs-float comparison, as CPython does it
function cmpReal(a: PyValue, b: PyValue): number {
  const ka = kindOf(a), kb = kindOf(b);
  if (ka === "int" && kb === "int") { const x = asInt(a), y = asInt(b); return x < y ? -1 : x > y ? 1 : 0; }
  if (ka === "float" && kb === "float") return cmpFloat(a as number, b as number);
  if (ka === "int") return -cmpIntFloat(b as number, asInt(a));
  return cmpIntFloat(a as number, asInt(b));
}
const cmpFloat = (x: number, y: number) => (Number.isNaN(x) || Number.isNaN(y) ? NaN : x < y ? -1 : x > y ? 1 : 0);
function cmpIntFloat(f: number, i: bigint): number { // sign of (f - i)
  if (Number.isNaN(f)) return NaN;
  if (!Number.isFinite(f)) return f > 0 ? 1 : -1;
  if (Number.isInteger(f)) { const fb = BigInt(f); return fb < i ? -1 : fb > i ? 1 : 0; }
  const fl = BigInt(Math.floor(f));
  return fl < i ? -1 : 1; // f is fractional: f > i iff floor(f) >= i
}

// builtin sum(values) as CPython runs it: an exact-int phase, then a float phase that (from 3.12)
// uses Neumaier compensation for float items and plain addition for int items, then generic adds.
export function pySum(vals: PyValue[], compensated: boolean, add: (a: PyValue, b: PyValue) => PyValue): PyValue {
  let i = 0;
  let total: PyValue = 0n;
  while (i < vals.length && (typeof vals[i] === "bigint" || typeof vals[i] === "boolean")) total = add(total, vals[i++]);
  if (i < vals.length) total = add(total, vals[i++]);
  if (typeof total === "number") {
    let f = total, c = 0.0;
    while (i < vals.length) {
      const item = vals[i];
      if (typeof item === "number") {
        const t = f + item;
        if (compensated) c += Math.abs(f) >= Math.abs(item) ? (f - t) + item : (item - t) + f;
        f = t;
        i++;
        continue;
      }
      if (typeof item === "bigint" || typeof item === "boolean") {
        const v = asInt(item);
        if (v >= -(2n ** 63n) && v < 2n ** 63n) { f += Number(v); i++; continue; }
      }
      break;
    }
    if (c && Number.isFinite(c)) f += c;
    total = f;
  }
  while (i < vals.length) total = add(total, vals[i++]);
  return total;
}

export const PythonSemantics: Semantics<PyValue> & { compensatedSum: boolean } = {
  name: "python",
  compensatedSum: true, // CPython >= 3.12 (finance-o-matic's Docker image and CI); set false for 3.11
  lazyCalls: false,
  num: (raw, kind) => (kind === "int" ? BigInt(stripUnderscore(raw)) : Number(stripUnderscore(raw))),
  bool: (b) => b,
  fromFloat: (x) => x,
  fnRef: (name) => new FnRef(name),
  unary(op, v) {
    const k = kindOf(v);
    if (k === "fn") throw evalErr(`bad operand type for unary ${op}: 'function'`);
    if (k === "int") return op === "-" ? -asInt(v) : asInt(v);
    if (k === "float") return op === "-" ? -(v as number) : (v as number);
    const c = v as Complex;
    return op === "-" ? new Complex(-c.re, -c.im) : c;
  },
  bin(op, a, b) {
    const ka = kindOf(a), kb = kindOf(b);
    if (ka === "fn" || kb === "fn") throw evalErr(`unsupported operand type(s) for ${op}: '${typeName(a)}' and '${typeName(b)}'`);
    if (ka === "complex" || kb === "complex") {
      const x = toComplex(a), y = toComplex(b);
      switch (op) {
        case "+": return new Complex(x.re + y.re, x.im + y.im);
        case "-": return new Complex(x.re - y.re, x.im - y.im);
        case "*": return cprod(x, y);
        case "/": return cquot(x, y);
        case "**": return complexPow(x, y);
        default: throw evalErr(`unsupported operand type(s) for ${op}: '${typeName(a)}' and '${typeName(b)}'`);
      }
    }
    if (ka === "int" && kb === "int") {
      const x = asInt(a), y = asInt(b);
      switch (op) {
        case "+": return x + y;
        case "-": return x - y;
        case "*": return x * y;
        case "/":
          if (y === 0n) throw evalErr("division by zero");
          return intToFloat(x) / intToFloat(y);
        case "//": {
          if (y === 0n) throw evalErr("integer division or modulo by zero");
          let q = x / y;
          if (x % y !== 0n && (x < 0n) !== (y < 0n)) q -= 1n;
          return q;
        }
        case "%": {
          if (y === 0n) throw evalErr("integer modulo by zero");
          let r = x % y;
          if (r !== 0n && (r < 0n) !== (y < 0n)) r += y;
          return r;
        }
        case "**":
          if (y < 0n) {
            if (x === 0n) throw evalErr("0.0 cannot be raised to a negative power");
            return floatPow(intToFloat(x), intToFloat(y));
          }
          if (y > 100000n && x !== 0n && x !== 1n && x !== -1n) throw evalErr("exponent too large for this spike");
          return x ** y;
      }
    }
    const x = pyFloat(a), y = pyFloat(b);
    switch (op) {
      case "+": return x + y;
      case "-": return x - y;
      case "*": return x * y;
      case "/": if (y === 0) throw evalErr("float division by zero"); return x / y;
      case "//": return floatFloorDiv(x, y);
      case "%": return floatMod(x, y);
      case "**": return floatPow(x, y);
    }
  },
  cmp(op, a, b) {
    const ka = kindOf(a), kb = kindOf(b);
    if (op === "==" || op === "!=") {
      let eq: boolean;
      if (ka === "fn" || kb === "fn") eq = ka === kb && (a as FnRef).name === (b as FnRef).name;
      else if (ka === "complex" || kb === "complex") { const x = toComplex(a), y = toComplex(b); eq = x.re === y.re && x.im === y.im; }
      else eq = cmpReal(a, b) === 0;
      return op === "==" ? eq : !eq;
    }
    if (ka === "fn" || kb === "fn" || ka === "complex" || kb === "complex") {
      throw evalErr(`'${op}' not supported between instances of '${typeName(a)}' and '${typeName(b)}'`);
    }
    const c = cmpReal(a, b);
    if (Number.isNaN(c)) return false;
    return op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0;
  },
  truthy(v) {
    if (typeof v === "boolean") return v;
    if (typeof v === "bigint") return v !== 0n;
    if (typeof v === "number") return v !== 0; // NaN is truthy in Python
    if (v instanceof Complex) return v.re !== 0 || v.im !== 0;
    return true;
  },
  call(name, args) {
    // Python evaluates every argument before the call (the engine's functions aren't lazy)
    const vals = args.map((a) => a());
    switch (name) {
      case "sum": return pyFloat(pySum(vals, PythonSemantics.compensatedSum, (a, b) => this.bin("+", a, b)));
      case "min": case "max": {
        if (!vals.length) throw err(`${name}() requires at least one argument`);
        let best = vals[0];
        for (const v of vals.slice(1)) if (this.cmp(name === "min" ? "<" : ">", v, best)) best = v;
        return pyFloat(best);
      }
      case "if_": return this.truthy(vals[0]) ? vals[1] : vals[2];
      case "case": {
        if (vals.length < 3 || vals.length % 2 === 0) {
          throw err("case() requires an odd number of arguments >= 3: case(cond1, val1, ..., default)");
        }
        for (let i = 0; i < vals.length - 1; i += 2) if (this.truthy(vals[i])) return pyFloat(vals[i + 1]);
        return pyFloat(vals[vals.length - 1]);
      }
      case "bracket": {
        if (vals.length < 5 || (vals.length - 2) % 3 !== 0) {
          throw err("bracket() requires: value, one or more (lo, hi, out) triplets, default");
        }
        const value = vals[0];
        for (let i = 1; i < vals.length - 1; i += 3) {
          if (this.cmp("<=", vals[i], value) && this.cmp("<", value, vals[i + 1])) return pyFloat(vals[i + 2]);
        }
        return pyFloat(vals[vals.length - 1]);
      }
      default: // hist_* that weren't resolved beforehand
        throw err("Historical formula function was not pre-resolved before evaluation.");
    }
  },
  result(v) {
    if (typeof v === "boolean") throw err("Formula result must be numeric, not boolean");
    const k = kindOf(v);
    if (k !== "int" && k !== "float") throw err("Formula result must be numeric");
    return k === "int" ? intToFloat(v as bigint) : (v as number);
  },
  toFloat(v) { return this.result(v) as number; },
};

// ============================================================================ spec: floats

type F = number | boolean;
const fnum = (v: F) => (typeof v === "boolean" ? (v ? 1 : 0) : v);

function specCall<V>(sem: Semantics<V>, name: string, args: Thunk<V>[], zero: V,
                     toV: (v: V) => V): V {
  switch (name) {
    case "sum": { let t = zero; for (const a of args) t = sem.bin("+", t, a()); return toV(t); }
    case "min": case "max": {
      if (!args.length) throw err(`${name}() requires at least one argument`);
      let best = args[0]();
      for (const a of args.slice(1)) { const v = a(); if (sem.cmp(name === "min" ? "<" : ">", v, best)) best = v; }
      return toV(best);
    }
    case "if_": return sem.truthy(args[0]()) ? args[1]() : args[2]();
    case "case": {
      if (args.length < 3 || args.length % 2 === 0) {
        throw err("case() requires an odd number of arguments >= 3: case(cond1, val1, ..., default)");
      }
      for (let i = 0; i < args.length - 1; i += 2) if (sem.truthy(args[i]())) return toV(args[i + 1]());
      return toV(args[args.length - 1]());
    }
    case "bracket": {
      if (args.length < 5 || (args.length - 2) % 3 !== 0) {
        throw err("bracket() requires: value, one or more (lo, hi, out) triplets, default");
      }
      const value = args[0]();
      for (let i = 1; i < args.length - 1; i += 3) {
        if (sem.cmp("<=", args[i](), value) && sem.cmp("<", value, args[i + 1]())) return toV(args[i + 2]());
      }
      return toV(args[args.length - 1]());
    }
    default:
      throw err("Historical formula function was not pre-resolved before evaluation.");
  }
}

export const FloatSemantics: Semantics<F> = {
  name: "spec-float",
  lazyCalls: true,
  num: (raw) => Number(stripUnderscore(raw)),
  bool: (b) => b,
  fromFloat: (x) => x,
  fnRef: (name) => { throw err(`Function '${name}' must be called`); },
  unary: (op, v) => (op === "-" ? -fnum(v) : fnum(v)),
  bin(op, a, b) {
    const x = fnum(a), y = fnum(b);
    switch (op) {
      case "+": return x + y;
      case "-": return x - y;
      case "*": return x * y;
      case "/": if (y === 0) throw evalErr("division by zero"); return x / y;
      case "//": return floatFloorDiv(x, y);
      case "%": return floatMod(x, y);
      case "**": {
        if (x < 0 && !Number.isInteger(y)) throw evalErr("negative number raised to a fractional power");
        const r = floatPow(x, y);
        return r as number;
      }
    }
  },
  cmp(op, a, b) {
    const x = fnum(a), y = fnum(b);
    switch (op) {
      case "<": return x < y; case ">": return x > y; case "<=": return x <= y;
      case ">=": return x >= y; case "==": return x === y; case "!=": return x !== y;
    }
  },
  truthy: (v) => (typeof v === "boolean" ? v : v !== 0),
  call(name, args) {
    if (name === "sum") return Number(pySum(args.map((a) => fnum(a())), true, (a, b) => Number(a) + Number(b)));
    return specCall(this, name, args, 0, (v) => fnum(v));
  },
  result(v) {
    if (typeof v === "boolean") throw err("Formula result must be numeric, not boolean");
    if (!Number.isFinite(v)) throw err("Formula result is not a finite number");
    return v;
  },
  toFloat(v) { return this.result(v) as number; },
};

// ============================================================================ spec: decimals

const D = Decimal.clone({ precision: 28, rounding: Decimal.ROUND_HALF_EVEN, modulo: Decimal.ROUND_FLOOR, toExpNeg: -30, toExpPos: 40 });
type DV = Decimal | boolean;
const dnum = (v: DV): Decimal => (typeof v === "boolean" ? new D(v ? 1 : 0) : v);

export const DecimalSemantics: Semantics<DV> = {
  name: "spec-decimal",
  lazyCalls: true,
  num(raw, kind) {
    const s = stripUnderscore(raw);
    return kind === "int" && /^0[xob]/i.test(s) ? new D(BigInt(s).toString()) : new D(s);
  },
  bool: (b) => b,
  fromFloat: (x) => new D(String(x)),
  fnRef: (name) => { throw err(`Function '${name}' must be called`); },
  unary: (op, v) => (op === "-" ? dnum(v).neg() : dnum(v)),
  bin(op, a, b) {
    const x = dnum(a), y = dnum(b);
    switch (op) {
      case "+": return x.plus(y);
      case "-": return x.minus(y);
      case "*": return x.times(y);
      case "/": if (y.isZero()) throw evalErr("division by zero"); return x.div(y);
      case "//": if (y.isZero()) throw evalErr("division by zero"); return x.minus(x.mod(y)).div(y);
      case "%": if (y.isZero()) throw evalErr("modulo by zero"); return x.mod(y);
      case "**": {
        if (x.isNeg() && !y.isInteger()) throw evalErr("negative number raised to a fractional power");
        if (x.isZero() && y.isNeg()) throw evalErr("0 cannot be raised to a negative power");
        return x.pow(y);
      }
    }
  },
  cmp(op, a, b) {
    const c = dnum(a).cmp(dnum(b));
    switch (op) {
      case "<": return c < 0; case ">": return c > 0; case "<=": return c <= 0;
      case ">=": return c >= 0; case "==": return c === 0; case "!=": return c !== 0;
    }
  },
  truthy: (v) => (typeof v === "boolean" ? v : !v.isZero()),
  call(name, args) { return specCall(this, name, args, new D(0), (v) => dnum(v)); },
  result(v) {
    if (typeof v === "boolean") throw err("Formula result must be numeric, not boolean");
    if (!v.isFinite()) throw err("Formula result is not a finite number");
    return v.toString();
  },
  toFloat(v) { return Number(this.result(v)); },
};

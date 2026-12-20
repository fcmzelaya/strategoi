// Public API, mirroring finance-o-matic's app/services/formula/engine.py:
//   parseFormula, extractReferenceNames, extractHistSpecs, histKey, evaluateExpression,
//   extractDependencyGraph, detectCycles, convertCurrency, evaluateConceptById.
// A formula is parsed once and compiled to closures; evaluation never builds or runs code text.
import { FormulaCycleError, FormulaEvaluationError } from "./errors.js";
import { parse, referenceNames, histSpecs, histSpecOf, histKey, HIST_FUNCTIONS, type Mode, type Node, type HistSpec } from "./parser.js";
import { PythonSemantics, FloatSemantics, DecimalSemantics, pySum, type Semantics } from "./semantics.js";

export { FormulaEvaluationError, FormulaSyntaxError, FormulaCycleError } from "./errors.js";
export { histKey, type HistSpec } from "./parser.js";

export type NumberMode = "python" | "spec-float" | "spec-decimal";
const SEMANTICS: Record<NumberMode, Semantics<any>> = {
  python: PythonSemantics, "spec-float": FloatSemantics, "spec-decimal": DecimalSemantics,
};
const grammarOf = (m: NumberMode): Mode => (m === "python" ? "python" : "spec");

export interface Compiled {
  source: string;
  mode: NumberMode;
  refs: Set<string>;
  hist: HistSpec[];
  // vars: concept values (and prop_* extras); hist: resolved hist_* values by histKey
  run(vars: Record<string, number>, hist?: Record<string, number> | null): number | string;
}

const cache = new Map<string, Compiled>();
export const clearFormulaCache = () => cache.clear();

export function parseFormula(source: string, mode: NumberMode = "spec-float"): Compiled {
  const key = mode + "\u0000" + source;
  const hit = cache.get(key);
  if (hit) return hit;
  const sem = SEMANTICS[mode];
  const ast = parse(source, grammarOf(mode));
  const fn = compile(ast, sem);
  const compiled: Compiled = {
    source, mode, refs: referenceNames(ast), hist: histSpecs(ast),
    run(vars, hist) {
      const scope: Scope = { vars, hist: hist && Object.keys(hist).length ? hist : null, sem };
      return sem.result(fn(scope));
    },
  };
  if (cache.size > 4096) cache.clear();
  cache.set(key, compiled);
  return compiled;
}

export const extractReferenceNames = (src: string, mode: NumberMode = "spec-float") => parseFormula(src, mode).refs;
export const extractHistSpecs = (src: string, mode: NumberMode = "spec-float") => parseFormula(src, mode).hist;

export function evaluateExpression(src: string, vars: Record<string, number>, opts: {
  mode?: NumberMode; extraVars?: Record<string, number> | null; histResolved?: Record<string, number> | null;
} = {}): number | string {
  const c = parseFormula(src, opts.mode ?? "spec-float");
  const all = opts.extraVars ? { ...vars, ...opts.extraVars } : vars;
  return c.run(all, opts.histResolved);
}

// ---------------------------------------------------------------------------- compiler

interface Scope { vars: Record<string, number>; hist: Record<string, number> | null; sem: Semantics<any> }
type Fn = (s: Scope) => any;

function compile(node: Node, sem: Semantics<any>): Fn {
  switch (node.t) {
    case "num": { const v = sem.num(node.raw, node.numKind); return () => v; }
    case "bool": { const v = sem.bool(node.value); return () => v; }
    case "str": throw new FormulaEvaluationError("string literal outside hist_*()");
    case "name": {
      const id = node.id;
      return (s) => {
        const v = s.vars[id];
        if (v !== undefined) return sem.fromFloat(v);
        if (HIST_FUNCTIONS.has(id) || ["sum", "min", "max", "if_", "case", "bracket"].includes(id)) return sem.fnRef(id);
        throw new FormulaEvaluationError(`Error while evaluating formula: name '${id}' is not defined`);
      };
    }
    case "unary": {
      const f = compile(node.operand, sem);
      if (node.op === "not") return (s) => !sem.truthy(f(s));
      const op = node.op;
      return (s) => sem.unary(op, f(s));
    }
    case "bin": {
      const l = compile(node.left, sem), r = compile(node.right, sem), op = node.op;
      return (s) => sem.bin(op, l(s), r(s));
    }
    case "boolop": {
      const fs = node.values.map((v) => compile(v, sem));
      // Python semantics: returns the deciding operand, not a boolean
      return node.op === "and"
        ? (s) => { let v; for (const f of fs) { v = f(s); if (!sem.truthy(v)) return v; } return v; }
        : (s) => { let v; for (const f of fs) { v = f(s); if (sem.truthy(v)) return v; } return v; };
    }
    case "compare": {
      const left = compile(node.left, sem), ops = node.ops, rights = node.comparators.map((c) => compile(c, sem));
      return (s) => {
        let a = left(s);
        for (let i = 0; i < ops.length; i++) {
          const b = rights[i](s);
          if (!sem.cmp(ops[i], a, b)) return false;
          a = b;
        }
        return true;
      };
    }
    case "ifexp": {
      const t = compile(node.test, sem), b = compile(node.body, sem), e = compile(node.orelse, sem);
      return (s) => (sem.truthy(t(s)) ? b(s) : e(s));
    }
    case "call": {
      if (HIST_FUNCTIONS.has(node.func)) {
        const key = histKey(histSpecOf(node));
        const name = node.func;
        // like _HistCallSubstitutor: replaced by its resolved value (0.0 if missing) when any
        // hist values were supplied; otherwise the placeholder raises
        return (s) => (s.hist ? sem.fromFloat(s.hist[key] ?? 0.0) : sem.call(name, []));
      }
      const args = node.args.map((a) => compile(a, sem));
      const name = node.func;
      return (s) => {
        if (s.vars[name] !== undefined) throw new FormulaEvaluationError(`Error while evaluating formula: '${name}' is not callable`);
        return sem.call(name, args.map((a) => () => a(s)));
      };
    }
  }
}

// ---------------------------------------------------------------------------- concept graphs

export interface ConceptIn {
  id: string; name: string; kind: "value" | "formula" | "aux" | "group";
  currency_code?: string | null; literal_value?: number | null; expression?: string | null;
  aggregate_op?: string | null;
}

export function extractDependencyGraph(concepts: ConceptIn[], mode: NumberMode = "spec-float"): Map<string, Set<string>> {
  const byName = new Map<string, ConceptIn>();
  for (const c of concepts) byName.set(c.name, c); // later duplicates win, like the dict comprehension
  const deps = new Map<string, Set<string>>();
  for (const c of byName.values()) {
    if (c.kind !== "formula" && c.kind !== "aux") { deps.set(c.id, new Set()); continue; }
    if (!c.expression) throw new FormulaEvaluationError(`Concept '${c.name}' has no expression`);
    const ids = new Set<string>();
    for (const ref of extractReferenceNames(c.expression, mode)) {
      const d = byName.get(ref);
      if (!d) throw new FormulaEvaluationError(`Unknown concept reference '${ref}' in '${c.name}'`);
      ids.add(d.id);
    }
    deps.set(c.id, ids);
  }
  return deps;
}

export function detectCycles(deps: Map<string, Set<string>>): void {
  const state = new Map<string, number>();
  const stack: string[] = [];
  const visit = (n: string) => {
    const st = state.get(n) ?? 0;
    if (st === 1) {
      const i = stack.indexOf(n);
      throw new FormulaCycleError(i >= 0 ? [...stack.slice(i), n] : [n, n]);
    }
    if (st === 2) return;
    state.set(n, 1);
    stack.push(n);
    for (const d of deps.get(n) ?? []) visit(d);
    stack.pop();
    state.set(n, 2);
  };
  for (const n of deps.keys()) visit(n);
}

export function convertCurrency(value: number, from: string, to: string, rates: Record<string, number>, base: string): number {
  if (from === to) return value;
  let inBase: number;
  if (from === base) inBase = value;
  else { const r = rates[from]; if (!r) return value; inBase = value / r; }
  if (to === base) return inBase;
  const t = rates[to];
  if (!t) return inBase;
  return inBase * t;
}

// One snapshot pass: one dependency graph, one cycle check and one memo for every target, instead
// of evaluateConceptById per target (which rebuilds all three each time). Same values: a target's
// prop_*/hist extras apply to that target's own formula only, so they never enter the shared memo.
export function evaluateConcepts(targetIds: string[], concepts: ConceptIn[], opts: {
  groupMembers?: Record<string, ConceptIn[]>; fxRates?: Record<string, number>; baseCurrency?: string;
  extras?: Record<string, { extraVars?: Record<string, number> | null; histResolved?: Record<string, number> | null }>;
  mode?: NumberMode;
} = {}): Record<string, number> {
  const mode = opts.mode ?? "spec-float";
  const out: Record<string, number> = {};
  // the shared memo lives in a closure-held evaluator: reuse evaluateConceptById's node logic
  const memoOpts = { ...opts, mode, extraVars: null, histResolved: null };
  const evalShared = makeEvaluator(concepts, memoOpts);
  for (const t of targetIds) {
    const ex = opts.extras?.[t];
    const c = evalShared.byId.get(t);
    if (c && (ex?.extraVars || ex?.histResolved) && (c.kind === "formula" || c.kind === "aux")) {
      out[t] = evalShared.formula(c, ex.extraVars ?? null, ex.histResolved ?? null);
    } else out[t] = evalShared.node(t);
  }
  return out;
}

export function evaluateConceptById(conceptId: string, concepts: ConceptIn[], opts: {
  groupMembers?: Record<string, ConceptIn[]>; fxRates?: Record<string, number>; baseCurrency?: string;
  extraVars?: Record<string, number> | null; histResolved?: Record<string, number> | null; mode?: NumberMode;
} = {}): number {
  const ev = makeEvaluator(concepts, opts, conceptId);
  return ev.node(conceptId);
}

function makeEvaluator(concepts: ConceptIn[], opts: {
  groupMembers?: Record<string, ConceptIn[]>; fxRates?: Record<string, number>; baseCurrency?: string;
  extraVars?: Record<string, number> | null; histResolved?: Record<string, number> | null; mode?: NumberMode;
}, conceptId: string | null = null) {
  const mode = opts.mode ?? "spec-float";
  const base = opts.baseCurrency ?? "USD";
  const rates = opts.fxRates ?? {};
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const byName = new Map(concepts.map((c) => [c.name, c]));
  detectCycles(extractDependencyGraph(concepts, mode));
  const memo = new Map<string, number>();
  const visiting: string[] = [];
  const cur = (c: ConceptIn) => c.currency_code || base;
  const toCur = (v: number, child: ConceptIn, parent: ConceptIn) => convertCurrency(v, cur(child), cur(parent), rates, base);

  const evalNode = (id: string): number => {
    const m = memo.get(id);
    if (m !== undefined) return m;
    if (visiting.includes(id)) throw new FormulaCycleError([...visiting.slice(visiting.indexOf(id)), id]);
    const c = byId.get(id);
    if (!c) throw new FormulaEvaluationError(`Unknown concept id '${id}'`);
    visiting.push(id);
    let result: number;
    try {
      if (c.kind === "value") {
        if (c.literal_value == null) throw new FormulaEvaluationError(`Concept '${c.name}' has no literal value`);
        result = Number(c.literal_value);
      } else if (c.kind === "formula" || c.kind === "aux") {
        if (!c.expression) throw new FormulaEvaluationError(`Concept '${c.name}' has no expression`);
        const compiled = parseFormula(c.expression, mode);
        const vars: Record<string, number> = {};
        for (const ref of compiled.refs) {
          const rc = byName.get(ref);
          if (!rc) throw new FormulaEvaluationError(`Unknown concept reference '${ref}' in '${c.name}'`);
          vars[ref] = toCur(evalNode(rc.id), rc, c);
        }
        const isTarget = id === conceptId;
        const all = isTarget && opts.extraVars ? { ...vars, ...opts.extraVars } : vars;
        const r = compiled.run(all, isTarget ? opts.histResolved : null);
        result = typeof r === "string" ? Number(r) : r;
      } else if (c.kind === "group") {
        const children = opts.groupMembers?.[id] ?? [];
        if (!children.length) throw new FormulaEvaluationError(`Group '${c.name}' has no children to aggregate`);
        const op = c.aggregate_op;
        if (op == null) throw new FormulaEvaluationError(`Group '${c.name}' has no aggregate_op set`);
        const vals = children.map((ch) => toCur(evalNode(ch.id), ch, c));
        // float(sum(child_values)): the builtin sum, compensated on Python >= 3.12 and in the spec
        const total = () => pySum(vals, mode !== "python" || PythonSemantics.compensatedSum, (a, b) => Number(a) + Number(b)) as number;
        if (op === "sum") result = total();
        else if (op === "avg") result = total() / vals.length;
        else if (op === "min") result = vals.reduce((a, b) => (b < a ? b : a));
        else if (op === "max") result = vals.reduce((a, b) => (b > a ? b : a));
        else throw new FormulaEvaluationError(`Group '${c.name}': unknown aggregate op '${op}'`);
      } else {
        throw new FormulaEvaluationError(`Concept kind '${c.kind}' is not evaluable yet`);
      }
    } finally {
      visiting.pop();
    }
    memo.set(id, result);
    return result;
  };
  const formula = (c: ConceptIn, extra: Record<string, number> | null, hist: Record<string, number> | null): number => {
    const compiled = parseFormula(c.expression!, mode);
    const vars: Record<string, number> = {};
    for (const ref of compiled.refs) { const rc = byName.get(ref)!; vars[ref] = toCur(evalNode(rc.id), rc, c); }
    const r = compiled.run(extra ? { ...vars, ...extra } : vars, hist);
    return typeof r === "string" ? Number(r) : r;
  };
  return { node: evalNode, formula, byId };
}

// Replays a golden corpus against the engine. The corpus was produced by
// running finance-o-matic's real Python engine (corpus/gen_corpus.py), so
// "passes the corpus" means "gives the same answers as production".
//
//   expressions: every case in python mode (value, error class, references, hist specs)
//   decimal:     spec-decimal against Python's decimal module
//   graphs:      evaluateConceptById on random concept graphs
//
// Each check returns the mismatches (up to a few, for the message) and the
// counts, and the test files assert there are none.
import { readFileSync } from "node:fs";
import { Decimal } from "decimal.js";
import {
  evaluateConceptById,
  evaluateExpression,
  FormulaCycleError,
  FormulaEvaluationError,
  FormulaSyntaxError,
  parseFormula,
  type ConceptIn,
} from "../src/index.js";
import { PythonSemantics } from "../src/semantics.js";

type Case = any;

export type Corpus = { expressions: Case; graphs: Case };

export function loadCorpus(suffix: "" | ".py311"): Corpus {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../corpus/${name}${suffix}.json`, import.meta.url), "utf8"));
  const corpus = { expressions: read("expressions"), graphs: read("graphs") };
  // Python 3.12 changed sum() to compensated summation; match the corpus's Python.
  PythonSemantics.compensatedSum = !/^3\.(?:[0-9]|1[01])\./.test(corpus.expressions.meta.python);
  return corpus;
}

export type Result = { total: number; mismatches: string[] };

// The corpus writes non-finite numbers and booleans as strings.
const dec = (v: any): number =>
  v === "nan" ? NaN : v === "inf" ? Infinity : v === "-inf" ? -Infinity : typeof v === "boolean" ? Number(v) : v;
const decVars = (o: Record<string, any> = {}) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, dec(v)]));

type Outcome = { value: number } | { error: "syntax" | "eval" | "cycle"; message: string };

function outcomeOf(fn: () => number | string): Outcome {
  try {
    const v = fn();
    return { value: typeof v === "string" ? Number(v) : v };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Order matters: the syntax and cycle errors are subclasses of the evaluation error.
    if (e instanceof FormulaSyntaxError) return { error: "syntax", message };
    if (e instanceof FormulaCycleError) return { error: "cycle", message };
    if (e instanceof FormulaEvaluationError) return { error: "eval", message };
    return { error: "eval", message: `UNEXPECTED ${(e as Error)?.name}: ${message}` };
  }
}

// Equal, or within 1e-12: four `**` cases differ by under one ulp because
// V8's Math.pow and C's pow round differently.
function sameValue(a: number, b: number): boolean {
  if (a === b || (Number.isNaN(a) && Number.isNaN(b))) return true;
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
}

function matches(expected: any, got: Outcome): boolean {
  if ("value" in expected) return "value" in got && sameValue(dec(expected.value), got.value);
  return "error" in got && got.error === expected.error;
}

const show = (o: any) => ("value" in o ? `value ${o.value}` : `${o.error}: ${String(o.message ?? "").slice(0, 70)}`);

function collect(): Result & { fail(line: string): void } {
  const result = {
    total: 0,
    mismatches: [] as string[],
    fail(line: string) {
      this.mismatches.push(line);
    },
  };
  return result;
}

export function checkExpressions({ expressions }: Corpus): Result {
  const r = collect();
  for (const c of expressions.cases) {
    r.total++;
    let compiled;
    try {
      compiled = parseFormula(c.expr, "python");
    } catch (e) {
      const got = outcomeOf(() => {
        throw e;
      });
      if (!matches(c.expect, got)) r.fail(`${JSON.stringify(c.expr)}: expected ${show(c.expect)}, got ${show(got)}`);
      continue;
    }
    const got = outcomeOf(() =>
      evaluateExpression(c.expr, decVars(c.vars), { mode: "python", histResolved: c.hist ? decVars(c.hist) : null }),
    );
    const refs = [...compiled.refs].sort();
    const hist = compiled.hist.map((s) => [s.func, s.concept, s.period, s.unit, s.processes]);
    if (!matches(c.expect, got)) r.fail(`${JSON.stringify(c.expr)}: expected ${show(c.expect)}, got ${show(got)}`);
    else if (c.refs && JSON.stringify(c.refs) !== JSON.stringify(refs)) r.fail(`${JSON.stringify(c.expr)}: references ${refs}`);
    else if (c.hist_specs && JSON.stringify(c.hist_specs) !== JSON.stringify(hist)) r.fail(`${JSON.stringify(c.expr)}: hist specs`);
  }
  return r;
}

export function checkDecimal({ expressions }: Corpus): Result {
  const r = collect();
  for (const c of expressions.decimal_cases) {
    r.total++;
    let got: string | undefined;
    let error: string | undefined;
    try {
      const vars = Object.fromEntries(Object.entries(c.vars).map(([k, v]) => [k, Number(v)]));
      got = evaluateExpression(c.expr, vars, { mode: "spec-decimal" }) as string;
    } catch (e) {
      error = (e as Error).message;
    }
    const ok =
      "value" in c.expect ? got !== undefined && new Decimal(got).eq(new Decimal(c.expect.value)) : error !== undefined;
    if (!ok) r.fail(`${c.expr}: expected ${JSON.stringify(c.expect)}, got ${got ?? error}`);
  }
  return r;
}

export function checkGraphs({ graphs }: Corpus): Result {
  const r = collect();
  for (const g of graphs.graphs) {
    const concepts: ConceptIn[] = g.concepts.map((c: Case) => ({ ...c }));
    const byId = new Map(concepts.map((c) => [c.id, c]));
    const members: Record<string, ConceptIn[]> = {};
    for (const c of g.concepts) if (c.kind === "group") members[c.id] = c.children.map((id: string) => byId.get(id)!);
    for (const c of g.concepts) {
      r.total++;
      const got = outcomeOf(() =>
        evaluateConceptById(c.id, concepts, {
          mode: "python",
          groupMembers: members,
          fxRates: g.fx_rates,
          baseCurrency: g.base_currency,
          extraVars: g.extra_vars,
          histResolved: Object.keys(g.hist_resolved).length ? g.hist_resolved : null,
        }),
      );
      if (!matches(g.results[c.id], got)) r.fail(`${c.name} (${c.expression ?? c.kind}): expected ${show(g.results[c.id])}, got ${show(got)}`);
    }
  }
  return r;
}

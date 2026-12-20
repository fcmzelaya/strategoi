import { describe, expect, it } from "vitest";
import { checkDecimal, checkExpressions, checkGraphs, loadCorpus } from "./corpus.js";

// Python 3.12: what finance-o-matic runs in production. Each test file runs in
// its own worker, so this file and the 3.11 one can't disturb each other's
// sum() setting.
const corpus = loadCorpus("");

describe("corpus (Python 3.12)", () => {
  it("matches the Python engine on every expression", () => {
    const { total, mismatches } = checkExpressions(corpus);
    expect(total).toBe(4185);
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it("matches Python's decimal module in spec-decimal mode", () => {
    const { total, mismatches } = checkDecimal(corpus);
    expect(total).toBe(600);
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it("matches the Python engine on every concept graph", () => {
    const { total, mismatches } = checkGraphs(corpus);
    expect(total).toBe(1291);
    expect(mismatches.slice(0, 5)).toEqual([]);
  });
});

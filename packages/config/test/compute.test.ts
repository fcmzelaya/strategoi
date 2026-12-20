import { describe, expect, it } from "vitest";
import { parseFormula } from "@strategoi/formula";
import { computeConfig, formulas, validateConfig } from "../src/index.js";

const estimate = (spec: Record<string, unknown>) => ({ kind: "Estimate", id: "site", version: 1, spec });

describe("computeConfig", () => {
  it("fills in a computed field from its formula", () => {
    const result = computeConfig(estimate({ hours: 10, rate: 50, contingency_pct: 10 }));
    expect(result.spec).toEqual({ hours: 10, rate: 50, contingency_pct: 10, cost: 550 });
  });

  it("replaces a computed value sent from outside", () => {
    const result = computeConfig(estimate({ hours: 10, rate: 50, contingency_pct: 0, cost: 1 }));
    expect(result.spec.cost).toBe(500);
  });

  it("uses exact decimals, so money doesn't drift", () => {
    // In floats 0.1 * 3 is 0.30000000000000004.
    const result = computeConfig(estimate({ hours: 3, rate: 0.1, contingency_pct: 0 }));
    expect(result.spec.cost).toBe(0.3);
  });

  it("leaves the field out while an input is missing", () => {
    const result = computeConfig(estimate({ hours: 10, contingency_pct: 0, cost: 99 }));
    expect(result.spec).toEqual({ hours: 10, contingency_pct: 0 });
  });

  it("passes through what it can't work with", () => {
    expect(computeConfig("nope")).toBe("nope");
    const pipeline = { kind: "Pipeline", id: "p", version: 1, spec: { steps: ["sources.text"] } };
    expect(computeConfig(pipeline)).toEqual(pipeline);
  });

  it("produces a config the validator accepts", () => {
    expect(validateConfig(computeConfig(estimate({ hours: 2, rate: 40, contingency_pct: 5 }))).ok).toBe(true);
  });
});

describe("formulas in the schemas", () => {
  it("all parse", () => {
    const found = formulas();
    expect(found.map((f) => `${f.kind} ${f.field}`)).toContain("Estimate spec/cost");
    for (const { formula } of found) expect(() => parseFormula(formula, "spec-decimal")).not.toThrow();
  });
});

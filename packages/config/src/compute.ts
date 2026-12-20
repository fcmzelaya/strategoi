import { evaluateExpression } from "@strategoi/formula";
import { specSchemas } from "./schemas.js";

// A schema property with "x-formula" is computed, not typed in: its value is
// the formula evaluated over the other fields of the same object. The formula
// lives in the schema (configuration), and this one function applies it
// everywhere: the browser calls it on each keystroke, the server calls it
// before saving, so a computed value from a client is never trusted.

type Schema = {
  type?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  "x-formula"?: string;
};

// Returns a new config with every computed field filled in. Anything it
// can't work with (not a config, unknown kind) comes back unchanged, so it's
// safe to call before validation.
export function computeConfig<T>(data: T): T {
  if (!isObject(data) || typeof data.kind !== "string") return data;
  const schema = specSchemas[data.kind] as Schema | undefined;
  if (!schema || !("spec" in data)) return data;
  return { ...data, spec: compute(schema, data.spec) };
}

// Lists every formula in every kind's schema, for checking they all parse.
export function formulas(): { kind: string; field: string; formula: string }[] {
  const found: { kind: string; field: string; formula: string }[] = [];
  const walk = (kind: string, schema: Schema, path: string) => {
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      const field = path ? `${path}/${key}` : key;
      if (child["x-formula"]) found.push({ kind, field, formula: child["x-formula"] });
      walk(kind, child, field);
    }
    if (schema.items) walk(kind, schema.items, `${path}/*`);
  };
  for (const [kind, schema] of Object.entries(specSchemas)) walk(kind, schema as Schema, "spec");
  return found;
}

function compute(schema: Schema, value: unknown): unknown {
  if (schema.type === "array" && schema.items && Array.isArray(value)) {
    return value.map((item) => compute(schema.items!, item));
  }
  if (schema.type !== "object" || !isObject(value)) return value;

  // Children first, so a formula can use a nested object's computed values.
  const result: Record<string, unknown> = { ...value };
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    if (key in result) result[key] = compute(child, result[key]);
  }

  // The variables a formula can use: this object's numbers and booleans.
  const vars: Record<string, number> = {};
  for (const [key, v] of Object.entries(result)) {
    if (typeof v === "number") vars[key] = v;
    if (typeof v === "boolean") vars[key] = Number(v);
  }

  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    const formula = child["x-formula"];
    if (!formula) continue;
    try {
      // spec-decimal: exact decimal arithmetic, so 0.1 + 0.2 is 0.3 (money).
      result[key] = Number(evaluateExpression(formula, vars, { mode: "spec-decimal" }));
    } catch {
      // A missing or invalid input: no value yet. The form shows it as empty.
      delete result[key];
    }
  }
  return result;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

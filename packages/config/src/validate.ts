import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import type { Envelope } from "./envelope.js";
import { specRules } from "./rules.js";
import { envelopeSchema, specSchemas } from "./schemas.js";

// allErrors: report every problem at once, not just the first one.
const ajv = new Ajv2020({ allErrors: true });
// Ajv rejects keywords it doesn't know. "x-formula" is ours: it doesn't
// check anything, it marks a computed field (see compute.ts).
ajv.addKeyword({ keyword: "x-formula", schemaType: "string" });
// compile<Envelope> makes checkEnvelope a type guard: once it returns true,
// TypeScript treats the checked value as an Envelope.
const checkEnvelope = ajv.compile<Envelope>(envelopeSchema);
const checkSpec = Object.fromEntries(
  Object.entries(specSchemas).map(([kind, schema]) => [kind, ajv.compile(schema)]),
);

// One problem, tied to the field it's about. `path` is like "spec/steps/1";
// "" means the config as a whole. A form uses it to put the message next to
// the right input.
export type Issue = { path: string; message: string };

// `errors` are the same problems as one-line strings, for logs and HTTP answers.
export type ValidationResult =
  | { ok: true; config: Envelope }
  | { ok: false; errors: string[]; issues: Issue[] };

export const kinds = Object.keys(specSchemas);

// Checks data that came from outside (a file, a request body, a form). The
// input is `unknown` because nothing about it is trusted until it passes.
// This exact function runs on the server and in the browser.
export function validateConfig(data: unknown): ValidationResult {
  if (!checkEnvelope(data)) {
    return failed(checkEnvelope.errors, "");
  }
  const checkKind = checkSpec[data.kind];
  if (!checkKind) {
    const message = `unknown kind "${data.kind}" (known: ${kinds.join(", ")})`;
    return { ok: false, errors: [`kind: ${message}`], issues: [{ path: "kind", message }] };
  }
  if (!checkKind(data.spec)) {
    return failed(checkKind.errors, "spec");
  }
  const issues = specRules[data.kind]?.(data.spec as never) ?? [];
  if (issues.length > 0) {
    return { ok: false, errors: issues.map((i) => `${i.path}: ${i.message}`), issues };
  }
  return { ok: true, config: data };
}

// The full schema of one kind: the envelope, with `spec` replaced by that
// kind's spec schema and `kind` fixed to its name. A form is drawn from this.
export function schemaFor(kind: string): object | undefined {
  const spec = specSchemas[kind];
  if (!spec) return undefined;
  return {
    ...envelopeSchema,
    properties: {
      ...envelopeSchema.properties,
      kind: { ...envelopeSchema.properties.kind, const: kind },
      spec,
    },
  };
}

// The envelope's kind and id rules, for checking a reference on its own
// (for example before it becomes part of a file path).
const kindPattern = new RegExp(envelopeSchema.properties.kind.pattern);
const idPattern = new RegExp(envelopeSchema.properties.id.pattern);

export function refErrors(ref: { kind: string; id: string }): string[] {
  const errors: string[] = [];
  if (!kindPattern.test(ref.kind)) errors.push(`kind: "${ref.kind}" must match ${kindPattern.source}`);
  if (!idPattern.test(ref.id)) errors.push(`id: "${ref.id}" must match ${idPattern.source}`);
  return errors;
}

function failed(errors: ErrorObject[] | null | undefined, prefix: string): ValidationResult {
  const list = errors ?? [];
  return { ok: false, errors: list.map((e) => describe(e, prefix)), issues: list.map((e) => toIssue(e, prefix)) };
}

const join = (...parts: string[]) => parts.filter(Boolean).join("/");

// Turns one Ajv error into a line like "spec/steps/1: must match pattern ...".
function describe(e: ErrorObject, prefix: string): string {
  const where = join(prefix, e.instancePath.slice(1)) || "(root)";
  const extra = e.keyword === "additionalProperties" ? ` "${e.params.additionalProperty}"` : "";
  return `${where}: ${e.message}${extra}`;
}

// The same error, tied to a field. Ajv reports a missing property on its
// parent object, so for "required" we point at the missing field itself.
function toIssue(e: ErrorObject, prefix: string): Issue {
  const path = join(prefix, e.instancePath.slice(1));
  if (e.keyword === "required") {
    return { path: join(path, e.params.missingProperty), message: "is required" };
  }
  if (e.keyword === "additionalProperties") {
    return { path, message: `has an unknown field "${e.params.additionalProperty}"` };
  }
  return { path, message: e.message ?? "is invalid" };
}

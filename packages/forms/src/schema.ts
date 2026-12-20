// The parts of JSON Schema the form understands. A schema is plain data, so
// the same file that the validator checks with can also describe the form.
export type JsonSchema = {
  type?: "object" | "array" | "string" | "integer" | "number" | "boolean";
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  const?: unknown;
  pattern?: string;
  minimum?: number;
  minItems?: number;
  // Our own keyword: the field is computed by this formula, not typed in.
  // The form only shows it; whoever owns the value (the page, the server)
  // runs the formula.
  "x-formula"?: string;
};

// A problem to show next to a field. `path` is like "spec/steps/1";
// "" is the whole value. Same shape as @strategoi/config's Issue.
export type Issue = { path: string; message: string };

// What a new, empty value of a schema looks like (for "Add" in a list).
export function emptyValue(schema: JsonSchema): unknown {
  switch (schema.type) {
    case "object":
      return {};
    case "array":
      return [];
    case "string":
      return "";
    case "boolean":
      return false;
    default:
      return undefined;
  }
}

export const joinPath = (parent: string, key: string | number) => (parent ? `${parent}/${key}` : String(key));

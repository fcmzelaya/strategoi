import type { ReactNode } from "react";
import { emptyValue, joinPath, type Issue, type JsonSchema } from "./schema.js";

// Draws a form for any JSON Schema. It's a *controlled* form: it never keeps
// its own copy of the data. The parent passes `value` in, every keystroke
// calls `onChange` with a whole new value, and the parent stores it and
// passes it back. So the parent always holds the one true JSON object.
export type SchemaFormProps = {
  schema: object;
  value: unknown;
  onChange: (value: unknown) => void;
  issues?: Issue[];
  // Paths shown but not editable, like "id" when editing a saved config.
  readOnly?: string[];
};

export function SchemaForm({ schema, value, onChange, issues = [], readOnly = [] }: SchemaFormProps) {
  const form: FormContext = { issues, readOnly };
  return (
    <div className="schema-form">
      <Messages form={form} path="" />
      <Field schema={schema as JsonSchema} value={value} onChange={onChange} path="" name="" required form={form} />
    </div>
  );
}

type FormContext = { issues: Issue[]; readOnly: string[] };

type FieldProps = {
  schema: JsonSchema;
  value: unknown;
  onChange: (value: unknown) => void;
  path: string;
  name: string;
  required: boolean;
  form: FormContext;
};

// Picks the right input for the schema's type. Objects and arrays render
// more Fields inside them, so the form follows the schema's shape at any depth.
function Field(props: FieldProps) {
  const { schema, value, path, form } = props;

  const formula = schema["x-formula"];
  if (formula) {
    return (
      <Row {...props}>
        <span className="computed">
          <output id={fieldId(path)}>{value === undefined ? "—" : String(value)}</output>
          <code>= {formula}</code>
        </span>
      </Row>
    );
  }
  if (schema.const !== undefined || form.readOnly.includes(path)) {
    return (
      <Row {...props}>
        <output id={fieldId(path)}>{String(value ?? schema.const ?? "")}</output>
      </Row>
    );
  }
  switch (schema.type) {
    case "object":
      return <ObjectField {...props} />;
    case "array":
      return <ArrayField {...props} />;
    case "boolean":
      return (
        <Row {...props}>
          <input id={fieldId(path)} type="checkbox" checked={value === true} onChange={(e) => props.onChange(e.target.checked)} />
        </Row>
      );
    case "integer":
    case "number":
      return (
        <Row {...props}>
          <input
            id={fieldId(path)}
            type="number"
            value={typeof value === "number" ? value : ""}
            // An empty box means "no value", which the validator reports if it's required.
            onChange={(e) => props.onChange(e.target.value === "" ? undefined : Number(e.target.value))}
            {...invalid(form, path)}
          />
        </Row>
      );
    case "string":
      return (
        <Row {...props}>
          <input
            id={fieldId(path)}
            type="text"
            value={typeof value === "string" ? value : ""}
            // An optional field left empty is removed rather than saved as "".
            onChange={(e) => props.onChange(e.target.value === "" && !props.required ? undefined : e.target.value)}
            {...invalid(form, path)}
          />
        </Row>
      );
    default:
      return (
        <Row {...props}>
          <pre>{JSON.stringify(value, null, 2)}</pre>
        </Row>
      );
  }
}

function ObjectField({ schema, value, onChange, path, name, form }: FieldProps) {
  const object = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;

  // Changing one property makes a new object with that one property replaced.
  // The old object is never modified; React compares old and new to redraw.
  // Keys follow the schema's order, so a saved file always reads the same way.
  const setProperty = (key: string, next: unknown) => {
    const updated: Record<string, unknown> = { ...object, [key]: next };
    if (next === undefined) delete updated[key];
    const order = new Set([...Object.keys(schema.properties ?? {}), ...Object.keys(updated)]);
    onChange(Object.fromEntries([...order].filter((k) => k in updated).map((k) => [k, updated[k]])));
  };

  const fields = Object.entries(schema.properties ?? {}).map(([key, child]) => (
    <Field
      key={key}
      schema={child}
      value={object[key]}
      onChange={(next) => setProperty(key, next)}
      path={joinPath(path, key)}
      name={key}
      required={schema.required?.includes(key) ?? false}
      form={form}
    />
  ));

  // The top-level object is the form itself; nested ones get a box and a title.
  if (path === "") return <>{fields}</>;
  return (
    <fieldset>
      <legend>{schema.title ?? name}</legend>
      {schema.description && <p className="description">{schema.description}</p>}
      <Messages form={form} path={path} />
      {fields}
    </fieldset>
  );
}

function ArrayField({ schema, value, onChange, path, name, form }: FieldProps) {
  const items = Array.isArray(value) ? value : [];
  const itemSchema = schema.items ?? {};

  const setItem = (index: number, next: unknown) => onChange(items.map((item, i) => (i === index ? next : item)));
  const removeItem = (index: number) => onChange(items.filter((_, i) => i !== index));
  const addItem = () => onChange([...items, emptyValue(itemSchema)]);

  return (
    <fieldset>
      <legend>{schema.title ?? name}</legend>
      {schema.description && <p className="description">{schema.description}</p>}
      <Messages form={form} path={path} />
      <ol>
        {items.map((item, index) => (
          <li key={index}>
            <Field
              schema={itemSchema}
              value={item}
              onChange={(next) => setItem(index, next)}
              path={joinPath(path, index)}
              name={`${name} ${index + 1}`}
              required
              form={form}
            />
            <button type="button" onClick={() => removeItem(index)} aria-label={`Remove ${name} ${index + 1}`}>
              Remove
            </button>
          </li>
        ))}
      </ol>
      <button type="button" onClick={addItem}>
        Add {name}
      </button>
    </fieldset>
  );
}

// A label, the input, help text and any problems for one field.
function Row({ schema, path, name, required, form, children }: FieldProps & { children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={fieldId(path)}>
        {schema.title ?? name}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      {children}
      {schema.description && <p className="description">{schema.description}</p>}
      <Messages form={form} path={path} />
    </div>
  );
}

function Messages({ form, path }: { form: FormContext; path: string }) {
  const mine = form.issues.filter((issue) => issue.path === path);
  if (mine.length === 0) return null;
  return (
    <ul className="issues" id={`${fieldId(path)}-issues`}>
      {mine.map((issue) => (
        <li key={issue.message}>{issue.message}</li>
      ))}
    </ul>
  );
}

const fieldId = (path: string) => `field-${path || "root"}`;

// Marks an input as invalid for screen readers and links it to its messages.
function invalid(form: FormContext, path: string) {
  const has = form.issues.some((issue) => issue.path === path);
  return has ? { "aria-invalid": true, "aria-describedby": `${fieldId(path)}-issues` } : {};
}

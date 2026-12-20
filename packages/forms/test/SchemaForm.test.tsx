import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { SchemaForm, type Issue } from "../src/index.js";

// A small schema shaped like a config: some plain fields and a list.
const schema = {
  type: "object",
  required: ["id", "version", "spec"],
  properties: {
    kind: { type: "string", const: "Pipeline" },
    id: { type: "string" },
    version: { type: "integer" },
    label: { type: "string" },
    spec: {
      type: "object",
      required: ["steps"],
      properties: { steps: { type: "array", items: { type: "string" } } },
    },
  },
};

const start = { kind: "Pipeline", id: "p", version: 1, spec: { steps: ["sources.text"] } };

// The form is controlled, so a test needs a parent that holds the value,
// just like a real page does. `seen` records every value the form produced.
function Harness({ seen, issues }: { seen: (value: unknown) => void; issues?: Issue[] }) {
  const [value, setValue] = useState<unknown>(start);
  return (
    <SchemaForm
      schema={schema}
      value={value}
      issues={issues}
      readOnly={["id"]}
      onChange={(next) => {
        seen(next);
        setValue(next);
      }}
    />
  );
}

afterEach(cleanup);

describe("SchemaForm", () => {
  it("draws one input per field, filled from the value", () => {
    render(<Harness seen={() => {}} />);
    expect(screen.getByLabelText(/version/)).toHaveProperty("value", "1");
    expect(screen.getByLabelText(/^steps 1/)).toHaveProperty("value", "sources.text");
  });

  it("shows fixed and read-only fields as text, not inputs", () => {
    render(<Harness seen={() => {}} />);
    expect(screen.getByLabelText(/kind/).tagName).toBe("OUTPUT");
    expect(screen.getByLabelText(/id/).tagName).toBe("OUTPUT");
  });

  it("turns typing into a new JSON value", () => {
    const seen = vi.fn();
    render(<Harness seen={seen} />);
    fireEvent.change(screen.getByLabelText(/label/), { target: { value: "My pipeline" } });
    expect(seen).toHaveBeenLastCalledWith({ ...start, label: "My pipeline" });
    // toEqual ignores key order, so check it separately: schema order, label before spec.
    expect(Object.keys(seen.mock.lastCall![0])).toEqual(["kind", "id", "version", "label", "spec"]);
  });

  it("removes an optional field that is emptied", () => {
    const seen = vi.fn();
    render(<Harness seen={seen} />);
    const label = screen.getByLabelText(/label/);
    fireEvent.change(label, { target: { value: "x" } });
    fireEvent.change(label, { target: { value: "" } });
    expect(seen).toHaveBeenLastCalledWith(start);
  });

  it("stores numbers as numbers", () => {
    const seen = vi.fn();
    render(<Harness seen={seen} />);
    fireEvent.change(screen.getByLabelText(/version/), { target: { value: "2" } });
    expect(seen).toHaveBeenLastCalledWith({ ...start, version: 2 });
  });

  it("adds and removes list items", () => {
    const seen = vi.fn();
    render(<Harness seen={seen} />);
    fireEvent.click(screen.getByRole("button", { name: "Add steps" }));
    expect(seen).toHaveBeenLastCalledWith({ ...start, spec: { steps: ["sources.text", ""] } });
    fireEvent.click(screen.getByRole("button", { name: "Remove steps 1" }));
    expect(seen).toHaveBeenLastCalledWith({ ...start, spec: { steps: [""] } });
  });

  it("shows each issue next to its field", () => {
    render(<Harness seen={() => {}} issues={[{ path: "spec/steps/0", message: "must match pattern" }]} />);
    const input = screen.getByLabelText(/^steps 1/);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("must match pattern")).toBeTruthy();
  });

  it("shows a computed field and its formula, with nothing to type in", () => {
    const computed = {
      type: "object",
      properties: { a: { type: "number" }, total: { type: "number", "x-formula": "a * 2" } },
    };
    render(<SchemaForm schema={computed} value={{ a: 2, total: 4 }} onChange={() => {}} />);
    expect(screen.getByLabelText(/total/).tagName).toBe("OUTPUT");
    expect(screen.getByLabelText(/total/).textContent).toBe("4");
    expect(screen.getByText("= a * 2")).toBeTruthy();
  });
});

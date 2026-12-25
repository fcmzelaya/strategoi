import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { App } from "../src/App";

// A pretend server: instead of the network, fetch answers from this table.
// The component can't tell the difference, so we test it without the API.
const pipeline = {
  kind: "Pipeline",
  id: "text-to-svg",
  version: 1,
  label: "Text to SVG",
  spec: { steps: ["sources.text_file", "transforms.text_to_shapes", "sinks.svg_file"] },
};

function fakeServer(routes: Record<string, unknown>) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    // A PUT answers with what it was sent, like the real server does.
    if (init?.method === "PUT") return Response.json(JSON.parse(String(init.body)));
    const body = routes[url];
    if (body === undefined) return new Response("{}", { status: 404, statusText: "Not Found" });
    return Response.json(body);
  });
}

const withPipeline = () =>
  fakeServer({
    "/api/configs": [{ kind: "Pipeline", id: "text-to-svg" }],
    "/api/configs/Pipeline/text-to-svg": pipeline,
  });

async function openPipeline() {
  render(<App />);
  // findBy… waits for the text to appear (the fetch is async).
  fireEvent.click(await screen.findByRole("button", { name: /text-to-svg/ }));
  await screen.findByRole("heading", { name: "Text to SVG" });
}

afterEach(() => {
  cleanup(); // remove what the test rendered
  vi.unstubAllGlobals(); // put the real fetch back
});

describe("App", () => {
  it("lists configs and opens the one you click in a form", async () => {
    vi.stubGlobal("fetch", withPipeline());
    await openPipeline();
    expect(screen.getByDisplayValue("transforms.text_to_shapes")).toBeTruthy();
  });

  it("saves the edited config as JSON with a PUT", async () => {
    const fetch = withPipeline();
    vi.stubGlobal("fetch", fetch);
    await openPipeline();

    fireEvent.change(screen.getByLabelText(/label/), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");

    const [url, init] = fetch.mock.lastCall!;
    expect(url).toBe("/api/configs/Pipeline/text-to-svg");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ ...pipeline, label: "Renamed" });
  });

  it("checks the form with the shared validator before saving", async () => {
    vi.stubGlobal("fetch", withPipeline());
    await openPipeline();

    fireEvent.change(screen.getByDisplayValue("transforms.text_to_shapes"), { target: { value: "tokenizer" } });

    expect(screen.getByText(/must match pattern/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  });

  it("recomputes a formula field as you type", async () => {
    const estimate = {
      kind: "Estimate",
      id: "website",
      version: 1,
      label: "Website rebuild",
      spec: { hours: 40, rate: 105, contingency_pct: 10, cost: 4620 },
    };
    vi.stubGlobal(
      "fetch",
      fakeServer({
        "/api/configs": [{ kind: "Estimate", id: "website" }],
        "/api/configs/Estimate/website": estimate,
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /website/ }));
    await screen.findByRole("heading", { name: "Website rebuild" });
    expect(screen.getByLabelText(/Cost/).textContent).toBe("4620");

    fireEvent.change(screen.getByLabelText(/Hours/), { target: { value: "50" } });
    expect(screen.getByLabelText(/Cost/).textContent).toBe("5775"); // 50 × 105 × 1.10

    fireEvent.change(screen.getByLabelText(/Hours/), { target: { value: "" } });
    expect(screen.getByLabelText(/Cost/).textContent).toBe("—");
  });

  it("makes a graph copy of a pipeline, edits a node, and saves it", async () => {
    // This fake server remembers what was PUT, so the copy can be loaded back.
    const store: Record<string, unknown> = { "/api/configs/Pipeline/text-to-svg": pipeline };
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") store[url] = JSON.parse(String(init.body));
      if (url === "/api/configs") {
        return Response.json(Object.keys(store).map((key) => ({ kind: key.split("/")[3], id: key.split("/")[4] })));
      }
      return url in store ? Response.json(store[url]) : new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetch);
    await openPipeline();

    fireEvent.click(screen.getByRole("button", { name: "Make a graph copy" }));
    const node = await screen.findByRole("button", { name: "Node svg_file" });
    expect(store["/api/configs/Pipeline/text-to-svg"]).toEqual(pipeline);

    fireEvent.keyDown(node, { key: "Enter" }); // select it
    fireEvent.change(screen.getByLabelText(/kind/), { target: { value: "Not a kind" } });
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText(/kind/), { target: { value: "sinks.json_file" } });

    // The form view edits the same draft.
    fireEvent.click(screen.getByRole("button", { name: "Form" }));
    expect(screen.getByDisplayValue("sinks.json_file")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(store["/api/configs/Graph/text-to-svg"]).toMatchObject({
      kind: "Graph",
      spec: { nodes: [{ id: "text_file" }, { id: "text_to_shapes" }, { id: "svg_file", kind: "sinks.json_file" }] },
    });
  });

  it("says so when nothing is saved", async () => {
    vi.stubGlobal("fetch", fakeServer({ "/api/configs": [] }));
    render(<App />);
    expect(await screen.findByText("No configs saved yet.")).toBeTruthy();
  });

  it("shows an error when the server is down", async () => {
    vi.stubGlobal("fetch", fakeServer({}));
    render(<App />);
    expect(await screen.findByText(/404 Not Found for \/configs/)).toBeTruthy();
  });
});

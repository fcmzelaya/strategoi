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
  return vi.fn(async (url: string) => {
    const body = routes[url];
    if (body === undefined) return new Response("{}", { status: 404, statusText: "Not Found" });
    return Response.json(body);
  });
}

afterEach(() => {
  cleanup(); // remove what the test rendered
  vi.unstubAllGlobals(); // put the real fetch back
});

describe("App", () => {
  it("lists configs and shows the one you click", async () => {
    vi.stubGlobal(
      "fetch",
      fakeServer({
        "/api/configs": [{ kind: "Pipeline", id: "text-to-svg" }],
        "/api/configs/Pipeline/text-to-svg": pipeline,
      }),
    );
    render(<App />);

    // findBy… waits for the text to appear (the fetch is async).
    fireEvent.click(await screen.findByRole("button", { name: /text-to-svg/ }));

    expect(await screen.findByRole("heading", { name: "Text to SVG" })).toBeTruthy();
    expect(screen.getByText(/transforms\.text_to_shapes/)).toBeTruthy();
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

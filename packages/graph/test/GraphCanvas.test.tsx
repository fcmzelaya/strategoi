import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type { GraphSpec } from "@strategoi/config";
import { GraphCanvas, graphFromSteps, type Selection } from "../src/index.js";

// The parent that owns the graph, like the real page. `latest` is its value.
let latest: GraphSpec;
let selected: Selection;
function Harness() {
  const [graph, setGraph] = useState(graphFromSteps(["sources.text", "transforms.tokenizer", "sinks.svg"]));
  const [selection, setSelection] = useState<Selection>(null);
  latest = graph;
  selected = selection;
  return <GraphCanvas graph={graph} onChange={setGraph} selection={selection} onSelect={setSelection} />;
}

// Capturing needs a real pointer, and simulated events have none.
Element.prototype.setPointerCapture = () => {};

beforeEach(() => void render(<Harness />));
afterEach(cleanup);

const button = (name: string) => screen.getByRole("button", { name });
const position = (id: string) => {
  const { x, y } = latest.nodes.find((n) => n.id === id)!;
  return [x, y];
};

describe("GraphCanvas", () => {
  it("draws every node and connection", () => {
    expect(button("Node text")).toBeTruthy();
    expect(button("Connection tokenizer to svg")).toBeTruthy();
  });

  it("drags a node by as much as the pointer moved, until release", () => {
    const node = button("Node text");
    fireEvent.pointerDown(node, { clientX: 50, clientY: 50 });
    fireEvent.pointerMove(node, { clientX: 80, clientY: 60 });
    fireEvent.pointerMove(node, { clientX: 150, clientY: 70 });
    fireEvent.pointerUp(node);
    fireEvent.pointerMove(node, { clientX: 400, clientY: 400 });
    expect(position("text")).toEqual([124, 44]);
    expect(selected).toEqual({ node: "text" });
  });

  it("connects by dragging from a handle to another node", () => {
    fireEvent.pointerDown(button("Connect from text"));
    fireEvent.pointerUp(button("Node svg"));
    expect(latest.edges).toContainEqual({ from: "text", to: "svg" });
    expect(position("svg")).toEqual([24, 216]); // it connected, it didn't move
  });

  it("connects by clicking a handle, then a node", () => {
    fireEvent.pointerDown(button("Connect from text"));
    fireEvent.pointerUp(button("Connect from text"));
    expect(screen.getByRole("status").textContent).toContain('Connecting from "text"');
    fireEvent.pointerDown(button("Node svg"));
    fireEvent.pointerUp(button("Node svg"));
    expect(latest.edges).toHaveLength(3);
  });

  it("cancels a connection with Escape", () => {
    fireEvent.keyDown(button("Connect from text"), { key: "Enter" });
    fireEvent.keyDown(button("Connect from text"), { key: "Escape" });
    fireEvent.keyDown(button("Node svg"), { key: "Enter" });
    expect(latest.edges).toHaveLength(2);
  });

  it("works from the keyboard: move, connect, delete", () => {
    fireEvent.keyDown(button("Node text"), { key: "ArrowRight" });
    expect(position("text")).toEqual([34, 24]);
    fireEvent.keyDown(button("Connect from text"), { key: "Enter" });
    fireEvent.keyDown(button("Node svg"), { key: "Enter" });
    expect(latest.edges).toHaveLength(3);
    fireEvent.keyDown(button("Connection text to svg"), { key: "Delete" });
    expect(latest.edges).toHaveLength(2);
    fireEvent.keyDown(button("Node tokenizer"), { key: "Delete" });
    expect(latest).toMatchObject({ nodes: [{ id: "text" }, { id: "svg" }], edges: [] });
  });
});

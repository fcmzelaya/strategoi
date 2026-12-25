import { describe, expect, it } from "vitest";
import { validateConfig, type GraphSpec } from "@strategoi/config";
import { addNode, connect, disconnect, graphFromSteps, moveNode, removeNode } from "../src/index.js";

const start = graphFromSteps(["sources.text", "transforms.tokenizer", "sinks.svg"]);
const valid = (spec: GraphSpec) => validateConfig({ kind: "Graph", id: "g", version: 1, spec }).ok;

describe("graph operations", () => {
  it("turns a pipeline's steps into a connected, valid graph", () => {
    expect(start.nodes.map((n) => [n.id, n.kind])).toEqual([
      ["text", "sources.text"],
      ["tokenizer", "transforms.tokenizer"],
      ["svg", "sinks.svg"],
    ]);
    expect(start.edges).toEqual([{ from: "text", to: "tokenizer" }, { from: "tokenizer", to: "svg" }]);
    expect(valid(start)).toBe(true);
  });

  it("gives repeated steps different ids", () => {
    const graph = graphFromSteps(["transforms.clean", "transforms.clean"]);
    expect(graph.nodes.map((n) => n.id)).toEqual(["clean", "clean-2"]);
    expect(valid(graph)).toBe(true);
  });

  it("moves a node without touching the original", () => {
    const moved = moveNode(start, "text", 100.6, -20);
    expect(moved.nodes[0]).toMatchObject({ x: 101, y: 0 });
    expect(start.nodes[0]).toMatchObject({ x: 24, y: 24 });
  });

  it("removes a node together with its edges", () => {
    const graph = removeNode(start, "tokenizer");
    expect(graph.edges).toEqual([]);
    expect(valid(graph)).toBe(true);
  });

  it("connects once, and never a node to itself", () => {
    const graph = connect(start, "text", "svg");
    expect(graph.edges).toHaveLength(3);
    expect(connect(graph, "text", "svg")).toBe(graph);
    expect(connect(graph, "text", "text")).toBe(graph);
    expect(disconnect(graph, { from: "text", to: "svg" })).toEqual(start);
  });

  it("adds valid nodes, also to an empty graph", () => {
    const graph = addNode(addNode({ nodes: [], edges: [] }, "step"), "step");
    expect(graph.nodes.map((n) => n.id)).toEqual(["node", "node-2"]);
    expect(valid(graph)).toBe(true);
  });
});

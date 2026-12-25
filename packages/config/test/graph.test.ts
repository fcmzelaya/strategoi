import { describe, expect, it } from "vitest";
import { validateConfig, type GraphEdge } from "../src/index.js";

const node = (id: string) => ({ id, kind: "transforms.tokenizer", x: 0, y: 0 });
const graph = (ids: string[], edges: GraphEdge[]) =>
  validateConfig({ kind: "Graph", id: "g", version: 1, spec: { nodes: ids.map(node), edges } });
const errors = (result: ReturnType<typeof validateConfig>) => (result.ok ? [] : result.errors);

describe("Graph rules", () => {
  it("accepts branches and loops", () => {
    const edges = [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "c", to: "a" }];
    expect(graph(["a", "b", "c"], edges).ok).toBe(true);
  });

  it("rejects an edge to a node that doesn't exist", () => {
    expect(errors(graph(["a"], [{ from: "a", to: "gone" }]))).toEqual(['spec/edges/0/to: no node has the id "gone"']);
  });

  it("rejects two nodes with one id", () => {
    expect(errors(graph(["a", "a"], []))).toEqual(['spec/nodes/1/id: "a" is used by another node']);
  });

  it("rejects self-connections and repeated edges", () => {
    const edges = [{ from: "a", to: "a" }, { from: "a", to: "b" }, { from: "a", to: "b" }];
    expect(errors(graph(["a", "b"], edges))).toEqual([
      "spec/edges/0: connects a node to itself",
      "spec/edges/2: repeats a → b",
    ]);
  });
});

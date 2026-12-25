import type { GraphEdge, GraphNode, GraphSpec } from "@strategoi/config";

// Every edit to a graph is a function here: old graph in, new graph out. They
// never change their input and know nothing about React or SVG, so they're
// easy to test, and the server could use them too.

export function moveNode(graph: GraphSpec, id: string, x: number, y: number): GraphSpec {
  // Whole pixels keep the saved YAML readable; the canvas starts at 0,0.
  const position = { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) };
  return { ...graph, nodes: graph.nodes.map((node) => (node.id === id ? { ...node, ...position } : node)) };
}

// Swaps in an edited node. The id stays the same, so its edges still fit.
export function replaceNode(graph: GraphSpec, next: GraphNode): GraphSpec {
  return { ...graph, nodes: graph.nodes.map((node) => (node.id === next.id ? next : node)) };
}

export function addNode(graph: GraphSpec, kind: string): GraphSpec {
  const bottom = Math.max(MARGIN - ROW, ...graph.nodes.map((node) => node.y));
  const node = { id: freeId(graph.nodes, "node"), kind, x: MARGIN, y: bottom + ROW };
  return { ...graph, nodes: [...graph.nodes, node] };
}

// Removes a node and every edge that touches it, so no edge is left dangling.
export function removeNode(graph: GraphSpec, id: string): GraphSpec {
  return {
    nodes: graph.nodes.filter((node) => node.id !== id),
    edges: graph.edges.filter((edge) => edge.from !== id && edge.to !== id),
  };
}

// Connecting a node to itself, or twice to the same node, changes nothing.
export function connect(graph: GraphSpec, from: string, to: string): GraphSpec {
  if (from === to || graph.edges.some((edge) => sameEdge(edge, { from, to }))) return graph;
  return { ...graph, edges: [...graph.edges, { from, to }] };
}

export function disconnect(graph: GraphSpec, edge: GraphEdge): GraphSpec {
  return { ...graph, edges: graph.edges.filter((other) => !sameEdge(other, edge)) };
}

// A pipeline's list of steps as a graph: one node per step, top to bottom,
// each connected to the next.
export function graphFromSteps(steps: string[]): GraphSpec {
  const nodes: GraphNode[] = [];
  steps.forEach((step, i) => {
    const name = step.split(".").at(-1) || "step";
    nodes.push({ id: freeId(nodes, name), kind: step, x: MARGIN, y: MARGIN + i * ROW });
  });
  const edges = nodes.slice(1).map((node, i) => ({ from: nodes[i]!.id, to: node.id }));
  return { nodes, edges };
}

export const sameEdge = (a: GraphEdge, b: GraphEdge) => a.from === b.from && a.to === b.to;

const MARGIN = 24;
const ROW = 96;

// "tokenizer", then "tokenizer-2", "tokenizer-3", ...
function freeId(nodes: GraphNode[], base: string): string {
  const taken = new Set(nodes.map((node) => node.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

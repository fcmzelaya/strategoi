import type { GraphSpec } from "./envelope.js";
import type { Issue } from "./validate.js";

// Some rules compare one part of a config with another, which JSON Schema
// can't express: "an edge must point at a node that exists". Those are
// functions here, one per kind that needs them. They run after the schema
// passed, so they can rely on the spec's shape.
export const specRules: Record<string, (spec: never) => Issue[]> = {
  Graph: graphRules,
};

function graphRules({ nodes, edges }: GraphSpec): Issue[] {
  const issues: Issue[] = [];

  const ids = new Set<string>();
  nodes.forEach((node, i) => {
    if (ids.has(node.id)) issues.push({ path: `spec/nodes/${i}/id`, message: `"${node.id}" is used by another node` });
    ids.add(node.id);
  });

  const seen = new Set<string>();
  edges.forEach((edge, i) => {
    for (const end of ["from", "to"] as const) {
      if (!ids.has(edge[end])) issues.push({ path: `spec/edges/${i}/${end}`, message: `no node has the id "${edge[end]}"` });
    }
    if (edge.from === edge.to) issues.push({ path: `spec/edges/${i}`, message: "connects a node to itself" });
    const key = `${edge.from} ${edge.to}`; // ids can't contain spaces
    if (seen.has(key)) issues.push({ path: `spec/edges/${i}`, message: `repeats ${edge.from} → ${edge.to}` });
    seen.add(key);
  });
  return issues;
}

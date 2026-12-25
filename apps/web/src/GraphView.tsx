import { useState } from "react";
import { schemaFor, type GraphNode, type GraphSpec, type Issue } from "@strategoi/config";
import { SchemaForm, type JsonSchema } from "@strategoi/forms";
import { addNode, disconnect, GraphCanvas, removeNode, replaceNode, type Selection } from "@strategoi/graph";

type Props = { spec: unknown; onChange: (spec: GraphSpec) => void; issues: Issue[] };

// The graph view of a config: the canvas, plus a small form for the selected
// node. That form is the same SchemaForm, given only the node's part of the
// schema, so a new node field in the schema shows up here by itself.
export function GraphView({ spec, onChange, issues }: Props) {
  const [selection, setSelection] = useState<Selection>(null);
  if (!isDrawable(spec)) return <p className="error">This graph can't be drawn yet. Fix it in the form view.</p>;

  // Look the node up on every render: the selection may point at one that's gone.
  const index = selection && "node" in selection ? spec.nodes.findIndex((node) => node.id === selection.node) : -1;
  const node = spec.nodes[index];
  const edge = selection && "edge" in selection ? selection.edge : null;

  // Problems with the selected node go next to its fields; the rest are listed.
  const prefix = `spec/nodes/${index}/`;
  const isMine = (issue: Issue) => node !== undefined && issue.path.startsWith(prefix);
  const mine = issues.filter(isMine).map((issue) => ({ ...issue, path: issue.path.slice(prefix.length) }));
  const others = issues.filter((issue) => !isMine(issue));

  return (
    <div className="graph-view">
      <GraphCanvas graph={spec} onChange={onChange} selection={selection} onSelect={setSelection} />
      <div className="actions">
        <button
          type="button"
          onClick={() => {
            const next = addNode(spec, "step");
            onChange(next);
            setSelection({ node: next.nodes.at(-1)!.id }); // ready to edit in the form below
          }}
        >
          Add node
        </button>
        {node && (
          <button type="button" onClick={() => onChange(removeNode(spec, node.id))}>
            Delete node
          </button>
        )}
        {edge && (
          <button
            type="button"
            onClick={() => {
              onChange(disconnect(spec, edge));
              setSelection(null);
            }}
          >
            Delete connection
          </button>
        )}
      </div>
      {node && (
        <fieldset>
          <legend>Selected node</legend>
          <SchemaForm
            schema={nodeSchema}
            value={node}
            onChange={(next) => onChange(replaceNode(spec, next as GraphNode))}
            issues={mine}
            readOnly={["id"]} // connections refer to it
          />
        </fieldset>
      )}
      {others.length > 0 && (
        <ul className="issues">
          {others.map((issue) => (
            <li key={`${issue.path} ${issue.message}`}>
              {issue.path}: {issue.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const nodeSchema = (schemaFor("Graph") as JsonSchema).properties!.spec!.properties!.nodes!.items!;

// A draft can be half-finished (the form view allows it). Drawing only needs
// ids and positions, so check just that; the validator reports the rest.
function isDrawable(spec: unknown): spec is GraphSpec {
  const { nodes, edges } = (spec ?? {}) as Partial<GraphSpec>;
  return (
    Array.isArray(nodes) &&
    Array.isArray(edges) &&
    nodes.every((n) => typeof n?.id === "string" && Number.isFinite(n.x) && Number.isFinite(n.y)) &&
    new Set(nodes.map((n) => n.id)).size === nodes.length &&
    edges.every((e) => typeof e?.from === "string" && typeof e.to === "string")
  );
}

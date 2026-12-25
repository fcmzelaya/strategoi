import { useState, type KeyboardEvent, type PointerEvent } from "react";
import type { GraphEdge, GraphNode, GraphSpec } from "@strategoi/config";
import { connect, disconnect, moveNode, removeNode, sameEdge } from "./operations.js";

export type Selection = { node: string } | { edge: GraphEdge } | null;

// Draws a graph as SVG and turns pointer and keyboard actions into a new
// graph. Controlled, like SchemaForm: the parent owns the graph and the
// selection. Only what's in the middle of happening (a drag, a connection
// being made) is state in here, because nobody else needs it.
export type GraphCanvasProps = {
  graph: GraphSpec;
  onChange: (graph: GraphSpec) => void;
  selection: Selection;
  onSelect: (selection: Selection) => void;
};

const NODE = { width: 220, height: 52 };
const HANDLE = 7;

type Drag = { id: string; pointerX: number; pointerY: number; x: number; y: number; size: Size };
type Size = { width: number; height: number };

export function GraphCanvas({ graph, onChange, selection, onSelect }: GraphCanvasProps) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const size = canvasSize(graph, drag?.size);
  const selectedNode = selection && "node" in selection ? selection.node : null;
  const selectedEdge = selection && "edge" in selection ? selection.edge : null;

  function finishConnection(to: string) {
    if (!connectFrom || connectFrom === to) return;
    onChange(connect(graph, connectFrom, to));
    setConnectFrom(null);
  }

  function startDrag(event: PointerEvent<SVGGElement>, node: GraphNode) {
    event.stopPropagation(); // or the background would clear the selection
    if (connectFrom) return; // this press picks the target; see onPointerUp
    onSelect({ node: node.id });
    // Capture: this node keeps getting the pointer's events, even when the
    // pointer moves faster than the node and leaves it.
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: node.id, pointerX: event.clientX, pointerY: event.clientY, x: node.x, y: node.y, size });
  }

  // One SVG unit is one screen pixel here, so "how far the pointer moved" is
  // "how far the node moves", with no conversion.
  function continueDrag(event: PointerEvent) {
    if (!drag) return;
    onChange(moveNode(graph, drag.id, drag.x + event.clientX - drag.pointerX, drag.y + event.clientY - drag.pointerY));
  }

  // Everything the pointer can do, the keyboard can do too.
  function nodeKey(event: KeyboardEvent, node: GraphNode) {
    const arrow = ARROWS[event.key];
    if (arrow) onChange(moveNode(graph, node.id, node.x + arrow[0], node.y + arrow[1]));
    else if (event.key === "Enter" || event.key === " ") {
      if (connectFrom) finishConnection(node.id);
      else onSelect({ node: node.id });
    } else if (event.key === "Delete") {
      onChange(removeNode(graph, node.id));
      onSelect(null);
      setConnectFrom(null);
    } else return;
    event.preventDefault(); // or the arrow keys would also scroll the page
  }

  function edgeKey(event: KeyboardEvent, edge: GraphEdge) {
    if (event.key === "Enter" || event.key === " ") onSelect({ edge });
    else if (event.key === "Delete") {
      onChange(disconnect(graph, edge));
      onSelect(null);
    } else return;
    event.preventDefault();
  }

  return (
    <div className="graph-canvas">
      <p className="graph-hint" role="status">
        {connectFrom
          ? `Connecting from "${connectFrom}": pick the target node, or press Escape.`
          : "Drag a node to move it. Drag from the dot under a node to another node to connect them."}
      </p>
      <div className="graph-scroll">
        <svg
          width={size.width}
          height={size.height}
          role="group"
          aria-label="Graph"
          onPointerDown={() => {
            setConnectFrom(null);
            onSelect(null);
          }}
          onKeyDown={(event) => event.key === "Escape" && setConnectFrom(null)}
        >
          <defs>
            <marker id="graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
            </marker>
          </defs>

          {/* Edges first: SVG paints in order, so nodes end up on top. */}
          {graph.edges.map((edge) => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            if (!from || !to) return null; // the validator reports it; there's nothing to draw
            const selected = selectedEdge !== null && sameEdge(selectedEdge, edge);
            const path = edgePath(from, to);
            return (
              <g
                key={`${edge.from} ${edge.to}`}
                className={selected ? "graph-edge selected" : "graph-edge"}
                role="button"
                tabIndex={0}
                aria-label={`Connection ${edge.from} to ${edge.to}`}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  setConnectFrom(null);
                  onSelect({ edge });
                }}
                onKeyDown={(event) => edgeKey(event, edge)}
              >
                {/* A wide invisible line under the thin one, so it's easy to hit. */}
                <path d={path} fill="none" stroke="transparent" strokeWidth={14} />
                <path className="line" d={path} fill="none" markerEnd="url(#graph-arrow)" />
              </g>
            );
          })}

          {graph.nodes.map((node) => (
            <g
              key={node.id}
              className={["graph-node", node.id === selectedNode && "selected", node.id === connectFrom && "connecting"]
                .filter(Boolean)
                .join(" ")}
              transform={`translate(${node.x} ${node.y})`}
              role="button"
              tabIndex={0}
              aria-label={`Node ${node.label ?? node.id}`}
              onPointerDown={(event) => startDrag(event, node)}
              onPointerMove={continueDrag}
              onPointerUp={() => (drag ? setDrag(null) : finishConnection(node.id))}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(event) => nodeKey(event, node)}
            >
              <rect width={NODE.width} height={NODE.height} rx={8} />
              <text className="title" x={12} y={21}>
                {node.label ?? node.id}
              </text>
              <text className="kind" x={12} y={39}>
                {node.kind}
              </text>
              <circle
                className="handle"
                cx={NODE.width / 2}
                cy={NODE.height}
                r={HANDLE}
                role="button"
                tabIndex={0}
                aria-label={`Connect from ${node.label ?? node.id}`}
                onPointerDown={(event) => {
                  event.stopPropagation(); // or the node would start dragging
                  // Touch captures the pointer by itself; let go, so the target node sees the release.
                  const handle = event.currentTarget;
                  if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
                  setConnectFrom(node.id);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  event.stopPropagation();
                  setConnectFrom(node.id);
                }}
              />
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-10, 0],
  ArrowRight: [10, 0],
  ArrowUp: [0, -10],
  ArrowDown: [0, 10],
};

// Big enough for every node plus some room. During a drag it never shrinks
// below its starting size, so the scroll position can't jump under the pointer.
function canvasSize(graph: GraphSpec, atLeast: Size = { width: 0, height: 0 }): Size {
  return {
    width: Math.max(480, atLeast.width, ...graph.nodes.map((node) => node.x + NODE.width + 60)),
    height: Math.max(320, atLeast.height, ...graph.nodes.map((node) => node.y + NODE.height + 60)),
  };
}

// A curve from the bottom of one node to the top of another.
function edgePath(from: GraphNode, to: GraphNode): string {
  const x1 = from.x + NODE.width / 2;
  const y1 = from.y + NODE.height + HANDLE;
  const x2 = to.x + NODE.width / 2;
  const y2 = to.y;
  const bend = Math.max(24, Math.abs(y2 - y1) / 2);
  return `M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y2 - bend}, ${x2} ${y2}`;
}

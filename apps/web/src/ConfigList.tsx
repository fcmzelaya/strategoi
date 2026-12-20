import type { ConfigRef } from "./api";

// Props are a component's inputs, like a function's parameters.
type Props = {
  refs: ConfigRef[];
  selected: ConfigRef | null;
  onSelect: (ref: ConfigRef) => void;
};

// A plain component: it has no state of its own. Same props in, same HTML out.
export function ConfigList({ refs, selected, onSelect }: Props) {
  if (refs.length === 0) return <p>No configs saved yet.</p>;

  return (
    <ul className="config-list">
      {refs.map((ref) => {
        const isSelected = selected?.kind === ref.kind && selected.id === ref.id;
        // `key` lets React tell list items apart when the list changes.
        return (
          <li key={`${ref.kind}/${ref.id}`}>
            <button className={isSelected ? "selected" : ""} onClick={() => onSelect(ref)}>
              <span className="kind">{ref.kind}</span> {ref.id}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

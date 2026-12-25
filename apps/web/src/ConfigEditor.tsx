import { useEffect, useState, type FormEvent } from "react";
import { computeConfig, schemaFor, validateConfig, type Envelope, type PipelineSpec } from "@strategoi/config";
import { SchemaForm } from "@strategoi/forms";
import { graphFromSteps } from "@strategoi/graph";
import { ApiError, loadConfig, saveConfig, type ConfigRef } from "./api";
import { GraphView } from "./GraphView";

type Props = { configRef: ConfigRef; onOpen: (ref: ConfigRef) => Promise<void> };

// Loads one config, lets you edit it in a form drawn from its kind's schema,
// and saves it back. A new kind only needs a schema in @strategoi/config.
// Graphs get a second view: the drawing and the form edit the same draft, so
// a change in one is already there in the other.
export function ConfigEditor({ configRef, onOpen }: Props) {
  // `saved` is the server's copy; `draft` is what the form shows and edits.
  const [saved, setSaved] = useState<Envelope | null>(null);
  const [draft, setDraft] = useState<unknown>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<{ status: "idle" | "saving" | "saved" } | { status: "failed"; errors: string[] }>(
    { status: "idle" },
  );
  const [view, setView] = useState<"graph" | "form">("graph");
  const { kind, id } = configRef;

  // Same pattern as before: reload when the selection changes, and ignore a
  // late answer for a config that's no longer selected.
  useEffect(() => {
    let cancelled = false;
    setSaved(null);
    setDraft(null);
    setLoadError(null);
    setSaveState({ status: "idle" });
    loadConfig({ kind, id }).then(
      (loaded) => {
        if (cancelled) return;
        setSaved(loaded);
        setDraft(loaded);
      },
      (e: unknown) => !cancelled && setLoadError(String(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [kind, id]);

  if (loadError) return <p className="error">{loadError}</p>;
  if (!saved) return <p>Loading {kind}/{id}…</p>;

  const schema = schemaFor(kind);
  if (!schema) return <p className="error">No schema for kind "{kind}".</p>;

  // The same validateConfig the server runs, on every render. It's fast
  // enough to run on each keystroke, so problems show up while you type.
  const result = validateConfig(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);

  async function save(event: FormEvent) {
    event.preventDefault(); // a <form> would otherwise reload the page
    if (!result.ok) return;
    setSaveState({ status: "saving" });
    try {
      const stored = await saveConfig(result.config);
      setSaved(stored);
      setDraft(stored);
      setSaveState({ status: "saved" });
    } catch (e) {
      setSaveState({ status: "failed", errors: e instanceof ApiError && e.errors.length ? e.errors : [String(e)] });
    }
  }

  // Formulas run on every change, so computed fields update as you type.
  function edit(next: unknown) {
    setDraft(computeConfig(next));
    setSaveState({ status: "idle" });
  }

  // Saves this pipeline's steps as a Graph with the same id and opens it. The
  // pipeline stays as it is. If that graph already exists, it's only opened,
  // so making a copy never overwrites edits made to an earlier one.
  async function makeGraphCopy(pipeline: Envelope) {
    const ref = { kind: "Graph", id: pipeline.id };
    try {
      await loadConfig(ref).catch((e: unknown) => {
        if (!(e instanceof ApiError && e.status === 404)) throw e;
        const spec = graphFromSteps((pipeline.spec as PipelineSpec).steps);
        return saveConfig({ ...pipeline, ...ref, version: 1, spec });
      });
      await onOpen(ref);
    } catch (e) {
      setSaveState({ status: "failed", errors: [String(e)] });
    }
  }

  const issues = result.ok ? [] : result.issues;
  const showGraph = kind === "Graph" && view === "graph";

  return (
    <form onSubmit={save}>
      <h2>{saved.label ?? saved.id}</h2>
      {kind === "Graph" && (
        <div className="views" role="group" aria-label="View">
          <button type="button" aria-pressed={view === "graph"} onClick={() => setView("graph")}>
            Graph
          </button>
          <button type="button" aria-pressed={view === "form"} onClick={() => setView("form")}>
            Form
          </button>
        </div>
      )}
      {showGraph ? (
        <GraphView
          key={id} // a different graph starts with nothing selected
          spec={(draft as Envelope).spec}
          onChange={(spec) => edit({ ...(draft as Envelope), spec })}
          issues={issues}
        />
      ) : (
        <SchemaForm
          schema={schema}
          value={draft}
          onChange={edit}
          issues={issues}
          // The id is part of the address; changing it would be "save as", not "save".
          readOnly={["id"]}
        />
      )}
      <div className="actions">
        <button type="submit" disabled={!result.ok || !changed || saveState.status === "saving"}>
          {saveState.status === "saving" ? "Saving…" : "Save"}
        </button>
        <button type="button" disabled={!changed} onClick={() => setDraft(saved)}>
          Discard changes
        </button>
        {kind === "Pipeline" && (
          <button type="button" disabled={changed} onClick={() => makeGraphCopy(saved)}>
            Make a graph copy
          </button>
        )}
        {saveState.status === "saved" && <span className="ok">Saved.</span>}
        {!result.ok && <span className="error">Fix the marked fields to save.</span>}
      </div>
      {saveState.status === "failed" && (
        <ul className="error">
          {saveState.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
      <details>
        <summary>JSON the form will send</summary>
        <pre>{JSON.stringify(draft, null, 2)}</pre>
      </details>
    </form>
  );
}

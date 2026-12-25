import { useEffect, useState } from "react";
import { listConfigs, type ConfigRef } from "./api";
import { ConfigList } from "./ConfigList";
import { ConfigEditor } from "./ConfigEditor";

// The page. It owns the state the two halves share: the list of configs and
// which one is selected. Children get that state as props and report clicks
// back through a callback; they never change it themselves.
export function App() {
  // useState gives a value and a setter. Calling the setter re-renders App.
  const [refs, setRefs] = useState<ConfigRef[] | null>(null); // null = still loading
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ConfigRef | null>(null);

  // useEffect runs after the first render. The empty [] means "only once":
  // ask the server for the list, then store the answer (or the error).
  useEffect(() => {
    listConfigs().then(setRefs, (e: unknown) => setError(String(e)));
  }, []);

  // Shows a config that was just created: refresh the list, then select it.
  async function open(ref: ConfigRef) {
    setRefs(await listConfigs());
    setSelected(ref);
  }

  return (
    <div className="layout">
      <aside>
        <h1>strategoi</h1>
        {error && <p className="error">{error}</p>}
        {refs === null && !error && <p>Loading…</p>}
        {refs && <ConfigList refs={refs} selected={selected} onSelect={setSelected} />}
      </aside>
      <main>
        {selected ? <ConfigEditor configRef={selected} onOpen={open} /> : <p>Pick a config on the left.</p>}
      </main>
    </div>
  );
}

import { useEffect, useState } from "react";
import type { Envelope } from "@strategoi/config";
import { loadConfig, type ConfigRef } from "./api";

type Props = { configRef: ConfigRef };

// Loads one config from the server and shows it. Step 5 replaces the raw
// spec below with a form generated from the kind's schema.
export function ConfigView({ configRef }: Props) {
  const [config, setConfig] = useState<Envelope | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { kind, id } = configRef;

  // Runs again whenever kind or id changes (the [kind, id] list).
  useEffect(() => {
    // If you click A then B quickly, A's answer may arrive after B's.
    // The cleanup function below runs before the next effect, so a late
    // answer for A sees cancelled = true and is ignored.
    let cancelled = false;
    setConfig(null);
    setError(null);
    loadConfig({ kind, id }).then(
      (loaded) => !cancelled && setConfig(loaded),
      (e: unknown) => !cancelled && setError(String(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [kind, id]);

  if (error) return <p className="error">{error}</p>;
  if (!config) return <p>Loading {kind}/{id}…</p>;

  return (
    <article>
      <h2>{config.label ?? config.id}</h2>
      <dl>
        <dt>kind</dt>
        <dd>{config.kind}</dd>
        <dt>id</dt>
        <dd>{config.id}</dd>
        <dt>version</dt>
        <dd>{config.version}</dd>
      </dl>
      <h3>spec</h3>
      <pre>{JSON.stringify(config.spec, null, 2)}</pre>
    </article>
  );
}

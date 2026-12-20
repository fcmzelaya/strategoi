import type { Envelope } from "@strategoi/config";

// The only file that knows the server's URLs. Components call these
// functions and never build a URL themselves.

export type ConfigRef = { kind: string; id: string };

// In the browser, "/api" goes to Vite, which forwards it to the server
// (see vite.config.ts).
const base = "/api";

// fetch() resolves even for a 404 or 500: only a network failure rejects.
// So we check `ok` ourselves and turn a bad status into an error.
async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(base + path);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${path}`);
  }
  return (await response.json()) as T;
}

export function listConfigs(): Promise<ConfigRef[]> {
  return getJson("/configs");
}

export function loadConfig(ref: ConfigRef): Promise<Envelope> {
  return getJson(`/configs/${encodeURIComponent(ref.kind)}/${encodeURIComponent(ref.id)}`);
}

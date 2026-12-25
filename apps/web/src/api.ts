import type { Envelope } from "@strategoi/config";

// The only file that knows the server's URLs. Components call these
// functions and never build a URL themselves.

export type ConfigRef = { kind: string; id: string };

// In the browser, "/api" goes to Vite, which forwards it to the server
// (see vite.config.ts).
const base = "/api";

// A failed request. `errors` holds the server's reasons when it sent some
// (a 400 from validation does), so the page can show them.
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: string[] = [],
  ) {
    super(message);
  }
}

// fetch() resolves even for a 404 or 500: only a network failure rejects.
// So we check `ok` ourselves and turn a bad status into an ApiError.
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(base + path, init);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(`${response.status} ${response.statusText} for ${path}`, response.status, body.errors ?? []);
  }
  return (await response.json()) as T;
}

const configPath = (ref: ConfigRef) => `/configs/${encodeURIComponent(ref.kind)}/${encodeURIComponent(ref.id)}`;

export function listConfigs(): Promise<ConfigRef[]> {
  return request("/configs");
}

export function loadConfig(ref: ConfigRef): Promise<Envelope> {
  return request(configPath(ref));
}

// Sends the JSON object the form built. The server checks it again with the
// same validator before saving: the browser's check is for the person typing,
// the server's is the one that can't be skipped.
export function saveConfig(config: Envelope): Promise<Envelope> {
  return request(configPath(config), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
}

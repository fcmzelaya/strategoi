# strategoi

TypeScript platform monorepo: a Node API, a React front end and shared packages, so configuration
logic is written once and runs on both sides. See the portfolio's decision 0012 and
`plans/strategoi-platform.md`.

```
apps/       things you run (server, web, scripts)
packages/   shared code the apps import
```

## Run

```bash
pnpm install
pnpm build
pnpm test
pnpm start
```

`pnpm start` runs the API on http://127.0.0.1:3000 and saves configs as YAML under
`apps/server/data/` (set `PORT` and `DATA_DIR` to change them). Try it from `apps/server`:

```bash
curl -X PUT -H "Content-Type: application/json" --data @examples/text-to-svg.json http://127.0.0.1:3000/configs/Pipeline/text-to-svg
```

```bash
curl http://127.0.0.1:3000/configs
```

With the API running, start the web page in a second terminal:

```bash
pnpm web
```

Open http://localhost:5173. Vite serves the page and forwards `/api/...` to the API, so the
page lists the saved configs and opens the one you click in a form.

The form is drawn from the kind's JSON Schema by `@strategoi/forms`, and checked as you type by the
same `validateConfig` from `@strategoi/config` that the server runs before it saves. Adding a kind
means adding its schema; the form, the browser check and the server check all follow from it.

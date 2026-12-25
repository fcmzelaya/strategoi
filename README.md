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

A field can be computed instead of typed: give it an `x-formula` in the schema (see
`packages/config/src/schemas/Estimate.schema.json`). `computeConfig` runs the formula with
`@strategoi/formula` in the browser on every change, and again on the server before saving, so a
computed value sent by a client is never trusted. To try it, save the example estimate and open it:

```bash
curl -X PUT -H "Content-Type: application/json" --data @examples/estimate.json http://127.0.0.1:3000/configs/Estimate/website
```

A `Graph` config opens as a drawing (`@strategoi/graph`): drag nodes, drag from the dot under a node
to connect it to another, and edit the selected node in the form below. The Form button shows the
same draft as a form. The YAML is the source of truth; the SVG is only a view of it. To get a first
graph, open a Pipeline and click "Make a graph copy". The pipeline itself doesn't change.

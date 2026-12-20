import { resolve } from "node:path";
import { YamlFileStore } from "@strategoi/io";
import { buildApp } from "./app.js";

// Configuration comes from environment variables, with defaults for local use.
const port = Number(process.env.PORT ?? 3000);
const dataDir = resolve(process.env.DATA_DIR ?? "data");

// Today the only sink is YAML files. A database sink would be chosen here,
// and nothing in app.ts would change.
const app = buildApp(new YamlFileStore(dataDir), { logger: true });

await app.listen({ port, host: "127.0.0.1" });
app.log.info(`Saving configs in ${dataDir}`);

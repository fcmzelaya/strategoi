import { fastify, type FastifyInstance } from "fastify";
import { computeConfig, validateConfig } from "@strategoi/config";
import { ConfigError, type Sink, type Source } from "@strategoi/io";

// The server only knows "something it can load from and save to". Which one
// (files, a database, another API) is decided by whoever builds the app.
export type Store = Source & Sink;

type RefParams = { kind: string; id: string };

// Builds the app without starting it, so tests can send it requests directly.
export function buildApp(store: Store, options: { logger?: boolean } = {}): FastifyInstance {
  const app = fastify({ logger: options.logger ?? false });

  // One place turns errors into HTTP answers. A route just throws.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ConfigError) {
      return reply.code(400).send({ error: "Invalid config", errors: error.errors });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "Internal error" });
  });

  // GET /configs or /configs?kind=Pipeline → the refs the store holds.
  app.get<{ Querystring: { kind?: string } }>("/configs", async (request) => {
    return store.list(request.query.kind);
  });

  // GET /configs/Pipeline/text-to-svg → the config, or 404.
  app.get<{ Params: RefParams }>("/configs/:kind/:id", async (request, reply) => {
    const config = await store.load(request.params);
    if (!config) return reply.code(404).send({ error: "Not found" });
    return config;
  });

  // PUT /configs/Pipeline/text-to-svg with the config as the JSON body → saved.
  // PUT means "put this exact thing at this address": it creates or replaces.
  app.put<{ Params: RefParams }>("/configs/:kind/:id", async (request, reply) => {
    // Computed fields are recomputed here, never taken from the request.
    const result = validateConfig(computeConfig(request.body));
    if (!result.ok) throw new ConfigError("Invalid config", result.errors);

    const { kind, id } = request.params;
    if (result.config.kind !== kind || result.config.id !== id) {
      throw new ConfigError("Invalid config", [
        `the body is ${result.config.kind}/${result.config.id} but the URL is ${kind}/${id}`,
      ]);
    }
    await store.save(result.config);
    return reply.code(200).send(result.config);
  });

  return app;
}

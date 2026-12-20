import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { YamlFileStore } from "@strategoi/io";
import { buildApp } from "../src/app.js";

const example = JSON.parse(
  await readFile(new URL("../examples/text-to-svg.json", import.meta.url), "utf8"),
);

// inject() hands a request straight to the app: no port, no network.
let root: string;
let app: FastifyInstance;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "strategoi-server-"));
  app = buildApp(new YamlFileStore(root));
});
afterEach(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

const put = (url: string, body: unknown) => app.inject({ method: "PUT", url, payload: body as object });

describe("server", () => {
  it("saves a config with PUT and returns it with GET", async () => {
    const saved = await put("/configs/Pipeline/text-to-svg", example);
    expect(saved.statusCode).toBe(200);

    const loaded = await app.inject({ method: "GET", url: "/configs/Pipeline/text-to-svg" });
    expect(loaded.statusCode).toBe(200);
    expect(loaded.json()).toEqual(example);
  });

  it("lists saved configs", async () => {
    await put("/configs/Pipeline/text-to-svg", example);
    const listed = await app.inject({ method: "GET", url: "/configs?kind=Pipeline" });
    expect(listed.json()).toEqual([{ kind: "Pipeline", id: "text-to-svg" }]);
  });

  it("answers 404 for a config that doesn't exist", async () => {
    const response = await app.inject({ method: "GET", url: "/configs/Pipeline/missing" });
    expect(response.statusCode).toBe(404);
  });

  it("answers 400 with the reasons for an invalid body", async () => {
    const response = await put("/configs/Pipeline/text-to-svg", { ...example, version: "one" });
    expect(response.statusCode).toBe(400);
    expect(response.json().errors).toEqual(["version: must be integer"]);
  });

  it("answers 400 when the body and the URL name different configs", async () => {
    const response = await put("/configs/Pipeline/other", example);
    expect(response.statusCode).toBe(400);
    expect(response.json().errors[0]).toContain("the URL is Pipeline/other");
  });

  it("answers 400 for a reference that would leave the data folder", async () => {
    const response = await app.inject({ method: "GET", url: "/configs/Pipeline/..%2F..%2Fsecrets" });
    expect(response.statusCode).toBe(400);
  });

  it("recomputes formula fields instead of trusting the request", async () => {
    const estimate = JSON.parse(await readFile(new URL("../examples/estimate.json", import.meta.url), "utf8"));
    const response = await put("/configs/Estimate/website", { ...estimate, spec: { ...estimate.spec, cost: 1 } });
    expect(response.statusCode).toBe(200);
    expect(response.json().spec.cost).toBe(4620); // 40 h × 105 × 1.10

    const loaded = await app.inject({ method: "GET", url: "/configs/Estimate/website" });
    expect(loaded.json().spec.cost).toBe(4620);
  });
});

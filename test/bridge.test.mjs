import test from "node:test";
import assert from "node:assert/strict";
import { buildBridgePayload, extractTools } from "../lib/bridge.mjs";
import { fableCatalog, mergeCatalogs } from "../lib/model-catalog.mjs";

test("extractTools flattens functions and namespaces", () => {
  const result = extractTools([
    { type: "function", name: "shell", description: "Run", parameters: { type: "object" } },
    {
      type: "namespace",
      name: "agents",
      tools: [{ type: "function", name: "spawn", parameters: { type: "object" } }],
    },
    { type: "web_search" },
  ]);

  assert.deepEqual(result.functions.map((tool) => tool.name), ["shell", "agents.spawn"]);
  assert.deepEqual(result.unsupported, ["web_search"]);
});

test("buildBridgePayload removes image bytes", () => {
  const payload = buildBridgePayload({
    instructions: "Follow me",
    input: [{
      type: "message",
      role: "user",
      content: [{ type: "input_image", image_url: "data:image/png;base64,SECRET" }],
    }],
    tools: [],
  });

  assert.equal(payload.codex_instructions, "Follow me");
  assert.equal(payload.conversation[0].content[0].image_url, undefined);
  assert.match(payload.conversation[0].content[0].note, /not forwarded/);
});

test("fableCatalog exposes one selectable Fable model", async () => {
  const catalog = await fableCatalog();
  assert.equal(catalog.models.length, 1);
  assert.equal(catalog.models[0].slug, "fable");
  assert.equal(catalog.models[0].context_window, 1_000_000);
  assert.deepEqual(catalog.models[0].input_modalities, ["text"]);
});

test("mergeCatalogs prepends Fable without removing native models", async () => {
  const combined = mergeCatalogs(
    { models: [{ slug: "gpt-native" }] },
    await fableCatalog(),
  );
  assert.deepEqual(combined.models.map((model) => model.slug), ["fable", "gpt-native"]);
});

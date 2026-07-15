import test from "node:test";
import assert from "node:assert/strict";
import { makeTextResponse, makeToolResponse, normalizeUsage } from "../lib/responses.mjs";

test("makeTextResponse emits a completed Responses message", () => {
  const response = makeTextResponse({
    model: "fable",
    text: "hello",
    usage: normalizeUsage({ usage: { input_tokens: 2, output_tokens: 3 } }),
  });
  assert.equal(response.status, "completed");
  assert.equal(response.output[0].content[0].text, "hello");
  assert.equal(response.usage.total_tokens, 5);
});

test("makeToolResponse emits a function call", () => {
  const response = makeToolResponse({
    model: "fable",
    name: "exec_command",
    argumentsJson: '{"cmd":"pwd"}',
    usage: normalizeUsage(),
  });
  assert.equal(response.output[0].type, "function_call");
  assert.equal(response.output[0].name, "exec_command");
  assert.equal(response.output[0].arguments, '{"cmd":"pwd"}');
});

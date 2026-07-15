import { randomUUID } from "node:crypto";

function id(prefix) {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}

export function normalizeUsage(raw = {}) {
  const modelUsage = Object.values(raw.modelUsage ?? {});
  const fromModels = modelUsage.reduce(
    (total, usage) => ({
      input: total.input + Number(usage.inputTokens ?? 0),
      cached: total.cached + Number(usage.cacheReadInputTokens ?? 0),
      output: total.output + Number(usage.outputTokens ?? 0),
    }),
    { input: 0, cached: 0, output: 0 },
  );
  const input = Number(raw.usage?.input_tokens ?? fromModels.input);
  const cached = Number(raw.usage?.cache_read_input_tokens ?? fromModels.cached);
  const output = Number(raw.usage?.output_tokens ?? fromModels.output);

  return {
    input_tokens: input + cached,
    input_tokens_details: { cached_tokens: cached },
    output_tokens: output,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: input + cached + output,
  };
}

export function makeTextResponse({ model, text, usage }) {
  const message = {
    id: id("msg"),
    type: "message",
    status: "completed",
    role: "assistant",
    content: [{ type: "output_text", text, annotations: [], logprobs: [] }],
  };
  return makeResponse({ model, output: [message], usage });
}

export function makeToolResponse({ model, name, argumentsJson, usage }) {
  const call = {
    id: id("fc"),
    type: "function_call",
    status: "completed",
    call_id: id("call"),
    name,
    arguments: argumentsJson,
  };
  return makeResponse({ model, output: [call], usage });
}

function makeResponse({ model, output, usage }) {
  return {
    id: id("resp"),
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "completed",
    error: null,
    incomplete_details: null,
    model,
    output,
    parallel_tool_calls: false,
    tool_choice: "auto",
    tools: [],
    usage,
  };
}

function writeEvent(httpResponse, event) {
  httpResponse.write(`event: ${event.type}\n`);
  httpResponse.write(`data: ${JSON.stringify(event)}\n\n`);
}

function beginStream(httpResponse) {
  httpResponse.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  httpResponse.flushHeaders?.();
}

export function streamResponse(httpResponse, completedResponse) {
  beginStream(httpResponse);
  let sequence = 0;
  const emit = (event) => writeEvent(httpResponse, {
    ...event,
    sequence_number: sequence++,
  });

  emit({
    type: "response.created",
    response: {
      ...completedResponse,
      status: "in_progress",
      output: [],
      usage: null,
    },
  });

  const item = completedResponse.output[0];
  if (item.type === "message") {
    streamMessage(emit, item);
  } else if (item.type === "function_call") {
    streamFunctionCall(emit, item);
  } else {
    throw new Error(`Unsupported output item type: ${item.type}`);
  }

  emit({ type: "response.completed", response: completedResponse });
  httpResponse.write("data: [DONE]\n\n");
  httpResponse.end();
}

function streamMessage(emit, item) {
  const part = item.content[0];
  emit({
    type: "response.output_item.added",
    output_index: 0,
    item: { ...item, status: "in_progress", content: [] },
  });
  emit({
    type: "response.content_part.added",
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    part: { ...part, text: "" },
  });
  emit({
    type: "response.output_text.delta",
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    delta: part.text,
    logprobs: [],
  });
  emit({
    type: "response.output_text.done",
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    text: part.text,
    logprobs: [],
  });
  emit({
    type: "response.content_part.done",
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    part,
  });
  emit({ type: "response.output_item.done", output_index: 0, item });
}

function streamFunctionCall(emit, item) {
  emit({
    type: "response.output_item.added",
    output_index: 0,
    item: { ...item, status: "in_progress", arguments: "" },
  });
  emit({
    type: "response.function_call_arguments.delta",
    item_id: item.id,
    output_index: 0,
    delta: item.arguments,
  });
  emit({
    type: "response.function_call_arguments.done",
    item_id: item.id,
    output_index: 0,
    arguments: item.arguments,
  });
  emit({ type: "response.output_item.done", output_index: 0, item });
}

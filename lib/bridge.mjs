import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DECISION_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["final", "tool_call"] },
    text: { type: "string" },
    tool_name: { type: "string" },
    arguments: { type: "string" },
  },
  required: ["action"],
  additionalProperties: false,
};

const ADAPTER_SYSTEM_PROMPT = `You are Claude Fable serving as the reasoning model inside OpenAI Codex.
Codex owns every external tool, filesystem operation, approval, and user interaction. You must not execute tools yourself.
You receive a JSON payload containing Codex instructions, the conversation, and the Codex tools available for this turn.

Choose exactly one action:
- final: Return the assistant response in the text field. Use this only when no tool is needed.
- tool_call: Request exactly one Codex tool. Set tool_name to an exact available tool name and arguments to a JSON-encoded object matching that tool's parameters.

Follow the Codex instructions and conversation role hierarchy. Never claim a tool ran unless its function_call_output appears in the conversation. After a tool result, continue the task and either request the next tool or return a final answer. Do not wrap the decision in Markdown.`;

export function extractTools(tools = []) {
  const functions = [];
  const unsupported = [];

  for (const tool of tools) {
    if (tool.type === "function") {
      functions.push({
        name: tool.name,
        description: tool.description ?? "",
        parameters: tool.parameters ?? { type: "object" },
      });
      continue;
    }

    if (tool.type === "namespace" && Array.isArray(tool.tools)) {
      for (const child of tool.tools) {
        if (child.type !== "function") continue;
        functions.push({
          name: `${tool.name}.${child.name}`,
          description: child.description ?? "",
          parameters: child.parameters ?? { type: "object" },
        });
      }
      continue;
    }

    unsupported.push(tool.type ?? "unknown");
  }

  return { functions, unsupported };
}

export function buildBridgePayload(requestBody) {
  const { functions, unsupported } = extractTools(requestBody.tools);
  return {
    codex_instructions: requestBody.instructions ?? "",
    conversation: normalizeConversation(requestBody.input ?? []),
    available_tools: functions,
    unsupported_codex_tool_types: [...new Set(unsupported)],
    response_rule: functions.length > 0
      ? "Return one final response or request one available tool."
      : "No callable tools are available; return a final response.",
  };
}

function normalizeConversation(input) {
  return input.map((item) => {
    if (item.type !== "message" || !Array.isArray(item.content)) return item;
    return {
      ...item,
      content: item.content.map((part) => {
        if (part.type === "input_image" || part.type === "output_image") {
          return {
            type: part.type,
            detail: part.detail,
            note: "Image bytes are not forwarded by this adapter. Use a Codex image-inspection tool when available.",
          };
        }
        return part;
      }),
    };
  });
}

export async function runClaudeFable(requestBody, options = {}) {
  const claudePath = options.claudePath
    ?? process.env.CLAUDE_FABLE_CLI
    ?? "claude";
  const model = options.model ?? process.env.CLAUDE_FABLE_MODEL ?? "fable";
  const effort = options.effort ?? process.env.CLAUDE_FABLE_EFFORT ?? "high";
  const timeoutMs = Number(options.timeoutMs
    ?? process.env.CLAUDE_FABLE_TIMEOUT_MS
    ?? 900_000);
  const payload = buildBridgePayload(requestBody);
  const tempDirectory = await mkdtemp(path.join(os.tmpdir(), "codex-fable-"));
  const systemPromptPath = path.join(tempDirectory, "system-prompt.txt");

  try {
    await writeFile(
      systemPromptPath,
      `${ADAPTER_SYSTEM_PROMPT}\n\n${payload.codex_instructions}`,
      { mode: 0o600 },
    );

    const args = [
      "-p",
      "--model", model,
      "--effort", effort,
      "--safe-mode",
      "--no-chrome",
      "--tools", "",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--system-prompt-file", systemPromptPath,
      "--output-format", "json",
      "--json-schema", JSON.stringify(DECISION_SCHEMA),
    ];
    const maxBudget = process.env.CLAUDE_FABLE_MAX_BUDGET_USD;
    if (maxBudget) args.push("--max-budget-usd", maxBudget);

    const raw = await runProcess({
      command: claudePath,
      args,
      stdin: JSON.stringify({
        conversation: payload.conversation,
        available_tools: payload.available_tools,
        unsupported_codex_tool_types: payload.unsupported_codex_tool_types,
        response_rule: payload.response_rule,
      }),
      timeoutMs,
      signal: options.signal,
    });
    const result = JSON.parse(raw);
    if (result.is_error) {
      const detail = String(result.result ?? "");
      if (/out of usage credits/i.test(detail)) {
        throw new Error(
          "Claude Fable is out of usage credits; open Claude Code and run /usage-credits",
        );
      }
      if (/failed to authenticate|oauth session expired|not logged in/i.test(detail)) {
        throw new Error("Claude authentication failed; authenticate Claude Code and retry");
      }
      throw new Error(`Claude reported an error (${result.subtype ?? "unknown"})`);
    }
    const decision = result.structured_output ?? JSON.parse(result.result);
    return {
      decision: validateDecision(decision, payload.available_tools),
      rawUsage: result,
    };
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

function validateDecision(decision, tools) {
  if (!decision || typeof decision !== "object") {
    throw new Error("Claude did not return a structured decision");
  }
  if (decision.action === "final") {
    return { action: "final", text: String(decision.text ?? "") };
  }
  if (decision.action !== "tool_call") {
    throw new Error(`Unknown Claude action: ${String(decision.action)}`);
  }

  const names = new Set(tools.map((tool) => tool.name));
  if (!names.has(decision.tool_name)) {
    throw new Error(`Claude requested an unavailable tool: ${String(decision.tool_name)}`);
  }
  let parsedArguments;
  try {
    parsedArguments = JSON.parse(decision.arguments ?? "{}");
  } catch {
    throw new Error("Claude returned invalid JSON tool arguments");
  }
  if (!parsedArguments || Array.isArray(parsedArguments) || typeof parsedArguments !== "object") {
    throw new Error("Claude tool arguments must encode a JSON object");
  }
  return {
    action: "tool_call",
    toolName: decision.tool_name,
    argumentsJson: JSON.stringify(parsedArguments),
  };
}

function runProcess({ command, args, stdin, timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    const stdout = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      callback(value);
    };
    const abort = () => {
      child.kill("SIGTERM");
      finish(reject, new Error("Claude request was aborted"));
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish(reject, new Error(`Claude request exceeded ${timeoutMs} ms`));
    }, timeoutMs);
    timer.unref?.();

    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) return abort();

    child.stdout.on("data", (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > 32 * 1024 * 1024) {
        child.kill("SIGTERM");
        return finish(reject, new Error("Claude stdout exceeded 32 MiB"));
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > 4 * 1024 * 1024) child.kill("SIGTERM");
    });
    child.on("error", (error) => finish(reject, error));
    child.on("close", (code, childSignal) => {
      const output = Buffer.concat(stdout).toString("utf8");
      if (code !== 0) {
        if (output.trimStart().startsWith("{")) return finish(resolve, output);
        return finish(
          reject,
          new Error(`Claude exited unsuccessfully (code=${code}, signal=${childSignal ?? "none"})`),
        );
      }
      finish(resolve, output);
    });
    child.stdin.end(stdin);
  });
}

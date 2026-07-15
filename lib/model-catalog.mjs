import { readFile } from "node:fs/promises";
import path from "node:path";

const FALLBACK_INSTRUCTIONS = `You are Codex, powered by Claude Fable through a local adapter. Work with the user in the current workspace until the requested outcome is genuinely handled. Follow developer and user instructions, use the available Codex tools when evidence or actions are needed, verify material changes, and communicate concise progress updates during longer work.`;

export async function fableCatalog() {
  const template = await readLocalTemplate();
  return {
    models: [makeFableModel(template)],
  };
}

export function mergeCatalogs(openAiCatalog, fableOnlyCatalog) {
  const fable = fableOnlyCatalog.models?.[0];
  if (!fable) throw new Error("Fable catalog does not contain a model");
  const nativeModels = (openAiCatalog.models ?? []).filter((model) => model.slug !== "fable");
  return { models: [fable, ...nativeModels] };
}

export async function pickerCatalog() {
  const catalogPath = process.env.CLAUDE_FABLE_PICKER_CATALOG;
  if (!catalogPath) return fableCatalog();
  return JSON.parse(await readFile(path.resolve(catalogPath), "utf8"));
}

async function readLocalTemplate() {
  const codexHome = process.env.CODEX_HOME ?? path.join(process.env.HOME ?? "", ".codex");
  try {
    const cache = JSON.parse(await readFile(path.join(codexHome, "models_cache.json"), "utf8"));
    return cache.models?.find((model) => model.slug === "gpt-5.6-sol")
      ?? cache.models?.find((model) => model.base_instructions)
      ?? null;
  } catch {
    return null;
  }
}

function makeFableModel(template) {
  const modelMessages = template?.model_messages
    ? {
        ...template.model_messages,
        instructions_template: String(template.model_messages.instructions_template ?? "")
          .replace(
            "You are Codex, an agent based on GPT-5.",
            "You are Codex, powered by Claude Fable through a local adapter.",
          ),
      }
    : {
        instructions_template: FALLBACK_INSTRUCTIONS,
        instructions_variables: null,
        approvals: null,
      };

  return {
    ...(template ?? {}),
    slug: "fable",
    display_name: "Claude Fable",
    description: "Claude Fable through the local Codex Responses adapter.",
    default_reasoning_level: "high",
    supported_reasoning_levels: [
      { effort: "high", description: "High-effort Claude Fable reasoning" },
    ],
    visibility: "list",
    supported_in_api: true,
    priority: 0,
    additional_speed_tiers: [],
    service_tiers: [],
    availability_nux: null,
    base_instructions: template?.base_instructions ?? FALLBACK_INSTRUCTIONS,
    model_messages: modelMessages,
    supports_reasoning_summaries: false,
    default_reasoning_summary: "none",
    support_verbosity: false,
    default_verbosity: null,
    supports_parallel_tool_calls: false,
    supports_image_detail_original: false,
    context_window: 1_000_000,
    max_context_window: 1_000_000,
    effective_context_window_percent: 90,
    comp_hash: "codex-fable-adapter-v2",
    input_modalities: ["text"],
    supports_search_tool: false,
    use_responses_lite: false,
    tool_mode: null,
    multi_agent_version: null,
    experimental_supported_tools: [],
    upgrade: null,
  };
}

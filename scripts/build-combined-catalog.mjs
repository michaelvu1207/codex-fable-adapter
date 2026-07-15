#!/usr/bin/env node
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fableCatalog, mergeCatalogs } from "../lib/model-catalog.mjs";

const adapterRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const codexHome = process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
const source = await findNativeCatalog(codexHome);
const nativeCatalog = JSON.parse(await readFile(source, "utf8"));
const nativeModels = (nativeCatalog.models ?? []).filter((model) => model.slug !== "fable");
if (nativeModels.length === 0) throw new Error("No native Codex models found");

const combined = mergeCatalogs({ models: nativeModels }, await fableCatalog());
const fableOnly = await fableCatalog();
await writeCatalog("fable-models.json", fableOnly);
await writeCatalog("combined-models.json", combined);

async function writeCatalog(name, catalog) {
  const outputPath = path.join(adapterRoot, name);
  const temporaryPath = `${outputPath}.building-${process.pid}`;
  await writeFile(temporaryPath, `${JSON.stringify(catalog, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, outputPath);
  process.stdout.write(`Wrote ${catalog.models.length} models to ${outputPath}\n`);
}

async function findNativeCatalog(home) {
  const primary = path.join(home, "models_cache.json");
  try {
    const parsed = JSON.parse(await readFile(primary, "utf8"));
    if ((parsed.models ?? []).some((model) => model.slug !== "fable")) return primary;
  } catch {
    // Fall through to timestamped backups.
  }

  const candidates = (await readdir(home))
    .filter((name) => name.startsWith("models_cache.json.before-fable-"))
    .sort()
    .reverse();
  for (const name of candidates) {
    const candidate = path.join(home, name);
    try {
      const parsed = JSON.parse(await readFile(candidate, "utf8"));
      if ((parsed.models ?? []).some((model) => model.slug !== "fable")) return candidate;
    } catch {
      // Try the next backup.
    }
  }
  throw new Error("Could not find a native Codex model catalog");
}

#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  throw new Error("The LaunchAgent installer supports macOS only; run npm start elsewhere");
}

const combined = process.argv.includes("--combined");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = os.homedir();
const uid = process.getuid();
const label = "io.github.michaelvu1207.codex-fable-adapter";
const launchAgents = path.join(home, "Library", "LaunchAgents");
const logs = path.join(home, "Library", "Logs", "CodexFableAdapter");
const plistPath = path.join(launchAgents, `${label}.plist`);
const claude = process.env.CLAUDE_FABLE_CLI ?? which("claude");
const catalog = path.join(root, combined ? "combined-models.json" : "fable-models.json");

await mkdir(launchAgents, { recursive: true });
await mkdir(logs, { recursive: true });
await writeFile(plistPath, plist({
  label,
  node: process.execPath,
  server: path.join(root, "server.mjs"),
  root,
  home,
  claude,
  catalog,
  logs,
  combined,
}), { mode: 0o600 });

spawnSync("launchctl", ["bootout", `gui/${uid}`, plistPath], { stdio: "ignore" });
run("launchctl", ["bootstrap", `gui/${uid}`, plistPath]);
run("launchctl", ["kickstart", "-k", `gui/${uid}/${label}`]);
process.stdout.write(`Installed ${label} (${combined ? "combined picker" : "Fable only"})\n`);
process.stdout.write(`Plist: ${plistPath}\n`);

function which(command) {
  return execFileSync("/usr/bin/which", [command], { encoding: "utf8" }).trim();
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function xml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function environmentEntry(key, value) {
  return `    <key>${xml(key)}</key>\n    <string>${xml(value)}</string>`;
}

function plist(values) {
  const environment = [
    ["HOME", values.home],
    ["PATH", process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"],
    ["CLAUDE_FABLE_CLI", values.claude],
    ["CLAUDE_FABLE_MODEL", process.env.CLAUDE_FABLE_MODEL ?? "fable"],
    ["CLAUDE_FABLE_EFFORT", process.env.CLAUDE_FABLE_EFFORT ?? "high"],
    ["CLAUDE_FABLE_PORT", process.env.CLAUDE_FABLE_PORT ?? "8741"],
    ["CLAUDE_FABLE_TIMEOUT_MS", process.env.CLAUDE_FABLE_TIMEOUT_MS ?? "900000"],
    ["CLAUDE_FABLE_PICKER_CATALOG", values.catalog],
  ];
  if (values.combined) {
    environment.push(["CODEX_FABLE_ENABLE_OPENAI_PASSTHROUGH", "1"]);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(values.label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(values.node)}</string>
    <string>${xml(values.server)}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(values.root)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${environment.map(([key, value]) => environmentEntry(key, value)).join("\n")}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(path.join(values.logs, "stdout.log"))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(path.join(values.logs, "stderr.log"))}</string>
  <key>ThrottleInterval</key>
  <integer>5</integer>
</dict>
</plist>
`;
}

#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

if (process.platform !== "darwin") {
  throw new Error("The LaunchAgent uninstaller supports macOS only");
}

const label = "io.github.michaelvu1207.codex-fable-adapter";
const plistPath = path.join(os.homedir(), "Library", "LaunchAgents", `${label}.plist`);
spawnSync("launchctl", ["bootout", `gui/${process.getuid()}`, plistPath], {
  stdio: "ignore",
});
await rm(plistPath, { force: true });
process.stdout.write(`Removed ${label}\n`);

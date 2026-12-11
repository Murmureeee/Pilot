// @env node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

import { updateFeedArgs } from "./package-update-feed.mjs";

if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch)) {
  throw new Error("Linux packages must be built on a Linux x64 or ARM64 host.");
}

const args = process.argv.slice(2);
const targets = ["--linux", "AppImage", "deb"];
if (process.arch === "x64") targets.push("rpm");

const require = createRequire(import.meta.url);
const result = spawnSync(
  process.execPath,
  [
    require.resolve("electron-builder/cli.js"),
    ...(args[0] === "--linux" ? [] : targets),
    `--${process.arch}`,
    "--publish",
    "never",
    "-c.electronDist=node_modules/electron/dist",
    ...updateFeedArgs(process.env.PILOT_UPDATE_URL),
    ...args,
  ],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

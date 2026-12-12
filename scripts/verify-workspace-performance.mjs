// @env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const { values } = parseArgs({
  options: {
    files: { type: "string", default: "5000" },
    runs: { type: "string", default: "3" },
  },
});
assert.ok(["5000", "50000"].includes(values.files), "--files must be 5000 or 50000");
assert.match(values.runs, /^(?:[1-9]|1\d|20)$/, "--runs must be between 1 and 20");

const cli = fileURLToPath(new URL("vitest.mjs", import.meta.resolve("vitest/package.json")));
const args = [cli, "--run", "--disableConsoleIntercept", "tests/workspace-search-benchmark.test.ts"];
const result = spawnSync(process.execPath, args, {
  cwd: new URL("../", import.meta.url),
  env: {
    ...process.env,
    PILOT_SEARCH_BENCHMARK_FILES: values.files,
    PILOT_SEARCH_BENCHMARK_RUNS: values.runs,
  },
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

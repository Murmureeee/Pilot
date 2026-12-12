// @env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const portableScenes = ["--images", "--next-turn-queue", "--plan-acceptance"];

export function selectDesktopRun(
  args: readonly string[],
  platform: NodeJS.Platform,
  scenes: ReadonlyMap<string, () => Promise<void>>,
  full: (shard?: "core" | "integrations") => Promise<void>,
): () => Promise<void> {
  const [option, shard] = args;
  const scene = args.length === 1 ? scenes.get(option) : undefined;
  if (option === "--shard") {
    if (args.length !== 2 || (shard !== "core" && shard !== "integrations"))
      throw new Error("Use --shard core or --shard integrations by itself");
  } else if (args.length && !scene) {
    throw new Error(
      "Expected no arguments, --shard core|integrations, or one desktop scene from " +
        [...scenes.keys()].join(", "),
    );
  }
  if (platform !== "win32" && !(platform === "linux" && scene && portableScenes.includes(option)))
    throw new Error(
      "The full desktop UI suite requires Windows. Linux supports " + portableScenes.join(", "),
    );
  if (scene) return scene;
  if (shard === "core" || shard === "integrations") return () => full(shard);
  return () => full();
}

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ESRCH")
      return false;
    throw error;
  }
}

export function assertFixtureExited(marker: string): void {
  const pid = Number(readFileSync(marker, "utf8"));
  assert.ok(Number.isSafeInteger(pid) && pid > 0, "Invalid fixture PID");
  if (!pidExists(pid)) return;
  if (process.platform === "win32") {
    // The fixture writes its own marker after startup. A later creation time proves PID reuse.
    const powershell = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    let reused: string;
    try {
      reused = execFileSync(
        powershell,
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$ErrorActionPreference = 'Stop'\n" +
            "$started = (Get-Process -Id ([int]$env:PILOT_FIXTURE_PID)).StartTime.ToUniversalTime()\n" +
            "$started -gt (Get-Item -LiteralPath $env:PILOT_FIXTURE_MARKER).LastWriteTimeUtc",
        ],
        {
          encoding: "utf8",
          windowsHide: true,
          timeout: 10_000,
          stdio: ["ignore", "pipe", "pipe"],
          env: {
            ...process.env,
            PILOT_FIXTURE_PID: String(pid),
            PILOT_FIXTURE_MARKER: resolve(marker),
          },
        },
      ).trim();
    } catch (error) {
      // A short-lived replacement can disappear while PowerShell opens the process.
      if (!pidExists(pid)) return;
      throw error;
    }
    if (reused === "True") {
      console.log("Fixture exited, Windows reused PID " + pid);
      return;
    }
  }
  assert.fail("Fixture process " + pid + " is still running");
}

// Playwright checks the predicate synchronously. A pending Promise is truthy even for a false result.
export async function waitForDesktopState<T>(
  read: () => Promise<T>,
  description = "desktop state",
): Promise<T> {
  const expired = Promise.withResolvers<never>();
  const error = new Error("Timed out waiting for " + description);
  const timeout = setTimeout(() => expired.reject(error), 15_000);
  try {
    for (;;) {
      const result = await Promise.race([read(), expired.promise]);
      if (result) return result;
      await Promise.race([new Promise<void>((resolve) => setTimeout(resolve, 50)), expired.promise]);
    }
  } finally {
    clearTimeout(timeout);
  }
}

// @env node
import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import {
  assertFixtureExited,
  selectDesktopRun,
  waitForDesktopState,
} from "../scripts/windows-ui/runner.mjs";

it("selects the full desktop suite only for an empty Windows invocation", async () => {
  const full = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const scenes = new Map<string, () => Promise<void>>();
  await selectDesktopRun([], "win32", scenes, full)();
  expect(full).toHaveBeenCalledExactlyOnceWith();
  expect(() => selectDesktopRun([], "linux", scenes, full)).toThrow("requires Windows");
  expect(() => selectDesktopRun([], "darwin", scenes, full)).toThrow("requires Windows");
});

it.each(["core", "integrations"])("selects only the %s desktop shard", async (name) => {
  const full = vi.fn<(shard?: string) => Promise<void>>().mockResolvedValue(undefined);
  const args = ["--shard", name];
  await selectDesktopRun(args, "win32", new Map(), full)();
  expect(full).toHaveBeenCalledExactlyOnceWith(name);
  expect(() => selectDesktopRun(args, "linux", new Map(), full)).toThrow("requires Windows");
});

it("runs the selected scene and limits Linux to the three portable scenes", async () => {
  const full = vi.fn<() => Promise<void>>();
  const run = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const portable = ["--images", "--next-turn-queue", "--plan-acceptance"];
  const scenes = new Map([...portable, "--pending-actions"].map((flag) => [flag, run]));
  for (const flag of portable) await selectDesktopRun([flag], "linux", scenes, full)();
  await selectDesktopRun(["--pending-actions"], "win32", scenes, full)();
  expect(() => selectDesktopRun(["--pending-actions"], "linux", scenes, full)).toThrow(
    "requires Windows",
  );
  expect(run).toHaveBeenCalledTimes(4);
  expect(full).not.toHaveBeenCalled();
});

it.each(
  [
    ["--image"],
    ["--not-a-scene"],
    ["core"],
    [""],
    ["--images", "--images"],
    ["--images", "--pending-actions"],
    ["--images", "--shard", "core"],
    ["--shard"],
    ["--shard", "all"],
    ["--shard", "integrations", "--images"],
  ].map((args) => ({ args })),
)("rejects invalid desktop arguments $args before launch", ({ args }) => {
  const launch = vi.fn<() => Promise<void>>();
  const scenes = new Map([
    ["--images", launch],
    ["--pending-actions", launch],
  ]);
  expect(() => selectDesktopRun(args, "win32", scenes, launch)).toThrow(/--shard/);
  expect(launch).not.toHaveBeenCalled();
});

it("rejects invalid markers and a still-running fixture without sending a termination signal", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-fixture-"));
  const marker = join(temp.path, "Project [A].pid");
  writeFileSync(marker, "0");
  expect(() => assertFixtureExited(marker)).toThrow("Invalid fixture PID");
  writeFileSync(marker, String(process.pid));
  expect(() => assertFixtureExited(marker)).toThrow("is still running");
});

it("accepts a fixture that has exited", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-fixture-"));
  const marker = join(temp.path, "Project [B].pid");
  execFileSync(
    process.execPath,
    ["-e", 'require("node:fs").writeFileSync(process.argv[1], String(process.pid))', marker],
    { windowsHide: true },
  );
  expect(() => assertFixtureExited(marker)).not.toThrow();
});

it.runIf(process.platform === "win32")(
  "distinguishes a reused Windows PID by its creation time",
  () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-fixture-"));
    const marker = join(temp.path, "Project [C].pid");
    writeFileSync(marker, String(process.pid));
    const older = new Date("2000-01-01T00:00:00Z");
    utimesSync(marker, older, older);
    expect(() => assertFixtureExited(marker)).not.toThrow();
  },
);

it("polls resolved IPC values and returns the first matching evidence", async () => {
  const evidence = { id: "selected" };
  const read = vi
    .fn<() => Promise<false | undefined | typeof evidence>>()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(evidence);
  await expect(waitForDesktopState(read)).resolves.toBe(evidence);
  expect(read).toHaveBeenCalledTimes(3);
});

it("propagates IPC failures without retrying", async () => {
  const read = vi.fn<() => Promise<never>>().mockRejectedValue(new Error("unavailable"));
  await expect(waitForDesktopState(read)).rejects.toThrow("unavailable");
  expect(read).toHaveBeenCalledOnce();
});

it("bounds a pending IPC call by the original desktop deadline", async () => {
  vi.useFakeTimers();
  try {
    const read = vi.fn<() => Promise<never>>(() => new Promise<never>(() => {}));
    const check = waitForDesktopState(read, "chat selection");
    vi.advanceTimersByTime(15_000);
    await expect(check).rejects.toThrow("Timed out waiting for chat selection");
    expect(read).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

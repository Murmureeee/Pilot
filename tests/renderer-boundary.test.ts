// @env node
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

it("keeps the renderer's entire TypeScript graph free of main, preload and pi imports", () => {
  const compiler = fileURLToPath(
    new URL("./bin/tsc", import.meta.resolve("typescript/package.json")),
  );
  const files = execFileSync(
    process.execPath,
    [compiler, "-p", "tsconfig.web.json", "--listFilesOnly"],
    {
      windowsHide: true,
      encoding: "utf8",
    },
  )
    .replaceAll("\\", "/")
    .split(/\r?\n/);
  expect(files.some((path) => path.endsWith("/src/renderer/src/App.tsx"))).toBe(true);
  expect(files.some((path) => path.endsWith("/src/shared/contract.ts"))).toBe(true);
  expect(
    files.filter((path) =>
      /\/src\/(main|preload)\/|\/@(earendil-works|mariozechner)\/pi-/.test(path),
    ),
  ).toEqual([]);
}, 30_000);

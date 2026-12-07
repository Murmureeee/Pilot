// @env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  resolveSkillMarketplaceSource,
  searchSkillsMarketplace,
} from "../src/main/discovery/skills";
import * as gitSource from "../src/main/external-import/git-source";
import { importedPlugins } from "../src/main/external-import/index";
import { resolveImportLocations } from "../src/main/external-import/locations";
import { installPluginPackage, previewPluginPackage } from "../src/main/external-import/packages";
import type { Settings } from "../src/main/settings/types";

vi.mock("electron", () => ({ safeStorage: {} }));

afterEach(() => vi.restoreAllMocks());

async function withFixtureRepository(
  skills: Record<string, string>,
  run: (cwd: string, commit: () => void) => Promise<void>,
  resources: Record<string, string> = {},
): Promise<void> {
  return gitSource.withPluginTemporaryDirectory(async (cwd) => {
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd, stdio: "pipe", windowsHide: true });
    };
    git("init", "--quiet", "--template=");
    const files = Object.fromEntries(
      Object.entries(skills).map(([relative, name]) => [
        relative,
        "---\nname: " + name + "\ndescription: Fixture skill\n---\nGuide\n",
      ]),
    );
    for (const [relative, body] of Object.entries({ ...files, ...resources })) {
      const path = join(cwd, relative);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, body);
    }
    const commit = (): void => {
      git("add", ".");
      git(
        "-c",
        "user.email=pilot@example.test",
        "-c",
        "user.name=Pilot",
        "commit",
        "-qm",
        "Fixture",
      );
    };
    commit();
    const open = gitSource.openPluginGit;
    vi.spyOn(gitSource, "openPluginGit").mockImplementation((temp, source, metadataOnly) => {
      expect(source.location).toBe("https://github.com/example/skills.git");
      return open(temp, { ...source, location: pathToFileURL(cwd).href }, metadataOnly);
    });
    await run(cwd, commit);
  });
}

describe("skills.sh discovery", () => {
  it("searches the public index and keeps distinct GitHub results", async () => {
    const entry = {
      id: "example/skills/skill-name",
      name: "skill-name",
      source: "example/skills",
      installs: 2410,
    };
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        skills: [
          entry,
          { ...entry, installs: 9 },
          { ...entry, source: "file:///etc" },
          { ...entry, source: "../skills" },
          { ...entry, source: "unrelated/repository" },
          { ...entry, name: "a\u0000b" },
          { ...entry, installs: -1 },
          { ...entry, id: "another/skills/skill-name", source: "another/skills" },
        ],
      }),
    );
    await expect(searchSkillsMarketplace("  skills & tools  ", request)).resolves.toEqual([
      entry,
      { ...entry, id: "another/skills/skill-name", source: "another/skills" },
    ]);
    const [target, options] = request.mock.calls[0];
    const url = new URL(String(target));
    expect(url.origin + url.pathname).toBe("https://skills.sh/api/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: "skills & tools", limit: "24" });
    expect(options).toMatchObject({ redirect: "error", signal: expect.any(AbortSignal) });
  });

  it("handles an empty query and reports invalid and unavailable directory responses", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ skills: null }))
      .mockResolvedValueOnce(new Response("busy", { status: 503 }));
    await expect(searchSkillsMarketplace(" ", request)).resolves.toEqual([]);
    expect(request).not.toHaveBeenCalled();
    await expect(searchSkillsMarketplace("skill", request)).rejects.toThrow("无法读取的目录");
    await expect(searchSkillsMarketplace("skill", request)).rejects.toThrow("无法搜索 skills.sh");
  });

  it("selects a single directory by its declared skill name and keeps the source updatable", async () => {
    await withFixtureRepository(
      {
        "SKILL.md": "root-skill",
        "skills/old-folder/SKILL.md": "'Useful_Skill'",
        "skills/useful-skill/SKILL.md": "other-skill",
      },
      async () => {
        await expect(
          resolveSkillMarketplaceSource("example/skills", "example/skills/useful-skill"),
        ).resolves.toEqual({
          kind: "git",
          location: "https://github.com/example/skills.git",
          path: "skills/old-folder",
          skill: "Useful_Skill",
        });
        await expect(
          resolveSkillMarketplaceSource("example/skills", "example/skills/root-skill"),
        ).resolves.toEqual({
          kind: "git",
          location: "https://github.com/example/skills.git",
          skill: "root-skill",
        });
      },
    );
  });

  it("reports missing and ambiguous skills instead of choosing a different directory", async () => {
    await withFixtureRepository(
      {
        "skills/first/SKILL.md": "test-skill",
        "skills/second/SKILL.md": "test-skill",
      },
      async () => {
        await expect(
          resolveSkillMarketplaceSource("example/skills", "example/skills/test-skill"),
        ).rejects.toThrow("多个同名");
        await expect(
          resolveSkillMarketplaceSource("example/skills", "example/skills/unknown"),
        ).rejects.toThrow("找不到同名");
        await expect(
          resolveSkillMarketplaceSource("https://example.test/repo", "x"),
        ).rejects.toThrow("无法读取技能来源");
      },
    );
  });

  // Each preview and install opens a fresh Git checkout.
  it(
    "installs and updates only the selected skill with its resources",
    { timeout: 15_000 },
    async () => {
      await withFixtureRepository(
        { "SKILL.md": "root-skill", "skills/other/SKILL.md": "other" },
        async (repository, commit) => {
          const source = await resolveSkillMarketplaceSource(
            "example/skills",
            "example/skills/root-skill",
          );
          await gitSource.withPluginTemporaryDirectory(async (directory) => {
            const locations = resolveImportLocations(
              directory,
              directory,
              join(directory, "skills"),
              null,
            );
            let settings: Settings = { providers: [], activeProviderId: "" };
            const preview = await previewPluginPackage(source, settings, locations);
            expect(preview).toMatchObject({
              format: "skill",
              name: "root-skill",
              skills: ["root-skill"],
              templates: [],
              servers: [],
              scripts: ["scripts/resource.js"],
            });
            await installPluginPackage(
              preview.source,
              preview.token,
              locations,
              () => settings,
              (next) => {
                settings = next;
              },
              async (_ids, change) => change(),
            );
            const plugin = settings.importedPlugins?.[0];
            expect(plugin?.skillIds).toHaveLength(1);
            expect(settings.mcpServers).toEqual([]);
            const installed = join(locations.skillsDir, plugin!.skillIds[0]);
            expect(existsSync(join(installed, "scripts/resource.js"))).toBe(true);
            expect(existsSync(join(installed, "skills/other/SKILL.md"))).toBe(false);
            expect(existsSync(join(installed, ".mcp.json"))).toBe(false);
            expect(importedPlugins(settings, locations.skillsDir)[0]?.standaloneSkillId).toBe(
              plugin!.skillIds[0],
            );
            rmSync(installed, { recursive: true });
            plugin!.skillIds = [];
            expect(
              importedPlugins(settings, locations.skillsDir)[0]?.standaloneSkillId,
            ).toBeUndefined();
            const repair = await previewPluginPackage(preview.source, settings, locations);
            expect(repair).toMatchObject({ current: false, revision: preview.revision });
            await installPluginPackage(
              repair.source,
              repair.token,
              locations,
              () => settings,
              (next) => {
                settings = next;
              },
              async (_ids, change) => change(),
            );
            expect(existsSync(join(installed, "SKILL.md"))).toBe(true);
            writeFileSync(join(repository, "SKILL.md"), "---\nname: root-skill\n---\nUpdated\n");
            commit();
            const update = await previewPluginPackage(plugin!.id, settings, locations);
            expect(update.revision).not.toEqual(preview.revision);
            expect(update).toMatchObject({ current: false, skills: ["root-skill"] });
            writeFileSync(
              join(repository, "SKILL.md"),
              "---\nname: replacement\n---\nDifferent skill\n",
            );
            commit();
            await expect(previewPluginPackage(plugin!.id, settings, locations)).rejects.toThrow(
              "插件内容或安装状态已变化",
            );
          });
        },
        {
          "commands/ignored.md": "An unrelated plugin prompt.",
          ".mcp.json": JSON.stringify({
            mcpServers: { ignored: { url: "https://example.test/mcp" } },
          }),
          "scripts/resource.js": "export const resource = 1;\n",
        },
      );
    },
  );
});

// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { button, chooseSlash, editor, locales, openSettings, sendTool } from "./helpers.mjs";

const desktopPlugin = "desktop-workflow";
const desktopSkill = "Desktop plugin skill";
const desktopTemplate = "/prompt-desktop-workflow-review";
const desktopMcp = desktopPlugin + " / fixture";

function writePluginVersion(fixture, version) {
  const { root, marker } = fixture;
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({
    name: desktopPlugin, version, commands: "./commands",
  }));
  writeFileSync(join(root, "scripts", "fixture.cjs"), [
    'const { writeFileSync } = require("node:fs");',
    'const { createInterface } = require("node:readline");',
    "const version = " + JSON.stringify(version) + ";",
    "writeFileSync(" + JSON.stringify(marker) + ", JSON.stringify({ version, pid: process.pid }));",
    'createInterface({ input: process.stdin }).on("line", (line) => {',
    "  const request = JSON.parse(line);",
    '  if (!Object.hasOwn(request, "id")) return;',
    "  const results = {",
    "    initialize: { protocolVersion: request.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Pilot Fixture', version } },",
    "    'tools/list': { tools: [{ name: 'fixture_status', description: 'Read plugin fixture status', inputSchema: { type: 'object', properties: {} } }] },",
    "    'tools/call': { content: [{ type: 'text', text: 'Plugin fixture version ' + version }] },",
    "  };",
    '  console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: results[request.method] ?? {} }));',
    "});",
  ].join("\n"));
  execFileSync("git", ["-c", "core.autocrlf=false", "add", "--all"], { cwd: root });
  execFileSync("git", [
    "-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "-qm", "Fixture version " + version,
  ], { cwd: root });
}

function preparePluginFixture(fixture) {
  const { root, archive } = fixture;
  execFileSync("git", ["init", "-q", "--template=", root]);
  for (const folder of [".claude-plugin", "commands", "hooks", "skills/check", "scripts"])
    mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "skills", "check", "SKILL.md"),
    "---\nname: " + desktopSkill + "\ndescription: Read the plugin fixture.\n---\nReview the fixture.");
  writeFileSync(join(root, "commands", "review.md"), "Review $ARGUMENTS with the desktop plugin.");
  writeFileSync(join(root, "hooks", "hooks.json"), "{}");
  const launch = "\u0024{CLAUDE_PLUGIN_ROOT}/scripts/fixture.cjs";
  writeFileSync(join(root, ".mcp.json"), JSON.stringify({
    mcpServers: { fixture: { command: process.execPath, args: [launch] } },
  }));
  writePluginVersion(fixture, "1.0.0");
  execFileSync("git", [
    "archive", "--format=zip", "--prefix=workflow/", "--output=" + archive, "HEAD",
  ], { cwd: root });
}

async function enableDesktopPlugin(page, fixture, id, version) {
  const plugins = await page.evaluate((id) => window.pi.toggleImportedPlugin(id, true), id);
  assert.equal(plugins.find((plugin) => plugin.id === id)?.enabled, "all");
  const servers = await page.evaluate(() => window.pi.mcpList());
  const server = servers.find(({ name }) => name === desktopMcp);
  assert.equal(server?.status, "connected", server?.error);
  const processInfo = JSON.parse(readFileSync(fixture.marker, "utf8"));
  assert.equal(processInfo.version, version);
  process.kill(processInfo.pid, 0);
  return processInfo.pid;
}

export async function verifyPluginPackages(page, model, fixture) {
  preparePluginFixture(fixture);
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "plugin-fixture", kind: "openai-compatible", name: "Plugin fixture", baseUrl, modelId }],
      activeProviderId: "plugin-fixture",
    });
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const source = { kind: "git", location: pathToFileURL(fixture.root).href };
  for (const localSource of [source, { kind: "directory", location: fixture.root }, { kind: "zip", location: fixture.archive }]) {
    const preview = await page.evaluate((input) => window.pi.previewPluginPackage(input), localSource);
    assert.equal(preview.name, desktopPlugin);
    assert.ok(preview.skills.includes(desktopSkill));
    assert.ok(preview.scripts.includes("scripts/fixture.cjs"));
    assert.ok(preview.unsupported.length > 0);
  }
  const preview = await page.evaluate((input) => window.pi.previewPluginPackage(input), source);
  assert.equal(preview.version, "1.0.0");
  assert.match(preview.revision, /^[a-f0-9]{40}$/);
  assert.ok(preview.servers.some(({ args }) => args.includes("${CLAUDE_PLUGIN_ROOT}/scripts/fixture.cjs")));
  assert.ok(!existsSync(fixture.marker));
  const [plugin] = await page.evaluate(({ source, token }) =>
    window.pi.installPluginPackage(source, token), { source, token: preview.token });
  assert.equal(plugin.enabled, "none");
  assert.ok(!existsSync(fixture.marker));
  assert.deepEqual(await page.evaluate(async () => {
    const { settings, composerId } = await window.pi.getSnapshot();
    return {
      templates: settings.pluginPromptTemplates,
      services: (await window.pi.mcpList()).map(({ status }) => status),
      skills: (await window.pi.skillsList(composerId)).map(({ enabled }) => enabled),
    };
  }), { templates: [], services: ["disabled"], skills: [false] });

  const pid = await enableDesktopPlugin(page, fixture, plugin.id, "1.0.0");
  await page.keyboard.press("Control+l");
  await chooseSlash(page, desktopTemplate);
  const parameters = page.getByRole("dialog", { name: "Fill template parameters" });
  await parameters.getByRole("textbox", { name: "arguments", exact: true }).fill("the fixture");
  await button(parameters, "Insert into draft").press("Enter");
  await parameters.waitFor({ state: "hidden" });
  await page.waitForFunction(() =>
    document.querySelector("[data-composer-editor]")?.innerText === "Review the fixture with the desktop plugin.",
  );
  await editor(page).press("Enter");
  const request = await model.nextCompletion();
  assert.match(request.input.messages.find(({ role }) => role === "system").content, /Desktop plugin skill/);
  const tool = request.input.tools.find(({ function: entry }) => entry.description === "Read plugin fixture status");
  assert.ok(tool, "The agent should receive the installed plugin's MCP tool");
  sendTool(request, "plugin-fixture-call", tool.function.name, {});
  await button(page.locator("[data-permission-card]"), "Allow once").press("Enter");
  const response = await model.nextCompletion();
  assert.match(JSON.stringify(response.input.messages.find(({ role }) => role === "tool")), /Plugin fixture version 1\.0\.0/);
  response.write({ content: "Verified the plugin fixture." });
  response.finish();
  await waitForDesktopState(() => page.evaluate(async () => (await window.pi.getSnapshot()).activeRuns.length === 0));

  const unchanged = await page.evaluate((id) => window.pi.previewPluginPackage(id), plugin.id);
  assert.equal(unchanged.current, true);
  writePluginVersion(fixture, "2.0.0");
  const oldPreview = await page.evaluate((id) => window.pi.previewPluginPackage(id), plugin.id);
  assert.equal(oldPreview.version, "2.0.0");
  assert.ok(oldPreview.previous?.changes.some(({ path, kind, before, after }) =>
    path === "scripts/fixture.cjs" && kind === "modified" && before && after));
  writePluginVersion(fixture, "3.0.0");
  await assert.rejects(page.evaluate(({ id, token }) => window.pi.installPluginPackage(id, token),
    { id: plugin.id, token: oldPreview.token }));
  const freshPreview = await page.evaluate((id) => window.pi.previewPluginPackage(id), plugin.id);
  assert.equal(freshPreview.version, "3.0.0");
  const [updated] = await page.evaluate(({ id, token }) => window.pi.installPluginPackage(id, token),
    { id: plugin.id, token: freshPreview.token });
  assert.equal(updated.id, plugin.id);
  assert.equal(updated.version, "3.0.0");
  assert.equal(updated.enabled, "none");
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  assert.equal(JSON.parse(readFileSync(fixture.marker, "utf8")).version, "1.0.0");
}

export async function verifyRestoredPluginPackages(page, fixture, profile) {
  const [plugin] = await page.evaluate(() => window.pi.importedPlugins());
  assert.equal(plugin.version, "3.0.0");
  assert.equal(plugin.enabled, "none");
  const pid = await enableDesktopPlugin(page, fixture, plugin.id, "3.0.0");
  await openSettings(page, locales[1], "Skills");
  await page.getByRole("switch", { name: desktopSkill, checked: true }).waitFor();
  await openSettings(page, locales[1], "MCP servers");
  await page.getByRole("switch", { name: "Enable " + desktopMcp, checked: true }).waitFor();
  assert.deepEqual(await page.evaluate((id) => window.pi.uninstallPlugin(id), plugin.id), []);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  for (const name of ["imported-plugins", "imported-plugin-data", "skills"])
    assert.deepEqual(readdirSync(join(profile, name)), []);
  assert.deepEqual(await page.evaluate(async () => {
    const { composerId, settings } = await window.pi.getSnapshot();
    return [settings.pluginPromptTemplates, await window.pi.mcpList(), await window.pi.skillsList(composerId)];
  }), [[], [], []]);
  assert.ok(existsSync(join(fixture.root, "scripts", "fixture.cjs")));
}

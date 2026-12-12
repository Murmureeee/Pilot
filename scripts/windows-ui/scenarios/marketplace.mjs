// @env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assertFits,
  button,
  expectFeedback,
  locales,
  minimumTextContrast,
  narrow,
  openSettings,
  resize,
  selectAppearance,
  wide,
} from "./helpers.mjs";

function discoveryLabels(locale) {
  return locale === locales[1]
    ? {
        market: "Extensions Marketplace", skills: "Skills",
        query: "Search MCP servers by name",
        manageSources: "Manage sources…", sources: "Manage sources",
        configure: "Preview MCP installation", previewMcp: "Preview install…",
      }
    : {
        market: "扩展市场", skills: "技能",
        query: "按名称搜索 MCP 服务",
        manageSources: "管理来源…", sources: "管理来源",
        configure: "预览安装 MCP 服务", previewMcp: "预览安装…",
      };
}

const customRegistry = "https://registry.marketplace.example.test/v0.1/servers";
const discoveryHeaderSecret = "Bearer pilot-marketplace-header-fixture";
const discoveryEnvSecret = "pilot-marketplace-env-fixture";
const discoveryRegistrySecret = "pilot-private-registry-default";
const standaloneSkill = "fixture-standalone";

function writeDiscoveryMarket(root) {
  execFileSync("git", ["init", "-q", "--template=", root]);
  const standalone = join(root, "skills", standaloneSkill);
  mkdirSync(join(standalone, "scripts"), { recursive: true });
  writeFileSync(join(standalone, "SKILL.md"), "---\nname: " + standaloneSkill + "\ndescription: Verify the marketplace skill.\n---\nFixture instructions.\n");
  writeFileSync(join(standalone, "reference.md"), "Fixture skill reference.\n");
  writeFileSync(join(standalone, "scripts", "fixture.cjs"), 'console.log("Marketplace fixture");\n');
  execFileSync("git", ["-c", "core.autocrlf=false", "add", "--all"], { cwd: root });
  execFileSync("git", [
    "-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid", "-c", "commit.gpgSign=false",
    "commit", "-qm", "Add discovery marketplace fixture",
  ], { cwd: root });
}

async function mockDiscoverySources(app, root) {
  await app.evaluate(({ session }, { remote, customRegistry, standaloneSkill, discoveryRegistrySecret }) => {
    const gitConfigIndex = Number(process.env.GIT_CONFIG_COUNT ?? "0");
    process.env["GIT_CONFIG_KEY_" + gitConfigIndex] = "url." + remote + ".insteadOf";
    process.env["GIT_CONFIG_VALUE_" + gitConfigIndex] = "https://github.com/Fixture/skills.git";
    process.env.GIT_CONFIG_COUNT = String(gitConfigIndex + 1);
    const partition = session.fromPartition("pilot-network", { cache: false });
    const original = partition.fetch.bind(partition);
    const receipts = { searches: [], skills: [], connections: [] };
    globalThis.pilotDiscoveryReceipts = receipts;
    partition.fetch = async (request, options) => {
      const url = new URL(typeof request === "string" ? request : request.url ?? request.href);
      if (url.hostname === "skills.sh" && url.pathname === "/api/search") {
        const query = url.searchParams.get("q");
        receipts.skills.push(query);
        const skills = query === standaloneSkill
          ? [{ id: "Fixture/skills/" + standaloneSkill, name: standaloneSkill, source: "Fixture/skills", installs: 10 }]
          : [];
        return Response.json({ skills });
      }
      if (url.hostname.endsWith(".discovery.example.test")) {
        receipts.connections.push(url.href);
        return new Response(null, { status: 503 });
      }
      if (!["registry.modelcontextprotocol.io", new URL(customRegistry).hostname].includes(url.hostname))
        return original(request, options);
      const query = url.searchParams.get("search");
      const cursor = url.searchParams.get("cursor");
      receipts.searches.push({ hostname: url.hostname, path: url.pathname, query, cursor, version: url.searchParams.get("version"),
        credentials: options.credentials });
      if (query === "broken") return new Response(null, { status: 503 });
      if (url.hostname === new URL(customRegistry).hostname) return Response.json({
        servers: [{ server: {
          name: "io.github.Fixture/team",
          title: "Team Registry fixture",
          version: "1.0.0",
          remotes: [{ type: "streamable-http", url: "https://team-registry.discovery.example.test/mcp" }],
        } }],
      });
      if (cursor === "next:1") return Response.json({
        servers: [{ server: { name: "io.github.Fixture/legacy", title: "Legacy fixture", version: "1.0.0",
          remotes: [{ type: "sse", url: "https://legacy.discovery.example.test/sse" }] } }],
      });
      return Response.json({
        servers: [
          { server: { name: "io.github.Fixture/http", title: "HTTP discovery fixture", description: "Fixture for review", version: "1.2.3",
            repository: { url: "https://github.com/Fixture/discovery" },
            remotes: [{ type: "streamable-http", url: "https://{tenant}.discovery.example.test/mcp",
              headers: [
                { name: "Authorization", description: "Access key for the fixture server.", isSecret: true,
                  isRequired: true, default: discoveryRegistrySecret },
                { name: "X-Fixture-Mode", description: "Fixture request mode.", default: "demo" },
              ] }] } },
          { server: { name: "io.github.Fixture/stdio", title: "Stdio discovery fixture", version: "2.0.0",
            packages: [{ registryType: "npm", identifier: "@fixture/discovery", version: "2.0.0",
              transport: { type: "stdio" }, environmentVariables: [
                { name: "FIXTURE_MODE", description: "Fixture process mode.", default: "demo", choices: ["demo", "analysis"] },
                { name: "FIXTURE_RETRIES", format: "number", default: "2" },
                { name: "FIXTURE_TOKEN", description: "Access key for the fixture process.", isSecret: true, isRequired: true },
              ] }] } },
          { server: { name: "io.github.Fixture/multiple", title: "Multiple connections fixture", version: "3.0.0",
            remotes: [
              { type: "streamable-http", url: "https://multiple.discovery.example.test/mcp",
                headers: [{ name: "X-Switch-Token", isSecret: true, isRequired: true }] },
              { type: "streamable-http", url: "https://private.discovery.example.test/mcp?token={token}",
                variables: { token: { isSecret: true, default: discoveryRegistrySecret } } },
            ],
            packages: [
              { registryType: "npm", identifier: "@fixture/discovery-alternate", version: "3.0.0", transport: { type: "stdio" } },
              { registryType: "npm", identifier: "@fixture/discovery-unsafe", version: "3.0.0", transport: { type: "stdio" },
                packageArguments: [{ type: "named", name: "--token", isSecret: true, isRequired: true, default: discoveryRegistrySecret }] },
            ] } },
        ],
        metadata: { nextCursor: "next:1" },
      });
    };
  }, { remote: pathToFileURL(root).href, customRegistry, standaloneSkill, discoveryRegistrySecret });
}

async function selectMarketplaceTab(page, name) {
  await page.getByRole("tab", { name, exact: true }).click();
  await page.getByRole("tab", { name, exact: true, selected: true }).waitFor();
}

async function discoveredSkills(page) {
  return page.evaluate(async () => {
    const { composerId } = await window.pi.getSnapshot();
    return (await window.pi.skillsList(composerId)).map(({ name }) => name).sort();
  });
}

export async function verifyDiscovery(page, window, app, root) {
  writeDiscoveryMarket(root);
  await mockDiscoverySources(app, root);
  const en = locales[1];
  let locale = locales[0];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const next of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, locale, next, theme);
        locale = next;
        const labels = discoveryLabels(locale);
        const shortcut = page.locator("[data-marketplace-shortcut]");
        assert.equal(await shortcut.getAttribute("aria-label"), labels.market);
        await shortcut.press("Enter");
        await page.getByRole("heading", { name: labels.market, exact: true }).waitFor();
        assert.equal(await page.getByRole("tab", { name: /^(Plugins|插件)$/ }).count(), 0);
        await selectMarketplaceTab(page, labels.skills);
        const skillQuery = page.locator("#skill-marketplace-query");
        await skillQuery.scrollIntoViewIfNeeded();
        await assertFits(skillQuery);
        await selectMarketplaceTab(page, "MCP");
        const registry = page.locator('[data-discovery="mcp"]');
        const sourcesTrigger = button(registry, labels.manageSources);
        await sourcesTrigger.press("Enter");
        const sources = page.getByRole("dialog", { name: labels.sources, exact: true });
        await assertFits(sources);
        await page.keyboard.press("Escape");
        await sources.waitFor({ state: "hidden" });
        await sourcesTrigger.and(page.locator(":focus")).waitFor();
        const query = registry.getByRole("searchbox", { name: labels.query });
        await button(registry, locale === en ? "Search" : "搜索").and(page.locator(":enabled")).waitFor();
        await query.scrollIntoViewIfNeeded();
        await assertFits(query);
        await query.fill("fixture");
        await query.press("Enter");
        const http = registry.locator('[data-registry-entry="io.github.Fixture/http"]');
        await http.waitFor();
        const grid = registry.locator("[data-marketplace-grid]");
        const columns = await grid.evaluate((element) =>
          getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length,
        );
        if (size === wide) assert.ok(columns > 1, "The wide market shows multiple columns");
        if (zoom === 1.5) assert.equal(columns, 1, "The zoomed narrow market has one column");
        await button(http, labels.previewMcp).press("Enter");
        const edit = page.getByRole("dialog", { name: labels.configure });
        await assertFits(edit);
        contrast = Math.min(contrast, await minimumTextContrast(edit, "h2, p, label"));
        await page.keyboard.press("Escape");
        await edit.waitFor({ state: "hidden" });
        await button(http, labels.previewMcp).and(page.locator(":focus")).waitFor();
        await page.keyboard.press("Control+l");
        console.log("Checked discovery at " + size.width + " × " + size.height + " " +
          zoom * 100 + "% " + locale.lang + " " + theme);
      }
    }
  }
  assert.ok(contrast >= 4.5);
  console.log("MCP discovery review text minimum contrast " + contrast.toFixed(2) + ":1");
  await resize(page, window, wide);

  await openSettings(page, en, "Extensions Marketplace");
  const navigation = page.getByRole("navigation", { name: "Settings", exact: true });
  const settingsSearch = navigation.getByRole("searchbox", { name: "Search settings" });
  await settingsSearch.fill("no-matching-fixture-setting");
  await navigation.getByRole("status").getByText("No matching settings").waitFor();
  await button(navigation, "Clear search").press("Enter");
  await settingsSearch.and(page.locator(":focus")).waitFor();
  assert.equal(await settingsSearch.inputValue(), "");
  await settingsSearch.fill("Connect external tool servers");
  await settingsSearch.press("Enter");
  await page.getByRole("heading", { name: "MCP servers", exact: true }).and(page.locator(":focus")).waitFor();
  await openSettings(page, en, "Extensions Marketplace");
  await selectMarketplaceTab(page, "Skills");
  const skillQuery = page.locator("#skill-marketplace-query");
  await skillQuery.fill(standaloneSkill);
  await skillQuery.press("Enter");
  const skillResult = page.locator("[data-skill-marketplace-entry]").filter({ hasText: standaloneSkill });
  await skillResult.and(page.locator("[data-marketplace-card]")).waitFor();
  await selectMarketplaceTab(page, "MCP");
  await selectMarketplaceTab(page, "Skills");
  assert.equal(await skillQuery.inputValue(), standaloneSkill);
  await skillResult.waitFor();
  await button(skillResult, "Preview install…").press("Enter");
  const skillPreview = page.getByRole("dialog", { name: "Install skill" });
  await skillPreview.getByRole("heading", { name: standaloneSkill, exact: true }).waitFor();
  await skillPreview.getByText("scripts/fixture.cjs", { exact: true }).waitFor();
  assert.deepEqual(await discoveredSkills(page), []);
  await page.keyboard.press("Escape");
  await skillPreview.waitFor({ state: "hidden" });
  await button(skillResult, "Preview install…").and(page.locator(":focus")).waitFor();
  assert.deepEqual(await discoveredSkills(page), []);
  await button(skillResult, "Preview install…").press("Enter");
  await skillPreview.getByRole("heading", { name: standaloneSkill, exact: true }).waitFor();
  await button(skillPreview, "Confirm installation").press("Enter");
  await skillPreview.waitFor({ state: "hidden" });
  await expectFeedback(page, "Skill installed. You can enable it in Skills settings.");
  assert.deepEqual(await discoveredSkills(page), [standaloneSkill]);
  const installedDirectory = await page.evaluate(async (name) => {
    const { composerId } = await window.pi.getSnapshot();
    return (await window.pi.skillsList(composerId)).find((skill) => skill.name === name)?.directory;
  }, standaloneSkill);
  assert.ok(installedDirectory);
  const reference = readFileSync(join(installedDirectory, "reference.md"), "utf8");
  assert.equal(reference.replaceAll("\r\n", "\n"), "Fixture skill reference.\n");
  await skillResult.getByText("Off", { exact: true }).waitFor();
  await button(skillResult, "Manage").press("Enter");
  const installedSkill = page.locator("[data-managed-skill]").filter({ hasText: standaloneSkill });
  await installedSkill.and(page.locator(":focus")).waitFor();
  const skillSwitch = installedSkill.getByRole("switch", { name: standaloneSkill });
  assert.equal(await skillSwitch.getAttribute("aria-checked"), "false");
  await skillSwitch.press("Space");
  await installedSkill.getByRole("switch", { name: standaloneSkill, checked: true }).waitFor();

  await openSettings(page, en, "Extensions Marketplace");
  await selectMarketplaceTab(page, "MCP");
  const registry = page.locator('[data-discovery="mcp"]');
  const query = registry.getByRole("searchbox", { name: "Search MCP servers by name" });
  await button(registry, "Search").and(page.locator(":enabled")).waitFor();
  await query.fill("ab");
  assert.ok(await button(registry, "Search").isDisabled());
  await query.fill("broken");
  await query.press("Enter");
  await registry.getByRole("alert").filter({ hasText: /Could not reach MCP Registry/ }).waitFor();
  await query.fill("fixture");
  await query.press("Enter");
  const http = registry.locator('[data-registry-entry="io.github.Fixture/http"]');
  await http.getByText("HTTP discovery fixture", { exact: true }).waitFor();
  await http.and(page.locator("[data-marketplace-card]")).waitFor();
  await button(registry, "Load more").press("Enter");
  await registry.getByText("No supported connection is available for this entry.").waitFor();
  await selectMarketplaceTab(page, "Skills");
  await selectMarketplaceTab(page, "MCP");
  assert.equal(await query.inputValue(), "fixture");
  await registry.getByText("No supported connection is available for this entry.").waitFor();
  const edit = page.getByRole("dialog", { name: "Preview MCP installation" });
  const multiple = registry.locator('[data-registry-entry="io.github.Fixture/multiple"]');
  await button(multiple, "Preview install…").press("Enter");
  const connections = edit.locator("[data-mcp-registry-connection]");
  await connections.first().waitFor();
  assert.equal(await connections.count(), 4);
  const unavailable = connections.filter({ hasText: "This connection uses a secret in its URL or command arguments." });
  assert.equal(await unavailable.count(), 2);
  for (const connection of await unavailable.all()) {
    assert.ok(await button(connection, "Use configuration").isDisabled());
  }
  assert.ok(!(await edit.innerText()).includes(discoveryRegistrySecret));
  const multipleHttp = connections.filter({ hasText: "https://multiple.discovery.example.test/mcp" });
  const multipleStdio = connections.filter({ hasText: "@fixture/discovery-alternate@3.0.0" });
  await multipleHttp.getByText("Streamable HTTP", { exact: true }).waitFor();
  await button(multipleHttp, "Use configuration").press("Enter");
  const switchToken = edit.getByLabel(/^X-Switch-Token\s*\*?$/);
  await switchToken.fill(discoveryHeaderSecret);
  await button(edit, "Back to connections").press("Enter");
  await button(multipleStdio, "Use configuration").press("Enter");
  assert.equal(await edit.getByRole("textbox", { name: "Command", exact: true }).inputValue(), "npx");
  assert.equal(await edit.getByRole("textbox", { name: "Arguments (one per line)" }).inputValue(),
    "--yes\n@fixture/discovery-alternate@3.0.0");
  await switchToken.waitFor({ state: "hidden" });
  await button(edit, "Back to connections").press("Enter");
  await button(multipleHttp, "Use configuration").press("Enter");
  assert.equal(await switchToken.inputValue(), "");
  assert.deepEqual(await page.evaluate(() => window.pi.mcpList()), []);
  await page.keyboard.press("Escape");
  await edit.waitFor({ state: "hidden" });
  await button(multiple, "Preview install…").and(page.locator(":focus")).waitFor();
  assert.deepEqual(await page.evaluate(() => window.pi.mcpList()), []);
  await button(http, "Preview install…").press("Enter");
  await edit.getByText("Version 1.2.3", { exact: true }).waitFor();
  await edit.getByText("https://github.com/Fixture/discovery", { exact: true }).waitFor();
  const endpoint = edit.getByRole("textbox", { name: "URL", exact: true });
  const authorization = edit.getByLabel(/^Authorization\s*\*?$/);
  const requestMode = edit.getByRole("textbox", { name: "X-Fixture-Mode", exact: true });
  const save = button(edit, "Save").and(page.locator(":enabled"));
  const advanced = edit.locator("summary").filter({ hasText: /^Advanced configuration$/ });
  const headers = edit.getByRole("textbox", { name: "Request headers (JSON)" });
  assert.equal(await endpoint.inputValue(), "https://{tenant}.discovery.example.test/mcp");
  assert.equal(await authorization.getAttribute("type"), "password");
  assert.equal(await authorization.inputValue(), "");
  assert.equal(await requestMode.inputValue(), "demo");
  await edit.getByText("Access key for the fixture server.", { exact: true }).waitFor();
  await edit.getByText("Fixture request mode.", { exact: true }).waitFor();
  await save.press("Enter");
  await edit.getByRole("alert").getByText("This field is required.", { exact: true }).waitFor();
  await authorization.and(page.locator(":focus")).waitFor();
  assert.equal(await authorization.getAttribute("aria-invalid"), "true");
  assert.match(await authorization.evaluate((field) =>
    field.getAttribute("aria-describedby").split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(" "),
  ), /This field is required\./);
  await authorization.fill(discoveryHeaderSecret);
  await save.press("Enter");
  await edit.getByRole("alert").filter({ hasText: /Replace the placeholders/ }).waitFor();
  await endpoint.fill("https://team.discovery.example.test/mcp");
  await headers.waitFor({ state: "hidden" });
  await advanced.press("Enter");
  assert.deepEqual(JSON.parse(await headers.inputValue()), { "X-Fixture-Mode": "demo" });
  await headers.fill("{");
  await button(edit, "Apply JSON").press("Enter");
  await edit.getByRole("alert").filter({ hasText: /JSON/i }).waitFor();
  await button(edit, "Cancel JSON edits").press("Enter");
  assert.equal(await requestMode.inputValue(), "demo");
  if (!(await headers.isVisible())) await advanced.press("Enter");
  assert.deepEqual(JSON.parse(await headers.inputValue()), { "X-Fixture-Mode": "demo" });
  await headers.fill(JSON.stringify({ authorization: "invalid-fixture-override" }));
  await button(edit, "Apply JSON").press("Enter");
  await edit.getByRole("alert").getByText("Enter sensitive values in the fields above.", { exact: true }).waitFor();
  assert.equal(await authorization.inputValue(), discoveryHeaderSecret);
  await headers.fill(JSON.stringify({ "X-Fixture-Mode": "advanced", "X-Fixture-Extra": "retained" }));
  await button(edit, "Apply JSON").press("Enter");
  assert.equal(await requestMode.inputValue(), "advanced");
  await requestMode.fill("updated");
  if (!(await headers.isVisible())) await advanced.press("Enter");
  assert.deepEqual(JSON.parse(await headers.inputValue()), { "X-Fixture-Mode": "updated", "X-Fixture-Extra": "retained" });
  assert.equal(await authorization.inputValue(), discoveryHeaderSecret);
  await app.evaluate(({ safeStorage }) => {
    const encrypt = safeStorage.encryptStringAsync;
    safeStorage.encryptStringAsync = async () => {
      safeStorage.encryptStringAsync = encrypt;
      throw new Error("Fixture key service failure");
    };
  });
  await save.press("Enter");
  await edit.getByRole("alert").filter({ hasText: /System key storage is unavailable/ }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.pi.mcpList()), []);
  assert.equal(await authorization.inputValue(), discoveryHeaderSecret);
  assert.equal(await requestMode.inputValue(), "updated");
  await save.press("Enter");
  await edit.waitFor({ state: "hidden" });
  await expectFeedback(page, "MCP configuration saved. Enable it from the server list.");
  await http.getByText("Off", { exact: true }).waitFor();
  await button(http, "Manage").and(page.locator(":focus")).waitFor();
  await button(http, "Manage").press("Enter");
  await page.locator("[data-managed-mcp]:focus").filter({ hasText: "HTTP discovery fixture" }).waitFor();
  await openSettings(page, en, "Extensions Marketplace");
  await selectMarketplaceTab(page, "MCP");
  await button(registry, "Search").and(page.locator(":enabled")).waitFor();
  await query.fill("fixture");
  await query.press("Enter");
  await http.getByText("Off", { exact: true }).waitFor();
  const stdio = registry.locator('[data-registry-entry="io.github.Fixture/stdio"]');
  await button(stdio, "Preview install…").press("Enter");
  assert.equal(await edit.getByRole("textbox", { name: "Command", exact: true }).inputValue(), "npx");
  const args = edit.getByRole("textbox", { name: "Arguments (one per line)" });
  assert.equal(await args.inputValue(), "--yes\n@fixture/discovery@2.0.0");
  const processMode = edit.getByRole("combobox", { name: "FIXTURE_MODE", exact: true });
  const processRetries = edit.getByRole("textbox", { name: "FIXTURE_RETRIES", exact: true });
  const processToken = edit.getByLabel(/^FIXTURE_TOKEN\s*\*?$/);
  await edit.getByText("Fixture process mode.", { exact: true }).waitFor();
  await processMode.getByText("demo", { exact: true }).waitFor();
  assert.equal(await processRetries.inputValue(), "2");
  assert.equal(await processToken.getAttribute("type"), "password");
  await processToken.fill(discoveryEnvSecret);
  assert.equal(await page.evaluate(async () => (await window.pi.mcpList()).length), 1);
  await page.keyboard.press("Escape");
  await edit.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(async () => (await window.pi.mcpList()).length), 1);
  await button(stdio, "Preview install…").and(page.locator(":focus:enabled")).press("Enter");
  assert.equal(await processToken.inputValue(), "");
  await args.fill("--yes\n@fixture/discovery@2.0.0\n--fixture");
  await processToken.fill(discoveryEnvSecret);
  await processMode.press("Enter");
  await page.getByRole("option", { name: "analysis", exact: true }).click();
  await processMode.getByText("analysis", { exact: true }).waitFor();
  await processRetries.fill("not-a-number");
  await save.press("Enter");
  await processRetries.and(page.locator('[aria-invalid="true"]:focus')).waitFor();
  await processRetries.fill("3");
  await advanced.press("Enter");
  const environment = edit.getByRole("textbox", { name: "Environment variables (JSON)" });
  assert.deepEqual(JSON.parse(await environment.inputValue()), { FIXTURE_MODE: "analysis", FIXTURE_RETRIES: "3" });
  await save.press("Enter");
  await edit.waitFor({ state: "hidden" });
  await button(stdio, "Manage").and(page.locator(":focus")).waitFor();
  const manageRegistrySources = button(registry, "Manage sources…");
  await manageRegistrySources.press("Enter");
  const registrySourcesDialog = page.getByRole("dialog", { name: "Manage sources", exact: true });
  const registryAddress = registrySourcesDialog.locator("#mcp-registry-url");
  await registryAddress.fill(customRegistry);
  await registryAddress.press("Enter");
  await registrySourcesDialog.getByText("registry.marketplace.example.test/v0.1/servers", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await registrySourcesDialog.waitFor({ state: "hidden" });
  await manageRegistrySources.and(page.locator(":focus")).waitFor();
  await registry.locator("#mcp-registry-source").getByText("registry.marketplace.example.test", { exact: false }).waitFor();
  await query.fill("team fixture");
  await query.press("Enter");
  await registry.locator('[data-registry-entry="io.github.Fixture/team"]').waitFor();
  await openSettings(page, en, "MCP servers");
  for (const name of ["HTTP discovery fixture", "Stdio discovery fixture"]) {
    const toggle = page.getByRole("switch", { name: "Enable " + name });
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
  }
  const receipts = await app.evaluate(() => globalThis.pilotDiscoveryReceipts);
  assert.ok(receipts.searches.some(({ cursor, query }) => cursor === "next:1" && query === "fixture"));
  assert.ok(receipts.searches.some(({ hostname, query }) => hostname === "registry.marketplace.example.test" && query === "team fixture"));
  assert.ok(receipts.searches.every(({ path, version, credentials }) =>
    path === "/v0.1/servers" && version === "latest" && credentials === "omit"));
  assert.deepEqual(receipts.connections, []);
  assert.deepEqual(receipts.skills, [standaloneSkill]);

  const { settingsDir } = await page.evaluate(() => window.pi.getAppInfo());
  const report = join(settingsDir, "marketplace-diagnostics.json");
  await app.evaluate(({ dialog }, filePath) => {
    const original = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => {
      dialog.showSaveDialog = original;
      return { canceled: false, filePath };
    };
  }, report);
  assert.equal(await page.evaluate(() => window.pi.exportDiagnostics("en")), true);
  const diagnostics = readFileSync(report, "utf8");
  assert.equal(JSON.parse(diagnostics).runtime.platform, process.platform);
  for (const secret of [discoveryHeaderSecret, discoveryEnvSecret, discoveryRegistrySecret]) {
    assert.ok(!diagnostics.includes(secret), "The diagnostic export must omit credential values");
  }

  await openSettings(page, en, "Skills");
  await page.getByRole("switch", { name: standaloneSkill, checked: true }).waitFor();
  const shortcut = page.locator("[data-marketplace-shortcut]");
  const railOptions = page.getByRole("group", { name: "Customize navigation", exact: true });
  await railOptions.click({ button: "right" });
  await page.getByRole("menuitemcheckbox", { name: "Extensions Marketplace", exact: true, checked: true }).click();
  await shortcut.waitFor({ state: "hidden" });
  await railOptions.and(page.locator(":focus")).waitFor();
  await openSettings(page, en, "Appearance");
  assert.equal(await page.locator("#settings-marketplace-shortcut").count(), 0);
}

export async function verifyRestoredDiscovery(page, app, root) {
  await mockDiscoverySources(app, root);
  const en = locales[1];
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const servers = await page.evaluate(() => window.pi.mcpList());
  assert.deepEqual(servers.map(({ name, status, policy, transport }) => ({ name, status, policy, transport })), [
    { name: "HTTP discovery fixture", status: "disabled", policy: "confirm",
      transport: { type: "http", url: "https://team.discovery.example.test/mcp" } },
    { name: "Stdio discovery fixture", status: "disabled", policy: "confirm",
      transport: { type: "stdio", command: "npx", args: ["--yes", "@fixture/discovery@2.0.0", "--fixture"] } },
  ]);
  const { settingsDir } = await page.evaluate(() => window.pi.getAppInfo());
  const settings = readFileSync(join(settingsDir, "settings.json"), "utf8");
  const marketplaceServers = await page.evaluate(() => window.pi.marketplaceMcpServers());
  for (const secret of [discoveryHeaderSecret, discoveryEnvSecret, discoveryRegistrySecret]) {
    assert.ok(!settings.includes(secret), "Settings must omit plaintext credentials");
    assert.ok(!JSON.stringify([servers, marketplaceServers]).includes(secret), "Renderer IPC must omit saved credentials");
  }
  const saved = JSON.parse(settings).mcpServers;
  const headers = saved.find(({ name }) => name === "HTTP discovery fixture")?.encryptedHeaders;
  const environment = saved.find(({ name }) => name === "Stdio discovery fixture")?.encryptedEnv;
  assert.ok(headers && environment, "Both credential maps must be encrypted at rest");
  const [headerValues, envValues] = await app.evaluate(({ safeStorage }, encrypted) =>
    Promise.all(encrypted.map(async (value) => {
      const { result } = await safeStorage.decryptStringAsync(Buffer.from(value, "base64"));
      return Object.fromEntries(JSON.parse(result));
    })), [headers, environment]);
  assert.deepEqual(headerValues, {
    Authorization: discoveryHeaderSecret, "X-Fixture-Mode": "updated", "X-Fixture-Extra": "retained",
  });
  assert.deepEqual(envValues, { FIXTURE_MODE: "analysis", FIXTURE_RETRIES: "3", FIXTURE_TOKEN: discoveryEnvSecret });
  const shortcut = page.locator("[data-marketplace-shortcut]");
  assert.equal(await shortcut.count(), 0);
  await openSettings(page, en, "Extensions Marketplace");
  await selectMarketplaceTab(page, "MCP");
  const registry = page.locator('[data-discovery="mcp"]');
  const manageRegistrySources = button(registry, "Manage sources…");
  await manageRegistrySources.press("Enter");
  const registrySourcesDialog = page.getByRole("dialog", { name: "Manage sources", exact: true });
  const registryName = registrySourcesDialog.getByText("registry.marketplace.example.test/v0.1/servers", { exact: true });
  await registryName.waitFor();
  await button(registrySourcesDialog, /^Remove source(?: |$)/).press("Enter");
  await registryName.waitFor({ state: "hidden" });
  const registrySources = await page.evaluate(() => window.pi.mcpRegistrySources());
  assert.equal(registrySources.length, 1);
  assert.equal(registrySources[0].builtIn, true);
  assert.equal((await page.evaluate(() => window.pi.mcpList())).length, 2);
  await page.keyboard.press("Escape");
  await registrySourcesDialog.waitFor({ state: "hidden" });
  await manageRegistrySources.and(page.locator(":focus")).waitFor();
  const railOptions = page.getByRole("group", { name: "Customize navigation", exact: true });
  await railOptions.press("Shift+F10");
  const marketplace = page.getByRole("menuitemcheckbox", { name: "Extensions Marketplace", exact: true });
  await marketplace.and(page.locator('[aria-checked="false"]')).waitFor();
  await marketplace.press("Enter");
  await shortcut.waitFor();
  await railOptions.and(page.locator(":focus")).waitFor();
  await railOptions.click({ button: "right" });
  await marketplace.and(page.locator('[aria-checked="true"]')).waitFor();
  await page.keyboard.press("Escape");
  await marketplace.waitFor({ state: "hidden" });
  await openSettings(page, en, "Skills");
  await shortcut.press("Enter");
  await page.getByRole("heading", { name: "Extensions Marketplace", exact: true }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "Plugins", exact: true }).count(), 0);
  await openSettings(page, en, "Skills");
  await page.getByRole("switch", { name: standaloneSkill, checked: true }).waitFor();
  await button(page, "View skill " + standaloneSkill).press("Enter");
  const skillDetails = page.getByRole("dialog", { name: standaloneSkill, exact: true });
  await button(skillDetails, "Delete skill…").press("Enter");
  const confirmation = page.getByRole("dialog", { name: "Delete skill “" + standaloneSkill + "”?" });
  await button(confirmation, "Delete skill").press("Enter");
  await confirmation.waitFor({ state: "hidden" });
  assert.deepEqual(await discoveredSkills(page), []);
  await button(page, "Discover skills").press("Enter");
  await page.getByRole("tab", { name: "Skills", exact: true, selected: true }).waitFor();
  const skillQuery = page.locator("#skill-marketplace-query");
  await skillQuery.fill(standaloneSkill);
  await skillQuery.press("Enter");
  const skillResult = page.locator("[data-skill-marketplace-entry]").filter({ hasText: standaloneSkill });
  await button(skillResult, "Preview install…").press("Enter");
  const preview = page.getByRole("dialog", { name: "Install skill", exact: true });
  await button(preview, "Confirm installation").press("Enter");
  await preview.waitFor({ state: "hidden" });
  assert.deepEqual(await discoveredSkills(page), [standaloneSkill]);
  await openSettings(page, en, "MCP servers");
  await button(page, "Discover MCP servers").press("Enter");
  await page.getByRole("tab", { name: "MCP", exact: true, selected: true }).waitFor();
}

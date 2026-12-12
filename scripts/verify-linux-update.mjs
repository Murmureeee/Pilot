// @env node
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { chromium } from "playwright-core";

import {
  expectUpdateState as expectState,
  hash,
  openUpdate,
  verifyProjectShell,
  waitFor,
} from "./verify-posix-desktop.mjs";

const baselineVersion = "0.0.1";
const args = process.argv.slice(2);
const verifyPublished = args[0] === "--public";
const expectedVersion = verifyPublished ? args[1] : undefined;
const verifyRpm = args[0] === "--install-rpm";
const installDeb = args[0] === "--install-deb";
const usePackageManager = verifyRpm || installDeb;
const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
assert.ok(
  args.length === 0 ||
    (installDeb && args.length === 1) ||
    (verifyRpm && args.length === 2) ||
    (verifyPublished && args.length === 2 && stableVersion.test(expectedVersion)),
  "Usage: node scripts/verify-linux-update.mjs [--install-deb | --install-rpm BASELINE_DIRECTORY | --public MAJOR.MINOR.PATCH]",
);
if (usePackageManager) {
  assert.equal(
    process.env.RUNNER_ENVIRONMENT,
    "github-hosted",
    "Use a disposable hosted runner for system installation",
  );
}
assert.ok(
  process.platform === "linux" && ["x64", "arm64"].includes(process.arch),
  "Use a native Linux x64 or ARM64 runner",
);
if (verifyRpm) assert.equal(process.arch, "x64", "The Fedora RPM fixture requires x64");
const arm64 = process.arch === "arm64";
const installedExecutable = "/opt/Pilot/pilot";
const fixtureScript = "scripts/linux-package-fixture.sh";
const packageType = verifyRpm ? "rpm" : "deb";
const packageLabel = verifyRpm ? "Fedora RPM" : "Debian";
const packageCommands = verifyRpm
  ? { absent: "rpm-check-absent", install: "rpm-install", remove: "rpm-remove" }
  : { absent: "check-absent", install: "install", remove: "purge" };
let installedFixture = false;
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const appImageName = (value) => `pilot-${value}-linux-${arm64 ? "arm64" : "x86_64"}.AppImage`;
const debName = (value) => `pilot-${value}-linux-${arm64 ? "arm64" : "amd64"}.deb`;
const rpmName = (value) => `pilot-${value}-linux-x86_64.rpm`;
const packageName = verifyRpm ? rpmName : debName;
const manifest = arm64 ? "latest-linux-arm64.yml" : "latest-linux.yml";
const release = resolve("dist");
const scratch = await mkdtemp(join(tmpdir(), "pilot-linux-update-"));
const baseline = verifyRpm ? resolve(args[1]) : join(scratch, "baseline");
const tools = join(scratch, "tools");
const project = join(scratch, "Pilot 项目");
const openedLocation = join(scratch, "opened-location.txt");
let feedDirectory = baseline;
let appImageFallbackRequests = 0;
let appImageDownloads = 0;
const children = [];

async function serveUpdate(request, response) {
  const path = new URL(request.url, "http://127.0.0.1").pathname;
  const name = basename(path);
  if (![manifest, appImageName(version), packageName(version)].includes(name)) {
    response.writeHead(404).end();
    return;
  }
  // GitHub can reject differential downloads with HTTP 501. Exercise the same full-file fallback.
  if (request.headers.range) {
    if (name === appImageName(version)) appImageFallbackRequests++;
    response.writeHead(name === appImageName(version) ? 501 : 416).end();
    return;
  }
  if (name === appImageName(version) && request.method === "GET") appImageDownloads++;
  const file = join(feedDirectory, name);
  const { size } = await stat(file);
  response.writeHead(200, { "content-length": size });
  const input = createReadStream(file);
  input.on("error", (error) => response.destroy(error));
  response.on("close", () => input.destroy());
  input.pipe(response);
}

const feed = createServer((request, response) => {
  void serveUpdate(request, response).catch((error) => response.destroy(error));
});

async function connect(profile) {
  const portFile = join(profile, "DevToolsActivePort");
  return waitFor("the desktop window", async () => {
    const port = (await readFile(portFile, "utf8").catch(() => "")).split("\n")[0];
    if (!port) return;
    const browser = await chromium
      .connectOverCDP("http://127.0.0.1:" + port, { timeout: 1_000 })
      .catch(() => undefined);
    if (!browser) return;
    const page = browser.contexts()[0]?.pages()[0];
    if (page) {
      page.setDefaultTimeout(10_000);
      return { browser, page };
    }
    await browser.close();
  });
}

async function launch(executable, profile, cache, directory) {
  const env = { ...process.env };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const child = spawn(
    executable,
    [
      "--no-sandbox",
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      "--user-data-dir=" + profile,
      ...(directory ? ["--open-project=" + directory] : []),
    ],
    {
      detached: true,
      stdio: "inherit",
      env: {
        ...env,
        APPIMAGE_EXTRACT_AND_RUN: "1",
        GTK_USE_PORTAL: "0",
        PATH: tools + ":" + process.env.PATH,
        PILOT_TEST_OPENED_LOCATION: openedLocation,
        TMPDIR: scratch,
        XDG_CACHE_HOME: cache,
        XDG_CONFIG_HOME: join(scratch, "config"),
      },
    },
  );
  children.push(child);
  await once(child, "spawn");
  const app = await connect(profile);
  await app.page.waitForFunction(() => Boolean(window.pi));
  return app;
}

function closeApp(page) {
  return page.evaluate(() => {
    setTimeout(() => void window.pi.menuAction("quit"), 100);
  });
}

function downloadPath(cache, name) {
  return join(cache, "pilot-updater", "pending", name);
}

function githubApi(path, ...args) {
  return execFileSync("gh", ["api", path, ...args], { encoding: "utf8", timeout: 30_000 });
}

function compareVersions(left, right) {
  const parts = (value) => value.split(".").map(Number);
  const [major, minor, patch] = parts(left);
  const [rightMajor, rightMinor, rightPatch] = parts(right);
  return major - rightMajor || minor - rightMinor || patch - rightPatch;
}

function publicAsset(releaseInfo, name) {
  const asset = releaseInfo.assets.find((file) => file.name === name);
  assert.ok(asset, `${releaseInfo.tag_name} is missing ${name}`);
  assert.match(asset.digest ?? "", /^sha256:[0-9a-f]{64}$/);
  assert.ok(asset.size > 0, `${name} is empty`);
  return asset;
}

async function verifyPublicAsset(path, asset) {
  assert.equal((await stat(path)).size, asset.size, `Wrong size for ${asset.name}`);
  const sha256 = await hash(path, "sha256", "hex");
  assert.equal(`sha256:${sha256}`, asset.digest, `Wrong SHA-256 for ${asset.name}`);
}

async function downloadPublicFile(path, asset) {
  execFileSync(
    "curl",
    [
      "--fail",
      "--silent",
      "--show-error",
      "--location",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--connect-timeout",
      "15",
      "--max-time",
      "150",
      "--retry",
      "2",
      "--retry-all-errors",
      "--retry-max-time",
      "150",
      "--output",
      path,
      asset.browser_download_url,
    ],
    { stdio: ["ignore", "ignore", "inherit"], timeout: 310_000 },
  );
  await verifyPublicAsset(path, asset);
}

function manifestFiles(contents, expected) {
  assert.equal(
    contents.match(/^version: ([^\r\n]+)\r?$/m)?.[1],
    expected,
    `Wrong version in ${manifest}`,
  );
  return new Map(
    [...contents.matchAll(/^  - url: (\S+)\r?\n    sha512: ([A-Za-z0-9+/]{86}==)\r?$/gm)].map(
      ([, name, digest]) => [name, digest],
    ),
  );
}

async function readPublicFiles(releaseInfo, imageVersion) {
  const metadata = join(scratch, `v${imageVersion}-${manifest}`);
  await downloadPublicFile(metadata, publicAsset(releaseInfo, manifest));
  return manifestFiles(await readFile(metadata, "utf8"), imageVersion);
}

function publicImage(releaseInfo, imageVersion, files) {
  const name = appImageName(imageVersion);
  const sha512 = files.get(name);
  assert.ok(sha512, `Missing ${name} in ${manifest}`);
  return { name, sha512, asset: publicAsset(releaseInfo, name) };
}

async function verifyPublicImage(path, { sha512, asset }) {
  await verifyPublicAsset(path, asset);
  assert.equal(await hash(path), sha512, `Wrong SHA-512 for ${asset.name}`);
}

async function verifyPackagedVersion(page, profile, expected) {
  const info = await page.evaluate(() => window.pi.getAppInfo());
  assert.equal(info.isDev, false);
  assert.equal(info.version, expected);
  assert.equal(await realpath(info.settingsDir), await realpath(profile));
}

async function verifyPublicAppImage() {
  const repository = process.env.GITHUB_REPOSITORY ?? "Murmureeee/Pilot";
  const endpoint = `repos/${repository}/releases`;
  const latest = JSON.parse(githubApi(`${endpoint}/latest`));
  assert.equal(
    latest.tag_name,
    `v${expectedVersion}`,
    "Expected this version to be the latest public release",
  );
  assert.equal(latest.draft, false);
  assert.equal(latest.prerelease, false);
  const lastReleases = githubApi(
    `${endpoint}?per_page=100`,
    "--paginate",
    "--jq",
    '.[] | select(.draft == false and .prerelease == false) | {tag_name, assets: [.assets[].name]} | @json',
  )
    .trim()
    .split("\n");
  const previous = lastReleases
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter(({ tag_name }) => tag_name.startsWith("v"))
    .map(({ tag_name, assets }) => ({ version: tag_name.slice(1), assets }))
    .filter(
      ({ version, assets }) =>
        stableVersion.test(version) &&
        compareVersions(version, expectedVersion) < 0 &&
        assets.includes(appImageName(version)) &&
        assets.includes(manifest),
    )
    .sort((left, right) => compareVersions(right.version, left.version))[0];
  const newFiles = await readPublicFiles(latest, expectedVersion);
  const newImage = publicImage(latest, expectedVersion, newFiles);
  const nativePackages = [debName(expectedVersion)];
  if (!arm64) nativePackages.push(rpmName(expectedVersion));
  for (const name of nativePackages) {
    assert.ok(newFiles.has(name), `Missing ${name} in ${manifest}`);
    publicAsset(latest, name);
  }
  if (arm64 && !previous) {
    await verifyFirstPublicImage(newImage);
    return;
  }
  assert.ok(
    previous,
    "No earlier stable Pilot release is available for upgrade verification",
  );
  const previousVersion = previous.version;
  console.log(
    `Verifying the public AppImage upgrade from v${previousVersion} to v${expectedVersion}`,
  );
  const previousRelease = JSON.parse(githubApi(`${endpoint}/tags/v${previousVersion}`));
  const previousFiles = await readPublicFiles(previousRelease, previousVersion);
  const oldImage = publicImage(previousRelease, previousVersion, previousFiles);
  const executable = join(scratch, oldImage.name);
  await downloadPublicFile(executable, oldImage.asset);
  assert.equal(await hash(executable), oldImage.sha512, "Wrong SHA-512 for previous AppImage");
  await chmod(executable, 0o700);

  const profile = join(scratch, "public-profile");
  const cache = join(scratch, "public-cache");
  const prompt = "Pilot public AppImage update fixture";
  const draft = "Draft saved before the public AppImage update.";
  const { browser, page } = await launch(executable, profile, cache);
  try {
    await verifyPackagedVersion(page, profile, previousVersion);
    await page.evaluate(async (prompt) => {
      await window.pi.settingsSave({
        providers: [
          { id: "public-update", kind: "faux", name: "Offline fixture", modelId: "faux-default" },
        ],
        activeProviderId: "public-update",
        approvalMode: "read-only",
      });
      await window.pi.agentPrompt(prompt);
    }, prompt);
    const sessionId = await waitFor("the saved public update conversation", async () => {
      const snapshot = await page.evaluate(() => window.pi.getSnapshot());
      return (
        snapshot.status === "idle" &&
        snapshot.messages.some(({ role }) => role === "assistant") &&
        snapshot.sessionId
      );
    });
    const transcript = await page.evaluate((id) => window.pi.sessionCopy(id), sessionId);
    assert.ok(transcript.includes(prompt));
    await page.locator("[data-composer-editor]").fill(draft);
    await waitFor("the saved draft before updating", async () =>
      (await page.evaluate(() => window.pi.getSnapshot())).composerDraft.includes(draft),
    );

    const dialog = await openUpdate(page);
    assert.equal((await expectState(page, "ready", 240_000)).version, expectedVersion);
    await verifyPublicImage(downloadPath(cache, newImage.name), newImage);
    await dialog.getByRole("button", { name: "更新并重启", exact: true }).click();
    await waitFor("the previous AppImage to exit", () => !browser.isConnected());
    const restarted = await connect(profile);
    try {
      await verifyPackagedVersion(restarted.page, profile, expectedVersion);
      await verifyPublicImage(executable, newImage);
      const restored = await restarted.page.evaluate(async (id) => {
        await window.pi.sessionLoad(id);
        return window.pi.getSnapshot();
      }, sessionId);
      assert.equal(restored.sessionId, sessionId);
      assert.equal(
        await restarted.page.evaluate((id) => window.pi.sessionCopy(id), sessionId),
        transcript,
      );
      assert.ok(restored.composerDraft.includes(draft));
      const editor = restarted.page.locator("[data-composer-editor]");
      await editor.waitFor();
      await waitFor(
        "the restored draft in the composer",
        async () => (await editor.textContent()) === draft,
      );
      await closeApp(restarted.page);
      await waitFor("the updated public AppImage to exit", () => !restarted.browser.isConnected());
    } finally {
      await restarted.browser.close();
    }
    console.log(
      `Public AppImage v${previousVersion} → v${expectedVersion} restored the saved conversation and draft`,
    );
    console.log(
      `${newImage.name}: ${newImage.asset.size} bytes, ${newImage.asset.digest}, SHA-512 ${newImage.sha512}`,
    );
  } finally {
    await browser.close();
  }
}

async function verifyFirstPublicImage(image) {
  const executable = join(scratch, image.name);
  const profile = join(scratch, "public-profile");
  await downloadPublicFile(executable, image.asset);
  await verifyPublicImage(executable, image);
  await chmod(executable, 0o700);
  const { browser, page } = await launch(executable, profile, join(scratch, "public-cache"));
  try {
    await verifyPackagedVersion(page, profile, expectedVersion);
    await openUpdate(page);
    await expectState(page, "current");
    await closeApp(page);
    await waitFor("the first public ARM64 AppImage to exit", () => !browser.isConnected());
    console.log(
      `First public ARM64 AppImage v${expectedVersion} launched and checked the public update feed`,
    );
  } finally {
    await browser.close();
  }
}

async function verifyAppImage() {
  const old = join(baseline, appImageName(baselineVersion));
  const name = appImageName(version);
  const profile = join(scratch, "appimage-profile");
  const cache = join(scratch, "appimage-cache");
  const { browser, page } = await launch(old, profile, cache);
  const original = await hash(old);
  const draft = "Draft saved before the AppImage update.";
  try {
    await expectState(page, "current");
    const editor = page.locator("[data-composer-editor]");
    await editor.fill(draft);
    const saved = await waitFor("the saved draft", async () => {
      const snapshot = await page.evaluate(() => window.pi.getSnapshot());
      return snapshot.composerDraft?.includes(draft) && snapshot;
    });
    feedDirectory = release;
    const dialog = await openUpdate(page);
    const install = dialog.getByRole("button", { name: "更新并重启", exact: true });
    assert.equal((await expectState(page, "ready")).version, version);
    assert.ok(appImageFallbackRequests > 0, "AppImage differential download must get HTTP 501");
    assert.ok(appImageDownloads > 0, "AppImage full-file fallback must download the update");
    const downloaded = downloadPath(cache, name);
    assert.equal(await hash(downloaded), await hash(join(release, name)));
    await unlink(downloaded);
    await install.click();
    await expectState(page, "error");
    await dialog.getByText("AppImage 更新失败。请确认所在目录可写，再重试。").waitFor();
    assert.equal(await hash(old), original, "A failed update must keep the current AppImage");
    await dialog.getByRole("button", { name: "检查更新", exact: true }).click();
    await expectState(page, "ready");
    await install.click();
    await waitFor("the original image to exit", () => !browser.isConnected());
    const restarted = await connect(profile);
    try {
      assert.equal((await restarted.page.evaluate(() => window.pi.getAppInfo())).version, version);
      const restored = await restarted.page.evaluate(
        async (id) => {
          if (id) await window.pi.sessionLoad(id);
          return window.pi.getSnapshot();
        },
        saved.sessionId,
      );
      assert.ok(restored.composerDraft.includes(draft));
      assert.equal(await hash(old), await hash(join(release, name)));
      await closeApp(restarted.page);
      await waitFor("the restarted AppImage to exit", () => !restarted.browser.isConnected());
    } finally {
      await restarted.browser.close();
    }
    console.log(
      "AppImage updated in place, reopened with the draft, and survived a failed replacement",
    );
  } finally {
    await browser.close();
  }
}

async function verifySystemPackage() {
  feedDirectory = baseline;
  const unpacked = join(scratch, "package");
  const originalPackage = join(baseline, packageName(baselineVersion));
  const executable = usePackageManager ? installedExecutable : join(unpacked, "opt/Pilot/pilot");
  if (usePackageManager) {
    packageManager(packageCommands.absent);
    installedFixture = true;
    packageManager(packageCommands.install, originalPackage, baselineVersion);
    if (verifyRpm) {
      const desktop = await readFile("/usr/share/applications/dev.pilot.app.desktop", "utf8");
      assert.match(desktop, /^StartupWMClass=dev\.pilot\.app$/m);
    }
  } else {
    execFileSync("bash", [fixtureScript, "unpack", originalPackage, unpacked]);
  }
  assert.equal(
    (await readFile(join(dirname(executable), "resources/package-type"), "utf8")).trim(),
    packageType,
  );
  const profile = join(scratch, "package-profile");
  const cache = join(scratch, "package-cache");
  const draft = `${packageLabel} draft saved before upgrading.`;
  const { browser, page } = await launch(executable, profile, cache, project);
  const received = downloadPath(cache, packageName(version));
  try {
    await expectState(page, "current");
    await verifyProjectShell(page, project);
    await page.locator("[data-composer-editor]").fill(draft);
    await waitFor("the saved draft", async () =>
      (await page.evaluate(() => window.pi.getSnapshot())).composerDraft.includes(draft),
    );
    feedDirectory = release;
    const dialog = await openUpdate(page);
    assert.equal((await expectState(page, "package-ready")).version, version);
    assert.equal(await hash(received), await hash(join(release, packageName(version))));
    await dialog.getByText(/请用系统包管理器安装/).waitFor();
    await dialog.getByRole("button", { name: "打开下载位置", exact: true }).press("Enter");
    const opened = await waitFor("the file manager to receive the update location", () =>
      readFile(openedLocation, "utf8").catch(() => ""),
    );
    const [cwd, path] = opened.trimEnd().split("\n");
    assert.equal(resolve(cwd, path), dirname(received));
    await expectState(page, "package-ready");
    await closeApp(page);
    await waitFor("the installed application to exit", () => !browser.isConnected());
    console.log(
      `${packageLabel} update downloaded the verified .${packageType} and showed the package manager handoff`,
    );
  } finally {
    await browser.close();
  }
  if (usePackageManager) {
    packageManager(packageCommands.install, received, version);
    await verifyInstalledPackage(profile, cache, draft);
    packageManager(packageCommands.remove);
    installedFixture = false;
    packageManager(packageCommands.absent);
    installedFixture = true;
    packageManager(packageCommands.install, join(release, packageName(version)), version);
    await verifyInstalledPackage(profile, cache, draft);
    console.log(
      `${packageLabel} package manager installed, upgraded, removed and reinstalled Pilot with its draft intact`,
    );
  }
  if (usePackageManager && !verifyRpm) {
    const { browser, page } = await launch(installedExecutable, profile, cache, project);
    try {
      await verifyLinuxPicker(page);
      await closeApp(page);
      await waitFor("the directory picker test app to exit", () => !browser.isConnected());
    } finally {
      await browser.close();
    }
  }
}

async function verifyLinuxPicker(page) {
  const directory = join(scratch, "Selected folder");
  await mkdir(directory);
  const selected = await pickGtkDirectory(page, "select-directory", directory);
  assert.ok(selected, "The GTK picker must return a path when confirmed");
  assert.equal(await realpath(selected), await realpath(directory));
  assert.equal(await pickGtkDirectory(page, "cancel-directory"), null);
  console.log(
    "Verified the native GTK directory picker canceled and returned the confirmed directory",
  );
}

async function pickGtkDirectory(page, action, directory) {
  await page.evaluate(() => {
    delete globalThis.pilotPickedDirectory;
    void window.pi.pickWorkingDirectory("zh").then((path) => {
      globalThis.pilotPickedDirectory = { path };
    });
  });
  const windowId = await waitFor("the GTK directory picker", () => {
    const search = spawnSync("bash", [fixtureScript, "picker-window"], { encoding: "utf8" });
    assert.ifError(search.error);
    return search.status === 0 && search.stdout.trim().split("\n").at(-1);
  });
  const args = [fixtureScript, action, windowId];
  if (directory) args.push(directory);
  execFileSync("bash", args, { timeout: 10_000 });
  const picked = await waitFor("the native directory picker to close", () =>
    page.evaluate(() => globalThis.pilotPickedDirectory),
  );
  return picked.path;
}

function packageManager(command, ...args) {
  execFileSync("bash", [fixtureScript, command, ...args], { stdio: "inherit" });
}

async function verifyInstalledPackage(profile, cache, draft) {
  const { browser, page } = await launch(installedExecutable, profile, cache, project);
  try {
    assert.equal((await page.evaluate(() => window.pi.getAppInfo())).version, version);
    await waitFor("the restored draft", async () =>
      (await page.evaluate(() => window.pi.getSnapshot())).composerDraft.includes(draft),
    );
    await closeApp(page);
    await waitFor("the installed application to exit", () => !browser.isConnected());
  } finally {
    await browser.close();
  }
}

async function closeFixture() {
  if (feed.listening) {
    feed.closeAllConnections();
    await new Promise((closed) => feed.close(closed));
  }
  for (const child of children) {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
    if (child.exitCode === null && child.signalCode === null && child.pid)
      await once(child, "exit");
  }
  try {
    if (installedFixture) {
      packageManager(packageCommands.remove);
      packageManager(packageCommands.absent);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
    await assert.rejects(stat(scratch), { code: "ENOENT" });
  }
  console.log("Removed the Linux test processes, package copies, and profiles");
}

async function verifyCandidate() {
  await mkdir(tools);
  await mkdir(project);
  await writeFile(join(project, "marker.txt"), "Pilot project fixture\n");
  await writeFile(
    join(tools, "xdg-open"),
    '#!/bin/sh\nprintf "%s\\n%s\\n" "$(pwd -P)" "$1" > "$PILOT_TEST_OPENED_LOCATION"\n',
    { mode: 0o700 },
  );
  // The RPM fixture is built on the host and points to this port in the Fedora container.
  feed.listen(verifyRpm ? 7937 : 0, "127.0.0.1");
  await once(feed, "listening");
  if (!verifyRpm) {
    execFileSync(
      process.execPath,
      [
        "scripts/package-linux.mjs",
        "--linux",
        "AppImage",
        "deb",
        "-c.directories.output=" + baseline,
        "-c.extraMetadata.version=" + baselineVersion,
        "-c.deb.compression=gz",
      ],
      {
        stdio: "inherit",
        env: { ...process.env, PILOT_UPDATE_URL: "http://127.0.0.1:" + feed.address().port + "/" },
      },
    );
  }
  const files = manifestFiles(await readFile(join(release, manifest), "utf8"), version);
  const expected = [appImageName(version), debName(version)];
  if (!arm64) expected.push(rpmName(version));
  assert.deepEqual([...files.keys()].sort(), expected.sort(), `Wrong packages in ${manifest}`);
  for (const [name, digest] of files) {
    assert.equal(await hash(join(release, name)), digest, `Wrong SHA-512 for ${name}`);
  }
  if (!verifyRpm) await verifyAppImage();
  await verifySystemPackage();
}

try {
  if (verifyPublished) await verifyPublicAppImage();
  else await verifyCandidate();
} finally {
  await closeFixture();
}

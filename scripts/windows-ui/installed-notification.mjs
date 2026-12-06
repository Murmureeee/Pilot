// @env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { withDesktop } from "./desktop.mjs";

const helper = fileURLToPath(new URL("./click-notification.ps1", import.meta.url));
const execute = promisify(execFile);

export async function verifyInstalledNotification(executable, version, scratch, profile) {
  const marker = "Pilot native approval " + randomUUID().slice(0, 8);
  const project = join(scratch, "notification-project");
  mkdirSync(profile);
  mkdirSync(project);

  const previousLogging = process.env.ELECTRON_ENABLE_LOGGING;
  const previousNotifications = process.env.ELECTRON_DEBUG_NOTIFICATIONS;
  process.env.ELECTRON_ENABLE_LOGGING = "1";
  process.env.ELECTRON_DEBUG_NOTIFICATIONS = "1";
  try {
    await withDesktop(
      profile,
      async (page, window, app) => {
        assert.ok(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged));
        const activator = await app.evaluate(
          ({ app: electronApp, shell }, shortcut) => ({
            configured: electronApp.toastActivatorCLSID,
            installed: shell.readShortcutLink(shortcut).toastActivatorClsid,
          }),
          join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Pilot.lnk"),
        );
        assert.equal(activator.installed?.toUpperCase(), activator.configured.toUpperCase());
        await app.evaluate(({ Notification }) => {
          Notification.handleActivation(({ type, arguments: activation }) => {
            console.log("Native activation", { type, hasTag: activation.includes("tag=") });
          });
          const show = Notification.prototype.show;
          Notification.prototype.show = function () {
            this.on("click", () => console.log("Native notification object clicked"));
            this.on("close", ({ reason }) =>
              console.log("Native notification object close", reason),
            );
            return show.call(this);
          };
        });
        assert.equal((await page.evaluate(() => globalThis.pi.getAppInfo())).version, version);
        await page.evaluate(async () => {
          localStorage.setItem("pilot-locale", "en");
          await globalThis.pi.settingsSave({
            providers: [
              {
                id: "native-notification",
                kind: "faux",
                name: "Offline fixture",
                modelId: "faux-default",
              },
            ],
            activeProviderId: "native-notification",
            approvalMode: "standard",
          });
          await globalThis.pi.settingsSetNotificationsEnabled(true);
        });
        await page.reload();
        await page.waitForFunction(() => document.documentElement.lang === "en");
        await page.evaluate(
          (directory) => globalThis.pi.sessionOpenDroppedProject(directory),
          project,
        );
        await page.evaluate(() => globalThis.pi.agentPrompt("Prepare the notification fixture."));
        await page.waitForFunction(async () => {
          const snapshot = await globalThis.pi.getSnapshot();
          return (
            snapshot.sessionId &&
            snapshot.status === "idle" &&
            snapshot.messages.some(({ role }) => role === "assistant")
          );
        });
        const original = (await page.evaluate(() => globalThis.pi.getSnapshot())).sessionId;
        assert.ok(original);
        await page.evaluate(
          ({ id, sessionTitle }) => globalThis.pi.sessionRename(id, sessionTitle),
          {
            id: original,
            sessionTitle: marker,
          },
        );
        await page.evaluate(() => globalThis.pi.agentPrompt("Run the write-file demo."));
        const card = page.locator("[data-permission-card]");
        await card.waitFor();
        const pending = (await page.evaluate(() => globalThis.pi.getSnapshot())).pendingPermissions;
        assert.equal(pending.length, 1);
        const requestId = pending[0].requestId;
        console.log("Native approval fixture pending", { version, marker, original, requestId });

        const other = await page.evaluate(() => globalThis.pi.sessionNew({ standalone: true }));
        assert.notEqual(other.composerId, original);
        await card.waitFor({ state: "hidden" });
        assert.equal(
          (await page.evaluate(() => globalThis.pi.getSnapshot())).composerId,
          other.composerId,
        );
        await window.evaluate((browserWindow) => browserWindow.minimize());
        assert.equal(await window.evaluate((browserWindow) => browserWindow.isMinimized()), true);

        try {
          const { stdout, stderr } = await execute(
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-ExecutionPolicy",
              "Bypass",
              "-File",
              helper,
              "-Title",
              "Waiting for approval",
              "-BodyMarker",
              marker,
              "-TimeoutSeconds",
              "30",
              "-ScreenshotPath",
              join(process.env.RUNNER_TEMP, "pilot-toast-center.png"),
            ],
            { windowsHide: true, timeout: 40_000 },
          );
          if (stdout.trim()) console.log(stdout.trim());
          if (stderr.trim()) console.error(stderr.trim());
        } catch (error) {
          if (error.stdout?.trim()) console.log(error.stdout.trim());
          if (error.stderr?.trim()) console.error(error.stderr.trim());
          const logs = join(profile, "logs");
          for (const file of readdirSync(logs)) {
            const events = readFileSync(join(logs, file), "utf8").split(/\r?\n/);
            for (const line of events.filter((event) => event.includes("task-notification-")))
              console.error(line);
          }
          throw error;
        }
        await card.and(page.locator(":focus")).waitFor();
        const restored = await page.evaluate(() => globalThis.pi.getSnapshot());
        assert.equal(restored.sessionId, original);
        assert.equal(restored.pendingPermissions[0]?.requestId, requestId);
        assert.ok(
          await window.evaluate(
            (browserWindow) =>
              browserWindow.isVisible() &&
              !browserWindow.isMinimized() &&
              browserWindow.isFocused(),
          ),
        );
        await card.getByRole("button", { name: "Deny", exact: true }).click();
        await page.waitForFunction(async () => {
          const snapshot = await globalThis.pi.getSnapshot();
          return snapshot.activeRuns.length === 0 && snapshot.pendingPermissions.length === 0;
        });
        assert.equal(existsSync(join(project, "pilot-demo.txt")), false);
        console.log(
          "NATIVE_NOTIFICATION_RESULT " +
            JSON.stringify({ ok: true, version, marker, original, requestId }),
        );
        const exited = once(app.process(), "exit", { signal: AbortSignal.timeout(30_000) });
        exited.catch(() => undefined);
        await app.evaluate(({ app: electronApp }) => {
          setTimeout(() => electronApp.quit(), 100);
        });
        const [code] = await exited;
        assert.equal(code, 0, "The installed notification fixture must quit cleanly");
      },
      project,
      realpathSync.native(executable),
    );
  } finally {
    if (previousLogging === undefined) delete process.env.ELECTRON_ENABLE_LOGGING;
    else process.env.ELECTRON_ENABLE_LOGGING = previousLogging;
    if (previousNotifications === undefined) delete process.env.ELECTRON_DEBUG_NOTIFICATIONS;
    else process.env.ELECTRON_DEBUG_NOTIFICATIONS = previousNotifications;
  }
}

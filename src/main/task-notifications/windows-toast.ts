// @env node
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { app, shell } from "electron";
import type { NotificationAction, NotificationConstructorOptions } from "electron";

import { APP_NAME } from "../../shared/constants";
import { WINDOWS_APP_ID } from "../constants";
import { WINDOWS_TOAST_ACTIVATOR_ID } from "./constants";

export function registerInstalledToastShortcut(): void {
  const shortcut = join(
    app.getPath("appData"),
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    `${APP_NAME}.lnk`,
  );
  try {
    const current = shell.readShortcutLink(shortcut);
    if (
      current.target.toLowerCase() !== process.execPath.toLowerCase() ||
      current.appUserModelId !== WINDOWS_APP_ID ||
      current.toastActivatorClsid === WINDOWS_TOAST_ACTIVATOR_ID
    )
      return;
    // Publish the activator on the installed shortcut before the shell receives its first toast.
    shell.writeShortcutLink(shortcut, "update", {
      target: current.target,
      toastActivatorClsid: WINDOWS_TOAST_ACTIVATOR_ID,
    });
  } catch {
    // Start Menu shortcuts can be removed independently of the installed app.
  }
}

function xmlText(value: string): string {
  let text = "";
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (
      codePoint === 9 ||
      codePoint === 10 ||
      codePoint === 13 ||
      (codePoint >= 32 && codePoint <= 0xd7ff) ||
      (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
      codePoint >= 0x10000
    ) {
      text += character;
    }
  }
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function windowsToastOptions(
  title: string,
  body: string,
  actions?: NotificationAction[],
): Pick<NotificationConstructorOptions, "id" | "toastXml"> {
  const id = randomUUID();
  const buttons = actions
    ?.map(
      ({ text }, index) =>
        `<action content="${xmlText(text ?? "")}" activationType="foreground" arguments="type=action&amp;action=${index}&amp;tag=${id}"/>`,
    )
    .join("");
  // Electron matches Notification Center activations by tag, which its default toast body omits.
  const toastXml =
    `<toast launch="type=click&amp;tag=${id}">` +
    `<visual><binding template="ToastGeneric"><text>${xmlText(title)}</text>` +
    `<text>${xmlText(body)}</text></binding></visual>` +
    (buttons ? `<actions>${buttons}</actions>` : "") +
    "</toast>";
  return { id, toastXml };
}

// @env node
import { randomUUID } from "node:crypto";

import type { NotificationAction, NotificationConstructorOptions } from "electron";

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

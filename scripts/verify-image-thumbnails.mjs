// @env node
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

import sharp from "sharp";

import { repository, withDesktop } from "./windows-ui/desktop.mjs";

const { values } = parseArgs({
  options: { baseline: { type: "boolean" }, "fixtures-only": { type: "boolean" } },
});
const sessionId = "9240810b-0f76-4b8d-bfd0-000000000001";
const otherId = "9240810b-0f76-4b8d-bfd0-000000000002";
const fixtures = [
  { name: "landscape.png", format: "png", width: 512, height: 256, reduced: true },
  { name: "portrait.jpg", format: "jpeg", width: 256, height: 512, reduced: true },
  { name: "small.png", format: "png", width: 32, height: 16 },
  { name: "motion.gif", format: "gif", width: 192, height: 96, animated: true },
  { name: "motion.webp", format: "webp", width: 192, height: 96, animated: true },
];

async function createFixture({ width, height, format, animated }) {
  const raw = { width, height: animated ? height * 2 : height, channels: 3, pageHeight: height };
  const pixels = Buffer.alloc(width * raw.height * 3);
  let seed = 27;
  for (let i = 0; i < pixels.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    pixels[i] = seed & 255;
  }
  const bytes = await sharp(pixels, { raw })
    [format](animated ? { delay: [200, 200] } : {})
    .toBuffer();
  const metadata = await sharp(bytes).metadata();
  assert.equal(metadata.format, format);
  assert.equal(metadata.pages ?? 1, animated ? 2 : 1);
  assert.deepEqual([metadata.width, metadata.height], [width, height]);
  return bytes.toString("base64");
}

function seedProfile(profile, sources) {
  const directory = join(profile, "sessions");
  mkdirSync(directory);
  writeFileSync(
    join(profile, "settings.json"),
    JSON.stringify({
      formatVersion: 1,
      providers: [],
      notificationsEnabled: false,
    }),
  );
  const sessions = [sessionId, otherId].map((id, index) => ({
    id,
    title: "Images " + index,
    createdAt: index + 1,
    updatedAt: index + 1,
  }));
  writeFileSync(join(directory, "index.json"), JSON.stringify({ formatVersion: 1, sessions }));
  for (const { id } of sessions) {
    const history =
      id === sessionId
        ? fixtures.map(({ name, format }, index) => ({
            role: "user",
            timestamp: index + 1,
            pilotImageNames: [name],
            content: [{ type: "image", mimeType: "image/" + format, data: sources[index] }],
          }))
        : [];
    const transcript = [
      { type: "pilot_transcript", formatVersion: 1 },
      ...history,
      ...Array.from({ length: 32 }, (_, index) => ({
        role: "user",
        timestamp: history.length + index + 1,
        content: "Image fixture ready " + index,
      })),
    ];
    writeFileSync(
      join(directory, id + ".jsonl"),
      transcript.map((row) => JSON.stringify(row)).join("\n") + "\n",
    );
  }
}

async function renderedImage(locator) {
  return locator.evaluate(async (element) => {
    await element.decode();
    return { size: [element.naturalWidth, element.naturalHeight], data: element.src.split(",")[1] };
  });
}

async function measure(page, sources) {
  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  const references = await page.evaluate(async () => {
    const { messages } = await window.pi.getSnapshot();
    return messages.flatMap((message) =>
      message.parts
        .filter((part) => part.type === "image")
        .map((part) => ({ digest: part.digest, inline: "data" in part })),
    );
  });
  assert.equal(references.length, fixtures.length);
  await page.waitForFunction(() => {
    const viewport = document.querySelector('[data-slot="message-scroller-viewport"]');
    return viewport && viewport.scrollTop > 0 &&
      viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 3;
  });
  const viewport = page.locator('[data-slot="message-scroller-viewport"]');
  await viewport.hover();
  await page.mouse.wheel(0, -await viewport.evaluate((element) => element.scrollHeight));
  const preview = page.locator("[data-image-preview]");
  const results = [];
  for (const [index, fixture] of fixtures.entries()) {
    const { digest, inline } = references[index];
    assert.equal(inline, false);
    assert.match(digest, /^[a-f0-9]{64}$/);
    const file = page.locator('main [data-slot="attachment"]').filter({ hasText: fixture.name });
    await file.scrollIntoViewIfNeeded();
    const tile = await renderedImage(file.locator("img"));
    assert.equal(await preview.count(), 0);
    const original = sources[index];
    const reduced = !values.baseline && Boolean(fixture.reduced);
    const expectedSize = [fixture.width, fixture.height];
    if (reduced) {
      assert.deepEqual(
        tile.size,
        expectedSize.map((n) => Math.round((n * 144) / Math.max(...expectedSize))),
      );
      assert.ok(tile.data.length < original.length);
    } else {
      assert.deepEqual(tile.size, expectedSize);
      assert.ok(tile.data === original, "Fallback must preserve the original image and animation");
    }
    const button = file.getByRole("button");
    await button.press("Enter");
    const full = await renderedImage(preview);
    assert.deepEqual(full.size, expectedSize);
    assert.ok(full.data === original, "The preview must be byte-identical to the fixture");
    const previewLifetime = await preview.evaluateHandle((image) => {
      const dialog = image.closest('[data-slot="dialog-content"]');
      if (!dialog) throw new Error("Missing preview dialog");
      const result = { clearedDuringExit: false };
      const observer = new MutationObserver(() => {
        if (!image.isConnected) {
          result.clearedDuringExit = dialog.isConnected;
          observer.disconnect();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      return result;
    });
    if (!values.baseline && fixture.animated) {
      // Following an active turn can move the attachment off screen while its preview is open.
      const offscreen = await file.evaluate(async (tile) => {
        const viewport = tile.closest('[data-slot="message-scroller-viewport"]');
        viewport.scrollTop = viewport.scrollHeight;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return tile.getBoundingClientRect().bottom < viewport.getBoundingClientRect().top - 300;
      });
      assert.equal(offscreen, true, "Move the animated image beyond the thumbnail loading margin");
      await renderedImage(preview);
    }
    await page.keyboard.press("Escape");
    await button.and(page.locator(":focus")).waitFor();
    assert.equal(await previewLifetime.evaluate((state) => state.clearedDuringExit), false,
      "The original image must remain visible through the dialog exit animation");
    await previewLifetime.dispose();
    await preview.waitFor({ state: "detached" });
    // Sample the two API replies separately after the UI has already rendered each size.
    const reply = await page.evaluate(
      async ({ id, digest, baseline }) => {
        const source = await window.pi.sessionReadImage(id, digest);
        const result = baseline ? source : await window.pi.sessionReadThumbnail(id, digest);
        const json = new TextEncoder().encode(JSON.stringify(result));
        return {
          bytes: json.byteLength,
          source,
          data: baseline ? result : result.data,
          original: baseline || result.original,
        };
      },
      { id: sessionId, digest, baseline: Boolean(values.baseline) },
    );
    assert.ok(reply.data === tile.data, "The rendered thumbnail must match its IPC reply");
    assert.ok(reply.source === original, "The original IPC reply must match the fixture");
    assert.equal(reply.original, !reduced);
    results.push({
      format: fixture.format,
      animated: Boolean(fixture.animated),
      reduced,
      dimensions: tile.size,
      thumbnailBase64Bytes: tile.data.length,
      thumbnailReplyJsonBytes: reply.bytes,
      originalBase64Bytes: original.length,
      originalReplyJsonBytes: Buffer.byteLength(JSON.stringify(reply.source)),
    });
  }
  const denied = await page.evaluate(
    async ({ other, digest, previous, baseline }) => {
      await window.pi.sessionLoad(other);
      const original = await window.pi.sessionReadImage(previous, digest);
      return (
        original === null &&
        (baseline || (await window.pi.sessionReadThumbnail(previous, digest)) === null)
      );
    },
    {
      other: otherId,
      digest: references[0].digest,
      previous: sessionId,
      baseline: Boolean(values.baseline),
    },
  );
  assert.equal(denied, true);
  console.log(
    "IMAGE_THUMBNAIL_RESULT " + JSON.stringify({ baseline: Boolean(values.baseline), results }),
  );
}

const sources = await Promise.all(fixtures.map(createFixture));
if (values["fixtures-only"]) {
  console.log("IMAGE_FIXTURE_BYTES " + JSON.stringify(sources.map((data) => data.length)));
} else {
  assert.ok(existsSync(join(repository, "out", "renderer", "index.html")), "Run pnpm build first");
  const temp = realpathSync.native(tmpdir());
  const profile = realpathSync.native(mkdtempSync(join(temp, "pilot-thumbnail-")));
  try {
    seedProfile(profile, sources);
    await withDesktop(profile, (page) => measure(page, sources));
  } finally {
    assert.equal(dirname(profile), temp);
    assert.equal(realpathSync.native(profile), profile);
    rmSync(profile, { recursive: true, maxRetries: 10, retryDelay: 100 });
    assert.ok(!existsSync(profile));
  }
}

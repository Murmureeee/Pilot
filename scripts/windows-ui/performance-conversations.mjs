// @env node
import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

import { withDesktop } from "./desktop.mjs";

const usageRefreshes = 5;
const shortMessages = 12;
const maxLongSessions = 7;
const imageSize = 256;
const sampleIntervalMs = 25;
const oldAttachmentName = "old-attachment-1.png";
const viewport = '[data-slot="message-scroller-viewport"]';
const epoch = Date.UTC(2025, 0, 1);
const usage = {
  input: 62,
  output: 18,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 80,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

function fixtureImage(seed) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(imageSize, 0);
  header.writeUInt32BE(imageSize, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = 1 + imageSize * 3;
  const pixels = Buffer.alloc(imageSize * stride);
  for (let index = 0; index < pixels.length; index++) {
    if (index % stride === 0) continue;
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    pixels[index] = seed & 255;
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

function seed(profile, { sessions = 8, longMessages = 1200, attachmentCount = 8 } = {}) {
  const transcripts = join(profile, "sessions");
  mkdirSync(transcripts, { recursive: true });
  writeFileSync(
    join(profile, "settings.json"),
    JSON.stringify({ formatVersion: 1, providers: [], notificationsEnabled: false }),
  );
  const chats = Array.from({ length: sessions }, (_, index) => ({
    id: `9240810b-0f76-4b8d-bfd0-${String(index + 1).padStart(12, "0")}`,
    title: `Conversation benchmark ${index + 1}`,
    createdAt: epoch + index * 60_000,
    updatedAt: epoch + index * 60_000,
    archived: index > 1,
  }));
  writeFileSync(
    join(transcripts, "index.json"),
    JSON.stringify({ formatVersion: 1, sessions: chats }),
  );
  let decodedAttachmentBytes = 0;
  let totalMessages = 0;
  const stride = Math.min(100, Math.floor(longMessages / (2 * Math.max(1, attachmentCount))) * 2);
  for (const [chatIndex, chat] of chats.entries()) {
    const count = chatIndex === 1 || chatIndex > maxLongSessions ? shortMessages : longMessages;
    totalMessages += count;
    const records = [{ type: "pilot_transcript", formatVersion: 1 }];
    for (let index = 0; index < count; index++) {
      const label = `Fixture conversation ${chatIndex + 1}, entry ${index + 1}`;
      const timestamp = chat.createdAt + index;
      if (index % 2) {
        records.push({
          role: "assistant",
          timestamp,
          api: "openai-completions",
          provider: "benchmark",
          model: "conversation-fixture",
          stopReason: "stop",
          usage,
          content: [
            {
              type: "text",
              text: `${label}\n\nReview **the files** and record the result.\n\n- Inspect the project.\n- Summarize the result.`,
            },
          ],
        });
      } else if (chatIndex === 0 && index % stride === 0 && index / stride < attachmentCount) {
        const data = fixtureImage(index + 1);
        decodedAttachmentBytes += Buffer.byteLength(data, "base64");
        records.push({
          role: "user",
          timestamp,
          pilotImageNames: [`old-attachment-${index / stride + 1}.png`],
          content: [
            { type: "text", text: label },
            { type: "image", mimeType: "image/png", data },
          ],
        });
      } else {
        records.push({ role: "user", timestamp, content: label });
      }
    }
    writeFileSync(
      join(transcripts, `${chat.id}.jsonl`),
      records.map((record) => JSON.stringify(record)).join("\n") + "\n",
    );
  }
  return { chats, totalMessages, decodedAttachmentBytes };
}

async function openConversation(page, chat, count) {
  const row = page.locator(`[data-session-id="${chat.id}"]`);
  await row.waitFor();
  const start = performance.now();
  await row.click();
  await row.and(page.locator('[aria-current="page"]')).waitFor();
  await page
    .locator(viewport)
    .getByText(`Fixture conversation ${chat.title.split(" ").at(-1)}, entry ${count}`, {
      exact: true,
    })
    .waitFor();
  const renders = await page.evaluate(async (startTime) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const entries = performance.getEntriesByName("pilot:chat-render", "measure");
    performance.clearMeasures("pilot:chat-render");
    return entries
      .filter((entry) => performance.timeOrigin + entry.startTime >= startTime)
      .map(({ duration }) => duration);
  }, performance.timeOrigin + start);
  return { elapsed: performance.now() - start, renders };
}

async function openOldAttachment(page) {
  const start = performance.now();
  await page.locator(viewport).evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.getByRole("button", { name: `查看图片 ${oldAttachmentName}`, exact: true }).click();
  const image = page.locator("[data-image-preview]");
  await image.waitFor();
  const dimensions = await image.evaluate(async (element) => {
    await element.decode();
    return [element.naturalWidth, element.naturalHeight];
  });
  const elapsed = performance.now() - start;
  assert.deepEqual(dimensions, [imageSize, imageSize]);
  await page.keyboard.press("Escape");
  await image.waitFor({ state: "hidden" });
  return elapsed;
}

async function verifyAttachmentNavigation(page) {
  await page.keyboard.press("Control+f");
  const search = page.locator("[data-chat-find-input]");
  await search.fill(oldAttachmentName);
  const first = page.locator(viewport).locator("#msg-s-0");
  await first.locator("[data-chat-find-current]").waitFor();
  await page.waitForFunction(() => CSS.highlights?.has("pilot-chat-find"));
  await search.press("Escape");
  await search.waitFor({ state: "hidden" });
  const button = first.getByRole("button", { name: `查看图片 ${oldAttachmentName}`, exact: true });
  await button.waitFor();
  await page.waitForFunction((selector) => {
    const container = document.querySelector(selector);
    const row = container?.querySelector("#msg-s-0");
    if (!row) return false;
    const view = container.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    return bounds.bottom > view.top && bounds.top < view.bottom;
  }, viewport);
  await button.press("Enter");
  await page.locator("[data-image-preview]").evaluate((image) => image.decode());
  await page.keyboard.press("Escape");
  await button.and(page.locator(":focus")).waitFor();
}

async function refreshUsage(page, totalMessages) {
  const { elapsed, total, unreadableSessions } = await page.evaluate(async () => {
    const started = performance.now();
    const report = await window.pi.settingsUsageReport();
    return {
      elapsed: performance.now() - started,
      total: report.total,
      unreadableSessions: report.unreadableSessions,
    };
  });
  assert.equal(unreadableSessions, 0);
  assert.equal(total.input, (totalMessages / 2) * usage.input);
  assert.equal(total.output, (totalMessages / 2) * usage.output);
  return elapsed;
}

async function observe(app, rendererPid) {
  await app.evaluate(
    async ({ app }, { rendererPid, interval }) => {
      const { monitorEventLoopDelay } = process.getBuiltinModule("node:perf_hooks");
      const delay = monitorEventLoopDelay({ resolution: 10 });
      const peak = { mainHeapBytes: 0, mainRssBytes: 0, rendererWorkingSetBytes: 0 };
      const sample = () => {
        const { heapUsed, rss } = process.memoryUsage();
        const renderer = app.getAppMetrics().find(({ pid }) => pid === rendererPid);
        peak.mainHeapBytes = Math.max(peak.mainHeapBytes, heapUsed);
        peak.mainRssBytes = Math.max(peak.mainRssBytes, rss);
        peak.rendererWorkingSetBytes = Math.max(
          peak.rendererWorkingSetBytes,
          (renderer?.memory.workingSetSize ?? 0) * 1024,
        );
      };
      sample();
      const timer = setInterval(sample, interval).unref();
      delay.enable();
      globalThis.pilotConversationBenchmark = { delay, peak, sample, timer };
      await new Promise((resolve) => setTimeout(resolve, interval));
    },
    { rendererPid, interval: sampleIntervalMs },
  );
}

async function collectObservation(app) {
  return app.evaluate(async () => {
    const { delay, peak, sample, timer } = globalThis.pilotConversationBenchmark;
    await new Promise((resolve) => setTimeout(resolve, 25));
    clearInterval(timer);
    sample();
    delay.disable();
    delete globalThis.pilotConversationBenchmark;
    return {
      ...peak,
      mainDelayP95Ms: delay.percentile(95) / 1e6,
      mainDelayMaxMs: delay.max / 1e6,
    };
  });
}

async function measureTransfer(page, sessionId) {
  const result = await page.evaluate(async (id) => {
    const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    let snapshot;
    let snapshotReadyMs;
    let snapshots = 0;
    const started = performance.now();
    const unsubscribe = window.pi.onAgentEvent((event) => {
      if (event.type === "snapshot" && event.snapshot.sessionId === id) {
        snapshotReadyMs = performance.now() - started;
        snapshots++;
        snapshot = event.snapshot;
      }
    });
    try {
      const receipt = await window.pi.sessionLoad(id, false);
      const replyReadyMs = performance.now() - started;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        snapshots,
        snapshotReadyMs,
        replyReadyMs,
        snapshotJsonBytes: bytes(snapshot),
        replyJsonBytes: bytes(receipt),
        selected: receipt.sessionId === id,
      };
    } finally {
      unsubscribe();
    }
  }, sessionId);
  assert.ok(
    result.selected && result.snapshots === 1,
    "A selection must send one ordered snapshot",
  );
  return result;
}

export async function measureConversations(scratch, executable, summarize, options) {
  const { longMessages, attachmentCount, coldRuns, switches } = options;
  const fixtureProfile = join(scratch, "conversation-fixture");
  const { chats, totalMessages, decodedAttachmentBytes } = seed(fixtureProfile, options);
  const metrics = {
    firstOpenLong: [],
    firstOpenShort: [],
    switchToLong: [],
    switchToShort: [],
    oldAttachment: [],
    usageRefresh: [],
  };
  const observations = [];
  const rendererHeaps = [];
  const chatRenders = new Map();
  let appInfo;
  let sessionLoad;
  for (let run = 0; run < coldRuns; run++) {
    const profile = join(scratch, `conversation-launch-${run}`);
    cpSync(fixtureProfile, profile, { recursive: true });
    await withDesktop(
      profile,
      async (page, window, app) => {
        appInfo = await page.evaluate(() => window.pi.getAppInfo());
        await page.locator("[data-composer-editor]").waitFor();
        const rendererPid = await window.evaluate((win) => win.webContents.getOSProcessId());
        const client = await page.context().newCDPSession(page);
        const sampleHeap = async () => {
          const { usedSize } = await client.send("Runtime.getHeapUsage");
          rendererHeaps.push(usedSize);
        };
        await observe(app, rendererPid);
        try {
          const first = run % 2;
          const sizes = [longMessages, shortMessages];
          const waitFor = async (index, metric) => {
            const { elapsed, renders } = await openConversation(page, chats[index], sizes[index]);
            if (!metric) return;
            metrics[metric].push(elapsed);
            if (!renders.length) return;
            if (!chatRenders.has(metric)) chatRenders.set(metric, []);
            chatRenders.get(metric).push(...renders);
          };
          const firstOpen = first === 0 ? "firstOpenLong" : "firstOpenShort";
          await waitFor(first, firstOpen);
          console.log(
            `Conversation launch ${run + 1} ${firstOpen}: ${metrics[firstOpen].at(-1).toFixed(1)} ms`,
          );
          await sampleHeap();
          if (first === 1) await waitFor(0);
          if (attachmentCount > 0) metrics.oldAttachment.push(await openOldAttachment(page));
          if (run === 0) {
            for (let turn = 0; turn < switches; turn++) {
              await waitFor(1, "switchToShort");
              await sampleHeap();
              await waitFor(0, "switchToLong");
              await sampleHeap();
            }
            for (let refresh = 0; refresh < usageRefreshes; refresh++) {
              metrics.usageRefresh.push(await refreshUsage(page, totalMessages));
            }
            console.log(
              "Conversation switches and usage refresh " +
                JSON.stringify({
                  switchToShort: summarize(metrics.switchToShort),
                  switchToLong: summarize(metrics.switchToLong),
                  usageRefresh: summarize(metrics.usageRefresh),
                }),
            );
          }
        } finally {
          observations.push(await collectObservation(app));
          await client.detach();
        }
        if (run === 0) {
          await page.evaluate((id) => window.pi.sessionLoad(id, false), chats[1].id);
          sessionLoad = await measureTransfer(page, chats[0].id);
          if (attachmentCount > 0) await verifyAttachmentNavigation(page);
        }
      },
      undefined,
      executable,
    );
  }
  const max = (key) => Math.max(...observations.map((sample) => sample[key]));
  const mib = (bytes) => Math.round((bytes / 1024 ** 2) * 10) / 10;
  const ms = (value) => Math.round(value * 10) / 10;
  // Keep the original five-sample series comparable while separating the cold scan from reuse.
  metrics.firstUsageRefresh = metrics.usageRefresh.slice(0, 1);
  metrics.repeatUsageRefresh = metrics.usageRefresh.slice(1);
  assert.ok(max("mainRssBytes") > 0 && max("rendererWorkingSetBytes") > 0);
  return {
    version: appInfo.version,
    artifact: appInfo.isDev ? "electron-vite build" : "packaged app",
    platform: process.platform,
    arch: process.arch,
    fixture: {
      sessions: chats.length,
      longSessions: Math.min(maxLongSessions, chats.length - 1),
      longMessages,
      shortMessages,
      archivedSessions: chats.length - 2,
      coldRuns,
      switches,
      totalMessages,
      attachmentCount,
      decodedAttachmentBytes,
    },
    sessionLoad,
    durations: Object.fromEntries(
      Object.entries(metrics)
        .filter(([, samples]) => samples.length)
        .map(([key, samples]) => {
          const renders = chatRenders.get(key);
          const chatRender = renders && {
            ...summarize(renders),
            totalMs: ms(renders.reduce((sum, value) => sum + value, 0)),
          };
          return [key, { ...summarize(samples), samplesMs: samples.map(ms), chatRender }];
        }),
    ),
    observedPeakMemoryMiB: {
      mainHeap: mib(max("mainHeapBytes")),
      mainRss: mib(max("mainRssBytes")),
      rendererHeap: mib(Math.max(...rendererHeaps)),
      rendererWorkingSet: mib(max("rendererWorkingSetBytes")),
      processSampleIntervalMs: sampleIntervalMs,
    },
    mainEventLoopDelayMs: {
      maximumRunP95: ms(max("mainDelayP95Ms")),
      max: ms(max("mainDelayMaxMs")),
      resolutionMs: 10,
    },
  };
}

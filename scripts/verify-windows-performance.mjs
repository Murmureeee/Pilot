// @env node
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

import { repository, withDesktop } from "./windows-ui/desktop.mjs";
import { startModelFixture } from "./windows-ui/model.mjs";
import { measureConversations } from "./windows-ui/performance-conversations.mjs";

if (!["linux", "win32"].includes(process.platform)) {
  throw new Error("The desktop performance check requires Windows or Linux");
}
const { values } = parseArgs({
  options: {
    executable: { type: "string" },
    conversations: { type: "boolean" },
    messages: { type: "string" },
    sessions: { type: "string" },
    attachments: { type: "string" },
    switches: { type: "string" },
    "cold-runs": { type: "string" },
    "report-only": { type: "boolean" },
  },
});

function countOption(key, fallback, min, max) {
  if (values[key] === undefined) return fallback;
  const count = Number(values[key]);
  assert.ok(
    /^\d+$/.test(values[key]) && count >= min && count <= max,
    `--${key} must be an integer from ${min} to ${max}`,
  );
  return count;
}

if (!values.conversations && (values.sessions !== undefined || values.attachments !== undefined)) {
  throw new Error("--sessions and --attachments require --conversations");
}
const coldRuns = countOption(
  "cold-runs",
  values.conversations ? 6 : 3,
  values.conversations ? 2 : 1,
  20,
);
const deltaCount = 120;
const messageCount = countOption("messages", values.conversations ? 1200 : 500, 100, 5000);
assert.equal(messageCount % 2, 0, "--messages must contain complete user and assistant turns");
const scrollFrames = 180;
const switches = countOption("switches", values.conversations ? 8 : 60, 1, 1200);
const coldLimitMs = 3_000;
const deltaLimitMs = 100;
const viewport = '[data-slot="message-scroller-viewport"]';
const message = '[data-slot="message-scroller-item"]';
const chatIds = ["86a75b0d-45a9-440c-8d88-87e50cf125ff", "dbb7aba6-3369-4e5c-87b8-13f9de0e32a1"];
const providerId = "benchmark";
// Seeded replies have no measured usage. Pi uses the message text to estimate the context.
const unmeasuredUsage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function seed(profile, model) {
  const sessions = join(profile, "sessions");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(
    join(profile, "settings.json"),
    JSON.stringify({
      formatVersion: 1,
      providers: [
        {
          id: providerId,
          kind: "openai-compatible",
          name: "Loopback benchmark",
          modelId: model.modelId,
          baseUrl: model.baseUrl,
        },
      ],
      activeProviderId: providerId,
      thinkingLevel: "off",
      notificationsEnabled: false,
    }),
  );
  writeFileSync(
    join(sessions, "index.json"),
    JSON.stringify({
      formatVersion: 1,
      sessions: chatIds.map((id, index) => ({
        id,
        title: "Benchmark conversation " + index,
        createdAt: index + 1,
        updatedAt: index + 1,
      })),
    }),
  );
  for (const [chat, id] of chatIds.entries()) {
    const records = [{ type: "pilot_transcript", formatVersion: 1 }];
    for (let index = 0; index < messageCount; index++) {
      const label = "Fixture " + chat + " message " + index;
      const timestamp = index + 1;
      if (index % 2 === 0) {
        records.push({
          role: "user",
          content: label + " asks about the selected project.",
          timestamp,
        });
        continue;
      }
      records.push({
        role: "assistant",
        content: [
          {
            type: "text",
            text:
              label +
              " describes the response.\n\n- Review **the selected files**.\n- Record the test result.",
          },
        ],
        timestamp,
        api: "openai-completions",
        provider: providerId,
        model: model.modelId,
        stopReason: "stop",
        usage: unmeasuredUsage,
      });
    }
    writeFileSync(
      join(sessions, id + ".jsonl"),
      records.map((row) => JSON.stringify(row)).join("\n") + "\n",
    );
  }
}

function percentile(values, p) {
  return [...values].sort((left, right) => left - right)[Math.ceil(p * values.length) - 1];
}

function summarize(samples) {
  return {
    count: samples.length,
    medianMs: Math.round(percentile(samples, 0.5) * 10) / 10,
    p95Ms: Math.round(percentile(samples, 0.95) * 10) / 10,
    maxMs: Math.round(Math.max(...samples) * 10) / 10,
  };
}

async function readyAt(page) {
  const editor = page.locator('[data-composer-editor][contenteditable="true"]');
  await editor.waitFor();
  await editor.focus();
  const timestamp = await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (
              !document.activeElement?.matches('[data-composer-editor][contenteditable="true"]')
            ) {
              resolve(null);
              return;
            }
            resolve(performance.timeOrigin + performance.now());
          }),
        );
      }),
  );
  assert.ok(timestamp, "The editor must be visible and accept focus");
  await page.keyboard.type("ready");
  assert.equal(await editor.innerText(), "ready");
  return timestamp;
}

async function measureSettingsOpen(page) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "搜索", exact: true });
  const search = palette.getByRole("textbox");
  await search.fill("打开设置");
  await palette.getByRole("option", { name: /^打开设置/, selected: true }).waitFor();
  const startedAt = performance.now();
  await search.press("Enter");
  await page.locator("[data-settings-heading]:focus").waitFor();
  const elapsed = performance.now() - startedAt;
  await page.keyboard.press("Control+l");
  await page.locator("[data-composer-editor]:focus").waitFor();
  return elapsed;
}

async function streamLatency(page, model) {
  const editor = page.locator("[data-composer-editor]");
  await editor.fill("Measure streaming response");
  await editor.press("Enter");
  let reply;
  try {
    reply = await model.nextCompletion();
  } catch (cause) {
    const failure = await page
      .evaluate(async () => (await window.pi.getSnapshot()).failedRun?.failure)
      .catch(() => undefined);
    const reason = failure ? ` ${failure.kind}: ${failure.detail}` : "";
    throw new Error(`The streaming benchmark did not reach its model fixture.${reason}`, { cause });
  }
  await page.evaluate(
    ({ count, content, message }) => {
      const rendered = new Map();
      let pending = [];
      const scan = () => {
        const presentedAt = performance.timeOrigin + performance.now();
        for (const token of pending) rendered.set(token, presentedAt);
        if (rendered.size === count) return;
        let reply = document.querySelector(content)?.lastElementChild;
        while (reply && !reply.matches(message)) reply = reply.previousElementSibling;
        pending = [...(reply?.textContent ?? "").matchAll(/token(\d{3})\b/g)]
          .map((match) => Number(match[1]))
          .filter((token) => !rendered.has(token));
        requestAnimationFrame(scan);
      };
      window.pilotBenchmarkFrames = rendered;
      requestAnimationFrame(scan);
    },
    { count: deltaCount, content: '[data-slot="message-scroller-content"]', message },
  );

  const sent = [];
  for (let index = 0; index < deltaCount; index++) {
    if (index > 0) await delay(25);
    sent.push(performance.timeOrigin + performance.now());
    reply.write({ content: "token" + String(index).padStart(3, "0") + " " });
  }
  await page.waitForFunction(
    (expected) => window.pilotBenchmarkFrames.size === expected,
    deltaCount,
  );
  const frames = await page.evaluate(() => Array.from(window.pilotBenchmarkFrames.entries()));
  reply.finish();
  await page.getByRole("button", { name: "停止", exact: true }).waitFor({ state: "hidden" });
  const latency = frames.map(([token, visibleAt]) => visibleAt - sent[token]);
  assert.ok(latency.every((value) => Number.isFinite(value) && value >= 0));
  return latency;
}

async function openConversation(page, index) {
  const row = page.locator('[data-session-id="' + chatIds[index] + '"]');
  await row.click();
  await row.and(page.locator('[aria-current="page"]')).waitFor();
  await page
    .getByText("Fixture " + index + " message " + (messageCount - 2) + " asks about the selected project.", { exact: true })
    .waitFor({ state: "attached" });
}

async function measureScroll(page) {
  await openConversation(page, 0);
  const scroller = page.locator(viewport);
  await scroller.waitFor();
  assert.equal(await scroller.locator(message).count(), messageCount);
  const result = await scroller.evaluate(
    (element, count) =>
      new Promise((resolve) => {
        let previous;
        let countFrames = 0;
        let maximumPosition = 0;
        const intervals = [];
        const frame = (now) => {
          if (previous !== undefined) intervals.push(now - previous);
          previous = now;
          const progress = countFrames / count;
          const fraction = progress <= 0.5 ? progress * 2 : (1 - progress) * 2;
          element.scrollTop = (element.scrollHeight - element.clientHeight) * fraction;
          maximumPosition = Math.max(maximumPosition, element.scrollTop);
          if (countFrames++ < count) requestAnimationFrame(frame);
          else resolve({ intervals, maximumPosition, finalPosition: element.scrollTop });
        };
        requestAnimationFrame(frame);
      }),
    scrollFrames,
  );
  assert.ok(
    result.maximumPosition > 10 * (await scroller.evaluate((element) => element.clientHeight)),
  );
  assert.equal(result.finalPosition, 0);
  return result.intervals;
}

async function measureMemory(page, window, app) {
  const client = await page.context().newCDPSession(page);
  try {
    async function sample(afterSwitches) {
      await client.send("HeapProfiler.collectGarbage");
      const { usedSize } = await client.send("Runtime.getHeapUsage");
      const rendererPid = await window.evaluate((win) => win.webContents.getOSProcessId());
      const { main, renderer } = await app.evaluate(({ app }, rendererPid) => {
        const processes = app.getAppMetrics();
        return {
          main: processes.find(({ pid }) => pid === process.pid)?.memory.workingSetSize,
          renderer: processes.find(({ pid }) => pid === rendererPid)?.memory.workingSetSize,
        };
      }, rendererPid);
      assert.ok(main > 0 && renderer > 0, "Electron must report both process working sets");
      const mib = (bytes) => Math.round((bytes / 1024 ** 2) * 10) / 10;
      return {
        afterSwitches,
        rendererHeapMiB: mib(usedSize),
        rendererWorkingSetMiB: mib(renderer * 1024),
        mainWorkingSetMiB: mib(main * 1024),
      };
    }
    await openConversation(page, 1);
    await openConversation(page, 0);
    const samples = [await sample(0)];
    for (let turn = 1; turn <= switches; turn++) {
      await openConversation(page, turn % 2);
      if (turn % 20 === 0 || turn === switches) samples.push(await sample(turn));
    }
    return samples;
  } finally {
    await client.detach();
  }
}

async function measureStartupAndStreaming(scratch, executable) {
  const cold = [];
  let stream;
  let longHistoryStream;
  let settingsOpenMs;
  let scroll;
  let memory;
  let appInfo;
  const model = await startModelFixture();
  try {
    for (let run = 0; run < coldRuns; run++) {
      const profile = join(scratch, "launch-" + run);
      seed(profile, model);
      await withDesktop(
        profile,
        async (page, window, app, startedAt) => {
          cold.push((await readyAt(page)) - startedAt);
          if (run === coldRuns - 1) {
            appInfo = await page.evaluate(() => window.pi.getAppInfo());
            stream = await streamLatency(page, model);
            settingsOpenMs = await measureSettingsOpen(page);
            scroll = await measureScroll(page);
            memory = await measureMemory(page, window, app);
            await openConversation(page, 1);
            assert.equal(await page.locator(viewport).locator(message).count(), messageCount);
            longHistoryStream = await streamLatency(page, model);
          }
        },
        undefined,
        executable,
      );
    }
    console.log(
      "PERFORMANCE_RESULT " +
        JSON.stringify({
          version: appInfo.version,
          artifact: appInfo.isDev ? "electron-vite build" : "packaged app",
          platform: process.platform,
          arch: process.arch,
          reportOnly: Boolean(values["report-only"]),
          fixture: { messageCount, switches, deltaCount, coldRuns, scrollFrames },
          cold: {
            targetMs: coldLimitMs,
            ...summarize(cold),
            samplesMs: cold.map((ms) => Math.round(ms)),
          },
          firstSettingsOpenMs: Math.round(settingsOpenMs * 10) / 10,
          textDeltas: { targetMs: deltaLimitMs, ...summarize(stream) },
          longHistoryTextDeltas: { messages: messageCount, ...summarize(longHistoryStream) },
          scroll: { messages: messageCount, ...summarize(scroll) },
          memory,
        }),
    );
    assert.ok(cold.every((ms) => ms > 0), "Cold launch timestamps must be monotonic");
    if (!values["report-only"]) {
      assert.ok(cold.every((ms) => ms < coldLimitMs), "Cold launch exceeded 3 s");
      assert.ok(stream.every((ms) => ms < deltaLimitMs), "A text delta took 100 ms or longer to render");
    }
  } finally {
    await model.close();
  }
}

const executable = values.executable && realpathSync.native(resolve(values.executable));
if (!executable) {
  assert.ok(existsSync(join(repository, "out", "renderer", "index.html")), "Run pnpm build first");
}
const temp = realpathSync.native(tmpdir());
const scratch = realpathSync.native(mkdtempSync(join(temp, "pilot-desktop-performance-")));
try {
  if (values.conversations) {
    const results = await measureConversations(scratch, executable, summarize, {
      coldRuns,
      switches,
      longMessages: messageCount,
      sessions: countOption("sessions", 8, 2, 1000),
      attachmentCount: countOption("attachments", 8, 0, 32),
    });
    console.log("CONVERSATION_PERFORMANCE_RESULT " + JSON.stringify(results));
  } else {
    await measureStartupAndStreaming(scratch, executable);
  }
} finally {
  assert.equal(dirname(scratch), temp);
  assert.equal(realpathSync.native(scratch), scratch);
  rmSync(scratch, { recursive: true, maxRetries: 10, retryDelay: 100 });
  assert.ok(!existsSync(scratch));
  console.log("Removed the desktop performance profiles");
}

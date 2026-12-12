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
import { measureWorkbench, sampleMemory } from "./windows-ui/performance-workbench.mjs";

if (!["linux", "win32"].includes(process.platform)) {
  throw new Error("The desktop performance check requires Windows or Linux");
}
const { values } = parseArgs({
  options: {
    executable: { type: "string" },
    conversations: { type: "boolean" },
    endurance: { type: "boolean" },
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

if (values.conversations && values.endurance) {
  throw new Error("Use either --conversations or --endurance");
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
const messageCount = countOption(
  "messages",
  values.conversations || values.endurance ? 1200 : 500,
  100,
  5000,
);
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

function seed(profile, model, lengths = [messageCount, messageCount], projects = []) {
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
        workingDirectory: projects[index],
        createdAt: index + 1,
        updatedAt: index + 1,
      })),
    }),
  );
  for (const [chat, id] of chatIds.entries()) {
    const records = [{ type: "pilot_transcript", formatVersion: 1 }];
    for (let index = 0; index < lengths[chat]; index++) {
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

async function streamLatency(page, model, searching = false) {
  const editor = page.locator("[data-composer-editor]");
  const prompt = "Measure streaming response";
  await editor.fill(prompt);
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
  const search = page.locator("[data-chat-find-input]");
  if (searching) {
    await page.keyboard.press("Control+f");
    await search.fill(prompt);
    await page.locator("[data-chat-find-count]").getByText("1 / 1", { exact: true }).waitFor();
    await page.waitForFunction(() => CSS.highlights?.has("pilot-chat-find"));
  }
  await page.evaluate(
    ({ count, content, message }) => {
      performance.clearMeasures("pilot:chat-render");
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
  const { frames, renders } = await page.evaluate(() => ({
    frames: Array.from(window.pilotBenchmarkFrames.entries()),
    renders: performance
      .getEntriesByName("pilot:chat-render", "measure")
      .map(({ duration }) => duration),
  }));
  if (searching) {
    assert.equal(await search.inputValue(), prompt);
    const count = page.locator("[data-chat-find-count]");
    await search.fill("streaming search probe");
    reply.write({ content: "streaming search " });
    reply.write({ content: "probe " });
    await count.getByText("1 / 1", { exact: true }).waitFor();
    await page.waitForFunction(() => CSS.highlights?.has("pilot-chat-find"));
    await search.fill(prompt);
    await count.getByText("1 / 1", { exact: true }).waitFor();
  }
  reply.finish();
  await page.getByRole("button", { name: "停止", exact: true }).waitFor({ state: "hidden" });
  if (searching) {
    assert.equal(await search.inputValue(), prompt);
    await search.press("Escape");
    await search.waitFor({ state: "hidden" });
  }
  const latency = frames.map(([token, visibleAt]) => visibleAt - sent[token]);
  assert.ok(latency.every((value) => Number.isFinite(value) && value >= 0));
  return {
    latency,
    chatRender: renders.length
      ? {
          ...summarize(renders),
          totalMs: Number(renders.reduce((sum, value) => sum + value, 0).toFixed(1)),
        }
      : undefined,
  };
}

async function openConversation(page, index, length = messageCount) {
  const row = page.locator('[data-session-id="' + chatIds[index] + '"]');
  await row.click();
  await row.and(page.locator('[aria-current="page"]')).waitFor();
  await page
    .getByText(
      "Fixture " + index + " message " + (length - 2) + " asks about the selected project.",
      { exact: true },
    )
    .waitFor({ state: "attached" });
}

async function measureScroll(page) {
  await openConversation(page, 0);
  const scroller = page.locator(viewport);
  await scroller.waitFor();
  assert.equal(await scroller.locator(message).count(), messageCount);
  const mounted = scroller.locator(message + ":not([data-deferred-chat-row])");
  const mountedBefore = await mounted.count();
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
  await scroller.locator("#msg-s-0:not([data-deferred-chat-row])").waitFor({ state: "attached" });
  const mountedAfter = await mounted.count();
  assert.ok(mountedBefore > 0 && mountedAfter >= mountedBefore && mountedAfter <= messageCount);
  return { ...summarize(result.intervals), mountedBefore, mountedAfter };
}

async function measureMemory(page, window, app) {
  const client = await page.context().newCDPSession(page);
  try {
    const sample = (turn) => sampleMemory(client, window, app, turn);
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
          textDeltas: {
            targetMs: deltaLimitMs,
            ...summarize(stream.latency),
            chatRender: stream.chatRender,
          },
          longHistoryTextDeltas: {
            messages: messageCount,
            ...summarize(longHistoryStream.latency),
            chatRender: longHistoryStream.chatRender,
          },
          scroll: { messages: messageCount, ...scroll },
          memory,
        }),
    );
    assert.ok(
      cold.every((ms) => ms > 0),
      "Cold launch timestamps must be monotonic",
    );
    if (!values["report-only"]) {
      assert.ok(
        cold.every((ms) => ms < coldLimitMs),
        "Cold launch exceeded 3 s",
      );
      assert.ok(
        stream.latency.every((ms) => ms < deltaLimitMs),
        "A text delta took 100 ms or longer to render",
      );
    }
  } finally {
    await model.close();
  }
}

async function measureEndurance(scratch, executable) {
  const cold = [];
  const durations = {};
  const shortMessages = 12;
  let appInfo;
  for (let run = 0; run < coldRuns; run++) {
    const profile = join(scratch, "empty-" + run);
    mkdirSync(profile);
    await withDesktop(
      profile,
      async (page, _window, _app, startedAt) => {
        cold.push((await readyAt(page)) - startedAt);
        appInfo = await page.evaluate(() => window.pi.getAppInfo());
      },
      undefined,
      executable,
    );
  }
  assert.ok(
    cold.every((ms) => ms > 0),
    "Cold launch timestamps must be monotonic",
  );
  durations.emptyCold = { ...summarize(cold), samplesMs: cold.map(Math.round) };
  const model = await startModelFixture();
  try {
    // Mirror the transcripts so a previous response never supplies a token for a later trial.
    for (const searching of [false, true]) {
      const profile = join(scratch, searching ? "find-open" : "find-closed");
      const lengths = [messageCount, shortMessages];
      seed(profile, model, lengths);
      await withDesktop(
        profile,
        async (page) => {
          for (const index of [1, 0]) {
            await openConversation(page, index, lengths[index]);
            assert.equal(await page.locator(viewport).locator(message).count(), lengths[index]);
            const { latency, chatRender } = await streamLatency(page, model, searching);
            const name = (index ? "short" : "long") + (searching ? "FindOpen" : "FindClosed");
            durations[name] = { ...summarize(latency), chatRender };
          }
        },
        undefined,
        executable,
      );
    }
    const projects = chatIds.map((_, index) => join(scratch, "project-" + index));
    for (const project of projects) mkdirSync(project);
    const profile = join(scratch, "workbench");
    seed(profile, model, [shortMessages, shortMessages], projects);
    let workbench;
    await withDesktop(
      profile,
      async (page, window, app) => {
        workbench = await measureWorkbench(
          page,
          window,
          app,
          model,
          chatIds,
          switches,
          measureSettingsOpen,
        );
      },
      undefined,
      executable,
    );
    durations.activeSwitch = summarize(workbench.switchTimes);
    durations.settingsOpen = summarize(workbench.settingsTimes);
    return {
      version: appInfo.version,
      artifact: appInfo.isDev ? "electron-vite build" : "packaged app",
      platform: process.platform,
      arch: process.arch,
      fixture: {
        messageCount,
        shortMessages,
        switches,
        deltaCount,
        coldRuns,
        parallelTasks: chatIds.length,
      },
      durations,
      simulatedResumes: workbench.simulatedResumes,
      memory: workbench.memory,
    };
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
  } else if (values.endurance) {
    const result = await measureEndurance(scratch, executable);
    console.log("ENDURANCE_PERFORMANCE_RESULT " + JSON.stringify(result));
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

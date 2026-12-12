// @env node
import { waitForDesktopState } from "./runner.mts";
import assert from "node:assert/strict";

import { openTaskOverview } from "./scenarios/helpers.mjs";

export async function sampleMemory(client, window, app, afterSwitches) {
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

async function simulateResume(app, client, replies, turn) {
  // Only the isolated renderer is paused. No machine power settings or clocks are changed.
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit("suspend"));
  await client.send("Page.setWebLifecycleState", { state: "frozen" });
  try {
    for (const [index, reply] of replies.entries()) {
      reply.write({ content: "\n\nResume-" + index + "-" + turn });
    }
    const handled = await app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));
    assert.equal(handled, true, "The scheduler must be listening for resume");
  } finally {
    await client.send("Page.setWebLifecycleState", { state: "active" });
  }
}

export async function measureWorkbench(
  page,
  window,
  app,
  model,
  ids,
  switches,
  measureSettingsOpen,
) {
  const client = await page.context().newCDPSession(page);
  const replies = [];
  const switchTimes = [];
  const settingsTimes = [];
  const memory = [];
  const chat = page.locator('[data-slot="message-scroller-viewport"]');
  const editor = page.locator("[data-composer-editor]");
  const row = (index) => page.locator('[data-session-id="' + ids[index] + '"]');
  const select = async (index) => {
    await row(index).click();
    await row(index).and(page.locator('[aria-current="page"]')).waitFor();
  };
  const assertIsolated = async (index, marker) => {
    await chat.getByText(marker, { exact: false }).first().waitFor();
    assert.equal(await chat.getByText("Activity-" + (1 - index), { exact: false }).count(), 0);
  };
  let simulatedResumes = 0;
  try {
    for (const index of [1, 0]) {
      await select(index);
      await editor.fill("Continue parallel task " + index);
      await editor.press("Enter");
      const reply = await model.nextCompletion();
      replies[index] = reply;
      reply.write({ content: "Activity-" + index });
      await assertIsolated(index, "Activity-" + index);
    }
    memory.push(await sampleMemory(client, window, app, 0));
    for (let turn = 1; turn <= switches; turn++) {
      const index = turn % 2;
      const marker = "Progress-" + index + "-" + turn;
      replies[index].write({ content: "\n\n" + marker });
      const started = performance.now();
      await select(index);
      await assertIsolated(index, marker);
      switchTimes.push(performance.now() - started);
      if (turn % 10 !== 0 && turn !== switches) continue;
      await simulateResume(app, client, replies, turn);
      simulatedResumes++;
      await assertIsolated(index, "Resume-" + index + "-" + turn);
      const overview = await openTaskOverview(page);
      for (const id of ids) {
        await overview
          .locator('[data-task-session="' + id + '"][data-task-state="running"]')
          .waitFor();
      }
      await page.keyboard.press("Escape");
      await overview.waitFor({ state: "hidden" });
      settingsTimes.push(await measureSettingsOpen(page));
      await assertIsolated(index, marker);
      memory.push(await sampleMemory(client, window, app, turn));
    }
    for (const reply of replies) reply.finish();
    await waitForDesktopState(() => page.evaluate(async () => (await window.pi.getSnapshot()).activeRuns.length === 0));
    for (const index of [0, 1]) {
      await select(index);
      await assertIsolated(index, "Resume-" + index + "-" + switches);
    }
    return { switchTimes, settingsTimes, memory, simulatedResumes };
  } finally {
    await client.detach();
  }
}

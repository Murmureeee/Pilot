// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { assertFits, button, editor, resize, waitForProjectDraft, wide } from "./helpers.mjs";

export async function verifySidebarOrganization(page, window, project) {
  await resize(page, window, wide);
  await page.evaluate(() => localStorage.setItem("pilot-locale", "en"));
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const profile = () => page.evaluate(() => window.pi.getSnapshot());
  const { sessions } = await profile();
  const chat = sessions.find((session) => session.workingDirectory === project && !session.archived);
  assert.ok(chat, "The sidebar scene needs a saved project chat");
  const projectName = basename(project);
  const selector = '[data-session-id="' + chat.id + '"]';
  const sidebar = page.getByRole("navigation", { name: "Chats", exact: true });
  const region = (name) => sidebar.getByRole("region", { name, exact: true });
  const projectRow = (scope) => scope.getByRole("region", { name: project, exact: true });
  const projectTitle = (scope) => projectRow(scope).locator("[data-project-directory]");
  const projectActions = (scope, name = projectName) => button(projectRow(scope), "Project actions for " + name);
  const menu = (name) => page.getByRole("menuitem", { name, exact: true });
  const option = (name) => page.getByRole("menuitemradio", { name, exact: true });
  const openRecentMenu = () => button(page, "Organize sidebar").press("Enter");
  const openSubmenu = (name) => menu(name).press("ArrowRight");
  const sectionHeader = (name) => region(name).locator("[data-sidebar-section-header]");
  const sectionToggle = (name) => button(region(name), name);
  const waitForSection = (name, expanded) => sectionToggle(name)
    .and(page.locator('[aria-expanded="' + expanded + '"]')).waitFor();
  const waitForSectionControls = async (name, actionName, chevronVisible, actionsVisible) => {
    const section = region(name);
    const heading = await sectionHeader(name).elementHandle();
    const action = await button(section, actionName).elementHandle();
    await page.waitForFunction(({ heading, action, chevronVisible, actionsVisible }) => {
      const visible = (element) => {
        while (heading.contains(element)) {
          const style = getComputedStyle(element);
          if (style.opacity === "0" || style.visibility === "hidden" || style.display === "none")
            return false;
          element = element.parentElement;
        }
        return true;
      };
      const chevron = heading.querySelector("[data-sidebar-section-chevron]");
      return Boolean(chevron && visible(chevron)) === chevronVisible &&
        visible(action) === actionsVisible &&
        (getComputedStyle(action).pointerEvents !== "none") === actionsVisible;
    }, { heading, action, chevronVisible, actionsVisible });
  };
  const waitForSectionAppearance = async (toggle, expanded) => {
    const button = await toggle.elementHandle();
    await page.waitForFunction(({ button, expanded }) => {
      const header = button.closest("[data-sidebar-section-header]");
      const chevron = button.querySelector("[data-sidebar-section-chevron]");
      const rotation = Number.parseFloat(getComputedStyle(chevron).rotate) || 0;
      return [header, button].every((element) => getComputedStyle(element).backgroundColor === "rgba(0, 0, 0, 0)") &&
        Math.abs(rotation - (expanded ? 90 : 0)) < 0.1;
    }, { button, expanded });
  };
  const assertSidebarIconSize = async (icon) => {
    const { width, height, fontSize } = await icon.evaluate((element) => {
      const { width, height } = getComputedStyle(element);
      return { width, height, fontSize: getComputedStyle(element.closest("button")).fontSize };
    });
    assert.deepEqual({ width, height, fontSize }, { width: "14px", height: "14px", fontSize: "13px" });
  };
  const verifySection = async (name, actionName, row) => {
    const toggle = sectionToggle(name);
    const action = button(region(name), actionName);
    await editor(page).hover();
    await editor(page).focus();
    await waitForSection(name, true);
    await waitForSectionControls(name, actionName, false, false);
    await waitForSectionAppearance(toggle, true);

    await toggle.hover();
    await waitForSectionControls(name, actionName, true, true);
    await waitForSectionAppearance(toggle, true);
    await toggle.click();
    await waitForSection(name, false);
    await row.waitFor({ state: "hidden" });
    await waitForSectionAppearance(toggle, false);
    await editor(page).hover();
    await toggle.and(page.locator(":focus")).waitFor();
    await waitForSectionControls(name, actionName, true, false);

    await toggle.click();
    await waitForSection(name, true);
    await row.waitFor();
    await editor(page).hover();
    await toggle.and(page.locator(":focus")).waitFor();
    await waitForSectionControls(name, actionName, false, false);

    await page.keyboard.press("Tab");
    await action.and(page.locator(":focus-visible")).waitFor();
    await waitForSectionControls(name, actionName, true, true);
    await page.keyboard.press("Shift+Tab");
    await toggle.and(page.locator(":focus-visible")).waitFor();
    await page.keyboard.press("Space");
    await waitForSection(name, false);
    await row.waitFor({ state: "hidden" });
    await page.keyboard.press("Space");
    await waitForSection(name, true);
    await row.waitFor();
    await toggle.and(page.locator(":focus-visible")).waitFor();
  };
  const toggleProjectChats = async () => {
    await openRecentMenu();
    await openSubmenu("Show");
    await page.getByRole("menuitemcheckbox", { name: "Chats from projects", exact: true }).press("Enter");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };

  await projectRow(region("Projects")).locator(selector).waitFor();
  await region("Recent").waitFor({ state: "hidden" });
  await region("Pinned").waitFor({ state: "hidden" });
  const sidebarPanel = page.locator("#sidebar-panel");
  const brand = sidebarPanel.getByRole("heading", { name: "Pilot", exact: true }).locator(".pilot-mark");
  await assertFits(brand);
  const mark = await brand.evaluate(async (element) => {
    const style = getComputedStyle(element);
    const image = new Image();
    image.src = style.maskImage.match(/^url\("(.*)"\)$/)?.[1] ?? "";
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 24;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, 24, 24);
    const pixels = context.getImageData(0, 0, 24, 24).data;
    return {
      ink: pixels.filter((value, i) => i % 4 === 3 && value > 127).length,
      size: [element.offsetWidth, element.offsetHeight, style.maskSize],
      decoration: [element.getAttribute("aria-hidden"), element.draggable, element.tabIndex],
      matchesTitle: style.backgroundColor === getComputedStyle(element.closest("h2")).color,
    };
  });
  assert.deepEqual(mark.size, [24, 24, "20px 20px"]);
  assert.deepEqual(mark.decoration, ["true", false, -1]);
  assert.ok(mark.matchesTitle, "The mark uses the sidebar title color");
  assert.ok(mark.ink > 0 && mark.ink < 24 * 24 / 2, "The mark has visible strokes without a filled tile");
  for (const label of ["Open project…", "New chat"]) {
    await assertSidebarIconSize(button(sidebarPanel, label).locator("svg"));
  }
  const projectChevron = sectionHeader("Projects").locator("[data-sidebar-section-chevron]");
  try {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await page.emulateMedia({ reducedMotion });
      const rotatesWithTransition = await projectChevron.evaluate((element) => {
        const { transitionDuration, transitionProperty } = getComputedStyle(element);
        return transitionProperty.split(", ").includes("rotate") && Number.parseFloat(transitionDuration) > 0;
      });
      assert.equal(rotatesWithTransition, reducedMotion === "no-preference");
    }
  } finally {
    await page.emulateMedia({ reducedMotion: null });
  }
  await openRecentMenu();
  await menu("New chat without a project").press("Enter");
  await waitForDesktopState(() => page.evaluate(async () => {
    const snapshot = await window.pi.getSnapshot();
    return !snapshot.sessionId && snapshot.draftStandalone;
  }));
  await editor(page).and(page.locator(":focus")).waitFor();
  await region("Recent").waitFor({ state: "hidden" });
  await verifySection("Projects", "Sort projects", projectRow(region("Projects")).locator(selector));
  await sectionToggle("Projects").press("Enter");
  await page.reload();
  await waitForSection("Projects", false);
  await projectRow(region("Projects")).waitFor({ state: "hidden" });
  await sectionToggle("Projects").press("Enter");
  await toggleProjectChats();
  await region("Recent").locator(selector).click();
  assert.equal((await profile()).sessionId, chat.id);
  await projectRow(region("Projects")).locator(selector).waitFor();
  await verifySection("Recent", "Organize sidebar", region("Recent").locator(selector));

  const projects = region("Projects");
  const rightClickProject = () => projectTitle(projects).click({ button: "right" });
  const projectMenu = async () => {
    const actions = page.getByRole("menuitem");
    await menu("Pin project").waitFor();
    const labels = [];
    for (const action of await actions.all()) {
      assert.equal(await action.locator('svg[aria-hidden="true"]').count(), 1);
      labels.push((await action.innerText()).trim());
    }
    return labels;
  };
  await rightClickProject();
  const contextActions = await projectMenu();
  for (const label of ["Pin project", "Edit project name", "Open in file manager", "Archive project chats", "Remove project"])
    assert.ok(contextActions.includes(label), "The project menu should include " + label);
  await page.keyboard.press("Escape");
  await menu("Pin project").waitFor({ state: "hidden" });
  await projectActions(projects).press("Enter");
  assert.deepEqual(await projectMenu(), contextActions);
  await menu("Pin project").press("Enter");
  await projectRow(region("Pinned")).locator(selector).waitFor();
  await projectRow(region("Projects")).waitFor({ state: "hidden" });
  await verifySection("Pinned", "Sort pinned items", projectRow(region("Pinned")).locator(selector));
  await openRecentMenu();
  await openSubmenu("Organize sidebar");
  await option("In one list").press("Enter");
  await region("Projects").waitFor({ state: "hidden" });
  await projectRow(region("Pinned")).locator(selector).waitFor();

  await sectionToggle("Pinned").press("Enter");
  await sectionToggle("Recent").press("Enter");
  await page.reload();
  await waitForSection("Pinned", false);
  await waitForSection("Recent", false);
  await projectRow(region("Pinned")).waitFor({ state: "hidden" });
  await region("Recent").locator(selector).waitFor({ state: "hidden" });
  const pinnedHeading = await sectionHeader("Pinned").boundingBox();
  const recentHeading = await sectionHeader("Recent").boundingBox();
  assert.ok(pinnedHeading && recentHeading);
  assert.ok(Math.abs(recentHeading.y - pinnedHeading.y - pinnedHeading.height - 12) < 0.5,
    "Collapsed sections should retain a 12px gap");
  await sectionToggle("Pinned").press("Enter");
  await sectionToggle("Recent").press("Enter");
  await projectRow(region("Pinned")).locator(selector).waitFor();
  await region("Projects").waitFor({ state: "hidden" });
  const pinned = region("Pinned");
  await page.evaluate((id) => window.pi.sessionPin(id, true), chat.id);
  await pinned.locator(selector).waitFor();
  const pinnedRows = () => pinned.locator("[data-sidebar-item-icon]").evaluateAll((icons) =>
    icons.map((icon) => icon.getAttribute("data-sidebar-item-icon")),
  );
  const projectButton = projectTitle(pinned);
  const projectDrag = projectButton.locator("..");
  const chatDrag = pinned.locator(selector).locator("..");
  const chatIcon = pinned.locator(selector).locator('svg[data-sidebar-item-icon="chat"]');
  const projectIcon = projectButton.locator('svg[data-sidebar-item-icon="project"]');
  await chatIcon.waitFor();
  await projectIcon.waitFor();
  assert.notEqual(await chatIcon.innerHTML(), await projectIcon.innerHTML());
  await assertSidebarIconSize(chatIcon);
  await assertSidebarIconSize(projectIcon);

  const longTitle = "Clarifying What to Do With 123123";
  const previousSidebarWidth = await page.evaluate(async ({ id, title }) => {
    const previousWidth = localStorage.getItem("pilot-sidebar-width");
    localStorage.setItem("pilot-sidebar-width", "220");
    await window.pi.sessionRename(id, title);
    return previousWidth;
  }, { id: chat.id, title: longTitle });
  await page.reload();
  const pinnedTitle = pinned.locator(selector).locator("[data-session-title-text]");
  await pinned.locator(selector).getByText(longTitle, { exact: true }).waitFor();
  assert.equal(await sidebarPanel.evaluate((element) => element.clientWidth), 220);
  await editor(page).hover();
  await assertFits(sidebar);
  assert.ok(await pinnedTitle.evaluate((title) => title.scrollWidth > title.clientWidth),
    "A long title should truncate within the sidebar");
  await chatDrag.hover({ position: { x: 4, y: 15 } });
  await assertFits(sidebar);
  for (const label of ["Unpin", "Archive chat"]) {
    const action = button(chatDrag, label);
    await action.waitFor();
    const withinSidebar = await action.evaluate((element) => {
      const nav = element.closest("nav");
      const list = nav.getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      return bounds.left >= list.left && bounds.right <= list.left + nav.clientWidth &&
        bounds.top >= list.top && bounds.bottom <= list.top + nav.clientHeight;
    });
    assert.ok(withinSidebar, label + " should fit in the sidebar viewport on hover");
  }
  await page.evaluate(async ({ id, title, width }) => {
    if (width === null) localStorage.removeItem("pilot-sidebar-width");
    else localStorage.setItem("pilot-sidebar-width", width);
    await window.pi.sessionRename(id, title);
  }, { id: chat.id, title: chat.title, width: previousSidebarWidth });
  await page.reload();
  await chatIcon.waitFor();
  await projectIcon.waitFor();

  assert.equal(await chatDrag.getAttribute("draggable"), "true");
  assert.equal(await projectDrag.getAttribute("draggable"), "true");
  let order = await pinnedRows();
  assert.deepEqual([...order].sort(), ["chat", "project"]);
  await chatDrag.evaluate((row) => {
    row.addEventListener("dragstart", () => { row.dataset.testDragStarted = "true"; }, { once: true });
    const observer = new MutationObserver(() => {
      if (row.dataset.sidebarDragging !== "true") return;
      row.dataset.testDragFeedback = "true";
      observer.disconnect();
    });
    observer.observe(row, { attributes: true, attributeFilter: ["data-sidebar-dragging"] });
  });
  const automaticTarget = await projectDrag.boundingBox();
  assert.ok(automaticTarget);
  await chatDrag.dragTo(projectDrag, {
    targetPosition: { x: 18, y: order[0] === "chat" ? automaticTarget.height - 3 : 3 },
  });
  assert.equal(await chatDrag.getAttribute("data-test-drag-started"), "true");
  assert.equal(await chatDrag.getAttribute("data-test-drag-feedback"), "true");
  assert.deepEqual(await pinnedRows(), order);

  await button(pinned, "Sort pinned items").press("Enter");
  await option("Manual order").press("Enter");
  await projectActions(pinned).press("Enter");
  await menu(order[0] === "project" ? "Move down" : "Move up").press("Enter");
  await menu("Unpin project").waitFor({ state: "hidden" });
  assert.deepEqual(await pinnedRows(), order.reverse());

  const target = await chatDrag.boundingBox();
  assert.ok(target);
  order = await pinnedRows();
  await projectDrag.dragTo(chatDrag, {
    targetPosition: { x: 18, y: order[0] === "project" ? target.height - 3 : 3 },
  });
  assert.deepEqual(await pinnedRows(), order.reverse());
  await page.reload();
  await projectButton.waitFor();
  assert.deepEqual(await pinnedRows(), order);
  await button(pinned, "Sort pinned items").press("Enter");
  await option("Last updated").press("Enter");
  await page.evaluate((id) => window.pi.sessionPin(id, false), chat.id);
  await projectRow(pinned).locator(selector).waitFor();

  await button(projectRow(region("Pinned")), "New chat in this project").press("Enter");
  await waitForProjectDraft(page, project);
  await editor(page).and(page.locator(":focus")).waitFor();
  await button(region("Recent"), "New chat without a project").press("Enter");
  await waitForDesktopState(() => page.evaluate(async () => {
    const snapshot = await window.pi.getSnapshot();
    return !snapshot.sessionId && snapshot.draftStandalone;
  }));
  await editor(page).and(page.locator(":focus")).waitFor();

  await openRecentMenu();
  await openSubmenu("Show");
  await menu("Archived chats").press("Enter");
  await page.getByRole("heading", { name: "Archived chats", exact: true }).waitFor();
  const appNavigation = page.getByRole("navigation", { name: "App navigation", exact: true });
  await button(appNavigation, "Chats").press("Enter");
  await openRecentMenu();
  await openSubmenu("Organize sidebar");
  await option("By project").press("Enter");
  await projectActions(pinned).press("Enter");
  await menu("Unpin project").press("Enter");
  await projectRow(projects).locator(selector).click();

  const renamedProject = "Renamed sidebar fixture";
  const renameDialog = page.getByRole("dialog", { name: "Edit project name", exact: true });
  const name = renameDialog.getByRole("textbox", { name: "Name", exact: true });
  await rightClickProject();
  await menu("Edit project name").click();
  await name.and(page.locator(":focus")).waitFor();
  await name.fill(renamedProject);
  await button(renameDialog, "Save").click();
  await renameDialog.waitFor({ state: "hidden" });
  await projectTitle(projects).getByText(renamedProject, { exact: true }).waitFor();
  await page.reload();
  await projectTitle(projects).getByText(renamedProject, { exact: true }).waitFor();
  await projectActions(projects, renamedProject).press("Enter");
  await menu("Edit project name").press("Enter");
  await name.fill("");
  await button(renameDialog, "Save").click();
  await renameDialog.waitFor({ state: "hidden" });
  await projectTitle(projects).getByText(projectName, { exact: true }).waitFor();

  const beforeArchive = (await profile()).sessions.filter(
    (session) => !session.standalone && !session.archived &&
      (session.worktree?.projectDirectory ?? session.workingDirectory) === project,
  );
  const archive = "Archive project chats";
  const archiveDialog = page.getByRole("dialog", { name: archive, exact: true });
  const openArchiveDialog = async () => {
    await projectActions(projects).press("Enter");
    await menu(archive).press("Enter");
    await button(archiveDialog, "Cancel").and(page.locator(":focus")).waitFor();
  };
  await openArchiveDialog();
  await page.keyboard.press("Escape");
  await archiveDialog.waitFor({ state: "hidden" });
  await projectActions(projects).and(page.locator(":focus")).waitFor();
  assert.ok((await profile()).sessions.some(({ id, archived }) => id === chat.id && !archived));
  await openArchiveDialog();
  await button(archiveDialog, archive).click();
  await archiveDialog.waitFor({ state: "hidden" });
  await region("Recent").locator(selector).waitFor({ state: "hidden" });
  const archivedSessions = (await profile()).sessions;
  for (const { id } of beforeArchive) assert.equal(archivedSessions.find((session) => session.id === id)?.archived, true);
  await page.evaluate(async (ids) => {
    for (const id of ids) await window.pi.sessionArchive(id, false);
  }, beforeArchive.map(({ id }) => id));
  await projectRow(projects).locator(selector).waitFor();

  const remove = "Remove project";
  const removeDialog = page.getByRole("dialog", { name: remove, exact: true });
  const openRemoveDialog = async () => {
    await rightClickProject();
    await menu(remove).click();
    await button(removeDialog, "Cancel").and(page.locator(":focus")).waitFor();
  };
  await openRemoveDialog();
  await button(removeDialog, "Cancel").click();
  await removeDialog.waitFor({ state: "hidden" });
  await projectRow(projects).locator(selector).waitFor();
  await openRemoveDialog();
  await button(removeDialog, remove).click();
  await removeDialog.waitFor({ state: "hidden" });
  await projectRow(projects).waitFor({ state: "hidden" });
  await button(page, "Open project…").and(page.locator(":focus")).waitFor();
  await page.reload();
  await region("Recent").locator(selector).click();
  await projectRow(projects).waitFor({ state: "hidden" });
  const savedChat = (await profile()).sessions.find(({ id }) => id === chat.id);
  assert.equal(savedChat?.workingDirectory, project);
  assert.equal((await profile()).sessionId, chat.id);
  assert.ok(existsSync(project));
  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), project);
  await projectRow(projects).locator(selector).click();
  await toggleProjectChats();
  await region("Recent").waitFor({ state: "hidden" });
  await button(page, "Organize sidebar").waitFor();
  assert.equal((await profile()).sessionId, chat.id);
}

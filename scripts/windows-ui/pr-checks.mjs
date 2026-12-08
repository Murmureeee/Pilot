// @env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

const source = `using System;
using System.IO;

public class GitHubFixture {
  public static int Main(string[] args) {
    var directory = AppDomain.CurrentDomain.BaseDirectory;
    if (File.Exists(Path.Combine(directory, "signed-out"))) {
      Console.Error.WriteLine("authentication required");
      return 1;
    }

    if (args.Length > 2 && args[0] == "repo" && args[1] == "view") {
      Console.Write(File.ReadAllText(Path.Combine(directory, "repo.json")));
      return 0;
    }
    if (args.Length > 3 && args[0] == "api" && args[1] == "--hostname") {
      var liveBranch = args[3].Contains("head=fixture%3Alive");
      Console.Write(liveBranch ? File.ReadAllText(Path.Combine(directory, "list.json")) : "[]");
      return 0;
    }
    if (args.Length > 2 && args[0] == "pr" && args[1] == "view" && args[2] == "42") {
      Console.Write(File.ReadAllText(Path.Combine(directory, "pull.json")));
      return 0;
    }
    Console.Error.WriteLine("Unexpected GitHub CLI invocation");
    return 1;
  }
}`;

const repository = "fixture/project";
const pullUrl = "https://github.com/" + repository + "/pull/42";
const checkUrl = "https://github.com/" + repository + "/actions/runs/99";
const remoteHead = "e".repeat(40);

export function createPullRequestCheckFixture(project, directory) {
  const git = (...args) => execFileSync("git", args, {
    cwd: project, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  git("init", "-q", "--initial-branch=live", "--template=");
  git("-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-qm", "PR check fixture");
  git("remote", "add", "origin", "https://github.com/" + repository + ".git");

  mkdirSync(directory);
  const compiler = join(process.env.SystemRoot ?? "C:/Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const code = join(directory, "GitHubFixture.cs");
  const executable = join(directory, "gh.exe");
  writeFileSync(code, source);
  execFileSync(compiler, ["/nologo", "/target:exe", "/out:" + executable, code], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  const write = (name, value) => writeFileSync(join(directory, name), JSON.stringify(value));
  write("repo.json", { nameWithOwner: repository, defaultBranchRef: { name: "main" } });
  write("list.json", [{
    number: 42, head: { ref: "live", sha: remoteHead, repo: { full_name: repository } },
  }]);
  const setConclusion = (conclusion) => write("pull.json", {
    number: 42, title: "Desktop CI fixture", url: pullUrl, state: "OPEN", isDraft: true,
    headRefName: "live", headRefOid: remoteHead, statusCheckRollup: [
      { name: "Lint desktop", workflowName: "CI", status: "COMPLETED", conclusion, detailsUrl: checkUrl },
      { context: "Pending fixture", state: "PENDING" },
      { name: "Running fixture", status: "IN_PROGRESS" },
    ],
  });
  setConclusion("FAILURE");
  const pathKey = Object.keys(process.env).find((name) => name.toLowerCase() === "path") ?? "PATH";
  const gitDirectory = process.env[pathKey]?.split(delimiter).find(
    (entry) => entry && existsSync(join(entry, "git.exe")) && !existsSync(join(entry, "gh.exe")),
  );
  assert.ok(gitDirectory, "Expected a Git directory without the GitHub CLI");
  return { directory, git, gitDirectory, setConclusion };
}

export async function verifyPullRequestChecks(page, app, fixture) {
  await app.evaluate((_electron, directory) => {
    const key = Object.keys(process.env).find((name) => name.toLowerCase() === "path") ?? "PATH";
    process.env[key] = directory + ";" + (process.env[key] ?? "");
  }, fixture.directory);
  await page.evaluate(() => localStorage.setItem("pilot-locale", "en"));
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await page.locator("[data-composer-editor]").waitFor();
  await page.keyboard.press("Control+Shift+d");

  const changes = page.locator("[data-git-changes]");
  const opener = changes.locator("[data-git-pr-checks]");
  const dialog = page.getByRole("dialog", { name: "PR checks", exact: true });
  const inline = changes.getByRole("region", { name: "PR checks", exact: true, includeHidden: true });
  await opener.waitFor();
  assert.equal(await inline.count(), 0);
  await dialog.waitFor({ state: "hidden" });
  await opener.press("Enter");
  await dialog.waitFor();

  const section = dialog.getByRole("region", { name: "PR checks", exact: true });
  const summary = section.getByRole("button", { name: "PR checks", exact: true });
  const pull = section.getByRole("link", { name: "#42 Desktop CI fixture", exact: true });
  const refresh = section.getByRole("button", { name: "Refresh PR checks", exact: true });
  await pull.waitFor();
  assert.equal(await summary.getAttribute("aria-expanded"), "true");
  assert.equal(await pull.getAttribute("href"), pullUrl);
  assert.equal(await pull.getAttribute("target"), "_blank");
  await section.getByText("Draft PR", { exact: false }).waitFor();
  await section.getByText("These checks are for GitHub commit eeeeeeeeeeee. Your local commit is different.", { exact: true }).waitFor();

  const details = section.getByRole("button", { name: "View 3 checks", exact: true });
  assert.equal(await details.getAttribute("aria-expanded"), "true");
  const lint = section.getByRole("listitem").filter({ hasText: "Lint desktop" });
  await lint.getByText("Failed", { exact: false }).waitFor();
  assert.equal(await lint.getByRole("link").getAttribute("href"), checkUrl);
  await section.getByRole("listitem").filter({ hasText: "Pending fixture" }).getByText("Pending", { exact: true }).waitFor();
  await section.getByRole("listitem").filter({ hasText: "Running fixture" }).getByText("Running", { exact: true }).waitFor();

  fixture.setConclusion("SUCCESS");
  await refresh.press("Enter");
  await details.waitFor();
  if ((await details.getAttribute("aria-expanded")) === "false") await details.press("Enter");
  await lint.getByText("Passed", { exact: false }).waitFor();

  fixture.git("switch", "-qc", "other");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await section.getByText("Branch other has no open PR.", { exact: true }).waitFor();
  await pull.waitFor({ state: "hidden" });

  writeFileSync(join(fixture.directory, "signed-out"), "");
  assert.equal(await summary.getAttribute("aria-expanded"), "false");
  await summary.press("Enter");
  await refresh.press("Enter");
  await section.getByRole("alert").filter({ hasText: /gh sign-in|gh login/ }).waitFor();

  await app.evaluate((_electron, gitDirectory) => {
    const key = Object.keys(process.env).find((name) => name.toLowerCase() === "path") ?? "PATH";
    process.env[key] = gitDirectory;
  }, fixture.gitDirectory);
  await refresh.press("Enter");
  await section.getByRole("alert").filter({ hasText: "GitHub CLI was not found." }).waitFor();

  await dialog.getByRole("button", { name: "Close", exact: true }).press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await opener.and(page.locator(":focus")).waitFor();
  assert.equal(await inline.count(), 0);
}

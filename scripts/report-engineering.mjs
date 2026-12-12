// @env node
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";

const [, , mode, status] = process.argv;
const directory = join(process.env.RUNNER_TEMP ?? ".", "pilot-metrics");

function tableRow(cells) {
  const safe = cells.map((cell) => String(cell).replace(/[^\p{L}\p{N} .@/+:_()%-]/gu, "?"));
  return `| ${safe.join(" | ")} |`;
}

function report(name, data, title, columns, rows) {
  const result = {
    schema: 1,
    commit: process.env.GITHUB_SHA,
    run: process.env.GITHUB_RUN_ID,
    measuredAt: new Date().toISOString(),
    node: process.version,
    data,
  };
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name + ".json"), JSON.stringify(result, null, 2) + "\n");
  const summary = [
    `### ${title}`,
    "",
    tableRow(columns),
    tableRow(columns.map(() => "---")),
    ...rows.map(tableRow),
    "",
  ].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  else console.log(summary);
}

function validateMeasurement(value, key = "") {
  if (typeof value === "boolean" || Number.isFinite(value)) return;
  if (typeof value === "string") {
    if (key === "platform" && ["win32", "linux"].includes(value)) return;
    if (key === "arch" && ["x64", "arm64"].includes(value)) return;
    if (
      key === "artifact" &&
      ["electron-vite build", "packaged app", "packaged Windows app"].includes(value)
    )
      return;
    if (key === "version" && /^\d+\.\d+\.\d+$/.test(value)) return;
    throw new Error("Unexpected text in performance measurements");
  }
  assert.ok(value && typeof value === "object", "Missing measurement");
  for (const [field, entry] of Object.entries(value)) {
    assert.ok(/^[a-zA-Z0-9]+$/.test(field), "Invalid measurement field");
    validateMeasurement(entry, field);
  }
}

function performanceName(kind, data) {
  if (kind === "IO") return "session-io";
  if (kind === "WORKSPACE") {
    assert.ok([5000, 50000].includes(data.files));
    return "workspace-" + data.files + (data.runs === 3 ? "" : "-r" + data.runs);
  }
  const { longMessages, sessions, attachmentCount, messageCount, coldRuns, switches } =
    data.fixture;
  const conversation = kind === "CONVERSATION";
  const name = conversation ? "conversations" : kind === "ENDURANCE" ? "endurance" : "desktop";
  const size = conversation ? [longMessages, sessions, attachmentCount] : [messageCount];
  const defaults = conversation ? [1200, 8, 8, 6, 8] : [kind === "ENDURANCE" ? 1200 : 500, 3, 60];
  const settings = [...size, coldRuns, switches];
  assert.ok(settings.every(Number.isSafeInteger), "Invalid performance fixture");
  const suffix = settings.every((n, i) => n === defaults[i]) ? "" : "-" + settings.join("-");
  const profiled = Object.values(data.durations ?? data).some((metric) => metric?.chatRender);
  return name + suffix + (profiled ? "-profile" : "");
}

async function performanceReport() {
  const results = [];
  for await (const line of createInterface({ input: process.stdin })) {
    const match = /^(?:(CONVERSATION|WORKSPACE|ENDURANCE|IO)_)?PERFORMANCE_RESULT (.+)$/.exec(
      stripVTControlCharacters(line).trim(),
    );
    if (match) results.push({ kind: match[1], data: JSON.parse(match[2]) });
  }
  assert.equal(results.length, 1, "Expected exactly one performance result");
  const [{ kind, data }] = results;
  // Attachments may outlive CI logs. Only aggregate measurements and build identifiers belong here.
  validateMeasurement(data);
  const name = performanceName(kind, data);
  const rows = Object.entries(data.durations ?? data)
    .filter(([, metric]) => metric && typeof metric === "object" && "medianMs" in metric)
    .map(([key, { count, medianMs, p95Ms }]) => {
      assert.ok(
        Number.isSafeInteger(count) &&
          count > 0 &&
          Number.isFinite(medianMs) &&
          medianMs >= 0 &&
          Number.isFinite(p95Ms) &&
          p95Ms >= medianMs,
      );
      return [key, count, medianMs, p95Ms];
    });
  assert.ok(rows.length > 0, "Missing duration measurements");
  report(name, data, name, ["Measurement", "Samples", "Median (ms)", "p95 (ms)"], rows);
}

function licensesReport(input) {
  const licenses = Object.entries(input).map(([license, packages]) => {
    const dependencies = packages.map(({ name, versions }) => {
      assert.ok(name && Array.isArray(versions) && versions.length);
      return { name, versions };
    });
    return { license, dependencies };
  });
  assert.ok(licenses.length > 0, "Missing production licenses");
  const rows = licenses.map(({ license, dependencies }) => [license, dependencies.length]);
  report("licenses", licenses, "Production licenses", ["Declared license", "Packages"], rows);
}

function outdatedReport(input) {
  assert.ok(input && typeof input === "object" && !Array.isArray(input));
  const packages = Object.entries(input).map(([name, details]) => {
    const { current, wanted, latest, isDeprecated, dependencyType } = details;
    assert.ok(current && wanted && /^\d+\.\d+\.\d+/.test(latest), `Invalid version data: ${name}`);
    return { name, current, wanted, latest, isDeprecated, dependencyType };
  });
  assert.ok(status === "0" || (status === "1" && packages.length > 0), "pnpm outdated failed");
  const rows = packages.map(({ name, current, latest, dependencyType }) => [
    name,
    dependencyType,
    current,
    latest,
  ]);
  report(
    "outdated",
    packages,
    `Updates (${rows.length})`,
    ["Package", "Scope", "Current", "Latest"],
    rows,
  );
}

function releasesReport(input) {
  const releases = input
    .filter((item) => !item.draft && !item.prerelease && /^v\d+\.\d+\.\d+$/.test(item.tag_name))
    .sort((left, right) => left.published_at.localeCompare(right.published_at));
  const sizes = [];
  const latest = new Map();
  for (const { tag_name: tag, assets } of releases) {
    const prefix = `pilot-${tag.slice(1)}-`;
    for (const { name, size } of assets) {
      if (!name.startsWith(prefix) || !/\.(?:exe|AppImage|deb|rpm|dmg|zip)$/.test(name)) continue;
      assert.ok(Number.isSafeInteger(size) && size > 0, `Invalid package size: ${name}`);
      const variant = name.slice(prefix.length);
      const previous = latest.get(variant);
      const entry = { tag, variant, bytes: size, previousTag: previous?.tag };
      if (previous) entry.deltaBytes = size - previous.bytes;
      latest.set(variant, entry);
      sizes.push(entry);
    }
  }
  assert.ok(sizes.length, "Missing published packages");
  const mib = (bytes) => (bytes / 1024 ** 2).toFixed(2);
  const rows = [...latest.values()].map(({ variant, tag, bytes, previousTag, deltaBytes }) => [
    variant,
    tag,
    mib(bytes),
    previousTag ?? "-",
    deltaBytes ?? "-",
  ]);
  report(
    "releases",
    sizes,
    "Published packages",
    ["Variant", "Latest", "MiB", "Previous", "Change (bytes)"],
    rows,
  );
}

if (mode === "performance") {
  await performanceReport();
} else {
  const input = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
  if (mode === "licenses") licensesReport(input);
  else if (mode === "outdated") outdatedReport(input);
  else if (mode === "releases") releasesReport(input);
  else throw new Error("Expected performance, licenses, outdated or releases");
}

// @env node
import { createHash } from "node:crypto";

import {
  MCP_REGISTRY_SERVERS_URL,
  type McpRegistryConnection,
  type McpRegistryEntry,
  type McpRegistryField,
  type McpRegistryPage,
  type McpRegistrySource,
} from "../../shared/discovery";
import { object } from "../external-import/sources";
import type { ConfigObject } from "../external-import/types";
import type { Settings } from "../settings/types";
import {
  REGISTRY_INVALID,
  REGISTRY_INVALID_SOURCE,
  REGISTRY_MAX_BYTES,
  REGISTRY_METADATA,
  REGISTRY_PAGE_SIZE,
  REGISTRY_SOURCE_LIMIT,
  REGISTRY_SOURCE_LIST_FULL,
  REGISTRY_SOURCE_MISSING,
  REGISTRY_TIMEOUT,
  REGISTRY_UNAVAILABLE,
} from "./constants";

const variablePattern = /\{([-\w.]+)\}/g;
const envName = /^[A-Za-z_][A-Za-z0-9_]*$/;
const headerName = /^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/;
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const packageVersion = /^[0-9][\w.+!-]*$/;
const inputFormats = new Set(["string", "number", "boolean", "filepath"]);
const invalidValue = /[\r\n\0]/;

function registryAddress(input: string): URL | undefined {
  const address = URL.parse(input);
  if (
    !address ||
    !["http:", "https:"].includes(address.protocol) ||
    address.username ||
    address.password ||
    address.search ||
    address.hash ||
    !address.pathname.endsWith("/servers")
  )
    return;
  return address;
}

export function listMcpRegistrySources(settings: Settings): McpRegistrySource[] {
  const sources = new Map<string, McpRegistrySource>([
    [
      MCP_REGISTRY_SERVERS_URL,
      { location: MCP_REGISTRY_SERVERS_URL, name: "官方 MCP Registry", builtIn: true },
    ],
  ]);
  for (const input of settings.mcpRegistrySources ?? []) {
    const address = registryAddress(input);
    if (address && !sources.has(address.href)) {
      sources.set(address.href, {
        location: address.href,
        name: address.host + address.pathname,
      });
    }
  }
  return [...sources.values()];
}

export function mcpRegistrySearchAddress(settings: Settings, input?: string): string | undefined {
  if (input === undefined) return;
  const location = registryAddress(input)?.href;
  if (!location || !listMcpRegistrySources(settings).some((source) => source.location === location))
    throw new Error(REGISTRY_SOURCE_MISSING);
  return location;
}

export function addMcpRegistrySource(settings: Settings, input: string): Settings {
  const address = registryAddress(input);
  if (!address) throw new Error(REGISTRY_INVALID_SOURCE);
  const sources = listMcpRegistrySources(settings);
  if (sources.some((source) => source.location === address.href)) return settings;
  const custom = sources.filter((source) => !source.builtIn).map((source) => source.location);
  if (custom.length >= REGISTRY_SOURCE_LIMIT) throw new Error(REGISTRY_SOURCE_LIST_FULL);
  return { ...settings, mcpRegistrySources: [...custom, address.href] };
}

export function removeMcpRegistrySource(settings: Settings, input: string): Settings {
  const location = registryAddress(input)?.href;
  const current = settings.mcpRegistrySources;
  if (!current || !location || location === MCP_REGISTRY_SERVERS_URL) return settings;
  const next = current.filter((source) => registryAddress(source)?.href !== location);
  return next.length === current.length ? settings : { ...settings, mcpRegistrySources: next };
}

function records(value: unknown): ConfigObject[] {
  return Array.isArray(value) ? value.map(object) : [];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function valueOf(input: ConfigObject): string | undefined {
  return text(input.value) ?? text(input.default);
}

function usesSecret(template: string, variables: ConfigObject): boolean {
  for (const [, name] of template.matchAll(/\{([^{}]+)\}/g)) {
    if (object(variables[name]).isSecret === true) return true;
  }
  return false;
}

function fill(template: string, variables: ConfigObject): string {
  return template.replace(variablePattern, (placeholder, name: string) => {
    const variable = object(variables[name]);
    return variable.isSecret === true ? placeholder : (valueOf(variable) ?? placeholder);
  });
}

function keyValues(
  value: unknown,
  pattern: RegExp,
  caseInsensitive = false,
): Pick<McpRegistryConnection, "fields" | "values" | "required"> {
  const fields = new Map<string, McpRegistryField>();
  for (const input of records(value)) {
    const name = text(input.name);
    if (!name || !pattern.test(name)) continue;
    const key = caseInsensitive ? name.toLowerCase() : name;
    const previous = fields.get(key);
    const template = valueOf(input);
    const variables = object(input.variables);
    const secret = Boolean(
      previous?.secret || input.isSecret === true || (template && usesSecret(template, variables)),
    );
    const field: McpRegistryField = {
      name: previous?.name ?? name,
      required: input.isRequired === true || previous?.required === true,
      secret,
    };
    const description = text(input.description) ?? previous?.description;
    if (description) field.description = description;
    const format = text(input.format);
    if (format && inputFormats.has(format)) field.format = format;
    if (!secret) {
      const initial = template && fill(template, variables);
      if (initial && !invalidValue.test(initial)) field.defaultValue = initial;
      if (Array.isArray(input.choices)) {
        const choices = input.choices.filter(
          (choice): choice is string =>
            typeof choice === "string" && choice !== "" && !invalidValue.test(choice),
        );
        if (choices.length) field.choices = [...new Set(choices)];
      }
    }
    fields.set(key, field);
  }
  const ordered = [...fields.values()];
  return {
    fields: ordered,
    values: ordered.map(({ name, defaultValue }) => [name, defaultValue ?? ""]),
    required: ordered.filter(({ required }) => required).map(({ name }) => name),
  };
}

function argumentsOf(value: unknown): { args: string[]; usesSecret: boolean } {
  const args: string[] = [];
  let secret = false;
  for (const [index, input] of records(value).entries()) {
    if (input.type !== "named" && input.type !== "positional") continue;
    const name = text(input.name);
    if (input.type === "named" && (!name || !/^--?[\w-]+$/.test(name))) continue;
    const initial = valueOf(input);
    if (!initial && input.isRequired !== true) continue;
    const variables = object(input.variables);
    if (input.isSecret === true || (initial && usesSecret(initial, variables))) {
      secret = true;
      continue;
    }
    const hint = text(input.valueHint) ?? name?.replace(/^-+/, "") ?? "argument-" + (index + 1);
    const argument = initial ? fill(initial, variables) : "{" + hint.replace(/[^\w.-]/g, "-") + "}";
    if (invalidValue.test(argument)) continue;
    if (input.type === "named" && name) args.push(name);
    args.push(argument);
  }
  return { args, usesSecret: secret };
}

function httpConnection(remote: ConfigObject): Omit<McpRegistryConnection, "key"> | undefined {
  const template = text(remote.url);
  if (remote.type !== "streamable-http" || !template || invalidValue.test(template)) return;
  const variables = object(remote.variables);
  if (usesSecret(template, variables)) {
    return {
      transport: { type: "http", url: "" },
      unavailableReason: "secret-transport",
      ...keyValues(remote.headers, headerName, true),
    };
  }
  const url = fill(template, variables);
  if (invalidValue.test(url)) return;
  const endpoint = URL.parse(url.replace(variablePattern, "value"));
  if (
    !endpoint ||
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password
  )
    return;
  return { transport: { type: "http", url }, ...keyValues(remote.headers, headerName, true) };
}

function packageConnection(item: ConfigObject): Omit<McpRegistryConnection, "key"> | undefined {
  if (
    !["npm", "pypi"].includes(String(item.registryType)) ||
    object(item.transport).type !== "stdio" ||
    item.fileSha256
  )
    return;
  const npm = item.registryType === "npm";
  const command = npm ? "npx" : "uvx";
  const baseUrl = npm ? "https://registry.npmjs.org" : "https://pypi.org";
  if (
    (item.runtimeHint && item.runtimeHint !== command) ||
    (item.registryBaseUrl &&
      String(item.registryBaseUrl).replace(/\/(?:simple\/?)?$/, "") !== baseUrl)
  )
    return;
  const identifier = text(item.identifier);
  const version = text(item.version);
  if (
    !identifier ||
    !packageName.test(identifier) ||
    (!npm && identifier.includes("/")) ||
    !version ||
    !packageVersion.test(version)
  )
    return;
  const runtime = argumentsOf(item.runtimeArguments);
  const packageArguments = argumentsOf(item.packageArguments);
  const target = identifier + (npm ? "@" : "==") + version;
  if (npm && !runtime.args.some((arg) => arg === "-y" || arg === "--yes"))
    runtime.args.unshift("--yes");
  const args = [...runtime.args, target, ...packageArguments.args];
  return {
    transport: { type: "stdio", command, args },
    ...(runtime.usesSecret || packageArguments.usesSecret
      ? { unavailableReason: "secret-transport" }
      : {}),
    ...keyValues(item.environmentVariables, envName),
  };
}

function sourceUrl(value: unknown): string | undefined {
  const source = text(value);
  const url = source && URL.parse(source);
  return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
    ? url.href
    : undefined;
}

function registryPage(raw: unknown, location: string): McpRegistryPage {
  const result = object(raw);
  if (!Array.isArray(result.servers)) throw new Error(REGISTRY_INVALID);
  const entries: McpRegistryEntry[] = [];
  for (const row of records(result.servers)) {
    const metadata = object(object(row["_meta"])[REGISTRY_METADATA]);
    if (metadata.status === "deleted" || metadata.status === "deprecated") continue;
    const server = object(row.server);
    const id = text(server.name);
    const version = text(server.version);
    if (!id || !version) continue;
    const namespace = id.split("/")[0];
    const publisher = namespace.replace(/^io\.github\./i, "");
    const connections = [
      ...records(server.remotes).flatMap((remote) => httpConnection(remote) ?? []),
      ...records(server.packages).flatMap((item) => packageConnection(item) ?? []),
    ].map((connection, index) => {
      const identity = [location, id, connection.transport];
      // Sanitized connections can have identical transports without being the same option.
      if (connection.unavailableReason) identity.push(String(index));
      return {
        ...connection,
        key: createHash("sha256").update(JSON.stringify(identity)).digest("hex"),
      };
    });
    entries.push({
      id,
      name: text(server.title) ?? id,
      description: text(server.description) ?? "",
      publisher,
      version,
      repository: sourceUrl(object(server.repository).url) ?? sourceUrl(server.websiteUrl),
      connections,
    });
  }
  return { entries, cursor: text(object(result.metadata).nextCursor) };
}

async function readResponse(response: Response): Promise<unknown> {
  if (!response.body) throw new Error(REGISTRY_INVALID);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let result = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > REGISTRY_MAX_BYTES) {
        await reader.cancel();
        throw new Error(REGISTRY_INVALID);
      }
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(result + decoder.decode()) as unknown;
  } catch (cause) {
    throw new Error(REGISTRY_INVALID, { cause });
  }
}

export async function searchMcpRegistry(
  query: string,
  cursor: string | undefined,
  request: typeof fetch,
  location = MCP_REGISTRY_SERVERS_URL,
): Promise<McpRegistryPage> {
  const url = new URL(location);
  url.searchParams.set("version", "latest");
  url.searchParams.set("limit", String(REGISTRY_PAGE_SIZE));
  if (query) url.searchParams.set("search", query);
  if (cursor) url.searchParams.set("cursor", cursor);
  try {
    const response = await request(url, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(REGISTRY_TIMEOUT),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(REGISTRY_UNAVAILABLE);
    }
    return registryPage(await readResponse(response), location);
  } catch (cause) {
    if (cause instanceof Error && cause.message === REGISTRY_INVALID) throw cause;
    throw new Error(REGISTRY_UNAVAILABLE, { cause });
  }
}

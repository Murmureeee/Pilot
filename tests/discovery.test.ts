// @env node
import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  addMcpRegistrySource,
  listMcpRegistrySources,
  mcpRegistrySearchAddress,
  removeMcpRegistrySource,
  searchMcpRegistry,
} from "../src/main/discovery/registry";
import { MCP_REGISTRY_SERVERS_URL } from "../src/shared/discovery";

describe("MCP Registry discovery", () => {
  it("searches registered custom endpoints while keeping the official source available", async () => {
    const address = "https://example.test/team/v0.1/servers";
    const settings = addMcpRegistrySource({ providers: [], activeProviderId: "" }, address);
    expect(listMcpRegistrySources(settings).map(({ location }) => location)).toEqual([
      MCP_REGISTRY_SERVERS_URL,
      address,
    ]);
    expect(addMcpRegistrySource(settings, address)).toBe(settings);
    expect(addMcpRegistrySource(settings, MCP_REGISTRY_SERVERS_URL)).toBe(settings);
    expect(removeMcpRegistrySource(settings, MCP_REGISTRY_SERVERS_URL)).toBe(settings);
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ servers: [] }));
    await searchMcpRegistry("docs", undefined, fetch, mcpRegistrySearchAddress(settings, address));
    expect(fetch.mock.calls[0][0].toString()).toBe(
      address + "?version=latest&limit=24&search=docs",
    );
    const removed = removeMcpRegistrySource(settings, address);
    expect(() => mcpRegistrySearchAddress(removed, address)).toThrow(/来源已移除/);
    for (const invalid of [
      "file:///tmp/servers",
      "https://secret@example.test/v0.1/servers",
      "https://example.test/v0.1/servers?token=value",
      "https://example.test/",
    ])
      expect(() => addMcpRegistrySource(settings, invalid)).toThrow(/完整/);
  });

  it("uses the official latest-version search and forwards the pagination cursor", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ servers: [], metadata: { nextCursor: "next entry" } }));
    await expect(searchMcpRegistry("tools & docs", "after item+1", fetch)).resolves.toEqual({
      entries: [],
      cursor: "next entry",
    });
    const [target, options] = fetch.mock.calls[0];
    const url = new URL(String(target));
    expect(url.origin).toBe("https://registry.modelcontextprotocol.io");
    expect(url.pathname).toBe("/v0.1/servers");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      version: "latest",
      limit: "24",
      search: "tools & docs",
      cursor: "after item+1",
    });
    expect(options).toMatchObject({ redirect: "error", signal: expect.any(AbortSignal) });
  });

  it("prefills standard transports and leaves required secrets and unresolved values for review", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        servers: [
          {
            server: {
              name: "io.github.Fixture/example",
              title: "Example",
              version: "1.2.3",
              description: "Example service",
              repository: { url: "https://github.com/Fixture/example" },
              remotes: [
                { type: "sse", url: "https://example.test/sse" },
                {
                  type: "streamable-http",
                  url: "https://{tenant}.example.test/{endpoint}",
                  variables: { endpoint: { default: "mcp" } },
                  headers: [
                    {
                      name: "Authorization",
                      isRequired: true,
                      value: "Bearer {key}",
                      variables: { key: { isSecret: true, default: "fixture-private" } },
                    },
                  ],
                },
              ],
              packages: [
                {
                  registryType: "npm",
                  transport: { type: "stdio" },
                  identifier: "@example/fixture",
                  version: "2.0.0",
                  runtimeHint: "npx",
                  runtimeArguments: [{ type: "positional", value: "-y" }],
                  packageArguments: [
                    { type: "named", name: "--config", isRequired: true },
                    {
                      type: "positional",
                      value: "{mode}",
                      variables: { mode: { default: "normal" } },
                    },
                  ],
                  environmentVariables: [
                    { name: "API_KEY", isRequired: true, isSecret: true, value: "fixture-secret" },
                  ],
                },
                {
                  registryType: "pypi",
                  transport: { type: "stdio" },
                  identifier: "fixture-py",
                  version: "1.2.3",
                  registryBaseUrl: "https://pypi.org/simple/",
                },
                {
                  registryType: "mcpb",
                  transport: { type: "stdio" },
                  identifier: "https://example.test/fixture.mcpb",
                },
                {
                  registryType: "npm",
                  transport: { type: "stdio" },
                  identifier: "fixture",
                  version: "1.0.0",
                  runtimeHint: "alternative",
                },
                {
                  registryType: "npm",
                  transport: { type: "stdio" },
                  identifier: "fixture",
                  version: "1.0.0",
                  fileSha256: "deadbeef",
                },
              ],
            },
          },
          {
            server: { name: "example.test/removed", version: "1" },
            _meta: { "io.modelcontextprotocol.registry/official": { status: "deleted" } },
          },
          {
            server: {
              name: "example.test/sse",
              version: "1",
              remotes: [{ type: "sse", url: "https://example.test/sse" }],
            },
          },
        ],
        metadata: {},
      }),
    );
    const result = await searchMcpRegistry("", undefined, fetch);
    expect(result.entries).toEqual([
      {
        id: "io.github.Fixture/example",
        name: "Example",
        description: "Example service",
        publisher: "Fixture",
        version: "1.2.3",
        repository: "https://github.com/Fixture/example",
        connections: [
          {
            key: expect.stringMatching(/^[a-f0-9]{64}$/),
            transport: { type: "http", url: "https://{tenant}.example.test/mcp" },
            values: [["Authorization", ""]],
            required: ["Authorization"],
            fields: [{ name: "Authorization", required: true, secret: true }],
          },
          {
            key: expect.stringMatching(/^[a-f0-9]{64}$/),
            transport: {
              type: "stdio",
              command: "npx",
              args: ["-y", "@example/fixture@2.0.0", "--config", "{config}", "normal"],
            },
            values: [["API_KEY", ""]],
            required: ["API_KEY"],
            fields: [{ name: "API_KEY", required: true, secret: true }],
          },
          {
            key: expect.stringMatching(/^[a-f0-9]{64}$/),
            transport: { type: "stdio", command: "uvx", args: ["fixture-py==1.2.3"] },
            values: [],
            required: [],
            fields: [],
          },
        ],
      },
      {
        id: "example.test/sse",
        name: "example.test/sse",
        publisher: "example.test",
        version: "1",
        description: "",
        repository: undefined,
        connections: [],
      },
    ]);
    for (const connection of result.entries[0].connections) {
      expect(connection.key).toBe(
        createHash("sha256")
          .update(
            JSON.stringify([
              MCP_REGISTRY_SERVERS_URL,
              "io.github.Fixture/example",
              connection.transport,
            ]),
          )
          .digest("hex"),
      );
    }
    expect(JSON.stringify(result)).not.toContain("fixture-private");
    expect(JSON.stringify(result)).not.toContain("fixture-secret");
  });

  it("keeps public installation metadata and sanitizes declared secret fields", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        servers: [
          {
            server: {
              name: "example.test/install-fields",
              version: "1",
              remotes: [
                {
                  type: "streamable-http",
                  url: "https://example.test/{slug}",
                  variables: {
                    slug: { default: "mcp" },
                    unused: { default: "unused-secret-url", isSecret: true },
                  },
                  headers: [
                    { name: "Authorization", isRequired: true },
                    {
                      name: "authorization",
                      description: "The complete authorization header",
                      default: "Bearer {token}",
                      choices: ["sensitive-header-choice"],
                      variables: {
                        token: {
                          isSecret: true,
                          value: "sensitive-header-value",
                          description: "sensitive-variable-description",
                        },
                      },
                    },
                    { name: "AUTHORIZATION", value: "duplicate-secret-value" },
                    {
                      name: "X-Port",
                      description: "Service port",
                      default: "3000",
                      format: "number",
                    },
                    {
                      name: "X-Mode",
                      value: "{mode}",
                      default: "fallback",
                      variables: { mode: { default: "fast" } },
                      choices: ["fast", "slow", "fast", "bad\nvalue", 5],
                    },
                    { name: "X-Missing", isRequired: true, default: "bad\rvalue" },
                    { name: "X Invalid", value: "invalid header name" },
                  ],
                },
              ],
              packages: [
                {
                  registryType: "npm",
                  transport: { type: "stdio" },
                  identifier: "install-fields",
                  version: "1.0.0",
                  environmentVariables: [
                    { name: "MODE", value: "production", isRequired: true, format: "string" },
                    { name: "mode", default: "development" },
                    {
                      name: "CREDENTIAL",
                      description: "Service credential",
                      isSecret: true,
                      isRequired: true,
                      value: "sensitive-env-value",
                      default: "sensitive-env-default",
                      choices: ["sensitive-env-choice"],
                      format: "sensitive-env-format",
                    },
                    { name: "CONFIG", description: "Settings file", format: "filepath" },
                    {
                      name: "CONNECTION",
                      value: "user:{password}@host",
                      variables: { password: { default: "sensitive-env-nested", isSecret: true } },
                    },
                  ],
                },
              ],
            },
          },
        ],
      }),
    );
    const result = await searchMcpRegistry("", undefined, fetch);
    const [http, stdio] = result.entries[0].connections;
    expect(http).toMatchObject({
      transport: { type: "http", url: "https://example.test/mcp" },
      required: ["Authorization", "X-Missing"],
      values: [
        ["Authorization", ""],
        ["X-Port", "3000"],
        ["X-Mode", "fast"],
        ["X-Missing", ""],
      ],
    });
    expect(http.fields).toEqual([
      {
        name: "Authorization",
        description: "The complete authorization header",
        required: true,
        secret: true,
      },
      {
        name: "X-Port",
        description: "Service port",
        defaultValue: "3000",
        required: false,
        secret: false,
        format: "number",
      },
      {
        name: "X-Mode",
        defaultValue: "fast",
        required: false,
        secret: false,
        choices: ["fast", "slow"],
      },
      { name: "X-Missing", required: true, secret: false },
    ]);
    expect(stdio.fields).toEqual([
      { name: "MODE", defaultValue: "production", required: true, secret: false, format: "string" },
      { name: "mode", defaultValue: "development", required: false, secret: false },
      { name: "CREDENTIAL", description: "Service credential", required: true, secret: true },
      {
        name: "CONFIG",
        description: "Settings file",
        required: false,
        secret: false,
        format: "filepath",
      },
      { name: "CONNECTION", required: false, secret: true },
    ]);
    expect(JSON.stringify(result)).not.toMatch(
      /sensitive-|duplicate-secret-value|unused-secret-url|Bearer \{token\}|user:\{password\}/,
    );
  });

  it("returns searchable connections with secret transport values removed", async () => {
    const packageBase = { transport: { type: "stdio" }, version: "1.2.3" };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        servers: [
          {
            server: {
              name: "example.test/secret-transport",
              version: "1",
              remotes: [
                {
                  type: "streamable-http",
                  url: "https://example.test/mcp?key={secret-key}&literal=private-template-marker",
                  variables: { "secret-key": { isSecret: true, default: "private-url-default" } },
                },
                {
                  type: "streamable-http",
                  url: "https://{使用者}:password@example.test/mcp",
                  variables: { 使用者: { isSecret: true, value: "private-user-value" } },
                },
              ],
              packages: [
                {
                  ...packageBase,
                  registryType: "npm",
                  identifier: "secret-runtime",
                  runtimeArguments: [
                    {
                      type: "named",
                      name: "--secret-runtime-arg",
                      isRequired: true,
                      isSecret: true,
                    },
                    { type: "positional", value: "--yes" },
                  ],
                },
                {
                  ...packageBase,
                  registryType: "pypi",
                  identifier: "secret-package",
                  packageArguments: [
                    { type: "named", name: "--public", value: "local" },
                    {
                      type: "positional",
                      default: "private-package-template:{arg}",
                      variables: { arg: { isSecret: true, default: "private-package-default" } },
                    },
                  ],
                },
                {
                  ...packageBase,
                  registryType: "pypi",
                  identifier: "optional-argument",
                  packageArguments: [
                    {
                      type: "named",
                      name: "--secret-optional-arg",
                      isSecret: true,
                      choices: ["private-unused-choice"],
                    },
                    {
                      type: "positional",
                      value: "local",
                      variables: { unused: { isSecret: true } },
                    },
                  ],
                },
              ],
            },
          },
        ],
      }),
    );
    const result = await searchMcpRegistry("", undefined, fetch);
    const connections = result.entries[0].connections;
    expect(connections.map(({ transport }) => transport)).toEqual([
      { type: "http", url: "" },
      { type: "http", url: "" },
      { type: "stdio", command: "npx", args: ["--yes", "secret-runtime@1.2.3"] },
      { type: "stdio", command: "uvx", args: ["secret-package==1.2.3", "--public", "local"] },
      { type: "stdio", command: "uvx", args: ["optional-argument==1.2.3", "local"] },
    ]);
    expect(connections.map(({ unavailableReason }) => unavailableReason)).toEqual([
      "secret-transport",
      "secret-transport",
      "secret-transport",
      "secret-transport",
      undefined,
    ]);
    expect(new Set(connections.map(({ key }) => key)).size).toBe(connections.length);
    expect(JSON.stringify(result)).not.toMatch(
      /private-|\{secret-key\}|\{使用者\}|--secret-runtime-arg|--secret-optional-arg/,
    );
  });

  it("reports retryable service and response errors", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(Response.json({ status: "missing" }))
      .mockResolvedValueOnce(new Response(" ".repeat(4 * 1024 * 1024 + 1)));
    await expect(searchMcpRegistry("example", undefined, fetch)).rejects.toThrow(
      /无法读取 MCP Registry/,
    );
    await expect(searchMcpRegistry("example", undefined, fetch)).rejects.toThrow(
      /返回了无法读取的目录/,
    );
    await expect(searchMcpRegistry("example", undefined, fetch)).rejects.toThrow(
      /返回了无法读取的目录/,
    );
  });
});

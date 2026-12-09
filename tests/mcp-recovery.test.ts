// @env node
import { once } from "node:events";
import { createServer } from "node:http";

import { expect, it, vi } from "vitest";

import { McpManager } from "../src/main/agent-host/mcp";
import { createMcpToolHttpRequest } from "../src/main/agent-host/mcp/http";
import type { McpUnknownCallStore } from "../src/main/agent-host/mcp/types";
import type { McpServerConfig, Settings } from "../src/main/settings/types";
import type { McpTaskRecovery } from "../src/shared/task-notifications";

const transport = { type: "http", url: "http://localhost:41391/mcp" } as const;
const config = {
  id: "test-server",
  name: "Test server",
  enabled: true,
  policy: "inherit",
  transport,
} satisfies McpServerConfig;
const project = {
  ...config,
  id: "project:fixture",
  project: {
    directory: "/project",
    file: ".mcp.json",
    connection: { source: "claude-code", transport },
  },
} satisfies McpServerConfig;
const empty: Settings = { providers: [], activeProviderId: "" };

function fixtureRequest(
  call: () => unknown,
  initialize?: () => number | undefined | Promise<number | undefined>,
) {
  const requests = vi.fn<(method: string) => void>();
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== "POST") return new Response(null, { status: 405 });
    const { method, id } = JSON.parse(String(init.body)) as { method: string; id?: number };
    requests(method);
    const reply = (result: unknown): Response => Response.json({ jsonrpc: "2.0", id, result });
    switch (method) {
      case "initialize": {
        const error = await initialize?.();
        if (error) return new Response("private server error", { status: error });
        return reply({
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "test", version: "1" },
        });
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return new Response(null, { status: 202 });
      case "tools/list":
        return reply({ tools: [{ name: "save", inputSchema: { type: "object" } }] });
      case "tools/call": {
        const result = call();
        if (result instanceof Response) return result;
        if (result === "rpc-error")
          return Response.json({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: "private JSON-RPC detail" },
          });
        return reply({ content: [{ type: "text", text: String(result) }] });
      }
      default:
        throw new Error("Unexpected fixture request");
    }
  });
  return { request, requests };
}

it("does not redispatch uncertain results until the matching call is explicitly confirmed", async () => {
  const keys = new Set<string>();
  const unknown: McpUnknownCallStore = {
    has: (key) => keys.has(key),
    mark: (key) => {
      keys.add(key);
    },
    clear: (key) => {
      keys.delete(key);
    },
  };
  let attempt = 0;
  const { request, requests } = fixtureRequest(() => {
    expect([...keys]).toMatchObject([expect.stringMatching(/^[a-f0-9]{64}$/)]);
    attempt++;
    if (attempt === 1) throw new TypeError("private transport failure");
    return attempt === 2 ? "rpc-error" : "saved";
  });
  const manager = new McpManager(() => ({ ...empty, mcpServers: [config] }), "test", request);
  const signal = new AbortController().signal;
  const report = vi.fn<(recovery: McpTaskRecovery) => void>();
  const first = manager.openToolSession("/worktree-a", [], "session-a", unknown, report);
  try {
    const [tool] = await first.tools(signal);
    await expect(tool.execute("first", { secret: "private argument" }, signal)).rejects.toThrow(
      "结果未知",
    );
    expect(first.policyOf(tool.name)?.retryUnknown).toBe(true);
    const [recoveryId] = keys;
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: "mcp",
      reason: "unknown",
      serverId: config.id,
      scope: "global",
      recoveryId,
    });
    expect(first.policyOf(tool.name)?.recoveryId).toBe(recoveryId);
    await expect(tool.execute("unauthorized", {}, signal)).rejects.toThrow("结果未知");
    expect(attempt).toBe(1);
    await first.close();

    const second = manager.openToolSession("/worktree-a", [], "session-a", unknown);
    const other = manager.openToolSession("/worktree-b", [], "session-a", unknown);
    const [retry] = await second.tools(signal);
    const [independent] = await other.tools(signal);
    expect(second.policyOf(retry.name)?.retryUnknown).toBe(true);
    expect(second.policyOf(retry.name)?.recoveryId).toBe(recoveryId);
    expect(other.policyOf(independent.name)?.retryUnknown).toBeUndefined();
    expect(other.policyOf(independent.name)?.recoveryId).toBeUndefined();
    second.approveRetry?.(retry.name, "authorized");
    await expect(retry.execute("different-id", {}, signal)).rejects.toThrow("结果未知");
    await expect(retry.execute("authorized", {}, signal)).rejects.toThrow("MCP 工具执行失败。");
    expect(attempt).toBe(2);
    expect(keys.size).toBe(0);
    expect(second.policyOf(retry.name)?.retryUnknown).toBeUndefined();
    await expect(retry.execute("new-call", {}, signal)).resolves.toMatchObject({
      content: [{ type: "text", text: "saved" }],
    });
    expect(attempt).toBe(3);
    expect(requests.mock.calls.filter(([method]) => method === "tools/call")).toHaveLength(3);
  } finally {
    await manager.close();
  }
});

it("renegotiates only before a subsequent confirmed call and reports passive project scope", async () => {
  let attempt = 0;
  const { request, requests } = fixtureRequest(() => {
    if (++attempt === 1) throw new Error("private transport failure");
    return "saved";
  });
  const manager = new McpManager(() => empty, "test", request);
  const signal = new AbortController().signal;
  try {
    expect(manager.projectStatus("/worktree-a", [project])).toEqual([
      { id: project.id, status: "idle" },
    ]);
    expect(requests).not.toHaveBeenCalled();
    const session = manager.openToolSession("/worktree-a", [project], "same-session");
    const [tool] = await session.tools(signal);
    await expect(tool.execute("first", {}, signal)).rejects.toThrow("结果未知");
    expect(manager.projectStatus("/worktree-a", [project])).toMatchObject([
      { id: project.id, status: "error", failure: "transport" },
    ]);
    expect(manager.projectStatus("/worktree-b", [project])).toMatchObject([
      { id: project.id, status: "idle" },
    ]);
    expect(requests.mock.calls.filter(([method]) => method === "initialize")).toHaveLength(1);
    session.approveRetry?.(tool.name, "authorized");
    await expect(tool.execute("authorized", {}, signal)).resolves.toMatchObject({
      content: [{ type: "text", text: "saved" }],
    });
    expect(requests.mock.calls.filter(([method]) => method === "initialize")).toHaveLength(2);
    expect(requests.mock.calls.filter(([method]) => method === "tools/call")).toHaveLength(2);
    await expect(manager.reconnectProject("/worktree-b", project)).resolves.toEqual({
      id: project.id,
      status: "connected",
    });
    expect(attempt).toBe(2);
  } finally {
    await manager.close();
  }
});

it("keeps cancellation before dispatch separate from an interrupted remote call", async () => {
  const cancelled = new AbortController();
  cancelled.abort(new Error("Cancelled before dispatch"));
  const inFlight = new AbortController();
  const mark = vi.fn<(key: string) => void>();
  const clear = vi.fn<(key: string) => void>();
  const { request, requests } = fixtureRequest(() => {
    inFlight.abort();
    return "late reply";
  });
  const manager = new McpManager(() => empty, "test", request);
  try {
    const session = manager.openToolSession("/worktree-a", [project], "session", {
      has: () => mark.mock.calls.length > clear.mock.calls.length,
      mark,
      clear,
    });
    const [tool] = await session.tools(new AbortController().signal);
    await expect(tool.execute("pre-cancelled", {}, cancelled.signal)).rejects.toThrow(
      "Cancelled before dispatch",
    );
    expect(mark).not.toHaveBeenCalled();
    expect(requests.mock.calls.filter(([method]) => method === "tools/call")).toHaveLength(0);
    await expect(tool.execute("interrupted", {}, inFlight.signal)).rejects.toThrow("结果未知");
    expect(mark).toHaveBeenCalledOnce();
    expect(clear).not.toHaveBeenCalled();
    expect(session.policyOf(tool.name)?.retryUnknown).toBe(true);
    expect(manager.projectStatus("/worktree-a", [project])).toEqual([
      { id: project.id, status: "connected" },
    ]);
    expect(requests.mock.calls.filter(([method]) => method === "tools/call")).toHaveLength(1);
  } finally {
    await manager.close();
  }
});

it("does not send a request when saving its receipt fails", async () => {
  const { request, requests } = fixtureRequest(() => "saved");
  const manager = new McpManager(() => empty, "test", request);
  const signal = new AbortController().signal;
  const mark = vi.fn<(key: string) => void>().mockImplementationOnce(() => {
    throw new Error("private disk failure");
  });
  const clear = vi.fn<(key: string) => void>();
  try {
    const session = manager.openToolSession("/worktree-a", [project], "session", {
      has: () => false,
      mark,
      clear,
    });
    const [tool] = await session.tools(signal);
    await expect(tool.execute("disk-failure", {}, signal)).rejects.toThrow(
      "无法保存 MCP 调用记录，调用未发送。",
    );
    expect(requests.mock.calls.filter(([method]) => method === "tools/call")).toHaveLength(0);
    expect(clear).not.toHaveBeenCalled();
    expect(manager.projectStatus("/worktree-a", [project])).toEqual([
      { id: project.id, status: "connected" },
    ]);
    await expect(tool.execute("new-call", {}, signal)).resolves.toMatchObject({
      content: [{ type: "text", text: "saved" }],
    });
    expect(clear).toHaveBeenCalledOnce();
    expect(requests.mock.calls.filter(([method]) => method === "initialize")).toHaveLength(1);
  } finally {
    await manager.close();
  }
});

it.each([false, true])(
  "preserves only a preexisting uncertain result (%s) after explicit authentication rejection",
  async (preexisting) => {
    let first = preexisting;
    const { request, requests } = fixtureRequest(() => {
      if (first) {
        first = false;
        throw new TypeError("private transport failure");
      }
      return new Response("private error", { status: 401 });
    });
    const manager = new McpManager(() => empty, "test", request);
    const signal = new AbortController().signal;
    try {
      const session = manager.openToolSession("/worktree-a", [project], "session");
      const [tool] = await session.tools(signal);
      if (preexisting) {
        await tool.execute("interrupted", {}, signal).catch(() => {});
        session.approveRetry?.(tool.name, "auth-failure");
      }
      await expect(tool.execute("auth-failure", {}, signal)).rejects.toThrow("需要身份验证");
      expect(session.policyOf(tool.name)?.retryUnknown).toBe(preexisting || undefined);
      expect(manager.projectStatus("/worktree-a", [project])).toMatchObject([
        { id: project.id, status: "error", failure: "authentication" },
      ]);
      expect(requests.mock.calls.filter(([method]) => method === "tools/call")).toHaveLength(
        preexisting ? 2 : 1,
      );
    } finally {
      await manager.close();
    }
  },
);

it("keeps the newer project observation when an older probe finishes later", async () => {
  const started = Promise.withResolvers<void>();
  const slowFailure = Promise.withResolvers<number>();
  let first = true;
  const { request } = fixtureRequest(
    () => "unused",
    () => {
      if (!first) return;
      first = false;
      started.resolve();
      return slowFailure.promise;
    },
  );
  const manager = new McpManager(() => empty, "test", request);
  try {
    const directory = "/worktree-a";
    const oldProbe = manager.reconnectProject(directory, project);
    await started.promise;
    const connected = { id: project.id, status: "connected" };
    await expect(manager.reconnectProject(directory, project)).resolves.toEqual(connected);
    slowFailure.resolve(503);
    await expect(oldProbe).resolves.toEqual(connected);
    expect(manager.projectStatus(directory, [project])).toEqual([connected]);
  } finally {
    slowFailure.resolve(503);
    await manager.close();
  }
});

it.each(["socket close", "redirect"])(
  "sends the HTTP tool POST once after %s and waits for an explicitly approved retry",
  async (failure) => {
    const incoming: { id: number; method: string; path: string | undefined }[] = [];
    const server = createServer(async (request, response) => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const { id, method } = JSON.parse(Buffer.concat(chunks).toString()) as {
        id: number;
        method: string;
      };
      incoming.push({ id, method, path: request.url });
      if (incoming.length === 1) {
        if (failure === "socket close") response.destroy();
        else response.writeHead(307, { Location: "/redirected" }).end();
        return;
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [] } }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture unavailable");
    const serverConfig = {
      ...config,
      transport: { type: "http", url: `http://127.0.0.1:${address.port}/mcp` },
    } satisfies McpServerConfig;
    const resolveProxy = vi.fn<(url: URL) => Promise<string>>().mockResolvedValue("DIRECT");
    const { request } = fixtureRequest(() => {
      throw new Error("Tool calls must use the single-dispatch HTTP transport");
    });
    const manager = new McpManager(
      () => ({ ...empty, mcpServers: [serverConfig] }),
      "test",
      request,
      undefined,
      createMcpToolHttpRequest(resolveProxy),
    );
    const signal = new AbortController().signal;
    try {
      const session = manager.openToolSession("/worktree-a", [], "session");
      const [tool] = await session.tools(signal);
      await expect(tool.execute("initial", {}, signal)).rejects.toThrow("结果未知");
      await expect(tool.execute("unapproved", {}, signal)).rejects.toThrow("结果未知");
      expect(incoming).toEqual([{ id: expect.any(Number), method: "tools/call", path: "/mcp" }]);
      session.approveRetry?.(tool.name, "approved");
      await expect(tool.execute("approved", {}, signal)).resolves.toMatchObject({ content: [] });
      expect(incoming.map(({ path }) => path)).toEqual(["/mcp", "/mcp"]);
      expect(resolveProxy).toHaveBeenCalledTimes(2);
    } finally {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await Promise.all([closed, manager.close()]);
    }
  },
);

it.each([
  [401, "authentication"],
  [404, "configuration"],
  [503, "transport"],
] as const)(
  "classifies HTTP %s during the handshake as %s without including the response body",
  async (status, failure) => {
    const { request, requests } = fixtureRequest(
      () => "unused",
      () => status,
    );
    const manager = new McpManager(() => empty, "test", request);
    try {
      const result = await manager.reconnectProject("/worktree-a", project);
      expect(result).toMatchObject({ id: project.id, status: "error", failure });
      expect(result.error).not.toContain("private");
      expect(requests.mock.calls.map(([method]) => method)).toEqual(["initialize"]);
    } finally {
      await manager.close();
    }
  },
);

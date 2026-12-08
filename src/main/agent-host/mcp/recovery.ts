// @env node
import {
  isJsonRpcRequest,
  isJsonRpcResponse,
  McpAuthRequiredError,
  McpError,
  McpHttpError,
  McpSessionExpiredError,
  McpTimeoutError,
  type McpTransport,
} from "@earendil-works/pi-mcp";
import { McpOAuthAuthorizationRequiredError } from "@earendil-works/pi-mcp/oauth";

import { MissingMcpEnvironment } from "../../external-import/mcp";
import { MCP_OAUTH_REQUIRED } from "./oauth/constants";
import type { McpConnection, McpFailure } from "./types";

export const MCP_UNKNOWN_RESULT = "上次 MCP 调用的结果未知。确认后才能重试。";
export const MCP_CALL_FAILED = "MCP 工具执行失败。";

export class McpCredentialsUnavailable extends Error {}

export class McpCallRecordError extends Error {}

export function rejectedMcpAuthentication(error: unknown): boolean {
  return (
    error instanceof McpAuthRequiredError ||
    (error instanceof McpHttpError && (error.status === 401 || error.status === 403)) ||
    error instanceof McpOAuthAuthorizationRequiredError
  );
}

export function mcpFailure(
  error: unknown,
  loginRequired: boolean,
  configuring = false,
): McpFailure {
  if (loginRequired) return { kind: "authentication", message: MCP_OAUTH_REQUIRED };
  if (rejectedMcpAuthentication(error) || error instanceof McpCredentialsUnavailable)
    return { kind: "authentication", message: "此 MCP 服务需要身份验证。请检查凭据。" };
  if (error instanceof MissingMcpEnvironment)
    return { kind: "configuration", message: "缺少 MCP 所需的环境变量。" };
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (
    configuring ||
    error instanceof McpError ||
    (typeof code === "string" && ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(code)) ||
    (error instanceof McpHttpError &&
      !(error instanceof McpSessionExpiredError) &&
      [400, 404, 405, 415, 422].includes(error.status))
  )
    return { kind: "configuration", message: "MCP 服务配置无效。请检查命令、地址和协议。" };
  return {
    kind: "transport",
    message:
      error instanceof McpTimeoutError
        ? "连接 MCP 服务超时。"
        : "MCP 连接已断开。可以重新连接后重试。",
  };
}

export function trackMcpToolRequests(
  transport: McpTransport,
  connection: McpConnection,
): McpTransport {
  return {
    start: () => transport.start(),
    close: () => transport.close(),
    onClose: (listener) => transport.onClose(listener),
    onError: (listener) => transport.onError(listener),
    setProtocolVersion: (version) => transport.setProtocolVersion?.(version),
    async send(message, options): Promise<void> {
      const receipt = connection.pendingCall;
      if (receipt && isJsonRpcRequest(message) && message.method === "tools/call") {
        options?.signal?.throwIfAborted();
        try {
          receipt.mark();
        } catch {
          throw new McpCallRecordError("无法保存 MCP 调用记录，调用未发送。");
        }
        receipt.id = message.id;
      }
      await transport.send(message, options);
    },
    onMessage: (listener) =>
      transport.onMessage((message) => {
        const receipt = connection.pendingCall;
        if (receipt && isJsonRpcResponse(message) && message.id === receipt.id)
          receipt.responded = true;
        listener(message);
      }),
  };
}

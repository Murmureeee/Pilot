// @env browser
import type { JSX } from "react";

import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { McpConnectionFailure } from "@shared/mcp";

const FAILURE_LABELS: Record<McpConnectionFailure, string> = {
  transport: "MCP 连接暂时不可用",
  authentication: "MCP 身份验证失败",
  configuration: "MCP 配置错误",
};

export function McpConnectionStatus({
  status,
  failure,
  error,
}: {
  status: "idle" | "connected" | "error";
  failure?: McpConnectionFailure;
  error?: string;
}): JSX.Element {
  const locale = useLocale();
  const label =
    status === "error"
      ? failure
        ? FAILURE_LABELS[failure]
        : "MCP 连接失败"
      : status === "idle"
        ? "尚未连接 MCP 服务"
        : "MCP 已连接";
  return (
    <div
      data-mcp-connection-status={status}
      data-mcp-connection-failure={failure}
      className="text-xs wrap-anywhere"
    >
      <p
        role="status"
        className={
          status === "error"
            ? "text-destructive"
            : status === "connected"
              ? "text-success"
              : "text-muted-foreground"
        }
      >
        {t(label, locale)}
      </p>
      {error && <p className="text-muted-foreground">{localizeError(error, locale)}</p>}
    </div>
  );
}

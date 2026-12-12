// @env browser
import type { JSX } from "react";

import { MCP_FAILURE_LABELS } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { McpConnectionFailure } from "@shared/mcp";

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
        ? MCP_FAILURE_LABELS[failure]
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
      <output
        className={
          status === "error"
            ? "block text-destructive"
            : status === "connected"
              ? "block text-success"
              : "block text-muted-foreground"
        }
      >
        {t(label, locale)}
      </output>
      {error && <p className="text-muted-foreground">{localizeError(error, locale)}</p>}
    </div>
  );
}

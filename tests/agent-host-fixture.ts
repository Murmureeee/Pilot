// @env node

import type { AgentTool } from "@earendil-works/pi-agent-core";

import type { McpToolSession } from "../src/main/agent-host/mcp/types";

export function mcpToolSession(tools: Promise<AgentTool[]> = Promise.resolve([])): McpToolSession {
  return { tools: () => tools, policyOf: () => undefined, close: async () => {} };
}

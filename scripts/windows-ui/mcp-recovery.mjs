// @env node
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";

export async function startMcpRecoveryFixture() {
  const description = "Record the desktop MCP fixture invocation";
  const privateDetail = "fixture-private-mcp-response";
  const seen = { handshakes: 0, calls: [], callIds: [] };
  let handshakeStatus;
  const server = createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/mcp") {
      response.writeHead(405).end();
      return;
    }
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const { id, method, params } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (id === undefined) {
        response.writeHead(202).end();
        return;
      }

      let result;
      switch (method) {
        case "initialize":
          seen.handshakes++;
          if (handshakeStatus) {
            response.writeHead(handshakeStatus).end(privateDetail);
            return;
          }
          result = {
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "Recovery fixture", version: "1.0" },
          };
          break;
        case "tools/list":
          result = { tools: [{ name: "record", description, inputSchema: {
            type: "object", properties: { marker: { type: "string" } }, required: ["marker"],
          } }] };
          break;
        case "tools/call":
          assert.equal(params.name, "record");
          seen.calls.push(params.arguments.marker);
          seen.callIds.push(id);
          if (seen.calls.length === 1) {
            // The server received and recorded the first invocation before losing the response.
            response.destroy();
            return;
          }
          result = { content: [{ type: "text", text: "Recorded " + params.arguments.marker }] };
          break;
        default:
          response.writeHead(400).end();
          return;
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    } catch {
      response.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    description,
    privateDetail,
    seen,
    setHandshakeStatus(status) {
      handshakeStatus = status;
    },
    async close() {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

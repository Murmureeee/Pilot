// @env node
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";

const modelId = "pilot-desktop-fixture";
const visionModelId = "pilot-vision-fixture";
const utilityModelId = "pilot-utility-fixture";
const titlePrompt = "Generate a short conversation title";

function completion(response, id, input) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  const writeChunk = (data) => {
    response.write("data: " + JSON.stringify({
      id, object: "chat.completion.chunk", created: 1, model: input.model, ...data,
    }) + "\n\n");
  };
  const write = (delta, finishReason = null) =>
    writeChunk({ choices: [{ index: 0, delta, finish_reason: finishReason }] });
  write({ role: "assistant" });
  return {
    input,
    write,
    finish(reason = "stop", usage) {
      write({}, reason);
      if (usage) writeChunk({ choices: [], usage });
      response.end("data: [DONE]\n\n");
    },
    async waitForClose() {
      if (!response.closed)
        await once(response, "close", { signal: AbortSignal.timeout(15_000) });
    },
  };
}

export async function startModelFixture() {
  const pending = [];
  const utility = [];
  const titles = [];
  const received = new EventEmitter();
  let completionCount = 0;
  let requireFreshCredentials = false;
  let rejectedRequests = 0;
  const server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ object: "list", data: [{ id: modelId, object: "model" }] }));
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
      response.writeHead(404).end();
      return;
    }
    if (requireFreshCredentials) {
      rejectedRequests++;
      request.resume();
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: "Fixture credentials expired" } }));
      return;
    }
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      assert.ok([modelId, visionModelId, utilityModelId].includes(input.model));
      assert.equal(input.stream, true);
      const title = input.messages.some(({ role, content }) =>
        role === "system" && typeof content === "string" && content.startsWith(titlePrompt),
      );
      const exchange = title ? JSON.parse(input.messages.at(-1).content) : null;
      const reply = completion(response, "fixture-" + ++completionCount, input);
      if (title) titles.push({ model: input.model, user: exchange.user });
      if (input.model === utilityModelId) {
        utility.push(reply);
        received.emit("utility");
      } else if (exchange) {
        reply.write({ content: exchange.user.slice(0, 24) || "New chat" });
        reply.finish();
      } else {
        pending.push(reply);
        received.emit("completion");
      }
    } catch (error) {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: String(error) } }));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  return {
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
    modelId,
    visionModelId,
    utilityModelId,
    titles,
    setAuthFailure(value) { requireFreshCredentials = value; },
    get rejectedRequests() { return rejectedRequests; },
    async nextCompletion() {
      if (!pending.length)
        await once(received, "completion", { signal: AbortSignal.timeout(15_000) });
      return pending.shift();
    },
    async nextUtilityCompletion() {
      if (!utility.length)
        await once(received, "utility", { signal: AbortSignal.timeout(15_000) });
      return utility.shift();
    },
    async close() {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

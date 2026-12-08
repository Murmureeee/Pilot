// @env node
import { Readable } from "node:stream";
import { getCACertificates } from "node:tls";

import { Agent, ProxyAgent, request, type Dispatcher } from "undici";

import type { McpToolHttpRequest } from "./types";

const proxySchemes = { PROXY: "http", HTTPS: "https", SOCKS5: "socks5" } as const;

function routeDispatcher(route: string, ca: string[]): Dispatcher {
  const [type, endpoint] = route.split(";", 1)[0].trim().split(/\s+/);
  const connect = { ca, rejectUnauthorized: true };
  if (type === "DIRECT") return new Agent({ connect });
  if (!endpoint || !Object.hasOwn(proxySchemes, type))
    throw new Error("Unsupported MCP proxy route");
  const scheme = proxySchemes[type as keyof typeof proxySchemes];
  return new ProxyAgent({
    uri: scheme + "://" + endpoint,
    requestTls: connect,
    proxyTls: connect,
    proxyTunnel: false,
  });
}

export function createMcpToolHttpRequest(
  resolveProxy: (url: URL) => Promise<string>,
): McpToolHttpRequest {
  let ca: string[] | undefined;
  return async (url, payload, headers, signal) => {
    signal?.throwIfAborted();
    const route = await resolveProxy(url);
    signal?.throwIfAborted();
    ca ??= [...new Set([...getCACertificates("default"), ...getCACertificates("system")])];
    const dispatcher = routeDispatcher(route, ca);
    try {
      headers.set("Accept-Encoding", "identity");
      // Chromium can replay a POST after a reused socket drops before the response.
      const {
        statusCode,
        headers: responseHeaders,
        body,
      } = await request(url, {
        method: "POST",
        body: payload,
        headers,
        signal,
        dispatcher,
        idempotent: false,
      });
      const headersInit = new Headers();
      for (const [name, values] of Object.entries(responseHeaders)) {
        for (const value of typeof values === "string" ? [values] : (values ?? []))
          headersInit.append(name, value);
      }
      const empty = statusCode === 204 || statusCode === 205 || statusCode === 304;
      if (empty) await body.dump();
      const response = new Response(empty ? null : Readable.toWeb(body), {
        status: statusCode,
        headers: headersInit,
      });
      void dispatcher.close().catch(() => {});
      return response;
    } catch (error) {
      await dispatcher.destroy().catch(() => {});
      throw error;
    }
  };
}

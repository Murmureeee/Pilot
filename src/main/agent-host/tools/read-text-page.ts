// @env node
import { createReadStream } from "node:fs";

const MAX_READ_BYTES = 2 * 1024 * 1024;
const PAGINATION_NOTICE_BYTES = 192;

export async function readTextPage(
  path: string,
  offset: number,
  limit: number | undefined,
  signal?: AbortSignal,
): Promise<{ text: string; endLine?: number }> {
  const output = Buffer.allocUnsafe(MAX_READ_BYTES);
  const capacity = MAX_READ_BYTES - PAGINATION_NOTICE_BYTES;
  let written = 0;
  let committed = 0;
  let line = 1;
  let count = 0;
  let ending = "";
  let truncatedLine: number | undefined;
  let hasTail = false;

  const consume = (part: string, lineEnding: string): boolean => {
    if (line >= offset) {
      if (count === limit || (truncatedLine !== undefined && truncatedLine !== line)) return false;
      if (ending) {
        if (ending.length > capacity - written) return false;
        written += output.write(ending, written, ending.length, "utf8");
        ending = "";
      }
      if (truncatedLine === undefined) {
        // Buffer.write leaves a complete UTF-8 character at the byte boundary.
        const copied = output.write(part, written, capacity - written, "utf8");
        written += copied;
        if (copied < Buffer.byteLength(part)) {
          if (count > 0) return false;
          truncatedLine = line;
        }
      }
    }
    hasTail ||= part.length > 0;
    if (lineEnding) {
      if (line >= offset) {
        count++;
        committed = written;
        ending = lineEnding === "\r" ? "\n" : lineEnding;
      }
      line++;
      hasTail = false;
    }
    return true;
  };

  const result = (nextOffset?: number): { text: string; endLine?: number } => {
    const endLine = count > 0 ? offset + count - 1 : undefined;
    const text = output.toString("utf8", 0, committed);
    const truncation = truncatedLine === undefined ? "" : `\n…（第 ${truncatedLine} 行已截断）`;
    const continuation = nextOffset === undefined ? "" : `\n…（从 offset=${nextOffset} 继续读取）`;
    return { text: text + truncation + continuation, endLine };
  };

  signal?.throwIfAborted();
  const stream = createReadStream(path, { encoding: "utf8", signal });
  let carry = "";
  for await (const chunk of stream as AsyncIterable<string>) {
    signal?.throwIfAborted();
    const text = carry + chunk;
    // Keep a CR at the chunk boundary so CRLF stays a single separator.
    carry = text.endsWith("\r") ? "\r" : "";
    const batch = carry ? text.slice(0, -1) : text;
    let cursor = 0;
    for (const match of batch.matchAll(/\r\n?|\n/gu)) {
      if (!consume(batch.slice(cursor, match.index), match[0])) return result(line);
      cursor = match.index + match[0].length;
    }
    if (cursor < batch.length && !consume(batch.slice(cursor), "")) return result(line);
  }
  signal?.throwIfAborted();
  if (carry && !consume("", carry)) return result(line);
  if (hasTail && line >= offset) {
    count++;
    committed = written;
  } else if (ending.length <= capacity - committed && truncatedLine === undefined) {
    // A full read preserves the source's final line ending.
    committed += output.write(ending, committed, ending.length, "utf8");
  }
  return result();
}

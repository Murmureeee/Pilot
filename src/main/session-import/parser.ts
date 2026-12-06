// @env node
import type { SessionImportSource } from "../../shared/session-import";
import {
  CLAUDE_CONTEXT_BLOCK,
  CLAUDE_METADATA,
  CODEX_CONTEXT_BLOCK,
  CODEX_EVENT_ATTACHMENTS,
  CODEX_RECORDS,
  CODEX_TOOL_ITEMS,
  IMPORT_ATTACHMENT_BLOCKS,
  IMPORT_PARSE_MESSAGES,
  IMPORT_SOURCE_ID_LIMIT,
  IMPORT_TEXT_BLOCKS,
  IMPORT_TITLE_LIMIT,
  IMPORT_TOOL_RECORD,
} from "./parser-constants";
import type {
  CodexMessageRecord,
  ImportParseFailure,
  ImportTranscriptMessage,
  ParsedImportSession,
} from "./types";

export class ImportParseError extends Error {
  constructor(readonly reason: ImportParseFailure) {
    super(IMPORT_PARSE_MESSAGES[reason]);
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Record<string, unknown>;
}

function nonblankString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value;
}

function sourceId(value: unknown): string | undefined {
  const id = nonblankString(value)?.trim();
  if (id && id.length <= IMPORT_SOURCE_ID_LIMIT && !/\p{Cc}/u.test(id)) return id;
}

function timestamp(value: unknown): number | undefined {
  const time =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)
        ? Date.parse(value)
        : NaN;
  if (Number.isSafeInteger(time) && Number.isFinite(new Date(time).valueOf())) return time;
}

function displayTitle(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/\p{Cc}/gu, "")
    .trim()
    .slice(0, IMPORT_TITLE_LIMIT);
}

function roleOf(value: unknown): ImportTranscriptMessage["role"] | undefined {
  if (value === "user" || value === "assistant") return value;
}

function visibleText(
  value: unknown,
  source: SessionImportSource,
  role: ImportTranscriptMessage["role"],
): string | undefined {
  let text = nonblankString(value);
  if (text && role === "user") {
    if (source === "codex" && /^\s*# AGENTS\.md instructions for /i.test(text)) return;
    const clean = text.replace(source === "codex" ? CODEX_CONTEXT_BLOCK : CLAUDE_CONTEXT_BLOCK, "");
    if (clean !== text) text = clean.trim();
  }
  return nonblankString(text);
}

function contentOf(
  content: unknown,
  source: SessionImportSource,
  role: ImportTranscriptMessage["role"],
): { text: string; omittedAttachments: number; omittedTools: number } {
  const blocks = Array.isArray(content) ? content : [{ type: "text", text: content }];
  const text: string[] = [];
  let omittedAttachments = 0;
  let omittedTools = 0;
  for (const block of blocks) {
    const record = asRecord(block);
    if (IMPORT_TEXT_BLOCKS.has(record?.type)) {
      const value = visibleText(record?.text, source, role);
      if (value) text.push(value);
    } else if (IMPORT_ATTACHMENT_BLOCKS.has(record?.type)) omittedAttachments++;
    else if (typeof record?.type === "string" && IMPORT_TOOL_RECORD.test(record.type))
      omittedTools++;
  }
  return { text: text.join("\n"), omittedAttachments, omittedTools };
}

function parseLines(bytes: Buffer): Record<string, unknown>[] {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.trim()) throw new ImportParseError("empty");
    const records: Record<string, unknown>[] = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const record = asRecord(JSON.parse(line));
      if (record) records.push(record);
    }
    return records;
  } catch (error) {
    if (error instanceof ImportParseError) throw error;
    throw new ImportParseError("malformed");
  }
}

function parseCodex(rows: Record<string, unknown>[]): ParsedImportSession {
  const parsed: ParsedImportSession = {
    source: "codex",
    title: "",
    messages: [],
    omittedAttachments: 0,
    omittedTools: 0,
  };
  const messages: CodexMessageRecord[] = [];
  const unmatched = new Map<string, CodexMessageRecord[]>();
  let previousRole: ImportTranscriptMessage["role"] | undefined;
  for (const row of rows) {
    if (!CODEX_RECORDS.has(row.type)) continue;
    const payload = asRecord(row.payload);
    if (!payload) throw new ImportParseError("malformed");
    const time = timestamp(row.timestamp);
    if (row.type === "session_meta") {
      parsed.originalId ??=
        sourceId(payload.id) ?? sourceId(payload.thread_id) ?? sourceId(payload.session_id);
      parsed.workingDirectory ??= nonblankString(payload.cwd);
      parsed.timestamp ??= timestamp(payload.timestamp) ?? time;
      parsed.title ||= nonblankString(payload.title) ?? nonblankString(payload.thread_name) ?? "";
    } else if (row.type === "turn_context") {
      parsed.workingDirectory ??= nonblankString(payload.cwd);
    } else if (row.type === "response_item" || row.type === "event_msg") {
      const channel = row.type === "response_item" ? "item" : "event";
      const completed = payload.type === "item_completed" ? asRecord(payload.item) : undefined;
      const role =
        channel === "item"
          ? payload.type === "message" && roleOf(payload.role)
          : payload.type === "user_message" || completed?.type === "UserMessage"
            ? "user"
            : payload.type === "agent_message" ||
                payload.type === "assistant_message" ||
                completed?.type === "AgentMessage"
              ? "assistant"
              : undefined;
      if (!role) {
        if (
          CODEX_TOOL_ITEMS.has(completed?.type) ||
          (typeof payload.type === "string" && IMPORT_TOOL_RECORD.test(payload.type))
        )
          parsed.omittedTools++;
        if (payload.type === "thread_name_updated")
          parsed.title = nonblankString(payload.thread_name) ?? parsed.title;
        continue;
      }
      const legacy = channel === "event" && !completed;
      const content = legacy ? payload.message : (completed ?? payload).content;
      if (!legacy && !Array.isArray(content) && typeof content !== "string")
        throw new ImportParseError("malformed");
      const blocks = contentOf(content, "codex", role);
      const omittedAttachments = legacy
        ? CODEX_EVENT_ATTACHMENTS.reduce(
            (count, key) => count + (Array.isArray(payload[key]) ? payload[key].length : 0),
            0,
          )
        : blocks.omittedAttachments;
      parsed.omittedTools += blocks.omittedTools;
      if (!blocks.text && !omittedAttachments) continue;

      // Only pair alternative representations so repeated user text stays in order.
      if (role !== previousRole) unmatched.clear();
      previousRole = role;
      const key = blocks.text.trim();
      const otherKey = (channel === "item" ? "event" : "item") + key;
      const other = unmatched.get(otherKey)?.pop();
      if (other) {
        other.omittedAttachments = Math.max(other.omittedAttachments, omittedAttachments);
        other.message.timestamp ??= time;
      } else {
        const message: ImportTranscriptMessage = { role, text: blocks.text, timestamp: time };
        const record: CodexMessageRecord = { channel, message, omittedAttachments };
        messages.push(record);
        const pending = unmatched.get(channel + key);
        if (pending) pending.push(record);
        else unmatched.set(channel + key, [record]);
      }
    }
  }
  parsed.messages = messages.flatMap(({ message }) => (message.text ? [message] : []));
  parsed.omittedAttachments = messages.reduce((sum, record) => sum + record.omittedAttachments, 0);
  return parsed;
}

function parseClaude(rows: Record<string, unknown>[]): ParsedImportSession {
  const parsed: ParsedImportSession = {
    source: "claude-code",
    title: "",
    messages: [],
    omittedAttachments: 0,
    omittedTools: 0,
  };
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.isSidechain === true) continue;
    if (row.type === "custom-title") {
      parsed.title = nonblankString(row.customTitle) ?? parsed.title;
      continue;
    }
    if (row.type === "summary") {
      parsed.title ||= nonblankString(row.summary) ?? "";
      continue;
    }
    const role = roleOf(row.type);
    if (!role || row.isMeta === true || row.isCompactSummary === true || row.isSynthetic === true)
      continue;
    const message = asRecord(row.message);
    if (
      !message ||
      message.role !== role ||
      (typeof message.content !== "string" && !Array.isArray(message.content))
    )
      throw new ImportParseError("malformed");
    const id = sourceId(row.uuid);
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    parsed.originalId ??= sourceId(row.sessionId);
    parsed.workingDirectory ??= nonblankString(row.cwd);
    const time = timestamp(row.timestamp);
    parsed.timestamp ??= time;
    const content = contentOf(message.content, "claude-code", role);
    parsed.omittedAttachments += content.omittedAttachments;
    parsed.omittedTools += content.omittedTools;
    if (content.text) parsed.messages.push({ role, text: content.text, timestamp: time });
  }
  return parsed;
}

export function parseImportedSession(bytes: Buffer): ParsedImportSession {
  const rows = parseLines(bytes);
  const codex = rows.some(({ type }) => CODEX_RECORDS.has(type));
  const claude = rows.some(
    ({ type, message, sessionId, leafUuid }) =>
      (roleOf(type) && asRecord(message)?.role === type) ||
      (CLAUDE_METADATA.has(type) &&
        (typeof sessionId === "string" || typeof leafUuid === "string")),
  );
  if (codex && claude) throw new ImportParseError("malformed");
  if (!codex && !claude) throw new ImportParseError("unsupported");
  const parsed = codex ? parseCodex(rows) : parseClaude(rows);
  if (!parsed.messages.length) throw new ImportParseError("empty");
  const first = parsed.messages[0];
  const originalPrompt = parsed.messages.find(({ role }) => role === "user");
  parsed.title =
    displayTitle(parsed.title) ||
    displayTitle(originalPrompt?.text ?? first.text) ||
    (codex ? "Codex" : "Claude Code");
  parsed.timestamp ??= parsed.messages.find(
    (message) => message.timestamp !== undefined,
  )?.timestamp;
  return parsed;
}

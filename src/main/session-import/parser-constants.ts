// @env node
import type { ImportParseFailure } from "./types";

export const IMPORT_PARSE_MESSAGES: Record<ImportParseFailure, string> = {
  unsupported: "无法识别此会话文件的格式。",
  malformed: "会话文件内容损坏或尚未写完。",
  empty: "此会话没有可导入的文字。",
};

export const IMPORT_TITLE_LIMIT = 100;
export const IMPORT_SOURCE_ID_LIMIT = 256;
export const CODEX_RECORDS = new Set<unknown>([
  "session_meta",
  "event_msg",
  "response_item",
  "turn_context",
  "compacted",
]);
export const CLAUDE_METADATA = new Set<unknown>([
  "summary",
  "custom-title",
  "file-history-snapshot",
  "queue-operation",
]);
export const IMPORT_TEXT_BLOCKS = new Set<unknown>(["text", "input_text", "output_text"]);
export const IMPORT_ATTACHMENT_BLOCKS = new Set<unknown>([
  "image",
  "local_image",
  "input_image",
  "output_image",
  "image_url",
  "input_audio",
  "output_audio",
  "audio",
  "local_audio",
  "input_file",
  "output_file",
  "file",
  "document",
  "attachment",
]);
export const CODEX_TOOL_ITEMS = new Set<unknown>([
  "FunctionCallOutput",
  "CommandExecution",
  "DynamicToolCall",
  "CollabAgentToolCall",
  "WebSearch",
  "ImageView",
  "ImageGeneration",
  "Extension",
  "McpToolCall",
  "FileChange",
]);
export const CODEX_EVENT_ATTACHMENTS = [
  "images",
  "local_images",
  "file_ids",
  "audio",
  "audio_file_ids",
  "local_audio",
] as const;
export const IMPORT_TOOL_RECORD =
  /(?:^|_)(?:tool_use|tool_call|tool_result|function_call|mcp_call|exec_command|apply_patch|web_search|file_search|image_generation_call|computer_call)(?:_|$)/;
export const CODEX_CONTEXT_BLOCK =
  /(?:^|\r?\n)[\t ]*<(environment_context|user_instructions|permissions instructions|developer_instructions|collaboration_mode|skills_instructions|subagent_notification)>[\s\S]*?<\/\1>[\t ]*(?=\r?\n|$)/g;
export const CLAUDE_CONTEXT_BLOCK =
  /(?:^|\r?\n)[\t ]*<(system-reminder|local-command-caveat|local-command-stdout|local-command-stderr|command-name|command-message|command-args)>[\s\S]*?<\/\1>[\t ]*(?=\r?\n|$)/g;

// @env node
import type { AgentMessage } from "@earendil-works/pi-agent-core";

import type { SkillMeta, UiUserPart } from "@shared/contract";

import { RUN_SUBTASK_TOOL_NAME } from "../../shared/constants";
import { readFileChange } from "../workspace/file-changes";
import { skillCatalog } from "./skills";
import { messageText } from "./transcript-messages";
import type { ReferencedUserMessage, RunCheckpoint } from "./types";

export class RunRequest {
  private readonly listedSkills: ReadonlyMap<string, SkillMeta>;
  private readonly selectedSkillIds = new Set<string>();

  constructor(skills: readonly SkillMeta[]) {
    this.listedSkills = new Map(skills.map((skill) => [skill.id, skill]));
  }

  get hasSkills(): boolean {
    return this.listedSkills.size > 0;
  }

  skill(id: string): SkillMeta | undefined {
    const skill = this.listedSkills.get(id);
    return skill?.enabled || this.selectedSkillIds.has(id) ? skill : undefined;
  }

  prepare(
    messages: AgentMessage[],
    systemPrompt: string,
    checkpoint: RunCheckpoint,
    supportsImages: boolean,
  ): AgentMessage[] {
    this.selectedSkillIds.clear();
    return messages.map((message, index) => {
      if (index === 0 && message.role === "system") {
        return { ...message, content: systemPrompt };
      }
      if (
        message.role === "toolResult" &&
        (message.toolName === RUN_SUBTASK_TOOL_NAME ||
          readFileChange(message.toolName, message.details))
      ) {
        return { ...message, details: undefined };
      }
      if (message.role !== "user") return message;
      const {
        pilotReference,
        pilotImageNames: _names,
        ...providerMessage
      } = message as ReferencedUserMessage;
      const images = Array.isArray(message.content)
        ? message.content.filter((block) => block.type === "image")
        : [];
      if (!pilotReference && !images.length) return message;
      const content = [messageText(message)].filter(Boolean);
      if (typeof pilotReference?.context === "string") content.push(pilotReference.context);
      if (pilotReference && index >= checkpoint.startIndex) {
        const selected = this.collectSelectedSkills(
          pilotReference.parts ?? [],
          checkpoint.workingDirectory,
        );
        if (selected.length)
          content.push("## Skills selected for this request", skillCatalog(selected));
      }
      if (images.length && !supportsImages)
        content.push("[Image attachment omitted for this text model.]");
      const text = content.join("\n\n");
      return {
        ...providerMessage,
        content:
          images.length && supportsImages
            ? [...(text ? [{ type: "text" as const, text }] : []), ...images]
            : text,
      };
    });
  }

  private collectSelectedSkills(
    parts: readonly UiUserPart[],
    workingDirectory: string | null,
  ): SkillMeta[] {
    const selected: SkillMeta[] = [];
    for (const part of parts) {
      if (part.type !== "mention" || part.kind !== "skill" || this.selectedSkillIds.has(part.id))
        continue;
      const skill = this.listedSkills.get(part.id);
      if (!skill || (skill.source !== "installed" && part.workingDirectory !== workingDirectory))
        continue;
      this.selectedSkillIds.add(part.id);
      if (!skill.enabled) selected.push(skill);
    }
    return selected;
  }
}

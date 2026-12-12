import { describe, expect, it } from "vitest";

import { resolveComposerCommand } from "../src/renderer/src/features/composer/commands";
import {
  composerEditingShortcut,
  composerEnterAction,
  composerTrigger,
  matchesComposerQuery,
  nextApprovalMode,
  quickMemoryText,
} from "../src/renderer/src/lib/composer-shortcuts";
import type { PromptMention } from "../src/shared/contract";
import { draftFromMessageParts, promptFromDraft, trimPrompt } from "../src/shared/mentions";

describe("composer shortcuts", () => {
  it("recognizes whole-draft aliases and preserves compact arguments even when disabled", () => {
    const plan = { id: "plan", slash: "plan", slashAliases: ["proposal"] };
    const compact = { id: "compact", slash: "compact" };
    const commands = [plan, compact];
    const draft = (text: string): ReturnType<typeof promptFromDraft> => promptFromDraft([text]);
    expect(resolveComposerCommand(commands, draft(" ／ＰＲＯＰＯＳＡＬ "), 0).standalone).toBe(
      plan,
    );
    const focused = draft("/COMPACT Keep Folders\nABC");
    expect(resolveComposerCommand(commands, focused, 0)).toEqual({
      standalone: compact,
      focus: "Keep Folders\nABC",
      shouldRunCommand: true,
    });
    expect(resolveComposerCommand([plan], focused, 0)).toEqual({
      standalone: undefined,
      focus: "Keep Folders\nABC",
      shouldRunCommand: true,
    });
    expect(resolveComposerCommand(commands, focused, 1).shouldRunCommand).toBe(false);
    const referenced = promptFromDraft([
      "/compact ",
      { type: "skill", id: "test", label: "Test", meta: { description: "Check" } },
    ]);
    expect(resolveComposerCommand(commands, referenced, 0).shouldRunCommand).toBe(false);
    expect(resolveComposerCommand(commands, draft("Please /plan"), 0).shouldRunCommand).toBe(false);
  });

  it("opens quick memory for a single leading hash with an instruction", () => {
    expect(quickMemoryText(promptFromDraft([" # Use pnpm.  "]))).toBe("Use pnpm.");
    for (const text of ["#", "#  ", "## Markdown", "Issue #42"]) {
      expect(quickMemoryText(promptFromDraft([text]))).toBeUndefined();
    }
    expect(
      quickMemoryText(
        promptFromDraft([
          "# See ",
          {
            type: "file",
            id: "notes.md",
            label: "notes.md",
            meta: { workingDirectory: "E:/project" },
          },
        ]),
      ),
    ).toBeUndefined();
  });

  it("finds the entire slash token while leaving neighboring prose outside the token", () => {
    expect(composerTrigger("/model", 6, 6)).toEqual({
      kind: "command",
      start: 0,
      end: 6,
      query: "model",
    });
    const draft = "保留这段 /模型 和后续内容";
    const start = draft.indexOf("/");
    expect(composerTrigger(draft, start + 2, start + 2)).toEqual({
      kind: "command",
      start,
      end: start + 3,
      query: "模",
    });
    for (const text of ["/usr/local/bin", "https://example.com/a", "查看 资料/文档"]) {
      expect(composerTrigger(text, text.length, text.length)).toBeNull();
    }
    expect(composerTrigger("/usr/local/bin", 4, 4)).toBeNull();
  });

  it("filters the reference at the caret without taking its neighboring punctuation", () => {
    const text = "检查（@src/readme.md），然后总结";
    const caret = text.indexOf("readme");
    expect(composerTrigger(text, caret, caret)).toEqual({
      kind: "mention",
      start: text.indexOf("@"),
      end: text.indexOf("）"),
      query: "src/",
    });
    expect(composerTrigger("查看@文档", 5, 5)).toMatchObject({
      kind: "mention",
      query: "文档",
    });
    expect(composerTrigger("name@domain", 11, 11)).toBeNull();
    expect(composerTrigger("See @readme.md, please", 7, 7)?.end).toBe(14);
    expect(composerTrigger(text, caret - 1, caret)).toBeNull();
  });

  it("matches localized command labels by ordered characters", () => {
    expect(matchesComposerQuery("Choose a model", "ＣＭＤ")).toBe(true);
    expect(matchesComposerQuery("选择模型", "选模")).toBe(true);
    expect(matchesComposerQuery("选择模型", "模型选")).toBe(false);
  });

  it("serializes chips at their inline positions and leaves typed at-signs as ordinary text", () => {
    const file: PromptMention = {
      type: "file",
      id: "notes/report [draft].md",
      label: "draft",
      meta: { workingDirectory: "E:/work" },
    };
    const skill: PromptMention = {
      type: "skill",
      id: "review",
      label: "Review",
      meta: { description: "Review changes" },
    };
    expect(promptFromDraft(["Email @team about ", file, " with ", skill, "."])).toEqual({
      text: "Email @team about @[file:notes/report %5Bdraft%5D.md] with @[skill:review].",
      mentions: [
        { ...file, offset: "Email @team about ".length },
        { ...skill, offset: "Email @team about @[file:notes/report %5Bdraft%5D.md] with ".length },
      ],
    });
    expect(promptFromDraft(["@[file:typed.txt]"])).toEqual({
      text: "@[file:typed.txt]",
      mentions: [],
    });
    const prefix = "查看原文 @[file:notes/report %5Bdraft%5D.md] 和 ";
    expect(trimPrompt(promptFromDraft(["  " + prefix, file, "   "]))).toEqual({
      text: prefix + "@[file:notes/report %5Bdraft%5D.md]",
      mentions: [{ ...file, offset: prefix.length }],
    });
  });

  it("maps Enter to send or newline by the send-key preference", () => {
    const key = (
      mods: Partial<Record<"shiftKey" | "ctrlKey" | "metaKey", boolean>> = {},
    ): { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean } => ({
      key: "Enter",
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      ...mods,
    });
    expect(composerEnterAction(key(), "enter")).toBe("send");
    expect(composerEnterAction(key({ ctrlKey: true }), "enter")).toBe("send");
    expect(composerEnterAction(key(), "enter", true)).toBe("send");
    expect(composerEnterAction(key({ ctrlKey: true }), "enter", true)).toBe("next-turn");
    expect(composerEnterAction(key({ metaKey: true }), "enter", true)).toBe("next-turn");
    expect(composerEnterAction(key({ ctrlKey: true }), "mod-enter", true)).toBe("send");
    expect(composerEnterAction(key({ ctrlKey: true, shiftKey: true }), "mod-enter", true)).toBe(
      "next-turn",
    );
    expect(composerEnterAction(key({ metaKey: true, shiftKey: true }), "mod-enter", true)).toBe(
      "next-turn",
    );
    expect(composerEnterAction(key({ shiftKey: true }), "enter")).toBeNull();
    expect(composerEnterAction(key(), "mod-enter")).toBe("newline");
    expect(composerEnterAction(key({ ctrlKey: true }), "mod-enter")).toBe("send");
    expect(composerEnterAction(key({ metaKey: true }), "mod-enter")).toBe("send");
    expect(composerEnterAction(key({ shiftKey: true }), "mod-enter")).toBeNull();
    expect(composerEnterAction({ ...key(), key: "a" }, "mod-enter")).toBeNull();
  });

  it("recalls only from an empty editor and leaves forward Tab and modified arrows to the editor", () => {
    const key = { key: "ArrowUp", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };
    expect(composerEditingShortcut(key, true)).toBe("recall-message");
    expect(composerEditingShortcut(key, false)).toBeNull();
    expect(composerEditingShortcut({ ...key, shiftKey: true }, true)).toBeNull();
    expect(composerEditingShortcut({ ...key, ctrlKey: true }, true)).toBeNull();
    expect(composerEditingShortcut({ ...key, key: "Tab" }, true)).toBeNull();
    expect(composerEditingShortcut({ ...key, key: "Tab", shiftKey: true }, false)).toBe(
      "cycle-approval-mode",
    );
    expect(
      composerEditingShortcut({ ...key, key: "Tab", shiftKey: true, altKey: true }, true),
    ).toBeNull();
  });

  it("cycles from the effective session approval mode", () => {
    expect(nextApprovalMode("standard")).toBe("read-only");
    expect(nextApprovalMode("read-only")).toBe("full-access");
    expect(nextApprovalMode("full-access")).toBe("standard");
  });

  it("recalls the original file and skill references, including legacy file paths", () => {
    const recalled = draftFromMessageParts(
      [
        { type: "text", text: "Read " },
        { type: "mention", kind: "file", id: "notes.md", label: "Notes" },
        { type: "text", text: " using " },
        { type: "mention", kind: "skill", id: "review", label: "Review" },
        {
          type: "mention",
          kind: "directory",
          id: "src",
          label: "Source",
          workingDirectory: "E:/original",
        },
      ],
      "E:/work",
    );
    expect(promptFromDraft(recalled).mentions).toMatchObject([
      { type: "file", id: "notes.md", meta: { workingDirectory: "E:/work" } },
      { type: "skill", id: "review" },
      { type: "directory", id: "src", meta: { workingDirectory: "E:/original" } },
    ]);
  });
});

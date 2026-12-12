// @env node
import { expect, it } from "vitest";

import { createMatchSelector } from "../src/renderer/src/features/chat/search-matches";
import type { UiMessage } from "../src/shared/contract";
import { findTranscript, transcriptSegments } from "../src/shared/transcript-search";

it("reuses unchanged history and includes new text and thought matches in transcript order", () => {
  const history: UiMessage[] = [
    { id: "q", role: "user", parts: [{ type: "text", text: "Needle here" }] },
  ];
  const lookup = createMatchSelector(transcriptSegments(history), "needle");
  const prefix = lookup(undefined);
  const partial: UiMessage = { id: "a", role: "assistant", parts: [{ type: "text", text: "nee" }] };
  expect(lookup(partial)).toBe(prefix);
  const tail: UiMessage = {
    ...partial,
    parts: [
      { type: "text", text: "needle NEEDLE" },
      { type: "thinking", text: "needle" },
    ],
  };
  const found = lookup(tail);
  expect(found).toEqual([...findTranscript(transcriptSegments([...history, tail]), "needle")]);
  expect(found).toHaveLength(4);
  expect(lookup(tail)).toBe(found);
  expect(lookup({ ...tail, parts: [] })).toBe(prefix);
  expect(lookup(tail)).toBe(found);
  expect(createMatchSelector([], "  ")(tail)).toEqual([]);
});

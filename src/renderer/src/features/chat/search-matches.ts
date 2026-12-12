// @env browser
import type { UiMessage } from "../../../../shared/contract";
import {
  findTranscript,
  transcriptSegments,
  type TranscriptMatch,
} from "../../../../shared/transcript-search";

export function createMatchSelector(
  history: ReturnType<typeof transcriptSegments>,
  query: string,
): (tail: UiMessage | undefined) => readonly TranscriptMatch[] {
  const prefix = [...findTranscript(history, query)];
  if (!query.trim()) return () => prefix;
  // Keep the result identity stable across unrelated store changes and deltas without a hit.
  const cache = new WeakMap<UiMessage, readonly TranscriptMatch[]>();
  return (tail) => {
    if (!tail) return prefix;
    const cached = cache.get(tail);
    if (cached) return cached;
    const matches = [...findTranscript(transcriptSegments([tail]), query)];
    const results = matches.length ? prefix.concat(matches) : prefix;
    cache.set(tail, results);
    return results;
  };
}

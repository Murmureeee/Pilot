// @env all
import type { GitChange, GitStageSelection } from "@shared/contract";

import type { GitReviewFile } from "./types";

export function gitFileKey({ area, path }: Pick<GitReviewFile, "area" | "path">): string {
  return area + ":" + path;
}

export function expandedAfterStaging(
  current: ReadonlySet<string>,
  selection: GitStageSelection,
  areaRange: GitChange["area"] | undefined,
): Set<string> {
  const expanded = new Set(current);
  if (!selection.hunks) expanded.delete(gitFileKey(selection));
  const destination = selection.hunks ? selection.area : "staged";
  if (!areaRange || areaRange === destination)
    expanded.add(gitFileKey({ path: selection.path, area: destination }));

  return expanded;
}

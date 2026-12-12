// @env browser
import { useState } from "react";

import type { GitPatchSelection, GitStageSelection } from "@shared/contract";

import type { GitSelectionOptions, GitSelection } from "./types";

export function useGitSelection({
  composerId,
  busy,
  changes,
  liveChanges,
  onStaged,
  refresh,
}: GitSelectionOptions): GitSelection {
  const [selections, setSelections] = useState<GitPatchSelection[]>([]);
  const [staging, setStaging] = useState(false);
  const [selectingPath, setSelectingPath] = useState<string>();
  const [stageError, setStageError] = useState("");
  const staged = new Set(
    liveChanges?.filter((change) => change.area === "staged").map((change) => change.path),
  );
  const selected = selections.filter((item) => staged.has(item.path));
  const refreshSelection = (): void => {
    setSelections([]);
    refresh();
  };
  const select = (path: string, selection?: GitPatchSelection): void =>
    setSelections((current) => [
      ...current.filter((item) => item.path !== path),
      ...(selection ? [selection] : []),
    ]);
  const selectFile = async (path: string, checked: boolean): Promise<void> => {
    if (busy || staging || selectingPath) return;
    if (!checked) {
      select(path);
      return;
    }
    setSelectingPath(path);
    setStageError("");
    try {
      const diff = await window.pi.sessionGitDiff(composerId, { path, area: "staged", live: true });
      if (!diff.revision) throw new Error("此文件没有可用的差异预览。");
      select(path, { path, revision: diff.revision });
    } catch (cause) {
      setStageError(String(cause));
    } finally {
      setSelectingPath(undefined);
    }
  };
  const stage = async (selection: GitStageSelection): Promise<void> => {
    if (busy || staging) return;
    setStaging(true);
    setStageError("");
    try {
      await window.pi.sessionStageGit(composerId, selection);
      select(selection.path);
      const change = changes?.find(
        ({ area, path }) => area === selection.area && path === selection.path,
      );
      if (change?.previousPath) select(change.previousPath);
      onStaged(selection);
    } catch (cause) {
      setStageError(String(cause));
    } finally {
      refresh();
      setStaging(false);
    }
  };

  return {
    selected,
    staging,
    selectingPath,
    stageError,
    clearStageError: () => setStageError(""),
    refreshSelection,
    select,
    selectFile,
    stage,
  };
}

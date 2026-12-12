// @env browser
import type { JSX } from "react";

import { t, useLocale } from "@renderer/lib/i18n";
import { openWorkspaceReference } from "@renderer/stores/review";

import { WorkspaceMarkdownPreview } from "./workspace-markdown-preview";

export function DiffMarkdown({
  text,
  path,
  workingDirectory,
}: {
  text: string;
  path: string;
  workingDirectory: string;
}): JSX.Element {
  const locale = useLocale();
  return (
    <div data-diff-preview className="min-w-0 px-4 py-3 text-sm">
      {text ? (
        <WorkspaceMarkdownPreview
          content={text}
          path={path}
          onOpenReference={(reference) => void openWorkspaceReference(reference, workingDirectory)}
        />
      ) : (
        <span className="text-muted-foreground">{t("空文件", locale)}</span>
      )}
    </div>
  );
}

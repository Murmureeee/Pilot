// @env browser
import { cn } from "cn";
import { ArrowUpRightIcon } from "lucide-react";
import type { JSX, ReactNode } from "react";

import { t } from "@renderer/lib/i18n";
import type { FileDiffLine, Locale } from "@shared/contract";

export function DiffLineRow({
  line,
  locale,
  target,
  highlighted,
  withAction,
  lineAction,
  context,
  onOpenFile,
  onOpenLine,
}: {
  line: FileDiffLine;
  locale: Locale;
  target?: number;
  highlighted?: ReactNode;
  withAction?: boolean;
  lineAction?: ReactNode;
  context?: boolean;
  onOpenFile?(line: number): void;
  onOpenLine?(line: number): void;
}): JSX.Element {
  return (
    <tr
      data-diff-line={line.kind}
      data-git-context-line={context ? line.after : undefined}
      className={cn(
        line.kind === "added" && "bg-success/10 dark:bg-success/15",
        line.kind === "removed" && "bg-destructive/10 dark:bg-destructive/15",
      )}
    >
      {withAction && <td className="w-6 min-w-6">{lineAction}</td>}
      <td className="w-9 min-w-9 px-1.5 text-right text-muted-foreground tabular-nums select-none">
        {line.before}
      </td>
      <td className="w-9 min-w-9 px-1.5 text-right text-muted-foreground tabular-nums select-none">
        {target !== undefined && onOpenFile ? (
          <button
            type="button"
            data-diff-open-file-line={target}
            title={t("在文件标签打开第 {0} 行", locale, [target])}
            aria-label={t("在文件标签打开第 {0} 行", locale, [target])}
            className="rounded-sm underline underline-offset-2 outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onOpenFile(target)}
          >
            {line.after}
          </button>
        ) : (
          line.after
        )}
        {target !== undefined && onOpenLine && (
          <button
            type="button"
            title={t("在编辑器中打开第 {0} 行", locale, [target])}
            aria-label={t("在编辑器中打开第 {0} 行", locale, [target])}
            className="ms-1 inline-flex rounded-sm align-middle outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onOpenLine(target)}
          >
            <ArrowUpRightIcon aria-hidden="true" className="size-3" />
          </button>
        )}
      </td>
      <td
        className={cn(
          "w-5 min-w-5 text-center select-none",
          line.kind === "added" && "text-success",
          line.kind === "removed" && "text-destructive",
        )}
      >
        {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
      </td>
      <td className="pr-4 whitespace-pre">
        {line.text ? (highlighted ?? line.text) : " "}
        {line.noNewline && (
          <span className="ml-3 text-muted-foreground select-none">{t("末尾无换行", locale)}</span>
        )}
      </td>
    </tr>
  );
}

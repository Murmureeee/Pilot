// @env browser
import {
  BoxIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  ClipboardIcon,
  DiffIcon,
  EllipsisIcon,
  EyeOffIcon,
  FileIcon,
  ImageIcon,
  RefreshCwIcon,
  WrapTextIcon,
} from "lucide-react";
import { useState, type JSX } from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";
import type { DiffJumpFile } from "@renderer/lib/types";
import type { GitPatchRequest } from "@shared/contract";

import { DiffJump } from "./diff-jump";
import { useDiffView } from "./diff-view-context";

const OPTIONS = [
  ["fullFile", "加载完整文件", FileIcon],
  ["preview", "渲染预览", ImageIcon],
  ["wordDiff", "词级差异", DiffIcon],
  ["hideWhitespace", "隐藏空白字符", EyeOffIcon],
  ["hideImports", "隐藏导入内容", BoxIcon],
] as const;

const LAYOUTS = {
  auto: { next: "unified", label: "自动差异视图：改用统一差异视图", color: "bg-linear-to-br" },
  unified: { next: "split", label: "切换到拆分差异视图", color: "bg-linear-to-b" },
  split: { next: "auto", label: "将差异视图切换为自动布局", color: "bg-linear-to-r" },
} as const;

export function CopyPatchItem({
  composerId,
  request,
}: {
  composerId: string;
  request: GitPatchRequest;
}): JSX.Element {
  const locale = useLocale();
  const [copying, setCopying] = useState(false);
  const copy = async (): Promise<void> => {
    setCopying(true);
    try {
      const patch = await window.pi.sessionGitPatch(composerId, request);
      const marker = "PILOT_PATCH_" + crypto.randomUUID().replaceAll("-", "");
      await navigator.clipboard.writeText(
        `git apply <<'${marker}'\n${patch}${patch.endsWith("\n") ? "" : "\n"}${marker}`,
      );
      showFeedback("已复制 git apply 命令");
    } catch (cause) {
      showFeedbackError("无法复制 git apply 命令。", cause);
    } finally {
      setCopying(false);
    }
  };
  return (
    <DropdownMenuItem data-diff-option="copy" disabled={copying} onSelect={() => void copy()}>
      <ClipboardIcon aria-hidden="true" />
      {t("复制 git apply 命令", locale)}
    </DropdownMenuItem>
  );
}

export function DiffControls({
  files,
  expanded,
  onJump,
  onToggleAll,
  onRefresh,
  git,
}: {
  files: DiffJumpFile[];
  expanded: boolean;
  onJump(key: string): void;
  onToggleAll(): void;
  onRefresh(): void;
  git?: { composerId: string; request: GitPatchRequest };
}): JSX.Element {
  const locale = useLocale();
  const view = useDiffView()!;
  const layout = LAYOUTS[view.mode];
  const Collapse = expanded ? ChevronsDownUpIcon : ChevronsUpDownIcon;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton data-diff-options label={t("“变更”选项", locale)} className="rounded-full">
            <EllipsisIcon aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-55">
          <DropdownMenuGroup>
            {OPTIONS.map(([key, label, Icon]) => {
              if (!git && (key === "fullFile" || key === "preview")) return null;
              return (
                <DropdownMenuCheckboxItem
                  key={key}
                  data-diff-option={key}
                  checked={view[key]}
                  closeOnClick={false}
                  onCheckedChange={(checked) => view.update({ [key]: checked })}
                >
                  <Icon aria-hidden="true" />
                  {t(label, locale)}
                </DropdownMenuCheckboxItem>
              );
            })}
            {git && files.length > 0 && <CopyPatchItem {...git} />}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DiffJump files={files} onJump={onJump} />
      <IconButton label={t("刷新", locale)} onClick={onRefresh} className="rounded-full">
        <RefreshCwIcon aria-hidden="true" />
      </IconButton>
      <IconButton
        label={t("自动换行", locale)}
        data-diff-wrap-toggle
        aria-pressed={view.wrap}
        onClick={() => view.update({ wrap: !view.wrap })}
        className="rounded-full aria-pressed:bg-accent aria-pressed:text-foreground"
      >
        <WrapTextIcon aria-hidden="true" />
      </IconButton>
      <IconButton
        label={t(expanded ? "折叠全部差异" : "展开全部差异", locale)}
        disabled={!files.length}
        data-diff-collapse
        data-action={expanded ? "collapse" : "expand"}
        onClick={onToggleAll}
        className="rounded-full"
      >
        <Collapse aria-hidden="true" />
      </IconButton>
      <IconButton
        label={t(layout.label, locale)}
        data-diff-layout-toggle
        data-mode={view.mode}
        className="rounded-full"
        onClick={() => view.update({ mode: layout.next })}
      >
        <span
          aria-hidden="true"
          className="flex h-3.5 w-4 rounded-[3px] border border-current p-px"
        >
          <span
            className={`${layout.color} size-full rounded-[1px] from-destructive/60 from-50% to-success/60 to-50%`}
          />
        </span>
      </IconButton>
    </>
  );
}

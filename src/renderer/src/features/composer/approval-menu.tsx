// @env browser
import { cn } from "cn";
import { CheckIcon, ShieldCheckIcon } from "lucide-react";
import type { JSX } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { APPROVAL_MODE_OPTIONS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import { selectApprovalMode, selectComposerSettings, useAgentStore } from "@renderer/stores/agent";
import type { ApprovalMode } from "@shared/contract";

import { MODE_META, TONE_BADGE, TONE_TEXT } from "./constants";
import type { ApprovalMenuProps } from "./types";

export function ApprovalMenu({
  menu: toolbarMenu,
  setMenu: setToolbarMenu,
  onChange: changeApprovalMode,
}: ApprovalMenuProps): JSX.Element {
  const locale = useLocale();
  const defaultMode = useAgentStore((state) => state.settings?.approvalMode ?? "standard");
  const savedMode = useAgentStore((s) => selectComposerSettings(s).approvalMode);
  const mode = useAgentStore(selectApprovalMode);
  const modeMeta = MODE_META[mode];
  const ModeIcon = modeMeta.icon;

  return (
    <DropdownMenu
      open={toolbarMenu === "permissions"}
      onOpenChange={(open) =>
        setToolbarMenu((current) =>
          open ? "permissions" : current === "permissions" ? null : current,
        )
      }
    >
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={t(modeMeta.label, locale)}
            className={cn(
              "flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              TONE_BADGE[modeMeta.tone],
            )}
          />
        }
      >
        <ModeIcon className="size-3.5" />
        {t(modeMeta.label, locale)}
      </DropdownMenuTrigger>
      <output className="sr-only">
        {t("会话权限模式", locale)} {t(modeMeta.label, locale)}
      </output>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        className="max-w-[min(24rem,var(--available-width))] min-w-64"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="font-medium text-foreground">
            {t("会话权限模式", locale)}
          </DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => changeApprovalMode(null)}
            className="items-start gap-2.5 py-2"
          >
            <ShieldCheckIcon className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm leading-5">{t("跟随全局默认", locale)}</span>
              <span className="text-xs leading-4 text-muted-foreground">
                {t(APPROVAL_MODE_OPTIONS[defaultMode].label, locale)}
              </span>
            </span>
            {!savedMode && <CheckIcon className="mt-0.5 shrink-0" aria-hidden="true" />}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {(Object.keys(MODE_META) as ApprovalMode[]).map((m) => {
            const meta = MODE_META[m];
            const Icon = meta.icon;
            const current = savedMode === m;
            return (
              <DropdownMenuItem
                key={m}
                onClick={() => changeApprovalMode(m)}
                className="items-start gap-2.5 py-2"
              >
                <Icon className={cn("mt-0.5 size-4 shrink-0", TONE_TEXT[meta.tone])} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className={cn("text-sm leading-5", TONE_TEXT[meta.tone])}>
                    {t(meta.label, locale)}
                  </span>
                  <span className="text-xs leading-4 text-muted-foreground">
                    {t(meta.description, locale)}
                  </span>
                </div>
                {current && <CheckIcon className="mt-0.5 size-4 shrink-0" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

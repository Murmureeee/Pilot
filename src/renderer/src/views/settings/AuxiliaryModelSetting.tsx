// @env browser
import { ChevronDownIcon } from "lucide-react";
import { useId, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { displayProviderName, t, useLocale } from "@renderer/lib/i18n";
import type { SessionModelSelection } from "@shared/contract";

import type { DraftProvider } from "./types";

function modelValue(selection: SessionModelSelection): string {
  return JSON.stringify([selection.providerId, selection.modelId]);
}

export function AuxiliaryModelSetting({
  providers,
  selection,
  purpose = "auxiliary",
  disabled,
  onChange,
}: {
  providers: DraftProvider[];
  selection: SessionModelSelection | null;
  purpose?: "auxiliary" | "subtask";
  disabled: boolean;
  onChange(model: SessionModelSelection | null): void;
}): JSX.Element {
  const locale = useLocale();
  const helpId = useId();
  const title = t(purpose === "subtask" ? "子代理模型" : "辅助模型", locale);
  const help = t(
    purpose === "subtask"
      ? "用于执行子代理的项目调研，设置在下一次任务生效。"
      : "用于生成首轮会话标题和上下文压缩摘要。",
    locale,
  );
  const items = providers.flatMap((provider) =>
    provider.models.map((model) => {
      const option = { providerId: provider.id, modelId: model.id };
      return {
        selection: option,
        value: modelValue(option),
        name: model.name || model.id,
        providerName: displayProviderName(provider, locale),
      };
    }),
  );
  const value = selection ? modelValue(selection) : "";
  const follow = t(purpose === "subtask" ? "跟随当前会话" : "跟随当前模型", locale);
  const selected = items.find((item) => item.value === value);
  const unavailable = selection !== null && !selected;
  const label = selected?.name ?? selection?.modelId ?? follow;
  return (
    <div className="settings-row">
      <div className="min-w-0 flex-1 basis-48">
        <h3 className="text-sm font-medium">{title}</h3>
        <p id={helpId} className="text-xs leading-5 text-muted-foreground">
          {unavailable ? t("子代理模型已不可用。请更新配置或选回「跟随当前会话」。", locale) : help}
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="sm"
              variant="outline"
              className="max-w-full min-w-0"
              aria-label={title}
              aria-describedby={helpId}
              title={label}
              disabled={disabled || (!items.length && !selection)}
            />
          }
        >
          <span className="truncate">{label}</span>
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-(--available-width)">
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(next) =>
              onChange(items.find((item) => item.value === next)?.selection ?? null)
            }
          >
            <DropdownMenuRadioItem value="" closeOnClick>
              {follow}
            </DropdownMenuRadioItem>
            {items.length > 0 && <DropdownMenuSeparator />}
            {items.map((item) => (
              <DropdownMenuRadioItem
                className="items-start"
                key={item.value}
                value={item.value}
                closeOnClick
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate">{item.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {item.providerName}
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

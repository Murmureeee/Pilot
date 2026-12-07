// @env browser
import { useId, useRef, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { Input } from "@renderer/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { Textarea } from "@renderer/components/ui/textarea";
import { t } from "@renderer/lib/i18n";
import type { Locale } from "@shared/contract";
import type { McpRegistryField } from "@shared/discovery";

export function McpRegistryFields({
  fields,
  values,
  issues,
  locale,
  http,
  disabled,
  json,
  onChange,
  onOpenJson,
  onEditJson,
  onApplyJson,
  onCancelJson,
}: {
  fields: readonly McpRegistryField[];
  values: ReadonlyMap<string, string>;
  issues: ReadonlyMap<string, string>;
  locale: Locale;
  http: boolean;
  disabled: boolean;
  json: string | null;
  onChange(name: string, value: string): void;
  onOpenJson(): void;
  onEditJson(value: string): void;
  onApplyJson(): boolean;
  onCancelJson(): void;
}): JSX.Element {
  const prefix = useId();
  const jsonSummary = useRef<HTMLElement>(null);
  return (
    <div className="grid min-w-0 gap-3" data-mcp-registry-fields>
      {fields.map((field, index) => {
        const id = prefix + "-" + index;
        const issue = issues.get(field.name);
        const value = values.get(field.name) ?? "";
        const format = field.format !== "string" ? field.format : undefined;
        const hasHelp = Boolean(field.description || format || issue);
        const fieldDisabled = disabled || (json !== null && !field.secret);
        const access = {
          id,
          disabled: fieldDisabled,
          "aria-required": field.required || undefined,
          "aria-invalid": Boolean(issue) || undefined,
          "aria-describedby": hasHelp ? id + "-help" : undefined,
        };
        const choices = field.secret ? undefined : field.choices;
        const validChoice = choices?.includes(value);
        return (
          <div key={field.name} className="grid min-w-0 gap-1 text-xs">
            <label htmlFor={id} className="font-medium wrap-anywhere">
              {field.name}
              {field.required && <span aria-hidden="true"> *</span>}
            </label>
            {choices?.length ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Select
                  value={validChoice ? value : null}
                  disabled={fieldDisabled}
                  onValueChange={(next) => onChange(field.name, next ?? "")}
                >
                  <SelectTrigger {...access} className="max-w-full min-w-0">
                    <SelectValue placeholder={t("选择值", locale)} />
                  </SelectTrigger>
                  <SelectContent className="max-w-[calc(100vw-2rem)]">
                    <SelectGroup>
                      {choices.map((choice) => (
                        <SelectItem key={choice} value={choice}>
                          {choice}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {!field.required && value !== "" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={fieldDisabled}
                    onClick={() => onChange(field.name, "")}
                  >
                    {t("清空", locale)}
                  </Button>
                )}
              </div>
            ) : (
              <Input
                {...access}
                type={field.secret ? "password" : "text"}
                autoComplete={field.secret ? "new-password" : "off"}
                spellCheck={false}
                value={value}
                onChange={(event) => onChange(field.name, event.target.value)}
              />
            )}
            {hasHelp && (
              <div id={id + "-help"} className="grid gap-1 wrap-anywhere text-muted-foreground">
                {field.description && <p>{field.description}</p>}
                {format && <p>{t("格式 {0}", locale, [format])}</p>}
                {issue && (
                  <p className="text-destructive" role="alert">
                    {issue}
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
      <details
        className="text-xs"
        open={json !== null}
        onToggle={(event) => {
          if (event.currentTarget.open && json === null) onOpenJson();
          if (!event.currentTarget.open && json !== null) onCancelJson();
        }}
      >
        <summary ref={jsonSummary} className="cursor-pointer">
          {t("高级配置", locale)}
        </summary>
        {json !== null && (
          <div className="mt-2 grid min-w-0 gap-2">
            <label className="grid gap-1">
              {t(http ? "请求头（JSON）" : "环境变量（JSON）", locale)}
              <Textarea
                rows={3}
                spellCheck={false}
                disabled={disabled}
                value={json}
                onChange={(event) => onEditJson(event.target.value)}
              />
            </label>
            {fields.some((field) => field.secret) && (
              <p className="text-muted-foreground">{t("敏感字段请在上方表单填写。", locale)}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  if (onApplyJson()) jsonSummary.current?.focus();
                }}
              >
                {t("应用 JSON", locale)}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  onCancelJson();
                  jsonSummary.current?.focus();
                }}
              >
                {t("取消 JSON 编辑", locale)}
              </Button>
            </div>
          </div>
        )}
      </details>
    </div>
  );
}

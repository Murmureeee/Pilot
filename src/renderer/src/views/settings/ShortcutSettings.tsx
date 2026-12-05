// @env browser
import { PlusIcon, RotateCcwIcon, SearchIcon, XIcon } from "lucide-react";
import { useId, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Input } from "@renderer/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@renderer/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { SEND_KEY_LABELS, SHORTCUT_GROUPS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import {
  KEYBINDING_ACTIONS,
  formatKeybinding,
  keybindingFromEvent,
  keybindingsFor,
  validateKeybinding,
  type KeybindingAction,
} from "@renderer/lib/keybindings";
import { loadSendKey, saveSendKey } from "@renderer/lib/preferences";
import type { SendKey } from "@renderer/lib/types";
import { useKeybindingStore } from "@renderer/stores/keybindings";
import { GLOBAL_COMPOSER_SHORTCUT_LABEL } from "@shared/desktop-background";

import { SettingsGroup, SettingsItem } from "./SettingsGroup";

type KeybindingIssue = NonNullable<ReturnType<typeof validateKeybinding>>;

interface ShortcutEdit {
  action: KeybindingAction;
  label: string;
  index?: number;
  previous?: string;
  trigger: HTMLElement;
  fallback: HTMLButtonElement | null;
}

const actionsByLabel = new Map<string, KeybindingAction>(
  KEYBINDING_ACTIONS.map(({ id, label }) => [label, id]),
);

function issueText(issue: KeybindingIssue, locale: ReturnType<typeof useLocale>): string {
  if (issue.kind === "conflict") {
    const label = KEYBINDING_ACTIONS.find(({ id }) => id === issue.action)?.label ?? issue.action;
    return t("此组合键已分配给「{0}」。", locale, [t(label, locale)]);
  }
  if (issue.kind === "duplicate") return t("此操作已使用该组合键。", locale);
  if (issue.kind === "reserved") return t("此组合键已保留。", locale);
  return t("按下 Ctrl 或 Command 与另一个键。", locale);
}

function ShortcutCapture({
  edit,
  onClose,
  fallbackFocus,
}: {
  edit: ShortcutEdit;
  onClose(): void;
  fallbackFocus(): HTMLElement | null;
}): JSX.Element {
  const locale = useLocale();
  const overrides = useKeybindingStore((state) => state.overrides);
  const capture = useRef<HTMLInputElement>(null);
  const inputLabel = t("按下新的组合键", locale);
  const title = t(edit.index === undefined ? "添加快捷键" : "修改快捷键", locale);
  const errorId = useId();
  const [binding, setBinding] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [saveIssue, setSaveIssue] = useState<KeybindingIssue | null>(null);
  const conflict = binding ? validateKeybinding(binding, edit.action, overrides, edit.index) : null;
  const issue = saveIssue ?? conflict;
  const error = issue
    ? issueText(issue, locale)
    : invalid
      ? t("按下 Ctrl 或 Command 与另一个键。", locale)
      : null;
  const shown = binding ?? edit.previous;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        initialFocus={capture}
        finalFocus={() => {
          if (edit.trigger.isConnected) return edit.trigger;
          if (edit.fallback?.isConnected) return edit.fallback;
          return fallbackFocus();
        }}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{edit.label}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Input
            ref={capture}
            readOnly
            aria-label={inputLabel}
            placeholder={inputLabel}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            value={shown ? formatKeybinding(shown) : ""}
            className="font-mono"
            data-keybinding-capture
            onKeyDown={(event) => {
              const { key, ctrlKey, metaKey, altKey, shiftKey, repeat } = event;
              if (key === "Tab" && !ctrlKey && !metaKey && !altKey) return;
              if (key === "Escape" && !ctrlKey && !metaKey && !altKey && !shiftKey) return;
              event.preventDefault();
              event.stopPropagation();
              if (repeat || ["Control", "Meta", "Alt", "AltGraph", "Shift"].includes(key)) return;
              const next = keybindingFromEvent(event.nativeEvent);
              setBinding(next);
              setInvalid(!next);
              setSaveIssue(null);
            }}
          />
          {error && (
            <p
              id={errorId}
              role="alert"
              data-keybinding-conflict
              className="text-xs text-destructive"
            >
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("取消", locale)}
          </Button>
          <Button
            disabled={!binding || Boolean(error) || binding === edit.previous}
            onClick={() => {
              if (!binding) return;
              const problem = useKeybindingStore
                .getState()
                .setBinding(edit.action, binding, edit.index);
              if (problem) setSaveIssue(problem);
              else onClose();
            }}
          >
            {t("保存", locale)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShortcutRow({
  action,
  label,
  bindings,
  customized,
  onEdit,
}: {
  action?: KeybindingAction;
  label: string;
  bindings: readonly string[];
  customized: boolean;
  onEdit(edit: ShortcutEdit): void;
}): JSX.Element {
  const locale = useLocale();
  const add = useRef<HTMLButtonElement>(null);
  const [resetIssue, setResetIssue] = useState<KeybindingIssue | null>(null);

  return (
    <div className="settings-row gap-x-4 gap-y-2 py-2.5" data-keybinding-action={action}>
      <dt className="min-w-0 flex-1 basis-36 text-sm">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
        {bindings.map((binding, index) => {
          const display = action ? formatKeybinding(binding) : binding;
          if (!action) {
            return (
              <kbd
                key={binding}
                title={t("固定快捷键", locale)}
                className="rounded-md border bg-muted px-1.5 py-0.5 font-sans text-xs whitespace-nowrap text-muted-foreground"
              >
                {display}
              </kbd>
            );
          }
          return (
            <div key={binding} className="inline-flex items-center rounded-md border bg-muted">
              <Button
                variant="ghost"
                size="xs"
                data-keybinding-edit
                aria-label={t("修改快捷键", locale) + " " + display}
                onClick={(event) =>
                  onEdit({
                    action,
                    label,
                    index,
                    previous: binding,
                    trigger: event.currentTarget,
                    fallback: add.current,
                  })
                }
              >
                <kbd className="font-sans">{display}</kbd>
              </Button>
              <IconButton
                label={t("移除快捷键 {0}", locale, [display])}
                size="icon-xs"
                data-keybinding-remove
                onClick={() => {
                  useKeybindingStore.getState().removeBinding(action, index);
                  setResetIssue(null);
                  add.current?.focus();
                }}
              >
                <XIcon aria-hidden="true" />
              </IconButton>
            </div>
          );
        })}
        {action && (
          <>
            {bindings.length === 0 && (
              <span className="text-xs text-muted-foreground">{t("未分配", locale)}</span>
            )}
            <IconButton
              ref={add}
              label={t("添加快捷键", locale)}
              data-keybinding-add
              onClick={(event) =>
                onEdit({ action, label, trigger: event.currentTarget, fallback: add.current })
              }
            >
              <PlusIcon aria-hidden="true" />
            </IconButton>
            {customized && (
              <IconButton
                label={t("恢复此操作的默认快捷键", locale)}
                data-keybinding-reset
                onClick={() => {
                  const next = useKeybindingStore.getState().resetAction(action);
                  setResetIssue(next);
                  if (!next) add.current?.focus();
                }}
              >
                <RotateCcwIcon aria-hidden="true" />
              </IconButton>
            )}
          </>
        )}
      </dd>
      {customized && resetIssue && (
        <dd role="alert" data-keybinding-conflict className="basis-full text-xs text-destructive">
          {issueText(resetIssue, locale)}
        </dd>
      )}
    </div>
  );
}

export function ShortcutSettings(): JSX.Element {
  const locale = useLocale();
  const queryInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState<ShortcutEdit | null>(null);
  const [sendKey, setSendKey] = useState(loadSendKey);
  const overrides = useKeybindingStore((state) => state.overrides);
  const modEnter = sendKey === "mod-enter";
  const sendLabel = t("发送方式", locale);
  const sendItems = [
    { label: "发送消息", keys: modEnter ? "Ctrl+Enter" : "Enter" },
    { label: "换行", keys: modEnter ? "Enter" : "Shift+Enter" },
    { label: "全局唤起 Pilot（需启用）", keys: GLOBAL_COMPOSER_SHORTCUT_LABEL },
  ];
  const terms = query.normalize("NFKC").trim().toLowerCase().split(/\s+/).filter(Boolean);
  function matches(...values: string[]): boolean {
    const search = values.join(" ").normalize("NFKC").toLowerCase();
    return terms.every((term) => search.includes(term));
  }
  const groups = SHORTCUT_GROUPS.map((group, index) => ({
    label: t(group.label, locale),
    id: "settings-shortcuts-" + index,
    showSendKey:
      group.label === "输入框" && matches(sendLabel, t(SEND_KEY_LABELS[sendKey], locale)),
    items: (group.label === "输入框" ? [...sendItems, ...group.items] : group.items).flatMap(
      (item) => {
        const action = actionsByLabel.get(item.label);
        const label = t(item.label, locale);
        const bindings = action ? keybindingsFor(action, overrides) : [item.keys];
        const display = action ? bindings.map((binding) => formatKeybinding(binding)) : bindings;
        return matches(label, item.label, t(group.label, locale), ...display, ...bindings)
          ? [{ action, label, bindings, key: item.label }]
          : [];
      },
    ),
  })).filter(({ items, showSendKey }) => items.length || showSendKey);
  const searchLabel = t("搜索快捷键", locale);

  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InputGroup className="min-w-0 flex-1 basis-52">
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            ref={queryInput}
            type="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
        <Button
          variant="outline"
          size="sm"
          data-keybinding-reset-all
          disabled={Object.keys(overrides).length === 0}
          onClick={() => {
            useKeybindingStore.getState().resetAll();
            queryInput.current?.focus();
          }}
        >
          <RotateCcwIcon data-icon="inline-start" aria-hidden="true" />
          {t("恢复默认快捷键", locale)}
        </Button>
      </div>
      {groups.map(({ label: groupLabel, id, items, showSendKey }) => (
        <SettingsGroup key={id} id={id} title={groupLabel}>
          <div className="settings-list">
            {showSendKey && (
              <SettingsItem label={sendLabel} htmlFor="shortcut-settings-send-key">
                <Select
                  value={sendKey}
                  onValueChange={(value: SendKey | null) => {
                    if (!value) return;
                    saveSendKey(value);
                    setSendKey(value);
                  }}
                >
                  <SelectTrigger id="shortcut-settings-send-key" className="max-w-full">
                    <SelectValue>{t(SEND_KEY_LABELS[sendKey], locale)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end" alignItemWithTrigger={false}>
                    <SelectGroup>
                      {(Object.keys(SEND_KEY_LABELS) as SendKey[]).map((value) => (
                        <SelectItem key={value} value={value}>
                          {t(SEND_KEY_LABELS[value], locale)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </SettingsItem>
            )}
            {items.length > 0 && (
              <dl className="divide-y divide-border">
                {items.map(({ action, label, bindings, key }) => (
                  <ShortcutRow
                    key={key}
                    action={action}
                    label={label}
                    bindings={bindings}
                    customized={action !== undefined && overrides[action] !== undefined}
                    onEdit={setEdit}
                  />
                ))}
              </dl>
            )}
          </div>
        </SettingsGroup>
      ))}
      {groups.length === 0 && (
        <output className="text-sm text-muted-foreground">
          {t("未找到匹配的快捷键。", locale)}
        </output>
      )}
      {edit && (
        <ShortcutCapture
          edit={edit}
          onClose={() => setEdit(null)}
          fallbackFocus={() => queryInput.current}
        />
      )}
    </div>
  );
}

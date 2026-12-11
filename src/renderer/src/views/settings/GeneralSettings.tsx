// @env browser
import { ChevronDownIcon } from "lucide-react";
import { useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { Switch } from "@renderer/components/ui/switch";
import {
  COMMAND_SHELL_LABELS,
  CONVERSATION_DISPLAY_LABELS,
  SEND_KEY_LABELS,
} from "@renderer/lib/constants";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { loadSendKey, saveSendKey } from "@renderer/lib/preferences";
import { levelLabel } from "@renderer/lib/thinking-level";
import type { SendKey } from "@renderer/lib/types";
import { useAgentStore } from "@renderer/stores/agent";
import { CONVERSATION_DISPLAY_MODES, THINKING_LEVELS } from "@shared/constants";
import type { CommandShell, ConversationDisplayMode, PublicSettings } from "@shared/contract";

import { DesktopBackgroundSettings } from "./DesktopBackgroundSettings";
import { ExternalEditorSettings } from "./ExternalEditorSettings";
import { ProjectHookSettings } from "./ProjectHookSettings";
import { SettingsGroup, SettingsItem } from "./SettingsGroup";

function ToolEnvironmentForm({
  settings,
  isWindows,
}: {
  settings: PublicSettings;
  isWindows: boolean;
}): JSX.Element {
  const locale = useLocale();
  const saveToolEnvironment = useAgentStore((s) => s.saveToolEnvironment);
  const [directory, setDirectory] = useState(settings.workingDirectory);
  const [shell, setShell] = useState(settings.commandShell);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const directoryPicker = useRef<HTMLButtonElement>(null);
  const directoryChanged = directory !== settings.workingDirectory;
  const shellChanged = shell !== settings.commandShell;
  const dirty = directoryChanged || shellChanged;

  const updateDirectory = (value: string | null): void => {
    setDirectory(value);
    setSaved(false);
    setError(null);
  };

  const pickDirectory = async (): Promise<void> => {
    setPicking(true);
    try {
      const selected = await window.pi.pickWorkingDirectory(locale);
      if (selected !== null) updateDirectory(selected);
    } catch (cause) {
      showFeedbackError("无法选择工作目录。", cause);
    } finally {
      setPicking(false);
    }
  };

  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await saveToolEnvironment({
        workingDirectory: directoryChanged ? directory : undefined,
        commandShell: shellChanged ? shell : undefined,
      });
      setDirectory(useAgentStore.getState().settings?.workingDirectory ?? null);
      setSaved(true);
      showFeedback("已保存");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsGroup
      id="settings-workspace"
      title={t("工作环境", locale)}
      description={t("Agent 读写文件和运行命令的位置与方式。", locale)}
    >
      <div className="settings-list">
        <div className="settings-row">
          <div className="min-w-0 flex-1 basis-64">
            <h3 className="text-sm font-medium">{t("默认工作目录", locale)}</h3>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              {t("未关联项目时，文件工具和命令使用此目录。", locale)}
            </p>
            <p className="mt-1 text-xs wrap-anywhere select-text">
              {directory ?? t("用户主目录（默认）", locale)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              ref={directoryPicker}
              data-settings-target="默认工作目录"
              variant="outline"
              size="sm"
              disabled={picking || saving}
              focusableWhenDisabled
              className="aria-disabled:opacity-50"
              onClick={() => void pickDirectory()}
            >
              {t("选择目录", locale)}
            </Button>
            {directory !== null && (
              <Button
                variant="ghost"
                size="sm"
                disabled={picking || saving}
                onClick={() => {
                  directoryPicker.current?.focus({ preventScroll: true });
                  updateDirectory(null);
                }}
              >
                {t("恢复默认", locale)}
              </Button>
            )}
          </div>
        </div>
        {isWindows && (
          <div className="settings-row">
            <div className="min-w-0">
              <label htmlFor="command-shell" className="text-sm font-medium">
                {t("命令环境", locale)}
              </label>
              {shell === "bash" && (
                <p
                  id="command-shell-help"
                  className="mt-0.5 text-xs leading-5 text-muted-foreground"
                >
                  {t("Git Bash 需要 Git for Windows。", locale)}
                </p>
              )}
            </div>
            <Select
              value={shell}
              disabled={saving}
              onValueChange={(value: CommandShell | null) => {
                if (value === null) return;
                setShell(value);
                setSaved(false);
                setError(null);
              }}
            >
              <SelectTrigger
                id="command-shell"
                data-settings-target="命令环境"
                aria-describedby={shell === "bash" ? "command-shell-help" : undefined}
              >
                <SelectValue>{COMMAND_SHELL_LABELS[shell]}</SelectValue>
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                <SelectGroup>
                  {(Object.keys(COMMAND_SHELL_LABELS) as CommandShell[]).map((value) => (
                    <SelectItem key={value} value={value}>
                      {COMMAND_SHELL_LABELS[value]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {(dirty || saving || saved) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            size="sm"
            disabled={!dirty || picking || saving}
            focusableWhenDisabled
            className="aria-disabled:opacity-50"
            onClick={() => void save()}
          >
            {t(saving ? "保存中…" : "保存", locale)}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
    </SettingsGroup>
  );
}

function NotificationPreferences({ enabled }: { enabled: boolean }): JSX.Element {
  const locale = useLocale();
  const setNotificationsEnabled = useAgentStore((s) => s.setNotificationsEnabled);
  const [saving, setSaving] = useState(false);
  const save = async (checked: boolean): Promise<void> => {
    if (saving) return;
    setSaving(true);
    try {
      await setNotificationsEnabled(checked);
    } catch (cause) {
      showFeedbackError("操作失败，请重试。", cause);
    } finally {
      setSaving(false);
    }
  };

  const label = t("桌面通知", locale);
  return (
    <SettingsGroup id="settings-notifications" title={t("通知", locale)}>
      <div className="settings-list">
        <SettingsItem
          label={label}
          htmlFor="settings-desktop-notifications"
          description={t(
            "离开当前对话时提示待审批、完成和失败。Windows 同时提供任务栏提醒。",
            locale,
          )}
        >
          <Switch
            id="settings-desktop-notifications"
            data-settings-target="桌面通知"
            aria-label={label}
            aria-busy={saving || undefined}
            checked={enabled}
            onCheckedChange={(checked) => void save(checked)}
          />
        </SettingsItem>
      </div>
    </SettingsGroup>
  );
}

export function GeneralSettings({
  settings,
  isWindows,
}: {
  settings: PublicSettings;
  isWindows: boolean;
}): JSX.Element {
  const locale = useLocale();
  const saveSettings = useAgentStore((state) => state.saveSettings);
  const [sendKey, setSendKey] = useState<SendKey>(loadSendKey);
  const displayLabel = t(CONVERSATION_DISPLAY_LABELS[settings.conversationDisplay], locale);

  const selectDisplay = (conversationDisplay: ConversationDisplayMode | null): void => {
    if (!conversationDisplay) return;
    void saveSettings({ kind: "preferences", values: { conversationDisplay } }).catch((cause) =>
      showFeedbackError("无法保存对话显示。", cause),
    );
  };

  return (
    <div className="grid grid-cols-1 gap-9">
      <SettingsGroup id="settings-conversation" title={t("对话", locale)}>
        <div className="settings-list min-w-0">
          <SettingsItem
            label={t("对话显示", locale)}
            htmlFor="settings-conversation-display"
            description={t("选择对话中显示的思考与工具步骤。", locale)}
          >
            <Select value={settings.conversationDisplay} onValueChange={selectDisplay}>
              <SelectTrigger
                id="settings-conversation-display"
                data-settings-target="对话显示"
                className="max-w-full"
                title={displayLabel}
              >
                <SelectValue>{displayLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                <SelectGroup>
                  {CONVERSATION_DISPLAY_MODES.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {t(CONVERSATION_DISPLAY_LABELS[mode], locale)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </SettingsItem>
          <SettingsItem
            label={t("发送方式", locale)}
            htmlFor="settings-send-key"
            description={t("输入法组词时按 Enter 只确认候选词。", locale)}
          >
            <Select
              value={sendKey}
              onValueChange={(value: SendKey | null) => {
                if (!value) return;
                setSendKey(value);
                saveSendKey(value);
              }}
            >
              <SelectTrigger
                id="settings-send-key"
                data-settings-target="发送方式"
                className="max-w-full"
                title={t(SEND_KEY_LABELS[sendKey], locale)}
              >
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
          <ThinkingLevelSettings savedLevels={settings.thinkingLevels} />
        </div>
      </SettingsGroup>
      <ToolEnvironmentForm settings={settings} isWindows={isWindows} />
      <ProjectHookSettings projects={settings.projectHooks} shell={settings.commandShell} />
      <ExternalEditorSettings editor={settings.externalEditor} isWindows={isWindows} />
      <NotificationPreferences enabled={settings.notificationsEnabled} />
      <DesktopBackgroundSettings />
    </div>
  );
}

function ThinkingLevelSettings({
  savedLevels,
}: {
  savedLevels: PublicSettings["thinkingLevels"];
}): JSX.Element {
  const locale = useLocale();
  const saveSettings = useAgentStore((state) => state.saveSettings);
  const [draft, setDraft] = useState<PublicSettings["thinkingLevels"]>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();
  const levels = draft ?? savedLevels;
  const changed =
    levels.length !== savedLevels.length || levels.some((level, i) => level !== savedLevels[i]);

  const select = (next: PublicSettings["thinkingLevels"]): void => {
    setDraft(next);
    setSaved(false);
    setError(undefined);
  };

  const save = async (): Promise<void> => {
    setSaving(true);
    setError(undefined);
    try {
      await saveSettings({ kind: "preferences", values: { thinkingLevels: levels } });
      setDraft(undefined);
      setSaved(true);
      showFeedback("已保存");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-row items-start" data-thinking-level-settings>
      <div className="min-w-0 flex-1 basis-52">
        <label htmlFor="settings-thinking-levels" className="text-sm font-medium">
          {t("可用思考强度", locale)}
        </label>
        <p
          id="settings-thinking-levels-help"
          className="mt-0.5 text-xs leading-5 text-muted-foreground"
        >
          {t("选择聊天面板显示的档位。实际生效取决于模型支持。", locale)}
        </p>
        {error && (
          <p role="alert" className="text-xs wrap-anywhere text-destructive">
            {localizeError(error, locale)}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="settings-thinking-levels"
              data-settings-target="可用思考强度"
              aria-describedby="settings-thinking-levels-help"
              size="sm"
              variant="outline"
              disabled={saving}
            >
              {t("已选 {0} 档", locale, [levels.length])}
              <ChevronDownIcon data-icon="inline-end" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={() => select([...THINKING_LEVELS])}>
                {t("恢复默认", locale)}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {THINKING_LEVELS.map((level) => {
                const checked = levels.includes(level);
                return (
                  <DropdownMenuCheckboxItem
                    key={level}
                    checked={checked}
                    disabled={checked && levels.length === 1}
                    onCheckedChange={(enabled) =>
                      select(
                        THINKING_LEVELS.filter((item) =>
                          item === level ? enabled : levels.includes(item),
                        ),
                      )
                    }
                    closeOnClick={false}
                  >
                    {t(levelLabel(level), locale)}
                  </DropdownMenuCheckboxItem>
                );
              })}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {(changed || saving || saved) && (
          <Button
            size="sm"
            disabled={saving || !changed}
            focusableWhenDisabled
            className="aria-disabled:opacity-50"
            onClick={() => void save()}
          >
            {t(saving ? "保存中…" : "保存", locale)}
          </Button>
        )}
      </div>
    </div>
  );
}

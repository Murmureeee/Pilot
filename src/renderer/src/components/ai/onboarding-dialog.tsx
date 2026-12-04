// @env browser
// 首次启动引导向导（FR-5.7）：三步 provider → 连接 → 模型。
// 未保存草稿也支持目录浏览/连通性测试（settingsModelCatalog/testProvider 接受 ProviderInput）。
// 完成 = 把草稿追加进 providers 并激活（保留已有 provider）。
import { cn } from "cn";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, LoaderCircleIcon } from "lucide-react";
import { useId, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { Input } from "@renderer/components/ui/input";
import { PROVIDER_ENDPOINT_PLACEHOLDERS, PROVIDER_KIND_LABELS } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import { APP_NAME } from "@shared/constants";
import type {
  ModelCatalogEntry,
  ProviderInput,
  ProviderKind,
  ProviderTestResult,
} from "@shared/contract";
import {
  isHttpProviderBaseUrl,
  isLocalOpenAiProvider,
  isOpenAiProvider,
  modelCatalogInput,
} from "@shared/providers";

import { LocalProviderPresets } from "./local-provider-presets";

const KIND_OPTIONS: { kind: ProviderKind; desc: string }[] = [
  {
    kind: "openai-compatible",
    desc: "Ollama / LM Studio / 中转站，填 Base URL + Key",
  },
  {
    kind: "openai-responses",
    desc: "连接使用 Responses API 的服务",
  },
  { kind: "anthropic", desc: "使用 Claude 官方接口或兼容的中转地址" },
  { kind: "gemini", desc: "使用 Gemini 官方接口或兼容的中转地址" },
  { kind: "faux", desc: "内置演示模型，离线体验完整对话与工具流" },
];

const STEPS = ["选择类型", "连接信息", "选择模型"];

export function OnboardingDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose(): void;
}): JSX.Element {
  const locale = useLocale();
  const uid = useId();
  const saveSettings = useAgentStore((s) => s.saveSettings);
  const settings = useAgentStore((s) => s.settings);
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState<ProviderKind>("faux");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [modelId, setModelId] = useState("");
  const [testResult, setTestResult] = useState<ProviderTestResult | "loading" | null>(null);
  const [catalog, setCatalog] = useState<{
    loading: boolean;
    error?: string;
    entries: ModelCatalogEntry[];
  }>({ loading: false, entries: [] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connectionRevision = useRef(0);

  const updateConnection = (): void => {
    connectionRevision.current += 1;
    setCatalog({ loading: false, entries: [] });
    setTestResult(null);
  };

  const updateBaseUrl = (value: string): void => {
    if (value.trim() !== baseUrl.trim()) updateConnection();
    setBaseUrl(value);
  };

  const reset = (): void => {
    updateConnection();
    setStep(1);
    setKind("faux");
    setBaseUrl("");
    setApiKey("");
    setModelId("");
    setError(null);
  };

  const kindLabel = (kind: ProviderKind): string =>
    t(kind === "faux" ? "本地演示（无需 Key）" : PROVIDER_KIND_LABELS[kind], locale);
  const draft = (): ProviderInput => {
    const selectedId = modelId.trim() || (kind === "faux" ? "faux-default" : "");
    const entry = catalog.entries.find(({ id }) => id === selectedId);
    return {
      id: `onboarding-${Date.now()}`,
      kind,
      name: kindLabel(kind),
      baseUrl: kind === "faux" ? undefined : baseUrl.trim() || undefined,
      modelId: selectedId,
      models: entry ? [entry] : undefined,
      apiKey: apiKey.trim() || undefined,
    };
  };

  const runTest = async (): Promise<void> => {
    const revision = connectionRevision.current;
    setTestResult("loading");
    try {
      const result = await window.pi.testProvider(draft());
      if (revision === connectionRevision.current) setTestResult(result);
    } catch (err: unknown) {
      if (revision !== connectionRevision.current) return;
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        latencyMs: 0,
      });
    }
  };

  const openCatalog = async (): Promise<void> => {
    const revision = connectionRevision.current;
    setCatalog({ loading: true, entries: [] });
    try {
      const entries = await window.pi.modelCatalog(draft());
      if (revision === connectionRevision.current) setCatalog({ loading: false, entries });
    } catch (err: unknown) {
      if (revision !== connectionRevision.current) return;
      setCatalog({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        entries: [],
      });
    }
  };

  const finish = (): void => {
    setSaving(true);
    setError(null);
    const d = draft();
    // 已有 provider 原样保留（key 由主进程保留），追加草稿并激活
    const existing: ProviderInput[] = (settings?.providers ?? []).map((p) => ({
      id: p.id,
      kind: p.kind,
      name: p.name,
      baseUrl: p.baseUrl,
      modelId: p.modelId,
      models: modelCatalogInput(p.models),
    }));
    void saveSettings({
      providers: [...existing, d],
      activeProviderId: d.id,
    })
      .then(() => {
        setSaving(false);
        reset();
        onClose();
      })
      .catch((err: unknown) => {
        setSaving(false);
        setError(err instanceof Error ? err.message : String(err));
      });
  };

  const localProvider = isLocalOpenAiProvider({ kind, baseUrl });
  const openAi = isOpenAiProvider(kind);
  const invalidEndpoint = Boolean(baseUrl.trim() && !isHttpProviderBaseUrl(baseUrl));
  const canNext =
    step === 1 ||
    (step === 2 &&
      (kind === "faux" ||
        (!invalidEndpoint &&
          (!openAi || baseUrl.trim().length > 0) &&
          (localProvider || apiKey.trim().length > 0)))) ||
    (step === 3 && (kind === "faux" || modelId.trim().length > 0));

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent closeLabel={t("关闭", locale)} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("开始配置 {0}", locale, [APP_NAME])}</DialogTitle>
          <DialogDescription>
            {t("第 {0}/3 步 · {1}——配置一个模型提供方即可开始对话", locale, [
              step,
              t(STEPS[step - 1], locale),
            ])}
          </DialogDescription>
        </DialogHeader>

        {/* 步骤指示器：完成步打 ✓ */}
        <div className="flex items-center gap-2">
          {STEPS.map((label, i) => (
            <div key={label} className="flex min-w-0 flex-1 items-center gap-1.5">
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-full border text-xs text-muted-foreground",
                  step > i + 1 && "border-emerald-500 text-emerald-600 dark:text-emerald-400",
                  step === i + 1 && "border-foreground text-foreground",
                )}
              >
                {step > i + 1 ? <CheckIcon className="size-3" /> : i + 1}
              </span>
              <span
                className={cn(
                  "truncate text-xs",
                  step === i + 1 ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {t(label, locale)}
              </span>
            </div>
          ))}
        </div>

        {step === 1 && (
          <div className="grid gap-2">
            {KIND_OPTIONS.map((o) => (
              <button
                key={o.kind}
                type="button"
                onClick={() => {
                  if (o.kind === kind) return;
                  setKind(o.kind);
                  setBaseUrl("");
                  setApiKey("");
                  setModelId(o.kind === "faux" ? "faux-default" : "");
                  updateConnection();
                }}
                className={cn(
                  "flex items-center gap-3 rounded-xl border border-border/70 px-3 py-2.5 text-left transition-colors hover:bg-accent",
                  kind === o.kind && "bg-accent",
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm">{kindLabel(o.kind)}</p>
                  <p className="text-xs text-muted-foreground">{t(o.desc, locale)}</p>
                </div>
                {kind === o.kind && <CheckIcon className="size-4 shrink-0 text-foreground" />}
              </button>
            ))}
          </div>
        )}

        {step === 2 && (
          <div className="grid gap-3">
            {kind === "faux" ? (
              <p className="text-sm text-muted-foreground">
                {t(
                  "演示模型无需任何配置。发送「演示」可体验工具调用，发送「计划演示」可查看任务计划。",
                  locale,
                )}
              </p>
            ) : (
              <>
                <div className="grid gap-1 text-xs text-muted-foreground">
                  <label htmlFor={uid + "-endpoint"}>
                    {openAi ? "Base URL" : t("Base URL（可选）", locale)}
                  </label>
                  <Input
                    id={uid + "-endpoint"}
                    aria-label="Base URL"
                    aria-invalid={invalidEndpoint}
                    aria-describedby={invalidEndpoint ? uid + "-endpoint-error" : undefined}
                    value={baseUrl}
                    placeholder={PROVIDER_ENDPOINT_PLACEHOLDERS[kind]}
                    onChange={(event) => updateBaseUrl(event.target.value)}
                  />
                  {invalidEndpoint && (
                    <p id={uid + "-endpoint-error"} className="text-destructive">
                      {t("请输入 HTTP 或 HTTPS 地址。", locale)}
                    </p>
                  )}
                  {kind === "openai-compatible" && (
                    <LocalProviderPresets onSelect={updateBaseUrl} />
                  )}
                </div>
                <div className="grid gap-1 text-xs text-muted-foreground">
                  <span>{localProvider ? t("API Key（本地可选）", locale) : "API Key"}</span>
                  <Input
                    type="password"
                    value={apiKey}
                    placeholder="sk-…"
                    onChange={(event) => {
                      if (event.target.value.trim() !== apiKey.trim()) updateConnection();
                      setApiKey(event.target.value);
                    }}
                  />
                </div>
              </>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="grid gap-3">
            {kind === "faux" ? (
              <p className="text-sm text-muted-foreground">faux-default</p>
            ) : (
              <>
                <div className="grid gap-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-2">
                    {t("模型 ID", locale)}
                    <button
                      type="button"
                      onClick={() => void openCatalog()}
                      className="rounded-md px-1.5 py-0.5 font-normal text-foreground transition-colors hover:bg-accent"
                    >
                      {t("浏览模型目录", locale)}
                    </button>
                  </span>
                  <Input
                    value={modelId}
                    placeholder={t("模型 ID", locale)}
                    onChange={(e) => setModelId(e.target.value)}
                  />
                </div>
                {catalog.loading && (
                  <p className="text-xs text-muted-foreground">{t("加载中…", locale)}</p>
                )}
                {catalog.error && (
                  <p className="rounded-md bg-destructive/10 px-2 py-1.5 font-mono text-xs text-destructive">
                    {localizeError(catalog.error, locale)}
                  </p>
                )}
                {catalog.entries.length > 0 && (
                  <div className="max-h-48 overflow-y-auto rounded-xl border border-border/70">
                    {catalog.entries.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setModelId(m.id)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                      >
                        <span className="min-w-0 flex-1 truncate">{m.id}</span>
                        {modelId === m.id && (
                          <CheckIcon className="size-3.5 shrink-0 text-foreground" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!modelId.trim() || testResult === "loading"}
                    onClick={() => void runTest()}
                  >
                    {testResult === "loading" ? t("加载中…", locale) : t("测试连接", locale)}
                  </Button>
                  {testResult && testResult !== "loading" && (
                    <span
                      className={cn(
                        "text-xs",
                        testResult.ok
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-destructive",
                      )}
                    >
                      {testResult.ok
                        ? t("连接正常 · {0}ms", locale, [testResult.latencyMs])
                        : t("连接失败：{0}", locale, [
                            localizeError(testResult.error ?? "未知错误", locale),
                          ])}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {error && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive">
            {localizeError(error, locale)}
          </p>
        )}

        <div className="flex items-center justify-between">
          <Button
            variant="ghost"
            size="sm"
            disabled={step === 1}
            onClick={() => setStep((s) => s - 1)}
          >
            <ArrowLeftIcon /> {t("上一步", locale)}
          </Button>
          {step < 3 ? (
            <Button size="sm" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>
              {t("下一步", locale)} <ArrowRightIcon />
            </Button>
          ) : (
            <Button size="sm" disabled={!canNext || saving} onClick={finish}>
              {saving ? (
                <>
                  <LoaderCircleIcon className="animate-spin" /> {t("保存中…", locale)}
                </>
              ) : (
                <>
                  <CheckIcon /> {t("完成配置", locale)}
                </>
              )}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// @env browser
import { ChevronRightIcon, ShieldAlertIcon } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import type { RunRef } from "@shared/contract";
import type { ProjectTrustDecision, ProjectTrustRequest } from "@shared/project-config";

import { ComposerRequestCard } from "./composer-request-card";
import { ProjectConfigEntries } from "./project-config-details";

export function ProjectTrustCard({
  request,
  run,
}: {
  request: ProjectTrustRequest;
  run: RunRef;
}): JSX.Element {
  const locale = useLocale();
  const respondProjectTrust = useAgentStore((s) => s.respondProjectTrust);
  const abort = useAgentStore((s) => s.abort);
  const card = useRef<HTMLElement>(null);
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active.getClientRects().length === 0)
      card.current?.focus({ preventScroll: true });
  }, []);

  const respond = async (decision: ProjectTrustDecision): Promise<void> => {
    if (responding) return;
    setResponding(true);
    setError(null);
    try {
      await respondProjectTrust(run, request.requestId, decision);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setResponding(false);
    }
  };

  return (
    <ComposerRequestCard
      ref={card}
      tabIndex={-1}
      data-project-trust-card
      icon={ShieldAlertIcon}
      heading={t(
        request.trust === "changed" ? "项目配置已更改，请重新确认" : "是否信任此项目的配置？",
        locale,
      )}
      description={
        <>
          <p>
            {t("项目目录", locale)} <bdi className="font-mono">{request.directory}</bdi>
          </p>
          <p>{t("信任后，服务可在任务中启动，授权规则与验证命令会在此项目中生效。", locale)}</p>
          <p>
            {t("涉及 {0} 个 MCP 服务、{1} 条授权规则和 {2} 条验证命令。", locale, [
              request.mcpServers.length,
              request.toolRules.length,
              Object.values(request.verification).filter(Boolean).length,
            ])}
          </p>
          {request.issues.length > 0 && (
            <p className="text-destructive">{t("部分项目配置无法加载", locale)}</p>
          )}
        </>
      }
      error={
        error && (
          <>
            {t("操作失败，请重试。", locale)} {localizeError(error, locale)}
          </>
        )
      }
      secondaryActions={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={responding}
          onClick={() => abort(run)}
        >
          {t("停止任务", locale)}
        </Button>
      }
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={responding}
            aria-keyshortcuts="Escape"
            onClick={() => void respond("skip")}
          >
            {t("本次不加载", locale)}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={responding}
            onClick={() => void respond("trust")}
          >
            {t("信任项目配置", locale)}
          </Button>
        </>
      }
    >
      <Collapsible defaultOpen={request.issues.length > 0}>
        <CollapsibleTrigger render={<Button size="sm" variant="ghost" className="group" />}>
          <ChevronRightIcon data-icon="inline-start" className="group-aria-expanded:rotate-90" />
          {t("项目配置详情", locale)}
        </CollapsibleTrigger>
        <CollapsibleContent className="px-1 py-2">
          <ProjectConfigEntries config={request} />
        </CollapsibleContent>
      </Collapsible>
    </ComposerRequestCard>
  );
}

// @env browser
import type { JSX } from "react";

import { t, useLocale } from "@renderer/lib/i18n";
import type { WorkspaceSearchPage } from "@shared/contract";

export function WorkspaceSearchStatus({ page }: { page: WorkspaceSearchPage }): JSX.Element {
  const locale = useLocale();
  return (
    <p role="status" className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      <span
        data-workspace-search-scanned={page.scanned}
        data-workspace-search-scan-complete={page.scanComplete}
      >
        {t(page.scanComplete ? "已扫描 {0} 项" : "已扫描 {0} 项，范围受限", locale, [page.scanned])}
      </span>
      <span
        data-workspace-search-visible={page.entries.length}
        data-workspace-search-matched={page.matched}
      >
        {t("已显示 {0} / {1} 条结果", locale, [page.entries.length, page.matched])}
      </span>
    </p>
  );
}

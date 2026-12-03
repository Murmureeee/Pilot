// @env browser
import type {
  MarketplaceMcpServer,
  McpRegistryConnection,
  SkillMarketplaceEntry,
} from "@shared/discovery";
import type { GitPluginSource, ImportedPluginInfo } from "@shared/imports";

export const MARKETPLACE_PLUGIN_STATE = {
  none: "已停用",
  some: "部分启用",
  all: "已启用",
} as const;

function repositoryKey(location: string): string {
  const url = URL.parse(location);
  return url?.protocol === "https:" && url.host === "github.com"
    ? url.origin +
        url.pathname
          .replace(/\/$/, "")
          .replace(/\.git$/i, "")
          .toLowerCase()
    : (url?.href ?? location);
}

export function installedMarketplacePlugin(
  plugins: readonly ImportedPluginInfo[],
  origin: GitPluginSource,
): ImportedPluginInfo | undefined {
  const matches = plugins.filter(
    ({ packageSource }) =>
      packageSource?.kind === "git" &&
      repositoryKey(packageSource.location) === repositoryKey(origin.location) &&
      (packageSource.path ?? "") === (origin.path ?? "") &&
      packageSource.ref === origin.ref &&
      packageSource.sha === origin.sha &&
      packageSource.skill === origin.skill,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function installedMarketplaceSkill(
  plugins: readonly ImportedPluginInfo[],
  { id, source }: SkillMarketplaceEntry,
): ImportedPluginInfo | undefined {
  const normalized = (value: string): string =>
    value
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, "-");
  const skill = normalized(id.slice(source.length + 1));
  const repository = repositoryKey("https://github.com/" + source);
  const matches = plugins.filter(
    ({ source: format, packageSource }) =>
      format === "skill" &&
      packageSource?.kind === "git" &&
      repositoryKey(packageSource.location) === repository &&
      packageSource.skill &&
      normalized(packageSource.skill) === skill,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function installedMarketplaceMcp(
  servers: readonly MarketplaceMcpServer[],
  { key, transport }: McpRegistryConnection,
): MarketplaceMcpServer | undefined {
  const recorded = servers.find((server) => server.registryKey === key);
  if (recorded) return recorded;
  const matching = servers.filter(
    (server) =>
      !server.registryKey && JSON.stringify(server.transport) === JSON.stringify(transport),
  );
  return matching.length === 1 ? matching[0] : undefined;
}

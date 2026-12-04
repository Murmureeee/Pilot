// @env browser
import type { Locale } from "@shared/contract";

import {
  SETTINGS_SEARCH_TARGETS,
  SETTINGS_SECTION_DESCRIPTIONS,
  SETTINGS_SECTION_KEYWORDS,
  SETTINGS_SECTION_LABELS,
} from "./constants";
import { t } from "./i18n";
import type { SettingsSection } from "./types";

export function normalizeSettingsQuery(text: string): string {
  return text.trim().normalize("NFKC").toLowerCase();
}

export function matchSettings(
  section: SettingsSection,
  query: string,
  locale: Locale,
): { target?: string } | undefined {
  if (!query) return {};
  const terms = (key: string): string[] => [key, t(key, locale)].map(normalizeSettingsQuery);
  const sectionTerms = [
    normalizeSettingsQuery(section),
    ...terms(SETTINGS_SECTION_LABELS[section]),
    ...terms(SETTINGS_SECTION_DESCRIPTIONS[section]),
  ];
  const keywords = SETTINGS_SECTION_KEYWORDS[section].flatMap(terms);
  if (sectionTerms.includes(query) || keywords.includes(query)) return {};

  let target: string | undefined;
  let score = 0;
  for (const [key, aliases] of Object.entries(SETTINGS_SEARCH_TARGETS[section] ?? {})) {
    for (const term of [key, ...aliases].flatMap(terms)) {
      const rank = term === query ? 3 : term.startsWith(query) ? 2 : term.includes(query) ? 1 : 0;
      if (rank > score) {
        target = key;
        score = rank;
      }
    }
  }
  if (target) return { target };
  if ([...sectionTerms, ...keywords].some((term) => term.includes(query))) return {};
}

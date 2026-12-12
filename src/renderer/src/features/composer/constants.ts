// @env browser
import { EyeIcon, ShieldCheckIcon, ZapIcon } from "lucide-react";

import { APPROVAL_MODE_OPTIONS, PERMISSION_ATTENTION_TEXT } from "@renderer/lib/constants";
import type { ApprovalMode } from "@shared/contract";

import type { ModeTone } from "./types";

export const MODE_META: Record<
  ApprovalMode,
  { label: string; description: string; icon: typeof ShieldCheckIcon; tone: ModeTone }
> = {
  standard: {
    ...APPROVAL_MODE_OPTIONS.standard,
    icon: ShieldCheckIcon,
    tone: "neutral",
  },
  "read-only": {
    ...APPROVAL_MODE_OPTIONS["read-only"],
    icon: EyeIcon,
    tone: "neutral",
  },
  "full-access": {
    ...APPROVAL_MODE_OPTIONS["full-access"],
    icon: ZapIcon,
    tone: "amber",
  },
};

export const TONE_TEXT: Record<ModeTone, string> = {
  neutral: "",
  amber: PERMISSION_ATTENTION_TEXT,
};

export const TONE_BADGE: Record<ModeTone, string> = {
  neutral: "bg-muted text-foreground hover:bg-accent",
  amber: "bg-warning/10 text-warning hover:bg-warning/20",
};

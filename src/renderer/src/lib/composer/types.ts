// @env browser
import type { ComposerTrigger } from "../types";

export interface ComposerSelection {
  caret: Range;
  trigger: (ComposerTrigger & { range: Range }) | null;
}

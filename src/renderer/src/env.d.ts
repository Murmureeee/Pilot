// @env browser
import type { PiApi } from "@shared/api";

declare global {
  const PILOT_CHAT_PROFILING: boolean;

  interface Window {
    pi: PiApi;
  }
}

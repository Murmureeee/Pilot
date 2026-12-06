// @env node
import type { ProjectRelocationPreview } from "../../shared/project-relocation";

export interface RelocationPlan {
  preview: ProjectRelocationPreview;
  recordsKey: string;
  directoryKey: string;
}

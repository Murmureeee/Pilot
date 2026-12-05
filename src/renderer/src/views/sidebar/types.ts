// @env browser
import type { HTMLAttributes } from "react";

export interface SidebarRowOrder {
  drag: HTMLAttributes<HTMLDivElement>;
  dragging?: boolean;
  placement?: "before" | "after";
  moveUp?: () => void;
  moveDown?: () => void;
}

export interface SidebarDragItem {
  scope: string;
  id: string;
}

export interface SidebarDropTarget extends SidebarDragItem {
  placement: "before" | "after";
}

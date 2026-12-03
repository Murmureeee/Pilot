// @env browser
import { cloneElement, type ReactElement, type ReactNode } from "react";

export interface RadixRenderProps {
  render?: ReactElement<{ children?: ReactNode }>;
  nativeButton?: boolean;
}

export function radixRender(render: RadixRenderProps["render"], children: ReactNode): ReactNode {
  if (!render) return children;
  return children === undefined ? render : cloneElement(render, undefined, children);
}

export function cancellableChange(
  callback: ((details: { cancel(): void }) => void) | undefined,
): boolean {
  let cancelled = false;
  callback?.({
    cancel: () => {
      cancelled = true;
    },
  });
  return !cancelled;
}

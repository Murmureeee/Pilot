import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import * as React from "react";

import { FeedbackBar } from "@renderer/components/ai/feedback-bar";
import { Button } from "@renderer/components/ui/button";

import { cancellableChange, radixRender, type RadixRenderProps } from "./radix-render";

type DialogFocus =
  | boolean
  | React.RefObject<HTMLElement | null>
  | (() => boolean | HTMLElement | null | void);

const DialogLifecycle = React.createContext<
  | React.RefObject<{
      open: boolean;
      disablePointerDismissal: boolean;
      onOpenChangeComplete?: (open: boolean) => void;
    }>
  | undefined
>(undefined);
const DialogShowsFeedback = React.createContext(false);

function resolveFocus(target: DialogFocus | undefined): boolean | HTMLElement | null | void {
  if (typeof target === "function") return target();
  return typeof target === "object" ? target.current : target;
}

function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  onOpenChangeComplete,
  disablePointerDismissal = false,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Root>, "onOpenChange"> & {
  onOpenChange?: (open: boolean, details: { cancel(): void }) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  disablePointerDismissal?: boolean;
}) {
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen ?? false);
  const shown = open ?? internalOpen;
  const lifecycle = React.useRef({ open: shown, disablePointerDismissal, onOpenChangeComplete });
  React.useLayoutEffect(() => {
    lifecycle.current = { open: shown, disablePointerDismissal, onOpenChangeComplete };
    return () => {
      // A caller can dismiss the dialog by unmounting its root. Radix restores focus afterward.
      lifecycle.current = {
        open: false,
        disablePointerDismissal: false,
        onOpenChangeComplete: undefined,
      };
    };
  }, [shown, disablePointerDismissal, onOpenChangeComplete]);
  return (
    <DialogLifecycle.Provider value={lifecycle}>
      <DialogPrimitive.Root
        data-slot="dialog"
        open={shown}
        onOpenChange={(next) => {
          if (cancellableChange(onOpenChange && ((details) => onOpenChange(next, details)))) {
            setInternalOpen(next);
          }
        }}
        {...props}
      />
    </DialogLifecycle.Provider>
  );
}

function DialogTrigger({
  render,
  nativeButton: _nativeButton,
  children,
  asChild = !!render,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger> & RadixRenderProps) {
  return (
    <DialogPrimitive.Trigger data-slot="dialog-trigger" asChild={asChild} {...props}>
      {radixRender(render, children)}
    </DialogPrimitive.Trigger>
  );
}

function DialogPortal(props: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({
  render,
  nativeButton: _nativeButton,
  children,
  asChild = !!render,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close> & RadixRenderProps) {
  return (
    <DialogPrimitive.Close data-slot="dialog-close" asChild={asChild} {...props}>
      {radixRender(render, children)}
    </DialogPrimitive.Close>
  );
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-overlay/30 duration-100 supports-backdrop-filter:backdrop-blur-sm motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  showOperationFeedback = false,
  closeLabel = "Close",
  layout = "default",
  initialFocus,
  finalFocus,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onPointerDownOutside,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  showOperationFeedback?: boolean;
  closeLabel?: string;
  layout?: "default" | "scrollable";
  initialFocus?: DialogFocus;
  finalFocus?: DialogFocus;
}) {
  const lifecycle = React.useContext(DialogLifecycle);
  const opener = React.useRef<HTMLElement | null>(null);
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-6 rounded-[min(var(--radius-4xl),24px)] bg-popover p-6 text-sm text-popover-foreground shadow-xl ring-1 ring-foreground/5 duration-100 outline-none motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-95 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 sm:max-w-md dark:ring-foreground/10",
          layout === "scrollable" &&
            "max-h-[calc(100dvh-2rem)] min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-4 [&>[data-slot=dialog-header]]:pe-9",
          className,
        )}
        onOpenAutoFocus={(event) => {
          opener.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          onOpenAutoFocus?.(event);
          if (!event.defaultPrevented) {
            const target = resolveFocus(initialFocus);
            if (target === false || target instanceof HTMLElement) event.preventDefault();
            if (target instanceof HTMLElement) target.focus();
          }
          lifecycle?.current.onOpenChangeComplete?.(true);
        }}
        onCloseAutoFocus={(event) => {
          if (lifecycle?.current.open) return;
          onCloseAutoFocus?.(event);
          if (!event.defaultPrevented) {
            const target = resolveFocus(finalFocus);
            const element = target instanceof HTMLElement ? target : opener.current;
            if (target === false || element?.isConnected) event.preventDefault();
            if (target !== false && element?.isConnected) element.focus();
          }
          lifecycle?.current.onOpenChangeComplete?.(false);
        }}
        onPointerDownOutside={(event) => {
          if (lifecycle?.current.disablePointerDismissal) event.preventDefault();
          onPointerDownOutside?.(event);
        }}
        {...props}
      >
        <DialogShowsFeedback.Provider value={showOperationFeedback}>
          {children}
        </DialogShowsFeedback.Provider>
        {showCloseButton && (
          <DialogClose asChild>
            <Button variant="ghost" className="absolute top-4 right-4 bg-secondary" size="icon-sm">
              <XIcon />
              <span className="sr-only">{closeLabel}</span>
            </Button>
          </DialogClose>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, children, ...props }: React.ComponentProps<"div">) {
  const showOperationFeedback = React.useContext(DialogShowsFeedback);
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1.5", showOperationFeedback && "relative", className)}
      {...props}
    >
      {children}
      {showOperationFeedback && <FeedbackBar dialog />}
    </div>
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogClose asChild>
          <Button variant="outline">Close</Button>
        </DialogClose>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-base leading-none font-medium", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};

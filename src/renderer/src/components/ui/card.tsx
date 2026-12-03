import { cn } from "cn";
import type { ComponentProps, JSX } from "react";

function Card({ className, ...props }: ComponentProps<"div">): JSX.Element {
  return (
    <div
      data-slot="card"
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border bg-card p-3 text-sm text-card-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: ComponentProps<"div">): JSX.Element {
  return <div data-slot="card-header" className={cn("grid gap-1", className)} {...props} />;
}

function CardTitle({ className, ...props }: ComponentProps<"h3">): JSX.Element {
  return <h3 data-slot="card-title" className={cn("font-medium", className)} {...props} />;
}

function CardDescription({ className, ...props }: ComponentProps<"p">): JSX.Element {
  return (
    <p
      data-slot="card-description"
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

function CardFooter({ className, ...props }: ComponentProps<"div">): JSX.Element {
  return <div data-slot="card-footer" className={cn("flex items-center", className)} {...props} />;
}

export { Card, CardHeader, CardTitle, CardDescription, CardFooter };

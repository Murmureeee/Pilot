// @env browser
import type { JSX, ReactNode } from "react";

export function SettingsGroup({
  id,
  title,
  description,
  searchTarget,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  searchTarget?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="grid gap-3" aria-labelledby={id}>
      <div className="min-w-0">
        <h2
          id={id}
          data-settings-target={searchTarget}
          tabIndex={searchTarget ? -1 : undefined}
          className="rounded-sm text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {title}
        </h2>
        {description && (
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

export function SettingsItem({
  label,
  htmlFor,
  description,
  children,
}: {
  label: string;
  htmlFor?: string;
  description?: string;
  children?: ReactNode;
}): JSX.Element {
  return (
    <div className="settings-row">
      <div className="min-w-0 flex-1 basis-52">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-sm font-medium">
            {label}
          </label>
        ) : (
          <p className="text-sm font-medium">{label}</p>
        )}
        {description && (
          <p className="mt-0.5 text-xs leading-5 wrap-anywhere text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

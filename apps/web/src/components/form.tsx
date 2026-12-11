"use client";

import { AlertCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./ui";

/**
 * One labelled form field: label, control, then either its error or its hint. Pass the control the ids from
 * `fieldIds(name)` so the label and the message are tied to it for screen readers.
 */
export function Field({
  name,
  label,
  error,
  hint,
  children,
}: {
  name: string;
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const ids = fieldIds(name);
  return (
    <div className="space-y-1.5">
      <label htmlFor={ids.id} className="text-[13px] font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <p id={ids.error} role="alert" className="flex items-start gap-1.5 text-[12.5px] text-danger">
          <AlertCircle className="mt-px size-3.5 shrink-0" />
          {error}
        </p>
      ) : (
        hint && (
          <div id={ids.hint} className="text-[12.5px] text-muted">
            {hint}
          </div>
        )
      )}
    </div>
  );
}

export const fieldIds = (name: string) => ({ id: name, error: `${name}-error`, hint: `${name}-hint` });

/** aria props for a control inside <Field>. */
export function fieldAria(name: string, error: string | undefined, hasHint = false) {
  const ids = fieldIds(name);
  return {
    id: ids.id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? ids.error : hasHint ? ids.hint : undefined,
  };
}

/** A form-level error, e.g. what the server said. */
export function FormError({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className={cx("flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger")}>
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

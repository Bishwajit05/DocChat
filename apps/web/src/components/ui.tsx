"use client";

// Shared building blocks. Dialogs, menus, tooltips and sheets use Radix primitives for focus handling,
// keyboard support and screen-reader labels; styling is ours (tokens in globals.css).

import { Dialog as D, DropdownMenu as M, Tooltip as T } from "radix-ui";
import { Loader2, X } from "lucide-react";
import { forwardRef, type ComponentProps, type ReactNode } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------- Button ----------
type ButtonProps = ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "outline";
  size?: "sm" | "md" | "lg" | "icon";
  loading?: boolean;
};

const VARIANT: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover shadow-sm",
  secondary: "bg-sunken text-fg hover:bg-line",
  outline: "border border-line bg-raised text-fg hover:bg-sunken",
  ghost: "text-muted hover:bg-sunken hover:text-fg",
  danger: "bg-danger text-white hover:opacity-90",
};
const SIZE = {
  sm: "h-8 px-3 text-[13px] gap-1.5 rounded-lg",
  md: "h-9 px-3.5 text-sm gap-2 rounded-lg",
  lg: "h-11 px-5 text-[15px] gap-2 rounded-xl",
  icon: "h-8 w-8 rounded-lg justify-center",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        "inline-flex shrink-0 items-center font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50",
        VARIANT[variant],
        SIZE[size],
        className,
      )}
      {...rest}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

// ---------- Inputs ----------
export const Input = forwardRef<HTMLInputElement, ComponentProps<"input"> & { invalid?: boolean }>(function Input(
  { className, invalid, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cx(
        "h-10 w-full rounded-lg border bg-raised px-3 text-sm text-fg placeholder:text-subtle transition-shadow outline-none",
        "focus:border-accent focus:shadow-[var(--ring)]",
        invalid ? "border-danger" : "border-line",
        className,
      )}
      {...rest}
    />
  );
});

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-sunken px-1.5 font-sans text-[11px] text-muted">{children}</kbd>;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx("size-4 animate-spin text-muted", className)} aria-hidden />;
}

export function Logo({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cx(
        "grid size-7 place-items-center rounded-lg bg-gradient-to-br from-[#8b7bff] to-[#5b4bff] text-[13px] font-bold text-white shadow-sm",
        className,
      )}
    >
      D
    </span>
  );
}

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cx("flex items-center gap-2 text-[15px] font-semibold tracking-tight", className)}>
      <Logo />
      DocChat
    </span>
  );
}

// ---------- Status badge ----------
export function StatusBadge({ tone, children }: { tone: "ok" | "busy" | "failed" | "neutral"; children: ReactNode }) {
  const dot = { ok: "bg-ok", busy: "bg-warn animate-pulse", failed: "bg-danger", neutral: "bg-subtle" }[tone];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs whitespace-nowrap text-fg">
      <span className={cx("size-1.5 rounded-full", dot)} />
      {children}
    </span>
  );
}

// ---------- File type icon ----------
const FILE_TONE: Record<string, [string, string]> = {
  pdf: ["PDF", "bg-[#e5484d]"],
  docx: ["DOC", "bg-[#3e63dd]"],
  pptx: ["PPT", "bg-[#f76b15]"],
  xlsx: ["XLS", "bg-[#30a46c]"],
  csv: ["CSV", "bg-[#30a46c]"],
  html: ["HTML", "bg-[#8e4ec6]"],
  htm: ["HTML", "bg-[#8e4ec6]"],
  md: ["MD", "bg-[#687076]"],
  markdown: ["MD", "bg-[#687076]"],
  txt: ["TXT", "bg-[#687076]"],
};
export function FileIcon({ filename, className }: { filename?: string | null; className?: string }) {
  const ext = filename?.split(".").pop()?.toLowerCase() ?? "";
  const [label, tone] = FILE_TONE[ext] ?? ["FILE", "bg-[#687076]"];
  return (
    <span
      aria-hidden
      className={cx(
        "grid h-9 w-8 shrink-0 place-items-center rounded-md text-[8.5px] font-extrabold tracking-wide text-white shadow-sm",
        tone,
        className,
      )}
    >
      {label}
    </span>
  );
}

// ---------- Dialog ----------
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] animate-fade-in" />
        <D.Content
          className={cx(
            "fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-raised p-6 shadow-pop animate-fade-in",
            className,
          )}
        >
          <D.Title className="text-base font-semibold">{title}</D.Title>
          {description ? (
            <D.Description className="mt-1.5 text-sm leading-relaxed text-muted">{description}</D.Description>
          ) : (
            <D.Description className="sr-only">{typeof title === "string" ? title : "Dialog"}</D.Description>
          )}
          {children && <div className="mt-4">{children}</div>}
          {footer && <div className="mt-6 flex flex-wrap justify-end gap-2">{footer}</div>}
          <D.Close asChild>
            <button aria-label="Close" className="absolute top-4 right-4 rounded-md p-1 text-muted hover:bg-sunken hover:text-fg">
              <X className="size-4" />
            </button>
          </D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** A panel that slides in from the right (details, sources on small screens). */
export function Sheet({
  open,
  onOpenChange,
  title,
  children,
  side = "right",
  bare = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  children: ReactNode;
  side?: "right" | "left";
  /** The content brings its own header (and close button); the title is kept for screen readers only. */
  bare?: boolean;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40 animate-fade-in" />
        <D.Content
          className={cx(
            "fixed top-0 bottom-0 z-50 flex w-[min(440px,100vw)] flex-col border-line bg-raised shadow-pop animate-slide-in",
            side === "right" ? "right-0 border-l" : "left-0 border-r",
          )}
        >
          {bare ? (
            <>
              <D.Title className="sr-only">{title}</D.Title>
              <D.Description className="sr-only">{typeof title === "string" ? title : "Panel"}</D.Description>
            </>
          ) : (
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <D.Title className="min-w-0 truncate text-base font-semibold">{title}</D.Title>
              <D.Description className="sr-only">{typeof title === "string" ? title : "Panel"}</D.Description>
              <D.Close asChild>
                <button aria-label="Close" className="rounded-md p-1 text-muted hover:bg-sunken hover:text-fg">
                  <X className="size-4" />
                </button>
              </D.Close>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

// ---------- Dropdown menu ----------
export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export function MenuContent({ children, align = "end", className }: { children: ReactNode; align?: "start" | "end" | "center"; className?: string }) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={6}
        className={cx("z-50 min-w-48 rounded-xl border border-line bg-raised p-1 text-sm shadow-pop animate-fade-in", className)}
      >
        {children}
      </M.Content>
    </M.Portal>
  );
}
export function MenuItem({
  children,
  onSelect,
  danger,
  icon,
  disabled,
}: {
  children: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  icon?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <M.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cx(
        "flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-2 outline-none select-none data-[disabled]:opacity-40",
        danger ? "text-danger data-[highlighted]:bg-danger-soft" : "data-[highlighted]:bg-sunken",
      )}
    >
      {icon && <span className="text-muted [&_svg]:size-4">{icon}</span>}
      {children}
    </M.Item>
  );
}
export function MenuCheckbox({
  children,
  checked,
  onCheckedChange,
}: {
  children: ReactNode;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <M.CheckboxItem
      checked={checked}
      onCheckedChange={onCheckedChange}
      onSelect={(e) => e.preventDefault()}
      className="flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-2 outline-none select-none data-[highlighted]:bg-sunken"
    >
      <span
        className={cx(
          "grid size-4 shrink-0 place-items-center rounded border text-[10px]",
          checked ? "border-accent bg-accent text-white" : "border-line-strong",
        )}
      >
        {checked ? "✓" : ""}
      </span>
      {children}
    </M.CheckboxItem>
  );
}
export const MenuSeparator = () => <M.Separator className="my-1 h-px bg-line" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <M.Label className="px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">{children}</M.Label>
);

// ---------- Tooltip ----------
export function Tip({ label, children, side = "top" }: { label: ReactNode; children: ReactNode; side?: "top" | "bottom" | "right" | "left" }) {
  return (
    <T.Provider delayDuration={300}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content side={side} sideOffset={6} className="z-50 rounded-md bg-fg px-2 py-1 text-xs text-bg shadow-pop">
            {label}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}

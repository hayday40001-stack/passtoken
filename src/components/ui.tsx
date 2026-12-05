"use client";
import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";

// ---------- Button ----------
type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "outline";
export const Button = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md" | "lg" | "icon"; loading?: boolean }
>(function Button({ className, variant = "secondary", size = "md", loading, children, disabled, ...props }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "focus-ring inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-[background,color,box-shadow,transform] duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50",
        size === "sm" && "h-8 px-2.5 text-[13px]",
        size === "md" && "h-9 px-3.5 text-sm",
        size === "lg" && "h-11 px-5 text-[15px]",
        size === "icon" && "h-9 w-9",
        variant === "primary" && "bg-accent text-accent-fg shadow-sm hover:bg-accent/90",
        variant === "secondary" && "bg-elevated text-fg ring-1 ring-border hover:bg-border/40",
        variant === "outline" && "text-fg ring-1 ring-border hover:bg-elevated",
        variant === "ghost" && "text-muted hover:bg-elevated hover:text-fg",
        variant === "danger" && "bg-danger text-white hover:bg-danger/90",
        className,
      )}
      {...props}
    >
      {loading && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
});

// ---------- Inputs ----------
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        "h-10 w-full rounded-lg bg-surface px-3 text-fg ring-1 ring-border transition placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-accent/60 md:h-9",
        className,
      )}
      {...props}
    />
  );
});

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn("w-full rounded-lg bg-surface p-3 text-fg ring-1 ring-border placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-accent/60", className)}
      {...props}
    />
  );
});

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={cn("relative", className)}>
      <select
        className="h-10 w-full appearance-none rounded-lg bg-surface pl-3 pr-8 text-fg ring-1 ring-border focus:outline-none focus:ring-2 focus:ring-accent/60 md:h-9"
        {...props}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
    </div>
  );
}

export function Checkbox({ checked, indeterminate, onChange, className, label, ...rest }: {
  checked: boolean; indeterminate?: boolean; onChange: (v: boolean, e: React.MouseEvent) => void; className?: string; label?: string;
} & Omit<React.HTMLAttributes<HTMLButtonElement>, "onChange">) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked, e);
      }}
      className={cn(
        "focus-ring flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] ring-1 transition",
        checked || indeterminate ? "bg-accent text-white ring-accent" : "bg-surface ring-border hover:ring-muted",
        className,
      )}
      {...rest}
    >
      {checked && <Check className="h-3 w-3" strokeWidth={3} />}
      {!checked && indeterminate && <span className="h-0.5 w-2 rounded bg-white" />}
    </button>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn("focus-ring relative h-6 w-10 shrink-0 rounded-full transition-colors", checked ? "bg-accent" : "bg-border")}
    >
      <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

export function Badge({ children, tone = "neutral", className }: { children: React.ReactNode; tone?: "neutral" | "accent" | "success" | "warning" | "danger"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-[11px] font-medium",
        tone === "neutral" && "bg-border/50 text-muted",
        tone === "accent" && "bg-accent/15 text-accent",
        tone === "success" && "bg-success/15 text-success",
        tone === "warning" && "bg-warning/15 text-warning",
        tone === "danger" && "bg-danger/15 text-danger",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div className={cn("relative overflow-hidden rounded-md bg-border/40", className)}>
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/5 to-transparent" />
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-border bg-elevated px-1.5 py-0.5 font-sans text-[11px] text-muted">{children}</kbd>;
}

export function Label({ children, className }: { children: React.ReactNode; className?: string }) {
  return <label className={cn("mb-1.5 block text-xs font-medium text-muted", className)}>{children}</label>;
}

// ---------- Dialog (centered on desktop, bottom sheet on mobile) ----------
export function Dialog({ open, onClose, title, description, children, footer, size = "md", dismissable = true }: {
  open: boolean; onClose: () => void; title?: React.ReactNode; description?: React.ReactNode; children?: React.ReactNode; footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl"; dismissable?: boolean;
}) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && dismissable && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose, dismissable]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6" role="dialog" aria-modal="true">
          <motion.div
            className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => dismissable && onClose()}
          />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 500, damping: 38, mass: 0.7 }}
            className={cn(
              "relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-pop md:rounded-2xl",
              size === "sm" && "md:max-w-sm",
              size === "md" && "md:max-w-lg",
              size === "lg" && "md:max-w-2xl",
              size === "xl" && "md:max-w-5xl",
            )}
          >
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border md:hidden" />
            {(title || dismissable) && (
              <div className="flex items-start gap-3 px-5 pb-2 pt-4">
                <div className="min-w-0 flex-1">
                  {title && <h2 className="text-[15px] font-semibold">{title}</h2>}
                  {description && <p className="mt-1 text-[13px] text-muted">{description}</p>}
                </div>
                {dismissable && (
                  <button onClick={onClose} className="focus-ring -mr-1 rounded-md p-1 text-muted hover:bg-elevated hover:text-fg" aria-label="Close">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
            {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface px-5 py-3 pb-safe">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

// ---------- Dropdown menu ----------
export interface MenuItem {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  shortcut?: string;
}

export function Menu({ trigger, items, align = "end", className }: { trigger: React.ReactElement<{ onClick?: (e: React.MouseEvent) => void }>; items: MenuItem[]; align?: "start" | "end"; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const [up, setUp] = React.useState(false);
  React.useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className={cn("relative inline-flex", className)}>
      {React.cloneElement(trigger, {
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation();
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setUp(window.innerHeight - r.bottom < 320);
          setOpen((o) => !o);
        },
      })}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: up ? 4 : -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.12 }}
            className={cn(
              "absolute z-50 min-w-[200px] overflow-hidden rounded-xl bg-elevated p-1 shadow-pop",
              align === "end" ? "right-0" : "left-0",
              up ? "bottom-full mb-1" : "top-full mt-1",
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {items.map((it, i) =>
              it.separator ? (
                <div key={i} className="my-1 h-px bg-border" />
              ) : (
                <button
                  key={i}
                  disabled={it.disabled}
                  onClick={() => {
                    setOpen(false);
                    it.onSelect?.();
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors disabled:opacity-40",
                    it.danger ? "text-danger hover:bg-danger/10" : "text-fg hover:bg-border/50",
                  )}
                >
                  {it.icon && <it.icon className="h-4 w-4 shrink-0 opacity-80" />}
                  <span className="flex-1">{it.label}</span>
                  {it.shortcut && <span className="text-[11px] text-muted">{it.shortcut}</span>}
                </button>
              ),
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------- Empty state ----------
export function EmptyState({ icon: Icon, title, hint, action }: { icon: React.ComponentType<{ className?: string }>; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="relative mb-5">
        <div className="absolute inset-0 rounded-2xl bg-accent/20 blur-2xl" />
        <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-elevated to-surface ring-1 ring-border">
          <Icon className="h-6 w-6 text-accent" />
        </div>
      </div>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {hint && <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-muted">{hint}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

// ---------- Tag input ----------
export function TagInput({ value, onChange, placeholder, suggestions = [] }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; suggestions?: string[] }) {
  const [text, setText] = React.useState("");
  const add = (t: string) => {
    const v = t.trim().replace(/,$/, "");
    if (v && !value.includes(v)) onChange([...value, v]);
    setText("");
  };
  const listId = React.useId();
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg bg-surface px-2 py-1.5 ring-1 ring-border focus-within:ring-2 focus-within:ring-accent/60 md:min-h-9">
      {value.map((t) => (
        <span key={t} className="inline-flex items-center gap-1 rounded-md bg-accent/15 px-1.5 py-0.5 text-xs text-accent">
          {t}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== t))} aria-label={`remove ${t}`}>
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        list={listId}
        value={text}
        onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value) : setText(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add(text);
          } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => text && add(text)}
        placeholder={value.length ? "" : placeholder}
        className="min-w-[80px] flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted/70"
      />
      <datalist id={listId}>{suggestions.filter((s) => !value.includes(s)).map((s) => <option key={s} value={s} />)}</datalist>
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/60">
      <motion.div className="h-full rounded-full bg-accent" animate={{ width: `${Math.round(value * 100)}%` }} transition={{ ease: "easeOut", duration: 0.2 }} />
    </div>
  );
}

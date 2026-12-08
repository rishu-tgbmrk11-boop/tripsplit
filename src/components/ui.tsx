"use client";
import { LoaderCircle, X } from "lucide-react";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

/** Font size for a big amount, stepped down for long ones (₹6,06,68,287.20) so it fits a small phone. */
export function amountSize(text: string, big = false) {
  const n = text.length;
  if (big) return n <= 10 ? "text-3xl" : n <= 13 ? "text-2xl" : "text-xl";
  return n <= 10 ? "text-xl" : n <= 12 ? "text-lg" : "text-base";
}

type Variant = "primary" | "secondary" | "ghost" | "danger" | "accent";
const VARIANT: Record<Variant, string> = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-700 shadow-sm shadow-brand-600/20",
  accent: "bg-saffron-600 text-white hover:bg-saffron-700 shadow-sm shadow-saffron-500/20",
  secondary: "bg-white text-zinc-800 ring-1 ring-zinc-200 hover:bg-zinc-50",
  ghost: "text-zinc-700 hover:bg-zinc-100",
  danger: "bg-rose-600 text-white hover:bg-rose-700",
};

export function Button({
  variant = "primary",
  size = "md",
  loading,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg"; loading?: boolean }) {
  const sz = size === "sm" ? "h-8 px-3 text-sm" : size === "lg" ? "h-12 px-5 text-base" : "h-10 px-4 text-sm";
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none select-none",
        VARIANT[variant],
        sz,
        className,
      )}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cx("animate-spin text-brand-600", className ?? "size-6")} />;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-2xl bg-white ring-1 ring-zinc-200/70 shadow-sm", className)}>{children}</div>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-1 pb-2 pt-4">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{children}</h2>
      {action}
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-medium text-zinc-700">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-rose-600">{error}</span> : hint ? <span className="mt-1 block text-xs text-zinc-500">{hint}</span> : null}
    </label>
  );
}

export const inputCls =
  "w-full min-w-0 h-11 rounded-xl bg-white px-3 text-[15px] ring-1 ring-zinc-200 outline-none focus:ring-2 focus:ring-brand-500 placeholder:text-zinc-400 disabled:bg-zinc-50";

export function Chip({
  active,
  onClick,
  children,
  className,
  disabled,
  title,
}: {
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      aria-pressed={active === undefined ? undefined : active}
      className={cx(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors disabled:opacity-40",
        active ? "bg-brand-600 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200 hover:bg-zinc-50",
        className,
      )}
    >
      {children}
    </button>
  );
}

const AVATAR_COLORS = [
  "bg-brand-100 text-brand-700",
  "bg-saffron-100 text-saffron-600",
  "bg-emerald-100 text-emerald-700",
  "bg-sky-100 text-sky-700",
  "bg-rose-100 text-rose-700",
  "bg-violet-100 text-violet-700",
  "bg-amber-100 text-amber-700",
  "bg-teal-100 text-teal-700",
];

export function Avatar({ name, order = 0, size = "md", dim }: { name: string; order?: number; size?: "sm" | "md" | "lg"; dim?: boolean }) {
  const s = size === "sm" ? "size-7 text-xs" : size === "lg" ? "size-12 text-lg" : "size-9 text-sm";
  return (
    <span className={cx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", s, AVATAR_COLORS[order % AVATAR_COLORS.length], dim && "opacity-50 grayscale")}>
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

export function Empty({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 flex size-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">{icon}</div>
      <p className="font-semibold text-zinc-800">{title}</p>
      {children && <p className="mt-1 max-w-xs text-sm text-zinc-500">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Mobile bottom sheet / desktop dialog. */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}>
      <div className="animate-fade absolute inset-0 bg-zinc-900/45" onClick={onClose} />
      <div className="animate-sheet relative flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-3xl bg-background shadow-2xl sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-4">
          <h3 className="min-w-0 pt-1 text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{title}</h3>
          <button onClick={onClose} className="shrink-0 rounded-full p-2 text-zinc-500 hover:bg-zinc-200/60" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-5 pb-4">{children}</div>
        {footer && <div className="pb-safe border-t border-zinc-200/70 bg-white/80 px-5 py-3 sm:rounded-b-3xl">{footer}</div>}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-3 py-2 text-left">
      <span>
        <span className="block text-sm font-medium text-zinc-800">{label}</span>
        {hint && <span className="block text-xs text-zinc-500">{hint}</span>}
      </span>
      <span className={cx("relative h-6 w-11 shrink-0 rounded-full transition-colors", checked ? "bg-brand-600" : "bg-zinc-300")}>
        <span className={cx("absolute top-0.5 size-5 rounded-full bg-white shadow transition-all", checked ? "left-[22px]" : "left-0.5")} />
      </span>
    </button>
  );
}

export function Pill({ tone = "zinc", children }: { tone?: "zinc" | "brand" | "green" | "red" | "amber"; children: ReactNode }) {
  const t = {
    zinc: "bg-zinc-100 text-zinc-600",
    brand: "bg-brand-50 text-brand-700",
    green: "bg-emerald-50 text-emerald-700",
    red: "bg-rose-50 text-rose-700",
    amber: "bg-amber-50 text-amber-700",
  }[tone];
  return <span className={cx("inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold", t)}>{children}</span>;
}

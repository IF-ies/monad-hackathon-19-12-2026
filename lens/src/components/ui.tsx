"use client";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

export function Logo({ size = 22, withWord = true }: { size?: number; withWord?: boolean }) {
  return (
    <Link href="/" className="inline-flex min-h-11 items-center gap-2 select-none">
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
        <circle cx="16" cy="16" r="14" stroke="#5cffb1" strokeWidth="2.5" />
        <circle cx="16" cy="16" r="6" fill="#5cffb1" />
        <circle cx="16" cy="16" r="2" fill="#0b1220" />
      </svg>
      {withWord && <span className="font-semibold tracking-[0.2em] text-[15px] text-fg">LENS</span>}
    </Link>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "outline"; loading?: boolean; size?: "md" | "lg" | "sm" };
export function Button({ variant = "primary", loading, size = "md", className = "", children, disabled, ...rest }: BtnProps) {
  const base = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl transition-[transform,opacity] active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none";
  const sizes = { sm: "h-11 px-3.5 text-sm", md: "h-11 px-4 text-[15px]", lg: "h-13 px-6 text-base" }[size];
  const variants = {
    primary: "bg-mint font-semibold text-ink hover:opacity-90",
    ghost: "border border-line-2 bg-panel-2 font-medium text-fg hover:opacity-90",
    outline: "border border-line-2 bg-transparent font-medium text-fg hover:opacity-85",
    danger: "bg-live font-semibold text-ink hover:opacity-90",
  }[variant];
  return (
    <button className={`${base} ${sizes} ${variants} ${className}`} disabled={disabled || loading} {...rest}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-panel/95 backdrop-blur-md shadow-[0_12px_40px_rgba(5,10,20,.6)] ${className}`}>{children}</div>;
}

/** Bottom sheet on mobile, floating left panel on desktop. */
export function Sheet({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      initial={{ y: 40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: "spring", damping: 26, stiffness: 260 }}
      className={`absolute z-[500] left-0 right-0 bottom-0 max-h-[72dvh] overflow-y-auto rounded-t-3xl border-t border-line bg-panel/97 backdrop-blur-md shadow-[0_-10px_40px_rgba(5,10,20,.55)] pb-[max(16px,env(safe-area-inset-bottom))] md:left-4 md:right-auto md:bottom-auto md:top-20 md:w-[400px] md:max-h-[calc(100dvh-6rem)] md:rounded-3xl md:border ${className}`}
    >
      <div className="mx-auto mt-2.5 mb-1 h-1 w-10 rounded-full bg-line-2 md:hidden" />
      {children}
    </motion.div>
  );
}

export function Stat({ label, value, sub, accent }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-1 text-lg font-semibold tabular ${accent ? "text-mint" : ""}`}>{value}</div>
      {sub && <div className="text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** Smoothly animated number (for money counters). */
export function Counter({ value, digits = 4, className = "" }: { value: number; digits?: number; className?: string }) {
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  useEffect(() => {
    const c = animate(mv, value, { duration: 0.6, ease: "easeOut" });
    return () => c.stop();
  }, [value, mv]);
  return <motion.span className={`tabular ${className}`}>{text}</motion.span>;
}

export function Chip({ active, children, onClick }: { active?: boolean; children: ReactNode; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-11 h-11 rounded-xl px-3.5 text-sm tabular transition-[transform,opacity] active:scale-[0.98] border ${
        active ? "border-mint bg-mint/15 font-semibold text-mint" : "border-line-2 bg-panel-2 font-medium text-fg hover:opacity-90"
      }`}
    >
      {children}
    </button>
  );
}

export function ErrorNote({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <div className="rounded-xl border border-live/40 bg-live/12 px-3.5 py-2.5 text-sm font-medium text-[#ffb4bc]">{children}</div>;
}

export function TestnetBadge() {
  return <span className="rounded-md border border-warn/40 bg-warn/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-warn">Testnet MON</span>;
}

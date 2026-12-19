"use client";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

export function Logo({ size = 22, withWord = true }: { size?: number; withWord?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2 select-none">
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
        <circle cx="16" cy="16" r="14" stroke="#5cffb1" strokeWidth="2.5" />
        <circle cx="16" cy="16" r="6" fill="#5cffb1" />
        <circle cx="16" cy="16" r="2" fill="#08090a" />
      </svg>
      {withWord && <span className="font-semibold tracking-[0.22em] text-[15px]">LENS</span>}
    </Link>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "outline"; loading?: boolean; size?: "md" | "lg" | "sm" };
export function Button({ variant = "primary", loading, size = "md", className = "", children, disabled, ...rest }: BtnProps) {
  const base = "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none";
  const sizes = { sm: "h-9 px-3 text-sm", md: "h-11 px-4 text-[15px]", lg: "h-14 px-6 text-base" }[size];
  const variants = {
    primary: "bg-mint text-ink hover:brightness-110",
    ghost: "bg-panel-2 text-fg hover:bg-line",
    outline: "border border-line-2 text-fg hover:bg-panel-2",
    danger: "bg-live text-white hover:brightness-110",
  }[variant];
  return (
    <button className={`${base} ${sizes} ${variants} ${className}`} disabled={disabled || loading} {...rest}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-panel/95 backdrop-blur-md shadow-[0_10px_40px_rgba(0,0,0,.5)] ${className}`}>{children}</div>;
}

/** Bottom sheet on mobile, floating left panel on desktop. */
export function Sheet({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      initial={{ y: 40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: "spring", damping: 26, stiffness: 260 }}
      className={`absolute z-[500] left-0 right-0 bottom-0 max-h-[72dvh] overflow-y-auto rounded-t-3xl border-t border-line bg-panel/97 backdrop-blur-md pb-[max(16px,env(safe-area-inset-bottom))] md:left-4 md:right-auto md:bottom-auto md:top-20 md:w-[400px] md:max-h-[calc(100dvh-6rem)] md:rounded-3xl md:border ${className}`}
    >
      <div className="mx-auto mt-2.5 mb-1 h-1 w-10 rounded-full bg-line-2 md:hidden" />
      {children}
    </motion.div>
  );
}

export function Stat({ label, value, sub, accent }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-1 text-lg font-semibold tabular ${accent ? "text-mint" : ""}`}>{value}</div>
      {sub && <div className="text-xs text-dim">{sub}</div>}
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
    <button type="button" onClick={onClick} className={`h-9 rounded-lg px-3 text-sm tabular transition border ${active ? "border-mint bg-mint/10 text-mint" : "border-line bg-panel-2 text-fg hover:border-line-2"}`}>
      {children}
    </button>
  );
}

export function ErrorNote({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <div className="rounded-xl border border-live/30 bg-live/10 px-3 py-2 text-sm text-[#ff9aa4]">{children}</div>;
}

export function TestnetBadge() {
  return <span className="rounded-md border border-warn/30 bg-warn/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-warn">Testnet MON</span>;
}

import type { ReactNode } from "react";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#161c25" />
        <path d="M8 24 L8 8" stroke="#7CF5C4" strokeWidth="3" strokeLinecap="round" />
        <path d="M8 24 L24 10" stroke="#7CF5C4" strokeWidth="3" strokeLinecap="round" opacity=".5" />
        <path d="M8 24 L24 24" stroke="#7CF5C4" strokeWidth="3" strokeLinecap="round" />
      </svg>
      Leftur
    </span>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-surface ${className}`}>{children}</div>;
}

type BtnProps = {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "ghost" | "outline";
  disabled?: boolean;
  className?: string;
  type?: "button" | "submit";
};

export function Button({ children, onClick, variant = "primary", disabled, className = "", type = "button" }: BtnProps) {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint disabled:cursor-not-allowed disabled:opacity-40";
  const styles = {
    primary: "bg-mint text-ink hover:bg-[#a3f9d8]",
    outline: "border border-line-strong text-fg hover:border-mint/60 hover:bg-raised",
    ghost: "text-muted hover:text-fg hover:bg-raised",
  }[variant];
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`${base} ${styles} ${className}`}>
      {children}
    </button>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "mint" | "amber" | "rose" }) {
  const t = {
    neutral: "border-line-strong text-muted",
    mint: "border-mint/30 bg-mint/10 text-mint",
    amber: "border-amber/30 bg-amber/10 text-amber",
    rose: "border-rose/30 bg-rose/10 text-rose",
  }[tone];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${t}`}>{children}</span>;
}

/** Linear-unlock progress: claimed (solid), claimable now (bright), still locked (track). */
export function StreamBar({ claimedPct, vestedPct }: { claimedPct: number; vestedPct: number }) {
  const c = Math.max(0, Math.min(100, claimedPct));
  const v = Math.max(c, Math.min(100, vestedPct));
  return (
    <div className="relative h-2 w-full overflow-hidden rounded-full bg-line" role="img" aria-label={`${v.toFixed(0)}% vested`}>
      <div className="absolute inset-y-0 left-0 bg-faint" style={{ width: `${c}%` }} />
      <div className="absolute inset-y-0 bg-mint" style={{ left: `${c}%`, width: `${v - c}%` }} />
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wider text-faint">{label}</div>
      <div className="num mt-1 text-lg font-semibold text-fg">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}

export function DemoBanner() {
  return (
    <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber/25 bg-amber/5 px-4 py-3 text-sm text-amber">
      <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-amber" />
      <span>
        <b className="font-semibold">Demo data.</b> Add a free Blockfrost or Koios key on the Preprod proof page to see
        live listings. These samples show how a listing is priced.
      </span>
    </div>
  );
}

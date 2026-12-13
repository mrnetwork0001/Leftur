import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { config, explorer } from "../lib/config";

// Leftur UI kit. Tokens live in index.css (@theme); these components are the
// only place the glass, pill and label styles are spelled out.

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/**
 * The mark: three strokes turning one corner, each shorter than the last.
 * Several streams, each with less left to vest; the outer one is the brand blue.
 */
export function BrandMark({ className = "h-7 w-7", fg = "#eceae4", accent = "#2f5bff" }: { className?: string; fg?: string; accent?: string }) {
  return (
    <svg viewBox="5 4 92 92" className={className} fill="none" strokeWidth="9" strokeLinecap="round" aria-hidden>
      <path d="M14 10V48A40 40 0 0 0 54 88H90" stroke={accent} />
      <path d="M30 10V48A24 24 0 0 0 54 72H78" stroke={fg} />
      <path d="M46 10V48A8 8 0 0 0 54 56H64" stroke={fg} />
    </svg>
  );
}

export function Logo({ className = "", withWord = true }: { className?: string; withWord?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-2.5", className)}>
      <BrandMark />
      {withWord && (
        <span className="font-brand text-[21px] font-semibold leading-none tracking-[-0.045em] text-paper">leftur</span>
      )}
    </span>
  );
}

export function Glass({
  children,
  className = "",
  lit = false,
  as: Tag = "div",
  rv,
  from,
  tour,
}: {
  children: ReactNode;
  className?: string;
  lit?: boolean;
  /** Marks the panel as a stop on the guided tour (components/Tour.tsx). */
  tour?: string;
  as?: "div" | "section" | "article" | "aside";
  /** Scroll reveal (landing page): see lib/motion.tsx. */
  rv?: "rise" | "stagger" | "head";
  from?: "left" | "right";
}) {
  return (
    <Tag className={cx("glass", lit && "lit", className)} data-rv={rv} data-from={from} data-tour={tour}>
      {children}
    </Tag>
  );
}

export function GlassHead({ title, meta, right }: { title: ReactNode; meta?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
      <div className="flex min-w-0 items-baseline gap-3">
        <h3 className="text-[15px] font-semibold text-paper">{title}</h3>
        {meta && <span className="label !text-[10px]">{meta}</span>}
      </div>
      {right}
    </div>
  );
}

type BtnProps = {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  className?: string;
  type?: "button" | "submit";
  to?: string;
  href?: string;
};

export function Button({
  children,
  onClick,
  variant = "primary",
  size = "md",
  disabled,
  className = "",
  type = "button",
  to,
  href,
}: BtnProps) {
  const cls = cx(
    "inline-flex select-none items-center justify-center gap-2 rounded-full font-medium transition duration-200",
    size === "sm" && "px-3.5 py-1.5 text-[13px]",
    size === "md" && "px-5 py-2.5 text-sm",
    size === "lg" && "px-6 py-3 text-[15px]",
    variant === "primary" && "btn-gloss text-white hover:brightness-110",
    variant === "secondary" &&
      "border border-white/12 bg-white/[0.03] text-paper hover:border-white/25 hover:bg-white/[0.06]",
    variant === "ghost" && "text-dim hover:text-paper",
    variant === "danger" && "border border-refused/30 bg-refused/5 text-refused hover:bg-refused/10",
    disabled && "pointer-events-none opacity-40",
    className,
  );
  if (to)
    return (
      <Link to={to} className={cls}>
        {children}
      </Link>
    );
  if (href)
    return (
      <a href={href} target="_blank" rel="noreferrer" className={cls}>
        {children}
      </a>
    );
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  );
}

export type PillTone = "streaming" | "listed" | "closed" | "refused" | "demo" | "live" | "neutral" | "cobalt";

const PILL: Record<PillTone, string> = {
  streaming: "text-stream border-stream/30 bg-stream/[0.07]",
  listed: "text-listed border-listed/30 bg-listed/[0.07]",
  closed: "text-closed border-closed/30 bg-closed/[0.07]",
  refused: "text-refused border-refused/30 bg-refused/[0.07]",
  demo: "text-listed border-listed/25 bg-listed/[0.05]",
  live: "text-stream border-stream/30 bg-stream/[0.07]",
  neutral: "text-dim border-white/10 bg-white/[0.03]",
  cobalt: "text-azure border-cobalt/40 bg-cobalt/10",
};

export function Pill({ children, tone = "neutral", dot = false }: { children: ReactNode; tone?: PillTone; dot?: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.12em]",
        PILL[tone],
      )}
    >
      {dot && <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-current" />}
      {children}
    </span>
  );
}

/** Where a Position NFT is: in a wallet (streaming), at the market (listed), or burned (closed). */
export type PositionState = "streaming" | "listed" | "closed";

export function StatePill({ state }: { state: PositionState }) {
  return (
    <Pill tone={state} dot={state !== "closed"}>
      {state}
    </Pill>
  );
}

export function Eyebrow({ index, children }: { index?: string; children: ReactNode }) {
  return (
    <p className="label flex items-center gap-3">
      {index && <span className="text-azure">{index}</span>}
      {index && <span className="eb-line h-px w-6 bg-white/15" />}
      <span>{children}</span>
    </p>
  );
}

/** Split a string headline into words, each in its own line mask (for the rise-in reveal). */
function words(node: ReactNode, from = 0): ReactNode {
  if (typeof node !== "string") return node;
  return node
    .split(/(\s+)/)
    .filter(Boolean)
    .map((w, i) =>
      /^\s+$/.test(w) ? (
        w
      ) : (
        <span key={i} className="rw">
          <span style={{ "--w": from + i / 2 } as CSSProperties}>{w}</span>
        </span>
      ),
    );
}

/** Headline with an optional italic serif accent, the house style. `split` wraps words for the reveal. */
export function Display({
  children,
  accent,
  className = "",
  as: Tag = "h2",
  split = false,
}: {
  children: ReactNode;
  accent?: ReactNode;
  className?: string;
  as?: "h1" | "h2" | "h3";
  split?: boolean;
}) {
  const n = typeof children === "string" ? children.split(/\s+/).length : 1;
  return (
    <Tag className={cx("font-semibold tracking-[-0.03em] text-paper", className)}>
      {split ? words(children) : children}
      {accent && (
        <>
          {" "}
          <em className="font-display font-normal italic tracking-normal text-azure">{split ? words(accent, n) : accent}</em>
        </>
      )}
    </Tag>
  );
}

export function SectionHead({
  index,
  label,
  title,
  accent,
  children,
  id,
}: {
  index?: string;
  label: string;
  title: ReactNode;
  accent?: ReactNode;
  children?: ReactNode;
  id?: string;
}) {
  return (
    <div className="sec-head max-w-3xl" id={id} data-rv="head">
      <Eyebrow index={index}>{label}</Eyebrow>
      <Display className="mt-5 text-[clamp(28px,3.6vw,46px)] leading-[1.05]" accent={accent} split>
        {title}
      </Display>
      {children && <div className="sub mt-5 text-[16px] leading-relaxed text-dim">{children}</div>}
    </div>
  );
}

export function PageHeader({
  label,
  title,
  accent,
  children,
  right,
  tour,
}: {
  label: string;
  title: ReactNode;
  accent?: ReactNode;
  children?: ReactNode;
  right?: ReactNode;
  tour?: string;
}) {
  return (
    <header data-tour={tour} className="flex animate-rise flex-wrap items-end justify-between gap-6">
      <div className="max-w-2xl">
        <Eyebrow>{label}</Eyebrow>
        <Display as="h1" className="mt-4 text-[clamp(32px,4vw,52px)] leading-[1.02]" accent={accent}>
          {title}
        </Display>
        {children && <div className="mt-4 text-[15px] leading-relaxed text-dim">{children}</div>}
      </div>
      {right}
    </header>
  );
}

export function Stat({ label, value, hint, accent }: { label: string; value: ReactNode; hint?: ReactNode; accent?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="label">{label}</div>
      <div className={cx("num mt-2 truncate text-2xl", accent ? "text-azure" : "text-paper")}>{value}</div>
      {hint && <div className="mt-1 text-xs text-mute">{hint}</div>}
    </div>
  );
}

export function StatGrid({ children, className = "", tour }: { children: ReactNode; className?: string; tour?: string }) {
  return <Glass tour={tour} className={cx("grid grid-cols-2 gap-6 p-5 sm:p-6 md:grid-cols-4", className)}>{children}</Glass>;
}

export type KV = { label: string; value: ReactNode; mono?: boolean };

export function KeyValue({ items }: { items: KV[] }) {
  return (
    <dl className="divide-y divide-white/[0.06]">
      {items.map((it) => (
        <div key={it.label} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[170px_1fr] sm:gap-4">
          <dt className="label pt-0.5">{it.label}</dt>
          <dd className={cx("min-w-0 break-words text-sm text-paper", it.mono && "num text-[13px]")}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Notice({
  tone = "info",
  title,
  children,
  action,
}: {
  tone?: "info" | "warn" | "error" | "empty" | "ok";
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const t = {
    info: "border-cobalt/30 bg-cobalt/[0.06] text-azure",
    warn: "border-listed/30 bg-listed/[0.06] text-listed",
    error: "border-refused/30 bg-refused/[0.06] text-refused",
    empty: "border-white/10 bg-white/[0.02] text-dim",
    ok: "border-stream/30 bg-stream/[0.06] text-stream",
  }[tone];
  return (
    <div className={cx("flex flex-wrap items-center justify-between gap-4 rounded-2xl border px-5 py-4", t)}>
      <div className="min-w-0 text-sm leading-relaxed">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={cx(title ? "mt-1 opacity-85" : "", "break-words")}>{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Address({
  value,
  kind = "address",
  head = 12,
  tail = 6,
}: {
  value: string;
  kind?: "address" | "tx" | "policy" | "none";
  head?: number;
  tail?: number;
}) {
  const [copied, setCopied] = useState(false);
  const short = value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
  const href =
    kind === "address"
      ? explorer.address(value)
      : kind === "tx"
        ? explorer.tx(value)
        : kind === "policy"
          ? explorer.policy(value)
          : null;
  return (
    <span className="inline-flex max-w-full items-center gap-2 font-mono text-[12.5px]">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="truncate text-azure hover:underline" title={value}>
          {short}
        </a>
      ) : (
        <span className="truncate text-paper" title={value}>
          {short}
        </span>
      )}
      <button
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
        className="shrink-0 text-[10px] uppercase tracking-wider text-faint hover:text-paper"
        aria-label="Copy"
      >
        {copied ? "copied" : "copy"}
      </button>
    </span>
  );
}

/** Always visible: this is a test network and nothing is real money. */
export function NetworkBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 font-mono text-[10.5px] uppercase tracking-[0.12em] text-dim">
      <span className={`h-1.5 w-1.5 animate-pulse-dot rounded-full ${config.testnet ? "bg-listed" : "bg-stream"}`} />
      {config.network}
      {!compact && (
        <span className="text-faint">{config.testnet ? "· test ADA" : "· real ADA"}</span>
      )}
    </span>
  );
}

/** Claimed (solid), vested but unclaimed (light) and still locked (track). */
export function VestingBar({
  claimedPct,
  vestedPct,
  className = "",
}: {
  claimedPct: number;
  vestedPct: number;
  className?: string;
}) {
  return (
    <div className={cx("relative h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]", className)}>
      <div className="absolute inset-y-0 left-0 rounded-full bg-azure/35" style={{ width: `${Math.min(100, vestedPct)}%` }} />
      <div className="absolute inset-y-0 left-0 rounded-full bg-azure" style={{ width: `${Math.min(100, claimedPct)}%` }} />
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-full border border-white/10 bg-white/[0.02] p-1 text-[13px]">
      {options.map(([k, label]) => (
        <button
          key={k}
          onClick={() => onChange(k)}
          className={cx(
            "rounded-full px-3.5 py-1.5 transition",
            value === k ? "bg-white/[0.08] text-paper" : "text-mute hover:text-paper",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  group = false,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  /** A set of buttons, not one input: a <label> would send a click on the caption to the first button. */
  group?: boolean;
}) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="block" role={group ? "group" : undefined} aria-label={group ? label : undefined}>
      <span className="label">{label}</span>
      <div className="mt-2">{children}</div>
      {hint && <span className="mt-1.5 block text-xs text-mute">{hint}</span>}
    </Tag>
  );
}

export const inputCls =
  "w-full rounded-xl border border-white/10 bg-ink/70 px-3.5 py-2.5 text-sm text-paper outline-none transition placeholder:text-faint focus:border-cobalt/70";

/** A grey bar that shimmers in place of a figure still being read. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`skeleton block rounded-md ${className}`} />;
}

/**
 * Shown while the chain is being read: drops running along a rail, as in a stream, with what is
 * being read, and placeholder rows where the results will land.
 */
export function ChainLoader({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="px-5 py-7">
      <div className="flex flex-wrap items-center gap-4">
        <span className="loader-rail relative h-[3px] w-40 overflow-hidden rounded-full bg-white/[0.07]">
          <span className="loader-drop" />
          <span className="loader-drop [animation-delay:0.55s]" />
          <span className="loader-drop [animation-delay:1.1s]" />
        </span>
        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-dim">{label}…</span>
      </div>
      <div className="mt-6 space-y-3.5">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="grid grid-cols-[1.1fr_1.1fr_1fr_1.2fr_1.2fr] items-center gap-4" style={{ opacity: 1 - i * 0.15 }}>
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="ml-auto h-3.5 w-20" />
            <Skeleton className="ml-auto h-3.5 w-14" />
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3.5 w-32" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function Spinner() {
  return <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-azure border-t-transparent" />;
}

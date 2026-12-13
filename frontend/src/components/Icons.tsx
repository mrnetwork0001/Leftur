import type { ReactNode } from "react";
import { coinLogo } from "./CoinMark";

// Small line icons drawn on the same 16-unit grid and 1.6 stroke, so marks in
// lists and status rows share one weight instead of mixing font glyphs.

function Svg({ className = "", children, label }: { className?: string; children: ReactNode; label?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`inline-block h-[1em] w-[1em] shrink-0 align-[-0.125em] ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {children}
    </svg>
  );
}

/** A check: a rule held, a test passes. */
export const IconCheck = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <path d="M3.2 8.4 6.4 11.6 12.8 4.8" />
  </Svg>
);

/** A cross: the validator refused. */
export const IconCross = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8" />
  </Svg>
);

/** A ringed check: a transaction every script accepted. */
export const IconValid = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M5.3 8.3 7.2 10.2 10.8 6.2" />
  </Svg>
);

/** An open ring: not there yet. */
export const IconPending = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <circle cx="8" cy="8" r="5.6" strokeDasharray="2.2 2.6" />
  </Svg>
);

/**
 * A stream's mark in lists: a ring filled to the vested share around the
 * asset's sign (the Cardano mark for ADA, a stablecoin's logo, the ticker's first letters otherwise).
 */
export function StreamGlyph({ pct, ticker, size = 40 }: { pct: number; ticker: string; size?: number }) {
  const r = 17;
  const c = 2 * Math.PI * r;
  const share = Math.max(0, Math.min(100, pct)) / 100;
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 40 40" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden>
        <circle cx="20" cy="20" r={r} fill="rgb(47 91 255 / 0.07)" stroke="rgb(255 255 255 / 0.09)" strokeWidth="2" />
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          stroke="url(#stream-glyph)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={`${c * share} ${c}`}
        />
        <defs>
          <linearGradient id="stream-glyph" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#8ea9ff" />
            <stop offset="1" stopColor="#79d4c0" />
          </linearGradient>
        </defs>
      </svg>
      {ticker === "ADA" ? (
        <img src="/logos/cardano.svg" alt="" className="h-[46%] w-[46%] opacity-90" />
      ) : coinLogo(ticker) ? (
        <img src={coinLogo(ticker)} alt="" className="h-[60%] w-[60%] rounded-full" />
      ) : (
        <span className="font-mono text-[9px] font-medium uppercase tracking-tight text-azure">{ticker.slice(0, 3)}</span>
      )}
    </span>
  );
}

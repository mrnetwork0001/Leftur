// Pricing math for a linear vesting stream bought at a discount.
//
// When a buyer takes over a Position NFT at time `now`, they receive:
//   • immediately: everything already vested but not yet claimed, and
//   • continuously until `end`: the still-unvested remainder, released linearly.
// The implied yield is the continuously-compounded rate r that discounts that
// cash flow back to the price paid; APY = e^r − 1.

export const YEAR_MS = 365.25 * 24 * 3600 * 1000;

/** Same floor-division curve as contracts-library `vesting/linear.vested_quantity`. */
export function vestedQuantity(total: bigint, start: number, end: number, now: number): bigint {
  if (now <= start) return 0n;
  if (now >= end) return total;
  return (total * BigInt(Math.floor(now - start))) / BigInt(Math.floor(end - start));
}

export type StreamState = {
  total: bigint; // original amount scheduled
  locked: bigint; // amount still sitting in the vault
  start: number;
  end: number;
};

/** What the holder can claim right now. */
export function claimable(s: StreamState, now: number): bigint {
  const unvested = s.total - vestedQuantity(s.total, s.start, s.end, now);
  const c = s.locked - unvested;
  return c > 0n ? c : 0n;
}

export function unvested(s: StreamState, now: number): bigint {
  return s.total - vestedQuantity(s.total, s.start, s.end, now);
}

/** Present value of the stream at continuous rate r. */
function presentValue(immediate: number, flow: number, years: number, r: number): number {
  if (years <= 0 || flow <= 0) return immediate + Math.max(flow, 0);
  if (Math.abs(r * years) < 1e-9) return immediate + flow;
  return immediate + (flow * (1 - Math.exp(-r * years))) / (r * years);
}

export type Quote = {
  face: number; // everything the buyer will eventually receive
  price: number;
  discountPct: number; // 1 − price / face
  apy: number | null; // null when undefined (e.g. price ≥ face with nothing to wait for)
  avgWaitDays: number;
};

/** Quote a listing whose ask is in the same unit as the locked asset. */
export function quote(s: StreamState, price: number, now: number): Quote {
  const immediate = Number(claimable(s, now));
  const flow = Number(unvested(s, now));
  const face = immediate + flow;
  const years = Math.max(0, (s.end - Math.max(now, s.start)) / YEAR_MS);
  const waitYears = flow > 0 ? (face ? (flow / face) * (years / 2 + Math.max(0, s.start - now) / YEAR_MS) : 0) : 0;

  let apy: number | null = null;
  if (price > 0 && face > 0 && flow > 0 && years > 0) {
    // Bisection on r ∈ (-0.99, 50): PV is strictly decreasing in r.
    let lo = -0.99;
    let hi = 50;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (presentValue(immediate, flow, years, mid) > price) lo = mid;
      else hi = mid;
    }
    apy = Math.exp((lo + hi) / 2) - 1;
  }
  return {
    face,
    price,
    discountPct: face > 0 ? 1 - price / face : 0,
    apy,
    avgWaitDays: (waitYears * YEAR_MS) / 86_400_000,
  };
}

export function fmtAmount(v: bigint | number, decimals = 6, maxFrac = 2): string {
  const n = typeof v === "bigint" ? Number(v) / 10 ** decimals : v / 10 ** decimals;
  return n.toLocaleString("en-US", { maximumFractionDigits: maxFrac });
}

export function fmtPct(x: number | null, digits = 1): string {
  if (x === null || !Number.isFinite(x)) return "—";
  // A price at or under what is claimable today has no meaningful rate.
  if (x > 9.99) return ">999%";
  return `${(x * 100).toFixed(digits)}%`;
}

export function fmtDuration(ms: number): string {
  if (ms <= 0) return "ended";
  const days = ms / 86_400_000;
  if (days >= 60) return `${Math.round(days / 30.4)} mo`;
  if (days >= 2) return `${Math.round(days)} d`;
  // A 10 minute demo stream must not read "1 h left".
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  return `${Math.max(1, Math.round(ms / 3_600_000))} h`;
}

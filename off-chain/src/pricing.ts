// Vesting and pricing math shared by the SDK, the CLI and the frontend.
// `vestedQuantity` mirrors contracts-library `vesting/linear.vested_quantity`
// exactly (floor division), so off-chain amounts match what the validator
// computes.

export const YEAR_MS = 365.25 * 24 * 3600 * 1000;

export function vestedQuantity(total: bigint, start: number, end: number, now: number): bigint {
  if (now <= start) return 0n;
  if (now >= end) return total;
  return (total * BigInt(Math.floor(now - start))) / BigInt(Math.floor(end - start));
}

/** Amount that must stay locked at `now`. */
export function requiredRemainder(total: bigint, start: number, end: number, now: number): bigint {
  return total - vestedQuantity(total, start, end, now);
}

/** Fee on `amount` at `bps` basis points, rounded down (as on-chain). */
export function feeOf(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps)) / 10_000n;
}

export type StreamState = {
  total: bigint; // originally scheduled
  locked: bigint; // still in the vault
  start: number;
  end: number;
};

export function claimable(s: StreamState, now: number): bigint {
  const c = s.locked - requiredRemainder(s.total, s.start, s.end, now);
  return c > 0n ? c : 0n;
}

export type Quote = {
  /** Everything the buyer will receive (claimable now + still to vest). */
  face: number;
  price: number;
  /** 1 − price / face. */
  discount: number;
  /** Annualised yield, or null when it is undefined. */
  apy: number | null;
};

function presentValue(immediate: number, flow: number, years: number, r: number): number {
  if (years <= 0 || flow <= 0) return immediate + Math.max(flow, 0);
  if (Math.abs(r * years) < 1e-9) return immediate + flow;
  return immediate + (flow * (1 - Math.exp(-r * years))) / (r * years);
}

/**
 * Quote buying a stream for `price` (same unit as the locked asset) at `now`.
 * The buyer gets `claimable` at once and the unvested remainder linearly until
 * `end`; the APY is the continuously-compounded rate that discounts that cash
 * flow back to `price`, expressed as e^r − 1.
 */
export function quote(s: StreamState, price: number, now: number): Quote {
  const immediate = Number(claimable(s, now));
  const flow = Number(requiredRemainder(s.total, s.start, s.end, now));
  const face = immediate + flow;
  const years = Math.max(0, (s.end - Math.max(now, s.start)) / YEAR_MS);
  let apy: number | null = null;
  if (price > 0 && flow > 0 && years > 0) {
    let lo = -0.99;
    let hi = 50;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (presentValue(immediate, flow, years, mid) > price) lo = mid;
      else hi = mid;
    }
    apy = Math.exp((lo + hi) / 2) - 1;
  }
  return { face, price, discount: face > 0 ? 1 - price / face : 0, apy };
}

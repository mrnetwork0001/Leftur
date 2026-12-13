// Token amounts in display units (e.g. "1,250.5 tUSD") and back to base units,
// plus the stablecoins the CLI knows by ticker. Pure functions, no I/O.

/** Mainnet stablecoins by ticker: verified policy + asset name units, all 6 decimals. */
export const MAINNET_STABLECOINS: Record<string, { unit: string; decimals: number }> = {
  USDM: { unit: "c48cbb3d5e57ed56e276bc45f99ab39abe94e6cd7ac39fb402da47ad0014df105553444d", decimals: 6 },
  DJED: { unit: "8db269c3ec630e06ae29f74bc39edd1f87c819f1056206e879a1cd61446a65644d6963726f555344", decimals: 6 },
  iUSD: { unit: "f66d78b4a3cb3d37afa0ec36461e51ecbde00f26c8f0a68f94b6988069555344", decimals: 6 },
  USDA: { unit: "fe7c786ab321f41c654ef6c1af7b3250a613c24e4213e0425a7ae45655534441", decimals: 6 },
};

/** A native asset unit: a 28-byte policy id followed by an asset name of at most 32 bytes, in hex. */
export function isAssetUnit(s: string): boolean {
  return /^[0-9a-f]+$/i.test(s) && s.length >= 56 && s.length <= 120 && s.length % 2 === 0;
}

/** The asset name of `unit` as text when it is printable ASCII, else its first hex bytes. */
export function assetLabel(unit: string): string {
  if (unit === "lovelace") return "ADA";
  const hex = unit.slice(56);
  if (!hex) return unit.slice(0, 8);
  const bytes = hex.match(/../g)!.map((b) => parseInt(b, 16));
  // CIP-68 names start with a 4-byte label; show the readable rest.
  const text = String.fromCharCode(...bytes);
  const printable = (t: string) => t.length > 0 && /^[\x20-\x7e]+$/.test(t);
  if (printable(text)) return text;
  if (bytes.length > 4 && printable(text.slice(4))) return text.slice(4);
  return hex.slice(0, 8);
}

/**
 * A display amount ("1000", "1,000.25", "0.5") in base units for a token with
 * `decimals` decimals. Exact (no floating point); rejects negatives, junk and
 * more fractional digits than the token has.
 */
export function parseAmount(display: string, decimals: number): bigint {
  const s = display.trim().replace(/[,_]/g, "");
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!s || !m || (m[1] === "" && (m[2] ?? "") === "")) throw new Error(`Not an amount: "${display}"`);
  const whole = m[1] || "0";
  const frac = (m[2] ?? "").replace(/0+$/, "");
  if (frac.length > decimals) {
    throw new Error(`"${display}" has more than ${decimals} decimal place${decimals === 1 ? "" : "s"}`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Base units as a display amount with thousands separators, trailing zeros trimmed. */
export function formatAmount(base: bigint, decimals: number): string {
  const neg = base < 0n;
  const abs = neg ? -base : base;
  const scale = 10n ** BigInt(decimals);
  const whole = (abs / scale).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = decimals > 0 ? (abs % scale).toString().padStart(decimals, "0").replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

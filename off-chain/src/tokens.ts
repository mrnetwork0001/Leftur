// Token names and decimals for display: the ticker and the number of decimal
// places of a native token, so an amount reads as "100 USDM" rather than
// 100000000 base units.
//
// Sources, in order: ADA; a small built-in table of USD stablecoins (no network
// call); a test stablecoin named in the deployment record; the provider's
// Blockfrost-compatible GET /assets/<unit> (the CIP-26 registry `metadata`, then
// CIP-68 / CIP-25 `onchain_metadata`); and finally the asset name itself, with
// 0 decimals. Framework-agnostic: no Node-only imports.

export type TokenInfo = {
  unit: string;
  ticker: string;
  name: string;
  decimals: number;
  /** A known USD stablecoin. */
  stablecoin: boolean;
  /** A token Leftur minted for testing, worth nothing. */
  test: boolean;
};

export type KnownToken = { unit: string; ticker: string; name: string; decimals: number; test?: boolean };

/**
 * Known USD stablecoins on Cardano Mainnet, all with 6 decimals (checked against
 * the asset registry on 2026-12-13). Mirrors frontend/src/lib/stablecoins.ts.
 */
export const MAINNET_STABLECOINS: KnownToken[] = [
  { unit: "c48cbb3d5e57ed56e276bc45f99ab39abe94e6cd7ac39fb402da47ad0014df105553444d", ticker: "USDM", name: "USDM", decimals: 6 },
  { unit: "8db269c3ec630e06ae29f74bc39edd1f87c819f1056206e879a1cd61446a65644d6963726f555344", ticker: "DJED", name: "Djed USD", decimals: 6 },
  { unit: "f66d78b4a3cb3d37afa0ec36461e51ecbde00f26c8f0a68f94b6988069555344", ticker: "iUSD", name: "iUSD", decimals: 6 },
  { unit: "fe7c786ab321f41c654ef6c1af7b3250a613c24e4213e0425a7ae45655534441", ticker: "USDA", name: "USDA", decimals: 6 },
];

export const ADA_INFO: TokenInfo = { unit: "lovelace", ticker: "ADA", name: "ADA", decimals: 6, stablecoin: false, test: false };

/** CIP-67 labels a CIP-68 asset name starts with: (100) reference, (222) NFT, (333) fungible, (444) rich fungible. */
const CIP67_LABELS = ["000643b0", "000de140", "0014df10", "001bc280"];

/** The asset name (hex) of a unit, without a CIP-67 label prefix. */
export function bareAssetName(unit: string): string {
  const name = unit.slice(56).toLowerCase();
  return CIP67_LABELS.find((l) => name.startsWith(l)) ? name.slice(8) : name;
}

const hexToText = (hex: string): string | null => {
  if (!hex || hex.length % 2) return null;
  try {
    const t = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16)));
    return /^[\x20-\x7e]+$/.test(t) ? t : null;
  } catch {
    return null;
  }
};

/** The asset name as text when it is printable, otherwise its first hex characters. */
export function nameFromUnit(unit: string): string {
  if (unit === "lovelace") return "ADA";
  const bare = bareAssetName(unit);
  return hexToText(bare) ?? (bare.slice(0, 8) || unit.slice(0, 8));
}

/** What is known without asking the chain: the unit's own name, 0 decimals. */
export function fallbackInfo(unit: string): TokenInfo {
  if (unit === "lovelace") return ADA_INFO;
  const t = nameFromUnit(unit);
  return { unit, ticker: t, name: t, decimals: 0, stablecoin: false, test: false };
}

export const fromKnown = (k: KnownToken, stablecoin = true): TokenInfo => ({
  unit: k.unit,
  ticker: k.ticker,
  name: k.name,
  decimals: k.decimals,
  stablecoin,
  test: Boolean(k.test),
});

const str = (v: unknown): string | null => {
  if (typeof v === "string") return v.trim() || null;
  // CIP-25 splits long strings into arrays of chunks.
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.join("").trim() || null;
  return null;
};

/** A decimals field: an integer 0..19 as a number or a numeric string. */
const dec = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 19 ? n : null;
};

/** A ticker short enough for a label. */
const tick = (v: unknown): string | null => {
  const s = str(v);
  return s && s.length <= 16 ? s : null;
};

/**
 * TokenInfo from a Blockfrost GET /assets/<unit> body (null or anything else
 * when the asset has none). The registry wins over on-chain metadata, which wins
 * over the asset name.
 */
export function parseAssetResponse(unit: string, body: unknown): TokenInfo {
  const base = fallbackInfo(unit);
  if (unit === "lovelace" || !body || typeof body !== "object") return base;
  const b = body as { metadata?: Record<string, unknown> | null; onchain_metadata?: Record<string, unknown> | null };
  const reg = b.metadata && typeof b.metadata === "object" ? b.metadata : {};
  const onc = b.onchain_metadata && typeof b.onchain_metadata === "object" ? b.onchain_metadata : {};
  const ticker = tick(reg.ticker) ?? tick(onc.ticker) ?? base.ticker;
  const name = str(reg.name) ?? str(onc.name) ?? ticker;
  const decimals = dec(reg.decimals) ?? dec(onc.decimals) ?? 0;
  return { unit, ticker, name, decimals, stablecoin: false, test: false };
}

/** The built-in table for a network, plus the deployment's test stablecoin when it names one. */
export function knownTokens(network: string, testStablecoin?: unknown): Map<string, TokenInfo> {
  const out = new Map<string, TokenInfo>();
  if (network === "mainnet") for (const s of MAINNET_STABLECOINS) out.set(s.unit, fromKnown(s));
  const t = testStablecoin as Partial<KnownToken> | undefined | null;
  if (t && typeof t.unit === "string" && /^[0-9a-f]{56,120}$/i.test(t.unit)) {
    const ticker = typeof t.ticker === "string" && t.ticker ? t.ticker : "tUSD";
    out.set(t.unit, {
      unit: t.unit,
      ticker,
      name: typeof t.name === "string" && t.name ? t.name : ticker,
      decimals: dec(t.decimals) ?? 6,
      stablecoin: true,
      test: true,
    });
  }
  return out;
}

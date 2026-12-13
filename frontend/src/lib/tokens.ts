// Ticker and decimals of every token the app shows, so 100 USDM reads as
// "100 USDM" and not 100,000,000.
//
// Sources, in order:
//   1. ADA.
//   2. Built-in: the Mainnet USD stablecoins (./stablecoins.ts) and, on Preprod,
//      the test stablecoin named in deployments/<network>.json `testStablecoin`.
//      No network call.
//   3. The provider's Blockfrost-compatible GET /assets/<unit>: the CIP-26
//      registry `metadata`, then CIP-68 / CIP-25 `onchain_metadata`. Read once
//      per unit and kept in memory and localStorage.
//   4. The asset name itself (CIP-67 label stripped) with 0 decimals. Koios
//      users, and units the provider does not know, stay here.
//
// The sync API (tokenMeta, and tickerOf / decimalsOf in ./streams) never waits:
// it answers with what is known and asks for the rest. useTokens() re-renders a
// component when an answer arrives.

import { useEffect, useSyncExternalStore } from "react";
import { config, type ProviderKind } from "./config";
import { deployment } from "./deployment";
import { MAINNET_STABLECOINS, type Stablecoin } from "./stablecoins";
import { useWallet, type Provider } from "./wallet";

export type TokenMeta = {
  unit: string;
  ticker: string;
  name: string;
  decimals: number;
  /** A known USD stablecoin. */
  stablecoin: boolean;
  /** A token Leftur minted for testing, worth nothing. */
  test: boolean;
};

const ADA_META: TokenMeta = { unit: "lovelace", ticker: "ADA", name: "ADA", decimals: 6, stablecoin: false, test: false };

// ------------------------------------------------------------- parsing ---

/** CIP-67 labels a CIP-68 asset name starts with: (100) reference, (222) NFT, (333) fungible, (444) rich fungible. */
const CIP67_LABELS = ["000643b0", "000de140", "0014df10", "001bc280"];

/** The asset name (hex) of a unit, without a CIP-67 label prefix. */
export function bareAssetName(unit: string): string {
  const name = unit.slice(56).toLowerCase();
  return CIP67_LABELS.some((l) => name.startsWith(l)) ? name.slice(8) : name;
}

const hexToText = (hex: string): string | null => {
  if (!hex || hex.length % 2) return null;
  try {
    const t = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16)),
    );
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
export function fallbackMeta(unit: string): TokenMeta {
  if (unit === "lovelace") return ADA_META;
  const t = nameFromUnit(unit);
  return { unit, ticker: t, name: t, decimals: 0, stablecoin: false, test: false };
}

const str = (v: unknown): string | null => {
  if (typeof v === "string") return v.trim() || null;
  // CIP-25 splits long strings into arrays of chunks.
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.join("").trim() || null;
  return null;
};

/** A decimals field: an integer 0..19, as a number or a numeric string. */
const dec = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 19 ? n : null;
};

const tick = (v: unknown): string | null => {
  const s = str(v);
  return s && s.length <= 16 ? s : null;
};

/** TokenMeta from a GET /assets/<unit> body. The registry wins over on-chain metadata, which wins over the asset name. */
export function parseAssetResponse(unit: string, body: unknown): TokenMeta {
  const base = fallbackMeta(unit);
  if (unit === "lovelace" || !body || typeof body !== "object") return base;
  const b = body as { metadata?: Record<string, unknown> | null; onchain_metadata?: Record<string, unknown> | null };
  const reg = b.metadata && typeof b.metadata === "object" ? b.metadata : {};
  const onc = b.onchain_metadata && typeof b.onchain_metadata === "object" ? b.onchain_metadata : {};
  const ticker = tick(reg.ticker) ?? tick(onc.ticker) ?? base.ticker;
  return {
    unit,
    ticker,
    name: str(reg.name) ?? str(onc.name) ?? ticker,
    decimals: dec(reg.decimals) ?? dec(onc.decimals) ?? 0,
    stablecoin: false,
    test: false,
  };
}

// ------------------------------------------------------------ built-in ---

const fromStablecoin = (s: Stablecoin): TokenMeta => ({
  unit: s.unit,
  ticker: s.ticker,
  name: s.name,
  decimals: s.decimals,
  stablecoin: true,
  test: Boolean(s.test),
});

/** The deployment record's test stablecoin, when it has a well-formed one. */
function testStablecoin(): Stablecoin | null {
  const t = (deployment as { testStablecoin?: Partial<Stablecoin> } | null)?.testStablecoin;
  if (!t || typeof t.unit !== "string" || !/^[0-9a-f]{56,120}$/i.test(t.unit)) return null;
  const ticker = typeof t.ticker === "string" && t.ticker ? t.ticker : "tUSD";
  return {
    unit: t.unit,
    ticker,
    name: typeof t.name === "string" && t.name ? t.name : ticker,
    decimals: dec(t.decimals) ?? 6,
    test: true,
  };
}

const known = new Map<string, TokenMeta>();
if (config.network === "mainnet") for (const s of MAINNET_STABLECOINS) known.set(s.unit, fromStablecoin(s));
const testCoin = testStablecoin();
if (testCoin) known.set(testCoin.unit, fromStablecoin(testCoin));

/** The stablecoins this network knows without a call: the Mainnet four, or Preprod's test token. */
export const knownStablecoins = (): TokenMeta[] => [...known.values()];

// --------------------------------------------------------------- store ---

const STORE_KEY = `leftur.tokens.v1.${config.network}`;
/** Registry entries rarely change; a week keeps a browser from asking again on every visit. */
const TTL_MS = 7 * 86_400_000;

type Stored = TokenMeta & { at: number };
const cache = new Map<string, TokenMeta>();
/** When each cached entry was read, so it expires a week after that read. */
const readAt = new Map<string, number>();
try {
  const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Record<string, Stored>;
  for (const [unit, m] of Object.entries(raw)) {
    if (m && typeof m.ticker === "string" && dec(m.decimals) !== null && Date.now() - m.at < TTL_MS) {
      cache.set(unit, { ...fallbackMeta(unit), ticker: m.ticker, name: m.name ?? m.ticker, decimals: m.decimals });
      readAt.set(unit, m.at);
    }
  }
} catch {
  // no storage, or a malformed entry: start empty
}

function remember(unit: string, m: TokenMeta) {
  cache.set(unit, m);
  readAt.set(unit, Date.now());
  try {
    const all = Object.fromEntries([...cache].map(([u, x]) => [u, { ...x, at: readAt.get(u) ?? Date.now() }]));
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    // no storage: the memory cache still holds them for this visit
  }
}

/** undefined until a component reports the provider; null when there is none. */
let provider: Provider | null | undefined;
let providerKind: ProviderKind | null = null;
const waiting = new Set<string>();
const inFlight = new Set<string>();
/** Units whose read failed for a reason other than "not found": retried when the provider changes. */
const failed = new Set<string>();

let version = 0;
const listeners = new Set<() => void>();
const notify = () => {
  version++;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Only a Blockfrost-compatible provider has GET /assets/<unit>. */
const canRead = () => provider != null && providerKind !== "koios" && typeof (provider as { get?: unknown }).get === "function";

function read(unit: string) {
  if (inFlight.has(unit) || failed.has(unit) || cache.has(unit)) return;
  if (provider === undefined) {
    waiting.add(unit);
    return;
  }
  if (!canRead()) return;
  const p = provider as Provider & { get(url: string): Promise<unknown> };
  inFlight.add(unit);
  p.get(`assets/${unit}`)
    .then((body) => {
      remember(unit, parseAssetResponse(unit, body));
    })
    .catch((e: unknown) => {
      // Mesh throws the HTTP error as a JSON string. Not found: the asset name it is, and remembered.
      if (/"status":\s*404/.test(String(e))) {
        remember(unit, fallbackMeta(unit));
      } else {
        failed.add(unit);
      }
    })
    .finally(() => {
      inFlight.delete(unit);
      if (p === provider) notify();
    });
}

/** Called by useTokens with the app's provider; reads whatever was asked for before it was known. */
function setProvider(p: Provider | null, kind: ProviderKind) {
  if (p === provider && kind === providerKind) return;
  provider = p;
  providerKind = kind;
  failed.clear();
  const todo = [...waiting];
  waiting.clear();
  for (const u of todo) read(u);
  notify();
}

// ----------------------------------------------------------------- API ---

/** Ticker, name and decimals of a unit, as far as they are known now. Asks the provider for the rest. */
export function tokenMeta(unit: string): TokenMeta {
  if (unit === "lovelace") return ADA_META;
  const k = known.get(unit) ?? cache.get(unit);
  if (k) return k;
  read(unit);
  return fallbackMeta(unit);
}

/**
 * Whether the ticker and decimals of `unit` are final: known, read, or there is
 * nothing more to read (no provider, Koios, or a failed read). Forms wait for
 * this before turning typed amounts into base units.
 */
export function tokenReady(unit: string): boolean {
  if (unit === "lovelace" || known.has(unit) || cache.has(unit) || failed.has(unit)) return true;
  if (provider === undefined) return false;
  return !canRead();
}

export const isStablecoin = (unit: string): boolean => known.get(unit)?.stablecoin ?? false;

/** The stablecoin entry for `unit` (test: true for the Preprod test token), or null. */
export const stablecoinOf = (unit: string): TokenMeta | null => {
  const k = known.get(unit);
  return k?.stablecoin ? k : null;
};

/**
 * Keeps the metadata reader on the app's provider and re-renders the calling
 * component whenever a token's ticker or decimals arrive. Returns a counter that
 * changes with them, for memo dependencies.
 */
export function useTokens(): number {
  const { provider: p, providerSettings } = useWallet();
  useEffect(() => setProvider(p, providerSettings.provider), [p, providerSettings.provider]);
  return useSyncExternalStore(subscribe, () => version);
}

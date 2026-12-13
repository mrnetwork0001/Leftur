// ADA <-> USD stablecoin swaps on Mainnet through the Minswap Aggregator API
// (https://docs.minswap.org/developer/aggregator-api). Public: no API key, no
// partner id, and it sends `Access-Control-Allow-Origin: *`, so the browser
// calls it directly. It routes across Minswap, SundaeSwap, WingRiders, Splash,
// VyFinance, Danogo and others, and returns an unsigned transaction for the
// user's own address. Leftur adds no fee and never holds the funds: the user's
// wallet signs, and the aggregator submits the signed transaction.
//
// Flow: estimate -> build-tx (unsigned CBOR) -> wallet signs (witness set) ->
// finalize-and-submit-tx (Minswap merges the witnesses and submits).
// There is no Preprod endpoint: swaps exist on Mainnet only.

import { cst, resolveTxHash } from "@meshsdk/core";
import { MAINNET_STABLECOINS } from "./stablecoins";

export const AGGREGATOR_URL = "https://agg-api.minswap.org/aggregator";

export type SwapToken = { unit: string; ticker: string; name: string; decimals: number };

export const ADA_TOKEN: SwapToken = { unit: "lovelace", ticker: "ADA", name: "Cardano", decimals: 6 };
export const STABLECOINS: SwapToken[] = MAINNET_STABLECOINS.filter((s) => !s.test);
export const SWAP_TOKENS: SwapToken[] = [ADA_TOKEN, ...STABLECOINS];
export const tokenByUnit = (unit: string) => SWAP_TOKENS.find((t) => t.unit === unit) ?? null;

/** Slippage choices, in percent. */
export const SLIPPAGES = [0.5, 1, 2] as const;
export type Slippage = (typeof SLIPPAGES)[number];

/** Minswap's own fee: 0.1% of the ADA side of the trade, at least this much, always paid in ADA. */
export const MIN_AGGREGATOR_FEE_ADA = 0.85;

export type RouteHop = {
  pool_id: string;
  protocol: string;
  token_in: string;
  token_out: string;
  amount_in: string;
  amount_out: string;
  min_amount_out: string;
  lp_fee: string;
  dex_fee: string;
  deposits: string;
  price_impact: number;
};

/** All amounts are decimal strings (amount_in_decimal = true): "1.5" ADA, not 1500000. */
export type Quote = {
  token_in: string;
  token_out: string;
  amount_in: string;
  amount_out: string;
  min_amount_out: string;
  /** Pool fees, in the input token; already inside amount_out. */
  total_lp_fee: string;
  /** Batcher fees of order-based DEXes, in ADA. */
  total_dex_fee: string;
  /** ADA locked with order-based DEX orders and returned when the order fills. */
  deposits: string;
  /** Percent: 0.5 means 0.5%. */
  avg_price_impact: number;
  paths: RouteHop[][];
  /** In ADA. */
  aggregator_fee?: string;
  aggregator_fee_percent?: number;
};

export type QuoteRequest = {
  from: string;
  to: string;
  /** Decimal text in `from` units, e.g. "10" ADA or "12.5" USDM. */
  amount: string;
  /** Percent. */
  slippage: number;
  /**
   * Restrict routing to these protocols (the aggregator's `include_protocols`). Minswap's own
   * pools stay available to the router whatever the filter, so a route can still use them.
   */
  include?: string[];
};

export class SwapApiError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

async function call<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${AGGREGATOR_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new SwapApiError("Could not reach the Minswap aggregator. Check your connection and try again.", "Network");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    // not JSON: handled below
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; message?: string; details?: { code?: string; asset?: string; missingQty?: string } };
    throw new SwapApiError(plainError(d), d.details?.code ?? d.error ?? `HTTP ${res.status}`);
  }
  return data as T;
}

/** The aggregator's error in words a user can act on. */
function plainError(d: { error?: string; message?: string; details?: { code?: string; asset?: string; missingQty?: string } }): string {
  if (d.details?.code === "INSUFFICIENT_BALANCE") {
    const unit = (d.details.asset ?? "").replace(".", "");
    const t = unit === "lovelace" || unit === "" ? ADA_TOKEN : tokenByUnit(unit);
    const ticker = t?.ticker ?? "of that token";
    const short = d.details.missingQty && t ? ` About ${fmtDecimal(Number(d.details.missingQty) / 10 ** t.decimals)} ${ticker} short.` : "";
    return `Your wallet does not have enough ${ticker} for this swap and its fees.${short} Lower the amount.`;
  }
  if (d.error === "QuoteNotFoundError") return "No route for this pair and amount right now. Try a larger amount.";
  if (d.error === "NotFoundPartnerError") return "The aggregator rejected the request.";
  return d.message || d.error || "The aggregator could not handle this request.";
}

const estimateBody = (r: QuoteRequest) => ({
  amount: r.amount,
  token_in: r.from,
  token_out: r.to,
  slippage: r.slippage,
  allow_multi_hops: true,
  ...(r.include?.length ? { include_protocols: r.include } : {}),
});

/** Best route and output for `amount` of `from`. Read-only. */
export function estimate(r: QuoteRequest, signal?: AbortSignal): Promise<Quote> {
  return call<Quote>("/estimate", { ...estimateBody(r), amount_in_decimal: true }, signal);
}

/**
 * An unsigned transaction that swaps for `sender`. `minOut` is the least the
 * swap may return (decimal text); it must be at least the estimate's.
 */
export async function buildSwapTx(r: QuoteRequest, sender: string, minOut: string): Promise<string> {
  const { cbor } = await call<{ cbor: string }>("/build-tx", {
    sender,
    min_amount_out: minOut,
    amount_in_decimal: true,
    estimate: estimateBody(r),
  });
  return cbor;
}

/** Hand the unsigned CBOR and the wallet's witness set to Minswap, which joins them and submits. Returns the tx hash. */
export async function submitSwap(cbor: string, witnessSet: string): Promise<string> {
  const { tx_id } = await call<{ tx_id: string }>("/finalize-and-submit-tx", { cbor, witness_set: witnessSet });
  return tx_id;
}

/** What the built transaction says about itself: its hash and the network fee, in lovelace. */
export function inspectTx(cbor: string): { hash: string; fee: bigint } {
  const tx = cst.Transaction.fromCbor(cst.TxCBOR(cbor));
  return { hash: resolveTxHash(cbor), fee: tx.body().fee() };
}

// ------------------------------------------------------------ DEX options ---

/** The DEXes the aggregator routes through, by brand, with the protocol ids that belong to each. */
export const DEX_FAMILIES: { id: string; name: string; protocols: string[] }[] = [
  { id: "minswap", name: "Minswap", protocols: ["MinswapV2", "Minswap", "MinswapStable"] },
  { id: "sundaeswap", name: "SundaeSwap", protocols: ["SundaeSwapV3", "SundaeSwapV4", "SundaeSwap", "SundaeSwapStable"] },
  { id: "wingriders", name: "WingRiders", protocols: ["WingRidersV2", "WingRiders", "WingRidersStableV2"] },
  { id: "splash", name: "Splash", protocols: ["Splash", "SplashStable", "Spectrum"] },
  { id: "cswap", name: "CSwap", protocols: ["CswapV1"] },
  { id: "vyfi", name: "VyFi", protocols: ["VyFinance"] },
  { id: "muesliswap", name: "MuesliSwap", protocols: ["MuesliSwap"] },
  { id: "danogo", name: "Danogo", protocols: ["DanogoCLMMV1"] },
];

/** The brand a protocol id belongs to ("SundaeSwapV3" is SundaeSwap). Unknown ids are shown as they are. */
export function dexBrand(protocol: string): string {
  const f = DEX_FAMILIES.find((d) => d.protocols.includes(protocol) || protocol.startsWith(d.protocols[0]!.replace(/V\d+$/, "")));
  return f?.name ?? protocol;
}

/** Brands along a route, in order of first use, e.g. ["SundaeSwap", "Minswap"]. */
export function routeBrands(q: Quote): string[] {
  const seen: string[] = [];
  for (const path of q.paths ?? []) for (const hop of path) {
    const b = dexBrand(hop.protocol);
    if (!seen.includes(b)) seen.push(b);
  }
  return seen;
}

export type RouteOption = {
  /** "best" for the aggregator's own pick, else a DEX_FAMILIES id. */
  id: string;
  /** "Best route", or the DEX brand the option was asked for. */
  title: string;
  /** Brands the route actually uses. */
  brands: string[];
  /** The filter to send again when building, so the signed route is the chosen one. */
  include?: string[];
  quote: Quote;
  /** Output minus the DEX batcher fee, valued in the output token: what the ranking uses. */
  net: number;
  /** True for the aggregator's unfiltered best route (or the DEX option that equals it). */
  best: boolean;
};

/** Output after the batcher fee (paid in ADA), valued in the output token. Deposits come back, so they do not count. */
function netOut(q: Quote, from: string): number {
  const out = Number(q.amount_out);
  const fee = Number(q.total_dex_fee || 0);
  if (!fee) return out;
  if (from === "lovelace") return out - fee * (out / Number(q.amount_in || 1));
  return out - fee;
}

/** Run `tasks` with at most `limit` in flight. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<PromiseSettledResult<T>[]> {
  const results: PromiseSettledResult<T>[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      try {
        results[i] = { status: "fulfilled", value: await tasks[i]!() };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

/**
 * Quotes for the same swap from each DEX, plus the aggregator's best route, ranked by what you
 * receive after DEX fees. One estimate per DEX, restricted with `include_protocols`; a DEX with no
 * pool for the pair, or whose route falls back to Minswap pools only, is left out. Identical routes
 * are shown once. Read-only.
 */
export async function compareDexes(r: QuoteRequest, signal?: AbortSignal): Promise<RouteOption[]> {
  const asks: { id: string; title: string; include?: string[] }[] = [
    { id: "best", title: "Best route" },
    ...DEX_FAMILIES.map((d) => ({ id: d.id, title: d.name, include: d.protocols })),
  ];
  const settled = await pool(
    asks.map((a) => () => estimate({ ...r, include: a.include }, signal)),
    5,
  );
  if (signal?.aborted) throw new DOMException("aborted", "AbortError");
  const options: RouteOption[] = [];
  const sig = (q: Quote) => `${q.amount_out}|${JSON.stringify((q.paths ?? []).map((p) => p.map((h) => h.pool_id)))}`;
  const seen = new Map<string, RouteOption>();
  let firstError: unknown = null;
  settled.forEach((s, i) => {
    const a = asks[i]!;
    if (s.status === "rejected") {
      firstError ??= s.reason;
      return;
    }
    const q = s.value;
    if (!q.paths?.length || !(Number(q.amount_out) > 0)) return;
    const brands = routeBrands(q);
    // A DEX option must actually use that DEX (Minswap pools are always open to the router).
    if (a.id !== "best" && !brands.includes(a.title)) return;
    const key = sig(q);
    const dup = seen.get(key);
    if (dup) {
      // The best route that is also one DEX's route: one row, titled by the DEX, marked best.
      if (a.id !== "best" && dup.id === "best" && brands.length === 1) {
        Object.assign(dup, { id: a.id, title: a.title, include: a.include });
      }
      return;
    }
    const opt: RouteOption = { id: a.id, title: a.title, brands, include: a.include, quote: q, net: netOut(q, r.from), best: a.id === "best" };
    seen.set(key, opt);
    options.push(opt);
  });
  if (!options.length) throw firstError ?? new SwapApiError("No DEX has a route for this pair and amount right now.", "NoRoute");
  // The unfiltered best route on a single DEX and that DEX's own quote are one choice, not two rows
  // with the same name: keep whichever gives more, marked as the aggregator's pick.
  const best = options.find((o) => o.id === "best");
  if (best && best.brands.length === 1) {
    const same = options.find((o) => o !== best && o.brands.length === 1 && o.brands[0] === best.brands[0]);
    if (same) {
      const keep = same.net >= best.net ? same : best;
      const drop = keep === same ? best : same;
      options.splice(options.indexOf(drop), 1);
      Object.assign(keep, { best: true });
      if (keep === best) Object.assign(best, { id: same.id, title: same.title, include: same.include });
    } else best.title = best.brands[0]!;
  }
  return options.sort((x, y) => y.net - x.net);
}

/** DEX names along the route, in order of first use, e.g. ["MinswapV2", "SundaeSwapV3"]. */
export function routeDexes(q: Quote): string[] {
  const seen: string[] = [];
  for (const path of q.paths ?? []) for (const hop of path) if (!seen.includes(hop.protocol)) seen.push(hop.protocol);
  return seen;
}

/** Readable DEX name from the aggregator's protocol id. */
export function dexName(protocol: string): string {
  const m = /^([A-Za-z]+?)(CLMM)?(Stable)?(V\d+)?$/.exec(protocol);
  if (!m) return protocol;
  const base = { WingRiders: "WingRiders", SundaeSwap: "SundaeSwap", MuesliSwap: "MuesliSwap", VyFinance: "VyFinance", Cswap: "CSwap" }[m[1]!] ?? m[1]!;
  return [base, m[2] && "CLMM", m[3] && "Stable", m[4]?.toLowerCase()].filter(Boolean).join(" ");
}

/** True when part of the route places an order that a DEX batcher fills later, instead of swapping in this transaction. */
export const usesBatcher = (q: Quote) => Number(q.total_dex_fee || 0) > 0 || Number(q.deposits || 0) > 0;

/** A decimal for display: grouped, at most `max` fraction digits, trailing zeros dropped. */
export function fmtDecimal(v: number | string, max = 6): string {
  const n = typeof v === "string" ? Number(v) : v;
  if (!Number.isFinite(n)) return String(v);
  return n.toLocaleString("en-US", { maximumFractionDigits: max });
}

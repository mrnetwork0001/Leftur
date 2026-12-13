// One view of a vesting stream for every page: live from the chain (a vault UTxO,
// joined with its listing when the Position NFT is at the market) or a demo
// sample, which the UI always labels as such.

import { useEffect, useMemo, useState } from "react";
import type { LefturParams, Listing as LiveListing, Stream as LiveStream } from "leftur-off-chain";
import type { PositionState } from "../components/ui";
import { tokenMeta, useTokens } from "./tokens";
import { useWallet } from "./wallet";
import type { StreamState } from "./yield";

export type AssetInfo = { ticker: string; decimals: number; unit: string };

export type ListingView = {
  ask: AssetInfo & { amount: bigint };
  /** Ask asset equals the locked asset, so a yield can be quoted. */
  sameAsset: boolean;
  seller: string;
  expiry: number | null;
  live?: LiveListing;
};

export type StreamView = {
  /** Position NFT unit (policy + name), or a demo id. */
  id: string;
  /** Position NFT asset name (hex). */
  position: string;
  label: string;
  category: string;
  asset: AssetInfo;
  stream: StreamState;
  recovery: number;
  state: PositionState;
  listing?: ListingView;
  vaultAddress?: string;
  vaultRef?: string;
  lockerKeyHash?: string;
  live?: LiveStream;
  demo: boolean;
};

/**
 * Ticker and decimals as far as they are known now (see ./tokens). A component
 * that shows them calls useTokens() (useStreams does) so it re-renders when a
 * token's metadata arrives.
 */
export const tickerOf = (unit: string) => tokenMeta(unit).ticker;
export const decimalsOf = (unit: string) => tokenMeta(unit).decimals;
const assetInfo = (unit: string): AssetInfo => ({ ticker: tickerOf(unit), decimals: decimalsOf(unit), unit });

export function fromLive(s: LiveStream, l?: LiveListing): StreamView {
  const asset = s.datum.bundle[0]!;
  return {
    id: s.unit,
    position: s.datum.position,
    label: `Stream ${s.datum.position.slice(0, 8)}`,
    category: asset.unit === "lovelace" ? "ADA stream" : `${tickerOf(asset.unit)} stream`,
    asset: assetInfo(asset.unit),
    stream: { total: asset.total, locked: s.locked[asset.unit] ?? 0n, start: s.datum.start, end: s.datum.end },
    recovery: s.datum.recovery,
    state: l ? "listed" : "streaming",
    listing: l
      ? {
          ask: { ...assetInfo(l.datum.askUnit), amount: l.datum.askAmount },
          sameAsset: l.datum.askUnit === asset.unit,
          seller: l.datum.seller,
          expiry: l.datum.expiry,
          live: l,
        }
      : undefined,
    vaultAddress: s.utxo.output.address,
    vaultRef: `${s.utxo.input.txHash}#${s.utxo.input.outputIndex}`,
    lockerKeyHash: s.datum.lockerKeyHash,
    live: s,
    demo: false,
  };
}

/** Join vault UTxOs with listings by Position NFT unit. */
export function joinLive(streams: LiveStream[], listings: LiveListing[]): StreamView[] {
  const byUnit = new Map(listings.map((l) => [l.unit, l]));
  return streams.map((s) => fromLive(s, byUnit.get(s.unit)));
}

// ---------------------------------------------------------------------------
// Demo samples, shown only when no provider key is configured.
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const T0 = Date.now();
const ADA = assetInfo("lovelace");

function demo(
  n: number,
  label: string,
  category: string,
  total: bigint,
  locked: bigint,
  startDays: number,
  endDays: number,
  ask?: bigint,
): StreamView {
  const position = `0${n}5eed${"a1b2c3d4".repeat(7)}${n}${n}`.slice(0, 64);
  return {
    id: `demo-${n}`,
    position,
    label,
    category,
    asset: ADA,
    stream: { total, locked, start: T0 + startDays * DAY, end: T0 + endDays * DAY },
    recovery: T0 + (endDays + 90) * DAY,
    state: ask ? "listed" : "streaming",
    listing: ask
      ? { ask: { ...ADA, amount: ask }, sameAsset: true, seller: `addr_test1qz${"x".repeat(4)}demo${n}`, expiry: null }
      : undefined,
    demo: true,
  };
}

export const demoStreams: StreamView[] = [
  demo(1, "Fund 13 · Developer tooling grant", "Catalyst grant", 60_000_000_000n, 44_000_000_000n, -110, 255, 40_600_000_000n),
  demo(2, "Contributor stream · Q1–Q2", "DAO payroll", 12_000_000_000n, 9_600_000_000n, -45, 135, 9_050_000_000n),
  demo(3, "Core team unlock", "Team lock", 250_000_000_000n, 250_000_000_000n, 20, 385, 218_000_000_000n),
  demo(4, "Intersect committee stipend", "Committee payout", 18_000_000_000n, 12_600_000_000n, -60, 120, 11_950_000_000n),
  demo(5, "Design contributor stream", "DAO payroll", 6_000_000_000n, 4_300_000_000n, -30, 60),
];

export function findDemo(id: string) {
  return demoStreams.find((d) => d.id === id);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export type StreamsResult = {
  streams: StreamView[] | null;
  params: LefturParams | null;
  error: string | null;
  live: boolean;
  /** When the data was read, for vesting maths. */
  now: number;
};

/** Live streams and Settings when a provider and deployment exist, demo samples otherwise. */
export function useStreams(): StreamsResult {
  const { leftur, live, version } = useWallet();
  // Views carry ticker and decimals, so they are rebuilt when token metadata arrives.
  const tokens = useTokens();
  const [raw, setRaw] = useState<{ streams: LiveStream[]; listings: LiveListing[] } | null>(null);
  const [state, setState] = useState<Omit<StreamsResult, "live">>({
    streams: live ? null : demoStreams,
    params: null,
    error: null,
    now: Date.now(),
  });

  useEffect(() => {
    if (!leftur) {
      setRaw(null);
      setState({ streams: demoStreams, params: null, error: null, now: Date.now() });
      return;
    }
    let cancelled = false;
    Promise.all([leftur.fetchStreams(), leftur.fetchListings(), leftur.fetchParams()])
      .then(([streams, listings, { params }]) => {
        if (cancelled) return;
        setRaw({ streams, listings });
        setState({ streams: joinLive(streams, listings), params, error: null, now: Date.now() });
      })
      .catch((e) => {
        if (!cancelled)
          setState((s) => ({ ...s, streams: s.streams ?? [], error: e instanceof Error ? e.message : String(e) }));
      });
    return () => {
      cancelled = true;
    };
  }, [leftur, version]);

  const streams = useMemo(
    () => (raw ? joinLive(raw.streams, raw.listings) : state.streams),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tokens: rebuild when ticker or decimals arrive
    [raw, state.streams, tokens],
  );

  return { ...state, streams, live };
}

/** Re-render every `ms` so claimable amounts tick. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

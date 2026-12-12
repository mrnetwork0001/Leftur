// Open offers (bids) on Position NFTs, read from the offer validator's address
// and grouped by the Position NFT they are for.

import { useEffect, useMemo, useState } from "react";
import type { Offer } from "leftur-off-chain";
import { useWallet } from "./wallet";

export type { Offer };

/** Smallest ADA offer the SDK builds, and the ledger minimum for the treasury output. */
export const MIN_ADA_OFFER = 3_000_000n;
export const MIN_FEE_OUTPUT = 1_500_000n;

export type OffersResult = {
  /** Every funded offer, null while the first read is in flight. */
  offers: Offer[] | null;
  /** Offers by Position NFT unit, best first. */
  byUnit: Map<string, Offer[]>;
  error: string | null;
};

export const offerKey = (o: Offer) => `${o.utxo.input.txHash}#${o.utxo.input.outputIndex}`;

export const isExpired = (o: Offer, now: number) => o.datum.expiry !== null && o.datum.expiry <= now;

/** ADA offers first, largest first; other assets after, largest first. */
function byBest(a: Offer, b: Offer) {
  const ada = (o: Offer) => (o.datum.offerUnit === "lovelace" ? 1 : 0);
  if (ada(a) !== ada(b)) return ada(b) - ada(a);
  return a.datum.offerAmount === b.datum.offerAmount ? 0 : a.datum.offerAmount > b.datum.offerAmount ? -1 : 1;
}

/** The best offer that can still be accepted. */
export function bestOffer(offers: Offer[] | undefined, now: number): Offer | undefined {
  return (offers ?? []).filter((o) => !isExpired(o, now)).sort(byBest)[0];
}

/** Offers that can still be accepted. */
export function openOffers(offers: Offer[] | undefined, now: number): Offer[] {
  return (offers ?? []).filter((o) => !isExpired(o, now));
}

/**
 * What the treasury output takes from an accepted offer. The protocol fee is
 * `bps` of the offer; an ADA output cannot be smaller than the ledger minimum,
 * so on small ADA offers the output is raised to 1.5 ADA out of the proceeds.
 */
export function offerFee(offerUnit: string, offerAmount: bigint, bps: number): { fee: bigint; raised: boolean } {
  const fee = (offerAmount * BigInt(bps)) / 10_000n;
  if (fee <= 0n) return { fee: 0n, raised: false };
  if (offerUnit === "lovelace" && fee < MIN_FEE_OUTPUT) return { fee: MIN_FEE_OUTPUT, raised: true };
  return { fee, raised: false };
}

/** Open offers when a provider and deployment exist; empty otherwise. */
export function useOffers(): OffersResult {
  const { leftur, version } = useWallet();
  const [state, setState] = useState<{ offers: Offer[] | null; error: string | null }>({
    offers: leftur ? null : [],
    error: null,
  });

  useEffect(() => {
    if (!leftur) {
      setState({ offers: [], error: null });
      return;
    }
    let cancelled = false;
    leftur
      .fetchOffers()
      .then((offers) => {
        if (!cancelled) setState({ offers, error: null });
      })
      .catch((e) => {
        if (!cancelled)
          setState((s) => ({ offers: s.offers ?? [], error: e instanceof Error ? e.message : String(e) }));
      });
    return () => {
      cancelled = true;
    };
  }, [leftur, version]);

  const byUnit = useMemo(() => {
    const m = new Map<string, Offer[]>();
    for (const o of state.offers ?? []) m.set(o.unit, [...(m.get(o.unit) ?? []), o]);
    for (const list of m.values()) list.sort(byBest);
    return m;
  }, [state.offers]);

  return { offers: state.offers, byUnit, error: state.error };
}

// Sample listings shown until the Leftur validators are deployed and a provider
// key is configured. Everything here is clearly labelled "demo" in the UI.

import type { Listing as LiveListing } from "leftur-off-chain";
import type { StreamState } from "./yield";

/** A listing as the marketplace shows it: live from chain, or a demo sample. */
export type Listing = {
  id: string;
  label: string;
  category: string;
  asset: { ticker: string; decimals: number; unit: string };
  stream: StreamState;
  ask: { ticker: string; amount: bigint; sameAsset: boolean };
  seller: string;
  recovery?: number;
  live?: LiveListing;
};

const hexToText = (hex: string) => {
  try {
    const t = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16)),
    );
    return /^[\x20-\x7e]+$/.test(t) ? t : hex.slice(0, 8);
  } catch {
    return hex.slice(0, 8);
  }
};

export const tickerOf = (unit: string) => (unit === "lovelace" ? "ADA" : hexToText(unit.slice(56)));
const decimalsOf = (unit: string) => (unit === "lovelace" ? 6 : 0);

/** Adapt an on-chain listing (with its stream) to the marketplace view. */
export function fromLive(l: LiveListing): Listing | null {
  const s = l.stream;
  if (!s) return null;
  const asset = s.datum.bundle[0]!;
  return {
    id: `${l.utxo.input.txHash}#${l.utxo.input.outputIndex}`,
    label: `Stream ${l.datum.position.slice(0, 8)}…`,
    category: asset.unit === "lovelace" ? "ADA stream" : "Token stream",
    asset: { ticker: tickerOf(asset.unit), decimals: decimalsOf(asset.unit), unit: asset.unit },
    stream: { total: asset.total, locked: s.locked[asset.unit] ?? 0n, start: s.datum.start, end: s.datum.end },
    ask: { ticker: tickerOf(l.datum.askUnit), amount: l.datum.askAmount, sameAsset: l.datum.askUnit === asset.unit },
    seller: `${l.datum.seller.slice(0, 14)}…${l.datum.seller.slice(-4)}`,
    recovery: s.datum.recovery,
    live: l,
  };
}

const DAY = 86_400_000;
const now = Date.now();

export const demoListings: Listing[] = [
  {
    id: "demo-1",
    label: "Fund 13 · Developer tooling grant",
    category: "Catalyst grant",
    asset: { ticker: "ADA", decimals: 6, unit: "lovelace" },
    stream: {
      total: 60_000_000_000n,
      locked: 41_200_000_000n,
      start: now - 110 * DAY,
      end: now + 255 * DAY,
    },
    ask: { ticker: "ADA", amount: 37_600_000_000n, sameAsset: true },
    seller: "addr_test1qz…8h4k",
  },
  {
    id: "demo-2",
    label: "Contributor stream · Q1–Q2",
    category: "DAO payroll",
    asset: { ticker: "ADA", decimals: 6, unit: "lovelace" },
    stream: {
      total: 12_000_000_000n,
      locked: 9_000_000_000n,
      start: now - 45 * DAY,
      end: now + 135 * DAY,
    },
    ask: { ticker: "ADA", amount: 8_620_000_000n, sameAsset: true },
    seller: "addr_test1qp…r2vd",
  },
  {
    id: "demo-3",
    label: "Core team cliffless unlock",
    category: "Team lock",
    asset: { ticker: "ADA", decimals: 6, unit: "lovelace" },
    stream: {
      total: 250_000_000_000n,
      locked: 250_000_000_000n,
      start: now + 20 * DAY,
      end: now + 385 * DAY,
    },
    ask: { ticker: "ADA", amount: 218_000_000_000n, sameAsset: true },
    seller: "addr_test1qr…0x7s",
  },
  {
    id: "demo-4",
    label: "Seed round token vesting",
    category: "Investor lock",
    asset: { ticker: "tLEFT", decimals: 0, unit: "demo.tLEFT" },
    stream: {
      total: 1_000_000n,
      locked: 640_000n,
      start: now - 200 * DAY,
      end: now + 165 * DAY,
    },
    ask: { ticker: "ADA", amount: 9_500_000_000n, sameAsset: false },
    seller: "addr_test1qq…m3fa",
  },
];

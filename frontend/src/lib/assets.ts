// What the connected wallet can lock in a stream: ADA and the fungible native
// tokens it holds. Shared by the Create form and the Payroll page.

import { useEffect, useMemo, useState } from "react";
import { deserializeAddress } from "@meshsdk/core";
import { config } from "./config";
import { decimalsOf, tickerOf, type AssetInfo } from "./streams";
import { useTokens } from "./tokens";
import { readWalletBalances, useWallet } from "./wallet";

export const ADA = "lovelace";

/** Creation fee in basis points, as stored in the settings datum (0.25%). */
export const CREATE_FEE_BPS = 25n;

export type HeldToken = { unit: string; quantity: bigint };

export type WalletAssets = {
  /** null until the first read finishes, or when no wallet is connected. */
  lovelace: bigint | null;
  /** Fungible tokens only: Position NFTs and quantity-1 assets are left out. */
  tokens: HeldToken[];
  loading: boolean;
};

/** A counter that advances every `ms` while the tab is in view: a dependency for cheap polling. */
export function useTick(ms: number) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && setN((v) => v + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return n;
}

/** How often the connected wallet's own UTxOs are read again, so a balance follows the chain within seconds. */
export const WALLET_POLL_MS = 6_000;

/** ADA and token balances of the connected wallet, re-read every few seconds and after every transaction. */
export function useWalletAssets(): WalletAssets {
  const { provider, connection, version, deployment } = useWallet();
  const address = connection.kind === "none" ? null : connection.address;
  const positionPolicy = deployment?.vaultHash;
  const [state, setState] = useState<WalletAssets>({ lovelace: null, tokens: [], loading: false });
  const tick = useTick(WALLET_POLL_MS);
  const tokenVersion = useTokens();

  useEffect(() => {
    if (!provider || !address) {
      setState({ lovelace: null, tokens: [], loading: false });
      return;
    }
    let cancelled = false;
    // Only the first read shows as loading; background refreshes keep the last figures on screen.
    setState((s) => (s.lovelace === null ? { ...s, loading: true } : s));
    readWalletBalances(connection, provider)
      .then((sums) => {
        if (cancelled || !sums) return;
        const tokens = [...sums]
          .filter(([unit, q]) => unit !== ADA && q > 1n && unit.slice(0, 56) !== positionPolicy)
          .map(([unit, quantity]) => ({ unit, quantity }));
        setState({ lovelace: sums.get(ADA) ?? 0n, tokens, loading: false });
      })
      // A failed background read keeps the last figures; only a failed first read shows nothing.
      .catch(() => !cancelled && setState((s) => (s.lovelace === null ? { lovelace: null, tokens: [], loading: false } : s)));
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the connection changes with its address
  }, [provider, address, version, positionPolicy, tick]);

  // Sorted by ticker at render time: a ticker can arrive after the balances.
  const tokens = useMemo(
    () => [...state.tokens].sort((a, b) => tickerOf(a.unit).localeCompare(tickerOf(b.unit)) || a.unit.localeCompare(b.unit)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tokenVersion: tickers changed
    [state.tokens, tokenVersion],
  );
  return useMemo(() => ({ ...state, tokens }), [state, tokens]);
}

export const assetInfoOf = (unit: string): AssetInfo => ({
  ticker: tickerOf(unit),
  decimals: decimalsOf(unit),
  unit,
});

/** The chosen unit if the wallet still holds it, otherwise ADA. */
export function heldOrAda(unit: string, assets: WalletAssets): string {
  return unit === ADA || assets.tokens.some((t) => t.unit === unit) ? unit : ADA;
}

/** Wallet balance of `unit` in base units, or null when it is not known. */
export function balanceOf(unit: string, assets: WalletAssets): bigint | null {
  if (unit === ADA) return assets.lovelace;
  return assets.tokens.find((t) => t.unit === unit)?.quantity ?? null;
}

/** Keep only what an amount field for `decimals` may contain. */
export function cleanAmount(text: string, decimals: number): string {
  if (decimals === 0) return text.replace(/[^0-9]/g, "");
  const [whole = "", ...rest] = text.replace(/[^0-9.]/g, "").split(".");
  return rest.length ? `${whole}.${rest.join("").slice(0, decimals)}` : whole;
}

/** An amount typed for one asset, kept for another with `decimals`: extra decimal places are cut, not merged. */
export const fitAmount = (text: string, decimals: number) =>
  cleanAmount(decimals === 0 ? text.split(".")[0]! : text, decimals);

/** Exact decimal text to base units ("1.5" at 6 decimals is 1500000n). null when it is not a number. */
export function parseAmount(text: string, decimals: number): bigint | null {
  const t = text.trim().replace(/,/g, "");
  const m = /^(\d*)(?:\.(\d*))?$/.exec(t);
  if (!m || (m[1] === "" && !m[2])) return null;
  const frac = m[2] ?? "";
  if (frac.length > decimals) return null;
  return BigInt(m[1] || "0") * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Base units as plain decimal text, exact (no float rounding, no grouping). */
export function unitsToText(v: bigint, decimals: number): string {
  if (decimals === 0) return v.toString();
  const s = v.toString().padStart(decimals + 1, "0");
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return frac ? `${s.slice(0, -decimals)}.${frac}` : s.slice(0, -decimals);
}

/** Base units for display: grouped, exact, trailing zeros dropped. */
export function fmtUnits(v: bigint, decimals: number): string {
  const [whole = "0", frac] = unitsToText(v, decimals).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac ? `${grouped}.${frac}` : grouped;
}

/** Creation fee on one stream, rounded down as the validator does. */
export const createFee = (amount: bigint) => (amount * CREATE_FEE_BPS) / 10_000n;

/**
 * What the treasury output actually holds: an ADA output cannot be smaller than
 * the 1.5 ADA the SDK puts in every payment, so a smaller ADA fee is paid as 1.5 ADA.
 */
export const MIN_FEE_OUTPUT = 1_500_000n;
export const feePaid = (unit: string, fee: bigint) =>
  unit === ADA && fee > 0n && fee < MIN_FEE_OUTPUT ? MIN_FEE_OUTPUT : fee;

/** Smallest amount one stream may lock: 2 ADA, or 1 base unit of a token. */
export const minLock = (unit: string) => (unit === ADA ? 2_000_000n : 1n);

export const addressPrefix = () => (config.testnet ? "addr_test1" : "addr1");

/** Why `text` cannot receive a Position NFT on this network, or null when it can. */
export function addressError(text: string): string | null {
  const a = text.trim();
  if (!a) return "Enter an address.";
  if (!a.startsWith(addressPrefix())) {
    return `Use a ${config.label} address (starts with ${addressPrefix()}).`;
  }
  try {
    const d = deserializeAddress(a);
    if (!d.pubKeyHash && !d.scriptHash) return "This is not a payment address.";
  } catch {
    return "This address does not decode. Check for a missing or extra character.";
  }
  return null;
}

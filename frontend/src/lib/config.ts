// Runtime configuration, read from Vite env vars (see ../../.env.example).
// Only VITE_-prefixed variables reach the browser bundle.

export type ProviderKind = "blockfrost" | "koios";

const env = import.meta.env;

export const config = {
  network: (env.VITE_NETWORK ?? "preprod") as "preprod" | "preview" | "mainnet",
  provider: (env.VITE_PROVIDER ?? "blockfrost") as ProviderKind,
  blockfrostKey: (env.VITE_BLOCKFROST_KEY ?? "").trim(),
  koiosKey: (env.VITE_KOIOS_KEY ?? "").trim(),
};

/** Keys typed into the in-app settings panel override the build-time env. */
const OVERRIDE_KEY = "leftur.provider";

export type ProviderSettings = { provider: ProviderKind; key: string };

export function loadProviderSettings(): ProviderSettings {
  try {
    const raw = localStorage.getItem(OVERRIDE_KEY);
    if (raw) return JSON.parse(raw) as ProviderSettings;
  } catch {
    // ignore malformed storage
  }
  return {
    provider: config.provider,
    key: config.provider === "koios" ? config.koiosKey : config.blockfrostKey,
  };
}

export function saveProviderSettings(s: ProviderSettings) {
  localStorage.setItem(OVERRIDE_KEY, JSON.stringify(s));
}

export const explorer = {
  tx: (hash: string) => `https://${config.network}.cardanoscan.io/transaction/${hash}`,
  address: (addr: string) => `https://${config.network}.cardanoscan.io/address/${addr}`,
  policy: (id: string) => `https://${config.network}.cardanoscan.io/tokenPolicy/${id}`,
};

export const FAUCET_URL = "https://docs.cardano.org/cardano-testnets/tools/faucet";

// Runtime configuration: the network the app talks to, and the chain provider.
// Build-time defaults come from Vite env vars (see ../../.env.example; only
// VITE_-prefixed variables reach the browser bundle). The network switch in the
// header and keys typed on the Proof page override them, per browser.

export type Network = "preprod" | "mainnet";
/** blockfrost: a project id · koios: an API token · url: a Blockfrost-compatible endpoint (e.g. a Demeter port). */
export type ProviderKind = "blockfrost" | "koios" | "url";

export const NETWORKS: Record<Network, { label: string; id: 0 | 1; testnet: boolean; explorer: string }> = {
  preprod: { label: "Preprod", id: 0, testnet: true, explorer: "https://preprod.cardanoscan.io" },
  mainnet: { label: "Mainnet", id: 1, testnet: false, explorer: "https://cardanoscan.io" },
};

const env = import.meta.env;
const NETWORK_KEY = "leftur.network";
const isNetwork = (v: unknown): v is Network => v === "preprod" || v === "mainnet";

/** ?network= in the URL, then the last choice in this browser, then VITE_NETWORK, then Preprod. */
function initialNetwork(): Network {
  try {
    const q = new URLSearchParams(window.location.search).get("network");
    if (isNetwork(q)) {
      localStorage.setItem(NETWORK_KEY, q);
      return q;
    }
    const saved = localStorage.getItem(NETWORK_KEY);
    if (isNetwork(saved)) return saved;
  } catch {
    // no storage (private mode): fall through to the build default
  }
  return isNetwork(env.VITE_NETWORK) ? env.VITE_NETWORK : "preprod";
}

const network = initialNetwork();
const N = network.toUpperCase();
// VITE_MAINNET_BLOCKFROST_KEY etc. win; the unprefixed names are Preprod's.
const envKey = (name: string) =>
  String(env[`VITE_${N}_${name}`] ?? (network === "preprod" ? (env[`VITE_${name}`] ?? "") : "")).trim();

/**
 * Leftur's shared read connection: a small proxy that adds the provider key on the
 * server, so no key ships in the page. Used when the build sets no provider of its own.
 * Visitors can still use their own Blockfrost or Koios key from the Proof page.
 */
const SHARED_ENDPOINT: Record<Network, string> = {
  preprod: "https://leftur-api.38.49.216.120.sslip.io/preprod",
  mainnet: "https://leftur-api.38.49.216.120.sslip.io/mainnet",
};
const ownBuildProvider = Boolean(envKey("BLOCKFROST_URL") || envKey("BLOCKFROST_KEY") || envKey("KOIOS_KEY"));

export const config = {
  network,
  networkId: NETWORKS[network].id,
  label: NETWORKS[network].label,
  testnet: NETWORKS[network].testnet,
  provider: (env.VITE_PROVIDER ?? "blockfrost") as ProviderKind,
  blockfrostKey: envKey("BLOCKFROST_KEY"),
  blockfrostUrl: envKey("BLOCKFROST_URL") || (ownBuildProvider ? "" : SHARED_ENDPOINT[network]),
  /** Sent with requests to blockfrostUrl, e.g. a Demeter port's API key. */
  endpointKey: envKey("DEMETER_API_KEY"),
  koiosKey: envKey("KOIOS_KEY"),
};

/** Reload the app on another network. Wallet connections are per network, so they reset. */
export function switchNetwork(next: Network) {
  if (next === network) return;
  localStorage.setItem(NETWORK_KEY, next);
  const url = new URL(window.location.href);
  url.searchParams.delete("network");
  window.location.replace(url.toString());
}

/** Keys typed on the Proof page override the build-time env, one set per network. */
const overrideKey = `leftur.provider.${network}`;

/** For "url", `key` is the endpoint and `apiKey` the optional key sent with it. */
export type ProviderSettings = { provider: ProviderKind; key: string; apiKey?: string };

export function loadProviderSettings(): ProviderSettings {
  try {
    // Keys saved before the network switch existed were Preprod keys.
    const raw = localStorage.getItem(overrideKey) ?? (network === "preprod" ? localStorage.getItem("leftur.provider") : null);
    if (raw) return JSON.parse(raw) as ProviderSettings;
  } catch {
    // ignore malformed storage
  }
  if (config.blockfrostUrl) return { provider: "url", key: config.blockfrostUrl, apiKey: config.endpointKey };
  return {
    provider: config.provider,
    key: config.provider === "koios" ? config.koiosKey : config.blockfrostKey,
  };
}

export function saveProviderSettings(s: ProviderSettings) {
  localStorage.setItem(overrideKey, JSON.stringify(s));
}

/** True when this browser saved its own provider settings for this network. */
export function hasOwnProviderSettings(): boolean {
  try {
    return localStorage.getItem(overrideKey) !== null || (network === "preprod" && localStorage.getItem("leftur.provider") !== null);
  } catch {
    return false;
  }
}

/** True when the build ships a provider (Leftur's shared key), so a visitor needs no key of their own. */
export const hasDefaultProvider = Boolean(config.blockfrostUrl || (config.provider === "koios" ? config.koiosKey : config.blockfrostKey));

/** Forget this browser's own settings and go back to the build's default provider. */
export function clearProviderSettings() {
  try {
    localStorage.removeItem(overrideKey);
    if (network === "preprod") localStorage.removeItem("leftur.provider");
  } catch {
    // no storage: nothing was saved
  }
}

/** A Blockfrost project id names its network in its prefix; flag a key for the wrong one. */
export function keyNetworkMismatch(s: ProviderSettings): string | null {
  if (s.provider !== "blockfrost") return null;
  const k = /^(mainnet|preprod|preview)/.exec(s.key.trim())?.[1];
  return k && k !== network ? k : null;
}

const base = NETWORKS[network].explorer;
export const explorer = {
  tx: (hash: string) => `${base}/transaction/${hash}`,
  address: (addr: string) => `${base}/address/${addr}`,
  policy: (id: string) => `${base}/tokenPolicy/${id}`,
};

export const FAUCET_URL = "https://docs.cardano.org/cardano-testnets/tools/faucet";

/** Leftur's MCP server for AI agents (frontend/api/mcp.ts), served next to the app. */
export const MCP_URL = String(import.meta.env.VITE_MCP_URL || "https://leftur.vercel.app/api/mcp");

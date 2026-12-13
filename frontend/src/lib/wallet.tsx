import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BlockfrostProvider,
  type Cip30WalletApi,
  KoiosProvider,
  MeshWallet,
  TxBuilder,
  type TxWallet,
} from "@meshsdk/core";
import { blockfrostAt, LefturContract, type SettingsRef } from "leftur-off-chain";
import { config, loadProviderSettings, saveProviderSettings, type ProviderSettings } from "./config";
import { deployment, type Deployment } from "./deployment";

// Everything the app needs to talk to the selected network (Preprod or
// Mainnet, see config.ts): the chain provider (the user's own Blockfrost, Koios
// or Blockfrost-compatible endpoint), the deployment record, a wallet (CIP-30
// extension, or an in-browser burner on Preprod only) and a LefturContract
// bound to them.

type Cip30Wallet = { name: string; icon: string; enable(): Promise<Cip30WalletApi> };

// Mesh declares its own `window.cardano` type; read it through this view instead.
const injected = (): Record<string, Cip30Wallet | undefined> =>
  ((window as unknown as { cardano?: Record<string, Cip30Wallet | undefined> }).cardano ?? {});

export const SUPPORTED = ["lace", "eternl", "nami", "vespr", "typhoncip30", "flint", "yoroi"];
export type InstalledWallet = { id: string; name: string; icon: string };

export type Connection =
  | { kind: "none" }
  | { kind: "cip30"; id: string; name: string; icon: string; address: string; api: Cip30WalletApi }
  | { kind: "burner"; address: string; wallet: MeshWallet };

export type Provider = BlockfrostProvider | KoiosProvider;

type Ctx = {
  installed: InstalledWallet[];
  connection: Connection;
  connecting: boolean;
  error: string | null;
  provider: Provider | null;
  providerSettings: ProviderSettings;
  setProviderSettings(s: ProviderSettings): void;
  deployment: Deployment | null;
  /** Deployment + provider key present: real chain data and transactions. */
  live: boolean;
  /** Read-only when no wallet is connected. */
  leftur: LefturContract | null;
  /** Bumped after every submitted transaction so views refetch. */
  version: number;
  bump(): void;
  connect(id: string): Promise<void>;
  useBurner(): Promise<void>;
  disconnect(): void;
};

const C = createContext<Ctx | null>(null);
// The burner key is test-network only: a seed phrase in localStorage must never hold real ADA.
const BURNER_KEY = "leftur.burner.mnemonic";
// Set while the burner is the linked wallet, so a page reload links it again.
const BURNER_LINKED_KEY = "leftur.burner.linked";

function discover(): InstalledWallet[] {
  const c = injected();
  return SUPPORTED.filter((id) => c[id]?.enable).map((id) => ({ id, name: c[id]!.name ?? id, icon: c[id]!.icon ?? "" }));
}

function makeProvider(s: ProviderSettings): Provider | null {
  if (!s.key) return null;
  if (s.provider === "koios") return new KoiosProvider(config.network === "mainnet" ? "api" : config.network, s.key);
  // A Blockfrost-compatible endpoint, e.g. a Demeter port with its API key.
  if (s.provider === "url") return blockfrostAt(s.key, s.apiKey);
  return new BlockfrostProvider(s.key);
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [installed, setInstalled] = useState<InstalledWallet[]>([]);
  const [connection, setConnection] = useState<Connection>({ kind: "none" });
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerSettings, setPS] = useState<ProviderSettings>(loadProviderSettings);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    setInstalled(discover());
    const t = setTimeout(() => setInstalled(discover()), 800);
    return () => clearTimeout(t);
  }, []);

  const provider = useMemo(() => makeProvider(providerSettings), [providerSettings]);

  const txWallet: TxWallet | undefined =
    connection.kind === "cip30" ? connection.api : connection.kind === "burner" ? connection.wallet : undefined;

  const leftur = useMemo(() => {
    if (!deployment || !provider || !deployment.settingsPolicyId) return null;
    const settings: SettingsRef = {
      policyId: deployment.settingsPolicyId,
      tokenName: deployment.settingsTokenName ?? "",
      address: deployment.settingsAddress ?? "",
    };
    try {
      return new LefturContract({ provider, network: config.network, networkId: config.networkId, settings, wallet: txWallet });
    } catch {
      return null;
    }
  }, [provider, txWallet]);

  const connect = useCallback(
    async (id: string) => {
      const w = injected()[id];
      if (!w) return;
      setConnecting(true);
      setError(null);
      try {
        const api = await w.enable();
        if ((await api.getNetworkId()) !== config.networkId) {
          throw new Error(`Your wallet is on another network. Switch it to ${config.label} and try again.`);
        }
        // Resolve the bech32 change address through Mesh.
        const builder = new TxBuilder({ network: config.network, provider: provider ?? undefined });
        const { changeAddress } = await builder.readPayer(api);
        setConnection({ kind: "cip30", id, name: w.name, icon: w.icon, address: changeAddress, api });
        localStorage.removeItem(BURNER_LINKED_KEY);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setConnecting(false);
      }
    },
    [provider],
  );

  const useBurner = useCallback(async () => {
    setError(null);
    if (!config.testnet) {
      setError("The burner wallet is Preprod only. On Mainnet, connect a wallet extension.");
      return;
    }
    if (!provider) {
      setError(`Add a ${config.label} provider key on the Proof page first.`);
      return;
    }
    let words = localStorage.getItem(BURNER_KEY)?.split(" ");
    if (!words || words.length < 12) {
      const brewed = MeshWallet.brew();
      words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
      localStorage.setItem(BURNER_KEY, words.join(" "));
    }
    const wallet = new MeshWallet({
      networkId: config.networkId,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    setConnection({ kind: "burner", address: await wallet.getChangeAddress(), wallet });
    localStorage.setItem(BURNER_LINKED_KEY, "1");
  }, [provider]);

  // A reload forgets the linked wallet. The burner needs no approval, so link it again.
  useEffect(() => {
    if (connection.kind === "none" && config.testnet && provider && localStorage.getItem(BURNER_LINKED_KEY)) {
      void useBurner();
    }
    // Only on load and when the provider changes: a manual disconnect must stay disconnected.
  }, [provider]);

  // The chain moves without this page: a wallet can spend elsewhere, someone else can buy a
  // listing. Read again when the tab is looked at, and every 45 seconds while it is in view.
  useEffect(() => {
    const refresh = () => document.visibilityState === "visible" && setVersion((v) => v + 1);
    const t = setInterval(refresh, 45_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const value: Ctx = {
    installed,
    connection,
    connecting,
    error,
    provider,
    providerSettings,
    setProviderSettings: (s) => {
      saveProviderSettings(s);
      setPS(s);
      setConnection({ kind: "none" });
    },
    deployment,
    live: leftur !== null,
    leftur,
    version,
    bump: () => setVersion((v) => v + 1),
    connect,
    useBurner,
    disconnect: () => {
      localStorage.removeItem(BURNER_LINKED_KEY);
      setConnection({ kind: "none" });
    },
  };
  return <C.Provider value={value}>{children}</C.Provider>;
}

export function useWallet(): Ctx {
  const v = useContext(C);
  if (!v) throw new Error("useWallet outside WalletProvider");
  return v;
}

export function shortAddr(a: string, head = 10, tail = 6) {
  return a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`;
}

/**
 * What the connected wallet holds, by unit. A browser wallet is asked directly: it knows its
 * own state at once and across all of its addresses, where an indexer read of one address lags
 * and misses the rest. The burner has a single address, read through the provider.
 */
export async function readWalletBalances(
  connection: Connection,
  provider: Ctx["provider"],
): Promise<Map<string, bigint> | null> {
  const sums = new Map<string, bigint>();
  const add = (unit: string, q: bigint) => sums.set(unit, (sums.get(unit) ?? 0n) + q);
  if (connection.kind === "cip30") {
    const { utxos } = await new TxBuilder({ network: config.network, provider: provider ?? undefined }).readPayer(connection.api);
    for (const u of utxos) for (const [unit, q] of Object.entries(u.value)) add(unit, BigInt(q as bigint));
    return sums;
  }
  if (connection.kind === "burner" && provider) {
    for (const u of await provider.fetchAddressUTxOs(connection.address))
      for (const a of u.output.amount) add(a.unit, BigInt(a.quantity));
    return sums;
  }
  return null;
}

/** Sign and submit a built transaction with whichever wallet built it. */
export async function signAndSubmit(built: { sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string }) {
  await built.sign();
  await built.submit();
  return built.txHash;
}

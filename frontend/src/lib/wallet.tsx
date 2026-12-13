import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BlockfrostProvider,
  type Cip30WalletApi,
  KoiosProvider,
  MeshWallet,
  TxBuilder,
  type TxWallet,
} from "@meshsdk/core";
import { blockfrostAt, LefturContract, type SettingsRef } from "leftur-off-chain";
import { clearProviderSettings, config, loadProviderSettings, saveProviderSettings, type ProviderSettings } from "./config";
import { deployment, type Deployment } from "./deployment";

// Everything the app needs to talk to the selected network (Preprod or
// Mainnet, see config.ts): the chain provider (the user's own Blockfrost, Koios
// or Blockfrost-compatible endpoint), the deployment record, a wallet (CIP-30
// extension, or an in-browser burner on Preprod only) and a LefturContract
// bound to them.

type Cip30Wallet = {
  name?: string;
  icon?: string;
  apiVersion?: string;
  enable(): Promise<Cip30WalletApi>;
  isEnabled?(): Promise<boolean>;
};

// Any CIP-30 wallet, not a fixed list: every entry of `window.cardano` that can be enabled is
// one, whatever it calls itself. A few wallets inject under their own global instead (the keys
// below); those are read too. Mesh declares its own `window.cardano` type, hence the casts.
const OTHER_GLOBALS = ["okxwallet", "exodus", "bitkeep", "tokenpocket", "gatewallet"];
// Names some wallets register twice under: the alias is dropped when the main entry is there.
const ALIASES: Record<string, string> = { typhon: "typhoncip30" };

function injected(): Record<string, Cip30Wallet> {
  const w = window as unknown as Record<string, unknown>;
  const out: Record<string, Cip30Wallet> = {};
  const usable = (v: unknown): v is Cip30Wallet =>
    typeof v === "object" && v !== null && typeof (v as Cip30Wallet).enable === "function";
  try {
    for (const [id, v] of Object.entries((w.cardano ?? {}) as Record<string, unknown>)) if (usable(v)) out[id] = v;
    for (const g of OTHER_GLOBALS) {
      const v = (w[g] as { cardano?: unknown } | undefined)?.cardano;
      if (usable(v) && !out[g]) out[g] = v;
    }
  } catch {
    // A wallet whose injected object throws on read is skipped, not fatal.
  }
  for (const [alias, main] of Object.entries(ALIASES)) if (out[alias] && out[main]) delete out[alias];
  return out;
}

export type InstalledWallet = { id: string; name: string; icon: string };

export type Connection =
  | { kind: "none" }
  | { kind: "cip30"; id: string; name: string; icon: string; address: string; api: Cip30WalletApi }
  | { kind: "burner"; address: string; wallet: MeshWallet };

export type Provider = BlockfrostProvider | KoiosProvider;

type Ctx = {
  installed: InstalledWallet[];
  /** Look for wallets again now. */
  rescan: () => void;
  connection: Connection;
  connecting: boolean;
  error: string | null;
  provider: Provider | null;
  providerSettings: ProviderSettings;
  setProviderSettings(s: ProviderSettings): void;
  /** Drop this browser's own key and use the default (Leftur's shared key). */
  resetProviderSettings(): void;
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
  /**
   * Sign a transaction someone else built (e.g. a DEX aggregator) with the linked wallet and
   * return only this wallet's witness set (CBOR hex). The transaction itself is not changed or
   * submitted. Throws a plain Error when the user declines.
   */
  signWitnessSet(cbor: string): Promise<string>;
};

const C = createContext<Ctx | null>(null);
// The burner key is test-network only: a seed phrase in localStorage must never hold real ADA.
const BURNER_KEY = "leftur.burner.mnemonic";
// Set while the burner is the linked wallet, so a page reload links it again.
const BURNER_LINKED_KEY = "leftur.burner.linked";
// The browser wallet last linked here, so a reload can link it again without a prompt.
const CIP30_LINKED_KEY = "leftur.cip30.linked";

function discover(): InstalledWallet[] {
  const seen = new Set<Cip30Wallet>();
  const list: InstalledWallet[] = [];
  for (const [id, w] of Object.entries(injected())) {
    // The same object under two names is one wallet.
    if (seen.has(w)) continue;
    seen.add(w);
    const name = typeof w.name === "string" && w.name ? w.name : id;
    list.push({ id, name, icon: typeof w.icon === "string" ? w.icon : "" });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

const sameWallets = (a: InstalledWallet[], b: InstalledWallet[]) =>
  a.length === b.length && a.every((w, i) => w.id === b[i]!.id && w.icon === b[i]!.icon);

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

  // Extensions inject at their own pace, some seconds after load, and a peer-connected wallet
  // appears whenever its owner links it. Look now, a few times early on, then keep looking.
  const rescan = useCallback(() => {
    const now = discover();
    setInstalled((prev) => (sameWallets(prev, now) ? prev : now));
  }, []);
  useEffect(() => {
    rescan();
    const early = [200, 800, 2000, 5000].map((ms) => setTimeout(rescan, ms));
    const slow = setInterval(rescan, 3000);
    window.addEventListener("focus", rescan);
    return () => {
      early.forEach(clearTimeout);
      clearInterval(slow);
      window.removeEventListener("focus", rescan);
    };
  }, [rescan]);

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
    async (id: string, silent = false) => {
      const w = injected()[id];
      if (!w) return;
      setConnecting(true);
      if (!silent) setError(null);
      try {
        const api = await w.enable();
        if ((await api.getNetworkId()) !== config.networkId) {
          throw new Error(`Your wallet is on another network. Switch it to ${config.label} and try again.`);
        }
        // Resolve the bech32 change address through Mesh.
        const builder = new TxBuilder({ network: config.network, provider: provider ?? undefined });
        const { changeAddress } = await builder.readPayer(api);
        setConnection({ kind: "cip30", id, name: w.name || id, icon: w.icon ?? "", address: changeAddress, api });
        localStorage.removeItem(BURNER_LINKED_KEY);
        localStorage.setItem(CIP30_LINKED_KEY, id);
      } catch (e) {
        if (silent) localStorage.removeItem(CIP30_LINKED_KEY);
        else setError(e instanceof Error ? e.message : String(e));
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
    localStorage.removeItem(CIP30_LINKED_KEY);
  }, [provider]);

  // A reload forgets the linked wallet. The burner needs no approval, so link it again.
  useEffect(() => {
    if (connection.kind === "none" && config.testnet && provider && localStorage.getItem(BURNER_LINKED_KEY)) {
      void useBurner();
    }
    // Only on load and when the provider changes: a manual disconnect must stay disconnected.
  }, [provider]);

  // A browser wallet that already approved this site is linked again on reload, without a
  // prompt. Wallets inject themselves late, so look a few times. If the wallet no longer
  // approves the site, nothing is asked: the user connects again from the button.
  const linkedOnce = useRef(false);
  useEffect(() => {
    const id = localStorage.getItem(CIP30_LINKED_KEY);
    if (!id || linkedOnce.current || connection.kind !== "none") return;
    let stopped = false;
    const timers = [0, 300, 1_000, 2_500, 5_000].map((ms) =>
      setTimeout(async () => {
        if (stopped || linkedOnce.current) return;
        const w = injected()[id];
        if (!w) return;
        linkedOnce.current = true;
        try {
          if (w.isEnabled && !(await w.isEnabled())) return;
        } catch {
          return;
        }
        if (!stopped) void connect(id, true);
      }, ms),
    );
    return () => {
      stopped = true;
      timers.forEach(clearTimeout);
    };
  }, [connect]);

  // The chain moves without this page: a wallet can spend elsewhere, someone else can buy a
  // listing. Read again when the tab is looked at, and every 20 seconds while it is in view.
  useEffect(() => {
    const refresh = () => document.visibilityState === "visible" && setVersion((v) => v + 1);
    const t = setInterval(refresh, 20_000);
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
    rescan,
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
    resetProviderSettings: () => {
      clearProviderSettings();
      setPS(loadProviderSettings());
      setConnection({ kind: "none" });
    },
    deployment,
    live: leftur !== null,
    leftur,
    version,
    bump: () => setVersion((v) => v + 1),
    connect,
    useBurner,
    signWitnessSet: (cbor) => signWitnessSet(connection, cbor),
    disconnect: () => {
      localStorage.removeItem(BURNER_LINKED_KEY);
      localStorage.removeItem(CIP30_LINKED_KEY);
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

// Addresses seen for each browser wallet (its change address and wherever its UTxOs sit),
// remembered for the session so a read does not depend on the wallet's own sync.
const walletAddresses = new Map<string, Set<string>>();

/**
 * What the connected wallet holds, by unit, as the chain has it.
 *
 * A browser wallet is asked which addresses it uses, and those addresses are then read from
 * the chain provider: the provider shows a confirmed transaction at once, where a wallet's own
 * view can trail a block or two behind, and a wallet can spread funds over several addresses.
 * If the provider read fails, the wallet's own figures are used.
 */
export async function readWalletBalances(
  connection: Connection,
  provider: Ctx["provider"],
): Promise<Map<string, bigint> | null> {
  const sums = new Map<string, bigint>();
  const add = (unit: string, q: bigint) => sums.set(unit, (sums.get(unit) ?? 0n) + q);
  const fromChain = async (addresses: Iterable<string>) => {
    const lists = await Promise.all([...addresses].map((a) => provider!.fetchAddressUTxOs(a)));
    for (const utxos of lists) for (const u of utxos) for (const a of u.output.amount) add(a.unit, BigInt(a.quantity));
    return sums;
  };
  if (connection.kind === "cip30") {
    const known = walletAddresses.get(connection.address) ?? new Set([connection.address]);
    walletAddresses.set(connection.address, known);
    const { utxos } = await new TxBuilder({ network: config.network, provider: provider ?? undefined }).readPayer(connection.api);
    for (const u of utxos) if (known.size < 8) known.add(u.address);
    if (provider) {
      try {
        return await fromChain(known);
      } catch {
        sums.clear();
      }
    }
    for (const u of utxos) for (const [unit, q] of Object.entries(u.value)) add(unit, BigInt(q as bigint));
    return sums;
  }
  if (connection.kind === "burner" && provider) return fromChain([connection.address]);
  return null;
}

/** Sign and submit a built transaction with whichever wallet built it. */
export async function signAndSubmit(built: { sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string }) {
  await built.sign();
  await built.submit();
  return built.txHash;
}

/**
 * The linked wallet's witness set for a transaction built elsewhere (CBOR hex). A CIP-30 wallet is
 * asked with partial signing on, since the builder may have added witnesses of its own; the burner
 * signs in the page. A refusal in the wallet becomes a plain Error saying nothing was signed.
 */
export async function signWitnessSet(connection: Connection, cbor: string): Promise<string> {
  try {
    if (connection.kind === "cip30") return await connection.api.signTx(cbor, true);
    if (connection.kind === "burner") return await connection.wallet.signTx(cbor, true, false);
  } catch (e) {
    const info = typeof e === "object" && e !== null ? (e as { info?: unknown; message?: unknown }) : {};
    const text = String(info.info ?? info.message ?? e);
    if (/declin|reject|cancel|denied|refus/i.test(text) || (e as { code?: number })?.code === 2) {
      throw new Error("You declined in your wallet. Nothing was signed and nothing moved.");
    }
    throw new Error(`Your wallet could not sign: ${text}. Nothing was signed and nothing moved.`);
  }
  throw new Error("Connect a wallet first.");
}

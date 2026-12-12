import {
  deserializeDatum,
  type IFetcher,
  SLOT_CONFIG_NETWORK,
  slotToBeginUnixTime,
  type UTxO,
} from "@meshsdk/core";

import {
  decodeListingDatum,
  decodePositionDatum,
  type LefturContract,
  type LefturParams,
  type ListingDatum,
  MIN_OUTPUT_LOVELACE,
  positionName,
  type PositionDatum,
} from "./leftur.js";
import { feeOf } from "./pricing.js";

// Protocol activity read back from the chain: which streams were created,
// which were sold, and what each paid the treasury. Read-only and
// browser-safe (no Node imports).
//
// It needs nothing beyond Mesh's `IFetcher` (`fetchAddressTxs`, `fetchUTxOs`),
// so it works with Blockfrost, a Blockfrost-compatible URL and Koios alike.
// The treasury is an ordinary wallet with unrelated transactions, so the
// reader walks the transactions of the vault and market *script* addresses and
// recognises events by the outputs the validators force a transaction to have:
//
// - create: an output at the vault with a position datum, and a fee output
//   whose inline datum is the seed `OutputReference` the Position NFT is named
//   after. A claim's continuation also sits at the vault, but its position was
//   already seen in an earlier transaction and it carries no such fee output.
// - sale: outputs whose inline datum is the `OutputReference` of a market
//   listing; one pays the seller, the other the treasury. Listing and
//   cancelling produce no such output.

/** Event kinds. More can be added (an accepted offer, say) without breaking readers. */
export type ActivityKind = "create" | "sale";

export type ProtocolEvent = {
  kind: ActivityKind;
  txHash: string;
  /** Absolute slot, when the provider reports it. */
  slot: number | null;
  /** POSIX ms, when it can be told from the provider or the slot. */
  time: number | null;
  /** The Position NFT's asset name. */
  position: string;
  /** Asset the amount and fee are in: the vested asset (create) or the ask asset (sale). */
  unit: string;
  /** Stream size for a create; price for a sale. */
  amount: bigint;
  /** The protocol fee: the share of `amount` the validator required for the treasury. */
  fee: bigint;
  /**
   * What the fee output really carries of `unit`. An ada output cannot be
   * smaller than the ledger minimum, so a small ada fee arrives topped up.
   */
  received: bigint;
  /**
   * True when the fee output sat at that minimum, so `fee` could not be read
   * off it and was worked out from the current fee rate instead.
   */
  feeFromRate: boolean;
};

export type AssetTotals = {
  unit: string;
  /** Sum of stream sizes created in this asset. */
  created: bigint;
  /** Sum of sale prices paid in this asset. */
  traded: bigint;
  createFees: bigint;
  tradeFees: bigint;
  /** What the treasury's fee outputs carried in this asset (see `ProtocolEvent.received`). */
  received: bigint;
  creates: number;
  sales: number;
};

export type Activity = {
  /** Newest first. */
  events: ProtocolEvent[];
  /** One entry per asset seen, ada first. */
  totals: AssetTotals[];
  params: LefturParams;
  /** Distinct transactions inspected at the vault and market addresses. */
  scanned: number;
};

/** A tx output reduced to what the classifier reads. JSON-safe. */
export type SlimOutput = {
  index: number;
  address: string;
  amount: { unit: string; quantity: string }[];
  datum?: string;
};

/** One transaction as the classifier sees it. */
export type ScannedTx = {
  hash: string;
  slot: number | null;
  time: number | null;
  outputs: SlimOutput[];
};

/**
 * Where per-transaction outputs are remembered (they never change once on
 * chain). `sessionStorage` and `localStorage` fit as they are.
 */
export type ActivityCache = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export type ActivityOptions = {
  cache?: ActivityCache;
  /** Names the slot clock used to date transactions the provider gives no time for. */
  network?: "mainnet" | "preprod" | "preview";
  /** Pages of address history to read per script address (provider page size applies). */
  maxPage?: number;
  /** Pause between per-transaction requests, in ms. Default 0. */
  delayMs?: number;
};

type PJ = { constructor?: number | bigint; fields?: PJ[]; int?: number | bigint; bytes?: string };

/** `OutputReference` inline datum → its tx hash and index, or undefined for anything else. */
export function decodeOutputReference(cbor: string | undefined): { txHash: string; outputIndex: number } | undefined {
  if (!cbor) return undefined;
  try {
    const j = deserializeDatum<PJ>(cbor);
    const [id, index] = j.fields ?? [];
    if (Number(j.constructor) !== 0 || j.fields?.length !== 2) return undefined;
    if (typeof id?.bytes !== "string" || id.bytes.length !== 64 || index?.int === undefined) return undefined;
    return { txHash: id.bytes, outputIndex: Number(index.int) };
  } catch {
    return undefined;
  }
}

const quantity = (o: SlimOutput, unit: string) => BigInt(o.amount.find((a) => a.unit === unit)?.quantity ?? "0");

/**
 * The protocol fee behind a fee output. A native-asset output, or an ada one
 * above the ledger minimum, carries the fee itself. An ada output at the
 * minimum was topped up, so the fee is `exact` when the caller could derive
 * it, else the current rate applied to the amount.
 */
function protocolFee(
  unit: string,
  amount: bigint,
  received: bigint,
  bps: number,
  exact?: bigint,
): { fee: bigint; feeFromRate: boolean } {
  if (unit !== "lovelace" || received > MIN_OUTPUT_LOVELACE) return { fee: received, feeFromRate: false };
  if (exact !== undefined && exact >= 0n && exact <= received) return { fee: exact, feeFromRate: false };
  const byRate = feeOf(amount, bps);
  return { fee: byRate < received ? byRate : received, feeFromRate: true };
}

export type ClassifyInput = {
  /** Transactions touching the vault address. */
  vaultTxs: ScannedTx[];
  /** Transactions touching the market address. */
  marketTxs: ScannedTx[];
  vaultAddress: string;
  marketAddress: string;
  /** The vault script hash, which is also the Position NFT policy. */
  positionPolicy: string;
  params: LefturParams;
};

const oldestFirst = (txs: ScannedTx[]) =>
  txs
    .map((tx, i) => ({ tx, i }))
    // Providers list newest first; without slots, reverse their order.
    .sort((a, b) => (a.tx.slot !== null && b.tx.slot !== null && a.tx.slot !== b.tx.slot ? a.tx.slot - b.tx.slot : b.i - a.i))
    .map((x) => x.tx);

/** Recognise creates and sales among scanned transactions. Pure. */
export function classifyActivity(input: ClassifyInput): ProtocolEvent[] {
  const { vaultAddress, marketAddress, positionPolicy, params } = input;
  const networkId = marketAddress.startsWith("addr_test") ? 0 : 1;
  const events: ProtocolEvent[] = [];
  const base = (tx: ScannedTx) => ({ txHash: tx.hash, slot: tx.slot, time: tx.time });

  // ---- creates -------------------------------------------------------------
  const seen = new Set<string>();
  for (const tx of oldestFirst(input.vaultTxs)) {
    for (const out of tx.outputs) {
      if (out.address !== vaultAddress || !out.datum) continue;
      let datum: PositionDatum;
      try {
        datum = decodePositionDatum(out.datum);
      } catch {
        continue;
      }
      const asset = datum.bundle[0];
      if (datum.beneficiaryScript !== positionPolicy || !asset) continue;
      const first = !seen.has(datum.position);
      seen.add(datum.position);

      // The fee output is tagged with the seed the Position NFT is named after.
      const feeOutputs = tx.outputs.filter((o) => {
        if (o.address === vaultAddress) return false;
        const ref = decodeOutputReference(o.datum);
        return ref !== undefined && ref.outputIndex < 256 && positionName(ref) === datum.position;
      });
      // With no fee due (a zero rate, or a dust-sized stream) there is no fee
      // output: then a create is the position's first appearance, fully funded.
      const unpaidCreate = first && feeOutputs.length === 0 && quantity(out, asset.unit) >= asset.total;
      if (feeOutputs.length === 0 && !unpaidCreate) continue;

      const received = feeOutputs.reduce((sum, o) => sum + quantity(o, asset.unit), 0n);
      events.push({
        kind: "create",
        ...base(tx),
        position: datum.position,
        unit: asset.unit,
        amount: asset.total,
        received,
        ...(received === 0n
          ? { fee: 0n, feeFromRate: false }
          : protocolFee(asset.unit, asset.total, received, params.createFeeBps)),
      });
    }
  }

  // ---- sales ---------------------------------------------------------------
  const marketByHash = new Map(input.marketTxs.map((tx) => [tx.hash, tx]));
  const listingAt = (ref: { txHash: string; outputIndex: number }): ListingDatum | undefined => {
    const out = marketByHash.get(ref.txHash)?.outputs.find((o) => o.index === ref.outputIndex);
    if (!out || out.address !== marketAddress || !out.datum) return undefined;
    try {
      const datum = decodeListingDatum(out.datum, networkId);
      return quantity(out, positionPolicy + datum.position) === 1n ? datum : undefined;
    } catch {
      return undefined;
    }
  };

  for (const tx of input.marketTxs) {
    // Group this transaction's tagged outputs by the listing they settle.
    const tagged = new Map<string, { ref: { txHash: string; outputIndex: number }; outputs: SlimOutput[] }>();
    for (const out of tx.outputs) {
      const ref = decodeOutputReference(out.datum);
      if (!ref || ref.txHash === tx.hash) continue;
      const key = `${ref.txHash}#${ref.outputIndex}`;
      const group = tagged.get(key) ?? { ref, outputs: [] };
      group.outputs.push(out);
      tagged.set(key, group);
    }
    for (const { ref, outputs } of tagged.values()) {
      const listing = listingAt(ref);
      if (!listing) continue;
      const unit = listing.askUnit;
      const sellerIs = (o: SlimOutput) => o.address === listing.seller;
      let sellerOutputs: SlimOutput[];
      let feeOutputs: SlimOutput[];
      if (listing.seller === params.treasury) {
        // The treasury sold its own stream: its first tagged output is the proceeds.
        sellerOutputs = outputs.filter(sellerIs).slice(0, 1);
        feeOutputs = outputs.filter((o) => !sellerOutputs.includes(o));
      } else {
        sellerOutputs = outputs.filter(sellerIs);
        feeOutputs = outputs.filter((o) => !sellerIs(o));
      }
      if (sellerOutputs.length === 0) continue;
      const sellerPaid = sellerOutputs.reduce((sum, o) => sum + quantity(o, unit), 0n);
      const received = feeOutputs.reduce((sum, o) => sum + quantity(o, unit), 0n);
      // The seller is paid ask - fee; when that output is above the minimum it pins the fee.
      const exact =
        unit !== "lovelace" || sellerPaid > MIN_OUTPUT_LOVELACE ? listing.askAmount - sellerPaid : undefined;
      events.push({
        kind: "sale",
        ...base(tx),
        position: listing.position,
        unit,
        amount: listing.askAmount,
        received,
        ...(received === 0n
          ? { fee: 0n, feeFromRate: false }
          : protocolFee(unit, listing.askAmount, received, params.tradeFeeBps, exact)),
      });
    }
  }

  return events.sort((a, b) => (b.slot ?? 0) - (a.slot ?? 0));
}

/** Per-asset totals of a list of events, ada first. */
export function totalsOf(events: ProtocolEvent[]): AssetTotals[] {
  const by = new Map<string, AssetTotals>();
  for (const e of events) {
    const t =
      by.get(e.unit) ??
      { unit: e.unit, created: 0n, traded: 0n, createFees: 0n, tradeFees: 0n, received: 0n, creates: 0, sales: 0 };
    by.set(e.unit, t);
    t.received += e.received;
    if (e.kind === "create") {
      t.created += e.amount;
      t.createFees += e.fee;
      t.creates += 1;
    } else {
      t.traded += e.amount;
      t.tradeFees += e.fee;
      t.sales += 1;
    }
  }
  return [...by.values()].sort((a, b) =>
    a.unit === "lovelace" ? -1 : b.unit === "lovelace" ? 1 : a.unit.localeCompare(b.unit),
  );
}

const CACHE_PREFIX = "leftur:tx:";

function slim(utxos: UTxO[]): SlimOutput[] {
  return utxos.map((u) => ({
    index: u.input.outputIndex,
    address: u.output.address,
    amount: u.output.amount.map((a) => ({ unit: a.unit, quantity: String(a.quantity) })),
    ...(u.output.plutusData ? { datum: u.output.plutusData } : {}),
  }));
}

/**
 * Read Leftur's creates and sales, and the fees they paid, from the chain.
 * One request per script address for its history, then one per transaction
 * not yet in `options.cache`, in sequence.
 */
export async function readActivity(
  contract: LefturContract,
  fetcher: IFetcher,
  options: ActivityOptions = {},
): Promise<Activity> {
  const { cache, network, delayMs = 0 } = options;
  const vaultAddress = contract.scripts.vault.address;
  const marketAddress = contract.scripts.market.address;
  const { params } = await contract.fetchParams();
  const clock = network ? SLOT_CONFIG_NETWORK[network] : undefined;

  const outputsOf = async (hash: string): Promise<SlimOutput[]> => {
    const key = CACHE_PREFIX + hash;
    try {
      const hit = cache?.getItem(key);
      if (hit) return JSON.parse(hit) as SlimOutput[];
    } catch {
      // An unreadable entry is fetched again.
    }
    const outputs = slim(await fetcher.fetchUTxOs(hash));
    try {
      if (outputs.length > 0) cache?.setItem(key, JSON.stringify(outputs));
    } catch {
      // A full or unavailable store only costs the next read a request.
    }
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    return outputs;
  };

  const scanned = new Map<string, ScannedTx>();
  const scan = async (address: string): Promise<ScannedTx[]> => {
    const history = await fetcher.fetchAddressTxs(
      address,
      options.maxPage !== undefined ? { maxPage: options.maxPage } : undefined,
    );
    const txs: ScannedTx[] = [];
    for (const info of history) {
      let tx = scanned.get(info.hash);
      if (!tx) {
        const slot = info.slot !== undefined && info.slot !== "" && Number.isFinite(Number(info.slot)) ? Number(info.slot) : null;
        const time =
          typeof info.blockTime === "number"
            ? info.blockTime * 1000
            : slot !== null && clock
              ? slotToBeginUnixTime(slot, clock)
              : null;
        tx = { hash: info.hash, slot, time, outputs: await outputsOf(info.hash) };
        scanned.set(info.hash, tx);
      }
      txs.push(tx);
    }
    return txs;
  };

  // One address after the other: providers rate-limit bursts.
  const vaultTxs = await scan(vaultAddress);
  const marketTxs = await scan(marketAddress);
  const events = classifyActivity({
    vaultTxs,
    marketTxs,
    vaultAddress,
    marketAddress,
    positionPolicy: contract.positionPolicy,
    params,
  });
  return { events, totals: totalsOf(events), params, scanned: scanned.size };
}

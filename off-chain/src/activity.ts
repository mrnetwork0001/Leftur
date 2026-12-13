import {
  deserializeDatum,
  type IFetcher,
  SLOT_CONFIG_NETWORK,
  slotToBeginUnixTime,
  unixTimeToEnclosingSlot,
  type UTxO,
} from "@meshsdk/core";

import {
  decodeListingDatum,
  decodeOfferDatum,
  decodePositionDatum,
  derivedName,
  type LefturContract,
  type LefturParams,
  type ListingDatum,
  MAX_BATCH,
  MIN_OUTPUT_LOVELACE,
  type OfferDatum,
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
// reader walks the transactions of the vault, market and offer *script*
// addresses and recognises events by the outputs the validators force a
// transaction to have. It reads outputs only: no inputs, no mint field.
//
// - create: an output at the vault with a position datum, and a fee output
//   whose inline datum is the seed `OutputReference` the Position NFT is named
//   after. A claim's continuation also sits at the vault, but its position was
//   already seen in an earlier transaction and it carries no such fee output.
// - batch create (a payroll run): several vault outputs whose positions are
//   `derivedName(seed, i)`, and ONE fee output per asset tagged with the seed,
//   carrying the sum of their fees. Each stream is its own event; how the one
//   output is shared between them is described at `shareFee`.
// - split: two vault outputs whose positions are `derivedName(ref, 0 | 1)` of
//   the vault UTxO that was split. A split pays no fee and is not an event; it
//   is recognised only so its parts are not mistaken for new streams.
// - sale: outputs whose inline datum is the `OutputReference` of a market
//   listing; one pays the seller, the other the treasury. Listing and
//   cancelling produce no such output.
// - offer: an accepted offer. Outputs whose inline datum is the
//   `OutputReference` of an offer UTxO: one hands the Position NFT to the
//   bidder, the other pays the treasury. Making and withdrawing an offer
//   produce no such output.

/** Event kinds. More can be added without breaking readers. */
export type ActivityKind = "create" | "sale" | "offer";

export type ProtocolEvent = {
  kind: ActivityKind;
  txHash: string;
  /** Absolute slot, when the provider reports it. */
  slot: number | null;
  /** POSIX ms, when it can be told from the provider or the slot. */
  time: number | null;
  /** The Position NFT's asset name. */
  position: string;
  /** Asset the amount and fee are in: the vested asset (create), the ask asset (sale) or the offered asset (offer). */
  unit: string;
  /** Stream size for a create; price for a sale; the offer's amount for an accepted offer. */
  amount: bigint;
  /** The protocol fee: the share of `amount` the validator required for the treasury. */
  fee: bigint;
  /**
   * What the fee output really carries of `unit`. An ada output cannot be
   * smaller than the ledger minimum, so a small ada fee arrives topped up.
   * For a batch, the one fee output is shared out so the events' `received`
   * add up to it exactly (see `shareFee`).
   */
  received: bigint;
  /**
   * True when the fee output sat at that minimum, so `fee` could not be read
   * off it and was worked out from the current fee rate instead.
   */
  feeFromRate: boolean;
  /**
   * Set on a create that was part of a batch (`CreateMany`): its place among
   * the streams of that transaction, and how many there were.
   */
  batch?: { index: number; size: number };
};

export type AssetTotals = {
  unit: string;
  /** Sum of stream sizes created in this asset. */
  created: bigint;
  /** Sum of prices paid in this asset: listing sales and accepted offers. */
  traded: bigint;
  createFees: bigint;
  /** Trade fees of listing sales and accepted offers. */
  tradeFees: bigint;
  /** What the treasury's fee outputs carried in this asset (see `ProtocolEvent.received`). */
  received: bigint;
  creates: number;
  /** Listings bought. */
  sales: number;
  /** Offers accepted. */
  offers: number;
};

export type Activity = {
  /** Newest first. */
  events: ProtocolEvent[];
  /** One entry per asset seen, ada first. */
  totals: AssetTotals[];
  params: LefturParams;
  /** Distinct transactions inspected at the vault, market and offer addresses. */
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
  /** Pause between per-transaction requests, in ms. Default 0 (and then up to 6 run at once). */
  delayMs?: number;
  /**
   * Lists an address's transactions without their bodies. Without it, the fetcher's
   * `fetchAddressTxs` is used, which on some providers fetches every transaction in full first.
   */
  listTxs?: (address: string) => Promise<TxRef[]>;
};

/** A transaction in an address's history, as a listing gives it. */
export type TxRef = { hash: string; slot?: number | null; blockTime?: number | null };

type PJ = { constructor?: number | bigint; fields?: PJ[]; int?: number | bigint; bytes?: string };
type Ref = { txHash: string; outputIndex: number };

/** `OutputReference` inline datum → its tx hash and index, or undefined for anything else. */
export function decodeOutputReference(cbor: string | undefined): Ref | undefined {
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
 * What a fee output pays in `unit`. An ada fee is an ada-only output: the ada
 * that rides along in a native-asset fee output is that output's own ledger
 * minimum, not an ada fee.
 */
const feePaid = (o: SlimOutput, unit: string) =>
  unit === "lovelace" && o.amount.some((a) => a.unit !== "lovelace" && BigInt(a.quantity) > 0n) ? 0n : quantity(o, unit);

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

/**
 * Share one fee output between the streams it pays for (one stream for a
 * plain create, several for a batch). `received` is what the output carries
 * of `unit`; `amounts` are the stream sizes in that unit, in batch order.
 *
 * - The fees: the validator asks for the sum of each stream's own
 *   `amount * rate / 10,000` (rounded down per stream). When the output
 *   carries the fee itself (a native asset, or ada above the ledger minimum)
 *   and that sum at the current rate equals it, each stream gets its own
 *   share. If it does not (the rate was different then), the output is split
 *   in proportion to the stream sizes, the rounding remainder going to the
 *   last stream. Either way the fees add up to the output.
 * - An ada output at the ledger minimum was topped up, so each fee is the
 *   current rate applied to its stream (`feeFromRate`), never more in total
 *   than the output holds.
 * - `received`: each stream's fee, plus the whole top-up on the first stream,
 *   so the events' `received` add up to exactly what the output holds and
 *   nothing is counted twice.
 */
export function shareFee(
  unit: string,
  amounts: bigint[],
  received: bigint,
  bps: number,
): { fee: bigint; received: bigint; feeFromRate: boolean }[] {
  if (received === 0n) return amounts.map(() => ({ fee: 0n, received: 0n, feeFromRate: false }));
  const proRata = (total: bigint): bigint[] => {
    const whole = amounts.reduce((s, a) => s + a, 0n);
    if (whole === 0n) return amounts.map((_, i) => (i === 0 ? total : 0n));
    const shares = amounts.map((a) => (total * a) / whole);
    shares[shares.length - 1]! += total - shares.reduce((s, x) => s + x, 0n);
    return shares;
  };
  const byRate = amounts.map((a) => feeOf(a, bps));
  const rateSum = byRate.reduce((s, x) => s + x, 0n);
  const toppedUp = unit === "lovelace" && received <= MIN_OUTPUT_LOVELACE;
  const fees = toppedUp
    ? rateSum <= received
      ? byRate
      : proRata(received)
    : rateSum === received
      ? byRate
      : proRata(received);
  const extra = received - fees.reduce((s, x) => s + x, 0n);
  return fees.map((fee, i) => ({ fee, received: fee + (i === 0 ? extra : 0n), feeFromRate: toppedUp }));
}

export type ClassifyInput = {
  /** Transactions touching the vault address. */
  vaultTxs: ScannedTx[];
  /** Transactions touching the market address. */
  marketTxs: ScannedTx[];
  /** Transactions touching the offer address. Left out, no offer is reported. */
  offerTxs?: ScannedTx[];
  vaultAddress: string;
  marketAddress: string;
  offerAddress?: string;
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

const refKey = (r: Ref) => `${r.txHash}#${r.outputIndex}`;

/** A transaction's outputs that carry an `OutputReference` datum, grouped by that reference. */
function taggedOutputs(tx: ScannedTx, skip: (o: SlimOutput) => boolean): { ref: Ref; outputs: SlimOutput[] }[] {
  const groups = new Map<string, { ref: Ref; outputs: SlimOutput[] }>();
  for (const out of tx.outputs) {
    if (skip(out)) continue;
    const ref = decodeOutputReference(out.datum);
    // A reference to the transaction's own output cannot be something it spent.
    if (!ref || ref.txHash === tx.hash) continue;
    const group = groups.get(refKey(ref)) ?? { ref, outputs: [] };
    group.outputs.push(out);
    groups.set(refKey(ref), group);
  }
  return [...groups.values()];
}

/** Recognise creates, sales and accepted offers among scanned transactions. Pure. */
export function classifyActivity(input: ClassifyInput): ProtocolEvent[] {
  const { vaultAddress, marketAddress, offerAddress, positionPolicy, params } = input;
  const networkId = marketAddress.startsWith("addr_test") ? 0 : 1;
  const events: ProtocolEvent[] = [];
  const base = (tx: ScannedTx) => ({ txHash: tx.hash, slot: tx.slot, time: tx.time });

  // ---- creates -------------------------------------------------------------
  type VaultOut = { out: SlimOutput; datum: PositionDatum; unit: string; total: bigint };
  const vaultOutputs = (tx: ScannedTx): VaultOut[] => {
    const found: VaultOut[] = [];
    for (const out of tx.outputs) {
      if (out.address !== vaultAddress || !out.datum) continue;
      try {
        const datum = decodePositionDatum(out.datum);
        const asset = datum.bundle[0];
        if (datum.beneficiaryScript !== positionPolicy || !asset) continue;
        found.push({ out, datum, unit: asset.unit, total: asset.total });
      } catch {
        // not a position
      }
    }
    return found;
  };

  // The names a split of each scanned vault UTxO would mint. A split spends a
  // vault UTxO, so the transaction that made that UTxO is in the vault's
  // history too. The names are hashes of the UTxO's reference, so a position
  // carrying one can only be a part of that split (or of a batch seeded by the
  // same reference, which pays a tagged fee and is matched before this).
  const splitPart = new Set<string>();
  for (const tx of input.vaultTxs) {
    for (const out of tx.outputs) {
      if (out.address !== vaultAddress || out.index > 65_535) continue;
      const ref = { txHash: tx.hash, outputIndex: out.index };
      splitPart.add(derivedName(ref, 0));
      splitPart.add(derivedName(ref, 1));
    }
  }

  const seen = new Set<string>();
  for (const tx of oldestFirst(input.vaultTxs)) {
    const vaults = vaultOutputs(tx);
    if (vaults.length === 0) continue;
    const matched = new Set<VaultOut>();

    // Fee outputs are tagged with the seed: `positionName(seed)` names the
    // one stream of a plain create, `derivedName(seed, i)` those of a batch.
    for (const { ref, outputs } of taggedOutputs(tx, (o) => o.address === vaultAddress)) {
      const single = ref.outputIndex < 256 ? positionName(ref) : undefined;
      const derived = new Map<string, number>();
      if (ref.outputIndex <= 65_535) {
        for (let i = 0; i < MAX_BATCH; i++) derived.set(derivedName(ref, i), i);
      }
      const members = vaults
        .filter((v) => !matched.has(v) && (v.datum.position === single || derived.has(v.datum.position)))
        .sort((a, b) => (derived.get(a.datum.position) ?? 0) - (derived.get(b.datum.position) ?? 0));
      if (members.length === 0) continue;
      const isBatch = members.some((v) => derived.has(v.datum.position));

      for (const unit of new Set(members.map((v) => v.unit))) {
        const ofUnit = members.filter((v) => v.unit === unit);
        const received = outputs.reduce((sum, o) => sum + feePaid(o, unit), 0n);
        const shares = shareFee(unit, ofUnit.map((v) => v.total), received, params.createFeeBps);
        ofUnit.forEach((v, i) => {
          matched.add(v);
          events.push({
            kind: "create",
            ...base(tx),
            position: v.datum.position,
            unit,
            amount: v.total,
            ...shares[i]!,
            ...(isBatch ? { batch: { index: members.indexOf(v), size: members.length } } : {}),
          });
        });
      }
    }

    for (const v of vaults) {
      const first = !seen.has(v.datum.position);
      seen.add(v.datum.position);
      if (matched.has(v)) continue;
      // With no fee due (a zero rate, or dust-sized streams) there is no fee
      // output: then a create is a position's first appearance, fully funded,
      // that is not a part of a split. (A batch that owes no fee at all is
      // reported as plain creates: without a tagged output its seed is unknown.)
      // If the history was cut short (`maxPage`) the split UTxO may not have
      // been scanned, and its parts cannot be told from such creates.
      if (!first || splitPart.has(v.datum.position)) continue;
      if (quantity(v.out, v.unit) < v.total) continue;
      events.push({
        kind: "create",
        ...base(tx),
        position: v.datum.position,
        unit: v.unit,
        amount: v.total,
        fee: 0n,
        received: 0n,
        feeFromRate: false,
      });
    }
  }

  // ---- sales ---------------------------------------------------------------
  const marketByHash = new Map(input.marketTxs.map((tx) => [tx.hash, tx]));
  const listingAt = (ref: Ref): ListingDatum | undefined => {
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
    // This transaction's tagged outputs, by the listing they settle.
    for (const { ref, outputs } of taggedOutputs(tx, () => false)) {
      const listing = listingAt(ref);
      if (!listing) continue;
      const unit = listing.askUnit;
      const sellerOutputs = outputs.filter((o) => o.address === listing.seller);
      if (sellerOutputs.length === 0) continue;
      const sellerPaid = sellerOutputs.reduce((sum, o) => sum + quantity(o, unit), 0n);
      const sale = { kind: "sale" as const, ...base(tx), position: listing.position, unit, amount: listing.askAmount };

      if (listing.seller === params.treasury) {
        // The treasury sold its own stream. The market then asks for the whole
        // ask at that one address and for no separate fee: what arrives is the
        // treasury's proceeds as a seller, not protocol revenue, so the fee is
        // zero by rule and nothing is counted as received.
        events.push({ ...sale, fee: 0n, received: 0n, feeFromRate: false });
        continue;
      }
      const feeOutputs = outputs.filter((o) => o.address !== listing.seller);
      const received = feeOutputs.reduce((sum, o) => sum + feePaid(o, unit), 0n);
      // The seller is paid ask - fee; when that output is above the minimum it pins the fee.
      const exact =
        unit !== "lovelace" || sellerPaid > MIN_OUTPUT_LOVELACE ? listing.askAmount - sellerPaid : undefined;
      events.push({
        ...sale,
        received,
        ...(received === 0n
          ? { fee: 0n, feeFromRate: false }
          : protocolFee(unit, listing.askAmount, received, params.tradeFeeBps, exact)),
      });
    }
  }

  // ---- accepted offers -------------------------------------------------------
  const offerTxs = offerAddress ? (input.offerTxs ?? []) : [];
  const offerByHash = new Map(offerTxs.map((tx) => [tx.hash, tx]));
  const offerAt = (ref: Ref): OfferDatum | undefined => {
    const out = offerByHash.get(ref.txHash)?.outputs.find((o) => o.index === ref.outputIndex);
    if (!out || out.address !== offerAddress || !out.datum) return undefined;
    try {
      const datum = decodeOfferDatum(out.datum, networkId);
      return datum.positionPolicy === positionPolicy && datum.offerAmount > 0n ? datum : undefined;
    } catch {
      return undefined;
    }
  };

  for (const tx of offerTxs) {
    for (const { ref, outputs } of taggedOutputs(tx, () => false)) {
      const offer = offerAt(ref);
      if (!offer) continue;
      const nft = positionPolicy + offer.position;
      // Accepting hands the Position NFT to the bidder in a tagged output.
      // A withdrawal tags nothing, so it never gets here.
      const delivered = outputs.filter((o) => o.address === offer.bidder && quantity(o, nft) >= 1n);
      if (delivered.length === 0) continue;
      const unit = offer.offerUnit;
      // The fee is the other tagged payment. The seller's proceeds
      // are not tagged, so nothing pins a fee that arrived topped up: it is
      // then worked out from the current rate.
      const feeOutputs = outputs.filter((o) => !delivered.includes(o));
      const received = feeOutputs.reduce((sum, o) => sum + feePaid(o, unit), 0n);
      events.push({
        kind: "offer",
        ...base(tx),
        position: offer.position,
        unit,
        amount: offer.offerAmount,
        received,
        ...(received === 0n
          ? { fee: 0n, feeFromRate: false }
          : protocolFee(unit, offer.offerAmount, received, params.tradeFeeBps)),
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
      { unit: e.unit, created: 0n, traded: 0n, createFees: 0n, tradeFees: 0n, received: 0n, creates: 0, sales: 0, offers: 0 };
    by.set(e.unit, t);
    t.received += e.received;
    if (e.kind === "create") {
      t.created += e.amount;
      t.createFees += e.fee;
      t.creates += 1;
    } else {
      t.traded += e.amount;
      t.tradeFees += e.fee;
      if (e.kind === "offer") t.offers += 1;
      else t.sales += 1;
    }
  }
  return [...by.values()].sort((a, b) =>
    a.unit === "lovelace" ? -1 : b.unit === "lovelace" ? 1 : a.unit.localeCompare(b.unit),
  );
}

const CACHE_PREFIX = "leftur:tx:";

/** A provider's "no such thing" answer, in the shapes Mesh's providers throw it. */
function isNotFound(e: unknown): boolean {
  const seen = new Set<unknown>();
  const walk = (x: unknown, depth: number): boolean => {
    if (typeof x === "string") {
      // Providers also throw the response as JSON text, sometimes encoded twice.
      return /status(_code)?\\*"\s*:\s*404\b/.test(x);
    }
    if (typeof x !== "object" || x === null || depth > 3 || seen.has(x)) return false;
    seen.add(x);
    const o = x as Record<string, unknown>;
    if (o.status === 404 || o.status_code === 404) return true;
    return walk(o.data, depth + 1) || walk(o.response, depth + 1) || walk(o.message, depth + 1);
  };
  return walk(e, 0);
}

function slim(utxos: UTxO[]): SlimOutput[] {
  return utxos.map((u) => ({
    index: u.input.outputIndex,
    address: u.output.address,
    amount: u.output.amount.map((a) => ({ unit: a.unit, quantity: String(a.quantity) })),
    ...(u.output.plutusData ? { datum: u.output.plutusData } : {}),
  }));
}

/**
 * Read Leftur's creates, sales and accepted offers, and the fees they paid,
 * from the chain.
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

  const scanned = new Map<string, Promise<ScannedTx>>();
  const list = async (address: string): Promise<TxRef[]> => {
    if (options.listTxs) return options.listTxs(address);
    const history = await fetcher.fetchAddressTxs(
      address,
      options.maxPage !== undefined ? { maxPage: options.maxPage } : undefined,
    );
    return history.map((info) => ({
      hash: info.hash,
      slot: info.slot !== undefined && info.slot !== "" && Number.isFinite(Number(info.slot)) ? Number(info.slot) : null,
      blockTime: typeof info.blockTime === "number" ? info.blockTime : null,
    }));
  };
  const scan = async (address: string): Promise<ScannedTx[]> => {
    const history = await list(address).catch((e: unknown) => {
      // Blockfrost answers 404 for an address the chain has never seen: a
      // script nobody has used yet (the offer script before the first offer).
      if (isNotFound(e)) return [];
      throw e;
    });
    const read = (info: TxRef): Promise<ScannedTx> => {
      let tx = scanned.get(info.hash);
      if (!tx) {
        // A listing may give only the block time; the slot follows from it exactly.
        const slot =
          info.slot ?? (typeof info.blockTime === "number" && clock ? unixTimeToEnclosingSlot(info.blockTime * 1000, clock) : null);
        const time =
          typeof info.blockTime === "number"
            ? info.blockTime * 1000
            : slot !== null && clock
              ? slotToBeginUnixTime(slot, clock)
              : null;
        tx = outputsOf(info.hash).then((outputs) => ({ hash: info.hash, slot, time, outputs }));
        scanned.set(info.hash, tx);
      }
      return tx;
    };
    // A few at a time: fast, without the burst a provider would rate-limit.
    const width = delayMs > 0 ? 1 : 6;
    const txs: ScannedTx[] = new Array(history.length);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(width, history.length) }, async () => {
        while (next < history.length) {
          const i = next++;
          txs[i] = await read(history[i]!);
        }
      }),
    );
    return txs;
  };

  // One address after the other: providers rate-limit bursts.
  const vaultTxs = await scan(vaultAddress);
  const marketTxs = await scan(marketAddress);
  // A deployment from before offers existed has no offer script.
  const offerAddress: string | undefined = contract.scripts.offer?.address;
  const offerTxs = offerAddress ? await scan(offerAddress) : [];
  const events = classifyActivity({
    vaultTxs,
    marketTxs,
    offerTxs,
    vaultAddress,
    marketAddress,
    offerAddress,
    positionPolicy: contract.positionPolicy,
    params,
  });
  return { events, totals: totalsOf(events), params, scanned: scanned.size };
}

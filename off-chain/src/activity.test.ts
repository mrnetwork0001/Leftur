import { describe, expect, it } from "vitest";
import { type IFetcher, mOutputReference, pubKeyAddress, serializeAddressObj, serializeData, type UTxO } from "@meshsdk/core";

import { classifyActivity, decodeOutputReference, readActivity, type ScannedTx, shareFee, totalsOf } from "./activity.js";
import {
  derivedName,
  type LefturContract,
  listingDatumData,
  offerDatumData,
  positionDatumData,
  positionName,
} from "./leftur.js";

const cbor = (d: Parameters<typeof serializeData>[0]) => serializeData(d);
const tx = (n: number) => n.toString(16).padStart(2, "0").repeat(32);

const VAULT = "addr_test1wr4q9x72pmx5e7t4pu9ms0y0ptcqf8tsrz32j7s8ra27tqq8fsgkj";
const MARKET = "addr_test1wqlpuudfgsvdez7pj3mkegg928tev5y0dwcrs6nuxp5xf4qvhkcma";
const TREASURY = "addr_test1qpw0djgj0x59ngrjvqthn7enhvruxnsavsw5th63la3mjel3tkc974sr23jmlzgq5zda4gtv8k9cy38756r9y3qgmkqqjz6aa7";
const SELLER = serializeAddressObj(pubKeyAddress("dd".repeat(28)), 0);
const BUYER = serializeAddressObj(pubKeyAddress("ee".repeat(28)), 0);
const POLICY = "ea029bca0ecd4cf9750f0bb83c8f0af0049d7018a2a97a071f55e580";
const TOKEN = "ab".repeat(28) + "544f4b";

type Out = { address: string; value: Record<string, bigint>; datum?: string };
const utxos = (hash: string, outs: Out[]): UTxO[] =>
  outs.map((o, i) => ({
    input: { txHash: hash, outputIndex: i },
    output: {
      address: o.address,
      amount: Object.entries(o.value).map(([unit, q]) => ({ unit, quantity: q.toString() })),
      plutusData: o.datum,
    },
  }));

const seed = (n: number) => ({ txHash: tx(n), outputIndex: 1 });
const refDatum = (r: { txHash: string; outputIndex: number }) => cbor(mOutputReference(r.txHash, r.outputIndex));
const position = (s: { txHash: string; outputIndex: number }, unit: string, total: bigint) =>
  cbor(
    positionDatumData({
      position: positionName(s),
      beneficiaryScript: POLICY,
      lockerKeyHash: "cc".repeat(28),
      bundle: [{ unit, total }],
      start: 1_000,
      end: 2_000,
      recovery: 3_000,
    }),
  );
const listing = (s: { txHash: string; outputIndex: number }, askUnit: string, askAmount: bigint) =>
  cbor(listingDatumData({ position: positionName(s), seller: SELLER, askUnit, askAmount, expiry: null }));
const nft = (s: { txHash: string; outputIndex: number }) => ({ [POLICY + positionName(s)]: 1n, lovelace: 1_200_000n });

// A chain with: an ada stream created, partly claimed, listed, cancelled,
// relisted and sold; a token stream created and sold for tokens; and a
// stream too small to owe a fee.
const A = seed(0xa0);
const B = seed(0xb0);
const C = seed(0xc0);
const chain: Record<string, Out[]> = {
  [tx(1)]: [
    { address: VAULT, value: { lovelace: 1_000_000_000n }, datum: position(A, "lovelace", 1_000_000_000n) },
    { address: SELLER, value: nft(A) },
    { address: TREASURY, value: { lovelace: 2_500_000n }, datum: refDatum(A) },
  ],
  // Partial claim: a continuation at the vault, no fee.
  [tx(2)]: [
    { address: VAULT, value: { lovelace: 600_000_000n }, datum: position(A, "lovelace", 1_000_000_000n) },
    { address: SELLER, value: nft(A) },
  ],
  [tx(3)]: [{ address: MARKET, value: nft(A), datum: listing(A, "lovelace", 500_000_000n) }],
  // Cancel: the NFT goes home, nothing is tagged.
  [tx(4)]: [{ address: SELLER, value: nft(A) }],
  [tx(5)]: [{ address: MARKET, value: nft(A), datum: listing(A, "lovelace", 57_375_000n) }],
  // Buy: 0.5% of 57.375 ada is 0.286875 ada, paid as a 1.5 ada minimum output.
  [tx(6)]: [
    { address: SELLER, value: { lovelace: 57_088_125n }, datum: refDatum({ txHash: tx(5), outputIndex: 0 }) },
    { address: BUYER, value: nft(A) },
    { address: TREASURY, value: { lovelace: 1_500_000n }, datum: refDatum({ txHash: tx(5), outputIndex: 0 }) },
  ],
  [tx(7)]: [
    { address: VAULT, value: { lovelace: 1_500_000n, [TOKEN]: 40_000n }, datum: position(B, TOKEN, 40_000n) },
    { address: SELLER, value: nft(B) },
    { address: TREASURY, value: { lovelace: 1_200_000n, [TOKEN]: 100n }, datum: refDatum(B) },
  ],
  [tx(8)]: [{ address: MARKET, value: nft(B), datum: listing(B, TOKEN, 10_000n) }],
  [tx(9)]: [
    { address: SELLER, value: { lovelace: 1_200_000n, [TOKEN]: 9_950n }, datum: refDatum({ txHash: tx(8), outputIndex: 0 }) },
    { address: BUYER, value: nft(B) },
    { address: TREASURY, value: { lovelace: 1_200_000n, [TOKEN]: 50n }, datum: refDatum({ txHash: tx(8), outputIndex: 0 }) },
  ],
  // 300 tokens at 0.25% rounds to no fee: no fee output at all.
  [tx(10)]: [
    { address: VAULT, value: { lovelace: 1_500_000n, [TOKEN]: 300n }, datum: position(C, TOKEN, 300n) },
    { address: SELLER, value: nft(C) },
  ],
  // A payment tagged with something that is not a listing.
  [tx(11)]: [
    { address: MARKET, value: { lovelace: 2_000_000n }, datum: refDatum({ txHash: tx(1), outputIndex: 0 }) },
    { address: TREASURY, value: { lovelace: 9_000_000n }, datum: refDatum({ txHash: tx(1), outputIndex: 0 }) },
  ],
};
const history: Record<string, number[]> = {
  [VAULT]: [10, 7, 2, 1],
  [MARKET]: [11, 9, 8, 6, 5, 4, 3],
};

function fake(blockTime: boolean) {
  const calls = { txs: 0, utxos: [] as string[] };
  const fetcher = {
    async fetchAddressTxs(address: string) {
      calls.txs += 1;
      return (history[address] ?? []).map((n) => ({
        hash: tx(n),
        slot: String(1_000 + n),
        ...(blockTime ? { blockTime: 1_700_000_000 + n } : {}),
      }));
    },
    async fetchUTxOs(hash: string) {
      calls.utxos.push(hash);
      return utxos(hash, chain[hash] ?? []);
    },
  } as unknown as IFetcher;
  const contract = {
    scripts: { vault: { address: VAULT }, market: { address: MARKET } },
    positionPolicy: POLICY,
    fetchParams: async () => ({ params: { paused: false, treasury: TREASURY, tradeFeeBps: 50, createFeeBps: 25 } }),
  } as unknown as LefturContract;
  return { fetcher, contract, calls };
}

describe("OutputReference tags", () => {
  it("decode, and reject other datums", () => {
    expect(decodeOutputReference(refDatum(A))).toEqual(A);
    expect(decodeOutputReference(position(A, "lovelace", 1n))).toBeUndefined();
    expect(decodeOutputReference(undefined)).toBeUndefined();
    expect(decodeOutputReference("zz")).toBeUndefined();
  });
});

describe("readActivity", () => {
  it("finds creates and sales, and nothing else", async () => {
    const { fetcher, contract } = fake(true);
    const a = await readActivity(contract, fetcher);
    expect(a.events.map((e) => [e.kind, e.txHash])).toEqual([
      ["create", tx(10)],
      ["sale", tx(9)],
      ["create", tx(7)],
      ["sale", tx(6)],
      ["create", tx(1)],
    ]);
    expect(a.scanned).toBe(11);
    expect(a.events[0]!.time).toBe((1_700_000_000 + 10) * 1000);
    expect(a.events[0]!.slot).toBe(1_010);
  });

  it("reads amounts and fees: above the ada minimum, at it, and in tokens", async () => {
    const { fetcher, contract } = fake(true);
    const { events } = await readActivity(contract, fetcher);
    const by = (hash: string) => events.find((e) => e.txHash === hash)!;
    expect(by(tx(1))).toMatchObject({ unit: "lovelace", amount: 1_000_000_000n, fee: 2_500_000n, received: 2_500_000n, feeFromRate: false });
    // The seller's share pins the fee even though the treasury output was topped up.
    expect(by(tx(6))).toMatchObject({ unit: "lovelace", amount: 57_375_000n, fee: 286_875n, received: 1_500_000n, feeFromRate: false });
    expect(by(tx(7))).toMatchObject({ unit: TOKEN, amount: 40_000n, fee: 100n, received: 100n });
    expect(by(tx(9))).toMatchObject({ unit: TOKEN, amount: 10_000n, fee: 50n, received: 50n });
    expect(by(tx(10))).toMatchObject({ unit: TOKEN, amount: 300n, fee: 0n, received: 0n });
  });

  it("falls back to the current rate when a create's ada fee output sits at the minimum", async () => {
    const { fetcher, contract } = fake(false);
    const small = { ...chain };
    small[tx(1)] = [
      { address: VAULT, value: { lovelace: 100_000_000n }, datum: position(A, "lovelace", 100_000_000n) },
      { address: TREASURY, value: { lovelace: 1_500_000n }, datum: refDatum(A) },
    ];
    (fetcher as unknown as { fetchUTxOs: (h: string) => Promise<UTxO[]> }).fetchUTxOs = async (h) => utxos(h, small[h] ?? []);
    const { events } = await readActivity(contract, fetcher);
    expect(events.find((e) => e.txHash === tx(1))).toMatchObject({ amount: 100_000_000n, fee: 250_000n, received: 1_500_000n, feeFromRate: true });
  });

  it("totals per asset, ada first", async () => {
    const { fetcher, contract } = fake(true);
    const { totals, events } = await readActivity(contract, fetcher);
    expect(totals).toEqual([
      { unit: "lovelace", created: 1_000_000_000n, traded: 57_375_000n, createFees: 2_500_000n, tradeFees: 286_875n, received: 4_000_000n, creates: 1, sales: 1, offers: 0 },
      { unit: TOKEN, created: 40_300n, traded: 10_000n, createFees: 100n, tradeFees: 50n, received: 150n, creates: 2, sales: 1, offers: 0 },
    ]);
    expect(totalsOf(events)).toEqual(totals);
    expect(totalsOf([])).toEqual([]);
  });

  it("dates from the slot when the provider gives no block time", async () => {
    const { fetcher, contract } = fake(false);
    const undated = await readActivity(contract, fetcher);
    expect(undated.events[0]!.time).toBeNull();
    const dated = await readActivity(contract, fetcher, { network: "preprod" });
    expect(dated.events[0]!.time).toBeGreaterThan(1_650_000_000_000);
  });

  it("fetches each transaction once and reuses the cache", async () => {
    const { fetcher, contract, calls } = fake(true);
    const store = new Map<string, string>();
    const cache = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const first = await readActivity(contract, fetcher, { cache });
    expect(calls.utxos).toHaveLength(11);
    expect(new Set(calls.utxos).size).toBe(11);
    const second = await readActivity(contract, fetcher, { cache });
    expect(calls.utxos).toHaveLength(11);
    expect(second.events).toEqual(first.events);
  });
});

// ---- batches, splits, offers, a treasury that sells --------------------------

const OFFER = "addr_test1wpgexmeunzsykesf42d4eqet5yvzeap6trjnflxqtkcf66g0kjnpd";
const BIDDER = serializeAddressObj(pubKeyAddress("bb".repeat(28)), 0);
const PARAMS = { paused: false, treasury: TREASURY, tradeFeeBps: 50, createFeeBps: 25 };

const named = (name: string, unit: string, total: bigint) =>
  cbor(
    positionDatumData({
      position: name,
      beneficiaryScript: POLICY,
      lockerKeyHash: "cc".repeat(28),
      bundle: [{ unit, total }],
      start: 1_000,
      end: 2_000,
      recovery: 3_000,
    }),
  );
const nftOf = (name: string) => ({ [POLICY + name]: 1n, lovelace: 1_200_000n });
const offerDatum = (name: string, offerUnit: string, offerAmount: bigint) =>
  cbor(offerDatumData({ positionPolicy: POLICY, position: name, bidder: BIDDER, offerUnit, offerAmount, expiry: null }));

/** Scanned transactions from `[n, outputs]` pairs, newest first as a provider lists them. */
const scannedTxs = (txs: [number, Out[]][]): ScannedTx[] =>
  txs
    .map(([n, outs]) => ({
      hash: tx(n),
      slot: 2_000 + n,
      time: null,
      outputs: outs.map((o, index) => ({
        index,
        address: o.address,
        amount: Object.entries(o.value).map(([unit, q]) => ({ unit, quantity: q.toString() })),
        ...(o.datum ? { datum: o.datum } : {}),
      })),
    }))
    .reverse();

const classify = (v: [number, Out[]][], m: [number, Out[]][] = [], o: [number, Out[]][] = [], params = PARAMS) =>
  classifyActivity({
    vaultTxs: scannedTxs(v),
    marketTxs: scannedTxs(m),
    offerTxs: scannedTxs(o),
    vaultAddress: VAULT,
    marketAddress: MARKET,
    offerAddress: OFFER,
    positionPolicy: POLICY,
    params,
  });

describe("batch creates", () => {
  const S = seed(0x51);
  const name = (i: number) => derivedName(S, i);

  it("reports each stream of a batch once, and shares the one fee output without counting it twice", () => {
    // 1,000 + 2,000 + 400 ADA at 0.25%: 2.5 + 5 + 1 = 8.5 ADA, paid as one output tagged with the seed.
    const events = classify([
      [
        1,
        [
          { address: VAULT, value: { lovelace: 1_000_000_000n }, datum: named(name(0), "lovelace", 1_000_000_000n) },
          { address: SELLER, value: nftOf(name(0)) },
          { address: VAULT, value: { lovelace: 2_000_000_000n }, datum: named(name(1), "lovelace", 2_000_000_000n) },
          { address: BUYER, value: nftOf(name(1)) },
          { address: VAULT, value: { lovelace: 400_000_000n }, datum: named(name(2), "lovelace", 400_000_000n) },
          { address: BUYER, value: nftOf(name(2)) },
          { address: TREASURY, value: { lovelace: 8_500_000n }, datum: refDatum(S) },
        ],
      ],
    ]);
    expect(events.map((e) => [e.kind, e.position, e.amount, e.fee, e.received, e.batch])).toEqual([
      ["create", name(0), 1_000_000_000n, 2_500_000n, 2_500_000n, { index: 0, size: 3 }],
      ["create", name(1), 2_000_000_000n, 5_000_000n, 5_000_000n, { index: 1, size: 3 }],
      ["create", name(2), 400_000_000n, 1_000_000n, 1_000_000n, { index: 2, size: 3 }],
    ]);
    expect(events.every((e) => !e.feeFromRate)).toBe(true);
    expect(totalsOf(events)).toEqual([
      { unit: "lovelace", created: 3_400_000_000n, traded: 0n, createFees: 8_500_000n, tradeFees: 0n, received: 8_500_000n, creates: 3, sales: 0, offers: 0 },
    ]);
  });

  it("a small batch whose summed ada fee was topped up to the minimum output", () => {
    // 100 + 60 + 40 ADA: 0.25 + 0.15 + 0.1 = 0.5 ADA owed, 1.5 ADA paid.
    const events = classify([
      [
        1,
        [
          { address: VAULT, value: { lovelace: 100_000_000n }, datum: named(name(0), "lovelace", 100_000_000n) },
          { address: VAULT, value: { lovelace: 60_000_000n }, datum: named(name(1), "lovelace", 60_000_000n) },
          { address: VAULT, value: { lovelace: 40_000_000n }, datum: named(name(2), "lovelace", 40_000_000n) },
          { address: TREASURY, value: { lovelace: 1_500_000n }, datum: refDatum(S) },
        ],
      ],
    ]);
    expect(events.map((e) => [e.fee, e.received, e.feeFromRate])).toEqual([
      [250_000n, 1_250_000n, true],
      [150_000n, 150_000n, true],
      [100_000n, 100_000n, true],
    ]);
    const [t] = totalsOf(events);
    expect(t).toMatchObject({ createFees: 500_000n, received: 1_500_000n, creates: 3 });
  });

  it("a batch in two assets: one fee output per asset, each shared among its own streams", () => {
    const events = classify([
      [
        1,
        [
          { address: VAULT, value: { lovelace: 800_000_000n }, datum: named(name(0), "lovelace", 800_000_000n) },
          { address: VAULT, value: { lovelace: 2_000_000n, [TOKEN]: 40_000n }, datum: named(name(1), TOKEN, 40_000n) },
          { address: VAULT, value: { lovelace: 2_000_000n, [TOKEN]: 20_000n }, datum: named(name(2), TOKEN, 20_000n) },
          { address: TREASURY, value: { lovelace: 2_000_000n }, datum: refDatum(S) },
          // The ada beside the tokens is that output's ledger minimum, not an ada fee.
          { address: TREASURY, value: { lovelace: 1_200_000n, [TOKEN]: 150n }, datum: refDatum(S) },
        ],
      ],
    ]);
    expect(events.map((e) => [e.unit, e.fee, e.received, e.batch?.index])).toEqual([
      ["lovelace", 2_000_000n, 2_000_000n, 0],
      [TOKEN, 100n, 100n, 1],
      [TOKEN, 50n, 50n, 2],
    ]);
  });

  it("shares a fee paid at another rate in proportion, still adding up to the output", () => {
    // Paid at 0.5% (5 + 2.5 + 0.000001 rounding case), read back when the rate is 0.25%.
    const shares = shareFee("lovelace", [1_000_000_000n, 500_000_000n, 333n], 7_500_001n, 25);
    expect(shares.map((s) => s.fee).reduce((a, b) => a + b, 0n)).toBe(7_500_001n);
    expect(shares.map((s) => s.received).reduce((a, b) => a + b, 0n)).toBe(7_500_001n);
    expect(shares.every((s) => !s.feeFromRate)).toBe(true);
    expect(shareFee(TOKEN, [300n], 0n, 25)).toEqual([{ fee: 0n, received: 0n, feeFromRate: false }]);
  });
});

describe("splits", () => {
  const A1 = seed(0x61);
  const whole = positionName(A1);
  const part = (i: number) => derivedName({ txHash: tx(1), outputIndex: 0 }, i);
  const createTx: [number, Out[]] = [
    1,
    [
      { address: VAULT, value: { lovelace: 1_000_000_000n }, datum: named(whole, "lovelace", 1_000_000_000n) },
      { address: SELLER, value: nftOf(whole) },
      { address: TREASURY, value: { lovelace: 2_500_000n }, datum: refDatum(A1) },
    ],
  ];
  // Nothing was claimed yet, so both parts are fully funded: the case that looks most like two creates.
  const splitTx: [number, Out[]] = [
    2,
    [
      { address: VAULT, value: { lovelace: 300_000_000n }, datum: named(part(0), "lovelace", 300_000_000n) },
      { address: VAULT, value: { lovelace: 700_000_000n }, datum: named(part(1), "lovelace", 700_000_000n) },
      { address: SELLER, value: { ...nftOf(part(0)), ...nftOf(part(1)) } },
    ],
  ];

  it("a split of an unclaimed stream is not two creates", () => {
    const events = classify([createTx, splitTx]);
    expect(events.map((e) => [e.kind, e.txHash, e.position])).toEqual([["create", tx(1), whole]]);
    expect(totalsOf(events)[0]).toMatchObject({ created: 1_000_000_000n, createFees: 2_500_000n, received: 2_500_000n, creates: 1 });
  });

  it("nor is a split of a split, or a later claim from a part", () => {
    const deeper = (i: number) => derivedName({ txHash: tx(2), outputIndex: 1 }, i);
    const events = classify([
      createTx,
      splitTx,
      [
        3,
        [
          { address: VAULT, value: { lovelace: 200_000_000n }, datum: named(deeper(0), "lovelace", 200_000_000n) },
          { address: VAULT, value: { lovelace: 500_000_000n }, datum: named(deeper(1), "lovelace", 500_000_000n) },
        ],
      ],
      [4, [{ address: VAULT, value: { lovelace: 300_000_000n }, datum: named(part(0), "lovelace", 300_000_000n) }]],
    ]);
    expect(events.map((e) => e.txHash)).toEqual([tx(1)]);
  });

  it("a fee-free create is still a create (zero rate)", () => {
    const free = positionName(seed(0x62));
    const events = classify(
      [[5, [{ address: VAULT, value: { lovelace: 50_000_000n }, datum: named(free, "lovelace", 50_000_000n) }]]],
      [],
      [],
      { ...PARAMS, createFeeBps: 0 },
    );
    expect(events).toMatchObject([{ kind: "create", position: free, fee: 0n, received: 0n }]);
  });
});

describe("offers", () => {
  const P = positionName(seed(0x71));
  const offerRef = { txHash: tx(1), outputIndex: 0 };
  const make = (amount: bigint, unit = "lovelace"): [number, Out[]] => [
    1,
    [
      {
        address: OFFER,
        value: unit === "lovelace" ? { lovelace: amount } : { lovelace: 2_000_000n, [unit]: amount },
        datum: offerDatum(P, unit, amount),
      },
    ],
  ];

  it("an accepted offer is an offer event with the fee from the tagged treasury output", () => {
    // 900 ADA at 0.5%: 4.5 ADA.
    const events = classify(
      [],
      [],
      [
        make(900_000_000n),
        [
          2,
          [
            { address: BIDDER, value: nftOf(P), datum: refDatum(offerRef) },
            { address: TREASURY, value: { lovelace: 4_500_000n }, datum: refDatum(offerRef) },
            { address: SELLER, value: { lovelace: 895_500_000n } },
          ],
        ],
      ],
    );
    expect(events).toEqual([
      { kind: "offer", txHash: tx(2), slot: 2_002, time: null, position: P, unit: "lovelace", amount: 900_000_000n, fee: 4_500_000n, received: 4_500_000n, feeFromRate: false },
    ]);
    expect(totalsOf(events)).toEqual([
      { unit: "lovelace", created: 0n, traded: 900_000_000n, createFees: 0n, tradeFees: 4_500_000n, received: 4_500_000n, creates: 0, sales: 0, offers: 1 },
    ]);
  });

  it("a small ada offer: the fee output sits at the minimum, the fee comes from the rate", () => {
    // 50 ADA at 0.5% is 0.25 ADA, paid as 1.5 ADA. The seller's proceeds are untagged, so nothing pins it.
    const events = classify(
      [],
      [],
      [
        make(50_000_000n),
        [
          2,
          [
            { address: BIDDER, value: nftOf(P), datum: refDatum(offerRef) },
            { address: TREASURY, value: { lovelace: 1_500_000n }, datum: refDatum(offerRef) },
          ],
        ],
      ],
    );
    expect(events).toMatchObject([{ kind: "offer", amount: 50_000_000n, fee: 250_000n, received: 1_500_000n, feeFromRate: true }]);
  });

  it("an offer in a token pays its fee in that token", () => {
    const events = classify(
      [],
      [],
      [
        make(10_000n, TOKEN),
        [
          2,
          [
            { address: BIDDER, value: nftOf(P), datum: refDatum(offerRef) },
            { address: TREASURY, value: { lovelace: 1_200_000n, [TOKEN]: 50n }, datum: refDatum(offerRef) },
          ],
        ],
      ],
    );
    expect(events).toMatchObject([{ kind: "offer", unit: TOKEN, amount: 10_000n, fee: 50n, received: 50n, feeFromRate: false }]);
  });

  it("making and withdrawing an offer is not an event", () => {
    const events = classify([], [], [make(900_000_000n), [2, [{ address: BIDDER, value: { lovelace: 899_700_000n } }]]]);
    expect(events).toEqual([]);
  });

  it("tagged outputs that do not hand the NFT to the bidder are not an acceptance", () => {
    const events = classify(
      [],
      [],
      [
        make(900_000_000n),
        [
          2,
          [
            { address: SELLER, value: nftOf(P), datum: refDatum(offerRef) },
            { address: TREASURY, value: { lovelace: 4_500_000n }, datum: refDatum(offerRef) },
          ],
        ],
      ],
    );
    expect(events).toEqual([]);
  });

  it("without the offer address nothing is read as an offer", () => {
    const events = classifyActivity({
      vaultTxs: [],
      marketTxs: [],
      offerTxs: scannedTxs([make(900_000_000n)]),
      vaultAddress: VAULT,
      marketAddress: MARKET,
      positionPolicy: POLICY,
      params: PARAMS,
    });
    expect(events).toEqual([]);
  });
});

describe("a listing sold by the treasury", () => {
  it("is a sale with no fee: the whole ask is the treasury's proceeds", () => {
    const T = seed(0x81);
    const listingRef = { txHash: tx(1), outputIndex: 0 };
    const events = classify(
      [],
      [
        [
          1,
          [
            {
              address: MARKET,
              value: nft(T),
              datum: cbor(listingDatumData({ position: positionName(T), seller: TREASURY, askUnit: "lovelace", askAmount: 500_000_000n, expiry: null })),
            },
          ],
        ],
        [
          2,
          [
            { address: TREASURY, value: { lovelace: 500_000_000n }, datum: refDatum(listingRef) },
            { address: BUYER, value: nft(T) },
          ],
        ],
      ],
    );
    expect(events).toMatchObject([{ kind: "sale", txHash: tx(2), amount: 500_000_000n, fee: 0n, received: 0n, feeFromRate: false }]);
    expect(totalsOf(events)[0]).toMatchObject({ traded: 500_000_000n, tradeFees: 0n, received: 0n, sales: 1, offers: 0 });
  });
});

describe("an address the chain has never seen", () => {
  it("reads as an empty history instead of failing (the offer script before its first offer)", async () => {
    const { fetcher, contract } = fake(true);
    const inner = fetcher.fetchAddressTxs.bind(fetcher);
    const notFound = { data: { status_code: 404, error: "Not Found", message: "The requested component has not been found." } };
    (fetcher as unknown as { fetchAddressTxs: (a: string) => Promise<unknown> }).fetchAddressTxs = async (a) => {
      if (a === OFFER) throw shape;
      return inner(a);
    };
    (contract.scripts as unknown as { offer: { address: string } }).offer = { address: OFFER };
    // As an object, as JSON text, and as JSON text encoded twice with an empty body (seen from Blockfrost).
    const asText = JSON.stringify({ data: "", headers: {}, status: 404 });
    let shape: unknown = notFound;
    for (const s of [notFound, JSON.stringify(notFound), asText, JSON.stringify(asText), new Error(JSON.stringify(asText))]) {
      shape = s;
      const a = await readActivity(contract, fetcher);
      expect(a.events).toHaveLength(5);
      expect(a.scanned).toBe(11);
    }
  });

  it("any other provider error still surfaces", async () => {
    const { fetcher, contract } = fake(true);
    (fetcher as unknown as { fetchAddressTxs: () => Promise<unknown> }).fetchAddressTxs = async () => {
      throw { data: { status_code: 403, error: "Forbidden" } };
    };
    await expect(readActivity(contract, fetcher)).rejects.toMatchObject({ data: { status_code: 403 } });
  });
});

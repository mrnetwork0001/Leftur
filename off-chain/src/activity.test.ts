import { describe, expect, it } from "vitest";
import { type IFetcher, mOutputReference, pubKeyAddress, serializeAddressObj, serializeData, type UTxO } from "@meshsdk/core";

import { decodeOutputReference, readActivity, totalsOf } from "./activity.js";
import {
  type LefturContract,
  listingDatumData,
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
      { unit: "lovelace", created: 1_000_000_000n, traded: 57_375_000n, createFees: 2_500_000n, tradeFees: 286_875n, received: 4_000_000n, creates: 1, sales: 1 },
      { unit: TOKEN, created: 40_300n, traded: 10_000n, createFees: 100n, tradeFees: 50n, received: 150n, creates: 2, sales: 1 },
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

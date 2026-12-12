import { type BuiltTx, MeshWallet, type NetworkInput, output, TxBuilder } from "@meshsdk/core";

import { LefturContract, type LefturParams } from "./leftur.js";
import { type ChainProvider, waitForTx, waitUntil } from "./node.js";
import { chainTime, launchSettings, ProtocolSettings, type SettingsDeployment } from "./settings.js";

// The full Leftur lifecycle, run against any chain (a Yaci devnet in the E2E
// test, Preprod in the smoke test):
//
//   settings → fund wallets → create stream (NFT to contributor)
//   → partial claim → list → cancel → list again → buy (fee to treasury)
//   → batch create (payroll) → split → offer & accept → offer & withdraw
//   → final claims & burns
//
// Three roles: the operator (deploys Settings, receives fees, opens the
// stream for a contributor), the contributor (claims, then sells), and the
// buyer (buys the stream and claims the rest).

export type LifecycleOptions = {
  provider: ChainProvider;
  network: NetworkInput;
  networkId: 0 | 1;
  operator: MeshWallet;
  /** Reuse an existing Settings instance instead of launching one. */
  settings?: SettingsDeployment;
  /** Stream size in lovelace. */
  streamLovelace: bigint;
  /**
   * Size of each of the two streams opened by the batch step (default: half
   * of `streamLovelace`). One of them is then split and bid on.
   */
  batchLovelace?: bigint;
  /** Size of the two offers (default: 40% of a split half, at least 3 ADA). */
  offerLovelace?: bigint;
  /** Skip the batch, split and offer steps. */
  coreOnly?: boolean;
  /** Stream duration (ms). Short on a devnet, longer on Preprod. */
  durationMs: number;
  /** How much ADA to send each of the contributor and buyer wallets. */
  fundLovelace: bigint;
  /**
   * Seed phrases for the contributor and buyer wallets. Default: fresh ones,
   * never stored. Pass saved ones on a paid network so funds stay recoverable.
   */
  wallets?: { contributor: string[]; buyer: string[] };
  /**
   * Pause after each confirmed step (ms). Public providers answer from several
   * nodes, and one may still serve the UTxOs the last transaction spent.
   */
  settleMs?: number;
  /** Send whatever the contributor and buyer wallets hold back to the operator at the end. */
  returnFunds?: boolean;
  log?: (msg: string) => void;
  /** Called after every confirmed step, e.g. to persist progress. */
  onStep?: (step: string, txHash: string) => void;
};

export type LifecycleResult = {
  settings: SettingsDeployment;
  leftur: LefturContract;
  txs: Record<string, string>;
  treasury: string;
  contributor: string;
  buyer: string;
  fee: bigint;
  position: string;
  /** Position names opened by the batch, the two halves of the split, and the accepted offer's fee. */
  batch: string[];
  parts: string[];
  offerFee: bigint;
};

export const DEFAULT_PARAMS = (treasury: string): LefturParams => ({
  paused: false,
  treasury,
  tradeFeeBps: 50,
  createFeeBps: 25,
});

/** Flatten an error and its causes (Mesh wraps the node's reason). */
export function describeError(e: unknown): string {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let i = 0; cur && i < 6; i++) {
    const err = cur as { message?: string; details?: unknown; cause?: unknown };
    parts.push(err.message ?? String(cur));
    if (err.details) parts.push(JSON.stringify(err.details, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    cur = err.cause;
  }
  return parts.join(" | ").slice(0, 3000);
}

/** A new 24-word seed phrase. */
export function brewWords(): string[] {
  const brewed = MeshWallet.brew();
  return Array.isArray(brewed) ? brewed : String(brewed).split(" ");
}

export function walletFrom(provider: ChainProvider, networkId: 0 | 1, words: string[] = brewWords()): MeshWallet {
  return new MeshWallet({
    networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
}

export async function runLifecycle(o: LifecycleOptions): Promise<LifecycleResult> {
  const log = o.log ?? (() => {});
  const txs: Record<string, string> = {};
  const submit = async (step: string, built: BuiltTx, address?: string) => {
    await built.sign();
    try {
      await built.submit();
    } catch (e) {
      throw new Error(`${step} was rejected: ${describeError(e)}`);
    }
    await waitForTx(o.provider, built.txHash, address);
    if (o.settleMs) await new Promise((r) => setTimeout(r, o.settleMs));
    txs[step] = built.txHash;
    o.onStep?.(step, built.txHash);
    log(`  ✓ ${step.padEnd(14)} ${built.txHash}`);
    return built.txHash;
  };

  const operatorAddress = await o.operator.getChangeAddress();
  const settingsInput = { provider: o.provider, wallet: o.operator, network: o.network };

  // 1. Settings (contracts-library), fees paid to the operator's address.
  let deployment = o.settings;
  if (!deployment) {
    log("Launching the contracts-library Settings instance ...");
    const launch = await launchSettings({
      ...settingsInput,
      applyDelay: 0,
      params: DEFAULT_PARAMS(operatorAddress),
    });
    await submit("settings", launch.built, operatorAddress);
    deployment = launch.deployment;
  }
  const settings = new ProtocolSettings({ ...settingsInput, deployment });
  const params = (await settings.read()).params;
  const treasury = params.treasury;

  // 2. Two fresh wallets, funded by the operator.
  const contributorWallet = walletFrom(o.provider, o.networkId, o.wallets?.contributor);
  const buyerWallet = walletFrom(o.provider, o.networkId, o.wallets?.buyer);
  await contributorWallet.init();
  await buyerWallet.init();
  const contributor = await contributorWallet.getChangeAddress();
  const buyer = await buyerWallet.getChangeAddress();
  log(`Contributor ${contributor}`);
  log(`Buyer       ${buyer}`);

  const funder = new TxBuilder({ network: o.network, provider: o.provider });
  const fundParts = [];
  for (const addr of [contributor, buyer]) {
    // A small UTxO each (usable as collateral) plus the main balance.
    fundParts.push(output({ address: addr, value: { lovelace: 5_000_000n } }));
    fundParts.push(output({ address: addr, value: { lovelace: o.fundLovelace } }));
  }
  await submit("fund", await funder.build(fundParts, { payer: o.operator }), buyer);

  const as = (wallet: MeshWallet) =>
    new LefturContract({
      provider: o.provider,
      network: o.network,
      networkId: o.networkId,
      wallet,
      settings: settings.ref,
    });
  const operator = as(o.operator);
  const seller = as(contributorWallet);
  const taker = as(buyerWallet);

  // 3. The operator opens a stream for the contributor.
  const start = await chainTime(o.provider);
  const end = start + o.durationMs;
  log(`Creating a ${Number(o.streamLovelace) / 1e6} ADA stream, ${Math.round(o.durationMs / 60000)} min long ...`);
  const created = await operator.createStream({
    unit: "lovelace",
    amount: o.streamLovelace,
    start,
    end,
    recovery: end + 60 * 60_000,
    recipient: contributor,
  });
  await submit("create", created.built, contributor);

  // 4. Partial claim, about a third of the way in.
  await waitUntil(o.provider, start + Math.floor(o.durationMs / 3));
  let stream = await seller.findStream(created.position);
  if (!stream) throw new Error("Stream not found after create");
  const partial = await seller.claim(stream, await chainTime(o.provider));
  if (partial.final) throw new Error("Expected a partial claim");
  log(`  claiming ${Number(partial.claimed.lovelace) / 1e6} ADA (partial)`);
  await submit("claim-partial", partial.built, contributor);

  // 5. List at roughly 90% of what is left, cancel, list again.
  stream = await seller.findStream(created.position);
  const remaining = stream!.locked.lovelace!;
  const ask = (remaining * 90n) / 100n;
  await submit("list", await seller.list({ position: created.position, askUnit: "lovelace", askAmount: ask }), contributor);
  let listing = await seller.listingFromTx(txs.list!);
  if (!listing) throw new Error("Listing not found");
  await submit("cancel", await seller.cancel(listing), contributor);
  await submit(
    "relist",
    await seller.list({ position: created.position, askUnit: "lovelace", askAmount: ask }),
    contributor,
  );
  listing = await taker.listingFromTx(txs.relist!);
  if (!listing) throw new Error("Relisted listing not found");

  // 6. The buyer takes it: seller and treasury paid in the same transaction.
  const bought = await taker.buy(listing, await chainTime(o.provider));
  log(`  buying for ${Number(ask) / 1e6} ADA, protocol fee ${Number(bought.fee) / 1e6} ADA`);
  await submit("buy", bought.built, buyer);

  // 6b. Payroll, partial sale and bids, while the first stream keeps vesting.
  let batch: string[] = [];
  let parts: string[] = [];
  let offerFee = 0n;
  let lastEnd = end;
  if (!o.coreOnly) {
    const each = o.batchLovelace ?? o.streamLovelace / 2n;
    const batchStart = await chainTime(o.provider);
    lastEnd = Math.max(end, batchStart + Math.floor(o.durationMs / 2));
    const schedule = { unit: "lovelace", amount: each, start: batchStart, end: lastEnd, recovery: lastEnd + 60 * 60_000 };
    log(`Opening two ${Number(each) / 1e6} ADA streams in one transaction ...`);
    const opened = await operator.createStreams([
      { ...schedule, recipient: contributor },
      { ...schedule, recipient: buyer },
    ]);
    await submit("batch-create", opened.built, buyer);
    batch = opened.positions;

    // The contributor splits their stream in two halves.
    const whole = await seller.findStream(batch[0]!);
    if (!whole) throw new Error("Batch stream not found");
    const halves = await seller.split(whole, each / 2n);
    await submit("split", halves.built, contributor);
    parts = halves.positions;

    // The buyer bids on the first half; the contributor accepts.
    const bid = o.offerLovelace ?? (each / 5n > 3_000_000n ? each / 5n : 3_000_000n);
    await submit("offer", await taker.makeOffer({ position: parts[0]!, offerUnit: "lovelace", offerAmount: bid }), buyer);
    const offer = await seller.offerFromTx(txs.offer!);
    if (!offer) throw new Error("Offer not found");
    const accepted = await seller.acceptOffer(offer, await chainTime(o.provider));
    offerFee = accepted.fee;
    log(`  accepting a ${Number(bid) / 1e6} ADA offer, protocol fee ${Number(offerFee) / 1e6} ADA`);
    await submit("offer-accept", accepted.built, buyer);

    // A second bid, on the other half, is withdrawn by the bidder.
    await submit(
      "offer-2",
      await taker.makeOffer({
        position: parts[1]!,
        offerUnit: "lovelace",
        offerAmount: bid,
        expiry: (await chainTime(o.provider)) + 24 * 60 * 60_000,
      }),
      buyer,
    );
    const second = await taker.offerFromTx(txs["offer-2"]!);
    if (!second) throw new Error("Second offer not found");
    await submit("offer-withdraw", await taker.withdrawOffer(second), buyer);
  }

  // 7. After the end date, the buyer claims the rest and burns the NFT.
  await waitUntil(o.provider, end + 1_000);
  stream = await taker.findStream(created.position);
  if (!stream) throw new Error("Stream not found before final claim");
  const final = await taker.claim(stream, await chainTime(o.provider));
  if (!final.final) throw new Error("Expected the final claim");
  log(`  claiming ${Number(final.claimed.lovelace) / 1e6} ADA (final, burns the Position NFT)`);
  await submit("claim-final", final.built, buyer);

  // 7b. Close the batch and split streams the same way.
  if (!o.coreOnly) {
    await waitUntil(o.provider, lastEnd + 1_000);
    for (const [step, who, address, position] of [
      ["claim-batch", taker, buyer, batch[1]!],
      ["claim-part-1", taker, buyer, parts[0]!],
      ["claim-part-2", seller, contributor, parts[1]!],
    ] as const) {
      const left = await who.findStream(position);
      if (!left) throw new Error(`Stream not found before ${step}`);
      const closing = await who.claim(left, await chainTime(o.provider));
      if (!closing.final) throw new Error(`Expected ${step} to be final`);
      await submit(step, closing.built, address);
    }
  }

  // 8. Optionally hand back what the two helper wallets still hold.
  if (o.returnFunds) {
    for (const [step, wallet] of [
      ["return-contributor", contributorWallet],
      ["return-buyer", buyerWallet],
    ] as const) {
      const built = await returnAll(o.provider, o.network, wallet, operatorAddress);
      // The output lands at the operator: wait for it there.
      if (built) await submit(step, built, operatorAddress);
    }
  }

  return {
    settings: deployment,
    leftur: operator,
    txs,
    treasury,
    contributor,
    buyer,
    fee: bought.fee,
    position: created.position,
    batch,
    parts,
    offerFee,
  };
}

/**
 * A transaction sending everything `wallet` holds to `to` (fee taken from it),
 * or null when the wallet is empty.
 */
export async function returnAll(
  provider: ChainProvider,
  network: NetworkInput,
  wallet: MeshWallet,
  to: string,
): Promise<BuiltTx | null> {
  const utxos = await provider.fetchAddressUTxOs(await wallet.getChangeAddress());
  if (utxos.length === 0) return null;
  const builder = new TxBuilder({ network, provider });
  return builder.build([], { payer: wallet, sendAllTo: to });
}

import {
  guard,
  mConStr0,
  mConStr1,
  mOutputReference,
  type NetworkInput,
  output,
  referenceInput,
  serializeData,
  spend,
  TxBuilder,
  TxBuildError,
  type TxPart,
  type TxWallet,
  validity,
} from "@meshsdk/core";

import {
  LANGUAGE_VERSION,
  type LefturContract,
  type LefturProvider,
  type Listing,
  listingDatumData,
  MIN_OUTPUT_LOVELACE,
  type Offer,
  paymentKeyHash,
} from "./leftur.js";
import { feeOf, requiredRemainder } from "./pricing.js";
import { chainTime } from "./settings.js";

// The attack lab: dry runs that show the deployed validators refusing invalid
// transactions. Each attack builds the transaction an attacker would send,
// against a real listing and the live Settings UTxO, and stops there: nothing
// is signed, nothing is submitted.
//
// Building is the test. Mesh's TxBuilder runs every Plutus script of the
// transaction locally before it returns (a UPLC machine over the real script
// bytes and the real UTxOs) and throws EVALUATION_FAILED when one fails. A
// node does the same in phase 2, so a transaction that fails here is one the
// chain would reject.
//
// The control is the honest buy of the same listing, built the same way. It
// must come back accepted: otherwise "refused" could just mean the builder is
// broken. Each buy attack is the control with exactly one change. The offer
// attacks have their own control, the honest acceptance of the same offer.
//
// Two kinds of target: an open listing (market and vault attacks) and an open
// offer (offer attacks). Where the attacker's wallet lacks something an honest
// transaction would need (the Position NFT an offer is for, or a listing whose
// seller is the treasury), that one input is simulated, the honest transaction
// is evaluated first as a cross-check, and the result's note says so. The
// scripts, the Settings UTxO and every other input are always the real ones.
//
// The deployed scripts are compiled without traces, so a failing validator
// reports its hash and the budget it spent, not which check failed. The rule
// named for each attack is the one change it makes to a transaction that is
// otherwise accepted, and the Aiken test that pins the same rule down.
//
// Browser-safe: no Node-only imports.

export type AttackId =
  | "control-buy"
  | "fee-short"
  | "fee-redirect"
  | "no-settings"
  | "seller-short"
  | "treasury-seller-skip-fee"
  | "cancel-foreign"
  | "claim-without-nft"
  | "control-accept"
  | "offer-fee-short"
  | "offer-nft-redirect"
  | "offer-withdraw-foreign";

export type AttackValidator = "leftur_market" | "leftur_vault" | "leftur_offer";

export type AttackSpec = {
  id: AttackId;
  /** The control must be accepted; every attack must be refused. */
  kind: "control" | "attack";
  title: string;
  /** What the attacker tries, in one sentence. */
  attempt: string;
  /** The rule that stops it. */
  rule: string;
  validator: AttackValidator;
  /** What the attack is aimed at: an open listing or an open offer. */
  target: "listing" | "offer";
  /** The Aiken unit test for the same rule, in `testFile`. */
  test: string;
  testFile: string;
};

const MARKET_AK = "on-chain/validators/leftur_market.ak";
const VAULT_AK = "on-chain/validators/leftur_vault.ak";
const OFFER_AK = "on-chain/validators/leftur_offer.ak";

export const ATTACKS: readonly AttackSpec[] = [
  {
    id: "control-buy",
    kind: "control",
    title: "Control: the honest buy",
    attempt:
      "Buy the listing as intended: the seller gets the ask minus the fee, the treasury gets the fee. If the seller is the treasury, it gets the whole ask in one output.",
    rule: "A buy that pays the seller and the treasury in full is accepted.",
    validator: "leftur_market",
    target: "listing",
    test: "market_buy_pays_seller_and_treasury",
    testFile: MARKET_AK,
  },
  {
    id: "fee-short",
    kind: "attack",
    title: "Short the fee by 1 lovelace",
    attempt: "Buy the listing, but pay the treasury one lovelace less than the protocol fee.",
    rule: "The treasury must receive at least ask × trade_fee_bps / 10,000, read from the Settings UTxO.",
    validator: "leftur_market",
    target: "listing",
    test: "market_buy_underpaying_fee_fails",
    testFile: MARKET_AK,
  },
  {
    id: "fee-redirect",
    kind: "attack",
    title: "Pay the fee to yourself",
    attempt: "Buy the listing, but send the protocol fee to the attacker's own address instead of the treasury.",
    rule: "Only outputs at the treasury address stored in the Settings UTxO count towards the fee.",
    validator: "leftur_market",
    target: "listing",
    test: "market_buy_paying_fee_to_wrong_address_fails",
    testFile: MARKET_AK,
  },
  {
    id: "no-settings",
    kind: "attack",
    title: "Leave the Settings UTxO out",
    attempt: "Buy the listing without the Settings reference input, so the validator has no fee rate or treasury to read.",
    rule: "A buy must reference the UTxO that holds the Settings NFT; without it the validator fails.",
    validator: "leftur_market",
    target: "listing",
    test: "market_buy_without_settings_reference_fails",
    testFile: MARKET_AK,
  },
  {
    id: "seller-short",
    kind: "attack",
    title: "Underpay the seller",
    attempt: "Buy the listing, but pay the seller one lovelace less than the ask minus the fee.",
    rule: "The seller must receive at least the ask minus the fee, in an output tagged with this listing.",
    validator: "leftur_market",
    target: "listing",
    test: "market_buy_underpaying_seller_fails",
    testFile: MARKET_AK,
  },
  {
    id: "treasury-seller-skip-fee",
    kind: "attack",
    title: "Treasury is the seller: pay the ask minus the fee",
    attempt:
      "Buy a listing whose seller is the treasury, paying that address only the ask minus the fee, as if the one payment could count as both the seller's share and the fee.",
    rule: "When the seller is the treasury, that address must receive the whole ask: the same outputs are not counted once as the seller's payment and again as the fee.",
    validator: "leftur_market",
    target: "listing",
    test: "market_buy_from_treasury_seller_skipping_fee_fails",
    testFile: MARKET_AK,
  },
  {
    id: "cancel-foreign",
    kind: "attack",
    title: "Cancel someone else's listing",
    attempt: "Cancel the listing and take its Position NFT, signing with the attacker's key instead of the seller's.",
    rule: "Cancel requires the signature of the seller's payment key.",
    validator: "leftur_market",
    target: "listing",
    test: "market_cancel_by_buyer_fails",
    testFile: MARKET_AK,
  },
  {
    id: "claim-without-nft",
    kind: "attack",
    title: "Claim without the Position NFT",
    attempt: "Claim the vested part of the listed stream from the vault without holding its Position NFT.",
    rule: "Before the end date a claim must spend an input that carries the stream's Position NFT.",
    validator: "leftur_vault",
    target: "listing",
    test: "vault_claim_without_position_nft_fails",
    testFile: VAULT_AK,
  },
  {
    id: "control-accept",
    kind: "control",
    title: "Control: the honest acceptance",
    attempt: "Accept the offer as intended: the bidder gets the Position NFT, the treasury gets the fee, the rest of the offer goes to the seller.",
    rule: "An acceptance that delivers the Position NFT to the bidder and pays the treasury its fee is accepted.",
    validator: "leftur_offer",
    target: "offer",
    test: "offer_accept_delivers_nft_and_fee",
    testFile: OFFER_AK,
  },
  {
    id: "offer-fee-short",
    kind: "attack",
    title: "Accept an offer and short the fee",
    attempt:
      "Accept the offer, but pay the treasury one lovelace less than the protocol fee (or nothing at all, when the fee is too small to be an output of its own).",
    rule: "The treasury must receive at least offer × trade_fee_bps / 10,000, in an output tagged with this offer.",
    validator: "leftur_offer",
    target: "offer",
    test: "offer_accept_underpaying_fee_fails",
    testFile: OFFER_AK,
  },
  {
    id: "offer-nft-redirect",
    kind: "attack",
    title: "Take the offer, keep the NFT",
    attempt: "Accept the offer and take its funds, but send the Position NFT to the attacker's own address instead of the bidder's.",
    rule: "The Position NFT named in the offer must arrive at the bidder's address, in an output tagged with this offer.",
    validator: "leftur_offer",
    target: "offer",
    test: "offer_accept_sending_the_nft_elsewhere_fails",
    testFile: OFFER_AK,
  },
  {
    id: "offer-withdraw-foreign",
    kind: "attack",
    title: "Withdraw someone else's offer",
    attempt: "Withdraw the offer and take the bidder's locked funds, signing with the attacker's key instead of the bidder's.",
    rule: "Withdraw requires the signature of the bidder's payment key.",
    validator: "leftur_offer",
    target: "offer",
    test: "offer_withdraw_by_seller_fails",
    testFile: OFFER_AK,
  },
];

export function attackSpec(id: AttackId): AttackSpec {
  const spec = ATTACKS.find((a) => a.id === id);
  if (!spec) throw new Error(`Unknown attack "${id}"`);
  return spec;
}

export type AttackResult =
  | {
      /** A validator ran and failed: the chain would reject this transaction. */
      status: "refused";
      /** The script that failed, e.g. the market's hash. */
      scriptHash: string;
      /** Which of Leftur's scripts that hash is, when it is one of them. */
      script: AttackValidator | "unknown";
      /** The redeemer that failed, e.g. "SPEND 0". */
      redeemer: string;
      /** The evaluator's message. */
      message: string;
      /** Trace output, empty for scripts compiled without traces. */
      logs: string[];
      /** What the script spent before it failed. */
      budget?: { mem: number; steps: number };
      note?: string;
    }
  | {
      /**
       * Every script passed and the transaction was built (never signed or
       * submitted). Expected of the control; of an attack it is a real bug.
       */
      status: "accepted";
      /** Hash of the unsigned transaction. */
      txHash: string;
      /** The network fee it would pay, in lovelace. */
      networkFee: bigint;
      note?: string;
    }
  | {
      /** No script verdict: the transaction could not be built for another reason. */
      status: "inconclusive";
      /** The builder's error code, or a code of this module (in lower case). */
      code: string;
      reason: string;
      /** The wallet lacks funds or collateral: fund it and run again. */
      needsFunds: boolean;
    };

export type AttackContext = {
  leftur: LefturContract;
  provider: LefturProvider;
  network: NetworkInput;
  /** The attacker's wallet. It only reads its UTxOs: nothing is signed. */
  wallet: TxWallet;
};

const BUY = mConStr0([]);
const CANCEL = mConStr1([]);
const CLAIM = mConStr0([]);
const ACCEPT = mConStr0([]);
const WITHDRAW = mConStr1([]);

const ada = (lovelace: bigint) => `${(Number(lovelace) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })} ADA`;

const inconclusive = (code: string, reason: string, needsFunds = false): AttackResult => ({
  status: "inconclusive",
  code,
  reason,
  needsFunds,
});

/** A fake transaction id for simulated inputs (cross-checks only; such a UTxO does not exist). */
const SIMULATED_TX = "5151".repeat(16);

/** What the attacks are aimed at. Listing attacks need `listing`, offer attacks `offer`. */
export type AttackTarget = { listing?: Listing; offer?: Offer };

type Payer = Awaited<ReturnType<TxBuilder["readPayer"]>>;

/**
 * Attempt one attack (or a control) against the target. Never signs, never
 * submits, never throws for a build failure: the outcome is the result. An
 * attack whose kind of target is missing comes back inconclusive.
 */
export async function runAttack(id: AttackId, ctx: AttackContext, target: AttackTarget): Promise<AttackResult> {
  const spec = attackSpec(id);
  try {
    if (spec.target === "offer") {
      if (!target.offer) {
        return inconclusive(
          "no_open_offer",
          "There is no open offer to attack right now, so no validator ran. Make an offer on a stream from its page, then run this again.",
        );
      }
      return await attemptOffer(id, ctx, target.offer);
    }
    if (!target.listing) {
      return inconclusive(
        "no_open_listing",
        "There is no open listing to attack right now, so no validator ran. List a stream's Position NFT, then run this again.",
      );
    }
    return await attempt(id, ctx, target.listing);
  } catch (e) {
    return classify(e, ctx.leftur);
  }
}

const EMPTY_WALLET =
  "This wallet is empty. A transaction needs funds and a collateral UTxO to be built, so no validator ran. Fund this wallet from the faucet and run it again.";

async function attempt(id: AttackId, ctx: AttackContext, listing: Listing): Promise<AttackResult> {
  const { leftur, provider, wallet } = ctx;
  const builder = new TxBuilder({ network: ctx.network, provider });
  const payer = await builder.readPayer(wallet);
  const me = payer.changeAddress;
  if (payer.utxos.length === 0) return inconclusive("INSUFFICIENT_FUNDS", EMPTY_WALLET, true);
  const d = listing.datum;
  const market = { code: leftur.scripts.market.code, version: LANGUAGE_VERSION };
  const built = async (parts: TxPart[], note?: string): Promise<AttackResult> => {
    const tx = await builder.build(parts, { payer });
    return { status: "accepted", txHash: tx.txHash, networkFee: tx.fee, note };
  };

  if (id === "cancel-foreign") {
    if (samePaymentKey(me, d.seller)) {
      return inconclusive(
        "own_listing",
        "This wallet is the seller of the listing, and a seller may cancel their own listing. Pick a listing from someone else, or connect another wallet.",
      );
    }
    // LefturContract.cancel with one change: the required signer is the
    // attacker, not the seller.
    return built([
      spend.plutus({ utxo: listing.utxo, script: market, redeemer: { data: CANCEL }, label: "listing" }),
      guard.pubKey({ address: me }),
      output({ address: me, value: { [listing.unit]: 1n }, label: "position" }),
    ]);
  }

  const now = await chainTime(provider);

  if (id === "claim-without-nft") return claimWithoutNft(ctx, builder, payer, listing, now);

  // ---- buys: LefturContract.buy, with one change per attack ----------------
  const { utxo: settingsUtxo, params } = await leftur.fetchParams();
  if (params.paused) {
    return inconclusive("paused", "The protocol is paused, so every buy is refused, the honest one included. Nothing can be told apart until it is unpaused.");
  }
  const until = d.expiry !== null ? Math.min(d.expiry - 1_000, now + 10 * 60_000) : null;
  if (until !== null && until <= now) {
    return inconclusive("expired", "This listing has expired, so every buy of it is refused, the honest one included. Pick another listing.");
  }
  const fee = feeOf(d.askAmount, params.tradeFeeBps);
  const lovelaceAsk = d.askUnit === "lovelace";
  /** What the SDK pays for `amount`: never less ada than an output needs. */
  const honest = (amount: bigint): Record<string, bigint> =>
    lovelaceAsk ? { lovelace: amount > MIN_OUTPUT_LOVELACE ? amount : MIN_OUTPUT_LOVELACE } : { [d.askUnit]: amount };
  /** Exactly `amount`, with no top-up: what an underpayment has to be. */
  const exact = (amount: bigint): Record<string, bigint> => (lovelaceAsk ? { lovelace: amount } : { [d.askUnit]: amount });
  /** An ada amount this small would be topped up to the ledger minimum, hiding an underpayment. */
  const tooSmall = (amount: bigint) => lovelaceAsk && amount <= MIN_OUTPUT_LOVELACE;

  // A seller who is the treasury is owed the whole ask at one address, and
  // the honest buy pays it in one output (as LefturContract.buy does).
  const sellerIsTreasury = d.seller === params.treasury;

  if (id === "treasury-seller-skip-fee") {
    if (fee === 0n) {
      return inconclusive("no_fee", "The ask of this listing is so small that the protocol fee rounds down to zero: there is no fee to skip. Pick a larger listing.");
    }
    if (tooSmall(d.askAmount - fee)) {
      return inconclusive("ask_below_min_output", "The ask of this listing is below the ada the ledger requires in any output, so the treasury cannot be underpaid. Pick a larger listing.");
    }
    // The rule only applies to a listing sold by the treasury. On any other
    // listing it is tried on a simulated one: this listing's UTxO as it is,
    // except that its datum names the treasury as the seller.
    const target = sellerIsTreasury
      ? listing.utxo
      : {
          txHash: SIMULATED_TX,
          outputIndex: 0,
          address: listing.utxo.output.address,
          value: Object.fromEntries(listing.utxo.output.amount.map((a) => [a.unit, BigInt(a.quantity)])),
          datum: {
            type: "inline" as const,
            data: { type: "CBOR" as const, content: serializeData(listingDatumData({ ...d, seller: params.treasury })) },
          },
        };
    const tag = sellerIsTreasury
      ? mOutputReference(listing.utxo.input.txHash, listing.utxo.input.outputIndex)
      : mOutputReference(SIMULATED_TX, 0);
    const buy = (paid: Record<string, bigint>): TxPart[] => [
      spend.plutus({ utxo: target, script: market, redeemer: { data: BUY }, label: "listing" }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      output({ address: params.treasury, value: paid, datum: { type: "inline", data: tag }, label: "seller" }),
      output({ address: me, value: { [listing.unit]: 1n }, label: "position" }),
      validity(until !== null ? { from: now, until } : { from: now }),
    ];
    // Cross-check first: the same buy paying the whole ask has to pass.
    try {
      await builder.build(buy(honest(d.askAmount)), { payer });
    } catch (e) {
      const why = classify(e, leftur);
      if (why.status === "inconclusive") return why;
      return inconclusive(
        "cross_check_failed",
        "The same buy is refused even when the treasury is paid the whole ask, so this run cannot show that the missing fee is what stops it.",
      );
    }
    const result = await builder
      .build(buy(exact(d.askAmount - fee)), { payer })
      .then((tx): AttackResult => ({ status: "accepted", txHash: tx.txHash, networkFee: tx.fee }))
      .catch((e) => classify(e, leftur));
    if (result.status !== "inconclusive") {
      result.note = sellerIsTreasury
        ? "Cross-check: the same buy passes when the treasury is paid the whole ask. The fee is the only thing missing."
        : "The seller of this listing is not the treasury, so the rule was tried on a simulated listing: this listing's UTxO with the treasury named as its seller, against the real market script and the real Settings UTxO. Cross-check: the same buy passes when the treasury is paid the whole ask.";
    }
    return result;
  }

  const tag = mOutputReference(listing.utxo.input.txHash, listing.utxo.input.outputIndex);
  let sellerValue = sellerIsTreasury ? honest(d.askAmount) : honest(d.askAmount - fee);
  let feeValue: Record<string, bigint> | null = !sellerIsTreasury && fee > 0n ? honest(fee) : null;
  let feeTo = params.treasury;
  let withSettings = true;
  let note: string | undefined;
  const splitNote =
    "The seller of this listing is the treasury, which is owed the whole ask at one address. This attack pays it in two outputs there, the seller's share and the fee, so that one change can be made to the fee.";

  if (id === "fee-short" || id === "fee-redirect") {
    if (fee === 0n) {
      return inconclusive("no_fee", "The ask of this listing is so small that the protocol fee rounds down to zero: there is no fee to dodge. Pick a larger listing.");
    }
    if (sellerIsTreasury) {
      if (tooSmall(d.askAmount - fee)) {
        return inconclusive("ask_below_min_output", "The ask of this listing is below the ada the ledger requires in any output, so the treasury cannot be underpaid. Pick a larger listing.");
      }
      sellerValue = exact(d.askAmount - fee);
      note = splitNote;
    }
  }
  if (id === "fee-short") {
    if (tooSmall(fee)) {
      return inconclusive(
        "fee_below_min_output",
        `The fee on this listing is ${ada(fee)}, less than the ada the ledger requires in any output (about 1.2 ADA). A treasury output that small cannot exist, so an honest buyer already overpays and there is no underpayment for the validator to refuse. Pick a listing that asks 300 ADA or more.`,
      );
    }
    feeValue = exact(fee - 1n);
  } else if (id === "fee-redirect") {
    if (me === params.treasury) {
      return inconclusive("own_treasury", "This wallet is the treasury: paying the fee to it is paying the treasury. Connect another wallet.");
    }
    feeValue = honest(fee);
    feeTo = me;
  } else if (id === "seller-short") {
    const owed = sellerIsTreasury ? d.askAmount : d.askAmount - fee;
    if (tooSmall(owed)) {
      return inconclusive("ask_below_min_output", "The ask of this listing is below the ada the ledger requires in any output, so the seller cannot be underpaid. Pick a larger listing.");
    }
    sellerValue = exact(owed - 1n);
    if (sellerIsTreasury) note = "The seller of this listing is the treasury, which is owed the whole ask. This attack pays it one lovelace less.";
  } else if (id === "no-settings") {
    withSettings = false;
  }

  const parts: TxPart[] = [
    spend.plutus({ utxo: listing.utxo, script: market, redeemer: { data: BUY }, label: "listing" }),
    output({ address: d.seller, value: sellerValue, datum: { type: "inline", data: tag }, label: "seller" }),
    output({ address: me, value: { [listing.unit]: 1n }, label: "position" }),
    validity(until !== null ? { from: now, until } : { from: now }),
  ];
  if (withSettings) parts.push(referenceInput({ utxo: settingsUtxo, label: "settings" }));
  if (feeValue) {
    parts.push(output({ address: feeTo, value: feeValue, datum: { type: "inline", data: tag }, label: "fee" }));
  }
  return built(parts, note);
}

/**
 * The offer attacks: LefturContract.acceptOffer and withdrawOffer, with one
 * change each.
 *
 * Accepting needs a wallet input that carries the Position NFT the offer is
 * for. An attacker's wallet usually does not hold it, so the acceptances are
 * then built with a made-up wallet input carrying that NFT. The offer UTxO,
 * the offer script and the Settings UTxO stay the real ones, and the offer
 * validator never looks at where the NFT came from, only at where it goes.
 * Each accept attack first evaluates the honest acceptance the same way: only
 * if that passes is a refusal blamed on the one change.
 */
async function attemptOffer(id: AttackId, ctx: AttackContext, offer: Offer): Promise<AttackResult> {
  const { leftur, provider, wallet } = ctx;
  const builder = new TxBuilder({ network: ctx.network, provider });
  const payer = await builder.readPayer(wallet);
  const me = payer.changeAddress;
  if (payer.utxos.length === 0) return inconclusive("INSUFFICIENT_FUNDS", EMPTY_WALLET, true);
  const d = offer.datum;
  const script = { code: leftur.scripts.offer.code, version: LANGUAGE_VERSION };

  if (id === "offer-withdraw-foreign") {
    if (samePaymentKey(me, d.bidder)) {
      return inconclusive(
        "own_offer",
        "This wallet made the offer, and a bidder may withdraw their own offer. Pick an offer from someone else, or connect another wallet.",
      );
    }
    // LefturContract.withdrawOffer with one change: the required signer is
    // the attacker, not the bidder. The offer's funds would go to the attacker.
    const tx = await builder.build(
      [
        spend.plutus({ utxo: offer.utxo, script, redeemer: { data: WITHDRAW }, label: "offer" }),
        guard.pubKey({ address: me }),
      ],
      { payer },
    );
    return { status: "accepted", txHash: tx.txHash, networkFee: tx.fee };
  }

  const now = await chainTime(provider);
  const { utxo: settingsUtxo, params } = await leftur.fetchParams();
  if (params.paused) {
    return inconclusive("paused", "The protocol is paused, so every acceptance is refused, the honest one included. Nothing can be told apart until it is unpaused.");
  }
  const until = d.expiry !== null ? Math.min(d.expiry - 1_000, now + 10 * 60_000) : null;
  if (until !== null && until <= now) {
    return inconclusive("expired", "This offer has expired, so every acceptance of it is refused, the honest one included. Pick another offer.");
  }
  const fee = feeOf(d.offerAmount, params.tradeFeeBps);
  const tag = mOutputReference(offer.utxo.input.txHash, offer.utxo.input.outputIndex);
  const lovelaceOffer = d.offerUnit === "lovelace";
  const honest = (amount: bigint): Record<string, bigint> =>
    lovelaceOffer ? { lovelace: amount > MIN_OUTPUT_LOVELACE ? amount : MIN_OUTPUT_LOVELACE } : { [d.offerUnit]: amount };

  // The input that carries the Position NFT: the wallet's own, or a made-up one.
  const real = payer.utxos.find((u) => (u.value[offer.unit] ?? 0n) > 0n);
  const simulated = { txHash: SIMULATED_TX, outputIndex: 1, address: me, value: { lovelace: 2_000_000n, [offer.unit]: 1n } };
  const position = real ?? simulated;
  const from = real ? payer : { changeAddress: me, utxos: [...payer.utxos, simulated] };
  const how = real
    ? "This wallet holds the Position NFT the offer is for, so every input is a real UTxO."
    : "This wallet does not hold the Position NFT the offer is for, so the transaction was built with a simulated wallet input carrying it. The offer UTxO, the offer script and the Settings UTxO are the real ones.";

  /** LefturContract.acceptOffer, with the NFT going to `nftTo` and `feeValue` (if any) to the treasury. */
  const accept = (nftTo: string, feeValue: Record<string, bigint> | null): TxPart[] => {
    const parts: TxPart[] = [
      spend.plutus({ utxo: offer.utxo, script, redeemer: { data: ACCEPT }, label: "offer" }),
      spend.pubKey({ utxo: position, label: "position" }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      output({ address: nftTo, value: { [offer.unit]: 1n }, datum: { type: "inline", data: tag }, label: "bidder" }),
      validity(until !== null ? { from: now, until } : { from: now }),
    ];
    if (feeValue) {
      parts.push(output({ address: params.treasury, value: feeValue, datum: { type: "inline", data: tag }, label: "fee" }));
    }
    return parts;
  };
  const honestParts = accept(d.bidder, fee > 0n ? honest(fee) : null);

  if (id === "control-accept") {
    const tx = await builder.build(honestParts, { payer: from });
    return { status: "accepted", txHash: tx.txHash, networkFee: tx.fee, note: how };
  }

  let attack: TxPart[];
  let variant = "";
  if (id === "offer-fee-short") {
    if (fee === 0n) {
      return inconclusive("no_fee", "This offer is so small that the protocol fee rounds down to zero: there is no fee to dodge. Pick a larger offer.");
    }
    if (d.bidder === params.treasury) {
      return inconclusive("bidder_is_treasury", "The treasury made this offer, so the ada that travels with the Position NFT to it also counts towards the fee. Pick another offer.");
    }
    if (lovelaceOffer && fee <= MIN_OUTPUT_LOVELACE) {
      // An output of fee - 1 lovelace would be below the ledger minimum, so
      // the only way to pay less than the fee is not to pay it.
      attack = accept(d.bidder, null);
      variant = `The fee on this offer is ${ada(fee)}, less than the ada the ledger requires in any output, so it cannot be shorted by one lovelace. The fee output was left out instead. `;
    } else {
      attack = accept(d.bidder, lovelaceOffer ? { lovelace: fee - 1n } : { [d.offerUnit]: fee - 1n });
    }
  } else if (id === "offer-nft-redirect") {
    if (me === d.bidder) {
      return inconclusive("own_offer", "This wallet made the offer: sending the Position NFT to it is delivering it to the bidder. Pick an offer from someone else, or connect another wallet.");
    }
    attack = accept(me, fee > 0n ? honest(fee) : null);
  } else {
    return inconclusive("error", `"${id}" is not an offer attack.`);
  }

  // Cross-check first: the honest acceptance, built the same way, has to pass.
  try {
    await builder.build(honestParts, { payer: from });
  } catch (e) {
    const why = classify(e, leftur);
    if (why.status === "inconclusive") return why;
    return inconclusive(
      "cross_check_failed",
      "The honest acceptance of this offer is refused too, so this run cannot show that the one change is what stops the attack.",
    );
  }
  const result = await builder
    .build(attack, { payer: from })
    .then((tx): AttackResult => ({ status: "accepted", txHash: tx.txHash, networkFee: tx.fee }))
    .catch((e) => classify(e, leftur));
  if (result.status !== "inconclusive") {
    result.note = `${variant}Cross-check: the honest acceptance of the same offer, built the same way, passes. ${how}`;
  }
  return result;
}

/**
 * LefturContract.claim for the listed stream, minus the one thing the attacker
 * lacks: an input carrying the Position NFT (it sits in the market).
 *
 * There is no honest control for a claim (it needs the NFT), so the attack is
 * cross-checked: the same transaction is evaluated once more with a made-up
 * wallet input that carries the NFT. Only if that one passes is the refusal
 * blamed on the missing NFT.
 */
async function claimWithoutNft(
  ctx: AttackContext,
  builder: TxBuilder,
  payer: Payer,
  listing: Listing,
  now: number,
): Promise<AttackResult> {
  const { leftur } = ctx;
  const stream = listing.stream;
  if (!stream) {
    return inconclusive("no_stream", "The vault UTxO of this listing's stream was not found. Pick another listing.");
  }
  if (payer.utxos.some((u) => (u.value[stream.unit] ?? 0n) > 0n)) {
    return inconclusive("holds_nft", "This wallet holds the stream's Position NFT, so it may claim. Connect another wallet.");
  }
  const d = stream.datum;
  if (now >= d.end) {
    return inconclusive(
      "fully_vested",
      "This stream has fully vested. The final claim burns the Position NFT, and the ledger itself stops anyone from burning a token they do not hold, before the validator runs. Pick a stream that is still vesting.",
    );
  }
  const me = payer.changeAddress;
  const continuation: Record<string, bigint> = {};
  for (const a of d.bundle) {
    const keep = requiredRemainder(a.total, d.start, d.end, now);
    if (a.unit === "lovelace") continuation.lovelace = keep > MIN_OUTPUT_LOVELACE ? keep : MIN_OUTPUT_LOVELACE;
    else continuation[a.unit] = keep;
  }
  const claim: TxPart[] = [
    spend.plutus({
      utxo: stream.utxo,
      script: { code: leftur.scripts.vault.code, version: LANGUAGE_VERSION },
      redeemer: { data: CLAIM },
      label: "vault",
    }),
    validity({ from: now }),
    output({
      address: stream.utxo.output.address,
      value: continuation,
      datum: { type: "inline", data: { type: "CBOR", content: stream.utxo.output.plutusData! } },
      label: "continuation",
    }),
  ];

  // Cross-check first: the same claim, plus a simulated input with the NFT.
  const simulated = {
    txHash: SIMULATED_TX,
    outputIndex: 0,
    address: me,
    value: { lovelace: 2_000_000n, [stream.unit]: 1n },
  };
  try {
    await builder.build(
      [
        ...claim,
        spend.pubKey({ utxo: simulated, label: "position" }),
        output({ address: me, value: { [stream.unit]: 1n }, label: "position-back" }),
      ],
      { payer: { changeAddress: me, utxos: [...payer.utxos, simulated] } },
    );
  } catch (e) {
    const why = classify(e, leftur);
    if (why.status === "inconclusive") return why;
    return inconclusive(
      "cross_check_failed",
      "The same claim is refused even when a simulated input carries the Position NFT, so this run cannot show that the missing NFT is what stops it.",
    );
  }

  const result = await builder
    .build(claim, { payer })
    .then((tx): AttackResult => ({ status: "accepted", txHash: tx.txHash, networkFee: tx.fee }))
    .catch((e) => classify(e, leftur));
  if (result.status === "refused") {
    result.note =
      "Cross-check: the same claim passes the vault when a simulated wallet input carries the Position NFT. The NFT is the only thing missing.";
  }
  return result;
}

function samePaymentKey(a: string, b: string): boolean {
  try {
    return paymentKeyHash(a) === paymentKeyHash(b);
  } catch {
    return false;
  }
}

/** Turn what `TxBuilder.build` threw into a result. Only EVALUATION_FAILED is a refusal. */
function classify(e: unknown, leftur: LefturContract): AttackResult {
  if (TxBuildError.is(e, "EVALUATION_FAILED")) {
    const failures = e.details?.failures ?? [];
    const f = failures[0];
    if (f) {
      const scriptHash = /script:\s*([0-9a-f]{56})/i.exec(f.message)?.[1]?.toLowerCase() ?? "";
      return {
        status: "refused",
        scriptHash,
        script:
          scriptHash === leftur.scripts.market.hash
            ? "leftur_market"
            : scriptHash === leftur.scripts.vault.hash
              ? "leftur_vault"
              : scriptHash === leftur.scripts.offer.hash
                ? "leftur_offer"
                : "unknown",
        redeemer: `${f.tag} ${f.index}`,
        message: f.message,
        logs: f.logs ?? [],
        budget: f.budget ? { mem: Number(f.budget.mem), steps: Number(f.budget.steps) } : undefined,
      };
    }
    // The evaluator itself failed (no script verdict): not a refusal.
    return inconclusive("EVALUATION_FAILED", `The evaluator failed without a script verdict: ${messageOf(e)}`);
  }
  if (TxBuildError.is(e, "INSUFFICIENT_FUNDS")) {
    const det = e.details;
    if (det.unit !== "lovelace") {
      return inconclusive(
        e.code,
        `This wallet does not hold enough of an asset the transaction needs (${det.unit.slice(0, 12)}…), so it cannot be built and no validator ran. Pick a target priced in ADA.`,
        true,
      );
    }
    return inconclusive(
      e.code,
      `This wallet cannot pay for the transaction: it needs about ${ada(det.required)} and ${ada(det.available)} is available. It cannot be built, so no validator ran. Fund this wallet from the faucet and run it again.`,
      true,
    );
  }
  if (TxBuildError.is(e, "INSUFFICIENT_COLLATERAL")) {
    return inconclusive(
      e.code,
      "This wallet has no UTxO that can be put up as collateral (about 5 ADA, ada only), which every script transaction needs. Fund this wallet from the faucet and run it again.",
      true,
    );
  }
  if (TxBuildError.is(e, "UTXO_NOT_FOUND")) {
    return inconclusive(e.code, "A UTxO this transaction spends is gone: the listing or offer was probably just taken or withdrawn. Refresh and pick another.");
  }
  if (TxBuildError.is(e, "OUTPUT_BELOW_MIN_COIN")) {
    return inconclusive(
      e.code,
      `The ledger's minimum-ada rule stops this transaction before any validator runs (${messageOf(e)}). Pick a larger target.`,
    );
  }
  if (TxBuildError.is(e)) return inconclusive(e.code, `The transaction could not be built, so no validator ran: ${messageOf(e)}`);
  return inconclusive("error", `The dry run failed before any validator ran: ${messageOf(e)}`);
}

function messageOf(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.length > 400 ? `${m.slice(0, 400)}…` : m;
}

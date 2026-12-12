//// Leftur offers: a bidder locks funds for a Position NFT; the NFT's holder
//// accepts in one atomic transaction. The trade fee and the treasury come
//// from the contracts-library Settings UTxO, as in the market.

use aiken/fuzz
use aiken/interval
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use leftur/offer as offer_logic
use leftur/protocol
use leftur/test_kit as k
use leftur/types.{Accept, LefturParams, OfferAction, OfferDatum, Withdraw}

validator offer(settings_policy: PolicyId, settings_token_name: AssetName) {
  spend(
    datum: Option<OfferDatum>,
    redeemer: OfferAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum
    when redeemer is {
      Accept -> {
        let params = protocol.read(tx, settings_policy, settings_token_name)
        offer_logic.validate_accept(params, datum, own_ref, tx)
      }
      Withdraw -> offer_logic.validate_withdraw(datum, tx)
    }
  }

  else(_) {
    fail
  }
}

// =============================================================================
// Tests
// =============================================================================

const offer_ref = k.ref(30)

const other_offer_ref = k.ref(31)

/// 0.5% of 900 ADA.
const fee = 4_500_000

/// The Position NFT delivered to `to`, tagged with the offer it settles.
fn deliver(to, tag: OutputReference) -> Output {
  k.output(to, assets.from_lovelace(2_000_000) |> assets.merge(k.nft()), InlineDatum(tag))
}

fn fee_out(to, lovelace: Int, tag: OutputReference) -> Output {
  k.output(to, assets.from_lovelace(lovelace), InlineDatum(tag))
}

/// The seller's wallet input, carrying the Position NFT.
fn seller_in() -> Input {
  k.wallet_input(k.ref(1), k.seller(), assets.from_lovelace(5_000_000) |> assets.merge(k.nft()))
}

fn accept_tx(outputs: List<Output>, paused: Bool) -> Transaction {
  Transaction {
    ..k.tx(),
    inputs: [k.offer_input(offer_ref, k.offer(None)), seller_in()],
    reference_inputs: [k.settings_input(k.params(paused))],
    outputs: [
      // The seller's proceeds: the offer minus the fee.
      k.output(k.seller(), assets.from_lovelace(k.bid - fee), NoDatum),
      ..outputs
    ],
  }
}

fn good_accept_tx() -> Transaction {
  accept_tx([deliver(k.bidder(), offer_ref), fee_out(k.treasury(), fee, offer_ref)], False)
}

fn run_accept(d: OfferDatum, r: OutputReference, t: Transaction) -> Bool {
  offer.spend(k.settings_policy, k.settings_name, Some(d), Accept, r, t)
}

fn run_withdraw(signers: List<ByteArray>) -> Bool {
  offer.spend(
    k.settings_policy,
    k.settings_name,
    Some(k.offer(None)),
    Withdraw,
    offer_ref,
    Transaction {
      ..k.tx(),
      inputs: [k.offer_input(offer_ref, k.offer(None))],
      extra_signatories: signers,
    },
  )
}

test offer_accept_delivers_nft_and_fee() {
  run_accept(k.offer(None), offer_ref, good_accept_tx())
}

test offer_accept_while_paused_fails() fail {
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx([deliver(k.bidder(), offer_ref), fee_out(k.treasury(), fee, offer_ref)], True),
  )
}

// Security: taking the bidder's funds without handing over the NFT.
test offer_accept_without_delivering_the_nft_fails() fail {
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx([fee_out(k.treasury(), fee, offer_ref)], False),
  )
}

test offer_accept_sending_the_nft_elsewhere_fails() fail {
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx([deliver(k.seller(), offer_ref), fee_out(k.treasury(), fee, offer_ref)], False),
  )
}

// Security: a different Position NFT is not what the bidder asked for.
test offer_accept_delivering_another_position_fails() fail {
  let other =
    k.output(
      k.bidder(),
      assets.from_lovelace(2_000_000) |> assets.add(k.vault_hash, "another position", 1),
      InlineDatum(offer_ref),
    )
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx([other, fee_out(k.treasury(), fee, offer_ref)], False),
  )
}

// Security: a look-alike token under another policy.
test offer_accept_delivering_a_counterfeit_nft_fails() fail {
  let fake =
    k.output(
      k.bidder(),
      assets.from_lovelace(2_000_000) |> assets.add(k.market_hash, k.position(), 1),
      InlineDatum(offer_ref),
    )
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx([fake, fee_out(k.treasury(), fee, offer_ref)], False),
  )
}

// Security: fee bypass.
test offer_accept_underpaying_fee_fails() fail {
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx([deliver(k.bidder(), offer_ref), fee_out(k.treasury(), fee - 1, offer_ref)], False),
  )
}

test offer_accept_paying_fee_to_the_seller_fails() fail {
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx([deliver(k.bidder(), offer_ref), fee_out(k.seller(), fee, offer_ref)], False),
  )
}

// Security: double satisfaction. One NFT and one fee, tagged for another
// offer, cannot settle this one.
test offer_one_nft_cannot_settle_two_offers() fail {
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx(
      [deliver(k.bidder(), other_offer_ref), fee_out(k.treasury(), fee, other_offer_ref)],
      False,
    ),
  )
}

test offer_accept_with_untagged_nft_fails() fail {
  let untagged =
    k.output(k.bidder(), assets.from_lovelace(2_000_000) |> assets.merge(k.nft()), NoDatum)
  run_accept(
    k.offer(None),
    offer_ref,
    accept_tx([untagged, fee_out(k.treasury(), fee, offer_ref)], False),
  )
}

test offer_accept_with_counterfeit_zero_fee_settings_fails() fail {
  let fake =
    k.settings_input_with(
      k.fake_settings_policy,
      LefturParams { ..k.params(False), trade_fee_bps: 0 },
    )
  run_accept(
    k.offer(None),
    offer_ref,
    Transaction {
      ..accept_tx([deliver(k.bidder(), offer_ref)], False),
      reference_inputs: [fake],
    },
  )
}

test offer_accept_before_expiry() {
  run_accept(
    k.offer(Some(5_000_000)),
    offer_ref,
    k.with_range(good_accept_tx(), interval.between(4_000_000, 4_999_999)),
  )
}

test offer_accept_after_expiry_fails() fail {
  run_accept(
    k.offer(Some(5_000_000)),
    offer_ref,
    k.with_range(good_accept_tx(), interval.between(4_000_000, 5_000_000)),
  )
}

// An open-ended validity range could land after the deadline.
test offer_accept_with_unbounded_range_on_expiring_offer_fails() fail {
  run_accept(
    k.offer(Some(5_000_000)),
    offer_ref,
    k.with_range(good_accept_tx(), interval.after(4_000_000)),
  )
}

test offer_with_zero_amount_cannot_be_accepted() fail {
  run_accept(
    OfferDatum { ..k.offer(None), offer_amount: 0 },
    offer_ref,
    accept_tx([deliver(k.bidder(), offer_ref)], False),
  )
}

test offer_withdraw_by_bidder() {
  run_withdraw([k.bidder_key])
}

// Security: theft of an open offer.
test offer_withdraw_without_signature_fails() fail {
  run_withdraw([])
}

test offer_withdraw_by_seller_fails() fail {
  run_withdraw([k.seller_key])
}

fn offer_fee_case(amount: Int, fee_delta: Int) -> Bool {
  let owed = amount * 50 / 10_000
  run_accept(
    OfferDatum { ..k.offer(None), offer_amount: amount },
    offer_ref,
    accept_tx(
      [deliver(k.bidder(), offer_ref), fee_out(k.treasury(), owed + fee_delta, offer_ref)],
      False,
    ),
  )
}

/// Property: paying exactly floor(offer * 50 / 10_000) is accepted for any offer...
test prop_offer_fee_exact_is_accepted(
  amount via fuzz.int_between(2_000_000, 1_000_000_000_000),
) {
  offer_fee_case(amount, 0)
}

/// ...and one lovelace less is always rejected.
test prop_offer_fee_short_is_rejected(
  amount via fuzz.int_between(2_000_000, 1_000_000_000_000),
) fail {
  offer_fee_case(amount, -1)
}

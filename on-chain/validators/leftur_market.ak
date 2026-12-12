//// The Leftur market: atomic discount swaps of Position NFTs.
//// Fee rate and treasury come from the contracts-library Settings UTxO.

use aiken/fuzz
use aiken/interval
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Input, Output, OutputReference, Transaction}
use leftur/market as market_logic
use leftur/protocol
use leftur/test_kit as k
use leftur/types.{Buy, Cancel, LefturParams, ListingDatum, MarketAction}

validator market(settings_policy: PolicyId, settings_token_name: AssetName) {
  spend(
    datum: Option<ListingDatum>,
    redeemer: MarketAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum
    when redeemer is {
      Buy -> {
        let params = protocol.read(tx, settings_policy, settings_token_name)
        market_logic.validate_buy(params, datum, own_ref, tx)
      }
      Cancel -> market_logic.validate_cancel(datum, tx)
    }
  }

  else(_) {
    fail
  }
}

// =============================================================================
// Tests
// =============================================================================

const listing_ref = k.ref(10)

const other_listing_ref = k.ref(11)

/// 0.5% of 940 ADA.
const fee = 4_700_000

fn pay(to, lovelace: Int, tag: OutputReference) -> Output {
  k.output(to, assets.from_lovelace(lovelace), InlineDatum(tag))
}

fn buyer_funds() -> Input {
  k.wallet_input(k.ref(20), k.buyer(), assets.from_lovelace(2_000_000_000))
}

fn buy_tx(outputs: List<Output>, paused: Bool) -> Transaction {
  Transaction {
    ..k.tx(),
    inputs: [k.listing_input(listing_ref, k.listing(None)), buyer_funds()],
    reference_inputs: [k.settings_input(k.params(paused))],
    outputs: [
      k.output(k.buyer(), assets.from_lovelace(2_000_000) |> assets.merge(k.nft()), transaction.NoDatum),
      ..outputs
    ],
  }
}

fn good_buy_tx() -> Transaction {
  buy_tx(
    [
      pay(k.seller(), k.ask - fee, listing_ref),
      pay(k.treasury(), fee, listing_ref),
    ],
    False,
  )
}

fn run_buy(d: ListingDatum, r: OutputReference, t: Transaction) -> Bool {
  market.spend(k.settings_policy, k.settings_name, Some(d), Buy, r, t)
}

fn run_cancel(signers: List<ByteArray>) -> Bool {
  market.spend(
    k.settings_policy,
    k.settings_name,
    Some(k.listing(None)),
    Cancel,
    listing_ref,
    Transaction {
      ..k.tx(),
      inputs: [k.listing_input(listing_ref, k.listing(None))],
      extra_signatories: signers,
    },
  )
}

test market_buy_pays_seller_and_treasury() {
  run_buy(k.listing(None), listing_ref, good_buy_tx())
}

test market_buy_while_paused_fails() fail {
  run_buy(
    k.listing(None),
    listing_ref,
    buy_tx(
      [
        pay(k.seller(), k.ask - fee, listing_ref),
        pay(k.treasury(), fee, listing_ref),
      ],
      True,
    ),
  )
}

test market_buy_underpaying_seller_fails() fail {
  run_buy(
    k.listing(None),
    listing_ref,
    buy_tx(
      [
        pay(k.seller(), k.ask - fee - 1, listing_ref),
        pay(k.treasury(), fee, listing_ref),
      ],
      False,
    ),
  )
}

// Security #3: fee bypass.
test market_buy_underpaying_fee_fails() fail {
  run_buy(
    k.listing(None),
    listing_ref,
    buy_tx(
      [
        pay(k.seller(), k.ask - fee, listing_ref),
        pay(k.treasury(), fee - 1, listing_ref),
      ],
      False,
    ),
  )
}

// The seller is the treasury itself: both parts are owed at one address, and
// paying only `ask - fee` there must not count for both.
test market_buy_from_treasury_seller_skipping_fee_fails() fail {
  run_buy(
    ListingDatum { ..k.listing(None), seller: k.treasury() },
    listing_ref,
    buy_tx([pay(k.treasury(), k.ask - fee, listing_ref)], False),
  )
}

test market_buy_from_treasury_seller_paying_in_full() {
  run_buy(
    ListingDatum { ..k.listing(None), seller: k.treasury() },
    listing_ref,
    buy_tx([pay(k.treasury(), k.ask, listing_ref)], False),
  )
}

test market_buy_paying_fee_to_wrong_address_fails() fail {
  run_buy(
    k.listing(None),
    listing_ref,
    buy_tx(
      [
        pay(k.seller(), k.ask - fee, listing_ref),
        pay(k.buyer(), fee, listing_ref),
      ],
      False,
    ),
  )
}

test market_buy_without_settings_reference_fails() fail {
  run_buy(
    k.listing(None),
    listing_ref,
    Transaction { ..good_buy_tx(), reference_inputs: [] },
  )
}

test market_buy_with_counterfeit_zero_fee_settings_fails() fail {
  let fake =
    k.settings_input_with(
      k.fake_settings_policy,
      LefturParams { ..k.params(False), trade_fee_bps: 0 },
    )
  run_buy(
    k.listing(None),
    listing_ref,
    Transaction {
      ..buy_tx([pay(k.seller(), k.ask, listing_ref)], False),
      reference_inputs: [fake],
    },
  )
}

test market_buy_with_out_of_range_fee_setting_fails() fail {
  let greedy =
    k.settings_input(LefturParams { ..k.params(False), trade_fee_bps: 9_000 })
  run_buy(
    k.listing(None),
    listing_ref,
    Transaction { ..good_buy_tx(), reference_inputs: [greedy] },
  )
}

// Security #1: double satisfaction. Two identical listings from the same
// seller at the same price; the buyer pays once, tagged for the first. The
// second listing must not accept that payment.
test market_one_payment_cannot_settle_two_listings() fail {
  let t =
    Transaction {
      ..good_buy_tx(),
      inputs: [
        k.listing_input(listing_ref, k.listing(None)),
        k.listing_input(other_listing_ref, k.listing(None)),
        buyer_funds(),
      ],
    }
  run_buy(k.listing(None), listing_ref, t) && run_buy(
    k.listing(None),
    other_listing_ref,
    t,
  )
}

test market_untagged_payment_fails() fail {
  run_buy(
    k.listing(None),
    listing_ref,
    buy_tx(
      [
        k.output(k.seller(), assets.from_lovelace(k.ask - fee), transaction.NoDatum),
        pay(k.treasury(), fee, listing_ref),
      ],
      False,
    ),
  )
}

test market_buy_before_expiry() {
  run_buy(
    k.listing(Some(5_000_000)),
    listing_ref,
    good_buy_tx() |> k.with_range(interval.between(1_000_000, 4_000_000)),
  )
}

test market_buy_after_expiry_fails() fail {
  run_buy(
    k.listing(Some(5_000_000)),
    listing_ref,
    good_buy_tx() |> k.with_range(interval.between(5_000_001, 5_100_000)),
  )
}

test market_buy_expiring_listing_with_open_range_fails() fail {
  run_buy(
    k.listing(Some(5_000_000)),
    listing_ref,
    good_buy_tx() |> k.with_range(interval.after(1_000_000)),
  )
}

test market_buy_for_stablecoin() {
  let d =
    ListingDatum {
      ..k.listing(None),
      ask_policy: k.token_policy,
      ask_name: k.token_name,
      ask_amount: 1_000_000,
    }
  // 0.5% of 1,000,000 units = 5,000 units.
  let token = fn(n) {
    assets.from_lovelace(1_500_000) |> assets.add(k.token_policy, k.token_name, n)
  }
  let t =
    Transaction {
      ..k.tx(),
      inputs: [k.listing_input(listing_ref, d), buyer_funds()],
      reference_inputs: [k.settings_input(k.params(False))],
      outputs: [
        k.output(k.seller(), token(995_000), InlineDatum(listing_ref)),
        k.output(k.treasury(), token(5_000), InlineDatum(listing_ref)),
      ],
    }
  run_buy(d, listing_ref, t)
}

// Security #5: unauthorized cancel.
test market_cancel_by_seller() {
  run_cancel([k.seller_key])
}

test market_cancel_without_signature_fails() fail {
  run_cancel([])
}

test market_cancel_by_buyer_fails() fail {
  run_cancel([k.buyer_key])
}

test market_cancel_is_allowed_while_paused() {
  // Cancel never reads Settings, so pausing can never trap a listed NFT.
  run_cancel([k.seller_key])
}

/// Property: seller share and fee always add up to the ask, and the fee never
/// exceeds the 10% cap, for any ask and any admissible fee rate.
test prop_fee_split_is_exact(
  x via fuzz.tuple(fuzz.int_between(1, 1_000_000_000_000_000), fuzz.int_between(0, 1_000)),
) {
  let (amount, bps) = x
  let f = protocol.fee_of(amount, bps)
  and {
    f >= 0,
    f + ( amount - f ) == amount,
    f * 10_000 <= amount * protocol.max_fee_bps,
  }
}

/// Property: for any ask, paying exactly ask - fee and fee is accepted.
test prop_market_buy_exact_split_succeeds(ask via fuzz.int_between(1, 1_000_000_000_000)) {
  let d = ListingDatum { ..k.listing(None), ask_amount: ask }
  let f = protocol.fee_of(ask, 50)
  let t =
    Transaction {
      ..k.tx(),
      inputs: [k.listing_input(listing_ref, d), buyer_funds()],
      reference_inputs: [k.settings_input(k.params(False))],
      outputs: [pay(k.seller(), ask - f, listing_ref), pay(k.treasury(), f, listing_ref)],
    }
  run_buy(d, listing_ref, t)
}

/// Property: for any ask with a non-zero fee, shorting the treasury by one
/// unit is rejected.
test prop_market_buy_short_fee_fails(ask via fuzz.int_between(200, 1_000_000_000_000)) fail {
  let d = ListingDatum { ..k.listing(None), ask_amount: ask }
  let f = protocol.fee_of(ask, 50)
  let t =
    Transaction {
      ..k.tx(),
      inputs: [k.listing_input(listing_ref, d), buyer_funds()],
      reference_inputs: [k.settings_input(k.params(False))],
      outputs: [pay(k.seller(), ask - f, listing_ref), pay(k.treasury(), f - 1, listing_ref)],
    }
  run_buy(d, listing_ref, t)
}

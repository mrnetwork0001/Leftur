//// The Leftur vault: one script with two handlers.
////
//// - `mint`: the Position NFT policy (see `leftur/position_nft`).
//// - `spend`: the linear vesting vault controlled by that NFT (see
////   `leftur/vault`), built on contracts-library `vesting/linear`.
////
//// Sharing one script makes the Position NFT's policy id equal to the vault's
//// script hash: the policy knows the vault's address without a parameter
//// cycle, and every Position NFT is provably backed by a vault.

use aiken/collection/list
use aiken/fuzz
use aiken/interval
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
}
use contracts_library/vesting/types as vesting_types
use contracts_library/vesting/linear
use leftur/position_nft
use leftur/protocol
use leftur/test_kit as k
use leftur/types.{
  Burn, ClaimVested, Create, CreateMany, LefturParams, MintSplit, PositionAction,
  PositionDatum, RecoverRemainder, SplitPosition, VaultAction,
}
use leftur/vault as vault_logic

validator vault(settings_policy: PolicyId, settings_token_name: AssetName) {
  mint(redeemer: PositionAction, own_policy: PolicyId, tx: Transaction) {
    when redeemer is {
      Create { seed, vault_out_ix } -> {
        let params = protocol.read(tx, settings_policy, settings_token_name)
        position_nft.validate_create(params, own_policy, seed, vault_out_ix, tx)
      }
      Burn -> position_nft.validate_burn(own_policy, tx)
      CreateMany { seed, vault_out_ixs } -> {
        let params = protocol.read(tx, settings_policy, settings_token_name)
        position_nft.validate_create_many(
          params,
          own_policy,
          seed,
          vault_out_ixs,
          tx,
        )
      }
      MintSplit { vault_ref } ->
        position_nft.validate_split_mint(own_policy, vault_ref, tx)
    }
  }

  spend(
    datum: Option<PositionDatum>,
    redeemer: VaultAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum
    // The vault's payment credential is its own hash: the NFT policy id.
    expect Some(own_input) = find_input(tx.inputs, own_ref)
    expect Script(own_policy) = own_input.output.address.payment_credential
    when redeemer is {
      ClaimVested -> vault_logic.validate_claim(own_policy, datum, own_ref, tx)
      RecoverRemainder -> vault_logic.validate_recover(datum, tx)
      SplitPosition { first_out_ix, second_out_ix } ->
        vault_logic.validate_split(
          own_policy,
          datum,
          own_ref,
          first_out_ix,
          second_out_ix,
          tx,
        )
    }
  }

  else(_) {
    fail
  }
}

// =============================================================================
// Tests: vault (claim, final claim, recover)
// =============================================================================


const vault_ref = k.ref(0)

fn vault_in(lovelace: Int) -> Input {
  k.input(vault_ref, k.vault_output(k.position_datum(), lovelace))
}

/// The holder's wallet input, carrying the Position NFT.
fn holder_in() -> Input {
  k.wallet_input(
    k.ref(1),
    k.buyer(),
    assets.from_lovelace(5_000_000) |> assets.merge(k.nft()),
  )
}

fn claim_tx(now: Int, continuation: Int, extra_inputs: List<Input>) -> Transaction {
  Transaction {
    ..k.tx(),
    inputs: [vault_in(k.total), ..extra_inputs],
    outputs: if continuation > 0 {
      [k.vault_output(k.position_datum(), continuation)]
    } else {
      []
    },
    validity_range: interval.after(now),
  }
}

fn run_claim(t: Transaction) -> Bool {
  vault.spend(
    k.settings_policy,
    k.settings_name,
    Some(k.position_datum()),
    ClaimVested,
    vault_ref,
    t,
  )
}

/// Remaining lovelace the vault must keep at `now`.
fn required(now: Int) -> Int {
  k.total - linear.vested_quantity(k.total, k.start, k.end, now)
}

test vault_partial_claim_with_position_nft() {
  // Half-way: 500 ADA vested, 500 ADA must stay.
  run_claim(claim_tx(1_500_000, 500_000_000, [holder_in()]))
}

test vault_claim_before_start_keeps_everything() {
  run_claim(claim_tx(500_000, k.total, [holder_in()]))
}

test vault_claim_without_position_nft_fails() fail {
  let stranger =
    k.wallet_input(k.ref(1), k.seller(), assets.from_lovelace(5_000_000))
  run_claim(claim_tx(1_500_000, 500_000_000, [stranger]))
}

test vault_claim_with_wrong_nft_fails() fail {
  let other_nft =
    k.wallet_input(
      k.ref(1),
      k.buyer(),
      assets.from_asset(k.vault_hash, "some other position", 1),
    )
  run_claim(claim_tx(1_500_000, 500_000_000, [other_nft]))
}

// Security #2: over-claiming.
test vault_over_claim_by_one_lovelace_fails() fail {
  run_claim(claim_tx(1_500_000, 500_000_000 - 1, [holder_in()]))
}

// Security #2: an unbounded validity range cannot fake "now".
test vault_claim_with_unbounded_validity_range_fails() fail {
  let t =
    claim_tx(1_500_000, 500_000_000, [holder_in()])
      |> k.with_range(interval.everything)
  run_claim(t)
}

// Security #2: claiming "from the future" means a lower bound in the future,
// which the ledger rejects until that time arrives. A range whose lower bound
// is now but whose upper bound is far ahead earns nothing extra.
test vault_claim_uses_lower_bound_not_upper_bound() fail {
  let t =
    claim_tx(1_500_000, 400_000_000, [holder_in()])
      |> k.with_range(interval.between(1_500_000, 1_900_000))
  run_claim(t)
}

// Security #4: the continuation must reproduce the datum exactly.
test vault_continuation_with_tampered_end_time_fails() fail {
  let d = k.position_datum()
  let tampered =
    PositionDatum {
      ..d,
      vesting: vesting_types.VestingDatum { ..d.vesting, end_time: 1_600_000 },
    }
  let t =
    Transaction {
      ..claim_tx(1_500_000, 0, [holder_in()]),
      outputs: [k.vault_output(tampered, 500_000_000)],
    }
  run_claim(t)
}

test vault_continuation_with_swapped_position_fails() fail {
  let d = PositionDatum { ..k.position_datum(), position: "attacker position" }
  let t =
    Transaction {
      ..claim_tx(1_500_000, 0, [holder_in()]),
      outputs: [k.vault_output(d, 500_000_000)],
    }
  run_claim(t)
}

test vault_continuation_at_other_stake_address_fails() fail {
  let moved =
    Output {
      ..k.vault_output(k.position_datum(), 500_000_000),
      address: address.Address {
        payment_credential: Script(k.vault_hash),
        stake_credential: Some(
          address.Inline(address.VerificationKey(k.seller_key)),
        ),
      },
    }
  let t =
    Transaction { ..claim_tx(1_500_000, 0, [holder_in()]), outputs: [moved] }
  run_claim(t)
}

// Security #1 (vault side): two identical vault UTxOs cannot share one
// continuation (contracts-library anti-merge rule).
test vault_two_instances_cannot_merge_into_one_continuation() fail {
  let second = k.input(k.ref(7), k.vault_output(k.position_datum(), k.total))
  run_claim(claim_tx(1_500_000, 1_000_000_000, [second, holder_in()]))
}

test vault_final_claim_with_burn() {
  let t =
    Transaction {
      ..claim_tx(k.end, 0, [holder_in()]),
      mint: assets.from_asset(k.vault_hash, k.position(), -1),
    }
  run_claim(t)
}

test vault_final_claim_without_burn_fails() fail {
  run_claim(claim_tx(k.end, 0, [holder_in()]))
}

test vault_recover_by_locker_after_recovery_time() {
  let t =
    Transaction {
      ..k.tx(),
      inputs: [vault_in(300_000_000)],
      extra_signatories: [k.locker_key],
      validity_range: interval.after(k.recovery + 1),
    }
  vault.spend(
    k.settings_policy,
    k.settings_name,
    Some(k.position_datum()),
    RecoverRemainder,
    vault_ref,
    t,
  )
}

test vault_recover_before_recovery_time_fails() fail {
  let t =
    Transaction {
      ..k.tx(),
      inputs: [vault_in(300_000_000)],
      extra_signatories: [k.locker_key],
      validity_range: interval.after(k.end + 1),
    }
  vault.spend(
    k.settings_policy,
    k.settings_name,
    Some(k.position_datum()),
    RecoverRemainder,
    vault_ref,
    t,
  )
}

test vault_recover_by_non_locker_fails() fail {
  let t =
    Transaction {
      ..k.tx(),
      inputs: [vault_in(300_000_000)],
      extra_signatories: [k.buyer_key],
      validity_range: interval.after(k.recovery + 1),
    }
  vault.spend(
    k.settings_policy,
    k.settings_name,
    Some(k.position_datum()),
    RecoverRemainder,
    vault_ref,
    t,
  )
}

/// Property: at any time inside the schedule, keeping exactly the unvested
/// amount is accepted...
test prop_vault_claim_exact_vested_amount_succeeds(
  now via fuzz.int_between(1_000_000, 1_999_999),
) {
  run_claim(claim_tx(now, required(now), [holder_in()]))
}

/// ...and keeping one lovelace less is always rejected.
test prop_vault_claim_one_more_than_vested_fails(
  now via fuzz.int_between(1_000_000, 1_999_999),
) fail {
  run_claim(claim_tx(now, required(now) - 1, [holder_in()]))
}

/// Property: the claimable amount never decreases over time (no clawback).
test prop_vested_is_monotonic(
  times via fuzz.tuple(fuzz.int_between(0, 3_000_000), fuzz.int_between(0, 3_000_000)),
) {
  let (a, b) = times
  let (lo, hi) =
    if a <= b {
      (a, b)
    } else {
      (b, a)
    }
  linear.vested_quantity(k.total, k.start, k.end, lo) <= linear.vested_quantity(
    k.total,
    k.start,
    k.end,
    hi,
  )
}

// =============================================================================
// Tests: Position NFT policy (create, burn)
// =============================================================================

fn create_redeemer() -> PositionAction {
  Create { seed: k.seed_ref(), vault_out_ix: 0 }
}

/// 0.25% of 1,000 ADA = 2.5 ADA, tagged with the seed.
fn fee_output(lovelace: Int) -> Output {
  k.output(k.treasury(), assets.from_lovelace(lovelace), InlineDatum(k.seed_ref()))
}

fn create_tx(vault_out: Output, fee: Output, paused: Bool) -> Transaction {
  Transaction {
    ..k.tx(),
    inputs: [
      k.wallet_input(k.seed_ref(), k.seller(), assets.from_lovelace(2_000_000_000)),
    ],
    reference_inputs: [k.settings_input(k.params(paused))],
    outputs: [vault_out, fee],
    mint: k.nft(),
  }
}

fn good_create_tx() -> Transaction {
  create_tx(
    k.vault_output(k.position_datum(), k.total),
    fee_output(2_500_000),
    False,
  )
}

fn run_mint(r: PositionAction, t: Transaction) -> Bool {
  vault.mint(k.settings_policy, k.settings_name, r, k.vault_hash, t)
}

fn with_vesting(f: fn(vesting_types.VestingDatum) -> vesting_types.VestingDatum) -> Transaction {
  let d = k.position_datum()
  let d2 = PositionDatum { ..d, vesting: f(d.vesting) }
  create_tx(k.vault_output(d2, k.total), fee_output(2_500_000), False)
}

test position_name_matches_fixture() {
  position_nft.position_name(k.seed_ref()) == k.position()
}

test position_names_differ_by_output_index() {
  let a = position_nft.position_name(k.ref(0))
  let b = position_nft.position_name(k.ref(1))
  a != b
}

test create_stream() {
  run_mint(create_redeemer(), good_create_tx())
}

test create_while_paused_fails() fail {
  run_mint(
    create_redeemer(),
    create_tx(
      k.vault_output(k.position_datum(), k.total),
      fee_output(2_500_000),
      True,
    ),
  )
}

test create_without_spending_seed_fails() fail {
  let t =
    Transaction {
      ..good_create_tx(),
      inputs: [k.wallet_input(k.ref(5), k.seller(), assets.from_lovelace(2_000_000_000))],
    }
  run_mint(create_redeemer(), t)
}

test create_with_wrong_name_fails() fail {
  let t =
    Transaction {
      ..good_create_tx(),
      mint: assets.from_asset(k.vault_hash, "vanity name", 1),
    }
  run_mint(create_redeemer(), t)
}

test create_minting_two_tokens_fails() fail {
  let t =
    Transaction {
      ..good_create_tx(),
      mint: assets.from_asset(k.vault_hash, k.position(), 2),
    }
  run_mint(create_redeemer(), t)
}

test create_minting_a_second_name_fails() fail {
  let t =
    Transaction {
      ..good_create_tx(),
      mint: k.nft() |> assets.add(k.vault_hash, "extra", 1),
    }
  run_mint(create_redeemer(), t)
}

test create_underfunded_vault_fails() fail {
  run_mint(
    create_redeemer(),
    create_tx(
      k.vault_output(k.position_datum(), k.total - 1),
      fee_output(2_500_000),
      False,
    ),
  )
}

test create_vault_at_foreign_script_fails() fail {
  let foreign =
    Output { ..k.vault_output(k.position_datum(), k.total), address: k.market_address() }
  run_mint(create_redeemer(), create_tx(foreign, fee_output(2_500_000), False))
}

test create_with_nft_inside_vault_fails() fail {
  let v = k.vault_output(k.position_datum(), k.total)
  let bad = Output { ..v, value: assets.merge(v.value, k.nft()) }
  run_mint(create_redeemer(), create_tx(bad, fee_output(2_500_000), False))
}

test create_with_datum_for_other_position_fails() fail {
  let d = PositionDatum { ..k.position_datum(), position: "other" }
  run_mint(
    create_redeemer(),
    create_tx(k.vault_output(d, k.total), fee_output(2_500_000), False),
  )
}

test create_with_start_after_end_fails() fail {
  run_mint(
    create_redeemer(),
    with_vesting(fn(v) { vesting_types.VestingDatum { ..v, start_time: k.end } }),
  )
}

test create_with_recovery_before_end_fails() fail {
  run_mint(
    create_redeemer(),
    with_vesting(fn(v) { vesting_types.VestingDatum { ..v, recovery_time: k.end } }),
  )
}

test create_with_key_beneficiary_fails() fail {
  run_mint(
    create_redeemer(),
    with_vesting(
      fn(v) {
        vesting_types.VestingDatum {
          ..v,
          beneficiary: address.VerificationKey(k.seller_key),
        }
      },
    ),
  )
}

test create_with_empty_bundle_fails() fail {
  run_mint(
    create_redeemer(),
    with_vesting(fn(v) { vesting_types.VestingDatum { ..v, vesting: [] } }),
  )
}

// Security #3: fee bypass at creation.
test create_with_underpaid_fee_fails() fail {
  run_mint(
    create_redeemer(),
    create_tx(
      k.vault_output(k.position_datum(), k.total),
      fee_output(2_499_999),
      False,
    ),
  )
}

test create_with_untagged_fee_fails() fail {
  let untagged =
    k.output(k.treasury(), assets.from_lovelace(2_500_000), transaction.NoDatum)
  run_mint(
    create_redeemer(),
    create_tx(k.vault_output(k.position_datum(), k.total), untagged, False),
  )
}

test create_without_settings_reference_fails() fail {
  run_mint(create_redeemer(), Transaction { ..good_create_tx(), reference_inputs: [] })
}

test create_with_counterfeit_settings_fails() fail {
  let fake =
    k.settings_input_with(
      k.fake_settings_policy,
      LefturParams { ..k.params(False), create_fee_bps: 0 },
    )
  run_mint(
    create_redeemer(),
    Transaction {
      ..create_tx(
        k.vault_output(k.position_datum(), k.total),
        fee_output(0),
        False,
      ),
      reference_inputs: [fake],
    },
  )
}

test create_with_out_of_range_fee_setting_fails() fail {
  let greedy =
    k.settings_input(LefturParams { ..k.params(False), create_fee_bps: 5_000 })
  run_mint(
    create_redeemer(),
    Transaction { ..good_create_tx(), reference_inputs: [greedy] },
  )
}

test create_native_asset_stream() {
  let bundle =
    [vesting_types.VestedAsset { policy: k.token_policy, name: k.token_name, total: 10_000 }]
  let d = k.position_datum()
  let d2 =
    PositionDatum { ..d, vesting: vesting_types.VestingDatum { ..d.vesting, vesting: bundle } }
  let vault_out =
    k.output(
      k.vault_address(),
      assets.from_lovelace(2_000_000)
        |> assets.add(k.token_policy, k.token_name, 10_000),
      InlineDatum(d2),
    )
  // 0.25% of 10,000 tokens = 25 tokens to the treasury.
  let fee =
    k.output(
      k.treasury(),
      assets.from_lovelace(1_500_000)
        |> assets.add(k.token_policy, k.token_name, 25),
      InlineDatum(k.seed_ref()),
    )
  run_mint(create_redeemer(), create_tx(vault_out, fee, False))
}

test burn_position() {
  run_mint(
    Burn,
    Transaction { ..k.tx(), mint: assets.from_asset(k.vault_hash, k.position(), -1) },
  )
}

test burn_that_mints_fails() fail {
  run_mint(
    Burn,
    Transaction {
      ..k.tx(),
      mint: assets.from_asset(k.vault_hash, k.position(), -1)
        |> assets.add(k.vault_hash, "fresh", 1),
    },
  )
}

fn fee_case(amount: Int, fee_delta: Int) -> Bool {
  let fee = amount * 25 / 10_000
  let d = k.position_datum()
  let d2 =
    PositionDatum {
      ..d,
      vesting: vesting_types.VestingDatum { ..d.vesting, vesting: k.ada_bundle(amount) },
    }
  run_mint(
    create_redeemer(),
    create_tx(k.vault_output(d2, amount), fee_output(fee + fee_delta), False),
  )
}

/// Property: paying exactly floor(total * 25 / 10_000) to the treasury is
/// accepted for any stream size...
test prop_create_fee_exact_is_accepted(
  amount via fuzz.int_between(2_000_000, 1_000_000_000_000),
) {
  fee_case(amount, 0)
}

/// ...and one lovelace less is always rejected.
test prop_create_fee_short_is_rejected(
  amount via fuzz.int_between(2_000_000, 1_000_000_000_000),
) fail {
  fee_case(amount, -1)
}

// =============================================================================
// Tests: CreateMany (a payroll run: several streams, one transaction)
// =============================================================================

/// A stream of `amount` lovelace for the `index`-th NFT derived from the seed.
fn batch_datum(index: Int, amount: Int) -> PositionDatum {
  let d = k.position_datum()
  PositionDatum {
    position: position_nft.derived_name(k.seed_ref(), index),
    vesting: vesting_types.VestingDatum { ..d.vesting, vesting: k.ada_bundle(amount) },
  }
}

fn batch_mint(count: Int) -> assets.Assets {
  if count == 0 {
    assets.zero
  } else {
    batch_mint(count - 1)
      |> assets.add(k.vault_hash, position_nft.derived_name(k.seed_ref(), count - 1), 1)
  }
}

/// Two streams, 1,000 ADA and 400 ADA; fees 2.5 + 1 = 3.5 ADA.
fn batch_tx(outputs: List<Output>, fee: Int, paused: Bool) -> Transaction {
  Transaction {
    ..k.tx(),
    inputs: [
      k.wallet_input(k.seed_ref(), k.seller(), assets.from_lovelace(5_000_000_000)),
    ],
    reference_inputs: [k.settings_input(k.params(paused))],
    outputs: list.concat(outputs, [fee_output(fee)]),
    mint: batch_mint(2),
  }
}

fn good_batch_outputs() -> List<Output> {
  [
    k.vault_output(batch_datum(0, k.total), k.total),
    k.vault_output(batch_datum(1, 400_000_000), 400_000_000),
  ]
}

fn batch_redeemer(ixs: List<Int>) -> PositionAction {
  CreateMany { seed: k.seed_ref(), vault_out_ixs: ixs }
}

test derived_names_differ_by_index_and_ref() {
  let a = position_nft.derived_name(k.seed_ref(), 0)
  let b = position_nft.derived_name(k.seed_ref(), 1)
  let c = position_nft.derived_name(k.ref(0), 0)
  a != b && a != c && a != position_nft.position_name(k.seed_ref())
}

test create_many_opens_every_stream() {
  run_mint(batch_redeemer([0, 1]), batch_tx(good_batch_outputs(), 3_500_000, False))
}

test create_many_while_paused_fails() fail {
  run_mint(batch_redeemer([0, 1]), batch_tx(good_batch_outputs(), 3_500_000, True))
}

// One fee output must cover the fees of all streams, not just the largest.
test create_many_paying_only_one_streams_fee_fails() fail {
  run_mint(batch_redeemer([0, 1]), batch_tx(good_batch_outputs(), 2_500_000, False))
}

test create_many_fee_one_lovelace_short_fails() fail {
  run_mint(batch_redeemer([0, 1]), batch_tx(good_batch_outputs(), 3_499_999, False))
}

// One vault output cannot back two Position NFTs.
test create_many_reusing_one_vault_for_two_nfts_fails() fail {
  run_mint(batch_redeemer([0, 0]), batch_tx(good_batch_outputs(), 3_500_000, False))
}

test create_many_with_an_underfunded_vault_fails() fail {
  let outputs =
    [
      k.vault_output(batch_datum(0, k.total), k.total),
      k.vault_output(batch_datum(1, 400_000_000), 399_999_999),
    ]
  run_mint(batch_redeemer([0, 1]), batch_tx(outputs, 3_500_000, False))
}

// Minting more NFTs than there are vaults.
test create_many_minting_an_extra_nft_fails() fail {
  let t =
    Transaction {
      ..batch_tx(good_batch_outputs(), 3_500_000, False),
      mint: batch_mint(3),
    }
  run_mint(batch_redeemer([0, 1]), t)
}

test create_many_minting_a_vanity_name_fails() fail {
  let t =
    Transaction {
      ..batch_tx(good_batch_outputs(), 3_500_000, False),
      mint: batch_mint(1) |> assets.add(k.vault_hash, "vanity", 1),
    }
  run_mint(batch_redeemer([0, 1]), t)
}

test create_many_minting_two_of_one_nft_fails() fail {
  let t =
    Transaction {
      ..batch_tx(good_batch_outputs(), 3_500_000, False),
      mint: batch_mint(2)
        |> assets.add(k.vault_hash, position_nft.derived_name(k.seed_ref(), 0), 1),
    }
  run_mint(batch_redeemer([0, 1]), t)
}

test create_many_without_spending_seed_fails() fail {
  let t =
    Transaction {
      ..batch_tx(good_batch_outputs(), 3_500_000, False),
      inputs: [k.wallet_input(k.ref(5), k.seller(), assets.from_lovelace(5_000_000_000))],
    }
  run_mint(batch_redeemer([0, 1]), t)
}

test create_many_with_no_streams_fails() fail {
  let t =
    Transaction { ..batch_tx([], 0, False), mint: assets.zero }
  run_mint(batch_redeemer([]), t)
}

// A stream whose datum names another stream's NFT.
test create_many_with_swapped_datums_fails() fail {
  run_mint(batch_redeemer([1, 0]), batch_tx(good_batch_outputs(), 3_500_000, False))
}

fn batch_fee_case(first: Int, second: Int, fee_delta: Int) -> Bool {
  let outputs =
    [
      k.vault_output(batch_datum(0, first), first),
      k.vault_output(batch_datum(1, second), second),
    ]
  let fee = first * 25 / 10_000 + second * 25 / 10_000
  run_mint(batch_redeemer([0, 1]), batch_tx(outputs, fee + fee_delta, False))
}

/// Property: the sum of every stream's fee is accepted for any two sizes...
test prop_create_many_fee_sum_is_accepted(
  sizes via fuzz.both(
    fuzz.int_between(2_000_000, 1_000_000_000_000),
    fuzz.int_between(2_000_000, 1_000_000_000_000),
  ),
) {
  batch_fee_case(sizes.1st, sizes.2nd, 0)
}

/// ...and one lovelace less than the sum is always rejected.
test prop_create_many_fee_short_is_rejected(
  sizes via fuzz.both(
    fuzz.int_between(2_000_000, 1_000_000_000_000),
    fuzz.int_between(2_000_000, 1_000_000_000_000),
  ),
) fail {
  batch_fee_case(sizes.1st, sizes.2nd, -1)
}

// =============================================================================
// Tests: split (one stream becomes two; nothing leaves the vault)
// =============================================================================

fn part_datum(index: Int, amount: Int) -> PositionDatum {
  let d = k.position_datum()
  PositionDatum {
    position: position_nft.derived_name(vault_ref, index),
    vesting: vesting_types.VestingDatum { ..d.vesting, vesting: k.ada_bundle(amount) },
  }
}

fn split_mint() -> assets.Assets {
  assets.from_asset(k.vault_hash, k.position(), -1)
    |> assets.add(k.vault_hash, position_nft.derived_name(vault_ref, 0), 1)
    |> assets.add(k.vault_hash, position_nft.derived_name(vault_ref, 1), 1)
}

fn split_redeemer() -> VaultAction {
  SplitPosition { first_out_ix: 0, second_out_ix: 1 }
}

/// The vault holds `locked` of a 1,000 ADA stream; it is split 300 / 700.
fn split_tx(locked: Int, outputs: List<Output>) -> Transaction {
  let as_data: Data = split_redeemer()
  Transaction {
    ..k.tx(),
    inputs: [vault_in(locked), holder_in()],
    outputs: outputs,
    mint: split_mint(),
    redeemers: [Pair(transaction.Spend(vault_ref), as_data)],
  }
}

fn good_split_outputs() -> List<Output> {
  [
    k.vault_output(part_datum(0, 300_000_000), 300_000_000),
    k.vault_output(part_datum(1, 700_000_000), 700_000_000),
  ]
}

fn run_split(t: Transaction) -> Bool {
  vault.spend(
    k.settings_policy,
    k.settings_name,
    Some(k.position_datum()),
    split_redeemer(),
    vault_ref,
    t,
  )
}

fn run_split_mint(t: Transaction) -> Bool {
  run_mint(MintSplit { vault_ref }, t)
}

test split_into_two_streams() {
  let t = split_tx(k.total, good_split_outputs())
  run_split(t) && run_split_mint(t)
}

// After a claim the vault holds less than the total: shared in proportion.
test split_after_a_partial_claim() {
  let outputs =
    [
      k.vault_output(part_datum(0, 300_000_000), 180_000_000),
      k.vault_output(part_datum(1, 700_000_000), 420_000_000),
    ]
  let t = split_tx(600_000_000, outputs)
  run_split(t) && run_split_mint(t)
}

// Security: a split must not create value. Totals above the original's would
// let the two parts together claim more than was locked.
test split_with_inflated_totals_fails() fail {
  let outputs =
    [
      k.vault_output(part_datum(0, 300_000_000), 300_000_000),
      k.vault_output(part_datum(1, 800_000_000), 700_000_000),
    ]
  run_split(split_tx(k.total, outputs))
}

// Security: a split must not let value out of the vault.
test split_keeping_one_lovelace_fails() fail {
  let outputs =
    [
      k.vault_output(part_datum(0, 300_000_000), 300_000_000),
      k.vault_output(part_datum(1, 700_000_000), 699_999_999),
    ]
  run_split(split_tx(k.total, outputs))
}

// Security: one part must not be starved in favour of the other.
test split_with_unfair_shares_fails() fail {
  let outputs =
    [
      k.vault_output(part_datum(0, 300_000_000), 900_000_000),
      k.vault_output(part_datum(1, 700_000_000), 100_000_000),
    ]
  run_split(split_tx(k.total, outputs))
}

test split_with_a_zero_part_fails() fail {
  let outputs =
    [
      k.vault_output(part_datum(0, 0), 2_000_000),
      k.vault_output(part_datum(1, k.total), k.total),
    ]
  run_split(split_tx(k.total, outputs))
}

// Security: the schedule is immutable through a split.
test split_with_an_earlier_end_time_fails() fail {
  let p = part_datum(1, 700_000_000)
  let sooner =
    PositionDatum {
      ..p,
      vesting: vesting_types.VestingDatum { ..p.vesting, end_time: k.start + 1 },
    }
  let outputs =
    [
      k.vault_output(part_datum(0, 300_000_000), 300_000_000),
      k.vault_output(sooner, 700_000_000),
    ]
  run_split(split_tx(k.total, outputs))
}

test split_changing_the_locker_fails() fail {
  let p = part_datum(1, 700_000_000)
  let mine =
    PositionDatum {
      ..p,
      vesting: vesting_types.VestingDatum {
        ..p.vesting,
        locker: address.VerificationKey(k.buyer_key),
      },
    }
  let outputs =
    [
      k.vault_output(part_datum(0, 300_000_000), 300_000_000),
      k.vault_output(mine, 700_000_000),
    ]
  run_split(split_tx(k.total, outputs))
}

test split_sending_a_part_out_of_the_vault_fails() fail {
  let outputs =
    [
      k.vault_output(part_datum(0, 300_000_000), 300_000_000),
      Output {
        ..k.vault_output(part_datum(1, 700_000_000), 700_000_000),
        address: k.buyer(),
      },
    ]
  run_split(split_tx(k.total, outputs))
}

// Security: the old NFT must be burned, or it would keep trading with a
// smaller stream behind it.
test split_without_burning_the_position_fails() fail {
  let t =
    Transaction {
      ..split_tx(k.total, good_split_outputs()),
      mint: assets.from_asset(k.vault_hash, position_nft.derived_name(vault_ref, 0), 1)
        |> assets.add(k.vault_hash, position_nft.derived_name(vault_ref, 1), 1),
    }
  run_split(t)
}

test split_using_one_output_twice_fails() fail {
  vault.spend(
    k.settings_policy,
    k.settings_name,
    Some(k.position_datum()),
    SplitPosition { first_out_ix: 0, second_out_ix: 0 },
    vault_ref,
    split_tx(k.total, good_split_outputs()),
  )
}

test split_with_a_vanity_name_fails() fail {
  let outputs =
    [
      k.vault_output(part_datum(0, 300_000_000), 300_000_000),
      k.vault_output(
        PositionDatum { ..part_datum(1, 700_000_000), position: "vanity" },
        700_000_000,
      ),
    ]
  run_split(split_tx(k.total, outputs))
}

// Security: `MintSplit` cannot mint free NFTs next to an ordinary claim.
test split_mint_while_the_vault_only_claims_fails() fail {
  let claim: Data = ClaimVested
  let t =
    Transaction {
      ..split_tx(k.total, good_split_outputs()),
      redeemers: [Pair(transaction.Spend(vault_ref), claim)],
    }
  run_split_mint(t)
}

test split_mint_for_a_wallet_utxo_fails() fail {
  run_mint(MintSplit { vault_ref: k.ref(1) }, split_tx(k.total, good_split_outputs()))
}

test split_mint_with_an_extra_nft_fails() fail {
  let t =
    Transaction {
      ..split_tx(k.total, good_split_outputs()),
      mint: split_mint() |> assets.add(k.vault_hash, "extra", 1),
    }
  run_split_mint(t)
}

test split_mint_without_the_burn_fails() fail {
  let t =
    Transaction {
      ..split_tx(k.total, good_split_outputs()),
      mint: assets.from_asset(k.vault_hash, position_nft.derived_name(vault_ref, 0), 1)
        |> assets.add(k.vault_hash, position_nft.derived_name(vault_ref, 1), 1)
        |> assets.add(k.vault_hash, "third", 1),
    }
  run_split_mint(t)
}

fn split_case(locked: Int, first_total: Int, second_delta: Int) -> Bool {
  let share = locked * first_total / k.total
  let outputs =
    [
      k.vault_output(part_datum(0, first_total), share),
      k.vault_output(part_datum(1, k.total - first_total), locked - share + second_delta),
    ]
  run_split(split_tx(locked, outputs))
}

/// Property: sharing the locked amount in proportion to the totals is accepted
/// for any locked amount and any split point...
test prop_split_proportional_shares_are_accepted(
  c via fuzz.both(
    fuzz.int_between(2_000_000, k.total),
    fuzz.int_between(1, 999_999_999),
  ),
) {
  split_case(c.1st, c.2nd, 0)
}

/// ...and one lovelace missing from the vault is always rejected.
test prop_split_losing_one_lovelace_is_rejected(
  c via fuzz.both(
    fuzz.int_between(2_000_000, k.total),
    fuzz.int_between(1, 999_999_999),
  ),
) fail {
  split_case(c.1st, c.2nd, -1)
}

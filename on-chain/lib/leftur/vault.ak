//// Vault spending logic: a contracts-library linear vesting vault whose
//// beneficiary is "whoever holds the Position NFT".
////
//// The library's `VestingDatum.beneficiary` is a pluggable `Credential`: a
//// `Script(hash)` beneficiary is satisfied when that script runs and approves
//// (spec: `contracts_library/authorization`). Leftur sets the beneficiary to
//// the vault's own script hash. When the vault runs, it decides authorization
//// itself (does the spender hold the Position NFT?) and, if so, hands the
//// claim to `linear.validate_claim` **unmodified**, presenting its approval as
//// the library expects a script credential's approval: a withdrawal entry for
//// that credential. Every other rule (validity range, vested amount, exact
//// continuation, datum immutability, anti-merge, anti double-satisfaction)
//// is the library's.

use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
}
use contracts_library/vesting/linear
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting_types
use leftur/position_nft
use leftur/types.{PositionDatum}

/// Does any input carry the Position NFT `(policy, name)`? An input is spent
/// only with its owner's authorization, so this is proof of possession.
pub fn holds_position(
  inputs: List<Input>,
  policy: PolicyId,
  name: AssetName,
) -> Bool {
  list.any(
    inputs,
    fn(input) { assets.quantity_of(input.output.value, policy, name) >= 1 },
  )
}

/// Validate a claim from the vault UTxO `own_ref`.
///
/// - Before `end_time`: the spender must hold the Position NFT.
/// - At or after `end_time` (the stream has fully vested, so the claim takes
///   everything): the Position NFT must be burned in this transaction, so no
///   orphaned NFT keeps trading after its stream is empty.
pub fn validate_claim(
  own_policy: PolicyId,
  datum: PositionDatum,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  let own_credential: Credential = Script(own_policy)
  expect Some(own_input) = find_input(tx.inputs, own_ref)
  expect datum.vesting.beneficiary == own_credential

  // The library reads "now" the same way and rejects an unbounded lower bound.
  expect Finite(now) = tx.validity_range.lower_bound.bound_type

  let authorized =
    if now >= datum.vesting.end_time {
      assets.quantity_of(tx.mint, own_policy, datum.position) == -1
    } else {
      holds_position(tx.inputs, own_policy, datum.position)
    }
  expect authorized

  // This script is the beneficiary credential and has just approved: present
  // that to the library's pluggable authorization check.
  let approved =
    Transaction { ..tx, withdrawals: [Pair(own_credential, 0)] }
  linear.validate_claim(datum.vesting, own_input.output, approved)
}

/// After `recovery_time`, the stream's creator (the `locker`) may recover
/// whatever is left unclaimed. Delegated to the library unmodified.
pub fn validate_recover(datum: PositionDatum, tx: Transaction) -> Bool {
  linear.validate_cancel(datum.vesting, tx)
}

/// Validate splitting the stream in the vault UTxO `own_ref` into two streams.
///
/// - The Position NFT is burned (so its holder is spending it) and one new NFT
///   is minted for each part, named `derived_name(own_ref, 0 | 1)`. A position
///   name therefore stands for one schedule and one total for ever: an NFT
///   bought or bid on cannot be shrunk by splitting.
/// - Both parts are vault outputs at the input's full address, with the same
///   beneficiary, locker and schedule, and each names its own NFT.
/// - For every scheduled asset the two totals are positive and add up to the
///   original total, and the locked quantity is shared in proportion to the
///   totals: the first part keeps at least `floor(locked * total_1 / total)`
///   and the second at least the rest. Nothing leaves the vault in a split.
/// - Neither output carries other tokens or a reference script.
///
/// Splitting moves no value out and changes no schedule, so it is never paused
/// and charges no fee.
pub fn validate_split(
  own_policy: PolicyId,
  datum: PositionDatum,
  own_ref: OutputReference,
  first_out_ix: Int,
  second_out_ix: Int,
  tx: Transaction,
) -> Bool {
  expect Some(own_input) = find_input(tx.inputs, own_ref)
  let v = datum.vesting
  expect v.beneficiary == Script(own_policy)

  let first_name = position_nft.derived_name(own_ref, 0)
  let second_name = position_nft.derived_name(own_ref, 1)
  expect assets.quantity_of(tx.mint, own_policy, datum.position) == -1
  expect assets.quantity_of(tx.mint, own_policy, first_name) == 1
  expect assets.quantity_of(tx.mint, own_policy, second_name) == 1

  expect first_out_ix != second_out_ix
  expect Some(first) = list.at(tx.outputs, first_out_ix)
  expect Some(second) = list.at(tx.outputs, second_out_ix)
  let first_bundle = split_part(own_input.output, v, first, first_name)
  let second_bundle = split_part(own_input.output, v, second, second_name)

  shares_ok(v.vesting, first_bundle, second_bundle, own_input.output, first, second)
}

/// One part of a split: a vault output at the input's address whose datum
/// names `name` and repeats the schedule. Returns the part's bundle.
fn split_part(
  source: Output,
  v: VestingDatum,
  part: Output,
  name: AssetName,
) -> List<VestedAsset> {
  expect part.address == source.address
  expect part.reference_script == None
  expect InlineDatum(raw) = part.datum
  expect d: PositionDatum = raw
  expect d.position == name
  let p = d.vesting
  expect p.beneficiary == v.beneficiary
  expect p.locker == v.locker
  expect p.start_time == v.start_time
  expect p.end_time == v.end_time
  expect p.recovery_time == v.recovery_time
  expect position_nft.only_bundle_assets(part, p.vesting)
  p.vesting
}

/// Asset by asset: same asset in all three bundles, positive totals that add
/// up, and the locked quantity shared in proportion.
fn shares_ok(
  whole: List<VestedAsset>,
  first: List<VestedAsset>,
  second: List<VestedAsset>,
  source: Output,
  first_out: Output,
  second_out: Output,
) -> Bool {
  when (whole, first, second) is {
    ([], [], []) -> True
    ([w, ..ws], [a, ..a_rest], [b, ..b_rest]) -> {
      let locked = assets.quantity_of(source.value, w.policy, w.name)
      let first_share = locked * a.total / w.total
      and {
        a.policy == w.policy,
        a.name == w.name,
        b.policy == w.policy,
        b.name == w.name,
        a.total > 0,
        b.total > 0,
        a.total + b.total == w.total,
        assets.quantity_of(first_out.value, w.policy, w.name) >= first_share,
        assets.quantity_of(second_out.value, w.policy, w.name) >= locked - first_share,
        shares_ok(ws, a_rest, b_rest, source, first_out, second_out),
      }
    }
    _ -> False
  }
}

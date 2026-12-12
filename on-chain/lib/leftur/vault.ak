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
use cardano/transaction.{Input, OutputReference, Transaction, find_input}
use contracts_library/vesting/linear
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

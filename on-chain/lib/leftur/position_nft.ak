//// Position NFT minting policy logic.
////
//// The policy is the `mint` handler of the vault script, so the NFT's policy id
//// IS the vault's script hash. Minting a Position NFT therefore proves, in the
//// same transaction, that a well-formed vault was opened for it: a Position
//// NFT under this policy can never exist without its vault.

use aiken/collection/dict
use aiken/collection/list
use aiken/primitive/bytearray
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/vesting/linear
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use leftur/protocol
use leftur/types.{LefturParams, PositionDatum}

/// The Position NFT's asset name for a stream seeded by `seed`: the output
/// index as one byte, then the first 31 bytes of the seed's transaction id.
/// Spending `seed` can happen only once, so the name is unique for ever.
pub fn position_name(seed: OutputReference) -> AssetName {
  expect seed.output_index >= 0 && seed.output_index < 256
  bytearray.push(bytearray.take(seed.transaction_id, 31), seed.output_index)
}

/// Validate opening a stream:
///
/// 1. the protocol is not paused;
/// 2. `seed` is spent, and exactly one token is minted under this policy, named
///    `position_name(seed)`;
/// 3. output `vault_out_ix` is at this script, with an inline `PositionDatum`
///    naming that NFT, a well-formed schedule and bundle, the vault itself as
///    beneficiary, holds every scheduled asset in full, and holds nothing else
///    (in particular not the NFT) and no reference script;
/// 4. the creation fee for every scheduled asset is paid to the treasury in
///    outputs tagged with `seed`.
pub fn validate_create(
  params: LefturParams,
  own_policy: PolicyId,
  seed: OutputReference,
  vault_out_ix: Int,
  tx: Transaction,
) -> Bool {
  let Transaction { inputs, outputs, mint, .. } = tx

  // 1.
  expect !params.paused

  // 2.
  expect list.any(inputs, fn(input) { input.output_reference == seed })
  let name = position_name(seed)
  expect [Pair(minted_name, 1)] = mint |> assets.tokens(own_policy) |> dict.to_pairs
  expect minted_name == name

  // 3.
  expect Some(vault) = list.at(outputs, vault_out_ix)
  expect vault.address.payment_credential == Script(own_policy)
  expect InlineDatum(raw) = vault.datum
  expect datum: PositionDatum = raw
  expect datum.position == name
  let v = datum.vesting
  expect v.beneficiary == Script(own_policy)
  expect v.start_time < v.end_time
  expect v.end_time < v.recovery_time
  expect v.vesting != []
  expect linear.bundle_well_formed(v.vesting)
  expect vault.reference_script == None
  expect
    list.all(
      v.vesting,
      fn(asset) {
        asset.total > 0 && assets.quantity_of(vault.value, asset.policy, asset.name) >= asset.total
      },
    )
  expect only_bundle_assets(vault, v.vesting)

  // 4.
  creation_fee_paid(params, v.vesting, seed, outputs)
}

/// Burning is always allowed for whoever holds the NFTs (the ledger requires
/// them in the inputs); it only has to be a pure burn under this policy.
pub fn validate_burn(own_policy: PolicyId, tx: Transaction) -> Bool {
  let burned = assets.tokens(tx.mint, own_policy) |> dict.to_pairs
  burned != [] && list.all(burned, fn(Pair(_, quantity)) { quantity < 0 })
}

/// The vault holds ada and the scheduled assets only.
fn only_bundle_assets(vault: Output, bundle: List<VestedAsset>) -> Bool {
  list.all(
    assets.flatten(vault.value),
    fn(entry) {
      let (policy, name, _) = entry
      policy == assets.ada_policy_id || list.any(
        bundle,
        fn(a) { a.policy == policy && a.name == name },
      )
    },
  )
}

fn creation_fee_paid(
  params: LefturParams,
  bundle: List<VestedAsset>,
  seed: OutputReference,
  outputs: List<Output>,
) -> Bool {
  let tag = InlineDatum(seed)
  list.all(
    bundle,
    fn(asset) {
      let fee = protocol.fee_of(asset.total, params.create_fee_bps)
      fee == 0 || protocol.paid_to(
        outputs,
        params.treasury,
        tag,
        asset.policy,
        asset.name,
      ) >= fee
    },
  )
}

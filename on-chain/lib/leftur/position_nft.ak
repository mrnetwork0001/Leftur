//// Position NFT minting policy logic.
////
//// The policy is the `mint` handler of the vault script, so the NFT's policy id
//// IS the vault's script hash. Minting a Position NFT therefore proves, in the
//// same transaction, that a well-formed vault was opened for it: a Position
//// NFT under this policy can never exist without its vault.

use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto
use aiken/primitive/bytearray
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Output, OutputReference, Spend, Transaction,
}
use contracts_library/vesting/linear
use contracts_library/vesting/types.{VestedAsset} as vesting_types
use leftur/protocol
use leftur/types.{LefturParams, PositionDatum, SplitPosition, VaultAction}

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
  let v = new_vault(own_policy, vault, name).vesting

  // 4.
  creation_fee_paid(params, v.vesting, seed, outputs)
}

/// A new vault output for the Position NFT `name`: at this script, with an
/// inline `PositionDatum` naming that NFT, a well-formed schedule and bundle,
/// the vault itself as beneficiary, holding every scheduled asset in full and
/// nothing else (in particular not the NFT), and no reference script.
pub fn new_vault(own_policy: PolicyId, vault: Output, name: AssetName) -> PositionDatum {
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
  datum
}

/// The name of the `index`-th Position NFT derived from `ref`: the Blake2b-256
/// hash of the reference's transaction id, its output index (two bytes) and
/// `index` (one byte). `ref` is spent by the minting transaction, which can
/// happen only once, so derived names are unique for ever; a hash cannot
/// collide with a `position_name`, which is a prefix of a transaction id.
pub fn derived_name(ref: OutputReference, index: Int) -> AssetName {
  expect index >= 0 && index < 256
  ref.transaction_id
    |> bytearray.concat(bytearray.from_int_big_endian(ref.output_index, 2))
    |> bytearray.concat(bytearray.from_int_big_endian(index, 1))
    |> crypto.blake2b_256
}

/// The most streams one `CreateMany` may open.
pub const max_batch = 40

/// Validate opening several streams at once (a payroll run):
///
/// 1. the protocol is not paused;
/// 2. `seed` is spent, and the tokens minted under this policy are exactly
///    one `derived_name(seed, i)` for each stream `i`;
/// 3. output `vault_out_ixs[i]` is a `new_vault` for stream `i`'s NFT;
/// 4. for every asset, the treasury receives, in outputs tagged with `seed`,
///    the sum of the creation fees of all streams in that asset.
pub fn validate_create_many(
  params: LefturParams,
  own_policy: PolicyId,
  seed: OutputReference,
  vault_out_ixs: List<Int>,
  tx: Transaction,
) -> Bool {
  let Transaction { inputs, outputs, mint, .. } = tx

  // 1.
  expect !params.paused

  // 2.
  expect list.any(inputs, fn(input) { input.output_reference == seed })
  let count = list.length(vault_out_ixs)
  expect count >= 1 && count <= max_batch
  let minted = mint |> assets.tokens(own_policy) |> dict.to_pairs
  expect list.length(minted) == count

  // 3. Each stream's datum names its own NFT, so no output can back two.
  let bundles =
    list.indexed_map(
      vault_out_ixs,
      fn(i, out_ix) {
        let name = derived_name(seed, i)
        expect assets.quantity_of(mint, own_policy, name) == 1
        expect Some(vault) = list.at(outputs, out_ix)
        new_vault(own_policy, vault, name).vesting.vesting
      },
    )

  // 4.
  let all_assets = list.flat_map(bundles, fn(b) { b })
  let tag = InlineDatum(seed)
  list.all(
    all_assets,
    fn(asset) {
      let owed =
        list.foldl(
          all_assets,
          0,
          fn(other, sum) {
            if other.policy == asset.policy && other.name == asset.name {
              sum + protocol.fee_of(other.total, params.create_fee_bps)
            } else {
              sum
            }
          },
        )
      owed == 0 || protocol.paid_to(
        outputs,
        params.treasury,
        tag,
        asset.policy,
        asset.name,
      ) >= owed
    },
  )
}

/// Validate the mint side of a split: the vault UTxO `vault_ref` is spent with
/// `SplitPosition` (which checks the two new vaults), its Position NFT is
/// burned, and exactly the two derived NFTs are minted.
pub fn validate_split_mint(
  own_policy: PolicyId,
  vault_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(vault_input) =
    list.find(tx.inputs, fn(input) { input.output_reference == vault_ref })
  expect vault_input.output.address.payment_credential == Script(own_policy)
  expect InlineDatum(raw) = vault_input.output.datum
  expect datum: PositionDatum = raw

  // The vault must be running its split rules, not a claim or a recovery.
  expect Some(redeemer) = pairs.get_first(tx.redeemers, Spend(vault_ref))
  expect action: VaultAction = redeemer
  expect SplitPosition { .. } = action

  let minted = tx.mint |> assets.tokens(own_policy) |> dict.to_pairs
  and {
    list.length(minted) == 3,
    assets.quantity_of(tx.mint, own_policy, datum.position) == -1,
    assets.quantity_of(tx.mint, own_policy, derived_name(vault_ref, 0)) == 1,
    assets.quantity_of(tx.mint, own_policy, derived_name(vault_ref, 1)) == 1,
  }
}

/// Burning is always allowed for whoever holds the NFTs (the ledger requires
/// them in the inputs); it only has to be a pure burn under this policy.
pub fn validate_burn(own_policy: PolicyId, tx: Transaction) -> Bool {
  let burned = assets.tokens(tx.mint, own_policy) |> dict.to_pairs
  burned != [] && list.all(burned, fn(Pair(_, quantity)) { quantity < 0 })
}

/// The vault holds ada and the scheduled assets only.
pub fn only_bundle_assets(vault: Output, bundle: List<VestedAsset>) -> Bool {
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

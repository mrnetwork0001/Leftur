//// Reading Leftur's parameters from the contracts-library Settings UTxO, and
//// the fee arithmetic shared by the vault and the market.

use aiken/collection/list
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Datum, Output, Transaction}
use contracts_library/settings/utils.{get_settings_datum}
use leftur/types.{LefturParams, ProtocolSettings}

/// Upper bound on any fee rate Leftur will honour: 10%. Even a compromised
/// settings key cannot set a fee that takes more than this from a user.
pub const max_fee_bps = 1_000

/// Basis-point denominator.
pub const bps_denominator = 10_000

/// Read Leftur's parameters from the reference input holding the settings NFT.
/// Fails if that reference input is missing, its datum is malformed, or a fee
/// rate is out of `[0, max_fee_bps]`.
///
/// `settings_policy` and `settings_token_name` come from validator parameters,
/// never from a datum or redeemer, so a fake Settings UTxO is never read.
pub fn read(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> LefturParams {
  let datum = get_settings_datum(tx, settings_policy, settings_token_name)
  expect ProtocolSettings { params }: ProtocolSettings = datum.current
  expect valid_bps(params.trade_fee_bps)
  expect valid_bps(params.create_fee_bps)
  params
}

pub fn valid_bps(bps: Int) -> Bool {
  bps >= 0 && bps <= max_fee_bps
}

/// Fee on `amount` at `bps` basis points, rounded down.
pub fn fee_of(amount: Int, bps: Int) -> Int {
  amount * bps / bps_denominator
}

/// Total quantity of `(policy, name)` paid to exactly `address` by outputs
/// whose datum is exactly `tag`.
///
/// Tagging every payment with a datum unique to the action it settles (the
/// listing's own output reference, or the stream's seed) means one output can
/// only ever count towards one action: the defence against double satisfaction.
pub fn paid_to(
  outputs: List<Output>,
  address: Address,
  tag: Datum,
  policy: PolicyId,
  name: AssetName,
) -> Int {
  list.foldl(
    outputs,
    0,
    fn(output, total) {
      if output.address == address && output.datum == tag {
        total + assets.quantity_of(output.value, policy, name)
      } else {
        total
      }
    },
  )
}

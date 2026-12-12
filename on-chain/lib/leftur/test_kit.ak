//// Fixtures for the Leftur unit and property tests. Not used by validators.

use aiken/interval.{Interval}
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets.{Assets}
use cardano/transaction.{
  Datum, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting_types
use leftur/types.{
  LefturParams, ListingDatum, OfferDatum, PositionDatum, ProtocolSettings,
}

// ---- identities -------------------------------------------------------------

pub const settings_policy =
  #"11111111111111111111111111111111111111111111111111111111"

pub const settings_name = "settings"

pub const fake_settings_policy =
  #"12121212121212121212121212121212121212121212121212121212"

pub const vault_hash =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const market_hash =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const treasury_key =
  #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

pub const seller_key =
  #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

pub const buyer_key =
  #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

pub const locker_key =
  #"f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0"

pub const token_policy =
  #"77777777777777777777777777777777777777777777777777777777"

pub const token_name = "DJED"

pub fn treasury() -> Address {
  address.from_verification_key(treasury_key)
}

pub fn seller() -> Address {
  address.from_verification_key(seller_key)
}

pub fn buyer() -> Address {
  address.from_verification_key(buyer_key)
}

pub fn vault_address() -> Address {
  address.from_script(vault_hash)
}

pub fn market_address() -> Address {
  address.from_script(market_hash)
}

pub fn ref(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    output_index: index,
  }
}

pub fn seed_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed",
    output_index: 3,
  }
}

// ---- settings ---------------------------------------------------------------

pub fn params(paused: Bool) -> LefturParams {
  LefturParams {
    paused,
    treasury: treasury(),
    trade_fee_bps: 50,
    create_fee_bps: 25,
  }
}

pub fn settings_input_with(policy: ByteArray, p: LefturParams) -> Input {
  let current: Data = ProtocolSettings { params: p }
  Input {
    output_reference: ref(99),
    output: Output {
      address: address.from_script(policy),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(policy, settings_name, 1),
      datum: InlineDatum(SettingsDatum { current, next: None, next_apply: None }),
      reference_script: None,
    },
  }
}

pub fn settings_input(p: LefturParams) -> Input {
  settings_input_with(settings_policy, p)
}

// ---- generic builders -------------------------------------------------------

pub fn output(address: Address, value: Assets, datum: Datum) -> Output {
  Output { address, value, datum, reference_script: None }
}

pub fn input(r: OutputReference, o: Output) -> Input {
  Input { output_reference: r, output: o }
}

pub fn wallet_input(r: OutputReference, owner: Address, value: Assets) -> Input {
  input(r, output(owner, value, NoDatum))
}

pub fn tx() -> Transaction {
  placeholder
}

pub fn with_range(t: Transaction, range: Interval) -> Transaction {
  Transaction { ..t, validity_range: range }
}

// ---- vault fixtures ---------------------------------------------------------

pub const start = 1_000_000

pub const end = 2_000_000

pub const recovery = 3_000_000

/// 1,000 ADA, in lovelace.
pub const total = 1_000_000_000

pub fn position() -> ByteArray {
  // position_name(seed_ref()): output index byte then 31 bytes of tx id.
  #"035eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5e"
}

pub fn ada_bundle(amount: Int) -> List<VestedAsset> {
  [VestedAsset { policy: "", name: "", total: amount }]
}

pub fn position_datum() -> PositionDatum {
  PositionDatum {
    position: position(),
    vesting: VestingDatum {
      beneficiary: Script(vault_hash),
      locker: VerificationKey(locker_key),
      vesting: ada_bundle(total),
      start_time: start,
      end_time: end,
      recovery_time: recovery,
    },
  }
}

pub fn vault_output(datum: PositionDatum, lovelace: Int) -> Output {
  output(vault_address(), assets.from_lovelace(lovelace), InlineDatum(datum))
}

pub fn nft() -> Assets {
  assets.from_asset(vault_hash, position(), 1)
}

// ---- market fixtures --------------------------------------------------------

/// Ask 940 ADA for the stream.
pub const ask = 940_000_000

pub fn listing(expiry: Option<Int>) -> ListingDatum {
  ListingDatum {
    position: position(),
    seller: seller(),
    ask_policy: "",
    ask_name: "",
    ask_amount: ask,
    expiry,
  }
}

pub fn listing_input(r: OutputReference, d: ListingDatum) -> Input {
  input(
    r,
    output(
      market_address(),
      assets.from_lovelace(2_000_000) |> assets.merge(nft()),
      InlineDatum(d),
    ),
  )
}

// ---- offer fixtures ---------------------------------------------------------

pub const offer_hash =
  #"abababababababababababababababababababababababababababab"

pub const bidder_key =
  #"9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a"

pub fn bidder() -> Address {
  address.from_verification_key(bidder_key)
}

pub fn offer_address() -> Address {
  address.from_script(offer_hash)
}

/// Offer 900 ADA for the stream.
pub const bid = 900_000_000

pub fn offer(expiry: Option<Int>) -> OfferDatum {
  OfferDatum {
    position_policy: vault_hash,
    position: position(),
    bidder: bidder(),
    offer_policy: "",
    offer_name: "",
    offer_amount: bid,
    expiry,
  }
}

pub fn offer_input(r: OutputReference, d: OfferDatum) -> Input {
  input(r, output(offer_address(), assets.from_lovelace(bid), InlineDatum(d)))
}

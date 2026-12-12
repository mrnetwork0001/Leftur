//// On-chain types shared by the Leftur validators. See `spec/leftur.md`.

use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}
use contracts_library/vesting/types.{VestingDatum}

// ---------------------------------------------------------------------------
// Protocol settings (stored in a contracts-library Settings UTxO)
// ---------------------------------------------------------------------------

/// Leftur's protocol parameters.
pub type LefturParams {
  /// While `True`, no new stream can be created and no listing can be bought.
  /// Claims, recoveries and cancels are NEVER paused: users can always reach
  /// their own funds.
  paused: Bool,
  /// Where creation and trade fees are paid.
  treasury: Address,
  /// Fee on every marketplace sale, in basis points of the ask (50 = 0.5%).
  trade_fee_bps: Int,
  /// Fee on every new stream, in basis points of each locked asset (25 = 0.25%).
  create_fee_bps: Int,
}

/// The value held in the Settings datum's `current` field. The
/// contracts-library `settings_typed` validator only admits values shaped
/// `Constr(0, [_])`, so the parameters are wrapped in one field.
pub type ProtocolSettings {
  params: LefturParams,
}

// ---------------------------------------------------------------------------
// Vault (position NFT policy + vesting vault, one script)
// ---------------------------------------------------------------------------

/// Datum of a vault UTxO: the contracts-library `VestingDatum` plus the name of
/// the Position NFT that controls it. Immutable: every continuing output must
/// reproduce it byte for byte (enforced by `linear.validate_claim`).
pub type PositionDatum {
  /// Asset name of the Position NFT under the vault's own policy.
  position: AssetName,
  /// Schedule, bundle, locker and recovery time. `beneficiary` is always the
  /// vault script's own credential (checked at mint).
  vesting: VestingDatum,
}

/// Redeemer of the vault's `mint` handler (the Position NFT policy).
pub type PositionAction {
  /// Open a new stream. `seed` is a UTxO the transaction spends (it makes the
  /// NFT unique); `vault_out_ix` is the index of the new vault output.
  Create { seed: OutputReference, vault_out_ix: Int }
  /// Burn one or more Position NFTs.
  Burn
  /// Open several streams in one transaction (a payroll run). `seed` is spent;
  /// stream `i` gets the NFT `derived_name(seed, i)` and the vault output at
  /// `vault_out_ixs[i]`.
  CreateMany { seed: OutputReference, vault_out_ixs: List<Int> }
  /// Split the stream held in the vault UTxO `vault_ref` in two: burns its
  /// Position NFT and mints one for each part. The vault's `SplitPosition`
  /// spend carries the rules.
  MintSplit { vault_ref: OutputReference }
}

/// Redeemer of the vault's `spend` handler. `ClaimVested` and
/// `RecoverRemainder` have the constructor indices of contracts-library's
/// `VestingRedeemer` (`Claim`, `Cancel`) and are handed to it unmodified.
pub type VaultAction {
  /// The Position NFT holder takes what has vested.
  ClaimVested
  /// After the recovery time, the stream's creator takes what is left.
  RecoverRemainder
  /// The Position NFT holder splits the stream into two streams with the same
  /// schedule, whose totals add up to the original's. `first_out_ix` and
  /// `second_out_ix` are the indices of the two new vault outputs.
  SplitPosition { first_out_ix: Int, second_out_ix: Int }
}

// ---------------------------------------------------------------------------
// Market
// ---------------------------------------------------------------------------

/// Datum of a listing UTxO, which holds the Position NFT for sale.
pub type ListingDatum {
  /// Position NFT asset name, for indexers. The validator does not rely on it.
  position: AssetName,
  /// Where the sale proceeds go; its payment key may cancel the listing.
  seller: Address,
  /// What the seller asks for. `("", "")` is ADA (lovelace).
  ask_policy: PolicyId,
  ask_name: AssetName,
  ask_amount: Int,
  /// Optional POSIX-ms deadline after which the listing can no longer be bought.
  expiry: Option<Int>,
}

/// Redeemer of the market validator.
pub type MarketAction {
  Buy
  Cancel
}

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

/// Datum of an offer UTxO, which holds the funds a bidder offers for one
/// Position NFT.
pub type OfferDatum {
  /// The Position NFT wanted: the vault's policy id and the position's name.
  position_policy: PolicyId,
  position: AssetName,
  /// Who receives the Position NFT; its payment key may withdraw the offer.
  bidder: Address,
  /// What is offered. `("", "")` is ADA (lovelace).
  offer_policy: PolicyId,
  offer_name: AssetName,
  offer_amount: Int,
  /// Optional POSIX-ms deadline after which the offer can no longer be accepted.
  expiry: Option<Int>,
}

/// Redeemer of the offer validator.
pub type OfferAction {
  /// The Position NFT's holder takes the offer: the NFT goes to the bidder,
  /// the trade fee to the treasury, the rest to whoever accepts.
  Accept
  /// The bidder takes the funds back.
  Withdraw
}

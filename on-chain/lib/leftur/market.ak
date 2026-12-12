//// Atomic discount-swap marketplace logic.

use aiken/collection/list
use aiken/interval
use cardano/address.{VerificationKey}
use cardano/transaction.{InlineDatum, OutputReference, Transaction}
use leftur/protocol
use leftur/types.{LefturParams, ListingDatum}

/// Validate buying the listing `own_ref`:
///
/// - the protocol is not paused and the listing has not expired (the whole
///   validity range lies before `expiry`);
/// - the seller receives at least `ask_amount - fee` of the ask asset, and the
///   treasury at least `fee`, where `fee = ask_amount * trade_fee_bps / 10_000`
///   is read from the Settings reference input;
/// - both payments are in outputs tagged with `own_ref` as inline datum, so a
///   payment can settle only this listing (no double satisfaction).
///
/// Where the Position NFT goes is the buyer's business.
pub fn validate_buy(
  params: LefturParams,
  datum: ListingDatum,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect !params.paused
  expect datum.ask_amount > 0
  expect
    when datum.expiry is {
      None -> True
      Some(deadline) -> interval.is_entirely_before(tx.validity_range, deadline)
    }

  let fee = protocol.fee_of(datum.ask_amount, params.trade_fee_bps)
  let tag = InlineDatum(own_ref)
  let paid = fn(address) {
    protocol.paid_to(
      tx.outputs,
      address,
      tag,
      datum.ask_policy,
      datum.ask_name,
    )
  }

  // A seller who is also the treasury is owed both parts at one address;
  // counting the same outputs once for each would let a buyer skip the fee.
  if datum.seller == params.treasury {
    paid(datum.seller) >= datum.ask_amount
  } else {
    and {
      paid(datum.seller) >= datum.ask_amount - fee,
      fee == 0 || paid(params.treasury) >= fee,
    }
  }
}

/// Only the seller (the payment key of `seller`) may cancel and reclaim the
/// Position NFT. Never paused.
pub fn validate_cancel(datum: ListingDatum, tx: Transaction) -> Bool {
  expect VerificationKey(seller_key) = datum.seller.payment_credential
  list.has(tx.extra_signatories, seller_key)
}

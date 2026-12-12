//// Offers: a bidder locks funds for one Position NFT; its holder may take them.

use aiken/collection/list
use aiken/interval
use cardano/address.{VerificationKey}
use cardano/transaction.{InlineDatum, OutputReference, Transaction}
use leftur/protocol
use leftur/types.{LefturParams, OfferDatum}

/// Validate accepting the offer `own_ref`:
///
/// - the protocol is not paused and the offer has not expired (the whole
///   validity range lies before `expiry`);
/// - the bidder receives the Position NFT named in the datum, and the
///   treasury at least `fee = offer_amount * trade_fee_bps / 10_000` of the
///   offered asset, read from the Settings reference input;
/// - both are in outputs tagged with `own_ref` as inline datum, so one NFT or
///   one fee payment can settle only this offer (no double satisfaction).
///
/// Whatever else the offer UTxO holds goes wherever the accepting transaction
/// sends it: that is the seller's proceeds. Only someone who can spend the
/// Position NFT can deliver it, so no signature is checked.
///
/// What the bidder buys is fixed by the NFT's name: a position's schedule and
/// total never change (a split burns the NFT and mints new names). Before it
/// accepts, the holder may still claim what has vested, so an offer is for the
/// stream's unvested remainder at the time it is accepted; `expiry` bounds it.
pub fn validate_accept(
  params: LefturParams,
  datum: OfferDatum,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect !params.paused
  expect datum.offer_amount > 0
  expect
    when datum.expiry is {
      None -> True
      Some(deadline) -> interval.is_entirely_before(tx.validity_range, deadline)
    }

  let fee = protocol.fee_of(datum.offer_amount, params.trade_fee_bps)
  let tag = InlineDatum(own_ref)

  and {
    protocol.paid_to(
      tx.outputs,
      datum.bidder,
      tag,
      datum.position_policy,
      datum.position,
    ) >= 1,
    fee == 0 || protocol.paid_to(
      tx.outputs,
      params.treasury,
      tag,
      datum.offer_policy,
      datum.offer_name,
    ) >= fee,
  }
}

/// Only the bidder (the payment key of `bidder`) may withdraw the offer.
/// Never paused.
pub fn validate_withdraw(datum: OfferDatum, tx: Transaction) -> Bool {
  expect VerificationKey(bidder_key) = datum.bidder.payment_credential
  list.has(tx.extra_signatories, bidder_key)
}

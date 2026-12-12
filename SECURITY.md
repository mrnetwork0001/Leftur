# Security

Leftur's threat model, how each threat is mitigated on-chain, and the tests
that prove it. All tests are in `on-chain/validators/*.ak` and run with
`just test-on-chain` (`aiken check`). They exercise the real validator
handlers against full `Transaction` values. A test prefixed `prop_` is a
property test, run against 100 random cases by default.

The protocol is specified in [`spec/leftur.md`](spec/leftur.md).

## Assumptions

- **contracts-library is trusted.** Leftur uses `vesting/linear` and
  `settings` unmodified. The library is a pre-release beta. Its versions are pinned in `on-chain/aiken.toml` and
  `off-chain/package.json`.
- **The Settings admin is trusted for parameters, within limits.** The admin
  can change the treasury address and the fee rates, and can pause. The
  validators cap each fee at 10 %. Pausing never blocks claims, cancels or
  recovery, so the admin can never freeze or seize a user's funds.
- **The sponsor can recover after `recovery_time`.** This is the library's
  rule: after `recovery_time`, the `locker` can take back whatever is still in
  the vault. The SDK sets `recovery_time = end + 90 days` by default. The app
  shows the date on every listing and position. Holders must claim before it.

## Threats, mitigations and tests

### 1. Double satisfaction on the market

**Attack:** buy two listings with the same seller and ask in one transaction,
with a single payment output that each listing's validator counts as its own.

**Mitigation:** a payment counts only when its output carries the listing's
own output reference as inline datum (`protocol.paid_to`). Each listing has a
unique output reference, so each one needs its own payment. Creation-fee
outputs are tagged the same way, with the stream's `seed`.

**Tests:**
- `market_one_payment_cannot_settle_two_listings`
- `market_untagged_payment_fails`
- `create_with_untagged_fee_fails`

### 2. Over-claiming and time manipulation

**Attack:** claim more than has vested, or pick a validity range that makes
"now" look later than it is.

**Mitigation:** the library's `linear.validate_claim` computes the vested
amount at the validity range's finite **lower** bound. The real inclusion time
is always at or after that bound, so a claimant can only understate time. An
unbounded lower bound is rejected. Every asset's remainder, `total − vested`,
must stay in the continuation. Amounts are floored, so nothing is ever
over-released.

**Tests:**
- `vault_over_claim_by_one_lovelace_fails`
- `vault_claim_with_unbounded_validity_range_fails`
- `vault_claim_uses_lower_bound_not_upper_bound`
- `vault_claim_before_start_keeps_everything`
- `prop_vault_claim_exact_vested_amount_succeeds`
- `prop_vault_claim_one_more_than_vested_fails`
- `prop_vested_is_monotonic`

### 3. Fee bypass

**Attack:** skip the protocol fee, underpay it, send it elsewhere, or
reference a fake Settings UTxO with a 0 % fee.

**Mitigation:**
- Both validators read the parameters through contracts-library's
  `get_settings_datum`. It requires the reference input that holds the
  Settings NFT, and the NFT's policy and name are **validator parameters**, so
  a counterfeit Settings UTxO is never read.
- The fee must be paid in full to the stored treasury address, tagged as in
  threat 1.
- A fee rate outside `[0, 10 %]` makes the transaction fail.

**Tests:**
- `market_buy_underpaying_fee_fails`
- `market_buy_paying_fee_to_wrong_address_fails`
- `market_buy_without_settings_reference_fails`
- `market_buy_with_counterfeit_zero_fee_settings_fails`
- `market_buy_with_out_of_range_fee_setting_fails`
- `create_with_underpaid_fee_fails`
- `create_without_settings_reference_fails`
- `create_with_counterfeit_settings_fails`
- `create_with_out_of_range_fee_setting_fails`
- `prop_fee_split_is_exact`
- `prop_market_buy_exact_split_succeeds`
- `prop_market_buy_short_fee_fails`
- `prop_create_fee_exact_is_accepted`
- `prop_create_fee_short_is_rejected`

### 4. Datum tampering on a partial claim

**Attack:** in the continuation of a partial claim, rewrite the schedule (for
example, move `end_time` earlier) or swap in another position, so that later
claims release more.

**Mitigation:** the continuation must reproduce the input's full address
(payment and stake credential) and its **exact** inline datum. That datum
holds the schedule, the bundle and the Position NFT name. Only the value can
decrease. Each vault input needs its own continuation, so two streams cannot
be merged into one.

**Tests:**
- `vault_continuation_with_tampered_end_time_fails`
- `vault_continuation_with_swapped_position_fails`
- `vault_continuation_at_other_stake_address_fails`
- `vault_two_instances_cannot_merge_into_one_continuation`

### 5. Unauthorized cancel or theft of a listing

**Attack:** someone other than the seller cancels a listing and takes the
Position NFT.

**Mitigation:** `Cancel` requires the signature of the seller address's
payment key in `extra_signatories`. `Buy` is the only other way to spend a
listing, and it pays the seller.

**Tests:**
- `market_cancel_by_seller`
- `market_cancel_without_signature_fails`
- `market_cancel_by_buyer_fails`
- `market_buy_underpaying_seller_fails`

### 6. Claiming without the Position NFT

**Attack:** claim someone else's stream, or use an NFT from another stream.

**Mitigation:** before `end_time`, an input must hold the NFT whose policy is
the vault's own hash and whose name is in the datum. An input can only be
spent with its owner's authorization.

**Tests:**
- `vault_claim_without_position_nft_fails`
- `vault_claim_with_wrong_nft_fails`
- `vault_partial_claim_with_position_nft`

### 7. Orphaned or counterfeit Position NFTs

**Attack:**
- mint an NFT without funding a vault, or mint two;
- reuse a name;
- put the NFT inside its own vault, making the stream unclaimable;
- leave a live NFT behind after the stream is empty.

**Mitigation:** the policy is the vault's own `mint` handler. It requires:

- the `seed` UTxO is spent, which makes the name unique;
- exactly one token is minted, with the derived name;
- a vault output at this script, with a well-formed schedule and bundle,
  fully funded;
- the vault holds only ADA and bundle assets, so not the NFT;
- the datum names this NFT, and the beneficiary is the vault itself.

The final claim, at or after `end_time`, must burn the NFT.

**Tests:**
- `create_without_spending_seed_fails`
- `create_with_wrong_name_fails`
- `create_minting_two_tokens_fails`
- `create_minting_a_second_name_fails`
- `create_underfunded_vault_fails`
- `create_vault_at_foreign_script_fails`
- `create_with_nft_inside_vault_fails`
- `create_with_datum_for_other_position_fails`
- `create_with_start_after_end_fails`
- `create_with_recovery_before_end_fails`
- `create_with_key_beneficiary_fails`
- `create_with_empty_bundle_fails`
- `vault_final_claim_with_burn`
- `vault_final_claim_without_burn_fails`
- `burn_that_mints_fails`

### 8. Stale or expired listings, pause abuse and early recovery

**Mitigation:**
- A listing with an expiry can only be bought by a transaction whose whole
  validity range is before the deadline. An open-ended range is rejected.
- Pausing blocks only `Create` and `Buy`.
- Recovery needs the locker's signature and a validity range entirely after
  `recovery_time`.

**Tests:**
- `market_buy_before_expiry`
- `market_buy_after_expiry_fails`
- `market_buy_expiring_listing_with_open_range_fails`
- `market_buy_while_paused_fails`
- `create_while_paused_fails`
- `market_cancel_is_allowed_while_paused`
- `vault_recover_by_locker_after_recovery_time`
- `vault_recover_before_recovery_time_fails`
- `vault_recover_by_non_locker_fails`

### 9. A sale by the treasury itself

**Attack:** the listing's seller is the treasury address. The seller's payment
and the fee are then owed at one address, and counting the same tagged outputs
once for each would let a buyer pay `ask − fee` in total.

**Mitigation:** when `seller == treasury`, the market requires the whole ask at
that address. This was found by the app's Attack lab, whose dry-run of a
one-lovelace-short fee was accepted on such a listing; the validator was fixed
and redeployed.

**Tests:**
- `market_buy_from_treasury_seller_skipping_fee_fails`
- `market_buy_from_treasury_seller_paying_in_full`

### 10. Batch creation (payroll)

**Attack:** open several streams in one transaction and pay one stream's fee
for all of them, back two Position NFTs with one vault, underfund a vault, or
mint extra or vanity-named NFTs alongside the batch.

**Mitigation:** `CreateMany` derives every NFT name from the spent `seed` and
the stream's index, requires the minted set to be exactly those names, checks
each vault output against the same rules as a single `Create` (its datum names
its own NFT, so an output cannot serve two), and requires the treasury to
receive the **sum** of all the streams' fees per asset, tagged with `seed`.

**Tests:**
- `create_many_paying_only_one_streams_fee_fails`
- `create_many_fee_one_lovelace_short_fails`
- `create_many_reusing_one_vault_for_two_nfts_fails`
- `create_many_with_an_underfunded_vault_fails`
- `create_many_minting_an_extra_nft_fails`
- `create_many_minting_a_vanity_name_fails`
- `create_many_minting_two_of_one_nft_fails`
- `create_many_without_spending_seed_fails`
- `create_many_with_swapped_datums_fails`
- `create_many_while_paused_fails`
- `prop_create_many_fee_sum_is_accepted`
- `prop_create_many_fee_short_is_rejected`

### 11. Splitting a position

**Attack:** use a split to take funds out of the vault, inflate the two parts'
totals so more vests than was locked, give one part less than its share,
shorten the schedule, change who can recover, or mint the two new NFTs without
a real split.

**Mitigation:** the vault's `SplitPosition` requires both parts at the vault's
own address with the same schedule, locker and recovery time, totals that are
positive and add up exactly, and locked funds shared in proportion (floored
for the first part, the rest for the second, so nothing is lost). The original
NFT must be burned. The mint side (`MintSplit`) only passes when the named
vault input is really spent with `SplitPosition`, and allows exactly the burn
and the two derived names.

**Tests:**
- `split_with_inflated_totals_fails`
- `split_keeping_one_lovelace_fails`
- `split_with_unfair_shares_fails`
- `split_with_a_zero_part_fails`
- `split_with_an_earlier_end_time_fails`
- `split_changing_the_locker_fails`
- `split_sending_a_part_out_of_the_vault_fails`
- `split_without_burning_the_position_fails`
- `split_using_one_output_twice_fails`
- `split_with_a_vanity_name_fails`
- `split_mint_while_the_vault_only_claims_fails`
- `split_mint_for_a_wallet_utxo_fails`
- `split_mint_with_an_extra_nft_fails`
- `split_mint_without_the_burn_fails`
- `prop_split_proportional_shares_are_accepted`
- `prop_split_losing_one_lovelace_is_rejected`

### 12. Offers

**Attack:** take an offer's funds without delivering the Position NFT, deliver
a different or counterfeit NFT, send the NFT somewhere other than the bidder,
settle two offers with one NFT, skip or redirect the fee, accept after expiry,
or withdraw someone else's offer.

**Mitigation:** `Accept` requires the exact `(policy, name)` token in an output
to the bidder, and the fee in an output to the treasury, both tagged with the
offer's own output reference, so one delivery settles one offer. The fee rate
comes from the authenticated Settings UTxO. An expiring offer needs a validity
range that ends before the deadline. `Withdraw` needs the bidder's signature.
Because a split burns the NFT, the position behind a name cannot be swapped
for a smaller one after the offer is made.

**Tests:**
- `offer_accept_without_delivering_the_nft_fails`
- `offer_accept_sending_the_nft_elsewhere_fails`
- `offer_accept_delivering_another_position_fails`
- `offer_accept_delivering_a_counterfeit_nft_fails`
- `offer_accept_underpaying_fee_fails`
- `offer_accept_paying_fee_to_the_seller_fails`
- `offer_one_nft_cannot_settle_two_offers`
- `offer_accept_with_untagged_nft_fails`
- `offer_accept_with_counterfeit_zero_fee_settings_fails`
- `offer_accept_after_expiry_fails`
- `offer_accept_with_unbounded_range_on_expiring_offer_fails`
- `offer_with_zero_amount_cannot_be_accepted`
- `offer_accept_while_paused_fails`
- `offer_withdraw_without_signature_fails`
- `offer_withdraw_by_seller_fails`
- `prop_offer_fee_exact_is_accepted`
- `prop_offer_fee_short_is_rejected`

## End-to-end

`off-chain/src/lifecycle.integration.test.ts` runs the whole lifecycle with
real transactions on a Yaci DevKit devnet, as part of `just test`. It checks:

- the treasury received the trade fee, on the sale and on the accepted offer;
- a batch opens two streams, one is split in two, one half is sold through an
  accepted offer, and a second offer is withdrawn;
- every stream is closed and every Position NFT burned at the end.

## Known limitations

- The seller address must have a key payment credential to cancel. A listing
  from a script address can still be bought, but cannot be cancelled.
- An offer is for the position as it stands when accepted: the holder can
  claim what has vested first. Bidders should set short expiries; the app
  shows this next to the offer form.
- An ADA output cannot be smaller than the ledger minimum (about 1 ADA). The
  SDK pays fee outputs of at least 1.5 ADA, so on a small ADA trade the
  treasury receives more than the 0.5 % the validator requires. The validator
  itself only requires the percentage.
- The Position NFT's CIP-25 metadata (name, picture, amount) is written at
  mint and is informational. The validators never read it, and it shows the
  stream's size at mint, not what is still locked.
- The market does not check where the bought NFT goes. Sending it anywhere is
  the buyer's choice, and the SDK sends it to the buyer.
- Hackathon software, built on a pre-release library.

## Reporting

Please report vulnerabilities privately through GitHub's **Report a
vulnerability** (Security tab) rather than in a public issue.

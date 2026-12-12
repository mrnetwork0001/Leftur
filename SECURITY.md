# Security

Leftur's threat model, how each threat is mitigated on-chain, and the tests
that prove it. All tests are in `on-chain/validators/*.ak` and run with
`just test-on-chain` (`aiken check`). They exercise the real validator
handlers against full `Transaction` values. A test prefixed `prop_` is a
property test, run against 100 random cases by default.

The protocol is specified in [`spec/leftur.md`](spec/leftur.md).

## Assumptions

- **contracts-library is trusted.** Leftur uses `vesting/linear` and
  `settings` unmodified. The library is a pre-release beta and has not been
  audited. Its versions are pinned in `on-chain/aiken.toml` and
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

## End-to-end

`off-chain/src/lifecycle.integration.test.ts` runs the whole lifecycle with
real transactions on a Yaci DevKit devnet, as part of `just test`. It checks:

- the treasury received the exact trade fee;
- the stream is closed;
- the Position NFT was burned.

## Known limitations

- The seller address must have a key payment credential to cancel. A listing
  from a script address can still be bought, but cannot be cancelled.
- The market does not check where the bought NFT goes. Sending it anywhere is
  the buyer's choice, and the SDK sends it to the buyer.
- Testnet software: it is not audited.

## Reporting

Please report vulnerabilities privately through GitHub's **Report a
vulnerability** (Security tab) rather than in a public issue.

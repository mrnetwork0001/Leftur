# Leftur protocol

## Overview

Leftur turns a linear vesting stream into a transferable asset. A **sponsor**
locks ADA or a native asset in a vault that vests linearly between `start` and
`end`, and mints a 1-of-1 **Position NFT** for it. Whoever holds the NFT can
claim what has vested. The holder can sell the NFT on Leftur's **market** for
an asking price paid in any asset. The buyer pays below the stream's face
value and earns the discount as the stream vests.

Two pieces come from IOG's
[contracts-library](https://github.com/input-output-hk/contracts-library):

- `vesting/linear` does the unlock arithmetic and the continuing-output rules
  for every claim and recovery. Leftur calls it unmodified.
- `settings` (`settings_typed`) is a Settings UTxO holding Leftur's parameters:
  the pause flag, the treasury address and both fee rates. Its NFT
  authenticates it.

## Actors

| Actor    | Role |
|----------|------|
| Sponsor  | Creates a stream: locks the assets, pays the creation fee, and becomes the stream's `locker`. |
| Holder   | Holds the Position NFT: claims vested assets, lists the NFT, or burns it on the final claim. |
| Seller   | A holder who has listed the NFT. May cancel the listing at any time. |
| Buyer    | Pays the asking price and receives the NFT. |
| Admin    | Owns the Settings instance: proposes and applies parameter changes and the pause flag. |
| Treasury | The address in Settings that receives fees. |

## Assets

- **Position NFT**: quantity 1 under the vault script's policy. The vault's
  `mint` handler is the policy, so the NFT's policy ID equals the vault's
  script hash. The asset name is `position_name(seed)`: one byte holding the
  seed's output index, followed by the first 31 bytes of the seed's transaction
  id. A UTxO can be spent only once, so the name is unique.
- **Locked bundle**: the assets in a vault UTxO. The MVP frontend and CLI lock
  one asset. The validator accepts any well-formed bundle (assets in strictly
  ascending order, each `total > 0`).
- **Settings NFT**: issued by contracts-library. Its policy ID and token name
  are parameters of both Leftur validators.

## Parameters (Settings datum `current`)

```
ProtocolSettings { params: LefturParams {
  paused:         Bool,     -- blocks Create and Buy only
  treasury:       Address,  -- where fees go
  trade_fee_bps:  Int,      -- default 50  (0.50 % of the ask)
  create_fee_bps: Int,      -- default 25  (0.25 % of each locked asset)
} }
```

The validators reject either fee above `max_fee_bps = 1000` (10 %). The cap
holds even if the Settings key is compromised.

## Validators

### `leftur_vault.vault(settings_policy, settings_token_name)`

#### `mint` (Position NFT policy)

| Redeemer | Rules |
|----------|-------|
| `Create { seed, vault_out_ix }` | Settings is read from a reference input holding the Settings NFT, and `paused` is false. The tx spends `seed`. Exactly one token is minted under this policy, named `position_name(seed)`. The output at index `vault_out_ix`:<ul><li>is at this script;</li><li>has an inline `PositionDatum` with `position == name` and `beneficiary == Script(own hash)`;</li><li>satisfies `start < end < recovery`;</li><li>has a non-empty, well-formed bundle;</li><li>holds every bundle asset in full, and only ADA and bundle assets (not the NFT);</li><li>has no reference script.</li></ul>For each bundle asset, the treasury receives at least `total * create_fee_bps / 10000` in outputs whose inline datum is `seed`. |
| `Burn` | Every quantity minted under this policy is negative. |
| `CreateMany { seed, vault_out_ixs }` | A payroll run: several streams in one transaction. Settings is read as for `Create`, and `paused` is false. The tx spends `seed`. There are between 1 and 40 streams. The tokens minted under this policy are exactly one `derived_name(seed, i)` for each stream `i`. Output `vault_out_ixs[i]` passes every `Create` vault rule for stream `i`'s NFT (its datum names its own NFT, so one output cannot back two). For each asset, the treasury receives, in outputs whose inline datum is `seed`, at least the sum over all streams of `total * create_fee_bps / 10000`. |
| `MintSplit { vault_ref }` | The mint side of a split. The input `vault_ref` is at this script and is spent with `SplitPosition` (read from the transaction's redeemers), so the vault's split rules run. Exactly three tokens change under this policy: the vault's Position NFT is burned (−1), and `derived_name(vault_ref, 0)` and `derived_name(vault_ref, 1)` are minted (+1 each). |

`derived_name(ref, i)` is the Blake2b-256 hash of `ref`'s transaction id, its
output index (two bytes) and `i` (one byte). `ref` is spent by the minting
transaction, so a derived name can never be minted twice, and a hash cannot
collide with a `position_name`, which is a prefix of a transaction id.

#### `spend` (vesting vault)

Datum: `PositionDatum { position, vesting: VestingDatum }`, where `VestingDatum`
is the library's type (`beneficiary`, `locker`, `vesting`, `start_time`,
`end_time`, `recovery_time`).

| Redeemer | Rules |
|----------|-------|
| `ClaimVested` | The validity range needs a finite lower bound `now`. If `now < end_time`, some input holds the Position NFT. If `now >= end_time`, the NFT is burned (−1) in this tx. Leftur then calls `linear.validate_claim` with the vault's approval presented as a `Script(own hash)` withdrawal entry. The library enforces: a well-formed schedule and bundle; for each asset, `total − vested(now)` stays in a continuing output at the same full address with the same inline datum; one continuation per input (no merging); continuations carry no extra tokens and no reference script. |
| `RecoverRemainder` | `linear.validate_cancel`: the `locker` key signs, and the whole validity range is after `recovery_time`. |
| `SplitPosition { first_out_ix, second_out_ix }` | Turns one position into two, so part of a stream can be sold. The Position NFT is burned and the two derived NFTs are minted (the mint policy runs `MintSplit`). The two outputs are distinct, sit at the vault input's full address, carry no reference script and no tokens outside the bundle, and repeat the beneficiary, locker, start, end and recovery time. Asset by asset, the two parts' totals are positive and add up to the original total, and what is still locked is shared in proportion: the first part holds at least `floor(locked * total_1 / total)`, the second at least the rest. No fee, never paused. Because a split burns the NFT, the schedule and total behind a Position NFT name never change. |

`vested(now) = total * (now − start) / (end − start)`, floored and clamped to
`[0, total]`.

### `leftur_market.market(settings_policy, settings_token_name)`

Datum: `ListingDatum { position, seller: Address, ask_policy, ask_name,
ask_amount, expiry: Option<Int> }`.

| Redeemer | Rules |
|----------|-------|
| `Buy` | Settings is read as above, and `paused` is false. `ask_amount > 0`. If `expiry` is set, the whole validity range is before it. With `fee = ask_amount * trade_fee_bps / 10000`, the outputs whose inline datum is this listing's own output reference pay `seller` at least `ask_amount − fee` of the ask asset, and pay the treasury at least `fee` (skipped when `fee == 0`). Where the NFT goes is up to the buyer. |
| `Cancel` | The seller's payment key signs. The seller address must have a key payment credential. Never paused. |

### `leftur_offer.offer(settings_policy, settings_token_name)`

Datum: `OfferDatum { position_policy, position, bidder: Address, offer_policy,
offer_name, offer_amount, expiry: Option<Int> }`. A bidder locks the offered
funds at this script for one Position NFT.

| Redeemer | Rules |
|----------|-------|
| `Accept` | Settings is read as above, and `paused` is false. `offer_amount > 0`. If `expiry` is set, the whole validity range is before it. With `fee = offer_amount * trade_fee_bps / 10000`, the outputs whose inline datum is this offer's own output reference deliver at least one `(position_policy, position)` token to `bidder` and at least `fee` of the offered asset to the treasury (skipped when `fee == 0`). The rest of the offer goes wherever the accepting transaction sends it: that is the seller's proceeds. No signature is checked, since only someone who can spend the Position NFT can deliver it. |
| `Withdraw` | The bidder's payment key signs. Never paused. |

An offer buys the position as it stands when accepted. The holder may claim
what has vested first, so the bidder receives the unvested remainder at that
time; `expiry` bounds how long the bid stays open.

## Transactions

| Step | Inputs | Mint | Outputs | Reference inputs |
|------|--------|------|---------|------------------|
| Create | sponsor wallet (includes `seed`) | +1 Position NFT (`Create`) | vault (bundle + datum); NFT → recipient; fee → treasury tagged `seed` | Settings |
| Claim | vault (`ClaimVested`); holder's NFT UTxO | — | continuation; vested → holder; NFT → holder | — |
| Final claim | vault (`ClaimVested`); NFT UTxO | −1 NFT (`Burn`) | everything → holder | — |
| List | holder wallet with NFT | — | listing (NFT + `ListingDatum`) at market | — |
| Buy | listing (`Buy`); buyer wallet | — | NFT → buyer; `ask − fee` plus the listing's ADA deposit → seller and `fee` → treasury, both tagged with the listing's out ref | Settings |
| Cancel | listing (`Cancel`), seller signs | — | NFT → seller | — |
| Recover | vault (`RecoverRemainder`), locker signs, after `recovery_time` | — | remainder → locker | — |
| Batch create | sponsor wallet (includes `seed`) | +1 NFT per stream (`CreateMany`) | one vault per stream; each NFT → its recipient; one fee output per asset → treasury tagged `seed` | Settings |
| Split | vault (`SplitPosition`); holder's NFT UTxO | −1 NFT, +2 derived NFTs (`MintSplit`) | two vaults with the same schedule; both NFTs → holder | — |
| Offer | bidder wallet | — | offer (funds + `OfferDatum`) at the offer script | — |
| Accept offer | offer (`Accept`); holder's NFT UTxO | — | NFT → bidder and `fee` → treasury, both tagged with the offer's out ref; the rest → holder | Settings |
| Withdraw offer | offer (`Withdraw`), bidder signs | — | funds → bidder | — |

## Invariants

1. A Position NFT exists only alongside a correctly funded vault created in
   the same transaction, and each one is unique.
2. No claim releases more than `vested(now)` of any asset. Every continuation
   reproduces the vault's address and datum exactly.
3. Only the NFT holder can claim before `end_time`. Only a claim that burns
   the NFT can empty the vault.
4. Every creation (single or batch), every sale and every accepted offer pays the treasury the fee rate read from the
   authenticated Settings UTxO, capped at 10 %.
5. One payment output settles at most one listing or one creation.
6. Only the seller can cancel a listing.
7. Pausing never blocks claims, cancels, recovery, splits or offer
   withdrawals.
8. **Trust assumption:** after `recovery_time` the sponsor can take back
   whatever has not been claimed. The SDK defaults `recovery_time` to
   `end + 90 days`, and the app shows that date. Holders and buyers must claim
   before it.
9. A split conserves value: the two parts' totals add up to the original, and
   neither part holds less than its proportional share of what is locked.
10. A Position NFT name stands for one schedule and one total for ever, so an
    offer made for a name cannot be answered with a smaller position.
11. One Position NFT delivery or one fee output settles at most one offer.

# Leftur in five minutes

A walkthrough of the whole Leftur lifecycle on Cardano Preprod in the browser:
create a stream, claim from it, list it, and buy it from a second wallet,
then payroll, partial sales, offers and the attack lab. No browser extension
is needed.

## 1. Start the app (about 1 minute)

```bash
just frontend        # builds everything, then serves http://localhost:5173
```

1. Open http://localhost:5173.
2. Go to **Proof** (`/verify`).
3. Paste a free Blockfrost Preprod project id (from
   [blockfrost.io](https://blockfrost.io)) or a Koios token, and click
   **Save provider**.

The same page lists:

- the deployed script addresses and policy IDs;
- the contracts-library Settings UTxO;
- a Cardanoscan link for each step of a lifecycle already run on Preprod.

## 2. Get a wallet (about 1 minute)

1. Click **Connect wallet**, then **Burner wallet**. The app generates a key
   in your browser and shows its address.
2. Paste that address into the
   [Preprod faucet](https://docs.cardano.org/cardano-testnets/tools/faucet)
   and wait about 20 seconds for the test ADA.

If you prefer, Lace, Eternl, Nami or Vespr on Preprod work too.

## 3. Create a stream (about 1 minute)

Open **Create**.

1. Lock, for example, 20 ADA that vests over 10 minutes. The page shows the
   0.25 % creation fee and the Position NFT that will be minted.
2. Sign. When the transaction confirms, the status banner links it on
   Cardanoscan.

## 4. Claim and list (about 1 minute)

Open **My streams**. The card shows:

- the locked amount;
- a progress bar of claimed and vested;
- the amount claimable now;
- the date until which you can claim.

Then:

1. Click **Claim**. You receive only what has vested so far, and the vault
   keeps the rest.
2. Under **List for sale**, enter an ask below the remaining amount. The card
   shows the discount and the buyer's implied APY.
3. Click **List the Position NFT**.

## 5. Buy from a second wallet (about 1 minute)

1. Open the app in a private window. It gets a separate burner wallet.
2. Save the provider key again, and fund the new burner from the faucet.
3. On **Exchange**, the listing shows the amount locked, the ask, the
   discount and the implied APY. Click **Buy**, check the split, and confirm.

One transaction then:

- pays the seller the ask minus 0.5 %;
- pays the 0.5 % fee to the treasury stored in Settings;
- moves the Position NFT to you.

The stream now appears under **My streams** in the buyer's window. Once it has
fully vested, **Claim everything and burn the NFT** empties the vault and burns
the NFT.

## 6. More to try

Each of these is one transaction, and each is covered by the devnet test.

- **Payroll** (`/payroll`). Paste a few `address,amount` lines, pick a
  schedule, and sign once. Every recipient gets their own stream and Position
  NFT, with a single creation-fee payment.
- **Sell part of a stream.** On a stream you hold (in **My streams** or on its
  page), open **Split to sell a part**, choose a share, and sign. You get two
  Position NFTs. List one and keep the other.
- **Offers.** On any stream's page, a wallet that does not hold it can place
  an offer with an expiry. The holder sees the offer with what they would
  receive, and accepts in one transaction. The bidder can withdraw at any
  time.
- **A token stream.** On **Create**, the asset picker lists the native tokens
  in your wallet next to ADA.
- **Revenue** (`/revenue`). The fees the treasury has earned, read from the
  chain, with the transaction behind each one.
- **Attack lab** (`/attacks`). Pick a live listing or offer and run the
  attacks from `SECURITY.md` against it. Each attack is built for real and
  evaluated against the deployed validator; nothing is signed or submitted.
- **Your wallet.** The Position NFT carries a small on-chain picture and its
  terms as CIP-25 metadata, so wallets that show NFTs display it as a
  certificate.

## From the command line

The same lifecycle runs from the CLI against Preprod, with each transaction
recorded:

```bash
cp off-chain/.env.example off-chain/.env.local   # MNEMONIC + provider key
just smoke-preprod 12
```

It also runs on a throwaway local devnet as part of the test suite:

```bash
just test
```

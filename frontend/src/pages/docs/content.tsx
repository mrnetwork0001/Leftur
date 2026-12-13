import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { MCP_URL, NETWORKS, type Network } from "../../lib/config";
import { EXAMPLE_PROMPT, SETUP } from "../../components/AgentsSection";
import { deploymentFor } from "../../lib/deployment";

// Leftur's docs: one navigation list (groups → pages) drives the sidebar, the
// phone menu and the previous/next pager. Each page is plain JSX styled by the
// `.doc` rules in index.css. Facts here follow spec/leftur.md and SECURITY.md.

export type DocPage = { slug: string; title: string; accent?: string; blurb: string; body: () => ReactNode };
export type DocGroup = { label: string; pages: DocPage[] };

const REPO = "https://github.com/mrnetwork0001/Leftur/blob/main";

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="tw">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Deployments() {
  const nets: Network[] = ["preprod", "mainnet"];
  const link = (n: Network, kind: "address" | "transaction" | "tokenPolicy", v?: string) =>
    v ? (
      <a href={`${NETWORKS[n].explorer}/${kind}/${v}`} target="_blank" rel="noreferrer" className="break-all font-mono text-[12.5px]">
        {v}
      </a>
    ) : (
      <span className="text-faint">not deployed yet</span>
    );
  return (
    <>
      {nets.map((n) => {
        const d = deploymentFor(n);
        return (
          <div key={n} className="!mt-8">
            <h3>{NETWORKS[n].label}</h3>
            <div className="mt-3">
              <Table
                head={["Item", "Value"]}
                rows={[
                  ["Position NFT policy (= vault script hash)", link(n, "tokenPolicy", d?.vaultHash)],
                  ["Vault address", link(n, "address", d?.vaultAddress)],
                  ["Market script hash", d?.marketHash ? <code>{d.marketHash}</code> : <span className="text-faint">—</span>],
                  ["Market address", link(n, "address", d?.marketAddress)],
                  ["Offer script hash", d?.offerHash ? <code>{d.offerHash}</code> : <span className="text-faint">—</span>],
                  ["Offer address", link(n, "address", d?.offerAddress)],
                  ["Settings NFT policy", link(n, "tokenPolicy", d?.settingsPolicyId)],
                  ["Settings address", link(n, "address", d?.settingsAddress)],
                  ...Object.entries(d?.txs ?? {}).map(([step, hash]) => [`Tx · ${step}`, link(n, "transaction", hash)]),
                ]}
              />
            </div>
          </div>
        );
      })}
    </>
  );
}

export const DOCS: DocGroup[] = [
  {
    label: "Getting started",
    pages: [
      {
        slug: "overview",
        title: "What is",
        accent: "Leftur?",
        blurb: "A market for locked vesting streams.",
        body: () => (
          <>
            <p>
              Leftur turns a linear vesting stream into an asset you can sell. A <strong>sponsor</strong> (a DAO, a grant
              programme, a team) locks ADA or any native token in a vault that unlocks linearly between a start and an end
              date. The vault is bound to a 1-of-1 <strong>Position NFT</strong>. Whoever holds the NFT can claim what has
              vested, at any time.
            </p>
            <p>
              The holder can also <strong>sell the rest of the stream today</strong>: list the NFT on Leftur's market at an
              asking price below what is still to come. A buyer pays that price in one atomic transaction, receives the NFT,
              and earns the discount as the stream keeps vesting. The seller gets liquid funds now instead of waiting.
            </p>
            <h2>Why it works</h2>
            <ul>
              <li>
                <strong>Nobody can cancel a stream early.</strong> Once created, a vault only pays out to the NFT holder on
                the vesting schedule. The sponsor can take back only what is still unclaimed after the recovery date. That
                makes a position safe to price and to buy.
              </li>
              <li>
                <strong>The swap is trustless.</strong> The market validator only lets the NFT leave a listing when the
                seller and the protocol treasury are paid in the same transaction. Offers work the same way in reverse: the
                bidder's funds only move when the NFT reaches the bidder.
              </li>
              <li>
                <strong>The maths is the library's.</strong> Unlock arithmetic comes unmodified from IOG's contracts-library
                (<code>vesting/linear</code>); protocol parameters live in its <code>settings</code> UTxO.
              </li>
            </ul>
            <h2>What you can do</h2>
            <ul>
              <li>
                <strong>Create</strong> one stream, or a whole <strong>payroll</strong> of up to 40 streams in one
                transaction.
              </li>
              <li>
                <strong>Claim</strong> what has vested at any time, and <strong>split</strong> a position in two to sell
                only part of it.
              </li>
              <li>
                <strong>List</strong> a position at a fixed price, <strong>buy</strong> one, or make an{" "}
                <strong>offer</strong> on any stream, listed or not.
              </li>
            </ul>
            <h2>Who it is for</h2>
            <ul>
              <li>Catalyst-funded proposers, DAO contributors and teams with tokens on a vesting schedule.</li>
              <li>Buyers who want a fixed, predictable yield with no liquidation risk.</li>
            </ul>
            <div className="callout">
              <p>
                Leftur is built on the IOG contracts-library, pinned to a tested version, and runs on
                Preprod and Mainnet.
              </p>
            </div>
          </>
        ),
      },
      {
        slug: "quickstart",
        title: "Try it in",
        accent: "two minutes.",
        blurb: "Network, wallet, first stream. No sign-up.",
        body: () => (
          <>
            <ol>
              <li>
                <strong>Pick a network.</strong> The switch in the app header moves between Preprod (test ADA) and Mainnet
                (real ADA). Start on Preprod.
              </li>
              <li>
                <strong>Connect a wallet.</strong> Lace, Eternl, Vespr, Typhon or Yoroi, set to the same network. On
                Preprod you can instead use the one-click <strong>Burner wallet</strong> and fund it from the{" "}
                <a href="https://docs.cardano.org/cardano-testnets/tools/faucet" target="_blank" rel="noreferrer">
                  faucet
                </a>
                .
              </li>
              <li>
                <strong>Create a stream</strong> on <Link to="/create">Create</Link>, watch it vest on{" "}
                <Link to="/portfolio">My streams</Link>, claim, then list it for sale and buy it from a second wallet on the{" "}
                <Link to="/exchange">Exchange</Link>.
              </li>
            </ol>
            <p>
              There is nothing to set up. The app reads the chain through Leftur's shared connection, which adds the
              provider key on the server, so no key is ever sent to your browser. The <strong>?</strong> button in the
              header starts a one-minute tour of the app.
            </p>
            <h2>Your own provider key (optional)</h2>
            <p>
              To read the chain through your own account instead, open the <Link to="/verify">Proof</Link> page and choose{" "}
              <strong>Use your own key</strong>. Any of these works: a free{" "}
              <a href="https://blockfrost.io" target="_blank" rel="noreferrer">Blockfrost</a> project id for the network, a{" "}
              <a href="https://koios.rest" target="_blank" rel="noreferrer">Koios</a> token, or a Blockfrost port from{" "}
              <a href="https://demeter.run" target="_blank" rel="noreferrer">Demeter</a> (its endpoint and API key). The key is
              saved in your browser only, one per network. <strong>Back to Leftur's key</strong> undoes it.
            </p>
          </>
        ),
      },
      {
        slug: "run-locally",
        title: "Run it",
        accent: "locally.",
        blurb: "One command, from a clean clone.",
        body: () => (
          <>
            <p>
              You need <a href="https://just.systems" target="_blank" rel="noreferrer">just</a>, Node 20+ and{" "}
              <a href="https://aiken-lang.org" target="_blank" rel="noreferrer">Aiken</a> v1.1.24.
            </p>
            <pre>{`git clone https://github.com/mrnetwork0001/Leftur.git
cd Leftur
just frontend      # builds the validators and SDK, then serves http://localhost:5173`}</pre>
            <p>
              No key is needed: without a <code>frontend/.env</code>, the app uses Leftur's shared connection, the same one
              as the live site. To use your own provider, copy <code>frontend/.env.example</code> to{" "}
              <code>frontend/.env</code> and set a key per network (<code>VITE_PREPROD_…</code>, <code>VITE_MAINNET_…</code>),
              or paste one on the Proof page.
            </p>
            <h2>Tests</h2>
            <pre>{`just build   # Aiken validators → blueprint → SDK
just test    # 121 Aiken tests, SDK unit tests, full lifecycle on a Yaci DevKit devnet`}</pre>
          </>
        ),
      },
    ],
  },
  {
    label: "Concepts",
    pages: [
      {
        slug: "position-nft",
        title: "The Position",
        accent: "NFT.",
        blurb: "Ownership of a stream is a token, not a key.",
        body: () => (
          <>
            <p>
              Every stream has exactly one Position NFT. It is minted in the same transaction that funds the vault, and the
              vault's datum names it. Holding the NFT is what authorises a claim, so the stream changes hands when the NFT
              does: a sale, a gift, or a transfer to a multisig.
            </p>
            <h2>Identity</h2>
            <ul>
              <li>
                <strong>Policy ID</strong> equals the vault script's hash: the vault validator's <code>mint</code> handler is
                the policy.
              </li>
              <li>
                <strong>Asset name</strong> is <code>position_name(seed)</code>: one byte for the seed UTxO's output index,
                then the first 31 bytes of its transaction id. A UTxO can be spent once, so every name is unique.
              </li>
            </ul>
            <h2>Lifecycle</h2>
            <p>
              The NFT is minted by <strong>Create</strong>, moves freely between wallets and the market, and is burned by
              the <strong>final claim</strong> once the stream has fully vested. A vault can only be emptied by a claim that
              burns its NFT.
            </p>
          </>
        ),
      },
      {
        slug: "vesting",
        title: "Vesting and",
        accent: "claims.",
        blurb: "Linear unlocks, partial claims, recovery.",
        body: () => (
          <>
            <p>A stream vests linearly. At any time the vested amount of each locked asset is:</p>
            <pre>{`vested(now) = total × (now − start) / (end − start)     floored, clamped to [0, total]`}</pre>
            <p>
              A <strong>claim</strong> pays out everything vested and not yet claimed. Before the end date, the vault must
              keep <code>total − vested(now)</code> in a continuing output with the same address and datum. After the end
              date, the claim takes everything and burns the NFT.
            </p>
            <h2>Time</h2>
            <p>
              The validator reads "now" from the transaction's validity range <strong>lower bound</strong>, and rejects an
              unbounded one. A transaction is always included at or after that bound, so a claimant can only understate
              time, never claim early.
            </p>
            <h2>Recovery</h2>
            <p>
              Every stream has a <code>recovery_time</code>, by default 90 days after the end. After it, the sponsor (the
              stream's <code>locker</code>) can take back whatever has not been claimed. This is the library's rule; the
              app shows the date on every position and listing. Holders and buyers should claim before it.
            </p>
          </>
        ),
      },
      {
        slug: "market",
        title: "The market and",
        accent: "pricing.",
        blurb: "Listings, atomic buys, discount and yield.",
        body: () => (
          <>
            <p>
              To sell, the holder locks the NFT at the market script with a <strong>listing datum</strong>: the position,
              the seller's address, the asking asset and amount, and an optional expiry. The seller can cancel at any time
              and get the NFT back. The small ADA deposit that travels with the NFT goes back to the seller when it sells.
            </p>
            <p>
              A buyer spends the listing with <strong>Buy</strong>. In that one transaction the seller must receive the ask
              minus the trade fee, and the treasury the fee. Both payments carry the listing's output reference as their
              datum, so one payment can never settle two listings.
            </p>
            <h2>What the buyer gets</h2>
            <p>
              The buyer receives everything still in the vault: what is claimable now plus what vests until the end. The
              app quotes:
            </p>
            <ul>
              <li>
                <strong>Discount</strong> = 1 − price / face value, where face value is claimable now + still to vest.
              </li>
              <li>
                <strong>Implied APY</strong>: the continuously compounded rate that discounts that cash flow (a lump now,
                then a linear stream to the end date) back to the price, shown as <code>e^r − 1</code>.
              </li>
            </ul>
            <p>
              Example: 10,000 ADA vesting over six months, sold today for 8,800 ADA, is a 12% discount; the buyer collects
              10,000 ADA as it unlocks. The yield is fixed the moment the trade settles, and there is nothing to liquidate.
            </p>
            <h2>Offers</h2>
            <p>
              Anyone can bid on a stream, listed or not. The bidder locks the funds at the offer script with an{" "}
              <strong>offer datum</strong>: the position, the bidder's address, the amount and an optional expiry. The
              holder <strong>accepts</strong> in one transaction: the NFT goes to the bidder, the trade fee to the treasury,
              and the rest of the offer to the holder. The bidder can <strong>withdraw</strong> at any time before that. A
              listed stream must be cancelled before its holder can accept an offer, since the NFT sits in the listing.
            </p>
            <h2>Selling part of a stream</h2>
            <p>
              <strong>Split</strong> turns one position into two with the same schedule, so the holder can sell one part and
              keep the other. The old NFT is burned and two new ones are minted. The two totals add up to the original, and
              what is still locked is shared in proportion. A split has no fee.
            </p>
          </>
        ),
      },
      {
        slug: "fees",
        title: "Fees and",
        accent: "settings.",
        blurb: "How Leftur makes money, enforced on-chain.",
        body: () => (
          <>
            <Table
              head={["Fee", "Rate", "Paid by", "Example"]}
              rows={[
                ["Stream creation", "0.25% of each locked asset", "Sponsor", "10,000 ADA stream → 25 ADA"],
                ["Secondary trade", "0.5% of the price, on a sale or an accepted offer", "Out of the seller's proceeds", "8,800 ADA sale → 44 ADA; seller gets 8,756"],
              ]}
            />
            <p>
              A Cardano output cannot hold less than about 1 ADA, so a fee paid in ADA is sent as at least 1.5 ADA. On small
              streams that floor is more than the percentage. Splits, claims, cancels and withdrawals have no Leftur fee.
            </p>
            <p>
              Both rates, the treasury address and a pause switch live in a contracts-library <strong>Settings</strong>{" "}
              UTxO. The validators read it as a reference input and only trust it when it carries the Settings NFT fixed in
              their parameters. A transaction that underpays the treasury cannot be built.
            </p>
            <h2>Limits on the admin</h2>
            <ul>
              <li>Either fee is rejected above 10%, even if the Settings key is compromised.</li>
              <li>
                <strong>Pause</strong> blocks new streams, purchases and accepted offers only. Claims, splits, cancels,
                offer withdrawals and recovery always work, so the admin can never freeze or seize funds.
              </li>
            </ul>
          </>
        ),
      },
    ],
  },
  {
    label: "Guides",
    pages: [
      {
        slug: "create",
        title: "Create a",
        accent: "stream.",
        blurb: "Lock funds and mint the Position NFT.",
        body: () => (
          <>
            <ol>
              <li>
                Open <Link to="/create">Create</Link> with a connected wallet.
              </li>
              <li>Enter the amount, pick a duration (or set start and end), and optionally a recipient address.</li>
              <li>
                Check the live certificate preview: amounts, the 0.25% creation fee and the recovery date (end + 90 days).
              </li>
              <li>Sign. One transaction locks the funds, mints the NFT to the recipient and pays the fee.</li>
            </ol>
            <p>
              From the CLI: <code>just -f off-chain/Justfile create &lt;ada&gt; &lt;minutes&gt; [recipient]</code>.
            </p>
            <h2>Payroll</h2>
            <p>
              <Link to="/payroll">Payroll</Link> creates up to 40 streams on one schedule in a single transaction. Type each
              address and amount, or load a CSV. Every person gets their own vault and Position NFT, and the creation fee is
              paid once per asset. From the CLI:{" "}
              <code>just -f off-chain/Justfile batch &lt;ada&gt; &lt;minutes&gt; &lt;recipient…&gt;</code>.
            </p>
          </>
        ),
      },
      {
        slug: "claim",
        title: "Claim what has",
        accent: "vested.",
        blurb: "Partial claims, and the final one.",
        body: () => (
          <>
            <p>
              On <Link to="/portfolio">My streams</Link>, each position shows its claimable amount live. <strong>Claim</strong>{" "}
              pays it to your wallet; the NFT stays with you and the vault keeps the rest. After the end date the button
              becomes <strong>Final claim</strong>: it takes everything and burns the NFT.
            </p>
            <p>
              From the CLI: <code>just -f off-chain/Justfile claim &lt;position&gt;</code>.
            </p>
            <h2>Split a position</h2>
            <p>
              <strong>Split to sell a part</strong>, on a position card or the stream's page, turns it into two positions with the same schedule. Choose how much
              goes into the first; the second gets the rest. Both new NFTs come to your wallet, so you can list one and keep
              claiming the other. From the CLI: <code>just -f off-chain/Justfile split &lt;position&gt; &lt;ada&gt;</code>.
            </p>
          </>
        ),
      },
      {
        slug: "sell-and-buy",
        title: "Sell or buy a",
        accent: "stream.",
        blurb: "List, cancel, buy, make and accept offers.",
        body: () => (
          <>
            <h2>Sell</h2>
            <ol>
              <li>
                On <Link to="/portfolio">My streams</Link>, choose <strong>List for sale</strong>, set the ask and an
                optional expiry in days.
              </li>
              <li>Sign. The NFT moves to the market script; claims pause for you until it sells or you cancel.</li>
              <li>
                <strong>Cancel the listing</strong> returns the NFT at any time, signed by you only.
              </li>
            </ol>
            <h2>Buy</h2>
            <ol>
              <li>
                On the <Link to="/exchange">Exchange</Link>, sort by APY, discount or end date, and open a stream to see its
                schedule and terms.
              </li>
              <li>
                <strong>Buy</strong> shows the face value, discount, implied APY and the claim-before date. Sign, and the NFT
                is yours in the same transaction that pays the seller and the fee.
              </li>
            </ol>
            <h2>Offers</h2>
            <ol>
              <li>
                On a stream's page, choose <strong>Make an offer</strong> and set the amount and an optional expiry. Your
                funds wait at the offer script, and you can <strong>withdraw</strong> them at any time until the offer is
                accepted.
              </li>
              <li>
                The holder sees the offer on <Link to="/portfolio">My streams</Link>, opens the stream and chooses{" "}
                <strong>Accept</strong>. In one transaction the NFT goes to you, the fee to the treasury and the rest to the
                holder.
              </li>
            </ol>
          </>
        ),
      },
      {
        slug: "stablecoins-and-swap",
        title: "Stablecoins and",
        accent: "the swap.",
        blurb: "Stream USDM, DJED, iUSD or USDA, and swap ADA for them.",
        body: () => (
          <>
            <h2>Stablecoin streams</h2>
            <p>
              A stream can lock ADA, a USD stablecoin or any other native token. On Mainnet the create page lists ADA,{" "}
              <strong>USDM</strong>, <strong>DJED</strong>, <strong>iUSD</strong> and <strong>USDA</strong>, each matched by its
              full policy id and asset name, so a lookalike token with the same ticker is never picked. A DAO paying
              contributors in dollars locks USDM, and a buyer of that stream earns a fixed yield in dollars, with no ADA price
              risk.
            </p>
            <p>
              Amounts use each token's registered decimals (6 for all four), read from Cardano's token registry. The trade
              fee on a stablecoin listing is paid in the stablecoin, with the ledger's minimum ADA alongside. On Preprod there
              are no real stablecoins: <strong>tUSD</strong> is a test token Leftur minted, worth nothing, tagged as such
              everywhere.
            </p>
            <h2>Swap</h2>
            <ol>
              <li>
                Open <Link to="/swap">Swap</Link>, pick ADA and a stablecoin, and enter the amount. Each Cardano DEX the
                Minswap aggregator reaches (Minswap, SundaeSwap, WingRiders, Splash, CSwap, VyFi, MuesliSwap, Danogo) quotes
                the same swap. The best one is selected; you can pick another.
              </li>
              <li>The aggregator builds the transaction for your address. Your wallet shows it, and you sign.</li>
              <li>
                If the price moves past your slippage, the swap does not go through at the worse price. Leftur adds no fee
                and never holds your funds.
              </li>
            </ol>
            <p>
              Swaps use Mainnet liquidity, so on Preprod the page shows live Mainnet prices and a switch. The aggregator
              charges 0.1% of the ADA side, at least 0.85 ADA, and some DEXes add a batcher fee and a deposit that comes back.
              The page shows each before you sign.
            </p>
          </>
        ),
      },
    ],
  },
  {
    label: "Protocol",
    pages: [
      {
        slug: "validators",
        title: "The",
        accent: "validators.",
        blurb: "leftur_vault, leftur_market and leftur_offer, redeemer by redeemer.",
        body: () => (
          <>
            <p>
              Three Aiken validators, each parameterised by the Settings NFT (policy and token name). The full specification
              is <a href={`${REPO}/spec/leftur.md`}>spec/leftur.md</a>.
            </p>
            <h2>leftur_vault</h2>
            <Table
              head={["Handler", "Redeemer", "Rules"]}
              rows={[
                [
                  "mint",
                  <code>Create</code>,
                  "Settings read and not paused; the seed is spent; exactly one NFT named position_name(seed); the vault output holds the full bundle with a valid datum (start < end < recovery); the treasury is paid the creation fee, tagged with the seed.",
                ],
                ["mint", <code>Burn</code>, "Every quantity under the policy is negative."],
                [
                  "mint",
                  <code>CreateMany</code>,
                  "A payroll run of 1 to 40 streams: one derived NFT per stream, every vault output passes the Create rules, and the treasury gets the summed creation fee per asset, tagged with the seed.",
                ],
                [
                  "mint",
                  <code>MintSplit</code>,
                  "The mint side of a split: the vault input is spent with SplitPosition, the old NFT is burned and exactly two derived NFTs are minted.",
                ],
                [
                  "spend",
                  <code>Claim</code>,
                  "Finite lower bound required. Before end: the NFT is in an input. At or after end: the NFT is burned. Then contracts-library linear.validate_claim checks the amounts and the continuation.",
                ],
                [
                  "spend",
                  <code>SplitPosition</code>,
                  "Two outputs at the same address with the same schedule; totals positive and adding up to the original; what is still locked shared in proportion. No fee, never paused.",
                ],
                ["spend", <code>RecoverRemainder</code>, "The locker signs and the whole validity range is after recovery_time."],
              ]}
            />
            <h2>leftur_market</h2>
            <Table
              head={["Redeemer", "Rules"]}
              rows={[
                [
                  <code>Buy</code>,
                  "Settings read and not paused; ask > 0; before expiry if set; seller paid ask − fee and treasury paid fee, both tagged with this listing's output reference.",
                ],
                [<code>Cancel</code>, "The seller's payment key signs. Never paused."],
              ]}
            />
            <h2>leftur_offer</h2>
            <Table
              head={["Redeemer", "Rules"]}
              rows={[
                [
                  <code>Accept</code>,
                  "Settings read and not paused; offer > 0; before expiry if set; the Position NFT delivered to the bidder and the fee to the treasury, both tagged with this offer's output reference. The rest is the holder's proceeds.",
                ],
                [<code>Withdraw</code>, "The bidder's payment key signs. Never paused."],
              ]}
            />
          </>
        ),
      },
      {
        slug: "security",
        title: "Security",
        accent: "model.",
        blurb: "Each attack, its mitigation and its test.",
        body: () => (
          <>
            <Table
              head={["Attack", "Mitigation", "Proved by"]}
              rows={[
                [
                  "Double satisfaction: one payment settles two listings",
                  "Payments count only with the listing's own output reference as datum",
                  <code>market_one_payment_cannot_settle_two_listings</code>,
                ],
                [
                  "Over-claiming or faking the time",
                  "Vested amount from the validity range's finite lower bound; remainder stays locked",
                  <code>vault_over_claim_by_one_lovelace_fails</code>,
                ],
                [
                  "Fee bypass",
                  "Settings read as an authenticated reference input; treasury output checked; fees capped at 10%",
                  <code>market_buy_underpaying_fee_fails</code>,
                ],
                [
                  "Datum tampering on a partial claim",
                  "The continuation must reproduce the vault's address and datum exactly",
                  <code>vault_continuation_with_tampered_end_time_fails</code>,
                ],
                ["Unauthorised cancel", "Cancel requires the seller's key signature", <code>market_cancel_without_signature_fails</code>],
                [
                  "Inflating a stream by splitting it",
                  "The two parts' totals must add up to the original, asset by asset",
                  <code>split_with_inflated_totals_fails</code>,
                ],
                [
                  "Taking an offer without handing over the NFT",
                  "Accept counts only when the NFT reaches the bidder, tagged with the offer's output reference",
                  <code>offer_accept_without_delivering_the_nft_fails</code>,
                ],
              ]}
            />
            <p>
              The full threat model, with every test name and the trust assumptions, is{" "}
              <a href={`${REPO}/SECURITY.md`}>SECURITY.md</a>. The <Link to="/verify">Proof</Link> page puts each claim next
              to its validator code, its tests and its on-chain transaction.
            </p>
          </>
        ),
      },
      {
        slug: "deployments",
        title: "Deployed",
        accent: "contracts.",
        blurb: "Script addresses, policy IDs and transactions.",
        body: () => (
          <>
            <p>
              Read from <code>deployments/&lt;network&gt;.json</code>, which <code>just deploy-&lt;network&gt;</code> and{" "}
              <code>just smoke-&lt;network&gt;</code> write. Every value links to Cardanoscan.
            </p>
            <Deployments />
          </>
        ),
      },
    ],
  },
  {
    label: "Developers",
    pages: [
      {
        slug: "agents",
        title: "AI agents",
        accent: "(MCP).",
        blurb: "Claude, Codex, Cursor and others read the market and prepare transactions you sign.",
        body: () => (
          <>
            <p>
              <strong>Leftur runs a Model Context Protocol server at</strong> <code>{MCP_URL}</code>. An AI agent such as
              Claude, Codex, Cursor, Grok, Antigravity or your own can list streams, price them, read a wallet and prepare a
              transaction for it. The transaction itself still needs the person: it happens only when they sign it with their
              own wallet.
            </p>
            <h2>Connect</h2>
            <p>The server speaks Streamable HTTP, needs no key and keeps no session, so any MCP client can use the URL directly.</p>
            <Table head={["Client", "How"]} rows={SETUP.map((x) => [x.label, x.id === "claude-app" ? `${x.hint}: ${x.code}` : <code>{x.code}</code>])} />
            <p>Then ask in plain words, for example:</p>
            <pre>{`${EXAMPLE_PROMPT}

What do I hold on Leftur? addr_test1…
Claim everything I can.

How much has the Leftur treasury earned on Mainnet?`}</pre>
            <h2>Tools</h2>
            <Table
              head={["Tool", "What it returns"]}
              rows={[
                [<code>get_protocol</code>, "Live Settings (fee rates, pause, treasury), script addresses, the Position NFT policy, and how many streams, listings and offers are open."],
                [<code>list_streams</code>, "Open streams with what is locked, vested and claimable; for listings the ask, discount, implied APY and what the seller receives. Sort by APY, discount, end date or size."],
                [<code>get_stream</code>, "One stream in full: its schedule, recovery date, listing and every open offer."],
                [<code>quote_stream</code>, "For any price: face value, discount, implied APY, the trade fee and the seller's proceeds."],
                [<code>get_wallet</code>, "An address's ADA, the Position NFTs it holds with what each can claim, its listings, its offers and the offers it received."],
                [<code>get_revenue</code>, "Fees the treasury has received from creates, sales and accepted offers, totals per asset and recent events with explorer links."],
                [<code>prepare_transaction</code>, "create, claim, split, list, cancel_listing, buy, make_offer, accept_offer or withdraw_offer, built for the given address. Returns a summary, an app link and the unsigned transaction."],
              ]}
            />
            <p>
              Every tool works on <code>preprod</code> (the default) and <code>mainnet</code>. The six read tools only read
              the chain. None of the seven holds a key, signs or submits anything.
            </p>
            <h2>The person signs</h2>
            <ol>
              <li>
                <strong>The agent reads and quotes</strong> with the same pricing code as the app: the discount, the APY and the
                fees match what the Exchange shows.
              </li>
              <li>
                <strong>The agent prepares.</strong> <code>prepare_transaction</code> builds the transaction for the person's
                address against the live chain, so a missing NFT, a short balance or a paused protocol shows up before
                anyone signs.
              </li>
              <li>
                <strong>The person reviews.</strong> <code>approve_url</code> opens the same action in Leftur with the details
                filled in, for example <code>/stream/&lt;position&gt;?action=buy</code> opens the buy dialog, and{" "}
                <code>/create?amount=5&amp;minutes=10</code> fills in the create form.
              </li>
              <li>
                <strong>The person signs</strong> in their own wallet, or signs <code>unsigned_tx_cbor</code> with any wallet
                that holds the key. Until then nothing has moved.
              </li>
            </ol>
            <div className="callout">
              <p>
                The server's instructions tell the agent that nothing happens until the person signs, never to report a
                transaction as done before they confirm it, to say which network it used, and to state amounts and fees and
                ask before preparing anything on Mainnet.
              </p>
            </div>
            <h2>Limits</h2>
            <ul>
              <li>
                <strong>Freshness.</strong> Market reads are cached for eight seconds. A prepared transaction is valid for a
                few minutes; prepare it again if it goes stale.
              </li>
              <li>
                <strong>No accounts.</strong> <code>get_wallet</code> works for any public address, as a block explorer does.
              </li>
              <li>
                <strong>ADA amounts.</strong> The prepare tool creates ADA streams and makes ADA offers; token streams and
                asks in other assets are created in the app.
              </li>
            </ul>
            <h2>Code</h2>
            <ul>
              <li>
                <code>off-chain/src/mcp.ts</code>: the tools, built on the SDK. Given a bare address, the SDK reads its UTxOs
                and builds the transaction unsigned.
              </li>
              <li>
                <code>frontend/api/mcp.ts</code>: the Vercel function that serves them, one stateless server per request.
              </li>
              <li>
                <code>frontend/src/lib/intent.ts</code>: reads <code>action</code>, <code>amount</code> and the other link
                fields into the app's forms.
              </li>
            </ul>
          </>
        ),
      },
      {
        slug: "sdk",
        title: "The",
        accent: "SDK.",
        blurb: "LefturContract in TypeScript, browser-safe.",
        body: () => (
          <>
            <p>
              <code>off-chain/</code> is a MeshJS library that builds every Leftur transaction. It runs in the browser
              (this app uses it) and in Node.
            </p>
            <pre>{`import { blockfrostAt, LefturContract } from "leftur-off-chain";

const provider = blockfrostAt("https://cardano-preprod.blockfrost-m1.dmtr.host", DEMETER_KEY);
const leftur = new LefturContract({ provider, network: "preprod", networkId: 0, settings, wallet });

const { built, position } = await leftur.createStream({
  unit: "lovelace", amount: 100_000_000n, start, end,   // recovery defaults to end + 90 days
});
await built.sign(); await built.submit();`}</pre>
            <Table
              head={["Method", "Returns"]}
              rows={[
                [<code>fetchParams()</code>, "the Settings UTxO and its parameters"],
                [<code>fetchStreams() / findStream(position)</code>, "open vaults"],
                [<code>fetchListings() / listingFromTx(hash)</code>, "open listings"],
                [<code>fetchOffers() / offerFromTx(hash)</code>, "open offers"],
                [<code>createStream(input)</code>, "{ built, position, unit }"],
                [<code>createStreams(inputs)</code>, "{ built, positions, units }: a payroll run"],
                [<code>split(stream, firstTotal)</code>, "{ built, positions, units }: the two new positions"],
                [<code>claim(stream, now)</code>, "{ built, final, claimed }"],
                [<code>{"list({ position, askUnit, askAmount, expiry })"}</code>, "built tx"],
                [<code>buy(listing, now)</code>, "{ built, fee }"],
                [<code>cancel(listing)</code>, "built tx"],
                [<code>makeOffer(input)</code>, "built tx"],
                [<code>acceptOffer(offer, now)</code>, "{ built, fee }"],
                [<code>withdrawOffer(offer)</code>, "built tx"],
                [<code>recover(stream, now)</code>, "built tx (sponsor, after recovery time)"],
              ]}
            />
            <p>
              Pricing helpers (<code>quote</code>, <code>claimable</code>, <code>vestedQuantity</code>) are exported from
              the same package.
            </p>
          </>
        ),
      },
      {
        slug: "cli",
        title: "CLI and",
        accent: "deploying.",
        blurb: "Deploy, smoke-test and operate from the terminal.",
        body: () => (
          <>
            <p>
              Secrets go in <code>off-chain/.env.local</code> (gitignored), one set per network:{" "}
              <code>PREPROD_MNEMONIC</code>, <code>MAINNET_MNEMONIC</code>, and a provider (
              <code>…_BLOCKFROST_URL</code> + <code>…_DEMETER_API_KEY</code>, or a Blockfrost or Koios key).
            </p>
            <pre>{`just deploy-preprod          # launch the Settings UTxO, record script addresses
just smoke-preprod 12        # full lifecycle over a 12-minute stream, record every tx
just deploy-mainnet          # the same on Mainnet: asks you to type "mainnet"
just smoke-mainnet 12        # small amounts; helper wallets saved and refunded
just return-smoke mainnet    # recover a helper wallet's funds if a run stopped`}</pre>
            <p>
              Operating: <code>pause</code> / <code>unpause</code>, <code>streams</code>, <code>listings</code>,{" "}
              <code>offers</code>, <code>recover &lt;position&gt;</code>. See <code>just -f off-chain/Justfile --list</code>.
            </p>
            <pre>{`create-token USDM 250 43200       # a 30-day stream of 250 USDM (amounts in display units)
list-token <position> 240 USDM    # list it with an ask in USDM
mint-test-usd 100000              # Preprod only: mint tUSD, a test token worth nothing
token-smoke tUSD 1000 12          # the whole lifecycle in a token, every tx recorded`}</pre>
            <p>
              A token is ADA, a ticker (<code>USDM</code>, <code>DJED</code>, <code>iUSD</code>, <code>USDA</code> on Mainnet,{" "}
              <code>tUSD</code> on Preprod) or a full unit. On Mainnet each spending command asks you to confirm.
            </p>
          </>
        ),
      },
    ],
  },
];

export const ALL_PAGES: (DocPage & { group: string })[] = DOCS.flatMap((g) => g.pages.map((p) => ({ ...p, group: g.label })));

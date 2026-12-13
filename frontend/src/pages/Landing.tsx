import { IconCheck, IconCross, IconPending } from "../components/Icons";
import { useRef, useState, type ReactNode } from "react";
import { AtomicSwap } from "../components/AtomicSwap";
import { LogoMark, STACK, StackLogos } from "../components/StackLogos";
import { Transcript } from "../components/Transcript";
import { Button, Display, Glass, GlassHead, Pill, SectionHead } from "../components/ui";
import { AgentsPill, AgentsSection } from "../components/AgentsSection";
import { isDeployed } from "../lib/deployment";
import { YieldCalculator } from "./landing/YieldCalculator";
import { CountUp, ScrollVest, useReveal } from "../lib/motion";

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

const PROOF = [
  ["121", "validator tests", "107 unit, 14 property-based"],
  ["2", "live networks", "Preprod and Mainnet, full lifecycle on each"],
  ["1", "transaction per sale", "pay, fee and NFT move together"],
  ["10%", "hard fee cap", "even for the Settings admin"],
];

const PEOPLE = [
  {
    who: "Grant recipients",
    line: "A Catalyst or Intersect payout that unlocks over a year, while the team needs to pay for the work now.",
  },
  {
    who: "DAO contributors",
    line: "A salary paid as a stream. Rent is due monthly, the stream is not liquid until it vests.",
  },
  {
    who: "Yield buyers",
    line: "ADA holders who want a fixed rate without leverage, oracles or liquidation risk.",
  },
];

const STEPS: { title: string; method: string; body: string }[] = [
  {
    title: "Create",
    method: "leftur_vault · mint Create / CreateMany",
    body: "A sponsor locks ADA or a native token with a start, an end and a recovery date, pays the 0.25% creation fee, and mints a 1-of-1 Position NFT to any address. Payroll opens a stream for every recipient in one transaction.",
  },
  {
    title: "Claim",
    method: "leftur_vault · spend Claim",
    body: "Whoever holds the NFT claims what has vested so far. contracts-library linear vesting keeps the exact remainder locked, with the same datum.",
  },
  {
    title: "Split",
    method: "leftur_vault · spend SplitPosition",
    body: "The holder cuts a position in two, say 40% and 60%, on the same schedule. The old NFT burns and two new ones mint, so one part can be sold and the other kept.",
  },
  {
    title: "List",
    method: "leftur_market · lock",
    body: "The holder locks the NFT at the market with an ask in ADA or any native asset, and an optional expiry. Cancel any time before it sells.",
  },
  {
    title: "Buy",
    method: "leftur_market · spend Buy",
    body: "One transaction: the buyer pays the ask, the seller gets the ask minus 0.5% plus the ADA deposit back, the treasury gets the fee, and the NFT moves to the buyer.",
  },
  {
    title: "Offer",
    method: "leftur_offer · spend Accept",
    body: "Anyone can bid ADA on any position, listed or not. The holder accepts in one transaction: NFT to the bidder, ADA to the holder, 0.5% to the treasury. The bidder can withdraw until then.",
  },
  {
    title: "Close",
    method: "Claim + Burn",
    body: "After the end date, the final claim empties the vault and must burn the NFT, so no empty position keeps trading.",
  },
];

type Cell = { who: string; tone?: "ok" | "no" | "note" };
const STATES: { action: string; cells: [Cell, Cell, Cell] }[] = [
  { action: "Claim vested", cells: [{ who: "Holder", tone: "ok" }, { who: "No one: the NFT is at the market", tone: "no" }, { who: "—", tone: "no" }] },
  { action: "List for sale", cells: [{ who: "Holder", tone: "ok" }, { who: "Already listed", tone: "no" }, { who: "—", tone: "no" }] },
  { action: "Buy", cells: [{ who: "—", tone: "no" }, { who: "Anyone who pays the ask", tone: "ok" }, { who: "—", tone: "no" }] },
  { action: "Cancel the listing", cells: [{ who: "—", tone: "no" }, { who: "Seller's key only", tone: "ok" }, { who: "—", tone: "no" }] },
  { action: "Split in two", cells: [{ who: "Holder", tone: "ok" }, { who: "Cancel the listing first", tone: "no" }, { who: "—", tone: "no" }] },
  { action: "Make an offer", cells: [{ who: "Anyone", tone: "ok" }, { who: "Anyone", tone: "ok" }, { who: "—", tone: "no" }] },
  { action: "Accept an offer", cells: [{ who: "Holder", tone: "ok" }, { who: "Cancel the listing first", tone: "no" }, { who: "—", tone: "no" }] },
  { action: "Withdraw an offer", cells: [{ who: "Bidder's key only", tone: "ok" }, { who: "Bidder's key only", tone: "ok" }, { who: "Bidder's key only", tone: "ok" }] },
  { action: "Final claim and burn", cells: [{ who: "Holder, after the end date", tone: "ok" }, { who: "—", tone: "no" }, { who: "Done", tone: "note" }] },
  {
    action: "Recover the remainder",
    cells: [
      { who: "Sponsor, after recovery date", tone: "note" },
      { who: "Sponsor, after recovery date", tone: "note" },
      { who: "Nothing left", tone: "no" },
    ],
  },
  { action: "Pause (Settings admin)", cells: [{ who: "Claims and splits open, accepting blocked", tone: "note" }, { who: "Buys blocked, cancel open", tone: "note" }, { who: "Withdrawals open", tone: "note" }] },
];

const REFUSALS: [string, string, string][] = [
  ["Claim without holding the Position NFT", "an input must hold the NFT named in the datum", "vault_claim_without_position_nft_fails"],
  ["Claim one lovelace more than has vested", "vested amount read at the validity range's lower bound", "vault_over_claim_by_one_lovelace_fails"],
  ["Rewrite the schedule in the continuing output", "continuation must reproduce the exact datum and address", "vault_continuation_with_tampered_end_time_fails"],
  ["Settle two listings with one payment", "each payment is tagged with its listing's output reference", "market_one_payment_cannot_settle_two_listings"],
  ["Pay the trade fee short, or to another address", "fee read from the authenticated Settings UTxO", "market_buy_underpaying_fee_fails"],
  ["Reference a fake Settings UTxO with a 0% fee", "Settings NFT policy is a validator parameter", "market_buy_with_counterfeit_zero_fee_settings_fails"],
  ["Cancel someone else's listing", "Cancel needs the seller's payment key signature", "market_cancel_by_buyer_fails"],
  ["Empty the vault and keep the NFT trading", "the final claim must burn the NFT", "vault_final_claim_without_burn_fails"],
  ["Split a stream into parts worth more than it", "the two parts' totals must add up to the original's, no more", "split_with_inflated_totals_fails"],
  ["Accept an offer and keep the Position NFT", "the bidder must receive the NFT named in the offer", "offer_accept_without_delivering_the_nft_fails"],
];

const FEES = [
  ["01", "Trade fee", "0.50%", "of the price on every sale", "Enforced by leftur_market Buy and leftur_offer Accept. Paid in the sale asset, to the treasury address in Settings."],
  ["02", "Creation fee", "0.25%", "of each locked asset", "Enforced by the Position NFT policy at mint. No fee, no NFT."],
  ["03", "Fee cap", "10%", "hard limit in the validators", "A Settings admin, or a stolen admin key, cannot set a fee above it."],
  ["04", "Pause", "Create · Sell", "are the only things it stops", "Claims, splits, cancels, offer withdrawals and recovery stay open, so funds are never frozen."],
];

const FAQ: [string, ReactNode][] = [
  [
    "Can an AI agent use Leftur?",
    "Yes. Leftur runs an MCP server that Claude, Codex, Cursor, Grok, Antigravity and other agents connect to with one URL and no key. An agent can list streams, quote a price and prepare a create, claim, split, listing, purchase or offer for your address. It never holds a key: the transaction opens in Leftur, or in your wallet, for you to check and sign.",
  ],
  [
    "What exactly does a buyer get?",
    "The Position NFT. Whoever holds it can claim from the vault: everything already vested but unclaimed at once, the rest as it unlocks. The schedule is in the vault's datum and cannot change.",
  ],
  [
    "Where does the yield come from?",
    "From the discount. A buyer pays less than the stream will pay out. The implied APY on every listing is the rate that discounts the remaining unlocks back to the price, so it is fixed the moment you buy.",
  ],
  [
    "Can the sponsor take the stream back?",
    "Only what is left unclaimed after the recovery date, which is set at creation (by default 90 days after the stream ends) and shown on every listing. Claim before it and nothing can be recovered.",
  ],
  [
    "What stops a trade without the fee?",
    "The market validator. It reads the fee rate from the contracts-library Settings UTxO, authenticated by an NFT fixed in the validator's parameters, and checks the treasury output. A transaction without it cannot be built.",
  ],
  [
    "How do I know the contracts are safe?",
    "Every attack in the threat model has a test that proves the validator refuses it, listed in SECURITY.md, and the Attack lab lets you try them yourself against a live listing or offer.",
  ],
  [
    "Can I sell only part of a stream?",
    "Yes. Split it first: the position becomes two on the same schedule, in the shares you choose. List one and keep claiming the other.",
  ],
  [
    "What happens to the ADA that sits with the NFT?",
    "Every Cardano output must hold some ADA, so about 1.3 to 1.7 ADA travels with each Position NFT. When you list, that ADA is a deposit and comes back to you with the payment, or when you cancel. When a sale or an accepted offer moves the NFT, its ADA moves with it.",
  ],
  [
    "Which wallets work?",
    "Any CIP-30 Cardano wallet the browser has, found automatically: Lace, Eternl, Vespr, Typhon, Yoroi and others. On a phone, open the site in your wallet's own dApp browser. On Preprod you can also pick Burner wallet, which makes a key in your browser for test ADA from the faucet. The burner is switched off on Mainnet.",
  ],
];

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

function Section({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`mx-auto max-w-page px-5 py-20 sm:py-28 ${className}`}>
      {children}
    </section>
  );
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  return (
    <div ref={root}>
      <ScrollVest />
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="grid-bg pointer-events-none absolute inset-0" />
        <div className="relative mx-auto grid max-w-page grid-cols-1 items-center gap-14 px-5 pb-16 pt-14 md:pt-20 lg:grid-cols-[1.05fr_1fr]">
          <div className="min-w-0 animate-rise">
            <Display as="h1" className="text-[clamp(46px,7vw,96px)] leading-[0.95]" accent="left to vest.">
              Sell what's
            </Display>
            <p className="mt-8 max-w-xl text-[17px] leading-relaxed text-dim">
              Leftur turns a locked vesting stream into a Position NFT. The holder claims as it unlocks, sells all or
              part of it today at a discount, or accepts a bid. The buyer locks in a fixed yield. Sponsors pay a whole
              team in one transaction. Every trade is atomic and enforced by the validators.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Button to="/exchange" size="lg">
                Open the exchange
              </Button>
              <Button to="/create" size="lg" variant="secondary">
                Create a stream
              </Button>
              <Button to="/verify" size="lg" variant="ghost">
                See the proof →
              </Button>
            </div>
            <div className="mt-6">
              <AgentsPill />
            </div>
            <div className="mt-12 border-t border-white/[0.06] pt-5">
              <div className="label">Built with</div>
              <StackLogos className="mt-4" />
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-[520px] animate-rise [animation-delay:150ms]">
            <AtomicSwap cycle />
            <p className="relative mt-10 text-sm leading-relaxed text-mute">
              One sale is one transaction: the Position NFT goes to the buyer, the ADA to the seller, 0.5% to the
              treasury. <span className="text-faint">Enforced by leftur_market, not by this site.</span>
            </p>
          </div>
        </div>
      </section>

      {/* Proof strip */}
      <div className="mx-auto max-w-page px-5">
        <Glass rv="stagger" className="grid grid-cols-2 divide-white/[0.06] md:grid-cols-4 md:divide-x">
          {PROOF.map(([n, k, sub]) => (
            <div key={k} className="p-6">
              <div className="num text-[34px] leading-none text-paper">
                <CountUp value={n} />
              </div>
              <div className="mt-3 text-sm text-paper">{k}</div>
              <div className="mt-1 text-xs text-mute">{sub}</div>
            </div>
          ))}
        </Glass>
      </div>

      {/* 01 Problem */}
      <Section id="problem">
        <div className="grid gap-12 lg:grid-cols-[1fr_1fr]">
          <SectionHead index="01" label="The problem" title="A vesting stream cannot be sold." accent="Until now.">
            Grants, contributor pay and team tokens sit in vesting contracts, illiquid until they unlock. The only way to
            get cash early is an off-chain deal that depends on trusting a stranger.
          </SectionHead>
          <div className="grid gap-3" data-rv="stagger" data-from="right">
            {PEOPLE.map((p, i) => (
              <Glass key={p.who} className="lift flex gap-5 p-5">
                <span className="num pt-0.5 text-sm text-azure">0{i + 1}</span>
                <div>
                  <div className="font-semibold text-paper">{p.who}</div>
                  <p className="mt-1 text-sm leading-relaxed text-dim">{p.line}</p>
                </div>
              </Glass>
            ))}
          </div>
        </div>
      </Section>

      {/* 02 Lifecycle */}
      <Section id="lifecycle" className="!pt-0">
        <SectionHead index="02" label="How it works" title="From the lock to the last unlock." accent="Seven verbs.">
          Each step is one transaction, and each is checked by a validator, not by this website.
        </SectionHead>
        <div className="mt-12 grid gap-6 lg:grid-cols-[1fr_1.05fr]">
          <ol className="flow grid gap-3" data-rv="stagger" data-from="left">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <Glass className="lift grid grid-cols-[44px_1fr] gap-4 p-5">
                  <span className="step-n num relative grid h-10 w-10 place-items-center rounded-full border border-cobalt/40 bg-cobalt/10 text-sm text-azure">
                    {i + 1}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-baseline gap-3">
                      <h3 className="text-lg font-semibold text-paper">{s.title}</h3>
                      <span className="font-mono text-[11px] text-mute">{s.method}</span>
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-dim">{s.body}</p>
                  </div>
                </Glass>
              </li>
            ))}
          </ol>
          <Glass lit rv="rise" className="h-fit overflow-hidden lg:sticky lg:top-24">
            <GlassHead
              title="One stream, start to finish"
              meta="9 events · 3 refused"
              right={<Pill tone="cobalt">transcript</Pill>}
            />
            <Transcript />
            <p className="border-t border-white/[0.06] px-5 py-3.5 text-xs leading-relaxed text-mute">
              The happy path is the end-to-end test that runs on a Yaci DevKit devnet in <code className="text-dim">just test</code>.
              Each refusal names the Aiken test that proves the validator rejects it.
            </p>
          </Glass>
        </div>
      </Section>

      {/* 03 States */}
      <Section id="rules" className="!pt-0">
        <SectionHead index="03" label="Rules" title="Three states decide" accent="who can do what.">
          A Position NFT is always in exactly one place: in a wallet, at the market, or burned.
        </SectionHead>
        <Glass rv="rise" className="mt-12 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-white/[0.06]">
                <th className="label px-5 py-4 font-normal">Action</th>
                {(
                  [
                    ["Streaming", "NFT in a wallet", "streaming"],
                    ["Listed", "NFT at the market", "listed"],
                    ["Closed", "NFT burned", "closed"],
                  ] as const
                ).map(([t, sub, tone]) => (
                  <th key={t} className="px-5 py-4 font-normal">
                    <Pill tone={tone} dot={tone !== "closed"}>
                      {t}
                    </Pill>
                    <div className="mt-1.5 text-xs text-mute">{sub}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]" data-rv="stagger" data-from="left">
              {STATES.map((r) => (
                <tr key={r.action}>
                  <td className="px-5 py-3.5 text-paper">{r.action}</td>
                  {r.cells.map((c, i) => (
                    <td
                      key={i}
                      className={`px-5 py-3.5 ${c.tone === "ok" ? "text-stream" : c.tone === "note" ? "text-listed" : "text-faint"}`}
                    >
                      {c.who}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Glass>
      </Section>

      {/* 04 Yield */}
      <Section id="pricing" className="!pt-0">
        <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
          <SectionHead index="04" label="Pricing" title="The discount is the yield." accent="Fixed on day one.">
            Every listing on the exchange shows its discount to face value and the APY it implies, computed from the same
            linear unlock curve the vault enforces.
          </SectionHead>
          <div data-rv="rise">
            <YieldCalculator />
          </div>
        </div>
      </Section>

      {/* 05 AI agents */}
      <Section id="agents" className="!pt-0">
        <SectionHead index="05" label="AI agents · MCP" title="Your AI agent finds the yield." accent="You sign.">
          Leftur runs a Model Context Protocol server. Claude, Codex, Cursor, Grok, Antigravity or any MCP client can read
          every stream, price it and prepare the transaction for your wallet. Nothing moves until you approve it.
        </SectionHead>
        <AgentsSection />
      </Section>

      {/* 06 Refusals */}
      <Section id="refusals" className="!pt-0">
        <SectionHead index="06" label="Security" title="The validator refuses." accent="Not the app.">
          A refused trade is not an error message from our server. It is a transaction that cannot be built, because the
          ledger would reject it. Each line below is an Aiken test that tries the attack and must fail.
        </SectionHead>
        <Glass rv="rise" className="mt-12 overflow-hidden">
          <div className="hidden grid-cols-[1.1fr_1fr_1fr] gap-6 border-b border-white/[0.06] px-5 py-3.5 md:grid">
            <span className="label">Attempt</span>
            <span className="label">Rule that stops it</span>
            <span className="label">Test</span>
          </div>
          <ul className="refusals divide-y divide-white/[0.05]" data-rv="stagger" data-from="left">
            {REFUSALS.map(([attempt, rule, test]) => (
              <li key={test} className="grid gap-2 px-5 py-4 md:grid-cols-[1.1fr_1fr_1fr] md:gap-6">
                <span className="flex gap-3 text-paper">
                  <span className="stamp-x inline-block text-refused"><IconCross /></span>
                  {attempt}
                </span>
                <span className="text-sm text-dim">{rule}</span>
                <span className="test-name truncate font-mono text-[11.5px] text-refused/80" title={test}>
                  {test}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-4">
            <span className="text-sm text-mute">121 tests in on-chain/validators, all passing in CI.</span>
            <Button to="/verify" size="sm" variant="secondary">
              Every claim and its test →
            </Button>
          </div>
        </Glass>
      </Section>

      {/* 06 Fees */}
      <Section id="fees" className="!pt-0">
        <SectionHead index="07" label="Business model" title="How Leftur" accent="makes money.">
          Two fees, both enforced on-chain and paid to the treasury address stored in the contracts-library Settings
          datum. Neither can be skipped by building the transaction by hand.
        </SectionHead>
        <div className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-rv="stagger">
          {FEES.map(([n, k, v, sub, body]) => (
            <Glass key={k} className="lift flex flex-col p-6">
              <div className="label">
                <span className="text-azure">{n}</span> / {k}
              </div>
              <div className="num mt-6 text-[38px] leading-none text-paper">
                <CountUp value={v} />
              </div>
              <div className="mt-2 text-sm text-dim">{sub}</div>
              <p className="mt-6 border-t border-white/[0.06] pt-4 text-[13px] leading-relaxed text-mute">{body}</p>
            </Glass>
          ))}
        </div>
        <Glass rv="rise" className="mt-3 grid gap-6 p-6 md:grid-cols-[1fr_auto] md:items-center">
          <p className="text-sm leading-relaxed text-dim">
            <span className="text-paper">Illustration, not a forecast:</span> 10M ADA of new streams a year earns 25,000 ADA
            in creation fees. If a quarter of them trade once, that adds 12,500 ADA in trade fees.
          </p>
          <div className="num text-2xl text-azure">
            <CountUp value="37,500 ADA / yr" ms={1800} />
          </div>
        </Glass>
      </Section>

      {/* 08 Built on */}
      <Section id="stack" className="!pt-0">
        <SectionHead index="08" label="Built on" title="The library does the maths." accent="We add the market.">
          Leftur calls IOG's contracts-library unmodified for every unlock calculation, and keeps its own code to the
          Position NFT and the market.
        </SectionHead>
        <div className="mt-12 grid gap-3 md:grid-cols-2 lg:grid-cols-4" data-rv="stagger">
          {(
            [
              [["contracts"], "contracts-library · vesting/linear", "Unlock maths, exact remainders, no merging of streams, datum immutability. Called unmodified on every claim."],
              [["contracts"], "contracts-library · settings", "Fee rates, treasury and pause flag in one authenticated UTxO, changed through propose and apply."],
              [["aiken", "cardano"], "Aiken on Cardano", "Three validators: the vault (Position NFT policy and vesting spend in one script), the market and the offer book."],
              [["mesh", "yaci"], "MeshJS · Yaci DevKit", "The SDK, CLI and this app share one transaction builder, tested end to end on a local devnet."],
            ] as [string[], string, string][]
          ).map(([logos, k, v]) => (
            <Glass key={k} className="lift p-6">
              <div className="flex items-center gap-2.5">
                {logos.map((l) => (
                  <span key={l} className="chip grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/[0.04]">
                    <LogoMark item={STACK[l]!} size={22} />
                  </span>
                ))}
              </div>
              <div className="mt-5 font-mono text-[12px] text-azure">{k}</div>
              <p className="mt-3 text-sm leading-relaxed text-dim">{v}</p>
            </Glass>
          ))}
        </div>
      </Section>

      {/* 09 Today */}
      <Section id="status" className="!pt-0">
        <SectionHead index="09" label="Status" title="What runs today," accent="and what does not yet." />
        <div className="mt-12 grid gap-3 md:grid-cols-2" data-rv="stagger">
          <Glass className="lift p-6">
            <Pill tone="live" dot>
              Runs today
            </Pill>
            <ul className="ticks mt-5 space-y-3 text-sm text-dim" data-rv="ticks">
              {[
                "Create, claim, list, cancel, buy and final claim with burn, from this app or the CLI",
                "Any CIP-30 wallet: Lace, Eternl, Vespr, Typhon, Yoroi and others, or a burner on Preprod",
                "A live view of every position: what has vested ticks up by the second",
                "Every on-chain action shows its progress, its hash and an explorer link",
                "Payroll: one transaction opens a stream for every recipient",
                "Partial sales: split a position in two and list one part",
                "Offers: bid on any position; the holder accepts in one transaction",
                "Streams in ADA or any native token your wallet holds",
                "Every Position NFT shows up in wallets as a certificate",
                "Revenue read from the chain, and an Attack lab that tries to cheat the validators",
                "An MCP server: Claude, Codex, Cursor and other AI agents read the market and prepare transactions you sign",
                "Asks in ADA or any native asset, with an optional expiry",
                "Fees and pause read from a contracts-library Settings UTxO",
                "Full lifecycle on a Yaci DevKit devnet in every test run",
                ...(isDeployed("mainnet") ? ["Deployed on Preprod and Mainnet, one switch in the header"] : []),
              ].map((t) => (
                <li key={t} className="flex gap-3">
                  <IconCheck className="mt-[3px] text-stream" />
                  {t}
                </li>
              ))}
            </ul>
          </Glass>
          <Glass className="lift p-6">
            <Pill tone="listed">Not yet</Pill>
            <ul className="ticks mt-5 space-y-3 text-sm text-dim" data-rv="ticks">
              {[
                "Multi-asset bundles in the app (the validators already accept them)",
                "Auctions: a sale is a fixed ask or an accepted offer",
                "Reference scripts: the validators travel in each transaction, which caps a payroll batch",
                ...(isDeployed("mainnet") ? [] : ["A Mainnet deployment (the app already switches networks)"]),
              ].map((t) => (
                <li key={t} className="flex gap-3">
                  <IconPending className="mt-[3px] text-listed" />
                  {t}
                </li>
              ))}
            </ul>
          </Glass>
        </div>
      </Section>

      {/* FAQ */}
      <Section id="faq" className="!pt-0">
        <div className="grid gap-12 lg:grid-cols-[0.7fr_1.3fr]">
          <SectionHead label="Questions" title="Asked" accent="often." />
          <Glass rv="stagger" className="divide-y divide-white/[0.06]">
            {FAQ.map(([q, a], i) => (
              <Faq key={q} q={q} a={a} open={openFaq === i} onToggle={() => setOpenFaq((o) => (o === i ? null : i))} />
            ))}
          </Glass>
        </div>
      </Section>

      {/* Closing */}
      <Section className="!pt-0">
        <Glass lit rv="head" className="relative overflow-hidden px-6 py-16 text-center sm:px-12 sm:py-20">
          <div className="pointer-events-none absolute inset-x-0 -top-24 mx-auto h-48 w-2/3 rounded-full bg-cobalt/25 blur-3xl breathe" />
          <Display className="relative text-[clamp(34px,5vw,64px)] leading-[1.02]" accent="liquid today." split>
            Your stream,
          </Display>
          <p className="sub relative mx-auto mt-5 max-w-lg text-dim">
            Two minutes on Preprod with a burner wallet. Test ADA from the faucet, no extension, no real funds.
          </p>
          <div className="sub relative mt-9 flex flex-wrap justify-center gap-3">
            <Button to="/exchange" size="lg">
              Open the exchange
            </Button>
            <Button to="/create" size="lg" variant="secondary">
              Create a stream
            </Button>
          </div>
        </Glass>
      </Section>
    </div>
  );
}

/** One FAQ row. The page keeps one answer open at a time. */
function Faq({ q, a, open, onToggle }: { q: string; a: ReactNode; open: boolean; onToggle: () => void }) {
  return (
    <div>
      <button
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-6 px-6 py-5 text-left"
        aria-expanded={open}
      >
        <span className="text-[15.5px] text-paper">{q}</span>
        <span className={`font-mono text-xl text-azure transition-transform ${open ? "rotate-45" : ""}`}>+</span>
      </button>
      {open && <p className="-mt-1 animate-rise px-6 pb-6 text-sm leading-relaxed text-dim">{a}</p>}
    </div>
  );
}

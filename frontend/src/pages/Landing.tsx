import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { Badge, Button, Card } from "../components/ui";
import { fmtPct, quote, YEAR_MS } from "../lib/yield";
import { YieldCalculator } from "./landing/YieldCalculator";
import { AnatomyDiagram, BuyTxDiagram, LifecycleTimeline } from "./landing/Diagrams";

// Worked example used in the hero: a 10,000 ADA stream with 12 months left,
// listed for 9,400 ADA.
const example = { total: 10_000n, locked: 10_000n, start: 0, end: YEAR_MS };
const exampleQuote = quote(example, 9_400, 0);

function Section({
  id,
  eyebrow,
  title,
  intro,
  children,
  tinted,
}: {
  id?: string;
  eyebrow: string;
  title: ReactNode;
  intro?: ReactNode;
  children: ReactNode;
  tinted?: boolean;
}) {
  return (
    <section id={id} className={tinted ? "border-y border-line bg-surface/50" : ""}>
      <div className="mx-auto max-w-page px-5 py-24">
        <div className="max-w-2xl">
          <div className="text-sm font-medium text-mint">{eyebrow}</div>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h2>
          {intro && <p className="mt-4 text-lg leading-relaxed text-muted">{intro}</p>}
        </div>
        <div className="mt-12">{children}</div>
      </div>
    </section>
  );
}

function VestingCurve() {
  const W = 420;
  const H = 220;
  const pad = 28;
  const x0 = pad;
  const x1 = W - pad;
  const y0 = H - pad;
  const y1 = pad;
  const nowX = x0 + (x1 - x0) * 0.38;
  const claimedX = x0 + (x1 - x0) * 0.22;
  const yAt = (x: number) => y0 - ((x - x0) / (x1 - x0)) * (y0 - y1);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Linear vesting curve">
      <defs>
        <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke="#2c3644" strokeWidth="2" />
        </pattern>
        <linearGradient id="mintfill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#7cf5c4" stopOpacity=".45" />
          <stop offset="1" stopColor="#7cf5c4" stopOpacity=".08" />
        </linearGradient>
      </defs>
      <line x1={x0} y1={y0} x2={x1} y2={y0} stroke="#2c3644" />
      <line x1={x0} y1={y0} x2={x0} y2={y1 - 6} stroke="#2c3644" />
      <polygon points={`${x0},${y0} ${claimedX},${yAt(claimedX)} ${claimedX},${y0}`} fill="#5b6773" opacity=".5" />
      <polygon
        points={`${claimedX},${y0} ${claimedX},${yAt(claimedX)} ${nowX},${yAt(nowX)} ${nowX},${y0}`}
        fill="url(#mintfill)"
      />
      <polygon points={`${nowX},${y0} ${nowX},${yAt(nowX)} ${x1},${y1} ${x1},${y0}`} fill="url(#hatch)" />
      <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="#7cf5c4" strokeWidth="2.5" />
      <line x1={nowX} y1={y1 - 6} x2={nowX} y2={y0} stroke="#e6edf3" strokeDasharray="3 4" opacity=".6" />
      <text x={nowX} y={y1 - 10} textAnchor="middle" fill="#e6edf3" fontSize="11" fontFamily="Inter">
        sold here
      </text>
      <text x={x0} y={H - 8} fill="#5b6773" fontSize="10" fontFamily="JetBrains Mono">start</text>
      <text x={x1} y={H - 8} textAnchor="end" fill="#5b6773" fontSize="10" fontFamily="JetBrains Mono">end</text>
      <text x={(nowX + x1) / 2 + 20} y={y0 - 14} textAnchor="middle" fill="#8b98a5" fontSize="11" fontFamily="Inter">
        still locked → buyer
      </text>
      <g fontSize="10" fontFamily="Inter">
        <rect x={x0 + 8} y={y1} width="8" height="8" fill="#5b6773" opacity=".7" />
        <text x={x0 + 20} y={y1 + 8} fill="#8b98a5">claimed</text>
        <rect x={x0 + 70} y={y1} width="8" height="8" fill="#7cf5c4" opacity=".6" />
        <text x={x0 + 82} y={y1 + 8} fill="#8b98a5">claimable now</text>
      </g>
    </svg>
  );
}

const personas = [
  {
    who: "Catalyst proposer",
    story:
      "Funded for a 9-month build and paid in milestones. Wants to hire a second developer now, not after the grant has paid out.",
  },
  {
    who: "DAO contributor",
    story:
      "Paid by a monthly stream from a treasury. Has a hardware bill due this week and three months of earned payroll still locked.",
  },
  {
    who: "Token team",
    story:
      "Core allocation unlocks over 24 months. Wants to diversify part of it openly, at a price the market sets, without an off-chain side deal.",
  },
];

const steps = [
  {
    n: "01",
    title: "Lock a stream",
    body: "A DAO, grant program or team locks ADA or any native asset into a linear vesting vault. A one-of-one Position NFT is minted in the same transaction.",
  },
  {
    n: "02",
    title: "Claim as it vests",
    body: "Whoever holds the Position NFT can claim the vested amount at any time. There is no fixed beneficiary key, so the right to claim can move.",
  },
  {
    n: "03",
    title: "List at a discount",
    body: "Need liquidity today? List the Position NFT with an ask price in ADA or a stablecoin. You can cancel and reclaim it at any time.",
  },
  {
    n: "04",
    title: "Buy fixed yield",
    body: "A buyer pays the ask in one atomic transaction and receives the NFT, and with it the rest of the stream. The discount sets their return.",
  },
];

const comparison: { row: string; leftur: string; otc: string; lend: string; wait: string }[] = [
  { row: "Liquidity today", leftur: "Yes", otc: "Yes", lend: "Partial (LTV)", wait: "No" },
  { row: "Trust required", leftur: "None, settled on-chain", otc: "Counterparty", lend: "Protocol + oracle", wait: "None" },
  { row: "Liquidation risk", leftur: "None", otc: "None", lend: "Yes", wait: "None" },
  { row: "Price discovery", leftur: "Open order book", otc: "Private", lend: "Oracle-driven", wait: "—" },
  { row: "Works for locked funds", leftur: "Yes", otc: "Only via promises", lend: "Rarely", wait: "—" },
  { row: "Cost", leftur: "0.5% fee + discount", otc: "Negotiated", lend: "Interest", wait: "Opportunity cost" },
];

const architecture = [
  {
    name: "leftur_vault",
    kind: "Mint + spend handlers, one script",
    body: "The mint handler is the Position NFT policy. The spend handler is the vault. They share a script hash, so the NFT's policy ID is the vault's address. Every Position NFT is provably backed by a vault that was created in the same transaction.",
    lib: "contracts-library vesting/linear",
  },
  {
    name: "leftur_market",
    kind: "Spend handler",
    body: "Holds listed Position NFTs. Buy pays the seller and the treasury in outputs tagged with the listing's own reference, so one payment can never settle two listings. Cancel requires the seller's signature.",
    lib: "reads contracts-library Settings",
  },
  {
    name: "Settings UTxO",
    kind: "contracts-library settings_typed",
    body: "Holds the treasury address, trade and creation fee rates, and a pause switch, behind the library's propose-then-apply governance. Leftur refuses any fee above a 10% hard cap.",
    lib: "contracts-library settings",
  },
];

const guarantees = [
  ["Atomic settlement", "The NFT, the seller payment and the protocol fee move in one transaction, or not at all.", "market"],
  ["No double satisfaction", "Each payment carries the listing's own output reference as its datum, so it counts for exactly one listing.", "market"],
  ["Bounded time", "Claims need a finite validity range, and the vested amount is read from its lower bound. You cannot claim ahead of the schedule.", "vault"],
  ["Immutable schedule", "Each partial claim must recreate the vault at the same address with the same datum, holding at least the unvested remainder.", "vault"],
  ["No fee bypass", "Fees come only from the authentic Settings UTxO, found by its NFT. A counterfeit settings input is ignored.", "market + vault"],
  ["Seller-only cancel", "Only the listing seller's payment key can withdraw it, checked against the transaction signatures.", "market"],
  ["Pause never traps funds", "Pausing stops new streams and new purchases only. Claims, cancels and recovery always work.", "design"],
  ["Fee hard cap", "Fee rates above 10% are rejected on-chain, even if the settings key is compromised.", "protocol"],
];

const useCases = [
  ["Grant programs", "Pay Catalyst-style grants as streams. Recipients can raise working capital without breaking milestones."],
  ["DAO payroll", "Contributors get a stream they can claim from or sell. The DAO's payment terms don't change."],
  ["Token launches", "Team and investor vesting becomes transparent and tradable, with price discovery replacing private OTC."],
  ["Fixed-income seekers", "Treasuries and funds buy discounted streams for a known return with no liquidation engine."],
];

const roadmap = [
  {
    phase: "Now",
    title: "Preprod MVP",
    items: ["Vault, Position NFT and market validators", "Settings-driven fees and pause switch", "Marketplace, portfolio and proof views"],
  },
  {
    phase: "Next",
    title: "Mainnet readiness",
    items: ["Independent audit of the Leftur validators", "Stablecoin asks (DJED, USDM) in the UI", "Hosted indexer for instant listing discovery"],
  },
  {
    phase: "Later",
    title: "Deeper markets",
    items: ["Split a position and sell part of a stream", "Bids: buyers post offers, holders accept", "CIP-68 metadata and wallet display for positions"],
  },
];

const faqs: [string, ReactNode][] = [
  [
    "What exactly does a buyer get?",
    "The Position NFT. Whoever holds it can claim everything that has vested and not yet been claimed, now and as the rest unlocks. The vault never moves; only the right to claim it does.",
  ],
  [
    "Can the stream's creator take the money back?",
    "Only after the stream's recovery time, which the contracts require to be strictly after the end date (Leftur defaults to 90 days after). Until then, only the NFT holder can touch the funds. The marketplace shows the recovery date for every stream; claim before it.",
  ],
  [
    "What happens to my claimable balance when I list?",
    "Listing moves the NFT into the market script, so you can't claim while it's listed. Claim first, then list. A buyer receives whatever is claimable at the moment they buy, and the APY shown accounts for it.",
  ],
  [
    "Who controls the fees and the pause switch?",
    "A contracts-library Settings UTxO governed by a key, using the library's propose-then-apply process. Even so, the validators reject fees above 10%, and pausing can never block a claim, cancel or recovery.",
  ],
  [
    "Is it audited?",
    "No. Leftur runs on Cardano Preprod, a testnet. The validators have unit and property tests for every security property listed above, and they build on IOG's contracts-library, which is itself pre-release. An audit comes before any mainnet deployment.",
  ],
  [
    "Which assets work?",
    "Streams can lock ADA or any Cardano native asset. Listings can ask for ADA or any native asset, such as a stablecoin. The APY is computed when the stream and the ask are in the same unit.",
  ],
];

export function Landing() {
  return (
    <div>
      {/* HERO */}
      <section className="relative overflow-hidden">
        <div className="grid-bg pointer-events-none absolute inset-0" />
        <div className="relative mx-auto grid max-w-page items-center gap-12 px-5 pb-16 pt-16 md:grid-cols-[1.1fr_1fr] md:pt-24">
          <div>
            <Badge tone="mint">Built for Cardano Preprod</Badge>
            <h1 className="mt-5 text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl md:text-6xl">
              Sell the future.
              <br />
              <span className="text-mint">Buy the yield.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">
              Leftur turns locked vesting streams on Cardano into tradable positions. Holders get liquidity today. Buyers
              lock in a fixed return as the stream unlocks, with no oracle and no liquidation risk.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/market">
                <Button className="px-5 py-3 text-base">Browse streams</Button>
              </Link>
              <a href="#how">
                <Button variant="outline" className="px-5 py-3 text-base">
                  How it works
                </Button>
              </a>
            </div>
            <dl className="mt-12 grid max-w-lg grid-cols-3 gap-6 border-t border-line pt-6">
              {[
                ["1 tx", "atomic swap"],
                ["0.5%", "trade fee"],
                ["0", "liquidations"],
              ].map(([v, l]) => (
                <div key={l}>
                  <dt className="num text-2xl font-semibold">{v}</dt>
                  <dd className="mt-1 text-sm text-faint">{l}</dd>
                </div>
              ))}
            </dl>
          </div>

          <Card className="p-6 shadow-[0_0_80px_-20px_rgba(124,245,196,0.25)]">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs uppercase tracking-wider text-faint">Example listing</div>
                <div className="mt-1 font-medium">Catalyst grant · 10,000 ADA</div>
              </div>
              <Badge tone="amber">{fmtPct(exampleQuote.discountPct)} off</Badge>
            </div>
            <div className="mt-4">
              <VestingCurve />
            </div>
            <div className="mt-4 grid grid-cols-3 gap-4 rounded-xl bg-raised p-4">
              <div>
                <div className="text-xs text-faint">Remaining</div>
                <div className="num mt-1 font-semibold">10,000 ADA</div>
              </div>
              <div>
                <div className="text-xs text-faint">Ask</div>
                <div className="num mt-1 font-semibold">9,400 ADA</div>
              </div>
              <div>
                <div className="text-xs text-faint">Implied APY</div>
                <div className="num mt-1 font-semibold text-mint">{fmtPct(exampleQuote.apy)}</div>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-faint">
              12 months of linear unlocks bought for 94% of face value.
            </p>
          </Card>
        </div>

        <div className="relative border-t border-line">
          <div className="mx-auto flex max-w-page flex-wrap items-center justify-center gap-x-10 gap-y-3 px-5 py-6 text-sm text-faint">
            <span>Built with</span>
            {["Aiken", "MeshJS", "IOG contracts-library", "Yaci DevKit", "cardano-init"].map((t) => (
              <span key={t} className="font-medium text-muted">
                {t}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* PROBLEM */}
      <Section
        tinted
        eyebrow="The problem"
        title="Earned value, frozen until unlock day."
        intro="Grants, payroll streams and token allocations all pay out over months. The people who earned them often need working capital now. Today their options are waiting, or trusting a stranger in an off-chain OTC deal."
      >
        <div className="grid gap-4 md:grid-cols-3">
          {personas.map((p) => (
            <Card key={p.who} className="p-6">
              <div className="text-sm font-medium text-amber">{p.who}</div>
              <p className="mt-3 leading-relaxed text-muted">“{p.story}”</p>
            </Card>
          ))}
        </div>
        <p className="mt-8 max-w-3xl text-muted">
          On the other side, holders of ADA and stablecoins want predictable yield without liquidation engines or
          oracle risk. A vesting stream is exactly that: a known amount on a known schedule. It just has no market yet.
        </p>
      </Section>

      {/* SOLUTION / ANATOMY */}
      <Section
        eyebrow="The idea"
        title="Make the right to claim a token."
        intro="Most vesting contracts name one wallet as the beneficiary forever. Leftur's vault names a Position NFT instead. Whoever holds the NFT holds the stream, and NFTs can be traded."
      >
        <AnatomyDiagram />
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {[
            ["The vault never moves", "Funds stay in the same script. The schedule in its datum cannot be changed, even when part of it is claimed."],
            ["The NFT is the key", "Claiming requires the Position NFT in the transaction. Sell the NFT and you've sold the stream."],
            ["The listing is the offer", "The market script holds the NFT until someone pays the ask, or until the seller cancels."],
          ].map(([t, b]) => (
            <div key={t}>
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{b}</p>
            </div>
          ))}
        </div>
      </Section>

      {/* HOW IT WORKS */}
      <Section id="how" tinted eyebrow="How it works" title="Four actions, all on-chain.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s) => (
            <Card key={s.n} className="p-6">
              <div className="font-mono text-sm text-mint">{s.n}</div>
              <h3 className="mt-4 text-lg font-semibold">{s.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
            </Card>
          ))}
        </div>
        <Card className="mt-6 p-8">
          <div className="mb-8 text-sm font-medium text-muted">Life of one stream</div>
          <LifecycleTimeline />
        </Card>
      </Section>

      {/* CALCULATOR */}
      <Section
        eyebrow="Yield calculator"
        title="See what a discount is worth."
        intro="A buyer's return depends on only two things: the discount and how long the stream takes to unlock. Move the sliders."
      >
        <YieldCalculator />
      </Section>

      {/* TWO SIDES */}
      <Section tinted eyebrow="Two sides, one trade" title="Liquidity for one, fixed yield for the other.">
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="p-8">
            <Badge tone="amber">For holders</Badge>
            <h3 className="mt-4 text-2xl font-semibold">Liquidity without defaulting.</h3>
            <ul className="mt-5 space-y-3 text-muted">
              <li>• Sell the whole remaining stream in one listing, at a price you set.</li>
              <li>• Ask in ADA or any native asset, such as a stablecoin.</li>
              <li>• Add an optional expiry so a stale price can't be filled later.</li>
              <li>• Cancel any time and the NFT comes straight back to you.</li>
              <li>• The grantor's terms are untouched. You trade your right to claim, not the grant.</li>
            </ul>
          </Card>
          <Card className="p-8">
            <Badge tone="mint">For yield seekers</Badge>
            <h3 className="mt-4 text-2xl font-semibold">Fixed rate, enforced by the chain.</h3>
            <ul className="mt-5 space-y-3 text-muted">
              <li>• Your return is set at purchase, and the APY is shown before you sign.</li>
              <li>• Funds sit in a vault only the NFT holder can claim from.</li>
              <li>• There is nothing to liquidate and no price feed to manipulate.</li>
              <li>• Claim as often as you like, or resell the position to someone else.</li>
              <li>• Each stream's schedule, remaining balance and recovery date are on-chain to check.</li>
            </ul>
          </Card>
        </div>
      </Section>

      {/* COMPARISON */}
      <Section eyebrow="Compared" title="Why not just borrow, or do an OTC deal?">
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-surface text-xs uppercase tracking-wider text-faint">
              <tr>
                <th className="px-5 py-4 font-medium" />
                <th className="px-5 py-4 font-medium text-mint">Leftur</th>
                <th className="px-5 py-4 font-medium">OTC deal</th>
                <th className="px-5 py-4 font-medium">Borrow against tokens</th>
                <th className="px-5 py-4 font-medium">Wait</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {comparison.map((r) => (
                <tr key={r.row}>
                  <td className="px-5 py-4 font-medium">{r.row}</td>
                  <td className="px-5 py-4 text-fg">{r.leftur}</td>
                  <td className="px-5 py-4 text-muted">{r.otc}</td>
                  <td className="px-5 py-4 text-muted">{r.lend}</td>
                  <td className="px-5 py-4 text-muted">{r.wait}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {/* ARCHITECTURE */}
      <Section
        tinted
        eyebrow="Under the hood"
        title="Two Aiken validators on top of IOG's contracts-library."
        intro="Leftur reuses the parts that should be shared: the linear vesting math and the Settings governance pattern from the contracts-library, called unmodified. Its own code adds the Position NFT, the transferable claim right and the market."
      >
        <div className="grid gap-4 lg:grid-cols-3">
          {architecture.map((a) => (
            <Card key={a.name} className="flex flex-col p-6">
              <div className="font-mono text-sm text-mint">{a.name}</div>
              <div className="mt-1 text-xs text-faint">{a.kind}</div>
              <p className="mt-4 flex-1 text-sm leading-relaxed text-muted">{a.body}</p>
              <div className="mt-5">
                <Badge>{a.lib}</Badge>
              </div>
            </Card>
          ))}
        </div>
        <Card className="mt-6 p-8">
          <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-semibold">Anatomy of a Buy</h3>
            <span className="text-xs text-faint">9,400 ADA ask · 0.5% fee</span>
          </div>
          <BuyTxDiagram />
        </Card>
      </Section>

      {/* SECURITY */}
      <Section
        eyebrow="Security model"
        title="Every guarantee has a test behind it."
        intro="Each property below is checked by Aiken unit tests, and the arithmetic ones also by property-based tests that run hundreds of random cases on every build."
      >
        <div className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
          {guarantees.map(([t, b, where]) => (
            <div key={t} className="flex flex-col bg-ink p-6">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{b}</p>
              <div className="mt-4 font-mono text-[11px] uppercase tracking-wider text-faint">{where}</div>
            </div>
          ))}
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {[
            ["66", "on-chain tests"],
            ["8", "property-based tests"],
            ["0", "compiler warnings"],
          ].map(([v, l]) => (
            <Card key={l} className="px-6 py-5">
              <div className="num text-3xl font-semibold">{v}</div>
              <div className="mt-1 text-sm text-faint">{l}</div>
            </Card>
          ))}
        </div>
      </Section>

      {/* BUSINESS MODEL */}
      <Section
        tinted
        eyebrow="Business model"
        title="Small fees, collected by the contracts themselves."
        intro="Both fees are read from the protocol's on-chain Settings and paid straight to the treasury inside the user's own transaction. There is no off-chain billing and no way around them."
      >
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="p-6">
            <div className="num text-4xl font-semibold text-mint">0.50%</div>
            <div className="mt-2 font-medium">Secondary trade fee</div>
            <p className="mt-1 text-sm text-muted">Charged on every stream sale, from the buyer's payment.</p>
          </Card>
          <Card className="p-6">
            <div className="num text-4xl font-semibold text-mint">0.25%</div>
            <div className="mt-2 font-medium">Stream creation fee</div>
            <p className="mt-1 text-sm text-muted">Charged when a DAO, grant program or team opens a new stream.</p>
          </Card>
          <Card className="p-6">
            <div className="num text-4xl font-semibold">≤ 10%</div>
            <div className="mt-2 font-medium">Hard cap in code</div>
            <p className="mt-1 text-sm text-muted">Rates are adjustable through Settings governance, but never above 10%.</p>
          </Card>
        </div>
        <Card className="mt-6 overflow-hidden">
          <div className="border-b border-line px-6 py-4 text-sm font-medium">
            Illustrative protocol revenue <span className="text-faint">(not a forecast)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-xs uppercase tracking-wider text-faint">
                <tr>
                  <th className="px-6 py-3 text-left font-medium">Monthly volume</th>
                  <th className="px-6 py-3 text-right font-medium">New streams</th>
                  <th className="px-6 py-3 text-right font-medium">Secondary trades</th>
                  <th className="px-6 py-3 text-right font-medium">Monthly revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {[
                  [1_000_000, 500_000],
                  [10_000_000, 5_000_000],
                  [50_000_000, 25_000_000],
                ].map(([created, traded]) => (
                  <tr key={created}>
                    <td className="px-6 py-3 text-muted">Scenario</td>
                    <td className="num px-6 py-3 text-right">{created.toLocaleString()} ADA</td>
                    <td className="num px-6 py-3 text-right">{traded.toLocaleString()} ADA</td>
                    <td className="num px-6 py-3 text-right font-medium text-mint">
                      {(created * 0.0025 + traded * 0.005).toLocaleString()} ADA
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </Section>

      {/* USE CASES */}
      <Section eyebrow="Who it's for" title="Anywhere value is paid over time.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {useCases.map(([t, b]) => (
            <Card key={t} className="p-6">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{b}</p>
            </Card>
          ))}
        </div>
      </Section>

      {/* ROADMAP */}
      <Section tinted eyebrow="Roadmap" title="From testnet MVP to a full market.">
        <div className="grid gap-4 md:grid-cols-3">
          {roadmap.map((r, i) => (
            <Card key={r.phase} className={`p-6 ${i === 0 ? "border-mint/40" : ""}`}>
              <Badge tone={i === 0 ? "mint" : "neutral"}>{r.phase}</Badge>
              <h3 className="mt-4 text-lg font-semibold">{r.title}</h3>
              <ul className="mt-4 space-y-2 text-sm text-muted">
                {r.items.map((it) => (
                  <li key={it} className="flex gap-2">
                    <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-faint" />
                    {it}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </Section>

      {/* FAQ */}
      <Section eyebrow="FAQ" title="Questions worth asking.">
        <div className="divide-y divide-line rounded-2xl border border-line">
          {faqs.map(([q, a]) => (
            <details key={q} className="group px-6 py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                {q}
                <span className="text-faint transition group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 max-w-3xl leading-relaxed text-muted">{a}</p>
            </details>
          ))}
        </div>
      </Section>

      {/* CTA */}
      <section className="mx-auto max-w-page px-5 pb-24">
        <Card className="relative overflow-hidden px-8 py-14 text-center">
          <div className="grid-bg pointer-events-none absolute inset-0 opacity-60" />
          <div className="relative">
            <h2 className="text-3xl font-semibold tracking-tight">Try it on Preprod in two minutes.</h2>
            <p className="mx-auto mt-3 max-w-xl text-muted">
              Connect Lace, Eternl or Vespr, or spin up a burner wallet in your browser. Test ADA is free.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link to="/market">
                <Button className="px-5 py-3 text-base">Open the marketplace</Button>
              </Link>
              <Link to="/create">
                <Button variant="outline" className="px-5 py-3 text-base">
                  Create a stream
                </Button>
              </Link>
              <Link to="/verify">
                <Button variant="ghost" className="px-5 py-3 text-base">
                  See on-chain proof →
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      </section>
    </div>
  );
}

// Explanatory diagrams for the landing page, drawn in HTML/CSS so they stay
// crisp and responsive.

function Box({
  title,
  kind,
  rows,
  tone = "neutral",
}: {
  title: string;
  kind: string;
  rows: [string, string][];
  tone?: "neutral" | "mint" | "amber";
}) {
  const border = { neutral: "border-line-strong", mint: "border-mint/40", amber: "border-amber/40" }[tone];
  const chip = { neutral: "text-muted", mint: "text-mint", amber: "text-amber" }[tone];
  return (
    <div className={`rounded-xl border ${border} bg-ink p-4`}>
      <div className={`text-[11px] font-medium uppercase tracking-wider ${chip}`}>{kind}</div>
      <div className="mt-1 font-semibold">{title}</div>
      <dl className="mt-3 space-y-1.5 font-mono text-[12px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-faint">{k}</dt>
            <dd className="truncate text-muted">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Arrow({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 py-2 text-center text-[11px] text-faint md:py-0">
      <span className="hidden md:block">{label}</span>
      <svg viewBox="0 0 48 12" className="hidden h-3 w-12 md:block" aria-hidden>
        <path d="M0 6h44M38 1l6 5-6 5" fill="none" stroke="#5b6773" strokeWidth="1.5" />
      </svg>
      <svg viewBox="0 0 12 32" className="h-8 w-3 md:hidden" aria-hidden>
        <path d="M6 0v28M1 22l5 6 5-6" fill="none" stroke="#5b6773" strokeWidth="1.5" />
      </svg>
      <span className="md:hidden">{label}</span>
    </div>
  );
}

/** Vault UTxO ⟷ Position NFT ⟷ Listing. */
export function AnatomyDiagram() {
  return (
    <div className="grid items-center gap-2 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
      <Box
        kind="Vault UTxO · script"
        title="The locked stream"
        tone="neutral"
        rows={[
          ["value", "10,000 ADA"],
          ["position", "03a1…f9"],
          ["start → end", "Jan → Dec"],
          ["beneficiary", "vault script"],
          ["locker", "DAO key"],
        ]}
      />
      <Arrow label="controlled by" />
      <Box
        kind="Position NFT · 1 of 1"
        title="The right to claim"
        tone="mint"
        rows={[
          ["policy", "= vault hash"],
          ["name", "seed-derived"],
          ["held by", "any wallet"],
          ["minted", "with the vault"],
          ["burned", "on final claim"],
        ]}
      />
      <Arrow label="can be listed" />
      <Box
        kind="Listing UTxO · market"
        title="The offer"
        tone="amber"
        rows={[
          ["value", "Position NFT"],
          ["ask", "9,400 ADA"],
          ["seller", "addr_test1…"],
          ["expiry", "optional"],
          ["fee", "from Settings"],
        ]}
      />
    </div>
  );
}

/** Inputs and outputs of one Buy transaction. */
export function BuyTxDiagram() {
  const input = (t: string, s: string) => (
    <div className="rounded-lg border border-line bg-ink px-3 py-2.5">
      <div className="text-sm font-medium">{t}</div>
      <div className="font-mono text-[11px] text-faint">{s}</div>
    </div>
  );
  const out = (t: string, s: string, tone: string) => (
    <div className={`rounded-lg border bg-ink px-3 py-2.5 ${tone}`}>
      <div className="text-sm font-medium">{t}</div>
      <div className="font-mono text-[11px] text-faint">{s}</div>
    </div>
  );
  return (
    <div className="grid items-center gap-4 md:grid-cols-[1fr_auto_1fr]">
      <div className="space-y-2">
        <div className="text-xs uppercase tracking-wider text-faint">Inputs</div>
        {input("Listing UTxO", "Position NFT · redeemer Buy")}
        {input("Buyer's wallet", "9,400+ ADA")}
        <div className="rounded-lg border border-dashed border-line-strong px-3 py-2.5">
          <div className="text-sm font-medium text-muted">Settings UTxO (reference)</div>
          <div className="font-mono text-[11px] text-faint">fee = 50 bps · treasury · paused?</div>
        </div>
      </div>
      <div className="flex justify-center">
        <div className="rounded-full border border-mint/40 bg-mint/10 px-4 py-2 text-center text-xs font-medium text-mint">
          one atomic
          <br />
          transaction
        </div>
      </div>
      <div className="space-y-2">
        <div className="text-xs uppercase tracking-wider text-faint">Outputs</div>
        {out("Seller", "9,353 ADA · tagged with listing ref", "border-line")}
        {out("Treasury", "47 ADA · tagged with listing ref", "border-mint/40")}
        {out("Buyer", "Position NFT", "border-amber/40")}
      </div>
    </div>
  );
}

/** Lifecycle of one stream, as a horizontal timeline. */
export function LifecycleTimeline() {
  const steps = [
    ["Create", "DAO locks funds, mints NFT", "0.25% fee"],
    ["Claim", "Holder claims vested ADA", "any time"],
    ["List", "Holder lists the NFT", "cancel any time"],
    ["Buy", "Buyer pays, takes NFT", "0.5% fee"],
    ["Claim", "New holder claims", "continues"],
    ["Final", "Last claim burns NFT", "stream closed"],
  ];
  return (
    <ol className="relative grid gap-6 md:grid-cols-6 md:gap-2">
      <div className="absolute left-0 right-0 top-[11px] hidden h-px bg-line-strong md:block" aria-hidden />
      {steps.map(([t, d, n], i) => (
        <li key={i} className="relative flex gap-4 md:block">
          <span
            className={`relative z-10 flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold ${
              i === 3 ? "border-amber bg-amber/15 text-amber" : "border-mint/60 bg-ink text-mint"
            }`}
          >
            {i + 1}
          </span>
          <div className="md:mt-3">
            <div className="font-medium">{t}</div>
            <div className="mt-0.5 text-sm text-muted">{d}</div>
            <div className="mt-1 text-xs text-faint">{n}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

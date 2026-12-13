import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { readActivity, type Activity, type ActivityCache, type ProtocolEvent } from "leftur-off-chain";
import { Address, Button, ChainLoader, Glass, GlassHead, Notice, PageHeader, Pill, Skeleton, Spinner, Stat, StatGrid } from "../components/ui";
import { config } from "../lib/config";
import { txLister } from "../lib/history";
import { decimalsOf, tickerOf } from "../lib/streams";
import { useWallet } from "../lib/wallet";
import { fmtAmount } from "../lib/yield";
import { fmtUnits } from "../lib/assets";
import { useTokens } from "../lib/tokens";

// How Leftur makes money, in numbers read from the chain: every create, every
// listing sale and every accepted offer on this network, and the fee each one
// paid the treasury.

/** Outputs of a transaction never change, so they are kept for the browser session. */
const sessionCache: ActivityCache = {
  getItem: (k) => {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      sessionStorage.setItem(k, v);
    } catch {
      // no storage: every visit reads the chain again
    }
  },
};

const DEFAULT_RATES = { createFeeBps: 25, tradeFeeBps: 50 };
const pct = (bps: number) => `${bps / 100}%`;
const ada = (lovelace: bigint, maxFrac = 6) => fmtAmount(lovelace, 6, maxFrac);
/** Exact, with the asset's own decimals. */
const amountOf = (unit: string, q: bigint) =>
  `${unit === "lovelace" ? ada(q) : fmtUnits(q, decimalsOf(unit))} ${tickerOf(unit)}`;
const when = (t: number | null) =>
  t === null
    ? "—"
    : new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const KIND: Record<ProtocolEvent["kind"], { label: string; amount: string; tone: "cobalt" | "streaming" | "listed" }> = {
  create: { label: "create", amount: "Stream size", tone: "cobalt" },
  sale: { label: "listing sale", amount: "Price", tone: "streaming" },
  offer: { label: "offer accepted", amount: "Offer", tone: "listed" },
};
/** A stream opened by a batch (payroll) transaction is labelled with its place in it. */
const kindLabel = (e: ProtocolEvent) =>
  e.batch && e.batch.size > 1 ? `create · batch ${e.batch.index + 1}/${e.batch.size}` : KIND[e.kind].label;

type State = { activity: Activity | null; error: string | null; loading: boolean };

function useActivity() {
  const { leftur, provider, version } = useWallet();
  const [state, setState] = useState<State>({ activity: null, error: null, loading: false });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!leftur || !provider) {
      setState({ activity: null, error: null, loading: false });
      return;
    }
    let cancelled = false;
    setState((s) => ({ ...s, error: null, loading: true }));
    readActivity(leftur, provider, { cache: sessionCache, network: config.network, listTxs: txLister(provider) })
      .then((activity) => {
        if (!cancelled) setState({ activity, error: null, loading: false });
      })
      .catch((e) => {
        if (!cancelled) setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e), loading: false }));
      });
    return () => {
      cancelled = true;
    };
  }, [leftur, provider, version, tick]);

  return { ...state, reload };
}

export function Revenue() {
  const { deployment, live } = useWallet();
  const { activity, error, loading, reload } = useActivity();
  // Fees in other assets show with their tickers and decimals once those are read.
  useTokens();
  const deployed = deployment?.settingsPolicyId != null;
  const rates = activity?.params ?? DEFAULT_RATES;
  const events = activity?.events ?? [];
  const adaTotals = activity?.totals.find((t) => t.unit === "lovelace");
  const others = activity?.totals.filter((t) => t.unit !== "lovelace") ?? [];
  const createFees = adaTotals?.createFees ?? 0n;
  const tradeFees = adaTotals?.tradeFees ?? 0n;
  const fees = createFees + tradeFees;
  const creates = activity?.totals.reduce((n, t) => n + t.creates, 0) ?? 0;
  const sales = activity?.totals.reduce((n, t) => n + t.sales, 0) ?? 0;
  const offers = activity?.totals.reduce((n, t) => n + t.offers, 0) ?? 0;
  const dash = (v: ReactNode) => (activity ? v : loading ? <Skeleton className="mt-2 h-7 w-24" /> : "—");
  // Ten events a page, newest first.
  const PAGE = 10;
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(events.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = useMemo(() => events.slice(at * PAGE, at * PAGE + PAGE), [events, at]);
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  return (
    <div className="mx-auto max-w-page px-5 pt-12">
      <PageHeader
        label="Revenue"
        title="How Leftur"
        accent="makes money."
        right={
          live ? (
            <Pill tone={config.testnet ? "listed" : "live"} dot>
              reading {config.network}
            </Pill>
          ) : (
            <Pill tone="demo">{deployed ? "no provider key" : "not deployed"}</Pill>
          )
        }
      >
        Two fees: {pct(rates.createFeeBps)} when a stream is created and {pct(rates.tradeFeeBps)} when one is sold,
        through a listing or an accepted offer. The validators refuse a transaction that does not pay them to the
        treasury. The figures below are read from{" "}
        {config.label} transactions, not estimated.
      </PageHeader>

      <StatGrid className="mt-10">
        <Stat
          label="Fees earned · ADA"
          value={dash(ada(fees))}
          accent
          hint={activity ? `${ada(createFees)} creation + ${ada(tradeFees)} trade` : "creation + trade"}
        />
        <Stat
          label="Volume traded · ADA"
          value={dash(ada(adaTotals?.traded ?? 0n))}
          hint={activity ? `${plural(sales, "listing sale")} · ${plural(offers, "accepted offer")}` : "listing sales and accepted offers"}
        />
        <Stat
          label="Streams created · ADA"
          value={dash(ada(adaTotals?.created ?? 0n))}
          hint={activity ? plural(creates, "stream") : "value locked at creation"}
        />
        <Stat
          label="Fee rates"
          value={
            <span className="text-[19px] sm:text-2xl">
              {pct(rates.createFeeBps)} · {pct(rates.tradeFeeBps)}
            </span>
          }
          hint={activity ? "creation · trade, read from Settings" : "creation · trade, defaults; Settings not read"}
        />
      </StatGrid>

      {!deployed && (
        <div className="mt-6">
          <Notice tone="warn" title={`Leftur is not deployed on ${config.label}`}>
            There is no deployment record for this network, so there is nothing to read. Switch network in the header.
          </Notice>
        </div>
      )}
      {deployed && !live && (
        <div className="mt-6">
          <Notice
            tone="warn"
            title="No provider key"
            action={
              <Button to="/verify" size="sm" variant="secondary">
                Add a provider key
              </Button>
            }
          >
            Add a {config.label} provider key to read the fees paid so far. No sample figures are shown here.
          </Notice>
        </div>
      )}
      {error && (
        <div className="mt-6">
          <Notice
            tone="error"
            title={`Could not read ${config.label}`}
            action={
              <Button size="sm" variant="secondary" onClick={reload}>
                Try again
              </Button>
            }
          >
            {error}
          </Notice>
        </div>
      )}

      <div className="mt-10 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <div className="min-w-0 space-y-6">
          <Glass className="overflow-hidden">
            <GlassHead
              title="Recent activity"
              meta={activity ? `${events.length} fee events · ${activity.scanned} transactions read` : "creates, sales and accepted offers"}
              right={
                loading ? (
                  <Spinner />
                ) : live ? (
                  <button onClick={reload} className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-mute hover:text-paper">
                    refresh
                  </button>
                ) : undefined
              }
            />
            <div className="hidden grid-cols-[1.1fr_1.1fr_1fr_1.2fr_1.2fr] gap-4 border-b border-white/[0.06] px-5 py-3 md:grid">
              {["Kind", "Amount", "Fee", "Time", "Transaction"].map((h, i) => (
                <span key={h} className={`label ${i === 1 || i === 2 ? "text-right" : ""}`}>
                  {h}
                </span>
              ))}
            </div>
            {!activity && loading && <ChainLoader label={`Reading ${config.label} transactions`} rows={5} />}
            {!activity && !loading && (
              <div className="px-5 py-10 text-sm text-mute">
                {error ? "Nothing could be read." : live ? "Nothing read yet." : "Shown once the chain can be read."}
              </div>
            )}
            {activity && events.length === 0 && (
              <div className="px-5 py-14 text-center">
                <div className="font-semibold text-paper">No fees yet on this network</div>
                <p className="mt-2 text-sm text-dim">
                  No stream has been created or sold on {config.label}. The first one will appear here.
                </p>
                <div className="mt-6">
                  <Button to="/create" size="sm">
                    Create a stream
                  </Button>
                </div>
              </div>
            )}
            <ul className="divide-y divide-white/[0.05]">
              {shown.map((e) => (
                <li
                  key={`${e.kind}-${e.txHash}-${e.position}`}
                  className="grid grid-cols-2 items-center gap-x-4 gap-y-3 px-5 py-3.5 md:grid-cols-[1.1fr_1.1fr_1fr_1.2fr_1.2fr]"
                >
                  <Cell label="Kind">
                    <Pill tone={KIND[e.kind].tone}>{kindLabel(e)}</Pill>
                  </Cell>
                  <Cell label={KIND[e.kind].amount} right>
                    {amountOf(e.unit, e.amount)}
                  </Cell>
                  <Cell label="Fee" right accent>
                    {amountOf(e.unit, e.fee)}
                  </Cell>
                  <Cell label="Time">
                    <span className="text-dim">{when(e.time)}</span>
                  </Cell>
                  <div className="col-span-2 min-w-0 md:col-span-1">
                    <Address value={e.txHash} kind="tx" head={8} tail={6} />
                  </div>
                </li>
              ))}
            </ul>
            {pages > 1 && (
              <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3">
                <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-mute">
                  {at * PAGE + 1}–{Math.min(events.length, at * PAGE + PAGE)} of {events.length}
                </span>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" disabled={at === 0} onClick={() => setPage(at - 1)}>
                    ← Newer
                  </Button>
                  <span className="font-mono text-[11px] text-mute">
                    {at + 1} / {pages}
                  </span>
                  <Button size="sm" variant="secondary" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
                    Older →
                  </Button>
                </div>
              </div>
            )}
            {events.length > 0 && (
              <p className="border-t border-white/[0.06] px-5 py-3.5 text-xs leading-relaxed text-mute">
                The fee column is the protocol fee. A small ADA fee arrives as a 1.5 ADA output, because the ledger
                sets a minimum output size, so the treasury receives more than the protocol fee on small trades. A
                batch pays the creation fees of all its streams in one output; each stream is shown with its own
                share. Splitting a stream is free and is not listed.
              </p>
            )}
          </Glass>

          <Projection createBps={rates.createFeeBps} tradeBps={rates.tradeFeeBps} fromSettings={activity !== null} />
        </div>

        <div className="min-w-0 space-y-6">
          <Glass lit className="overflow-hidden">
            <GlassHead title="Where the fees came from" meta="ADA" />
            <div className="space-y-5 p-5">
              <Split label="Creation fees" rate={pct(rates.createFeeBps)} value={createFees} total={fees} known={activity !== null} tone="bg-azure" />
              <Split label="Trade fees" rate={pct(rates.tradeFeeBps)} value={tradeFees} total={fees} known={activity !== null} tone="bg-stream" />
              {others.length > 0 && (
                <div className="border-t border-white/[0.06] pt-4">
                  <div className="label">Fees in other assets</div>
                  <ul className="mt-2 space-y-1.5">
                    {others.map((t) => (
                      <li key={t.unit} className="flex justify-between gap-4 text-sm">
                        <span className="text-dim">{tickerOf(t.unit)}</span>
                        <span className="num text-[13px] text-paper">
                          {fmtUnits(t.createFees + t.tradeFees, decimalsOf(t.unit))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs leading-relaxed text-mute">
                A fee is charged in the asset it is taken from: the vested asset for a new stream, the ask asset for a
                listing sale, the offered asset for an accepted offer. The headline figures count ADA only.
              </p>
            </div>
          </Glass>

          <Glass className="overflow-hidden">
            <GlassHead title="Treasury" meta="from Settings" />
            <div className="space-y-4 p-5">
              {activity ? (
                <Address value={activity.params.treasury} />
              ) : (
                <span className="font-mono text-xs text-faint">{loading ? "reading…" : "not read"}</span>
              )}
              {adaTotals && adaTotals.received !== fees && (
                <p className="text-xs leading-relaxed text-mute">
                  Its fee outputs hold {ada(adaTotals.received)} ADA, more than the {ada(fees)} ADA owed. Cardano does
                  not allow an output below a minimum of ada, so the SDK pays a fee smaller than 1.5 ADA as a 1.5 ADA
                  output. The payer covers the difference; it is not counted as fees above.
                </p>
              )}
              <p className="text-xs leading-relaxed text-mute">
                The treasury is an ordinary address named in the Settings UTxO. Changing it, or either rate, takes a
                Settings update signed by the protocol key; no rate can be set above 10%.
              </p>
            </div>
          </Glass>

          <Glass className="overflow-hidden">
            <GlassHead title="Why the fees cannot be skipped" />
            <ul className="divide-y divide-white/[0.05] text-sm leading-relaxed text-dim">
              <li className="px-5 py-3.5">
                <span className="text-paper">Creation.</span> The Position NFT policy mints only if the transaction pays{" "}
                {pct(rates.createFeeBps)} of the locked amount to the treasury.
              </li>
              <li className="px-5 py-3.5">
                <span className="text-paper">Sale.</span> The market releases a listed NFT only if the seller gets the
                ask less {pct(rates.tradeFeeBps)}, and the treasury gets that {pct(rates.tradeFeeBps)}.
              </li>
              <li className="px-5 py-3.5">
                <span className="text-paper">Accepted offer.</span> The offer script releases the bidder's funds only
                if the bidder gets the Position NFT and the treasury gets {pct(rates.tradeFeeBps)} of the offer.
              </li>
              <li className="px-5 py-3.5">
                <span className="text-paper">Treasury as seller.</span> When the treasury sells its own stream there is
                no separate fee: the buyer must pay it the whole ask.
              </li>
              <li className="px-5 py-3.5">
                Claiming, listing, cancelling, splitting, and making or withdrawing an offer are free. A fee that rounds down to zero is not charged.
              </li>
            </ul>
            <div className="border-t border-white/[0.06] px-5 py-3">
              <Button to="/verify" size="sm" variant="ghost" className="!px-0">
                See the tests on the Proof page →
              </Button>
            </div>
          </Glass>
        </div>
      </div>
    </div>
  );
}

function Cell({ label, children, right, accent }: { label: string; children: ReactNode; right?: boolean; accent?: boolean }) {
  return (
    <div className={`num min-w-0 text-[13.5px] ${right ? "md:text-right" : ""} ${accent ? "text-azure" : "text-paper"}`}>
      <span className="label mb-1 block !text-[9.5px] md:hidden">{label}</span>
      {children}
    </div>
  );
}

function Split({
  label,
  rate,
  value,
  total,
  known,
  tone,
}: {
  label: string;
  rate: string;
  value: bigint;
  total: bigint;
  known: boolean;
  tone: string;
}) {
  const share = total > 0n ? Number((value * 10_000n) / total) / 100 : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-sm text-paper">
          {label} <span className="font-mono text-[11px] text-mute">{rate}</span>
        </span>
        <span className="num text-[13.5px] text-paper">{known ? `${ada(value)} ADA` : "—"}</span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${share}%` }} />
      </div>
      <div className="mt-1 text-right font-mono text-[11px] text-mute">{known && total > 0n ? `${share.toFixed(1)}%` : " "}</div>
    </div>
  );
}

// Yearly ADA locked into new streams: 1M to 500M.
const VOLUMES = [1, 2, 5, 10, 25, 50, 100, 250, 500].map((m) => m * 1_000_000);

function Projection({ createBps, tradeBps, fromSettings }: { createBps: number; tradeBps: number; fromSettings: boolean }) {
  const [vol, setVol] = useState(3);
  const [traded, setTraded] = useState(30);
  const [price, setPrice] = useState(90);
  const volume = VOLUMES[vol]!;
  const tradedVolume = volume * (traded / 100) * (price / 100);
  const fromCreate = (volume * createBps) / 10_000;
  const fromTrade = (tradedVolume * tradeBps) / 10_000;
  const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });

  return (
    <Glass className="overflow-hidden">
      <GlassHead title="What this means at scale" right={<Pill tone="demo">illustration, not a forecast</Pill>} />
      <div className="grid gap-8 p-5 md:grid-cols-2">
        <div className="space-y-5">
          <Slider label="ADA locked into new streams per year" value={`${n(volume)} ADA`} min={0} max={VOLUMES.length - 1} v={vol} onChange={setVol} />
          <Slider label="Share of that value sold on the market" value={`${traded}%`} min={0} max={100} step={5} v={traded} onChange={setTraded} />
          <Slider label="Average sale price, of face value" value={`${price}%`} min={50} max={100} step={1} v={price} onChange={setPrice} />
        </div>
        <div className="min-w-0">
          <div className="label">Fees per year at these inputs</div>
          <div className="num mt-2 text-3xl text-azure">{n(fromCreate + fromTrade)} ADA</div>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-dim">Creation, {pct(createBps)} of {n(volume)}</dt>
              <dd className="num text-[13px] text-paper">{n(fromCreate)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-dim">Trade, {pct(tradeBps)} of {n(tradedVolume)}</dt>
              <dd className="num text-[13px] text-paper">{n(fromTrade)}</dd>
            </div>
          </dl>
          <p className="mt-4 text-xs leading-relaxed text-mute">
            Arithmetic on the sliders at the {fromSettings ? "rates now in Settings" : "default rates"}. The inputs are
            yours, not a prediction of demand, and a stream sold more than once pays the trade fee each time.
          </p>
        </div>
      </div>
    </Glass>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  v,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  step?: number;
  v: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-4">
        <span className="label">{label}</span>
        <span className="num shrink-0 text-[13.5px] text-paper">{value}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => onChange(Number(e.target.value))} className="mt-3 w-full" />
    </label>
  );
}

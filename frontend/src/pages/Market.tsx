import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { chainTime } from "leftur-off-chain";
import { Badge, Button, Card, DemoBanner, StreamBar } from "../components/ui";
import { TxStatus, useTx } from "../components/TxStatus";
import { demoListings, fromLive, type Listing } from "../lib/demo";
import { claimable, fmtAmount, fmtDuration, fmtPct, quote, vestedQuantity } from "../lib/yield";
import { useWallet } from "../lib/wallet";

type SortKey = "apy" | "discount" | "ending";

function ListingCard({ l, now, onBuy }: { l: Listing; now: number; onBuy: (l: Listing) => void }) {
  const s = l.stream;
  const claimedPct = s.total > 0n ? Number(((s.total - s.locked) * 10_000n) / s.total) / 100 : 0;
  const vestedPct = s.total > 0n ? Number((vestedQuantity(s.total, s.start, s.end, now) * 10_000n) / s.total) / 100 : 0;
  const q = l.ask.sameAsset ? quote(s, Number(l.ask.amount), now) : null;
  const notStarted = now < s.start;

  return (
    <Card className="flex flex-col p-5 transition hover:border-line-strong">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex gap-2">
            <Badge>{l.category}</Badge>
            {l.live && <Badge tone="mint">live</Badge>}
          </div>
          <h3 className="mt-3 truncate font-semibold leading-snug">{l.label}</h3>
          <div className="mt-1 truncate font-mono text-xs text-faint">seller {l.seller}</div>
        </div>
        {q && <Badge tone="amber">{fmtPct(q.discountPct)} off</Badge>}
      </div>

      <div className="mt-5">
        <div className="mb-2 flex justify-between text-xs text-muted">
          <span>{notStarted ? `starts in ${fmtDuration(s.start - now)}` : `${vestedPct.toFixed(0)}% vested`}</span>
          <span>{s.end > now ? `${fmtDuration(s.end - now)} left` : "fully vested"}</span>
        </div>
        <StreamBar claimedPct={claimedPct} vestedPct={vestedPct} />
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div>
          <dt className="text-xs text-faint">Locked in vault</dt>
          <dd className="num mt-0.5 font-medium">
            {fmtAmount(s.locked, l.asset.decimals, 2)} {l.asset.ticker}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-faint">Claimable now</dt>
          <dd className="num mt-0.5 font-medium">
            {fmtAmount(claimable(s, now), l.asset.decimals, 2)} {l.asset.ticker}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-faint">Ask</dt>
          <dd className="num mt-0.5 font-medium">
            {fmtAmount(l.ask.amount, l.ask.ticker === "ADA" ? 6 : 0, 2)} {l.ask.ticker}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-faint">Implied APY</dt>
          <dd className={`num mt-0.5 font-semibold ${q?.apy != null ? "text-mint" : "text-faint"}`}>
            {q ? fmtPct(q.apy) : "cross-asset"}
          </dd>
        </div>
      </dl>
      {l.recovery && (
        <div className="mt-3 text-xs text-faint">Unclaimed funds recoverable by creator after {new Date(l.recovery).toLocaleDateString()}</div>
      )}

      <Button className="mt-6 w-full" onClick={() => onBuy(l)}>
        Buy stream
      </Button>
    </Card>
  );
}

function BuyDialog({ l, now, fee_bps, onClose }: { l: Listing; now: number; fee_bps: number; onClose: () => void }) {
  const { connection, leftur, provider } = useWallet();
  const { state, run } = useTx();
  const fee = (l.ask.amount * BigInt(fee_bps)) / 10_000n;
  const q = l.ask.sameAsset ? quote(l.stream, Number(l.ask.amount), now) : null;
  const askDecimals = l.ask.ticker === "ADA" ? 6 : 0;
  const canBuy = Boolean(l.live && leftur && provider && connection.kind !== "none");

  const buy = () =>
    run("Purchase", async () => (await leftur!.buy(l.live!, await chainTime(provider!))).built);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <Card className="p-6">
          <h3 className="text-lg font-semibold">Buy “{l.label}”</h3>
          <p className="mt-1 text-sm text-muted">
            One atomic transaction: you pay the ask, the seller and treasury are paid, and the Position NFT moves to
            your wallet.
          </p>
          <dl className="mt-5 space-y-2 rounded-xl bg-raised p-4 text-sm">
            <Row k="You pay" v={`${fmtAmount(l.ask.amount, askDecimals)} ${l.ask.ticker}`} />
            <Row k="Seller receives" v={`${fmtAmount(l.ask.amount - fee, askDecimals)} ${l.ask.ticker}`} />
            <Row k={`Protocol fee (${fee_bps / 100}%)`} v={`${fmtAmount(fee, askDecimals)} ${l.ask.ticker}`} />
            <div className="my-2 border-t border-line" />
            <Row k="You receive" v={`${fmtAmount(l.stream.locked, l.asset.decimals)} ${l.asset.ticker} stream`} />
            {q && <Row k="Locked-in APY" v={fmtPct(q.apy)} accent />}
          </dl>
          {!l.live && (
            <div className="mt-5 rounded-xl border border-amber/25 bg-amber/5 p-3 text-xs text-amber">
              Demo listing: nothing will be submitted.
            </div>
          )}
          <TxStatus state={state} />
          <div className="mt-5 flex gap-3">
            <Button variant="outline" className="flex-1" onClick={onClose}>
              Close
            </Button>
            <Button className="flex-1" disabled={!canBuy || state.kind === "busy" || state.kind === "done"} onClick={buy}>
              {connection.kind === "none" ? "Connect a wallet" : "Confirm purchase"}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Row({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{k}</dt>
      <dd className={`num font-medium ${accent ? "text-mint" : ""}`}>{v}</dd>
    </div>
  );
}

export function Market() {
  const { live, leftur, version } = useWallet();
  const [now, setNow] = useState(() => Date.now());
  const [sort, setSort] = useState<SortKey>("apy");
  const [buying, setBuying] = useState<Listing | null>(null);
  const [liveListings, setLive] = useState<Listing[] | null>(null);
  const [feeBps, setFeeBps] = useState(50);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!leftur) return;
    let cancelled = false;
    setLoadError(null);
    Promise.all([leftur.fetchListings(), leftur.fetchParams()])
      .then(([ls, { params }]) => {
        if (cancelled) return;
        setLive(ls.map(fromLive).filter((x): x is Listing => x !== null));
        setFeeBps(params.tradeFeeBps);
        setNow(Date.now());
      })
      .catch((e) => !cancelled && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [leftur, version]);

  const source = live ? (liveListings ?? []) : demoListings;

  const listings = useMemo(() => {
    const withQ = source.map((l) => ({ l, q: l.ask.sameAsset ? quote(l.stream, Number(l.ask.amount), now) : null }));
    const val = (x: (typeof withQ)[number]) =>
      sort === "apy" ? (x.q?.apy ?? -1) : sort === "discount" ? (x.q?.discountPct ?? -1) : -x.l.stream.end;
    return withQ.sort((a, b) => val(b) - val(a)).map((x) => x.l);
  }, [source, now, sort]);

  return (
    <div className="mx-auto max-w-page px-5 py-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Marketplace</h1>
          <p className="mt-2 text-muted">Locked vesting streams for sale. Buy one to lock in its remaining unlocks.</p>
        </div>
        <div className="flex rounded-xl border border-line p-1 text-sm">
          {(
            [
              ["apy", "Highest APY"],
              ["discount", "Deepest discount"],
              ["ending", "Ending soonest"],
            ] as [SortKey, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setSort(k)}
              className={`rounded-lg px-3 py-1.5 transition ${sort === k ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!live && <DemoBanner />}
      {loadError && (
        <div className="mb-6 rounded-xl border border-rose/30 bg-rose/5 px-4 py-3 text-sm text-rose">{loadError}</div>
      )}

      {live && liveListings === null && !loadError && <p className="text-muted">Loading listings from Preprod…</p>}
      {live && liveListings?.length === 0 && (
        <Card className="px-6 py-14 text-center">
          <h2 className="text-lg font-semibold">No streams listed right now</h2>
          <p className="mt-2 text-sm text-muted">Create a stream, then list it from My streams.</p>
          <Link to="/create" className="mt-6 inline-block">
            <Button>Create a stream</Button>
          </Link>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {listings.map((l) => (
          <ListingCard key={l.id} l={l} now={now} onBuy={setBuying} />
        ))}
      </div>

      {buying && <BuyDialog l={buying} now={now} fee_bps={feeBps} onClose={() => setBuying(null)} />}
    </div>
  );
}

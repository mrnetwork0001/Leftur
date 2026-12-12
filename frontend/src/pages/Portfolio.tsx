import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { chainTime, type Listing as LiveListing, type Stream } from "leftur-off-chain";
import { Badge, Button, Card, StreamBar } from "../components/ui";
import { TxStatus, useTx } from "../components/TxStatus";
import { claimable, fmtAmount, fmtDuration, fmtPct, quote, vestedQuantity } from "../lib/yield";
import { useWallet } from "../lib/wallet";
import { tickerOf } from "../lib/demo";

const DAY = 86_400_000;

function PositionCard({ stream, now }: { stream: Stream; now: number }) {
  const { leftur, provider } = useWallet();
  const { state, run } = useTx();
  const [ask, setAsk] = useState("");
  const [expiryDays, setExpiryDays] = useState("");
  const asset = stream.datum.bundle[0]!;
  const ticker = tickerOf(asset.unit);
  const dec = asset.unit === "lovelace" ? 6 : 0;
  const s = { total: asset.total, locked: stream.locked[asset.unit] ?? 0n, start: stream.datum.start, end: stream.datum.end };
  const claim = claimable(s, now);
  const claimedPct = s.total > 0n ? Number(((s.total - s.locked) * 10_000n) / s.total) / 100 : 0;
  const vestedPct = s.total > 0n ? Number((vestedQuantity(s.total, s.start, s.end, now) * 10_000n) / s.total) / 100 : 0;
  const askUnits = ask ? BigInt(Math.round(Number(ask) * 10 ** dec)) : 0n;
  const q = askUnits > 0n ? quote(s, Number(askUnits), now) : null;
  const final = now >= s.end;

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Badge tone="mint">Position NFT</Badge>
          <h3 className="mt-3 truncate font-mono text-sm">{stream.datum.position.slice(0, 20)}…</h3>
        </div>
        <span className="text-xs text-faint">{final ? "fully vested" : `${fmtDuration(s.end - now)} left`}</span>
      </div>
      <div className="mt-4">
        <StreamBar claimedPct={claimedPct} vestedPct={vestedPct} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-faint">Locked</dt>
          <dd className="num font-medium">
            {fmtAmount(s.locked, dec)} {ticker}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-faint">Claimable now</dt>
          <dd className="num font-medium text-mint">
            {fmtAmount(claim, dec)} {ticker}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-faint">
        Claim before {new Date(stream.datum.recovery).toLocaleDateString()}: after that, the stream's creator can
        recover anything left unclaimed.
      </p>

      <Button
        className="mt-5 w-full"
        disabled={claim <= 0n || state.kind === "busy"}
        onClick={() =>
          run(final ? "Final claim" : "Claim", async () => (await leftur!.claim(stream, await chainTime(provider!))).built)
        }
      >
        {final ? "Claim everything & close stream" : `Claim ${fmtAmount(claim, dec)} ${ticker}`}
      </Button>

      {!final && (
        <div className="mt-5 border-t border-line pt-5">
          <div className="text-sm font-medium">List for sale</div>
          <div className="mt-3 grid grid-cols-[1fr_110px] gap-2">
            <input
              inputMode="decimal"
              value={ask}
              onChange={(e) => setAsk(e.target.value.replace(/[^0-9.]/g, ""))}
              placeholder={`Ask in ${ticker}`}
              className="num w-full rounded-xl border border-line bg-ink px-3 py-2 text-sm outline-none focus:border-mint/60"
            />
            <input
              inputMode="numeric"
              value={expiryDays}
              onChange={(e) => setExpiryDays(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder="Expiry (days)"
              className="w-full rounded-xl border border-line bg-ink px-3 py-2 text-sm outline-none focus:border-mint/60"
            />
          </div>
          {q && (
            <p className="mt-2 text-xs text-muted">
              {fmtPct(q.discountPct)} below face value · buyer's implied APY{" "}
              <span className="text-mint">{fmtPct(q.apy)}</span>
              {claim > 0n && " · claim first: unclaimed funds go to the buyer"}
            </p>
          )}
          <Button
            variant="outline"
            className="mt-3 w-full"
            disabled={askUnits <= 0n || state.kind === "busy"}
            onClick={() =>
              run("Listing", async () =>
                leftur!.list({
                  position: stream.datum.position,
                  askUnit: asset.unit,
                  askAmount: askUnits,
                  expiry: expiryDays ? (await chainTime(provider!)) + Number(expiryDays) * DAY : null,
                }),
              )
            }
          >
            List Position NFT
          </Button>
        </div>
      )}
      <TxStatus state={state} />
    </Card>
  );
}

function ListingRow({ l }: { l: LiveListing }) {
  const { leftur } = useWallet();
  const { state, run } = useTx();
  const dec = l.datum.askUnit === "lovelace" ? 6 : 0;
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="font-mono text-sm">{l.datum.position.slice(0, 20)}…</div>
          <div className="mt-1 text-sm text-muted">
            Ask {fmtAmount(l.datum.askAmount, dec)} {tickerOf(l.datum.askUnit)}
            {l.datum.expiry && ` · expires ${new Date(l.datum.expiry).toLocaleDateString()}`}
          </div>
        </div>
        <Button variant="outline" disabled={state.kind === "busy"} onClick={() => run("Cancel", () => leftur!.cancel(l))}>
          Cancel listing
        </Button>
      </div>
      <TxStatus state={state} />
    </Card>
  );
}

export function Portfolio() {
  const { connection, live, leftur, provider, version } = useWallet();
  const [data, setData] = useState<{ held: Stream[]; listed: LiveListing[]; balance: bigint } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);
  const address = connection.kind === "none" ? null : connection.address;

  useEffect(() => {
    if (!leftur || !provider || !address) return;
    let cancelled = false;
    setError(null);
    (async () => {
      const [utxos, streams, listings] = await Promise.all([
        provider.fetchAddressUTxOs(address),
        leftur.fetchStreams(),
        leftur.fetchListings(),
      ]);
      const units = new Set(utxos.flatMap((u) => u.output.amount.map((a) => a.unit)));
      const balance = utxos.reduce(
        (sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
        0n,
      );
      if (cancelled) return;
      setData({
        held: streams.filter((s) => units.has(s.unit)),
        listed: listings.filter((l) => l.datum.seller === address),
        balance,
      });
      setNow(Date.now());
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [leftur, provider, address, version]);

  return (
    <div className="mx-auto max-w-page px-5 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">My streams</h1>
          <p className="mt-2 text-muted">Position NFTs in your wallet, what you can claim right now, and your open listings.</p>
        </div>
        {data && <div className="num text-sm text-muted">Wallet balance {fmtAmount(data.balance, 6)} ADA</div>}
      </div>

      {!live && (
        <Card className="mt-8 px-6 py-12 text-center">
          <h2 className="text-lg font-semibold">Not connected to Preprod yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            Add your free Blockfrost or Koios key on the{" "}
            <Link to="/verify" className="text-mint hover:underline">
              Preprod proof
            </Link>{" "}
            page to see live positions.
          </p>
        </Card>
      )}

      {live && connection.kind === "none" && (
        <Card className="mt-8 px-6 py-14 text-center">
          <h2 className="text-lg font-semibold">Connect a wallet to see your positions</h2>
          <p className="mt-2 text-sm text-muted">Lace, Eternl, Nami or Vespr on Preprod, or a one-click burner wallet.</p>
        </Card>
      )}

      {error && <div className="mt-6 rounded-xl border border-rose/30 bg-rose/5 px-4 py-3 text-sm text-rose">{error}</div>}

      {live && address && data && (
        <>
          <h2 className="mt-10 text-lg font-semibold">Held positions</h2>
          {data.held.length === 0 ? (
            <Card className="mt-4 px-6 py-10 text-center">
              <p className="text-sm text-muted">No Position NFTs in this wallet yet.</p>
              <div className="mt-5 flex justify-center gap-3">
                <Link to="/create">
                  <Button>Create a stream</Button>
                </Link>
                <Link to="/market">
                  <Button variant="outline">Browse marketplace</Button>
                </Link>
              </div>
            </Card>
          ) : (
            <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {data.held.map((s) => (
                <PositionCard key={s.unit} stream={s} now={now} />
              ))}
            </div>
          )}

          <h2 className="mt-10 text-lg font-semibold">My listings</h2>
          {data.listed.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No open listings.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {data.listed.map((l) => (
                <ListingRow key={l.utxo.input.txHash + l.utxo.input.outputIndex} l={l} />
              ))}
            </div>
          )}
        </>
      )}
      {live && address && !data && !error && <p className="mt-8 text-muted">Loading from Preprod…</p>}
    </div>
  );
}

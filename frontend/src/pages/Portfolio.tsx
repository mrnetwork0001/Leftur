import { Link } from "react-router-dom";
import { CancelButton, ClaimButton, ListForm } from "../components/PositionActions";
import { Button, Glass, Notice, PageHeader, Stat, StatGrid, StatePill, VestingBar } from "../components/ui";
import { useHoldings } from "../lib/holdings";
import { useNow, useStreams, type StreamView } from "../lib/streams";
import { claimable, fmtAmount, fmtDuration, vestedQuantity } from "../lib/yield";
import { config } from "../lib/config";

function pct(s: StreamView["stream"], now: number) {
  const vested = s.total > 0n ? Number((vestedQuantity(s.total, s.start, s.end, now) * 10_000n) / s.total) / 100 : 0;
  const claimed = s.total > 0n ? Number(((s.total - s.locked) * 10_000n) / s.total) / 100 : 0;
  return { vested, claimed };
}

function PositionCard({ view, now }: { view: StreamView; now: number }) {
  const s = view.stream;
  const { vested, claimed } = pct(s, now);
  const amt = (v: bigint) => `${fmtAmount(v, view.asset.decimals, 2)} ${view.asset.ticker}`;
  return (
    <Glass lit className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link to={`/stream/${view.id}`} className="block truncate font-semibold text-paper hover:text-azure">
            {view.label}
          </Link>
          <div className="mt-0.5 font-mono text-[11px] text-mute">{view.position.slice(2, 18)}…</div>
        </div>
        <StatePill state={view.state} />
      </div>
      <div className="mt-5">
        <div className="mb-2 flex justify-between font-mono text-[11px] text-mute">
          <span>{vested.toFixed(1)}% vested</span>
          <span>{now >= s.end ? "fully vested" : `${fmtDuration(s.end - now)} left`}</span>
        </div>
        <VestingBar claimedPct={claimed} vestedPct={vested} />
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-4">
        <div>
          <dt className="label">In the vault</dt>
          <dd className="num mt-1.5 text-paper">{amt(s.locked)}</dd>
        </div>
        <div>
          <dt className="label">Claimable now</dt>
          <dd className="num mt-1.5 text-azure">{amt(claimable(s, now))}</dd>
        </div>
      </dl>
      <p className="mt-4 text-xs text-mute">
        Claim before {new Date(view.recovery).toLocaleDateString()}: after it, the sponsor can recover what is unclaimed.
      </p>
      <ClaimButton view={view} now={now} className="mt-5" />
      {now < s.end && (
        <details className="group mt-4 border-t border-white/[0.06] pt-4">
          <summary className="label cursor-pointer list-none hover:text-paper">
            <span className="text-azure group-open:hidden">+ </span>
            <span className="hidden text-azure group-open:inline">− </span>
            List for sale
          </summary>
          <div className="mt-4">
            <ListForm view={view} now={now} />
          </div>
        </details>
      )}
    </Glass>
  );
}

export function Portfolio() {
  const { streams, live, error } = useStreams();
  const { address, holdings } = useHoldings();
  const now = useNow(1000);

  const held = (streams ?? []).filter((v) => !v.demo && holdings?.units.has(v.id));
  const listed = (streams ?? []).filter((v) => !v.demo && v.state === "listed" && v.listing?.seller === address);
  const claimableAda = held.filter((v) => v.asset.unit === "lovelace").reduce((a, v) => a + claimable(v.stream, now), 0n);

  return (
    <div className="mx-auto max-w-page px-5 pt-12">
      <PageHeader label="My streams" title="Your positions," accent="claimable to the second.">
        Position NFTs in your wallet, what each one lets you claim right now, and the ones you have listed.
      </PageHeader>

      {!live && (
        <div className="mt-10">
          <Notice
            tone="warn"
            title={`Not connected to ${config.label} yet`}
            action={
              <Button to="/verify" size="sm" variant="secondary">
                Add a provider key
              </Button>
            }
          >
            Add a free Blockfrost or Koios key to read your positions.
          </Notice>
        </div>
      )}
      {live && !address && (
        <div className="mt-10">
          <Notice tone="info" title="Connect a wallet to see your positions">
            Lace, Eternl, Vespr, Typhon or Yoroi on {config.label}{config.testnet ? ", or a one-click burner wallet from the Connect button" : ""}.
          </Notice>
        </div>
      )}
      {error && (
        <div className="mt-6">
          <Notice tone="error" title={`Could not read ${config.label}`}>
            {error}
          </Notice>
        </div>
      )}

      {live && address && (
        <>
          <StatGrid className="mt-10">
            <Stat label="Wallet balance" value={holdings ? fmtAmount(holdings.lovelace, 6, 2) : "…"} hint="ADA" />
            <Stat label="Positions held" value={held.length} />
            <Stat label="Claimable now" value={fmtAmount(claimableAda, 6, 2)} accent hint="ADA across positions" />
            <Stat label="Listed by you" value={listed.length} />
          </StatGrid>

          <h2 className="label mt-14">Held positions</h2>
          {streams === null || holdings === null ? (
            <p className="mt-4 text-sm text-mute">Reading {config.label}…</p>
          ) : held.length === 0 ? (
            <Glass className="mt-4 px-6 py-12 text-center">
              <div className="font-semibold text-paper">No Position NFTs in this wallet yet</div>
              <p className="mt-2 text-sm text-dim">Create a stream, or buy one on the exchange.</p>
              <div className="mt-6 flex justify-center gap-3">
                <Button to="/create" size="sm">
                  Create a stream
                </Button>
                <Button to="/exchange" size="sm" variant="secondary">
                  Open the exchange
                </Button>
              </div>
            </Glass>
          ) : (
            <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {held.map((v) => (
                <PositionCard key={v.id} view={v} now={now} />
              ))}
            </div>
          )}

          <h2 className="label mt-14">Your listings</h2>
          {listed.length === 0 ? (
            <p className="mt-4 text-sm text-mute">No open listings.</p>
          ) : (
            <Glass className="mt-4 divide-y divide-white/[0.05]">
              {listed.map((v) => (
                <div key={v.id} className="grid items-center gap-4 p-5 md:grid-cols-[1fr_auto_240px]">
                  <div className="min-w-0">
                    <Link to={`/stream/${v.id}`} className="font-medium text-paper hover:text-azure">
                      {v.label}
                    </Link>
                    <div className="mt-1 text-sm text-dim">
                      Ask{" "}
                      <span className="num text-paper">
                        {fmtAmount(v.listing!.ask.amount, v.listing!.ask.decimals)} {v.listing!.ask.ticker}
                      </span>
                      {v.listing!.expiry && ` · expires ${new Date(v.listing!.expiry).toLocaleDateString()}`}
                    </div>
                  </div>
                  <StatePill state="listed" />
                  <CancelButton view={v} />
                </div>
              ))}
            </Glass>
          )}
        </>
      )}
    </div>
  );
}

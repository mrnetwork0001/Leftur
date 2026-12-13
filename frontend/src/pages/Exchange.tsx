import { StreamGlyph } from "../components/Icons";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { OffersChip } from "../components/Offers";
import { useOffers } from "../lib/offers";
import { Button, Glass, Notice, PageHeader, Pill, Segmented, Stat, StatGrid, StatePill, VestingBar } from "../components/ui";
import { useStreams, type StreamView } from "../lib/streams";
import { TokenTag } from "../components/AssetPicker";
import { fmtAmount, fmtDuration, fmtPct, quote, vestedQuantity } from "../lib/yield";
import { BuyDialog } from "./BuyDialog";
import { config } from "../lib/config";

type Filter = "listed" | "all";
type Sort = "apy" | "discount" | "ending" | "size";

const HEAD = ["Stream · amounts in ADA", "State", "Locked", "Vested", "Ask", "Discount", "APY", "Ends", ""];

export function Exchange() {
  const { streams, params, error, live, now } = useStreams();
  const { byUnit } = useOffers();
  const [filter, setFilter] = useState<Filter>("listed");
  const [sort, setSort] = useState<Sort>("apy");
  const [buying, setBuying] = useState<StreamView | null>(null);
  const navigate = useNavigate();
  const feeBps = params?.tradeFeeBps ?? 50;

  const rows = useMemo(() => {
    const all = (streams ?? []).map((v) => ({
      v,
      q: v.listing?.sameAsset ? quote(v.stream, Number(v.listing.ask.amount), now) : null,
    }));
    const shown = filter === "listed" ? all.filter((r) => r.v.state === "listed") : all;
    const key = (r: (typeof all)[number]) =>
      sort === "apy"
        ? (r.q?.apy ?? -1)
        : sort === "discount"
          ? (r.q?.discountPct ?? -1)
          : sort === "size"
            ? Number(r.v.stream.locked)
            : -r.v.stream.end;
    return shown.sort((a, b) => key(b) - key(a));
  }, [streams, filter, sort, now]);

  const listed = (streams ?? []).filter((s) => s.state === "listed");
  const lockedAda = (streams ?? []).filter((s) => s.asset.unit === "lovelace").reduce((a, s) => a + s.stream.locked, 0n);
  const best = listed
    .map((v) => (v.listing?.sameAsset ? quote(v.stream, Number(v.listing.ask.amount), now).apy : null))
    .reduce<number | null>((m, a) => (a !== null && (m === null || a > m) ? a : m), null);

  return (
    <div className="mx-auto max-w-page px-5 pt-12">
      <PageHeader
        label="Exchange"
        title="Vesting streams"
        accent="for sale."
        right={
          <div className="flex flex-wrap gap-2">
            {live ? <Pill tone={config.testnet ? "listed" : "live"} dot>live · {config.network}</Pill> : <Pill tone="demo">demo samples</Pill>}
            {params?.paused && <Pill tone="refused">protocol paused</Pill>}
          </div>
        }
      >
        Each row is a Position NFT and the vault it controls. Buy one to receive its remaining unlocks; the discount is
        your yield.
      </PageHeader>

      <StatGrid className="mt-10" tour="exchange-stats">
        <Stat label="Listed now" value={listed.length} hint={`${(streams ?? []).length} streams in total`} />
        <Stat label="ADA locked in vaults" value={fmtAmount(lockedAda, 6, 0)} hint="across every open stream" />
        <Stat label="Best implied APY" value={fmtPct(best)} accent hint="fixed at the moment of purchase" />
        <Stat label="Trade fee" value={`${feeBps / 100}%`} hint={params ? "read from Settings on-chain" : "default; Settings not read"} />
      </StatGrid>

      {!live && (
        <div className="mt-6">
          <Notice
            tone="warn"
            title="Demo samples"
            action={
              <Button to="/verify" size="sm" variant="secondary">
                Add a provider key
              </Button>
            }
          >
            Add a {config.label} provider key to read live listings. These samples show how a listing is priced.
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

      <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            ["listed", "For sale"],
            ["all", "All streams"],
          ]}
        />
        <Segmented<Sort>
          value={sort}
          onChange={setSort}
          options={[
            ["apy", "APY"],
            ["discount", "Discount"],
            ["ending", "Ending soon"],
            ["size", "Size"],
          ]}
        />
      </div>

      <Glass className="mt-4 overflow-hidden" tour="listings">
        <div className="hidden grid-cols-[2.2fr_0.9fr_1fr_1.1fr_1fr_0.8fr_0.7fr_0.7fr_auto] gap-4 border-b border-white/[0.06] px-5 py-3.5 lg:grid">
          {HEAD.map((h, i) => (
            <span key={i} className={`label ${i > 1 && i < 8 ? "text-right" : ""}`}>
              {h}
            </span>
          ))}
        </div>

        {streams === null && <div className="px-5 py-10 text-sm text-mute">Reading {config.label}…</div>}
        {streams !== null && rows.length === 0 && (
          <div className="px-5 py-14 text-center">
            <div className="font-semibold text-paper">{filter === "listed" ? "Nothing is listed right now" : "No streams yet"}</div>
            <p className="mt-2 text-sm text-dim">Create a stream, then list its Position NFT from My streams.</p>
            <div className="mt-6">
              <Button to="/create" size="sm">
                Create a stream
              </Button>
            </div>
          </div>
        )}

        <ul className="divide-y divide-white/[0.05]">
          {rows.map(({ v, q }) => {
            const s = v.stream;
            const vestedPct = s.total > 0n ? Number((vestedQuantity(s.total, s.start, s.end, now) * 10_000n) / s.total) / 100 : 0;
            const claimedPct = s.total > 0n ? Number(((s.total - s.locked) * 10_000n) / s.total) / 100 : 0;
            return (
              <li
                key={v.id}
                onClick={() => navigate(`/stream/${v.id}`)}
                className="grid cursor-pointer grid-cols-2 items-center gap-x-4 gap-y-3 px-5 py-4 transition hover:bg-cobalt/[0.04] lg:grid-cols-[2.2fr_0.9fr_1fr_1.1fr_1fr_0.8fr_0.7fr_0.7fr_auto]"
              >
                <div className="col-span-2 flex min-w-0 items-center gap-3 lg:col-span-1">
                  <StreamGlyph pct={vestedPct} ticker={v.asset.ticker} />
                  <div className="min-w-0">
                    <Link to={`/stream/${v.id}`} className="block truncate font-medium text-paper hover:text-azure" onClick={(e) => e.stopPropagation()}>
                      {v.label}
                    </Link>
                    <div className="truncate font-mono text-[11px] text-mute">
                      {v.category} · {v.position.slice(0, 8)}
                      {v.demo && <span className="text-listed"> · demo</span>}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 empty:hidden">
                      <TokenTag unit={v.asset.unit} />
                      <OffersChip offers={byUnit.get(v.id)} now={now} />
                    </div>
                  </div>
                </div>
                <Cell label="State">
                  <StatePill state={v.state} />
                </Cell>
                <Cell label="Locked" right>
                  {fmtAmount(s.locked, v.asset.decimals, v.asset.unit === "lovelace" ? 0 : Math.min(2, v.asset.decimals))} {v.asset.ticker !== "ADA" && v.asset.ticker}
                </Cell>
                <Cell label="Vested" right>
                  <div className="ml-auto w-full max-w-[120px]">
                    <div className="mb-1.5 text-right">{vestedPct.toFixed(0)}%</div>
                    <VestingBar claimedPct={claimedPct} vestedPct={vestedPct} />
                  </div>
                </Cell>
                <Cell label="Ask" right>
                  {v.listing ? `${fmtAmount(v.listing.ask.amount, v.listing.ask.decimals, v.listing.ask.unit === "lovelace" ? 0 : Math.min(2, v.listing.ask.decimals))}${v.listing.ask.ticker !== "ADA" ? ` ${v.listing.ask.ticker}` : ""}` : <span className="text-faint">—</span>}
                </Cell>
                <Cell label="Discount" right>
                  {q ? fmtPct(q.discountPct) : <span className="text-faint">—</span>}
                </Cell>
                <Cell label="APY" right accent>
                  {q ? fmtPct(q.apy) : <span className="text-faint">—</span>}
                </Cell>
                <Cell label="Ends" right>
                  {fmtDuration(s.end - now)}
                </Cell>
                <div className="col-span-2 flex justify-end lg:col-span-1" onClick={(e) => e.stopPropagation()}>
                  {v.state === "listed" ? (
                    <Button size="sm" onClick={() => setBuying(v)}>
                      Buy
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" to={`/stream/${v.id}`}>
                      View
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Glass>
      <p className="mt-4 text-xs leading-relaxed text-mute">
        APY is the rate that discounts the stream's remaining unlocks back to the ask. Every stream shows the date after
        which its sponsor may recover unclaimed funds; claim before it.
      </p>

      {buying && <BuyDialog view={buying} now={now} feeBps={feeBps} onClose={() => setBuying(null)} />}
    </div>
  );
}

function Cell({ label, children, right, accent }: { label: string; children: ReactNode; right?: boolean; accent?: boolean }) {
  return (
    <div className={`num min-w-0 text-[13.5px] ${right ? "lg:text-right" : ""} ${accent ? "text-azure" : "text-paper"}`}>
      <span className="label mb-1 block !text-[9.5px] lg:hidden">{label}</span>
      {children}
    </div>
  );
}

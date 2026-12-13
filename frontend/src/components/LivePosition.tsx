import type { ReactNode } from "react";
import { config } from "../lib/config";
import { CoinMark } from "./CoinMark";
import { useNow, type StreamView } from "../lib/streams";
import { fmtAmount, fmtPct, quote } from "../lib/yield";

// A Position NFT drawn as a live instrument: the vested amount counts up on
// the linear schedule the vault enforces, the rail shows what is claimed,
// vested and still locked, and the terms sit underneath.
//
// The counter interpolates between blocks for display. The validator floors
// to whole base units at the transaction's validity time, so a claim can pay a
// fraction less than the figure on screen.

const fmtDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

const pad = (n: number) => String(n).padStart(2, "0");

function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86_400);
  const hms = `${pad(Math.floor((s % 86_400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return d > 0 ? `${d}d ${hms}` : hms;
}

/** Enough decimals that the last digit moves about ten times a second. */
function liveDigits(perSecond: number, decimals: number): number {
  if (!(perSecond > 0)) return Math.min(2, decimals);
  return Math.max(Math.min(2, decimals), Math.min(decimals, 6, Math.ceil(-Math.log10(perSecond / 10))));
}

function rateLabel(perSecond: number, ticker: string): string {
  const f = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : n >= 1 ? 2 : 4 });
  if (perSecond >= 0.01) return `${f(perSecond)} ${ticker} / sec`;
  if (perSecond * 3600 >= 0.01) return `${f(perSecond * 3600)} ${ticker} / hour`;
  return `${f(perSecond * 86_400)} ${ticker} / day`;
}

function Ticker({ value, digits, className = "" }: { value: number; digits: number; className?: string }) {
  const [whole, frac] = value
    .toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .split(".");
  return (
    <span className={`num tabular-nums ${className}`}>
      {whole}
      {frac && <span className="opacity-55">.{frac}</span>}
    </span>
  );
}

function Chip({ tone, children, live }: { tone: "stream" | "listed" | "azure" | "mute"; children: ReactNode; live?: boolean }) {
  const tones = {
    stream: "border-stream/30 bg-stream/[0.08] text-stream",
    listed: "border-listed/30 bg-listed/[0.08] text-listed",
    azure: "border-azure/30 bg-azure/[0.08] text-azure",
    mute: "border-white/10 bg-white/[0.03] text-mute",
  } as const;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[9.5px] tracking-[0.18em] ${tones[tone]}`}>
      {live && <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-current" />}
      {children}
    </span>
  );
}

function Cell({ k, sub, children }: { k: string; sub: string; children: ReactNode }) {
  return (
    <div className="min-w-0 bg-panel/80 px-4 py-3.5">
      <div className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-mute">{k}</div>
      <div className="mt-1.5 truncate text-[15px] text-paper">{children}</div>
      <div className="mt-1 truncate font-mono text-[9.5px] tracking-wide text-faint">{sub}</div>
    </div>
  );
}

function Term({ k, sub, v, accent }: { k: string; sub: string; v: string; accent?: boolean }) {
  return (
    <div className="flex items-end justify-between gap-4 border-t border-white/[0.06] px-5 py-3">
      <div className="min-w-0">
        <div className="text-[13px] text-dim">{k}</div>
        <div className="mt-0.5 truncate font-mono text-[9.5px] tracking-wide text-faint">{sub}</div>
      </div>
      <div className={`num shrink-0 text-[14px] ${accent ? "text-azure" : "text-paper"}`}>{v}</div>
    </div>
  );
}

export function LivePosition({
  view,
  preview = false,
  policyId,
  className = "",
}: {
  view: StreamView;
  /** A stream that does not exist yet (Create page): drawn at its start, nothing counts. */
  preview?: boolean;
  policyId?: string;
  className?: string;
}) {
  const { stream: s, asset } = view;
  const span = Math.max(1, s.end - s.start);
  const coarse = Date.now();
  const running = !preview && coarse >= s.start && coarse < s.end;
  // Ten frames a second while the stream is vesting; once a second otherwise.
  const clock = useNow(running ? 100 : 1000);
  const now = preview ? s.start : clock;

  const unit = 10 ** asset.decimals;
  const total = Number(s.total) / unit;
  const claimed = Number(s.total - s.locked) / unit;
  const share = Math.max(0, Math.min(1, (now - s.start) / span));
  const vested = total * share;
  const claimableNow = Math.max(0, vested - claimed);
  const perSecond = total / (span / 1000);
  const digits = now >= s.start && now < s.end ? liveDigits(perSecond, asset.decimals) : Math.min(2, asset.decimals);

  const vestedPct = share * 100;
  const claimedPct = total > 0 ? Math.min(100, (claimed / total) * 100) : 0;
  const q = view.listing?.sameAsset ? quote(s, Number(view.listing.ask.amount), now) : null;
  const phase = preview ? "preview" : now < s.start ? "scheduled" : now < s.end ? "streaming" : "vested";

  return (
    <div className={`glass lit relative overflow-hidden ${className}`}>
      <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-cobalt/20 blur-3xl" aria-hidden />

      <div className="relative flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5">
        <div className="font-mono text-[10px] tracking-[0.18em] text-mute">
          POSITION <span className="text-dim">{preview ? "NOT MINTED YET" : `NO. ${view.position.slice(0, 8).toUpperCase()}`}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {view.listing && <Chip tone="listed">LISTED</Chip>}
          {phase === "preview" ? (
            <Chip tone="azure">PREVIEW · NOTHING SENT YET</Chip>
          ) : phase === "streaming" ? (
            <Chip tone="stream" live>
              STREAMING
            </Chip>
          ) : (
            <Chip tone="mute">{phase === "scheduled" ? "NOT STARTED" : "FULLY VESTED"}</Chip>
          )}
        </div>
      </div>

      <div className="relative px-5 pt-5">
        <div className="flex items-center gap-3 text-[19px] font-semibold leading-tight tracking-tight text-paper">
          <CoinMark ticker={view.asset.ticker} size={28} />
          {view.label}
        </div>
        <div className="mt-1 font-mono text-[10.5px] tracking-wide text-mute">
          {view.category} · {view.demo ? "demo sample" : config.network}
        </div>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <div className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-mute">
              {preview ? "Vested at the start" : "Vested so far"}
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <Ticker value={vested} digits={digits} className="text-[clamp(26px,6.5vw,38px)] leading-none text-paper" />
              <span className="font-mono text-[12px] tracking-wide text-dim">{asset.ticker}</span>
            </div>
          </div>
          <div className="text-right font-mono text-[10.5px] leading-relaxed tracking-wide text-mute">
            {phase === "streaming" && (
              <>
                <div className="text-stream">+{rateLabel(perSecond, asset.ticker)}</div>
                <div>
                  fully vested in <span className="num tabular-nums text-dim">{countdown(s.end - now)}</span>
                </div>
              </>
            )}
            {phase === "scheduled" && (
              <div>
                starts in <span className="num tabular-nums text-dim">{countdown(s.start - now)}</span>
              </div>
            )}
            {phase === "vested" && <div>schedule complete</div>}
            {phase === "preview" && (
              <>
                <div className="text-azure">will vest {rateLabel(perSecond, asset.ticker)}</div>
                <div>counting starts once the stream is on chain</div>
              </>
            )}
          </div>
        </div>

        {/* The rail: claimed, vested and waiting, still locked. */}
        <div className="mt-5">
          <div className="relative h-2.5 rounded-full bg-white/[0.06] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.05)]">
            <div
              className={`absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-azure/70 to-stream ${phase === "streaming" ? "rail-flow" : ""}`}
              style={{ width: `${vestedPct}%` }}
            />
            <div className="absolute inset-y-0 left-0 rounded-full bg-cobalt" style={{ width: `${claimedPct}%` }} />
            {phase === "streaming" && (
              <span
                className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink bg-stream shadow-[0_0_14px_2px_rgb(121_212_192/0.65)]"
                style={{ left: `${vestedPct}%` }}
              />
            )}
          </div>
          <div className="mt-2 flex justify-between gap-3 font-mono text-[9.5px] tracking-wide text-mute">
            <span>{fmtDate(s.start)}</span>
            <span className="text-dim">
              <span className="num tabular-nums">{vestedPct.toFixed(vestedPct > 0 && vestedPct < 100 ? 2 : 0)}%</span> vested ·{" "}
              {claimedPct.toFixed(0)}% claimed
            </span>
            <span>{fmtDate(s.end)}</span>
          </div>
        </div>
      </div>

      <div className="relative mt-5 grid grid-cols-1 gap-px border-y border-white/[0.06] bg-white/[0.06] sm:grid-cols-3">
        <Cell k="Scheduled" sub="vesting/linear">
          <span className="num">{fmtAmount(s.total, asset.decimals, 2)}</span> <span className="text-[11px] text-mute">{asset.ticker}</span>
        </Cell>
        <Cell k="In the vault" sub="leftur_vault datum">
          <span className="num">{fmtAmount(s.locked, asset.decimals, 2)}</span> <span className="text-[11px] text-mute">{asset.ticker}</span>
        </Cell>
        <Cell k="Claimable now" sub="vested, not yet claimed">
          <Ticker value={claimableNow} digits={digits} className="text-stream" />{" "}
          <span className="text-[11px] text-mute">{asset.ticker}</span>
        </Cell>
      </div>

      <div className="relative [&>*:first-child]:border-t-0">
        {view.listing ? (
          <>
            <Term
              k="Ask"
              sub="leftur_market · 0.5% to treasury"
              v={`${fmtAmount(view.listing.ask.amount, view.listing.ask.decimals, 2)} ${view.listing.ask.ticker}`}
            />
            {q && <Term k="Buyer's implied APY" sub={`${fmtPct(q.discountPct)} below face value`} v={fmtPct(q.apy)} accent />}
          </>
        ) : (
          <Term k="Recoverable by the sponsor after" sub="unclaimed remainder only" v={fmtDate(view.recovery)} />
        )}
      </div>

      <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/[0.06] bg-ink/40 px-5 py-3 font-mono text-[9.5px] tracking-wide text-faint">
        <span>POLICY {policyId ? `${policyId.slice(0, 10)}…${policyId.slice(-4)}` : "= VAULT SCRIPT HASH"}</span>
        <span>1 OF 1 · BURNED ON FINAL CLAIM</span>
      </div>
    </div>
  );
}

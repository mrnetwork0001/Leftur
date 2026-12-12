import type { StreamView } from "../lib/streams";
import { claimable, fmtAmount, fmtPct, quote, vestedQuantity } from "../lib/yield";
import { config } from "../lib/config";

// A Position NFT drawn as a paper certificate: the terms the vault enforces,
// what has vested, and (when listed) the ask and the buyer's implied yield.

const fmtDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

function Row({ k, sub, v, tone }: { k: string; sub?: string; v: string; tone?: "accent" | "muted" }) {
  return (
    <div className="flex items-end justify-between gap-4 border-b border-dashed border-[#10162a]/15 py-2">
      <div className="min-w-0">
        <div className="text-[13px] leading-tight">{k}</div>
        {sub && <div className="mt-0.5 truncate font-mono text-[9.5px] tracking-wide text-[#10162a]/50">{sub}</div>}
      </div>
      <div
        className={`num shrink-0 text-[13px] ${tone === "accent" ? "font-semibold text-[#1b3fd6]" : tone === "muted" ? "text-[#10162a]/55" : ""}`}
      >
        {v}
      </div>
    </div>
  );
}

export function Certificate({
  view,
  now,
  stamp,
  policyId,
  className = "",
  tilt = false,
}: {
  view: StreamView;
  now: number;
  stamp?: string;
  policyId?: string;
  className?: string;
  tilt?: boolean;
}) {
  const { stream: s, asset } = view;
  const vested = vestedQuantity(s.total, s.start, s.end, now);
  const vestedPct = s.total > 0n ? Number((vested * 10_000n) / s.total) / 100 : 0;
  const claimedPct = s.total > 0n ? Number(((s.total - s.locked) * 10_000n) / s.total) / 100 : 0;
  const q = view.listing?.sameAsset ? quote(s, Number(view.listing.ask.amount), now) : null;
  const amt = (v: bigint) => `${fmtAmount(v, asset.decimals, 2)} ${asset.ticker}`;
  const stampText = stamp ?? view.state.toUpperCase();

  return (
    <div
      className={`paper relative overflow-hidden rounded-[6px] px-6 pb-5 pt-5 shadow-[0_40px_80px_-30px_rgba(0,0,0,0.9),0_0_0_1px_rgba(255,255,255,0.08)] ${tilt ? "rotate-[1.6deg]" : ""} ${className}`}
    >
      <div className="flex items-baseline justify-between gap-3 border-b-2 border-[#10162a]/80 pb-2 font-mono text-[10px] tracking-[0.18em] text-[#10162a]/70">
        <span>LEFTUR · POSITION CERTIFICATE</span>
        <span>NO. {view.position.slice(2, 10).toUpperCase()}</span>
      </div>

      <div className="mt-4">
        <div className="text-[22px] font-semibold leading-tight tracking-tight">{view.label}</div>
        <div className="mt-1 font-mono text-[10.5px] tracking-wide text-[#10162a]/55">
          {view.category} · {view.demo ? "demo sample" : config.network} · vests {fmtDate(s.start)} → {fmtDate(s.end)}
        </div>
      </div>

      {/* Linear unlock: claimed, vested, still locked. */}
      <div className="mt-4">
        <div className="relative h-2 overflow-hidden rounded-full bg-[#10162a]/10">
          <div className="absolute inset-y-0 left-0 bg-[#1b3fd6]/30" style={{ width: `${vestedPct}%` }} />
          <div className="absolute inset-y-0 left-0 bg-[#1b3fd6]" style={{ width: `${claimedPct}%` }} />
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[9.5px] tracking-wide text-[#10162a]/55">
          <span>{claimedPct.toFixed(0)}% claimed</span>
          <span>{vestedPct.toFixed(1)}% vested</span>
        </div>
      </div>

      <div className="mt-3">
        <Row k="Scheduled" sub="contracts-library vesting/linear" v={amt(s.total)} />
        <Row k="Still in the vault" sub="leftur_vault · inline datum" v={amt(s.locked)} />
        <Row k="Claimable by the holder now" sub="floor(total × elapsed / duration)" v={amt(claimable(s, now))} />
        {view.listing ? (
          <>
            <Row
              k="Ask"
              sub="leftur_market · 0.5% to treasury"
              v={`${fmtAmount(view.listing.ask.amount, view.listing.ask.decimals, 2)} ${view.listing.ask.ticker}`}
            />
            {q && <Row k="Buyer's implied APY" sub={`${fmtPct(q.discountPct)} below face value`} v={fmtPct(q.apy)} tone="accent" />}
          </>
        ) : (
          <Row k="Recoverable by the sponsor after" sub="unclaimed remainder only" v={fmtDate(view.recovery)} tone="muted" />
        )}
      </div>

      {/* Reserved band so the stamp never covers a figure. */}
      <div className="flex h-16 items-center justify-end pr-2">
        {stampText && (
          <div className="pointer-events-none rotate-[-8deg] select-none rounded-[4px] border-[3px] border-double border-[#1b3fd6]/70 px-4 py-0.5 font-mono text-[24px] font-bold tracking-[0.25em] text-[#1b3fd6]/70 mix-blend-multiply">
            {stampText}
          </div>
        )}
      </div>

      <div className="flex items-end justify-between gap-3 border-t border-[#10162a]/60 pt-2 font-mono text-[9.5px] tracking-wide text-[#10162a]/60">
        <span>POLICY {policyId ? `${policyId.slice(0, 10)}…${policyId.slice(-4)}` : "= VAULT SCRIPT HASH"}</span>
        <span>1 OF 1 · BURNED ON FINAL CLAIM</span>
      </div>
    </div>
  );
}

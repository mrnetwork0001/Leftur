import { useState } from "react";
import { intent } from "../lib/intent";
import { Link } from "react-router-dom";
import { Button, inputCls } from "./ui";
import { TxStatus, useTx } from "./TxStatus";
import type { StreamView } from "../lib/streams";
import { fmtAmount } from "../lib/yield";
import { useWallet } from "../lib/wallet";

const MIN_VAULT_LOVELACE = 2_000_000n;
const KEY = "leftur.split.";

/** Remember what a position was split into, so its old page can point at the two parts. */
function rememberSplit(unit: string, parts: [string, string]) {
  try {
    sessionStorage.setItem(KEY + unit, JSON.stringify(parts));
  } catch {
    // Storage unavailable: the links on the form are still shown.
  }
}

export function recallSplit(unit: string): [string, string] | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY + unit) ?? "null");
    return Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "string") ? (v as [string, string]) : null;
  } catch {
    return null;
  }
}

/** Links to the two positions a split produced. */
export function SplitLinks({ parts }: { parts: [string, string] }) {
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {parts.map((u, i) => (
        <Link
          key={u}
          to={`/stream/${u}`}
          className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-paper transition hover:border-cobalt/60"
        >
          <span className="label block !text-[9.5px]">{i === 0 ? "Part A" : "Part B"}</span>
          <span className="mt-1 block truncate font-mono text-[12px] text-azure">{u.slice(56, 72)}… →</span>
        </Link>
      ))}
    </div>
  );
}

/** The two parts exactly as the SDK computes them. */
export function splitParts(total: bigint, locked: bigint, pct: number) {
  const first = (total * BigInt(pct)) / 100n;
  const firstLocked = total > 0n ? (locked * first) / total : 0n;
  return [
    { total: first, locked: firstLocked },
    { total: total - first, locked: locked - firstLocked },
  ] as const;
}

/** Split a position in two so one part can be listed: the partial sale. */
export function SplitForm({ view }: { view: StreamView }) {
  const { leftur } = useWallet();
  const { state, run } = useTx();
  // A shared link may ask for the first part's total; as a share of the stream it sets the slider.
  const [pct, setPct] = useState(() => {
    const { action, amount } = intent();
    const total = Number(view.stream.total) / 10 ** view.asset.decimals;
    return action === "split" && amount && total > 0 ? Math.min(99, Math.max(1, Math.round((Number(amount) / total) * 100))) : 50;
  });
  const [done, setDone] = useState<[string, string] | null>(null);
  const s = view.stream;
  const dec = view.asset.decimals;
  const parts = splitParts(s.total, s.locked, pct);
  const valid = parts[0].total > 0n && parts[1].total > 0n;
  const ada = view.asset.unit === "lovelace";
  const topUp = parts.some((p) => !ada || p.locked < MIN_VAULT_LOVELACE);
  const clamp = (n: number) => Math.min(99, Math.max(1, Math.round(n) || 1));

  if (done) {
    return (
      <div>
        <TxStatus state={state} />
        <p className="mt-3 text-sm leading-relaxed text-dim">
          The old Position NFT is burned and two new ones are in your wallet. They appear here once the transaction is
          confirmed, usually within a minute. List one to sell that part.
        </p>
        <SplitLinks parts={done} />
      </div>
    );
  }

  return (
    <div>
      <p className="text-sm leading-relaxed text-dim">
        You get two Position NFTs. List one to sell part of your stream and keep the rest. Both keep the same schedule.
      </p>
      <div className="mt-4 flex items-center gap-3">
        <input
          type="range"
          min={1}
          max={99}
          step={1}
          value={pct}
          onChange={(e) => setPct(clamp(Number(e.target.value)))}
          aria-label="Share to carve out, percent"
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[#2f5bff]"
        />
        <div className="relative w-[84px] shrink-0">
          <input
            inputMode="numeric"
            value={pct}
            onChange={(e) => setPct(clamp(Number(e.target.value.replace(/[^0-9]/g, ""))))}
            aria-label="Share to carve out, percent"
            className={`${inputCls} num pr-7 text-right`}
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-mute">%</span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        {parts.map((p, i) => (
          <div key={i} className="min-w-0 rounded-xl border border-white/10 bg-white/[0.02] px-3.5 py-3">
            <div className="label !text-[9.5px]">
              {i === 0 ? "Part A" : "Part B"} · {i === 0 ? pct : 100 - pct}%
            </div>
            <div className="num mt-2 truncate text-[15px] text-paper">{fmtAmount(p.total, dec)}</div>
            <div className="text-[11px] text-mute">{view.asset.ticker} scheduled</div>
            <div className="num mt-2 truncate text-[13px] text-azure">{fmtAmount(p.locked, dec)}</div>
            <div className="text-[11px] text-mute">in the vault now</div>
          </div>
        ))}
      </div>

      {!valid && <p className="mt-3 text-xs text-listed">That share leaves one part with nothing. Pick a larger share.</p>}
      <p className="mt-3 text-xs leading-relaxed text-mute">
        What is in the vault is shared in the same proportion, rounded down for Part A.{" "}
        {topUp
          ? "Each part's vault must hold at least 2 ADA; the difference is added from your wallet."
          : "Each part's vault must hold at least 2 ADA."}{" "}
        Open offers on this position cannot be accepted after a split; their bidders can withdraw them.
      </p>
      <Button
        variant="secondary"
        className="mt-4 w-full"
        disabled={!view.live || !leftur || !valid || state.kind === "busy"}
        onClick={async () => {
          let units: [string, string] | null = null;
          const hash = await run("Split", async () => {
            const r = await leftur!.split(view.live!, parts[0].total);
            units = r.units;
            return r.built;
          });
          if (hash && units) {
            rememberSplit(view.id, units);
            setDone(units);
          }
        }}
      >
        Split {pct}% / {100 - pct}%
      </Button>
      <TxStatus state={state} />
    </div>
  );
}

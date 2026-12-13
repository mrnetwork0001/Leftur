import { useEffect } from "react";
import { chainTime } from "leftur-off-chain";
import { Button, Glass, Notice } from "../components/ui";
import { TxStatus, useTx } from "../components/TxStatus";
import type { StreamView } from "../lib/streams";
import { fmtAmount, fmtPct, quote } from "../lib/yield";
import { useWallet } from "../lib/wallet";
import { config } from "../lib/config";
import { MIN_FEE_OUTPUT } from "../lib/offers";

/** Review and confirm an atomic purchase of a listed Position NFT. */
export function BuyDialog({ view, now, feeBps, onClose }: { view: StreamView; now: number; feeBps: number; onClose: () => void }) {
  const { connection, leftur, provider } = useWallet();
  const { state, run } = useTx();
  const l = view.listing!;
  const fee = (l.ask.amount * BigInt(feeBps)) / 10_000n;
  // An ADA output cannot be smaller than the 1.5 ADA the SDK puts in every payment, so on
  // small ADA asks the treasury (or seller) output is raised and the buyer pays the difference.
  const floor = (v: bigint) => (l.ask.unit === "lovelace" && v > 0n && v < MIN_FEE_OUTPUT ? MIN_FEE_OUTPUT : v);
  const toSeller = floor(l.ask.amount - fee);
  const toTreasury = floor(fee);
  const total = toSeller + toTreasury;
  const raised = total > l.ask.amount;
  const q = l.sameAsset ? quote(view.stream, Number(l.ask.amount), now) : null;
  const canBuy = Boolean(l.live && leftur && provider && connection.kind !== "none");
  const ask = (v: bigint) => `${fmtAmount(v, l.ask.decimals)} ${l.ask.ticker}`;

  // Esc closes the dialog, but not while a transaction is open on top of it.
  const idle = state.kind === "idle";
  useEffect(() => {
    if (!idle) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [idle, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md animate-rise" onClick={(e) => e.stopPropagation()}>
        <Glass lit className="p-6 sm:p-7">
          <div className="label">Atomic purchase · leftur_market Buy</div>
          <h3 className="mt-3 text-xl font-semibold text-paper">{view.label}</h3>
          <p className="mt-2 text-sm leading-relaxed text-dim">
            One transaction: you pay the ask, the seller and the treasury are paid, and the Position NFT moves to your
            wallet. If any part is missing, the transaction cannot be built.
          </p>
          <dl className="mt-6 space-y-2.5 rounded-2xl border border-white/[0.06] bg-ink/60 p-4 text-sm">
            <Row k="You pay" v={ask(total)} />
            <Row k="Seller receives" v={ask(toSeller)} />
            <Row k={raised ? "Treasury fee, 1.5 ADA minimum" : `Treasury fee, ${feeBps / 100}%`} v={ask(toTreasury)} />
            <div className="!my-3 border-t border-white/[0.06]" />
            <Row k="You receive" v={`${fmtAmount(view.stream.locked, view.asset.decimals)} ${view.asset.ticker} as it vests`} />
            {q && <Row k="Implied APY, fixed now" v={fmtPct(q.apy)} accent />}
            <Row k="Claim before" v={new Date(view.recovery).toLocaleDateString()} />
          </dl>
          {raised && (
            <p className="mt-3 text-xs leading-relaxed text-mute">
              The {feeBps / 100}% fee on this ask is {ask(fee)}, below the 1.5 ADA a ledger output must hold. The
              treasury output is raised to 1.5 ADA and you pay the difference on top of the ask. You also pay the
              network fee.
            </p>
          )}
          {!l.live && (
            <div className="mt-4">
              <Notice tone="warn">Demo listing: nothing will be submitted.</Notice>
            </div>
          )}
          {l.live && !config.testnet && (
            <div className="mt-4">
              <Notice tone="info">Mainnet: you pay in real {l.ask.ticker}.</Notice>
            </div>
          )}
          <TxStatus state={state} />
          <div className="mt-6 flex gap-3">
            <Button variant="secondary" className="flex-1" onClick={onClose}>
              Close
            </Button>
            <Button
              className="flex-1"
              disabled={!canBuy || state.kind === "busy" || state.kind === "done"}
              onClick={() => run("Purchase", async () => (await leftur!.buy(l.live!, await chainTime(provider!))).built)}
            >
              {connection.kind === "none" ? "Connect a wallet" : "Confirm purchase"}
            </Button>
          </div>
        </Glass>
      </div>
    </div>
  );
}

function Row({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-dim">{k}</dt>
      <dd className={`num text-right ${accent ? "text-azure" : "text-paper"}`}>{v}</dd>
    </div>
  );
}

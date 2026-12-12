import { chainTime } from "leftur-off-chain";
import { Button, Glass, Notice } from "../components/ui";
import { TxStatus, useTx } from "../components/TxStatus";
import type { StreamView } from "../lib/streams";
import { fmtAmount, fmtPct, quote } from "../lib/yield";
import { useWallet } from "../lib/wallet";
import { config } from "../lib/config";

/** Review and confirm an atomic purchase of a listed Position NFT. */
export function BuyDialog({ view, now, feeBps, onClose }: { view: StreamView; now: number; feeBps: number; onClose: () => void }) {
  const { connection, leftur, provider } = useWallet();
  const { state, run } = useTx();
  const l = view.listing!;
  const fee = (l.ask.amount * BigInt(feeBps)) / 10_000n;
  const q = l.sameAsset ? quote(view.stream, Number(l.ask.amount), now) : null;
  const canBuy = Boolean(l.live && leftur && provider && connection.kind !== "none");
  const ask = (v: bigint) => `${fmtAmount(v, l.ask.decimals)} ${l.ask.ticker}`;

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
            <Row k="You pay" v={ask(l.ask.amount)} />
            <Row k="Seller receives" v={ask(l.ask.amount - fee)} />
            <Row k={`Treasury fee, ${feeBps / 100}%`} v={ask(fee)} />
            <div className="!my-3 border-t border-white/[0.06]" />
            <Row k="You receive" v={`${fmtAmount(view.stream.locked, view.asset.decimals)} ${view.asset.ticker} as it vests`} />
            {q && <Row k="Implied APY, fixed now" v={fmtPct(q.apy)} accent />}
            <Row k="Claim before" v={new Date(view.recovery).toLocaleDateString()} />
          </dl>
          {!l.live && (
            <div className="mt-4">
              <Notice tone="warn">Demo listing: nothing will be submitted.</Notice>
            </div>
          )}
          {l.live && !config.testnet && (
            <div className="mt-4">
              <Notice tone="warn">Mainnet: you pay real ADA. The contracts have not been audited.</Notice>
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

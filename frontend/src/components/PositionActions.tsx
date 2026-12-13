import { useState } from "react";
import { intent } from "../lib/intent";
import { chainTime } from "leftur-off-chain";
import { Button, Field, inputCls } from "./ui";
import { TxStatus, inFlight, useTx } from "./TxStatus";
import type { StreamView } from "../lib/streams";
import { claimable, fmtAmount, fmtPct, quote } from "../lib/yield";
import { useWallet } from "../lib/wallet";
import { cleanAmount, parseAmount } from "../lib/assets";
import { tokenReady, useTokens } from "../lib/tokens";

const DAY = 86_400_000;

/** Claim what has vested; after the end date this is the final claim that burns the NFT. */
export function ClaimButton({ view, now, className = "" }: { view: StreamView; now: number; className?: string }) {
  const { leftur, provider } = useWallet();
  const { state, run } = useTx();
  const c = claimable(view.stream, now);
  const final = now >= view.stream.end;
  return (
    <div className={className}>
      <Button
        className="w-full"
        disabled={!view.live || c <= 0n || inFlight(state)}
        onClick={() =>
          run(final ? "Final claim" : "Claim", async () => (await leftur!.claim(view.live!, await chainTime(provider!))).built)
        }
      >
        {final
          ? "Claim everything and burn the NFT"
          : `Claim about ${fmtAmount(c, view.asset.decimals)} ${view.asset.ticker}`}
      </Button>
      {!final && c > 0n && state.kind === "idle" && (
        <p className="mt-2 text-xs leading-relaxed text-mute">
          The amount is set by the chain's clock when the transaction is built. It runs a little behind yours, so the
          claim can pay slightly less than shown; the rest stays claimable.
        </p>
      )}
      <TxStatus state={state} />
    </div>
  );
}

/** Lock the Position NFT at the market with an ask and an optional expiry. */
export function ListForm({ view, now }: { view: StreamView; now: number }) {
  const { leftur, provider } = useWallet();
  const { state, run } = useTx();
  const [ask, setAsk] = useState(() => (intent().action === "list" ? intent().amount : ""));
  const [days, setDays] = useState(() => (intent().action === "list" ? intent().days : ""));
  useTokens();
  const dec = view.asset.decimals;
  // The ask is typed in display units; it can only become base units once the token's decimals are known.
  const ready = tokenReady(view.asset.unit);
  const askUnits = ready ? (parseAmount(ask, dec) ?? 0n) : 0n;
  const q = askUnits > 0n ? quote(view.stream, Number(askUnits), now) : null;
  const c = claimable(view.stream, now);

  return (
    <div>
      <div className="grid grid-cols-[1fr_120px] gap-2">
        <Field label={`Ask in ${view.asset.ticker}`}>
          <input
            inputMode="decimal"
            value={ask}
            onChange={(e) => setAsk(cleanAmount(e.target.value, dec))}
            placeholder={fmtAmount(view.stream.locked, dec, 0).replace(/,/g, "")}
            className={`${inputCls} num`}
          />
        </Field>
        <Field label="Expiry, days">
          <input
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, ""))}
            placeholder="none"
            className={`${inputCls} num`}
          />
        </Field>
      </div>
      {!ready && <p className="mt-3 text-xs text-mute">Reading {view.asset.ticker}'s decimals from the chain.</p>}
      {q && (
        <p className="mt-3 text-xs leading-relaxed text-dim">
          {fmtPct(q.discountPct)} below face value · buyer's implied APY <span className="text-azure">{fmtPct(q.apy)}</span>
          {c > 0n && <span className="text-listed"> · claim first: unclaimed funds go to the buyer</span>}
        </p>
      )}
      <Button
        variant="secondary"
        className="mt-4 w-full"
        disabled={!view.live || askUnits <= 0n || inFlight(state)}
        onClick={() =>
          run("Listing", async () =>
            leftur!.list({
              position: view.position,
              askUnit: view.asset.unit,
              askAmount: askUnits,
              expiry: days ? (await chainTime(provider!)) + Number(days) * DAY : null,
            }),
          )
        }
      >
        List the Position NFT
      </Button>
      <TxStatus state={state} />
    </div>
  );
}

/** Seller reclaims the Position NFT from the market. */
export function CancelButton({ view }: { view: StreamView }) {
  const { leftur } = useWallet();
  const { state, run } = useTx();
  return (
    <div>
      <Button
        variant="secondary"
        className="w-full"
        disabled={!view.listing?.live || inFlight(state)}
        onClick={() => run("Cancel", () => leftur!.cancel(view.listing!.live!))}
      >
        Cancel the listing
      </Button>
      <TxStatus state={state} />
    </div>
  );
}

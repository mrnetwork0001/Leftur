import { useState } from "react";
import { intent } from "../lib/intent";
import { Link } from "react-router-dom";
import { chainTime } from "leftur-off-chain";
import { Button, Field, Glass, GlassHead, Notice, Pill, inputCls } from "./ui";
import { TxStatus, useTx } from "./TxStatus";
import { MIN_ADA_OFFER, bestOffer, isExpired, offerFee, offerKey, openOffers, type Offer } from "../lib/offers";
import { decimalsOf, tickerOf, type StreamView } from "../lib/streams";
import { shortAddr, useWallet } from "../lib/wallet";
import { claimable, fmtAmount, fmtDuration, fmtPct, quote } from "../lib/yield";
import { useTokens } from "../lib/tokens";

const DAY = 86_400_000;

const fmtTime = (ms: number) =>
  new Date(ms).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** Very short streams make tiny discounts annualise to absurd figures; cap what is printed. */
const fmtApy = (apy: number | null) => (apy !== null && apy > 100 ? "over 10,000%" : fmtPct(apy));

/** "7.5% below face value", or "2.0% above" when the price exceeds what is left to receive. */
const vsFace = (discountPct: number, face = "face value") =>
  discountPct >= 0 ? `${fmtPct(discountPct)} below ${face}` : `${fmtPct(-discountPct)} above ${face}`;

export const offerAmountText = (o: Offer, maxFrac = 2) =>
  `${fmtAmount(o.datum.offerAmount, decimalsOf(o.datum.offerUnit), maxFrac)} ${tickerOf(o.datum.offerUnit)}`;

/** "expires in 3 d" with the exact time, or a flag when there is no expiry or it has passed. */
export function ExpiryPill({ offer, now }: { offer: Offer; now: number }) {
  const e = offer.datum.expiry;
  if (e === null) return <Pill tone="neutral">no expiry</Pill>;
  if (e <= now) return <Pill tone="refused">expired</Pill>;
  return (
    <span title={fmtTime(e)}>
      <Pill tone="listed">expires in {fmtDuration(e - now)}</Pill>
    </span>
  );
}

/** Small "2 offers · best 1,200 ADA" marker for lists. Renders nothing without open offers. */
export function OffersChip({ offers, now, to }: { offers: Offer[] | undefined; now: number; to?: string }) {
  useTokens();
  const open = openOffers(offers, now);
  const best = bestOffer(offers, now);
  if (!best) return null;
  const text = `${open.length} ${open.length === 1 ? "offer" : "offers"} · best ${offerAmountText(best, 0)}`;
  const cls =
    "inline-flex max-w-full items-center gap-1.5 rounded-full border border-cobalt/30 bg-cobalt/[0.08] px-2.5 py-0.5 font-mono text-[10.5px] text-azure";
  return to ? (
    <Link to={to} onClick={(e) => e.stopPropagation()} className={`${cls} hover:border-cobalt/60`}>
      <span className="truncate">{text}</span>
    </Link>
  ) : (
    <span className={cls}>
      <span className="truncate">{text}</span>
    </span>
  );
}

/** Bidder takes an offer back. */
export function WithdrawOfferButton({ offer, className = "" }: { offer: Offer; className?: string }) {
  const { leftur } = useWallet();
  const { state, run } = useTx();
  return (
    <div className={className}>
      <Button
        variant="secondary"
        size="sm"
        className="w-full"
        disabled={!leftur || state.kind === "busy" || state.kind === "done"}
        onClick={() => run("Withdraw", () => leftur!.withdrawOffer(offer))}
      >
        Withdraw
      </Button>
      <TxStatus state={state} />
    </div>
  );
}

export type OfferRole = "holder" | "seller" | "other" | "none";

function OfferRow({
  offer,
  view,
  now,
  role,
  mine,
  feeBps,
}: {
  offer: Offer;
  view: StreamView;
  now: number;
  role: OfferRole;
  mine: boolean;
  feeBps: number;
}) {
  const { leftur, provider } = useWallet();
  const { state, run } = useTx();
  useTokens();
  const d = offer.datum;
  const expired = isExpired(offer, now);
  const q = d.offerUnit === view.asset.unit ? quote(view.stream, Number(d.offerAmount), now) : null;
  const { fee, raised } = offerFee(d.offerUnit, d.offerAmount, feeBps);
  const dec = decimalsOf(d.offerUnit);
  const tick = tickerOf(d.offerUnit);
  const net = d.offerAmount - fee;

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="num text-[17px] font-semibold text-paper">{offerAmountText(offer)}</div>
          <div className="mt-1 text-xs leading-relaxed text-dim">
            {q ? (
              <>
                {vsFace(q.discountPct)} · implied APY <span className="text-azure">{fmtApy(q.apy)}</span>
              </>
            ) : (
              "Offered in a different asset than the stream, so no yield is quoted."
            )}
          </div>
          <div className="mt-1 font-mono text-[11px] text-mute">
            {mine ? "your offer" : `from ${shortAddr(d.bidder, 12, 6)}`}
          </div>
        </div>
        <ExpiryPill offer={offer} now={now} />
      </div>

      {role === "holder" && !mine && !expired && (
        <div className="mt-3">
          <p className="text-xs leading-relaxed text-dim">
            You receive{" "}
            <span className="num text-paper">
              {fmtAmount(net, dec)} {tick}
            </span>
            : the offer minus a{" "}
            <span className="num">
              {fmtAmount(fee, dec)} {tick}
            </span>{" "}
            fee to the treasury
            {raised
              ? `. The ${feeBps / 100}% fee would be ${fmtAmount((d.offerAmount * BigInt(feeBps)) / 10_000n, dec, 4)} ADA, but an output cannot be smaller than the 1.5 ADA ledger minimum, so the treasury output is raised to 1.5 ADA out of your proceeds.`
              : ` (${feeBps / 100}%).`}{" "}
            The NFT leaves with the small ADA minimum every output needs, and you pay the network fee.
          </p>
          <Button
            size="sm"
            className="mt-3 w-full"
            disabled={!leftur || !provider || net <= 0n || state.kind === "busy" || state.kind === "done"}
            onClick={() => run("Accept", async () => (await leftur!.acceptOffer(offer, await chainTime(provider!))).built)}
          >
            Accept {offerAmountText(offer)}
          </Button>
          <TxStatus state={state} />
        </div>
      )}
      {mine && <WithdrawOfferButton offer={offer} className="mt-3" />}
      {expired && !mine && <p className="mt-2 text-xs text-mute">Expired. Only the bidder can take it back.</p>}
    </li>
  );
}

/** Bid ADA for the Position NFT. The holder can accept until the expiry. */
export function MakeOfferForm({ view, now }: { view: StreamView; now: number }) {
  const { leftur, provider } = useWallet();
  const { state, run } = useTx();
  const [amount, setAmount] = useState(() => (intent().action === "offer" ? intent().amount : ""));
  const [days, setDays] = useState(() => (intent().action === "offer" && intent().days ? intent().days : "3"));
  const n = Number(amount);
  const lovelace = amount && Number.isFinite(n) ? BigInt(Math.round(n * 1_000_000)) : 0n;
  const adaStream = view.asset.unit === "lovelace";
  const q = adaStream && lovelace > 0n ? quote(view.stream, Number(lovelace), now) : null;
  const tooSmall = lovelace > 0n && lovelace < MIN_ADA_OFFER;
  const dayCount = Number(days);

  return (
    <div>
      <div className="grid grid-cols-[1fr_110px] gap-2">
        <Field label="Offer in ADA">
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
            placeholder={adaStream ? fmtAmount(view.stream.locked, 6, 0).replace(/,/g, "") : "0"}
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
      {tooSmall && <p className="mt-3 text-xs text-listed">An ADA offer must be at least 3 ADA.</p>}
      {q && !tooSmall && (
        <p className="mt-3 text-xs leading-relaxed text-dim">
          {vsFace(q.discountPct, "today's face value")} · your implied APY{" "}
          <span className="text-azure">{fmtApy(q.apy)}</span> if accepted now
        </p>
      )}
      <p className="mt-3 text-xs leading-relaxed text-mute">
        Your ADA is locked at the offer validator until the holder accepts or you withdraw.{" "}
        {days && dayCount > 0
          ? `The holder can accept for ${dayCount} ${dayCount === 1 ? "day" : "days"}; you can withdraw at any time.`
          : "With no expiry the holder can accept at any time until you withdraw."}{" "}
        Keep expiries short: the holder can still claim what vests before accepting.
      </p>
      <Button
        className="mt-4 w-full"
        disabled={!view.live || !leftur || !provider || lovelace < MIN_ADA_OFFER || state.kind === "busy"}
        onClick={() =>
          run("Offer", async () =>
            leftur!.makeOffer({
              position: view.position,
              offerUnit: "lovelace",
              offerAmount: lovelace,
              expiry: days && dayCount > 0 ? (await chainTime(provider!)) + dayCount * DAY : null,
            }),
          )
        }
      >
        Make the offer
      </Button>
      <TxStatus state={state} />
    </div>
  );
}

/**
 * Open offers on one position, with what the viewer may do: the NFT's holder
 * accepts, a bidder withdraws, anyone else with a wallet can bid.
 */
export function OffersPanel({
  view,
  now,
  offers,
  loading,
  error,
  role,
  address,
  feeBps,
}: {
  view: StreamView;
  now: number;
  offers: Offer[] | undefined;
  loading: boolean;
  error: string | null;
  role: OfferRole;
  address: string | null;
  feeBps: number;
}) {
  // Offers that can still be accepted first; expired ones stay visible so their bidders can withdraw.
  const list = [...(offers ?? [])].sort((a, b) => Number(isExpired(a, now)) - Number(isExpired(b, now)));
  const open = openOffers(list, now);
  const c = claimable(view.stream, now);
  const ended = now >= view.stream.end;

  return (
    <Glass className="overflow-hidden">
      <GlassHead
        title="Offers"
        meta={view.demo ? "sample" : loading ? "reading" : `${open.length} open`}
        right={open.length > 0 ? <OffersChip offers={list} now={now} /> : undefined}
      />

      {view.demo ? (
        <p className="px-5 py-5 text-sm leading-relaxed text-dim">
          Anyone can bid ADA for a live position, listed or not, and its holder can accept in one transaction. Demo
          samples have no offers.
        </p>
      ) : (
        <>
          {error && (
            <div className="px-5 pt-5">
              <Notice tone="error" title="Could not read offers">
                {error}
              </Notice>
            </div>
          )}
          {role === "seller" && list.length > 0 && (
            <div className="px-5 pt-5">
              <Notice tone="warn">
                The Position NFT is at the market, so you cannot accept an offer yet. Cancel the listing first, then
                accept from here.
              </Notice>
            </div>
          )}
          {role === "holder" && open.length > 0 && c > 0n && (
            <div className="px-5 pt-5">
              <Notice tone="warn">
                Claim first: {fmtAmount(c, view.asset.decimals)} {view.asset.ticker} has vested and is unclaimed.
                Whatever is still in the vault when you accept goes to the bidder.
              </Notice>
            </div>
          )}

          {loading ? (
            <p className="px-5 py-5 text-sm text-mute">Reading offers…</p>
          ) : list.length === 0 ? (
            <p className="px-5 py-5 text-sm text-dim">No open offers on this position.</p>
          ) : (
            <ul className="divide-y divide-white/[0.05]">
              {list.map((o) => (
                <OfferRow
                  key={offerKey(o)}
                  offer={o}
                  view={view}
                  now={now}
                  role={role}
                  mine={Boolean(address && o.datum.bidder === address)}
                  feeBps={feeBps}
                />
              ))}
            </ul>
          )}

          {role === "other" && !ended && (
            <div className="border-t border-white/[0.06] p-5">
              <div className="label mb-4">Make an offer</div>
              <MakeOfferForm view={view} now={now} />
            </div>
          )}
          {role === "none" && !ended && (
            <p className="border-t border-white/[0.06] px-5 py-4 text-sm text-dim">
              Connect a wallet to make an offer on this position.
            </p>
          )}

          <p className="border-t border-white/[0.06] px-5 py-4 text-xs leading-relaxed text-mute">
            An offer is for the position as it stands when it is accepted. The holder can claim what has vested first,
            so the bidder receives the Position NFT and whatever is still in the vault at that moment. The schedule and
            total cannot change after an offer is made: splitting a position burns its NFT, which leaves the offer
            impossible to accept and free to withdraw.
          </p>
        </>
      )}
    </Glass>
  );
}

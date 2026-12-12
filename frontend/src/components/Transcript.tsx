import { IconCross, IconValid } from "./Icons";
import { useEffect, useState } from "react";
import { useInView } from "../lib/motion";

// An event log of one stream's life. Refusals are first-class rows: each names
// the validator rule that stopped the transaction and the test that proves it.

export type Event = {
  who: string;
  what: string;
  detail?: string;
  outcome: "ok" | "refused" | "fee";
  tag: string;
};

export const LIFECYCLE_EVENTS: Event[] = [
  { who: "sponsor", what: "locks 1,000 ADA, vesting over 6 months", detail: "mints Position NFT 035eed…5e", outcome: "ok", tag: "create" },
  { who: "treasury", what: "receives the 0.25% creation fee", detail: "2.5 ADA · output tagged with the seed", outcome: "fee", tag: "fee" },
  { who: "stranger", what: "tries to claim without the NFT", detail: "vault_claim_without_position_nft_fails", outcome: "refused", tag: "refused" },
  { who: "holder", what: "claims what has vested", detail: "166.6 ADA out · remainder stays locked", outcome: "ok", tag: "claim" },
  { who: "holder", what: "tries to claim 1 lovelace more", detail: "vault_over_claim_by_one_lovelace_fails", outcome: "refused", tag: "refused" },
  { who: "holder", what: "lists the NFT for 780 ADA", detail: "6.4% below face · ≈38% implied APY", outcome: "ok", tag: "list" },
  { who: "buyer", what: "pays 1 ADA less fee to the treasury", detail: "market_buy_underpaying_fee_fails", outcome: "refused", tag: "refused" },
  { who: "buyer", what: "buys the stream in one transaction", detail: "776.1 ADA to seller · 3.9 ADA fee", outcome: "ok", tag: "buy" },
  { who: "buyer", what: "takes the last unlock, burns the NFT", detail: "vault emptied · position closed", outcome: "ok", tag: "close" },
];

const MARK: Record<Event["outcome"], string> = {
  ok: "text-azure",
  fee: "text-stream",
  refused: "text-refused",
};

export function Transcript({ events = LIFECYCLE_EVENTS, animate = true }: { events?: Event[]; animate?: boolean }) {
  // The log starts printing when it scrolls into view, not on page load.
  const [ref, seen] = useInView<HTMLOListElement>();
  const [shown, setShown] = useState(animate ? 1 : events.length);
  useEffect(() => {
    if (!animate || !seen) return;
    const t = setInterval(() => setShown((n) => (n >= events.length ? n : n + 1)), 700);
    return () => clearInterval(t);
  }, [animate, seen, events.length]);

  return (
    <ol ref={ref} className="divide-y divide-white/[0.05]">
      {events.slice(0, shown).map((e, i) => (
        <li key={i} className="grid animate-rise grid-cols-[18px_1fr_auto] items-start gap-3 px-5 py-3">
          <span className={`pt-px font-mono text-sm ${MARK[e.outcome]}`}>{e.outcome === "refused" ? <IconCross /> : <IconValid />}</span>
          <div className="min-w-0">
            <div className="text-[13.5px] leading-snug text-paper">
              <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-mute">{e.who}</span>{" "}
              {e.what}
            </div>
            {e.detail && (
              <div className={`mt-0.5 truncate font-mono text-[11px] ${e.outcome === "refused" ? "text-refused/80" : "text-faint"}`}>
                {e.detail}
              </div>
            )}
          </div>
          <span
            className={`mt-0.5 rounded-full border px-2 py-px font-mono text-[9.5px] uppercase tracking-[0.14em] ${
              e.outcome === "refused"
                ? "border-refused/30 text-refused"
                : e.outcome === "fee"
                  ? "border-stream/30 text-stream"
                  : "border-white/10 text-dim"
            }`}
          >
            {e.tag}
          </span>
        </li>
      ))}
    </ol>
  );
}

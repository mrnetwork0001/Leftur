import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Certificate } from "../../components/Certificate";
import { StackLogos } from "../../components/StackLogos";
import { BrandMark, Button, Display } from "../../components/ui";
import { demoStreams, useNow, type StreamView } from "../../lib/streams";
import { claimable, fmtAmount, fmtPct, quote } from "../../lib/yield";
import { motionOK } from "../../lib/motion";
import "./heroes.css";

// Hero options for the landing page, side by side, to choose one.
// Every visual shares one motion language (heroes.css): a 9 s float with a
// drifting shadow, a ~5.4 s loop, and a full stop while the cursor is on it.

const LISTED = demoStreams.filter((v) => v.listing).slice(0, 4);
const BEAT = 5400;

/** Run `step` every `ms`, except while held (hover) or the tab is hidden. */
function useLoop(step: () => void, ms: number, held: RefObject<boolean>) {
  const fn = useRef(step);
  fn.current = step;
  useEffect(() => {
    if (!motionOK()) return;
    const t = setInterval(() => {
      if (!held.current && !document.hidden) fn.current();
    }, ms);
    return () => clearInterval(t);
  }, [ms, held]);
}

function Stage({ children, held }: { children: ReactNode; held?: RefObject<boolean> }) {
  return (
    <div
      className="stage relative mx-auto w-full max-w-[520px]"
      onMouseEnter={() => held && (held.current = true)}
      onMouseLeave={() => held && (held.current = false)}
    >
      <div className="breathe pointer-events-none absolute -inset-10 rounded-full bg-cobalt/20 blur-3xl" />
      <div className="float">{children}</div>
    </div>
  );
}

function HeroCopy() {
  return (
    <div className="animate-rise">
      <Display as="h2" className="text-[clamp(46px,7vw,96px)] leading-[0.95]" accent="left to vest.">
        Sell what's
      </Display>
      <p className="mt-8 max-w-xl text-[17px] leading-relaxed text-dim">
        Leftur turns a locked vesting stream into a Position NFT. The holder claims as it unlocks, or sells it today at a
        discount. The buyer locks in a fixed yield. One transaction, enforced by the validators.
      </p>
      <div className="mt-9 flex flex-wrap items-center gap-3">
        <Button to="/exchange" size="lg">
          Open the exchange
        </Button>
        <Button to="/create" size="lg" variant="secondary">
          Create a stream
        </Button>
        <Button to="/verify" size="lg" variant="ghost">
          See the proof →
        </Button>
      </div>
      <div className="mt-12 border-t border-white/[0.06] pt-5">
        <div className="label">Runs on</div>
        <StackLogos className="mt-4" />
      </div>
    </div>
  );
}

// ------------------------------------------------ A: tear-off certificate ---
function TearOff() {
  const now = useNow(1000);
  const held = useRef(false);
  const [{ i, prev }, set] = useState<{ i: number; prev: number | null }>({ i: 0, prev: null });
  useLoop(() => set(({ i }) => ({ i: (i + 1) % LISTED.length, prev: i })), BEAT, held);
  useEffect(() => {
    if (prev === null) return;
    const t = setTimeout(() => set((s) => ({ ...s, prev: null })), 900);
    return () => clearTimeout(t);
  }, [prev]);

  return (
    <Stage held={held}>
      <div className="relative">
        <div key={i} className="printing">
          <Certificate view={LISTED[i]!} now={now} />
        </div>
        {prev !== null && (
          <div key={`t${prev}`} className="tear absolute inset-x-0 top-0">
            <Certificate view={LISTED[prev]!} now={now} />
          </div>
        )}
        <div className="scan rounded-[6px]" />
      </div>
    </Stage>
  );
}

// ------------------------------------------------------- B: three streams ---
const PATHS = [
  { d: "M14 10V48A40 40 0 0 0 54 88H100", c: "#2f5bff", w: 0.55, dur: 3.4 },
  { d: "M30 10V48A24 24 0 0 0 54 72H100", c: "#eceae4", w: 0.22, dur: 2.8 },
  { d: "M46 10V48A8 8 0 0 0 54 56H100", c: "#eceae4", w: 0.22, dur: 2.2 },
];

function Streams() {
  const now = useNow(250);
  const v = LISTED[0]!;
  const live = motionOK();
  return (
    <Stage>
      <div className="relative aspect-square w-full">
        <svg viewBox="2 2 100 100" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          {PATHS.map((p, k) => (
            <g key={k}>
              <path d={p.d} fill="none" stroke={p.c} strokeOpacity={p.w} strokeWidth="9" strokeLinecap="round" />
              <path
                d={p.d}
                fill="none"
                stroke={k === 0 ? "#b8c8ff" : "#ffffff"}
                strokeOpacity={k === 0 ? 0.9 : 0.5}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeDasharray="0.01 6"
                className="flow-dash"
                style={{ animationDuration: `${1 + k * 0.4}s` }}
              />
              {live &&
                [0, 1, 2].map((j) => (
                  <circle key={j} r={k === 0 ? 2.1 : 1.6} fill={k === 0 ? "#8ea9ff" : "#eceae4"}>
                    <animateMotion dur={`${p.dur}s`} begin={`${-(j * p.dur) / 3}s`} repeatCount="indefinite" path={p.d} />
                  </circle>
                ))}
            </g>
          ))}
        </svg>
        {/* where the streams arrive: the Position NFT */}
        <div className="absolute right-[-4%] top-[47%] w-[44%] rounded-[18px] bg-[#0b0f19]">
        <div className="nft-pulse glass p-4">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-6 w-6" />
            <div className="min-w-0">
              <div className="label !text-[9.5px]">Position NFT · 1 of 1</div>
              <div className="truncate text-[13px] text-paper">{v.label}</div>
            </div>
          </div>
          <div className="label mt-4 !text-[9.5px]">Claimable now</div>
          <div className="num mt-1 text-[22px] text-paper">
            {fmtAmount(claimable(v.stream, now), 6, 4)} <span className="text-sm text-mute">ADA</span>
          </div>
          <div className="scan rounded-[18px]" />
        </div>
        </div>
      </div>
    </Stage>
  );
}

// ----------------------------------------------------------- C: the deck ---
function DeckCard({ v, now, sold }: { v: StreamView; now: number; sold: boolean }) {
  const q = quote(v.stream, Number(v.listing!.ask.amount), now);
  const vested = Math.min(1, Math.max(0, (now - v.stream.start) / (v.stream.end - v.stream.start)));
  return (
    <div className="glass h-full overflow-hidden p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="label !text-[10px]">{v.category}</div>
          <div className="mt-1.5 truncate text-[18px] font-semibold text-paper">{v.label}</div>
        </div>
        <span className="rounded-full border border-listed/30 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-listed">
          Listed
        </span>
      </div>
      <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
        <div className="h-full rounded-full bg-cobalt" style={{ width: `${vested * 100}%` }} />
      </div>
      <div className="mt-1.5 font-mono text-[10px] text-mute">{(vested * 100).toFixed(1)}% vested</div>
      <div className="mt-5 grid grid-cols-3 gap-3 border-t border-white/[0.06] pt-4">
        <div>
          <div className="label !text-[9.5px]">Ask</div>
          <div className="num mt-1 text-[15px] text-paper">{fmtAmount(v.listing!.ask.amount, 6, 0)}</div>
        </div>
        <div>
          <div className="label !text-[9.5px]">Discount</div>
          <div className="num mt-1 text-[15px] text-paper">{fmtPct(q.discountPct)}</div>
        </div>
        <div>
          <div className="label !text-[9.5px]">Fixed APY</div>
          <div className="num mt-1 text-[15px] text-azure">{fmtPct(q.apy)}</div>
        </div>
      </div>
      {sold && (
        <div className="sold-stamp pointer-events-none absolute right-6 top-[44%] rounded-[4px] border-[3px] border-double border-stream/80 px-4 py-0.5 font-mono text-[22px] font-bold tracking-[0.25em] text-stream/90">
          BOUGHT
        </div>
      )}
    </div>
  );
}

function Deck() {
  const now = useNow(1000);
  const held = useRef(false);
  const [order, setOrder] = useState(() => LISTED.map((_, k) => k));
  const [phase, setPhase] = useState<"idle" | "sold" | "out">("idle");
  useLoop(
    () => {
      setPhase("sold");
      setTimeout(() => setPhase("out"), 1100);
      setTimeout(() => {
        setOrder((o) => [...o.slice(1), o[0]!]);
        setPhase("idle");
      }, 1750);
    },
    BEAT - 1400,
    held,
  );

  return (
    <Stage held={held}>
      <div className="relative h-[300px] w-full sm:h-[320px]">
        {order.map((idx, rank) => {
          const out = rank === 0 && phase === "out";
          const hidden = rank >= 3;
          const style = out
            ? { transform: "translate3d(-70px, 60px, 0) rotate(-9deg)", opacity: 0, zIndex: 20 }
            : {
                transform: `translate3d(0, ${-rank * 26}px, 0) scale(${1 - rank * 0.06})`,
                opacity: hidden ? 0 : 1,
                filter: `brightness(${1 - rank * 0.28})`,
                zIndex: 10 - rank,
              };
          return (
            <div key={idx} className="deck-card absolute inset-x-0 bottom-0 h-[230px] origin-top rounded-[18px] bg-[#0b0f19]" style={style}>
              <DeckCard v={LISTED[idx]!} now={now} sold={rank === 0 && phase !== "idle"} />
            </div>
          );
        })}
      </div>
    </Stage>
  );
}

// ------------------------------------------------------ D: the atomic swap ---
function Wallet({ who, before, after, side }: { who: string; before: ReactNode; after: ReactNode; side: "l" | "r" }) {
  return (
    <div className={`absolute top-[36%] w-[34%] rounded-[18px] bg-[#0b0f19] ${side === "l" ? "left-0" : "right-0"}`}>
      <div className="land-pulse glass p-4">
        <div className="label !text-[9.5px]">{who}</div>
        <div className="relative mt-2 h-12">
          <div className="before-swap absolute inset-0">{before}</div>
          <div className="after-swap absolute inset-0">{after}</div>
        </div>
      </div>
    </div>
  );
}

function Swap() {
  const v = LISTED[0]!;
  const ask = v.listing!.ask.amount;
  const fee = (ask * 5n) / 1000n;
  const big = (t: ReactNode, sub: ReactNode) => (
    <>
      <div className="num text-[17px] leading-tight text-paper">{t}</div>
      <div className="mt-0.5 font-mono text-[10px] text-mute">{sub}</div>
    </>
  );
  return (
    <Stage>
      <div className="relative aspect-[5/4] w-full">
        <Wallet
          who="Seller"
          side="l"
          before={big("Position NFT", "locked stream")}
          after={big(<span className="text-stream">+{fmtAmount(ask - fee, 6, 0)}</span>, "ADA, liquid today")}
        />
        <Wallet
          who="Buyer"
          side="r"
          before={big(`${fmtAmount(ask, 6, 0)} ADA`, "ready to buy")}
          after={big(<span className="text-azure">Position NFT</span>, "earns the discount")}
        />
        {/* the one transaction */}
        <div className="tx-capsule absolute left-1/2 top-1/2 w-[30%] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-ink/80 px-3 py-3 text-center backdrop-blur">
          <div className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-azure">1 transaction</div>
          <div className="mt-1 font-mono text-[10px] text-mute">leftur_market · Buy</div>
        </div>
        {/* treasury */}
        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-full border border-stream/25 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-stream">
          Treasury · 0.5% = {fmtAmount(fee, 6, 1)} ADA
        </div>
        {/* moving parts */}
        <div className="swap-nft absolute -translate-x-1/2 -translate-y-1/2">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-paper shadow-[0_10px_30px_-8px_rgba(47,91,255,0.8)]">
            <BrandMark className="h-6 w-6" fg="#10162a" />
          </div>
        </div>
        <div className="swap-ada absolute -translate-x-1/2 -translate-y-1/2">
          <div className="grid h-11 w-11 place-items-center rounded-full bg-cobalt font-mono text-[10px] font-bold tracking-wide text-white shadow-[0_10px_30px_-8px_rgba(47,91,255,0.9)]">
            ADA
          </div>
        </div>
        <div className="swap-fee absolute -translate-x-1/2 -translate-y-1/2">
          <div className="h-3 w-3 rounded-full bg-stream shadow-[0_0_12px_rgba(121,212,192,0.9)]" />
        </div>
      </div>
    </Stage>
  );
}

// ------------------------------------------------------------------ page ---
const OPTIONS: { id: string; name: string; line: string; visual: () => ReactNode }[] = [
  {
    id: "a",
    name: "Tear-off certificate",
    line: "The Position certificate prints row by row, its stamp lands, then it tears away to the next listed stream.",
    visual: () => <TearOff />,
  },
  {
    id: "b",
    name: "Three streams",
    line: "The logo's three streams flow into a Position NFT, whose claimable balance ticks up as they arrive.",
    visual: () => <Streams />,
  },
  {
    id: "c",
    name: "The order book",
    line: "A deck of listed streams. The front one is bought, stamped and dealt away; the next moves up.",
    visual: () => <Deck />,
  },
  {
    id: "d",
    name: "Atomic swap",
    line: "One transaction: the NFT crosses to the buyer, the ADA to the seller, and the fee drops to the treasury.",
    visual: () => <Swap />,
  },
];

export function Heroes() {
  return (
    <div>
      <div className="mx-auto max-w-page px-5 pt-10">
        <div className="label">Hero options · pick one</div>
        <div className="mt-4 flex flex-wrap gap-2">
          {OPTIONS.map((o, k) => (
            <a key={o.id} href={`#hero-${o.id}`} className="rounded-full border border-white/10 px-4 py-1.5 text-sm text-dim hover:text-paper">
              {String.fromCharCode(65 + k)} · {o.name}
            </a>
          ))}
        </div>
        <p className="mt-4 max-w-2xl text-sm text-mute">
          Same copy, same motion language: a slow float with a drifting shadow, a 5.4-second loop, and everything holds
          still while the cursor rests on it.
        </p>
      </div>
      {OPTIONS.map((o, k) => (
        <section key={o.id} id={`hero-${o.id}`} className="relative mt-10 overflow-hidden border-t border-white/[0.06]">
          <div className="mx-auto flex max-w-page flex-wrap items-baseline gap-x-4 gap-y-1 px-5 pt-6">
            <span className="font-mono text-[13px] text-azure">{String.fromCharCode(65 + k)}</span>
            <span className="text-[15px] font-semibold text-paper">{o.name}</span>
            <span className="text-sm text-mute">{o.line}</span>
          </div>
          <div className="grid-bg pointer-events-none absolute inset-0" />
          <div className="relative mx-auto grid max-w-page items-center gap-14 px-5 pb-20 pt-10 lg:grid-cols-[1.05fr_1fr]">
            <HeroCopy />
            {o.visual()}
          </div>
        </section>
      ))}
    </div>
  );
}

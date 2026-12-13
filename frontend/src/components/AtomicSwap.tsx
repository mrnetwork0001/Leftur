import { useState, type ReactNode, type RefObject } from "react";
import { demoStreams } from "../lib/streams";
import { fmtAmount } from "../lib/yield";
import { BrandMark } from "./ui";
import "./hero-motion.css";

// The landing hero: one Leftur trade as a loop. The Position NFT crosses to the
// buyer, the ADA (Cardano mark) to the seller, and 0.5% drops to the treasury,
// all inside one leftur_market Buy transaction. Motion lives in hero-motion.css.

const LISTED = demoStreams.filter((v) => v.listing);

// What the buyer pays with, one per loop when `cycle` is on: ADA, then the USD stablecoins a stream
// can also be priced in. The logos are the ones each issuer registered in Cardano's token registry.
const COINS = [
  { ticker: "ADA", logo: "/logos/cardano.svg" },
  { ticker: "USDM", logo: "/logos/stable/usdm.png" },
  { ticker: "DJED", logo: "/logos/stable/djed.png" },
  { ticker: "iUSD", logo: "/logos/stable/iusd.png" },
  { ticker: "USDA", logo: "/logos/stable/usda.png" },
] as const;

export function Stage({ children, held }: { children: ReactNode; held?: RefObject<boolean> }) {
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

function Wallet({ who, before, after, side }: { who: string; before: ReactNode; after: ReactNode; side: "l" | "r" }) {
  return (
    <div className={`absolute top-[36%] z-10 w-[34%] rounded-[18px] bg-[#0b0f19] ${side === "l" ? "left-0" : "right-0"}`}>
      <div className="land-pulse glass p-3 sm:p-4">
        <div className="label !text-[9.5px]">{who}</div>
        <div className="relative mt-2 h-14 sm:h-12">
          <div className="before-swap absolute inset-0">{before}</div>
          <div className="after-swap absolute inset-0">{after}</div>
        </div>
      </div>
    </div>
  );
}

export function AtomicSwap({ cycle = false }: { cycle?: boolean }) {
  const v = LISTED[0]!;
  // The coin changes as a loop restarts, while it is out of sight. Paused or reduced motion: no new loop, no change.
  const [n, setN] = useState(0);
  const coin = COINS[cycle ? n % COINS.length : 0]!;
  const ask = v.listing!.ask.amount;
  const fee = (ask * 5n) / 1000n;
  const big = (t: ReactNode, sub: ReactNode) => (
    <>
      <div className="num text-[14px] leading-tight text-paper sm:text-[17px]">{t}</div>
      <div className="mt-0.5 font-mono text-[9px] text-mute sm:text-[10px]">{sub}</div>
    </>
  );
  return (
    <Stage>
      <div className="relative aspect-[5/4] w-full">
        <Wallet
          who="Seller"
          side="l"
          before={big("Position NFT", "locked stream")}
          after={big(<span className="text-stream">+{fmtAmount(ask - fee, 6, 0)}</span>, `${coin.ticker}, liquid today`)}
        />
        <Wallet
          who="Buyer"
          side="r"
          before={big(`${fmtAmount(ask, 6, 0)} ${coin.ticker}`, "ready to buy")}
          after={big(<span className="text-azure">Position NFT</span>, "earns the discount")}
        />
        {/* the one transaction */}
        <div className="tx-capsule absolute left-1/2 top-1/2 z-10 w-[27%] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-ink/80 px-2 py-3 text-center backdrop-blur">
          <div className="font-mono text-[8.5px] uppercase tracking-[0.1em] text-azure sm:text-[9.5px] sm:tracking-[0.14em]">1 transaction</div>
          <div className="mt-1 hidden font-mono text-[10px] text-mute sm:block">leftur_market · Buy</div>
        </div>
        {/* treasury */}
        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-stream/25 px-3 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-stream sm:text-[10px] sm:tracking-[0.14em]">
          Treasury · 0.5% = {fmtAmount(fee, 6, 1)} {coin.ticker}
        </div>
        {/* moving parts */}
        <div className="swap-nft absolute -translate-x-1/2 -translate-y-1/2">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-paper shadow-[0_10px_30px_-8px_rgba(47,91,255,0.8)]">
            <BrandMark className="h-6 w-6" fg="#10162a" />
          </div>
        </div>
        <div
          className="swap-ada absolute -translate-x-1/2 -translate-y-1/2"
          onAnimationIteration={cycle ? () => setN((i) => i + 1) : undefined}
        >
          {coin.ticker === "ADA" ? (
            <div className="grid h-12 w-12 place-items-center rounded-full bg-[#0033ad] shadow-[0_10px_30px_-8px_rgba(47,91,255,0.9),inset_0_1px_0_rgba(255,255,255,0.3)]">
              <img src={coin.logo} alt="ADA" className="h-7 w-7" />
            </div>
          ) : (
            <img
              src={coin.logo}
              alt={coin.ticker}
              className="h-12 w-12 rounded-full shadow-[0_10px_30px_-8px_rgba(47,91,255,0.9)]"
            />
          )}
        </div>
        {/* the other coins, loaded ahead so each appears at once */}
        {cycle && (
          <div className="hidden" aria-hidden>
            {COINS.slice(1).map((c) => (
              <img key={c.ticker} src={c.logo} alt="" />
            ))}
          </div>
        )}
        <div className="swap-fee absolute -translate-x-1/2 -translate-y-1/2">
          <div className="h-3 w-3 rounded-full bg-stream shadow-[0_0_12px_rgba(121,212,192,0.9)]" />
        </div>
      </div>
    </Stage>
  );
}


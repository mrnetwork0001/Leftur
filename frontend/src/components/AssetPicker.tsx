import { useState } from "react";
import { Link } from "react-router-dom";
import { config } from "../lib/config";
import { ADA, fmtUnits, type WalletAssets } from "../lib/assets";
import { decimalsOf, tickerOf } from "../lib/streams";
import { knownStablecoins, stablecoinOf, tokenMeta, useTokens } from "../lib/tokens";
import { Pill } from "./ui";

// Choose what a stream locks: ADA, a USD stablecoin, or any other fungible token the connected
// wallet holds, as one row of coin chips. The stablecoins are always listed, so the option is
// visible before a wallet is connected; one the wallet does not hold points to the swap instead
// of being selected (a stream can only lock what the wallet holds).

// Logos: the Cardano mark, and each stablecoin's logo from Cardano's token registry.
const LOGOS: Record<string, string> = {
  ADA: "/logos/cardano.svg",
  USDM: "/logos/stable/usdm.png",
  DJED: "/logos/stable/djed.png",
  iUSD: "/logos/stable/iusd.png",
  USDA: "/logos/stable/usda.png",
};

function CoinMark({ ticker }: { ticker: string }) {
  const src = LOGOS[ticker];
  if (ticker === "ADA")
    return (
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#0033ad]">
        <img src={src} alt="" className="h-3 w-3" />
      </span>
    );
  if (src) return <img src={src} alt="" className="h-5 w-5 shrink-0 rounded-full" />;
  return (
    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white/[0.1] font-mono text-[8.5px] uppercase text-dim">
      {ticker.slice(0, 2)}
    </span>
  );
}

/**
 * A small tag after a token's ticker: "stablecoin" for a known USD stablecoin,
 * "test token" for Preprod's test stablecoin. Nothing for anything else.
 */
export function TokenTag({ unit }: { unit: string }) {
  const s = stablecoinOf(unit);
  if (!s) return null;
  return (
    <span title={s.test ? `${s.ticker}: a test stablecoin Leftur minted on this test network. It is worth nothing.` : `${s.name}: a USD stablecoin`}>
      <Pill tone="neutral">{s.test ? "test token" : "stablecoin"}</Pill>
    </span>
  );
}

function Chip({
  ticker,
  active,
  missing,
  hinted,
  onClick,
  title,
}: {
  ticker: string;
  active: boolean;
  missing?: boolean;
  /** A coin the wallet lacks, clicked: outlined while its hint shows, not selected. */
  hinted?: boolean;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      title={title}
      onClick={onClick}
      className={`inline-flex max-w-full items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-3.5 text-sm transition ${
        active
          ? "border-cobalt/70 bg-cobalt/[0.14] text-paper shadow-[0_0_0_3px_rgba(47,91,255,0.12)]"
          : hinted
            ? "border-dashed border-azure/60 text-dim"
            : missing
              ? "border-dashed border-white/12 text-mute hover:border-white/25 hover:text-dim"
            : "border-white/10 bg-white/[0.03] text-dim hover:border-white/25 hover:text-paper"
      }`}
    >
      <span className={missing && !hinted ? "opacity-55" : ""}>
        <CoinMark ticker={ticker} />
      </span>
      <span className="truncate font-medium">{ticker}</span>
    </button>
  );
}

export function AssetPicker({
  value,
  onChange,
  assets,
  connected,
}: {
  value: string;
  onChange: (unit: string) => void;
  assets: WalletAssets;
  connected: boolean;
}) {
  useTokens();
  // A stablecoin the wallet does not hold, clicked: shown as the hint, never selected.
  const [missingPick, setMissingPick] = useState<string | null>(null);
  const held = new Map(assets.tokens.map((t) => [t.unit, t.quantity]));
  const stable = knownStablecoins();
  const stableUnits = new Set(stable.map((s) => s.unit));
  const others = assets.tokens.filter((t) => !stableUnits.has(t.unit));
  const choose = (unit: string) => {
    setMissingPick(null);
    onChange(unit);
  };

  const shown = missingPick ?? value;
  const meta = tokenMeta(shown);
  const balance =
    shown === ADA
      ? assets.lovelace === null
        ? null
        : `${fmtUnits(assets.lovelace - (assets.lovelace % 10_000n), 6)} ADA`
      : held.has(shown)
        ? `${fmtUnits(held.get(shown)!, decimalsOf(shown))} ${tickerOf(shown)}`
        : null;
  const kind = shown === ADA ? "Cardano's native coin" : meta.test ? "test stablecoin, worth nothing" : stablecoinOf(shown) ? `${meta.name}, a USD stablecoin` : meta.name;
  const canSwap = config.network === "mainnet" && !meta.test;

  return (
    <div>
      <span className="label">Asset</span>
      <div role="radiogroup" aria-label="Asset" className="mt-2 flex flex-wrap gap-2">
        <Chip ticker="ADA" active={value === ADA} onClick={() => choose(ADA)} />
        {stable.map((s) =>
          held.has(s.unit) ? (
            <Chip key={s.unit} ticker={s.ticker} active={value === s.unit} onClick={() => choose(s.unit)} />
          ) : (
            <Chip
              key={s.unit}
              ticker={s.ticker}
              active={false}
              missing
              hinted={missingPick === s.unit}
              title={`No ${s.ticker} in this wallet`}
              onClick={() => setMissingPick(s.unit)}
            />
          ),
        )}
        {others.map((t) => (
          <Chip key={t.unit} ticker={tickerOf(t.unit)} active={value === t.unit} title={tokenMeta(t.unit).name} onClick={() => choose(t.unit)} />
        ))}
      </div>
      <div className="mt-2 min-h-[20px] text-xs text-mute">
        {missingPick ? (
          <>
            {connected ? `No ${meta.ticker} in this wallet.` : `Connect a wallet that holds ${meta.ticker}.`}{" "}
            {canSwap && (
              <Link to={`/swap?to=${meta.ticker}`} className="text-azure hover:text-paper">
                Swap ADA for {meta.ticker} →
              </Link>
            )}
          </>
        ) : !connected ? (
          "Connect a wallet to lock a stablecoin or another token it holds."
        ) : assets.loading && shown !== ADA ? (
          "Reading the wallet…"
        ) : (
          <>
            <span className="text-dim">{kind}</span>
            {balance && <span> · this wallet holds <span className="num text-dim">{balance}</span></span>}
          </>
        )}
      </div>
    </div>
  );
}

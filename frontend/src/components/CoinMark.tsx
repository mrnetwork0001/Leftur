// A coin's logo, round: the Cardano mark for ADA, each USD stablecoin's logo as its issuer
// registered it in Cardano's token registry (files in public/logos/stable), and the first two
// letters of the ticker for anything else.

const LOGOS: Record<string, string> = {
  ADA: "/logos/cardano.svg",
  USDM: "/logos/stable/usdm.png",
  DJED: "/logos/stable/djed.png",
  iUSD: "/logos/stable/iusd.png",
  USDA: "/logos/stable/usda.png",
};

/** The logo file for a ticker the app ships one for (ADA and the USD stablecoins), else undefined. */
export const coinLogo = (ticker: string): string | undefined => LOGOS[ticker];

export function CoinMark({ ticker, size = 20 }: { ticker: string; size?: number }) {
  const src = LOGOS[ticker];
  const box = { width: size, height: size };
  if (ticker === "ADA")
    return (
      <span className="grid shrink-0 place-items-center rounded-full bg-[#0033ad]" style={box}>
        <img src={src} alt="" style={{ width: size * 0.6, height: size * 0.6 }} />
      </span>
    );
  if (src) return <img src={src} alt="" className="shrink-0 rounded-full" style={box} />;
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-white/[0.1] font-mono uppercase text-dim"
      style={{ ...box, fontSize: Math.max(8, size * 0.42) }}
    >
      {ticker.slice(0, 2)}
    </span>
  );
}

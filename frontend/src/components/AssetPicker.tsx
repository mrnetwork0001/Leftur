import { ADA, fmtUnits, type WalletAssets } from "../lib/assets";
import { decimalsOf, tickerOf } from "../lib/streams";
import { stablecoinOf, tokenMeta, useTokens } from "../lib/tokens";
import { Pill } from "./ui";

// Choose what a stream locks: ADA, or a fungible token the connected wallet holds.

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

function Option({
  active,
  ticker,
  unit,
  sub,
  balance,
  onClick,
}: {
  active: boolean;
  ticker: string;
  unit?: string;
  sub: string;
  balance: string | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={`flex min-w-0 items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
        active
          ? "border-cobalt/70 bg-cobalt/[0.10]"
          : "border-white/10 bg-white/[0.02] hover:border-white/25 hover:bg-white/[0.05]"
      }`}
    >
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-paper">{ticker}</span>
          {unit && <TokenTag unit={unit} />}
        </span>
        <span className="block truncate font-mono text-[11px] text-mute">{sub}</span>
      </span>
      {balance !== null && <span className="num shrink-0 text-[13px] text-dim">{balance}</span>}
    </button>
  );
}

/** The token's name when it differs from its ticker, then the start and end of its policy id. */
function subLine(unit: string) {
  const m = tokenMeta(unit);
  const policy = `${unit.slice(0, 8)}…${unit.slice(50, 56)}`;
  return m.name && m.name !== m.ticker ? `${m.name} · ${policy}` : policy;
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
  return (
    <div>
      <span className="label">Asset</span>
      <div
        role="radiogroup"
        aria-label="Asset"
        className="mt-2 grid max-h-[232px] gap-2 overflow-y-auto sm:grid-cols-2"
      >
        <Option
          active={value === ADA}
          ticker="ADA"
          sub="Cardano native coin"
          balance={assets.lovelace === null ? null : fmtUnits(assets.lovelace - (assets.lovelace % 10_000n), 6)}
          onClick={() => onChange(ADA)}
        />
        {assets.tokens.map((t) => (
          <Option
            key={t.unit}
            active={value === t.unit}
            ticker={tickerOf(t.unit)}
            unit={t.unit}
            sub={subLine(t.unit)}
            balance={fmtUnits(t.quantity, decimalsOf(t.unit))}
            onClick={() => onChange(t.unit)}
          />
        ))}
      </div>
      {assets.tokens.length === 0 && (
        <span className="mt-1.5 block text-xs text-mute">
          {!connected
            ? "Connect a wallet to pick one of its tokens."
            : assets.loading
              ? "Reading the wallet…"
              : "Tokens held by this wallet appear here."}
        </span>
      )}
      {assets.tokens.length > 0 && (
        <span className="mt-1.5 block text-xs text-mute">
          Token amounts use each token's registered decimals. A token without registry metadata shows whole on-chain
          units.
        </span>
      )}
    </div>
  );
}

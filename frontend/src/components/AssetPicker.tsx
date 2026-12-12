import { ADA, fmtUnits, type WalletAssets } from "../lib/assets";
import { decimalsOf, tickerOf } from "../lib/streams";

// Choose what a stream locks: ADA, or a fungible token the connected wallet holds.

function Option({
  active,
  ticker,
  sub,
  balance,
  onClick,
}: {
  active: boolean;
  ticker: string;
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
        <span className="block truncate text-sm font-medium text-paper">{ticker}</span>
        <span className="block truncate font-mono text-[11px] text-mute">{sub}</span>
      </span>
      {balance !== null && <span className="num shrink-0 text-[13px] text-dim">{balance}</span>}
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
            sub={`${t.unit.slice(0, 8)}…${t.unit.slice(50, 56)}`}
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
          Token amounts are whole units as recorded on chain (no decimals applied).
        </span>
      )}
    </div>
  );
}

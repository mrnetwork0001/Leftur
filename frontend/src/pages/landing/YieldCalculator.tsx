import { useMemo, useState } from "react";
import { Glass } from "../../components/ui";
import { fmtPct, quote, YEAR_MS } from "../../lib/yield";

const TRADE_FEE = 0.005;

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  display,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  display: string;
}) {
  return (
    <label className="block">
      <div className="mb-3 flex items-baseline justify-between">
        <span className="label">{label}</span>
        <span className="num text-[15px] text-paper">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
      />
    </label>
  );
}

const ada = (n: number) => `${Math.round(n).toLocaleString("en-US")} ADA`;

/** Same pricing maths as the exchange: the rate that discounts the unlock schedule back to the price paid. */
export function YieldCalculator() {
  const [size, setSize] = useState(10_000);
  const [months, setMonths] = useState(12);
  const [discount, setDiscount] = useState(6);

  const r = useMemo(() => {
    const stream = { total: BigInt(size), locked: BigInt(size), start: 0, end: (months / 12) * YEAR_MS };
    const price = size * (1 - discount / 100);
    const q = quote(stream, price, 0);
    const fee = price * TRADE_FEE;
    return { price, apy: q.apy, fee, sellerGets: price - fee, profit: size - price };
  }, [size, months, discount]);

  return (
    <Glass lit className="grid overflow-hidden md:grid-cols-[1.15fr_1fr]">
      <div className="space-y-8 p-7 sm:p-9">
        <Slider label="Stream remaining" value={size} min={1_000} max={250_000} step={1_000} onChange={setSize} display={ada(size)} />
        <Slider
          label="Time until fully vested"
          value={months}
          min={1}
          max={36}
          step={1}
          onChange={setMonths}
          display={`${months} month${months === 1 ? "" : "s"}`}
        />
        <Slider label="Discount to face value" value={discount} min={1} max={30} step={0.5} onChange={setDiscount} display={`${discount}%`} />
        <p className="text-xs leading-relaxed text-mute">
          A stream that starts unlocking now and pays out linearly. The APY is the continuously compounded rate that
          discounts the unlock schedule back to the price paid, expressed as an annual yield.
        </p>
      </div>
      <div className="flex flex-col justify-between border-t border-white/[0.06] bg-ink/40 p-7 sm:p-9 md:border-l md:border-t-0">
        <div>
          <div className="label">Buyer's implied APY</div>
          <div className="num mt-3 text-[56px] leading-none text-azure">{fmtPct(r.apy)}</div>
          <div className="mt-3 text-sm text-dim">Fixed when you buy. Nothing to liquidate, no slippage.</div>
        </div>
        <dl className="mt-10 space-y-3 text-sm">
          {[
            ["Buyer pays today", ada(r.price)],
            ["Buyer receives as it vests", ada(size)],
            ["Buyer's profit", ada(r.profit)],
            ["Seller receives today", ada(r.sellerGets)],
            ["Protocol fee, 0.5%", ada(r.fee)],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5 last:border-0">
              <dt className="text-dim">{k}</dt>
              <dd className="num text-paper">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Glass>
  );
}

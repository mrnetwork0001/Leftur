import { useMemo, useState } from "react";
import { Card } from "../../components/ui";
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
      <div className="mb-2 flex items-baseline justify-between text-sm">
        <span className="text-muted">{label}</span>
        <span className="num font-medium text-fg">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#7cf5c4]"
      />
    </label>
  );
}

const ada = (n: number) => `${Math.round(n).toLocaleString("en-US")} ADA`;

export function YieldCalculator() {
  const [size, setSize] = useState(10_000);
  const [months, setMonths] = useState(12);
  const [discount, setDiscount] = useState(6);

  const r = useMemo(() => {
    const now = 0;
    const stream = { total: BigInt(size), locked: BigInt(size), start: now, end: now + (months / 12) * YEAR_MS };
    const price = size * (1 - discount / 100);
    const q = quote(stream, price, now);
    const fee = price * TRADE_FEE;
    return { price, apy: q.apy, fee, sellerGets: price - fee, profit: size - price };
  }, [size, months, discount]);

  return (
    <Card className="grid gap-0 overflow-hidden md:grid-cols-[1.1fr_1fr]">
      <div className="space-y-7 p-7">
        <Slider
          label="Stream remaining"
          value={size}
          min={1_000}
          max={250_000}
          step={1_000}
          onChange={setSize}
          display={ada(size)}
        />
        <Slider
          label="Time until fully vested"
          value={months}
          min={1}
          max={36}
          step={1}
          onChange={setMonths}
          display={`${months} month${months === 1 ? "" : "s"}`}
        />
        <Slider
          label="Discount to face value"
          value={discount}
          min={1}
          max={30}
          step={0.5}
          onChange={setDiscount}
          display={`${discount}%`}
        />
        <p className="text-xs leading-relaxed text-faint">
          Assumes a stream that starts unlocking now and pays out linearly. Same calculation as the marketplace:
          the APY is the rate that discounts the unlock schedule back to the price paid.
        </p>
      </div>
      <div className="flex flex-col justify-between border-t border-line bg-raised p-7 md:border-l md:border-t-0">
        <div>
          <div className="text-xs uppercase tracking-wider text-faint">Buyer's implied APY</div>
          <div className="num mt-2 text-5xl font-semibold text-mint">{fmtPct(r.apy)}</div>
          <div className="mt-1 text-sm text-muted">fixed when you buy, nothing to liquidate</div>
        </div>
        <dl className="mt-8 space-y-3 text-sm">
          {[
            ["Buyer pays today", ada(r.price)],
            ["Buyer receives over time", ada(size)],
            ["Buyer's profit", ada(r.profit)],
            ["Seller receives instantly", ada(r.sellerGets)],
            ["Protocol fee (0.5%)", ada(r.fee)],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 border-b border-line/70 pb-2 last:border-0">
              <dt className="text-muted">{k}</dt>
              <dd className="num font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}

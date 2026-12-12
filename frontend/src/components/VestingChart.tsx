import { useEffect, useId, useRef, useState } from "react";
import { useNow } from "../lib/streams";
import type { StreamState } from "../lib/yield";

// The unlock schedule of a stream as a chart: amount on the y axis, time on
// the x axis, the vested part drawn solid up to a live "now" marker, the rest
// dashed. Hover or drag to read the vested amount at any moment.

const MONO = "JetBrains Mono, ui-monospace, monospace";
const DAY = 86_400_000;

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  // The first render uses 600; the svg carries max-w-full so a narrower column is not stretched by it.
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function compact(n: number): string {
  if (n >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${+(n / 1e3).toFixed(1)}k`;
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : n >= 1 ? 1 : 3 });
}

const time = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
const monthYear = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { month: "short", year: "2-digit" });

export function VestingChart({
  s,
  height = 220,
  decimals = 6,
  ticker,
}: {
  s: StreamState;
  /** Kept for callers that pass a clock; the chart runs its own. */
  now?: number;
  height?: number;
  decimals?: number;
  ticker?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [ref, W] = useWidth<HTMLDivElement>();
  const now = useNow(1000);
  const [hover, setHover] = useState<number | null>(null);

  const H = height;
  const pad = { l: 46, r: 14, t: 16, b: 30 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const span = Math.max(1, s.end - s.start);
  const total = Number(s.total) / 10 ** decimals;
  const shareAt = (t: number) => Math.min(1, Math.max(0, (t - s.start) / span));
  const x = (t: number) => pad.l + shareAt(t) * iw;
  const y = (share: number) => pad.t + (1 - share) * ih;

  const nowShare = shareAt(now);
  const claimedShare = s.total > 0n ? Number(((s.total - s.locked) * 10_000n) / s.total) / 10_000 : 0;
  const nx = x(now);
  const running = now > s.start && now < s.end;

  const tick = span < 2 * DAY ? time : span < 120 * DAY ? date : monthYear;
  const xTicks = (W < 420 ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((f) => s.start + f * span);
  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  const hoverT = hover === null ? null : s.start + Math.min(1, Math.max(0, (hover - pad.l) / iw)) * span;
  const hs = hoverT === null ? 0 : shareAt(hoverT);
  const amount = (share: number) =>
    `${(total * share).toLocaleString("en-US", { maximumFractionDigits: Math.min(decimals, total >= 1000 ? 2 : 4) })}${ticker ? ` ${ticker}` : ""}`;

  return (
    <div ref={ref} className="relative select-none">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        className="block max-w-full touch-none"
        role="img"
        aria-label="Vesting schedule"
        onPointerMove={(e) => setHover(e.clientX - e.currentTarget.getBoundingClientRect().left)}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={`${uid}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2f5bff" stopOpacity=".42" />
            <stop offset="1" stopColor="#2f5bff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${uid}-line`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8ea9ff" />
            <stop offset="1" stopColor="#79d4c0" />
          </linearGradient>
          <clipPath id={`${uid}-plot`}>
            <rect x={pad.l} y={pad.t - 6} width={iw} height={ih + 6} />
          </clipPath>
        </defs>

        {/* Grid and axes. */}
        {yTicks.map((g) => (
          <g key={g}>
            <line x1={pad.l} x2={W - pad.r} y1={y(g)} y2={y(g)} stroke="#fff" strokeOpacity={g === 0 ? 0.14 : 0.05} />
            <text x={pad.l - 8} y={y(g) + 3.5} textAnchor="end" fontSize="10" fill="#767d8d" fontFamily={MONO}>
              {compact(total * g)}
            </text>
          </g>
        ))}
        {xTicks.map((t, i) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={pad.t} y2={y(0) + 4} stroke="#fff" strokeOpacity={0.05} />
            <text
              x={x(t)}
              y={H - 9}
              textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
              fontSize="10"
              fill="#767d8d"
              fontFamily={MONO}
            >
              {tick(t)}
            </text>
          </g>
        ))}

        <g clipPath={`url(#${uid}-plot)`}>
          {/* What is still to come, dashed; what has vested, solid and filled. */}
          <line x1={x(s.start)} y1={y(0)} x2={x(s.end)} y2={y(1)} stroke="#8ea9ff" strokeOpacity=".4" strokeWidth="1.5" strokeDasharray="3 6" strokeLinecap="round" />
          {nowShare > 0 && (
            <>
              <path d={`M${x(s.start)},${y(0)} L${nx},${y(nowShare)} L${nx},${y(0)} Z`} fill={`url(#${uid}-fill)`} />
              <line
                x1={x(s.start)}
                y1={y(0)}
                x2={nx}
                y2={y(nowShare)}
                stroke={`url(#${uid}-line)`}
                strokeWidth="2.5"
                strokeLinecap="round"
                style={{ filter: "drop-shadow(0 0 6px rgb(142 169 255 / 0.55))" }}
              />
            </>
          )}
          {/* Claimed so far: the level already paid out. */}
          {claimedShare > 0 && (
            <>
              <rect x={pad.l} y={y(claimedShare)} width={Math.max(0, nx - pad.l)} height={y(0) - y(claimedShare)} fill="#79d4c0" fillOpacity=".07" />
              <line x1={pad.l} x2={W - pad.r} y1={y(claimedShare)} y2={y(claimedShare)} stroke="#79d4c0" strokeOpacity=".6" strokeDasharray="2 4" />
            </>
          )}
        </g>
        {claimedShare > 0 && (
          <text x={W - pad.r} y={y(claimedShare) - 6} textAnchor="end" fontSize="10" fill="#79d4c0" fontFamily={MONO}>
            claimed {(claimedShare * 100).toFixed(0)}%
          </text>
        )}

        {/* Now. */}
        {running && (
          <g>
            <line x1={nx} x2={nx} y1={pad.t} y2={y(0)} stroke="#79d4c0" strokeOpacity=".35" strokeDasharray="2 3" />
            <circle cx={nx} cy={y(nowShare)} r="6" fill="#79d4c0" className="animate-ping" style={{ transformBox: "fill-box", transformOrigin: "center" }} opacity=".5" />
            <circle cx={nx} cy={y(nowShare)} r="4.5" fill="#79d4c0" stroke="#07090f" strokeWidth="2" />
            {hover === null && (
              <text
                x={nx > W - 130 ? nx - 9 : nx + 9}
                y={Math.max(pad.t + 10, y(nowShare) - 10)}
                textAnchor={nx > W - 130 ? "end" : "start"}
                fontSize="10"
                fill="#eceae4"
                fontFamily={MONO}
              >
                now · {(nowShare * 100).toFixed(1)}%
              </text>
            )}
          </g>
        )}

        {/* Reading under the pointer. */}
        {hoverT !== null && (
          <g pointerEvents="none">
            <line x1={x(hoverT)} x2={x(hoverT)} y1={pad.t} y2={y(0)} stroke="#fff" strokeOpacity=".3" />
            <circle cx={x(hoverT)} cy={y(hs)} r="4" fill="#07090f" stroke="#8ea9ff" strokeWidth="2" />
          </g>
        )}
      </svg>

      {hoverT !== null && (
        <div
          className="pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-lg border border-white/10 bg-ink/95 px-3 py-2 shadow-[0_12px_30px_-10px_rgba(0,0,0,0.9)] backdrop-blur"
          style={x(hoverT) > W / 2 ? { right: W - x(hoverT) + 10 } : { left: x(hoverT) + 10 }}
        >
          <div className="font-mono text-[9.5px] tracking-wide text-mute">
            {date(hoverT)} {new Date(hoverT).getFullYear()} · {time(hoverT)}
          </div>
          <div className="num mt-0.5 text-[13px] text-paper">{amount(hs)}</div>
          <div className="font-mono text-[9.5px] tracking-wide text-azure">
            {(hs * 100).toFixed(1)}% {hoverT > now ? "will have vested" : "vested"}
          </div>
        </div>
      )}
    </div>
  );
}

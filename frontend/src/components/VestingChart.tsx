import type { StreamState } from "../lib/yield";

// The unlock line of a stream, with the claimed amount and "now" marked.
// x is time from start to end, y is the share of the total that has vested.

export function VestingChart({ s, now, height = 180 }: { s: StreamState; now: number; height?: number }) {
  const W = 600;
  const H = height;
  const pad = { l: 8, r: 8, t: 14, b: 26 };
  const span = s.end - s.start;
  const x = (t: number) => pad.l + ((Math.min(Math.max(t, s.start), s.end) - s.start) / span) * (W - pad.l - pad.r);
  const y = (share: number) => pad.t + (1 - share) * (H - pad.t - pad.b);
  const nowShare = Math.min(1, Math.max(0, (now - s.start) / span));
  const claimedShare = s.total > 0n ? Number(((s.total - s.locked) * 10_000n) / s.total) / 10_000 : 0;
  const nx = x(now);
  const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Vesting schedule">
      <defs>
        <linearGradient id="vc-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2f5bff" stopOpacity=".35" />
          <stop offset="1" stopColor="#2f5bff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.25, 0.5, 0.75, 1].map((g) => (
        <line key={g} x1={pad.l} x2={W - pad.r} y1={y(g)} y2={y(g)} stroke="#fff" strokeOpacity=".05" />
      ))}
      {/* Full schedule, dashed; vested part filled. */}
      <line x1={x(s.start)} y1={y(0)} x2={x(s.end)} y2={y(1)} stroke="#8ea9ff" strokeOpacity=".35" strokeDasharray="4 5" />
      <path d={`M${x(s.start)},${y(0)} L${nx},${y(nowShare)} L${nx},${y(0)} Z`} fill="url(#vc-fill)" />
      <line x1={x(s.start)} y1={y(0)} x2={nx} y2={y(nowShare)} stroke="#8ea9ff" strokeWidth="2" />
      {/* Claimed level. */}
      {claimedShare > 0 && (
        <g>
          <line x1={pad.l} x2={W - pad.r} y1={y(claimedShare)} y2={y(claimedShare)} stroke="#79d4c0" strokeOpacity=".5" strokeDasharray="2 4" />
          <text x={W - pad.r} y={y(claimedShare) - 5} textAnchor="end" fontSize="10" fill="#79d4c0" fontFamily="JetBrains Mono">
            claimed {(claimedShare * 100).toFixed(0)}%
          </text>
        </g>
      )}
      {/* Now. */}
      {now > s.start && now < s.end && (
        <g>
          <line x1={nx} x2={nx} y1={pad.t} y2={y(0)} stroke="#fff" strokeOpacity=".25" />
          <circle cx={nx} cy={y(nowShare)} r="4.5" fill="#2f5bff" stroke="#fff" strokeWidth="1.5" />
          <text x={nx + 8} y={pad.t + 10} fontSize="10" fill="#eceae4" fontFamily="JetBrains Mono">
            now · {(nowShare * 100).toFixed(1)}%
          </text>
        </g>
      )}
      <text x={pad.l} y={H - 8} fontSize="10" fill="#767d8d" fontFamily="JetBrains Mono">
        {fmt(s.start)}
      </text>
      <text x={W - pad.r} y={H - 8} textAnchor="end" fontSize="10" fill="#767d8d" fontFamily="JetBrains Mono">
        {fmt(s.end)}
      </text>
    </svg>
  );
}

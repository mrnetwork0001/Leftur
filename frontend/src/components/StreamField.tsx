import { useEffect, useRef } from "react";

// The page background: a field of slow currents crossing the screen, each
// carrying a few bright drops from left to right, the way value moves through
// a vesting stream. The currents part around the pointer like water around a
// stone. Drawn on one fixed canvas behind everything; static when the reader
// asks for reduced motion, paused when the tab is hidden.

type Current = {
  y: number; // resting height, 0..1 of the viewport
  amp: number;
  k: number;
  phase: number;
  drift: number;
  drops: { x: number; v: number; len: number; teal: boolean }[];
};

const STEP = 22;

function seedCurrents(count: number): Current[] {
  // A small fixed-seed generator so the field looks the same on every load.
  let s = 20261213;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  return Array.from({ length: count }, (_, i) => ({
    y: (i + 0.5 + (rnd() - 0.5) * 0.6) / count,
    amp: 14 + rnd() * 26,
    k: 0.0016 + rnd() * 0.0022,
    phase: rnd() * Math.PI * 2,
    drift: (0.00006 + rnd() * 0.00012) * (rnd() > 0.5 ? 1 : -1),
    drops: Array.from({ length: 1 + Math.floor(rnd() * 2.4) }, () => ({
      x: rnd(),
      v: 0.000018 + rnd() * 0.00003,
      len: 70 + rnd() * 130,
      teal: rnd() > 0.55,
    })),
  }));
}

export function StreamField() {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = window.matchMedia("(pointer: fine)").matches;
    let w = 0;
    let h = 0;
    let currents: Current[] = [];
    const pointer = { x: -9999, y: -9999, tx: -9999, ty: -9999 };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      currents = seedCurrents(w < 700 ? 7 : 13);
    };

    // Height of a current at x: two slow waves, pushed aside near the pointer.
    const yAt = (c: Current, x: number, t: number) => {
      let y =
        c.y * h +
        c.amp * Math.sin(x * c.k + c.phase + t * c.drift * 6) +
        c.amp * 0.45 * Math.sin(x * c.k * 2.7 - c.phase * 1.7 - t * c.drift * 9);
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const d2 = dx * dx + dy * dy;
      // Smooth through the pointer itself, so a current crossing it never kinks.
      if (d2 < 90_000) y += dy * 0.55 * Math.exp(-d2 / 14_000);
      return y;
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      pointer.x += (pointer.tx - pointer.x) * 0.08;
      pointer.y += (pointer.ty - pointer.y) * 0.08;

      for (const c of currents) {
        // The current itself: barely there, a little brighter near the pointer.
        ctx.beginPath();
        for (let x = -STEP; x <= w + STEP; x += STEP) {
          const y = yAt(c, x, t);
          if (x === -STEP) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = "rgba(142,169,255,0.055)";
        ctx.lineWidth = 1;
        ctx.stroke();

        // Drops: a short bright tail that fades behind a glowing head.
        for (const d of c.drops) {
          const head = ((d.x + t * d.v) % 1.25) * (w + d.len) - d.len * 0.1;
          const rgb = d.teal ? "121,212,192" : "142,169,255";
          const n = Math.ceil(d.len / 10);
          for (let i = 0; i < n; i++) {
            const x0 = head - (i + 1) * 10;
            const x1 = head - i * 10;
            if (x1 < 0 || x0 > w) continue;
            ctx.beginPath();
            ctx.moveTo(x0, yAt(c, x0, t));
            ctx.lineTo(x1, yAt(c, x1, t));
            ctx.strokeStyle = `rgba(${rgb},${0.42 * (1 - i / n) ** 2})`;
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
          if (head > 0 && head < w) {
            const hy = yAt(c, head, t);
            const glow = ctx.createRadialGradient(head, hy, 0, head, hy, 9);
            glow.addColorStop(0, `rgba(${rgb},0.55)`);
            glow.addColorStop(1, `rgba(${rgb},0)`);
            ctx.fillStyle = glow;
            ctx.fillRect(head - 9, hy - 9, 18, 18);
          }
        }
      }
    };

    let raf = 0;
    const loop = (t: number) => {
      draw(t);
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      if (still) draw(40_000);
      else if (!document.hidden) raf = requestAnimationFrame(loop);
    };
    const onMove = (e: PointerEvent) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
    };
    const onLeave = () => {
      pointer.tx = pointer.ty = -9999;
    };
    const onResize = () => {
      resize();
      start();
    };

    resize();
    start();
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", start);
    if (fine && !still) {
      window.addEventListener("pointermove", onMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", start);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return <canvas ref={ref} aria-hidden className="stream-field pointer-events-none fixed inset-0 -z-10 h-full w-full" />;
}

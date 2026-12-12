import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

// Scroll motion for the landing page.
//
// `useReveal(root)` adds `js-reveal` to <html> (only when IntersectionObserver
// exists and the visitor allows motion) and gives every `[data-rv]` element
// inside `root` the class `.in` once, when it first scrolls into view. The CSS
// in index.css hides those elements only under `.js-reveal`, so with no JS or
// with reduced motion everything is visible and still. Children of
// every `[data-rv]` (but heads) get `--i` (their index) for staggered delays.
// It also feeds the cursor position to `.glass` cards for their spotlight.

export const motionOK = () =>
  typeof window !== "undefined" &&
  "IntersectionObserver" in window &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useReveal(root: RefObject<HTMLElement | null>) {
  // Layout effect: hide before the first paint, so nothing flashes in and out.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !motionOK()) return;
    const html = document.documentElement;
    html.classList.add("js-reveal");

    const targets = el.querySelectorAll<HTMLElement>("[data-rv]");
    for (const t of targets) {
      if (t.dataset.rv !== "head") [...t.children].forEach((c, i) => (c as HTMLElement).style.setProperty("--i", String(i)));
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    targets.forEach((t) => io.observe(t));

    // Spotlight: the hovered card follows the cursor.
    const move = (ev: PointerEvent) => {
      const card = (ev.target as HTMLElement).closest?.<HTMLElement>(".glass");
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${ev.clientX - r.left}px`);
      card.style.setProperty("--my", `${ev.clientY - r.top}px`);
    };
    el.addEventListener("pointermove", move, { passive: true });

    return () => {
      io.disconnect();
      el.removeEventListener("pointermove", move);
      html.classList.remove("js-reveal");
    };
  }, [root]);
}

/** True once the element has been on screen (and immediately when motion is off). */
export function useInView<T extends HTMLElement>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!motionOK()) return setSeen(true);
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, seen];
}

/**
 * A figure that counts up from zero the first time it is seen. Keeps the
 * text's prefix, suffix and decimals ("0.50%", "37,500 ADA / yr", "10%").
 * Anything without a number is shown as is.
 */
export function CountUp({ value, ms = 1400 }: { value: string; ms?: number }) {
  const m = value.match(/^([^\d]*)([\d,]*\.?\d+)(.*)$/);
  const digits = m?.[2] ?? "";
  const [ref, seen] = useInView<HTMLSpanElement>();
  const [shown, setShown] = useState(() => (m && motionOK() ? format(0, digits) : digits));
  useEffect(() => {
    if (!m) return;
    if (!seen || !motionOK()) {
      if (!motionOK()) setShown(digits);
      return;
    }
    const target = Number(digits.replace(/,/g, ""));
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setShown(k < 1 ? format(target * (1 - Math.pow(1 - k, 4)), digits) : digits);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, value]);
  if (!m) return <>{value}</>;
  return (
    <span ref={ref}>
      {m[1]}
      {shown}
      {m[3]}
    </span>
  );
}

/** Format `n` like the template ("37,500" → grouped, "0.50" → two decimals). */
function format(n: number, template: string) {
  const decimals = template.includes(".") ? template.split(".")[1]!.length : 0;
  const s = n.toFixed(decimals);
  if (!template.includes(",")) return s;
  const [int, dec] = s.split(".");
  return Number(int).toLocaleString("en-US") + (dec ? `.${dec}` : "");
}

/** A hairline under the header that fills as the page scrolls: the page "vests". */
export function ScrollVest() {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const p = max > 0 ? Math.min(1, window.scrollY / max) : 0;
      bar.current?.style.setProperty("--p", String(p));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);
  return <div ref={bar} aria-hidden className="scroll-vest" />;
}

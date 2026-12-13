import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { config } from "../lib/config";
import { cx } from "./ui";

// The guided tour of the app. It dims the page, frames one section at a time,
// explains it, and moves between pages by itself. It offers itself once to a
// first-time visitor who opens the exchange, and the header button (or the
// phone's More sheet) replays it.

const SEEN_KEY = "leftur.tour.seen";
// The pages the landing buttons open. A first visit to any of them offers the tour.
const FRONT_DOORS = new Set(["/exchange", "/create", "/verify"]);
const START_EVENT = "leftur:tour:start";
const PHONE_QUERY = "(max-width: 767px)";

/** Start (or restart) the tour from anywhere in the app. */
export function startTour() {
  window.dispatchEvent(new Event(START_EVENT));
}

type Step = {
  id: string;
  /** Route the step lives on. Omitted: stay where we are. */
  path?: string;
  /** CSS selector of the section to frame. Omitted: a centred card. */
  target?: string;
  /** Skipped when its section is not on the page. */
  optional?: boolean;
  title: string;
  body: ReactNode;
};

const welcome = (): Step => ({
  id: "welcome",
  title: "Welcome to Leftur",
  body: config.testnet
    ? "A short tour of the app, about a minute. You are on Preprod, so everything here uses test ADA from the faucet."
    : "A short tour of the app, about a minute. You are on Mainnet, so transactions you sign here use real ADA.",
});

const LISTINGS: Step = {
  id: "listings",
  path: "/exchange",
  target: '[data-tour="listings"]',
  title: "Streams for sale",
  body: "Each row is a Position NFT and the vault it controls. The ask is below what is still to unlock, and that gap is the buyer's yield, fixed when they buy. Buy takes one transaction: the NFT comes to you, the seller is paid, and the fee goes to the treasury.",
};
const CREATE: Step = {
  id: "create",
  path: "/create",
  target: '[data-tour="create-terms"]',
  title: "Create a stream",
  body: "Lock ADA or a native token in a linear vault and mint the 1-of-1 Position NFT that controls it. Whoever holds the NFT claims the unlocks. Send it to a contributor, or keep it and sell it later.",
};
const PORTFOLIO: Step = {
  id: "portfolio",
  path: "/portfolio",
  target: '[data-tour="portfolio"]',
  title: "My streams",
  body: "The Position NFTs in your wallet and what each one can claim right now, to the second. From here you claim, split a stream in two, list it for sale, cancel a listing, or accept an offer.",
};
const PROOF: Step = {
  id: "proof",
  path: "/verify",
  target: '[data-tour="proof"]',
  title: "Proof on chain",
  body: "Every step of the lifecycle, run on this network, with a Cardanoscan link for each transaction. Below are the deployed script addresses and policy IDs, and live checks against the chain.",
};
const PROVIDER: Step = {
  id: "provider",
  path: "/verify",
  target: '[data-tour="provider"]',
  optional: true,
  title: "Chain provider",
  body: "The app reads the chain through Leftur's shared key by default. You can use your own free Blockfrost or Koios key instead. It stays in this browser.",
};

const deskSteps = (): Step[] => [
  welcome(),
  {
    id: "network",
    path: "/exchange",
    target: '[data-tour="network"]',
    title: "Network",
    body: "Switch between Preprod and Mainnet here. Amber is Preprod, with test ADA. Green is Mainnet, with real ADA. Each network has its own contracts and wallet.",
  },
  {
    id: "wallet",
    path: "/exchange",
    target: '[data-tour="wallet"]',
    title: "Connect a wallet",
    body: config.testnet
      ? "Lace, Eternl, Vespr, Typhon or Yoroi. On Preprod you can also make a burner wallet in one click. It lives in this browser, and the faucet funds it with test ADA."
      : "Lace, Eternl, Vespr, Typhon or Yoroi. Every transaction opens in your wallet for you to check and sign.",
  },
  {
    id: "stats",
    path: "/exchange",
    target: '[data-tour="exchange-stats"]',
    title: "The market at a glance",
    body: "Streams listed now, ADA locked in vaults, the best fixed APY on offer, and the trade fee. The fee is read from the Settings UTxO on chain, not from this page.",
  },
  LISTINGS,
  CREATE,
  {
    id: "curve",
    path: "/create",
    target: '[data-tour="create-curve"]',
    optional: true,
    title: "The unlock curve",
    body: "The vault releases tokens in a straight line from start to end. This chart shows the schedule you are about to lock, before you sign.",
  },
  {
    id: "payroll",
    path: "/payroll",
    target: '[data-tour="payroll"]',
    title: "Payroll",
    body: "Pay a whole team in one transaction. Paste addresses and amounts, or load a CSV, and every person gets their own stream and Position NFT on the same schedule.",
  },
  PORTFOLIO,
  PROOF,
  PROVIDER,
  {
    id: "more",
    target: '[data-tour="nav-more"]',
    title: "More",
    body: "Revenue shows the fees the treasury has earned, read from the chain. In the Attack lab you try to cheat the validators and watch them refuse. Docs cover the protocol and the SDK.",
  },
  {
    id: "replay",
    target: '[data-tour="tour-button"]',
    title: "Come back any time",
    body: "This button replays the tour whenever you want a refresher.",
  },
];

const phoneSteps = (): Step[] => [
  welcome(),
  {
    id: "wallet",
    path: "/exchange",
    target: '[data-tour="wallet"]',
    title: "Connect a wallet",
    body: config.testnet
      ? "Lace, Eternl, Vespr, Typhon or Yoroi, or a one-click burner wallet that lives in this browser."
      : "Lace, Eternl, Vespr, Typhon or Yoroi. Every transaction opens in your wallet to check and sign.",
  },
  LISTINGS,
  CREATE,
  PORTFOLIO,
  PROOF,
  {
    id: "more",
    path: "/exchange",
    target: '[data-tour="tab-more"]',
    title: "More",
    body: "Payroll, Revenue, the Attack lab and the docs. The network switch is here too: amber is Preprod, green is Mainnet. So is a row that replays this tour.",
  },
];

type Box = { top: number; left: number; width: number; height: number };

const visible = (selector: string): HTMLElement | null => {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
};

const CARD_W = 360;
const GAP = 14;
const EDGE = 12;
const PAD = 6;

/** Where the card goes on a wide screen: under the section, else over it, else beside it. */
function place(b: Box, cw: number, ch: number, vw: number, vh: number): { left: number; top: number } {
  const x = (v: number) => Math.max(EDGE, Math.min(vw - cw - EDGE, v));
  const y = (v: number) => Math.max(EDGE, Math.min(vh - ch - EDGE, v));
  const bottom = b.top + b.height;
  const right = b.left + b.width;
  if (bottom + GAP + ch <= vh - EDGE) return { left: x(b.left), top: bottom + GAP };
  if (b.top - GAP - ch >= EDGE) return { left: x(b.left), top: b.top - GAP - ch };
  if (b.left - GAP - cw >= EDGE) return { left: b.left - GAP - cw, top: y(b.top) };
  if (right + GAP + cw <= vw - EDGE) return { left: right + GAP, top: y(b.top) };
  return { left: vw - cw - 24, top: vh - ch - 24 };
}

export function Tour() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [index, setIndex] = useState(0);
  const [phone, setPhone] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  // "seeking": travelling to the step's page or waiting for its section. "shown": the card is up.
  const [phase, setPhase] = useState<"seeking" | "shown">("seeking");
  const [cardSize, setCardSize] = useState({ w: CARD_W, h: 220 });
  const dir = useRef<1 | -1>(1);
  const origin = useRef<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const active = steps !== null;
  const step = steps?.[index] ?? null;

  // Done or skipped: back to the page the visitor was on when the tour began.
  const end = useCallback(() => {
    setSteps(null);
    setBox(null);
    const home = origin.current;
    origin.current = null;
    if (home && home !== window.location.pathname) navigate(home);
  }, [navigate]);

  const begin = useCallback(() => {
    const isPhone = window.matchMedia(PHONE_QUERY).matches;
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // private mode: the tour still runs, it just may offer itself again
    }
    origin.current = window.location.pathname;
    dir.current = 1;
    setPhone(isPhone);
    setIndex(0);
    setBox(null);
    setPhase("seeking");
    setSteps(isPhone ? phoneSteps() : deskSteps());
  }, []);

  const go = useCallback(
    (delta: 1 | -1) => {
      if (!steps) return;
      const to = index + delta;
      if (to < 0) return;
      if (to >= steps.length) return end();
      dir.current = delta;
      setPhase("seeking");
      setBox(null);
      setIndex(to);
    },
    [steps, index, end],
  );

  // Header button, phone More sheet.
  useEffect(() => {
    window.addEventListener(START_EVENT, begin);
    return () => window.removeEventListener(START_EVENT, begin);
  }, [begin]);

  // First visit: offer the tour on a front-door page opened without a query (a prefilled link is left alone).
  // ?tour=1 asks for it anywhere.
  useEffect(() => {
    const params = new URLSearchParams(search);
    const asked = params.get("tour") === "1";
    if (asked) {
      params.delete("tour");
      const rest = params.toString();
      navigate({ pathname, search: rest ? `?${rest}` : "" }, { replace: true });
    } else {
      if (!FRONT_DOORS.has(pathname) || search) return;
      try {
        if (localStorage.getItem(SEEN_KEY)) return;
      } catch {
        return;
      }
    }
    const t = window.setTimeout(begin, 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  // Travel to the step's page, wait for its section, bring it into view.
  useEffect(() => {
    if (!step) return;
    let cancelled = false;
    let timer = 0;
    if (step.path && pathname !== step.path) {
      navigate(step.path);
      return; // this effect runs again when the route changes
    }
    if (!step.target) {
      setPhase("shown");
      return;
    }
    const started = Date.now();
    const look = () => {
      if (cancelled) return;
      const el = visible(step.target!);
      if (el) {
        const r = el.getBoundingClientRect();
        const vh = window.innerHeight;
        if (!el.closest("[data-tour-fixed]")) {
          // Phones keep the card at the bottom, so the section sits under the header; wide screens centre it.
          const want = window.matchMedia(PHONE_QUERY).matches ? 72 : r.height < vh - 280 ? (vh - r.height) / 2 - 70 : 84;
          if (Math.abs(r.top - want) > 4) window.scrollBy({ top: r.top - want, behavior: "smooth" });
        }
        setPhase("shown");
        return;
      }
      if (Date.now() - started > (step.optional ? 2500 : 6000)) {
        if (step.optional) go(dir.current);
        else setPhase("shown"); // explain it anyway, without a frame
        return;
      }
      timer = window.setTimeout(look, 120);
    };
    // A beat first: a new page scrolls itself to the top as it mounts.
    timer = window.setTimeout(look, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- per step and route
  }, [step, pathname]);

  // Follow the section while the page scrolls, loads or resizes.
  useEffect(() => {
    if (!step?.target || phase !== "shown") return;
    let raf = 0;
    const tick = () => {
      const el = visible(step.target!);
      if (el) {
        const r = el.getBoundingClientRect();
        setBox((b) =>
          b && Math.abs(b.top - r.top) < 0.5 && Math.abs(b.left - r.left) < 0.5 && Math.abs(b.width - r.width) < 0.5 && Math.abs(b.height - r.height) < 0.5
            ? b
            : { top: r.top, left: r.left, width: r.width, height: r.height },
        );
      } else setBox(null);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step, phase]);

  useLayoutEffect(() => {
    if (phase !== "shown" || !cardRef.current) return;
    const r = cardRef.current.getBoundingClientRect();
    setCardSize((s) => (Math.abs(s.w - r.width) < 1 && Math.abs(s.h - r.height) < 1 ? s : { w: r.width, h: r.height }));
    nextRef.current?.focus({ preventScroll: true });
  }, [phase, index, phone]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") end();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, end, go]);

  if (!steps || !step) return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const last = index === steps.length - 1;
  const framed = phase === "shown" && box !== null;

  // The frame, kept inside the window; on a phone it also stops above the card.
  let frame: Box | null = null;
  let cardStyle: CSSProperties;
  if (framed && box) {
    const phoneCardTop = vh - cardSize.h - 88;
    const inBar = box.top >= phoneCardTop; // the bottom tab bar itself
    const floor = phone && !inBar ? phoneCardTop - 10 : vh - 4;
    const top = Math.max(4, box.top - PAD);
    const left = Math.max(4, box.left - PAD);
    let bottom = Math.min(floor, box.top + box.height + PAD);
    const right = Math.min(vw - 4, box.left + box.width + PAD);
    // A section too tall to leave room for the card anywhere is framed from its top, with the card under it.
    const room = vh - EDGE - cardSize.h - GAP;
    const noSide = left - GAP - cardSize.w < EDGE && right + GAP + cardSize.w > vw - EDGE;
    if (!phone && noSide && bottom > room && top - GAP - cardSize.h < EDGE && room - top > 140) bottom = room;
    if (bottom - top > 8 && right - left > 8) frame = { top, left, width: right - left, height: bottom - top };
  }
  if (phone) {
    // Over the tab bar when the frame is on it, otherwise just above it.
    const onBar = frame !== null && frame.top >= vh - 100;
    cardStyle = { left: 12, right: 12, bottom: onBar ? "calc(84px + env(safe-area-inset-bottom))" : "calc(76px + env(safe-area-inset-bottom))" };
  } else if (frame) cardStyle = { width: CARD_W, ...place(frame, cardSize.w, cardSize.h, vw, vh) };
  else cardStyle = { width: CARD_W, left: (vw - CARD_W) / 2, top: Math.max(EDGE, (vh - cardSize.h) / 2) };

  const btn = "inline-flex select-none items-center justify-center rounded-full font-medium transition duration-200";
  const size = phone ? "px-5 py-2.5 text-sm" : "px-4 py-2 text-[13px]";

  return (
    <div role="dialog" aria-modal="true" aria-label="App tour" className="fixed inset-0 z-[120]">
      {/* Nothing under the tour is clickable while it runs. */}
      <div className={cx("absolute inset-0 transition-colors duration-300", frame ? "bg-transparent" : "bg-ink/70 backdrop-blur-[2px]")} />
      {frame && (
        <div
          className="pointer-events-none absolute rounded-2xl border border-azure/80 transition-[top,left,width,height] duration-200 ease-out"
          style={{ ...frame, boxShadow: "0 0 0 200vmax rgb(5 7 12 / 0.72), 0 0 28px 2px rgb(47 91 255 / 0.35)" }}
        />
      )}
      {phase === "shown" && (
        <div
          key={step.id}
          ref={cardRef}
          className="tour-card absolute overflow-hidden rounded-2xl border border-white/10 bg-[#0c0f18]/95 shadow-2xl shadow-black/60 backdrop-blur-xl"
          style={cardStyle}
        >
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-azure">
              Tour · {index + 1} of {steps.length}
            </span>
            <button type="button" onClick={end} className="font-mono text-[10px] uppercase tracking-[0.12em] text-faint transition hover:text-paper">
              Skip
            </button>
          </div>
          <div className="px-5 pb-5 pt-4">
            <h2 className="text-[18px] font-semibold leading-snug text-paper">{step.title}</h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-dim">{step.body}</p>
            <div className="mt-5 flex items-center gap-2">
              <div className="mr-2 h-[3px] flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                <span
                  className="block h-full rounded-full bg-gradient-to-r from-cobalt to-azure transition-[width] duration-300"
                  style={{ width: `${((index + 1) / steps.length) * 100}%` }}
                />
              </div>
              {index > 0 && (
                <button
                  type="button"
                  onClick={() => go(-1)}
                  className={cx(btn, size, "border border-white/12 bg-white/[0.03] text-paper hover:border-white/25 hover:bg-white/[0.06]")}
                >
                  Back
                </button>
              )}
              <button ref={nextRef} type="button" onClick={() => go(1)} className={cx(btn, size, "btn-gloss text-white hover:brightness-110")}>
                {last ? "Done" : index === 0 ? "Start" : "Next"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** A question mark in a ring: the replay button's mark. */
export function TourGlyph({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M6.1 6.4a1.95 1.95 0 1 1 2.9 1.7c-.6.35-1 .75-1 1.4" strokeLinecap="round" />
      <path d="M8 11.3v.6" strokeLinecap="round" />
    </svg>
  );
}

export function TourButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={startTour}
      data-tour="tour-button"
      aria-label="Take the tour"
      title="Take the tour"
      className={cx(
        "inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] text-dim transition hover:border-white/20 hover:text-paper",
        className,
      )}
    >
      <TourGlyph />
    </button>
  );
}

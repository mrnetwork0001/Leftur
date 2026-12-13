import { IconCheck } from "./Icons";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, useLocation } from "react-router-dom";
import { config, FAUCET_URL, NETWORKS, switchNetwork, type Network } from "../lib/config";
import { isDeployed } from "../lib/deployment";
import { BrandMark, Logo } from "./ui";
import { startTour, TourGlyph } from "./Tour";

// Phone navigation (below the md breakpoint), after Koinonia's app shell:
// app pages get a bottom tab bar with a "More" sheet; the landing page gets a
// slide-out drawer. Desktop navigation lives in Layout.tsx.

const MD = "(min-width: 768px)";

/** Lock page scroll while an overlay is open, and close it on Esc or when the screen grows to desktop. */
function useOverlay(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    const mq = window.matchMedia(MD);
    const grow = () => mq.matches && close();
    document.addEventListener("keydown", esc);
    mq.addEventListener("change", grow);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", esc);
      mq.removeEventListener("change", grow);
    };
  }, [open, close]);
}

// ---------------------------------------------------------------- icons ---
const I = ({ d }: { d: ReactNode }) => (
  <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d}
  </svg>
);
const ICONS = {
  exchange: <I d={<path d="M4 8h13l-3-3M20 16H7l3 3" />} />,
  swap: <I d={<path d="M8 20V5M8 5L4.5 8.5M8 5l3.5 3.5M16 4v15M16 19l-3.5-3.5M16 19l3.5-3.5" />} />,
  create: <I d={<><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8.5v7M8.5 12h7" /></>} />,
  streams: <I d={<path d="M6 4v9a7 7 0 0 0 7 7h5M10 4v8a4 4 0 0 0 4 4h4M14 4v6a2 2 0 0 0 2 2h2" />} />,
  proof: <I d={<><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M9 12l2 2 4-4" /></>} />,
  more: <I d={<path d="M4 7h16M4 12h16M4 17h10" />} />,
};

export const APP_TABS = [
  { to: "/exchange", label: "Exchange", icon: ICONS.exchange },
  { to: "/swap", label: "Swap", icon: ICONS.swap },
  { to: "/create", label: "Create", icon: ICONS.create },
  { to: "/portfolio", label: "My streams", icon: ICONS.streams },
  { to: "/verify", label: "Proof", icon: ICONS.proof },
];

const TITLES: [string, string][] = [
  ["/exchange", "Exchange"],
  ["/stream/", "Stream"],
  ["/create", "Create"],
  ["/portfolio", "My streams"],
  ["/verify", "Proof"],
  ["/payroll", "Payroll"],
  ["/swap", "Swap"],
  ["/revenue", "Revenue"],
  ["/attacks", "Attack lab"],
  ["/docs", "Docs"],
];
export const pageTitle = (path: string) => TITLES.find(([p]) => path.startsWith(p))?.[1] ?? "";

// ------------------------------------------------------- app: tab bar ---
function Tab({ active, label, icon }: { active: boolean; label: string; icon: ReactNode }) {
  return (
    <span className={`relative flex h-16 flex-col items-center justify-center gap-1 transition ${active ? "text-paper" : "text-mute"}`}>
      {active && <span className="absolute left-1/2 top-0 h-[3px] w-10 -translate-x-1/2 rounded-b-full bg-cobalt" />}
      {icon}
      <span className="font-mono text-[9.5px] uppercase tracking-[0.1em]">{label}</span>
    </span>
  );
}

export function AppTabBar() {
  const { pathname } = useLocation();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [pathname]);
  const inMore = pathname.startsWith("/docs");
  return (
    <>
      <nav
        aria-label="App"
        data-tour-fixed
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-ink/90 backdrop-blur-xl md:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="grid grid-cols-6">
          {APP_TABS.map((t) => (
            <NavLink key={t.to} to={t.to} aria-label={t.label}>
              {({ isActive }) => <Tab active={isActive || (t.to === "/exchange" && pathname.startsWith("/stream/"))} label={t.label === "My streams" ? "Mine" : t.label} icon={t.icon} />}
            </NavLink>
          ))}
          <button onClick={() => setMore(true)} aria-haspopup="dialog" aria-expanded={more} data-tour="tab-more">
            <Tab active={more || inMore} label="More" icon={ICONS.more} />
          </button>
        </div>
      </nav>
      <MoreSheet open={more} onClose={() => setMore(false)} />
    </>
  );
}

function Row({ to, href, children, hint, onClick }: { to?: string; href?: string; children: ReactNode; hint?: string; onClick?: () => void }) {
  const cls = "flex items-center justify-between gap-4 border-b border-white/[0.06] px-5 py-4 text-[16px] text-paper active:bg-white/[0.04]";
  const body = (
    <>
      <span>{children}</span>
      {hint && <span className="text-xs text-mute">{hint}</span>}
    </>
  );
  if (to) return <Link to={to} className={cls} onClick={onClick}>{body}</Link>;
  return <a href={href} target="_blank" rel="noreferrer" className={cls}>{body}</a>;
}

function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  useOverlay(open, onClose);
  return createPortal(
    <div className={`fixed inset-0 z-[90] md:hidden ${open ? "" : "pointer-events-none"}`} aria-hidden={!open}>
      <button
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
        className={`absolute inset-0 bg-ink/70 backdrop-blur-sm transition-opacity duration-300 ${open ? "opacity-100" : "opacity-0"}`}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="More"
        className={`absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-3xl border-t border-white/10 bg-[#0c0f18] transition-transform duration-300 ease-[cubic-bezier(.2,.8,.2,1)] ${open ? "translate-y-0" : "translate-y-full"}`}
        style={{ paddingBottom: "calc(12px + env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-white/15" />
        <div className="label px-5 pb-2 pt-5">Leftur</div>
        <Row to="/payroll" onClick={onClose} hint="Pay a team in one transaction">Payroll</Row>
        <Row to="/revenue" onClick={onClose} hint="Fees earned, read from the chain">Revenue</Row>
        <Row to="/attacks" onClick={onClose} hint="Try to cheat the validators">Attack lab</Row>
        <Row to="/docs" onClick={onClose} hint="Guides, protocol, SDK">Docs</Row>
        <Row to="/" onClick={onClose} hint="Landing page">Home</Row>
        <button
          onClick={() => {
            onClose();
            startTour();
          }}
          className="flex w-full items-center justify-between gap-4 border-b border-white/[0.06] px-5 py-4 text-left text-[16px] text-paper active:bg-white/[0.04]"
        >
          <span className="flex items-center gap-2.5">
            <TourGlyph className="h-[18px] w-[18px] text-azure" />
            Take the tour
          </span>
          <span className="text-xs text-mute">A one-minute walk through the app</span>
        </button>
        <div className="label px-5 pb-2 pt-6">Network</div>
        {(Object.keys(NETWORKS) as Network[]).map((n) => {
          const active = n === config.network;
          return (
            <button
              key={n}
              onClick={() => (active ? onClose() : switchNetwork(n))}
              className="flex w-full items-center gap-3 border-b border-white/[0.06] px-5 py-4 text-left active:bg-white/[0.04]"
            >
              <span className={`h-2 w-2 rounded-full ${NETWORKS[n].testnet ? "bg-listed" : "bg-stream"}`} />
              <span className="flex-1 text-[16px] text-paper">
                {NETWORKS[n].label}
                {!isDeployed(n) && <span className="ml-2 font-mono text-[10px] uppercase tracking-[0.12em] text-faint">not deployed</span>}
              </span>
              <span className="text-xs text-mute">{NETWORKS[n].testnet ? "test ADA" : "real ADA"}</span>
              {active && <IconCheck className="text-azure" />}
            </button>
          );
        })}
        {config.testnet && (
          <>
            <div className="label px-5 pb-2 pt-6">Get started</div>
            <Row href={FAUCET_URL} hint="↗">Preprod faucet</Row>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ----------------------------------------------- landing: slide-out drawer ---
export function LandingDrawer({ open, onClose, links }: { open: boolean; onClose: () => void; links: { id: string; label: string }[] }) {
  useOverlay(open, onClose);
  return createPortal(
    <div className={`fixed inset-0 z-[90] md:hidden ${open ? "" : "pointer-events-none"}`} aria-hidden={!open}>
      <button
        aria-label="Close menu"
        tabIndex={-1}
        onClick={onClose}
        className={`absolute inset-0 bg-ink/70 backdrop-blur-sm transition-opacity duration-300 ${open ? "opacity-100" : "opacity-0"}`}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className={`absolute inset-y-0 right-0 flex h-[100dvh] w-[min(88vw,320px)] flex-col border-l border-white/10 bg-[#0c0f18] transition-transform duration-300 ease-[cubic-bezier(.2,.75,.2,1)] ${open ? "translate-x-0" : "translate-x-[102%]"}`}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Logo />
          <button onClick={onClose} aria-label="Close menu" className="grid h-11 w-11 place-items-center rounded-full text-mute hover:text-paper">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="label px-5 pb-2 pt-4">Menu</div>
        <nav className="flex-1 overflow-y-auto">
          {links.map((l) => (
            <a
              key={l.id}
              href={`#${l.id}`}
              onClick={onClose}
              className="flex min-h-[52px] items-center border-b border-white/[0.06] px-5 text-[1.3rem] font-light text-paper active:bg-white/[0.04]"
            >
              {l.label}
            </a>
          ))}
          <Link to="/docs" onClick={onClose} className="flex min-h-[52px] items-center border-b border-white/[0.06] px-5 text-[1.3rem] font-light text-paper active:bg-white/[0.04]">
            Docs
          </Link>
        </nav>
        <div className="px-5 pt-4" style={{ paddingBottom: "calc(20px + env(safe-area-inset-bottom))" }}>
          <Link
            to="/exchange"
            onClick={onClose}
            className="btn-gloss flex h-[50px] w-full items-center justify-center rounded-full bg-cobalt text-[15px] font-medium text-white"
          >
            Launch app
          </Link>
        </div>
      </aside>
    </div>,
    document.body,
  );
}

/** The phone title bar's left mark (the full logo is too wide next to a title). */
export function MobileMark() {
  return (
    <Link to="/" aria-label="Leftur home" className="grid h-11 w-11 place-items-center md:hidden">
      <BrandMark className="h-7 w-7" />
    </Link>
  );
}

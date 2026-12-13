import { StreamField } from "./StreamField";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Button, Logo, NetworkBadge } from "./ui";
import { WalletButton } from "./WalletButton";
import { config, FAUCET_URL } from "../lib/config";
import { NetworkSwitch } from "./NetworkSwitch";
import { Tour, TourButton } from "./Tour";
import { AppTabBar, LandingDrawer, MobileMark, pageTitle } from "./MobileNav";

const appLinks = [
  { to: "/exchange", label: "Exchange" },
  { to: "/swap", label: "Swap" },
  { to: "/create", label: "Create", wide: true },
  { to: "/payroll", label: "Payroll", wide: true },
  { to: "/portfolio", label: "My streams" },
  { to: "/verify", label: "Proof", wide: true },
];

// Second row of destinations, behind "More" so the bar fits a laptop.
const moreLinks = [
  { to: "/revenue", label: "Revenue", hint: "Fees the treasury has earned, read from the chain" },
  { to: "/attacks", label: "Attack lab", hint: "Try to cheat the validators; watch them refuse" },
  { to: "/docs", label: "Docs", hint: "Guides, protocol, SDK" },
  { to: "/create", label: "Create", hint: "Lock ADA or a token in a vesting stream", narrow: true },
  { to: "/payroll", label: "Payroll", hint: "Pay a whole team in one transaction", narrow: true },
  { to: "/verify", label: "Proof", hint: "Script addresses and every lifecycle transaction", narrow: true },
];

// The landing page's menu follows its own sections.
const landingLinks = [
  { id: "lifecycle", label: "How it works" },
  { id: "pricing", label: "Pricing" },
  { id: "agents", label: "AI agents" },
  { id: "refusals", label: "Security" },
  { id: "fees", label: "Fees" },
  { id: "faq", label: "FAQ" },
];

/** The landing section in the middle of the viewport, for the menu's active state. */
function useActiveSection(ids: string[], enabled: boolean) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        setActive(ids.find((id) => seen.get(id)) ?? null);
      },
      { rootMargin: "-45% 0px -50% 0px" },
    );
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [enabled, ids]);
  return enabled ? active : null;
}

const pill = (on: boolean) =>
  `whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13.5px] transition lg:px-3.5 ${on ? "bg-white/[0.07] text-paper" : "text-mute hover:text-paper"}`;

const landingIds = landingLinks.map((l) => l.id);

export function Layout() {
  const { pathname } = useLocation();
  const isLanding = pathname === "/";
  // Docs are reading pages: no wallet or network controls there.
  const isDocs = pathname.startsWith("/docs");
  const [open, setOpen] = useState(false);
  const section = useActiveSection(landingIds, isLanding);
  useEffect(() => {
    setOpen(false);
    window.scrollTo({ top: 0 });
  }, [pathname]);

  const appNav = [
                    ...appLinks.map((l) => (
                      <NavLink
                        key={l.to}
                        to={l.to}
                        className={({ isActive }) => `${pill(isActive)} ${"wide" in l ? "hidden lg:block" : ""}`}
                      >
                        {l.label}
                      </NavLink>
                    )),
                    <MoreMenu key="more" links={moreLinks} active={moreLinks.some((l) => pathname.startsWith(l.to))} pill={pill} />,
                  ];

  return (
    <div className="relative isolate flex min-h-screen flex-col">
      <StreamField />
      <header
        data-tour-fixed
        className="sticky top-0 z-30 border-b border-white/[0.06] bg-ink/75 backdrop-blur-xl"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="relative mx-auto flex h-14 max-w-header items-center gap-4 px-3 md:h-16 md:px-5">
          {/* In the app the bar has three columns, so the menu sits in the centre. */}
          <div className={isLanding ? "" : "hidden md:block md:flex-1"}>
            <Link to="/" aria-label="Leftur home" className="inline-block">
              <Logo />
            </Link>
          </div>
          {!isLanding && <MobileMark />}
          {!isLanding && (
            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 font-mono text-[11px] uppercase tracking-[0.14em] text-paper md:hidden">
              {pageTitle(pathname)}
            </span>
          )}
          {!isLanding && <nav className="hidden items-center gap-1 md:flex">{appNav}</nav>}
          <div className={`ml-auto flex items-center gap-3 ${isLanding ? "" : "whitespace-nowrap md:ml-0 md:flex-1 md:justify-end"}`}>
            <nav className={`hidden items-center gap-1 ${isLanding ? "md:flex" : ""}`}>
              {isLanding
                ? [
                    ...landingLinks.map((l) => (
                      <a key={l.id} href={`#${l.id}`} className={pill(section === l.id)}>
                        {l.label}
                      </a>
                    )),
                    <NavLink key="docs" to="/docs" className={({ isActive }) => pill(isActive)}>
                      Docs
                    </NavLink>,
                  ]
                : null}
            </nav>
            {isLanding ? null : isDocs ? (
              <div className="hidden md:block">
                <Button to="/exchange" size="sm">
                  Launch app
                </Button>
              </div>
            ) : (
              <>
                <div className="hidden md:block">
                  <TourButton />
                </div>
                <div className="hidden md:block" data-tour="network">
                  <NetworkSwitch />
                </div>
                <div data-tour="wallet">
                  <WalletButton />
                </div>
              </>
            )}
            {isLanding && (
              <button
                className="grid h-11 w-11 place-items-center rounded-full text-mute hover:text-paper md:hidden"
                onClick={() => setOpen(true)}
                aria-label="Open menu"
                aria-expanded={open}
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 7h16M4 12h16M4 17h10" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </header>
      {isLanding && <LandingDrawer open={open} onClose={() => setOpen(false)} links={landingLinks} />}

      <main className={`flex-1 ${isLanding ? "" : "pb-[calc(88px+env(safe-area-inset-bottom))] md:pb-0"}`}>
        <Outlet />
      </main>

      <footer className={`mt-24 border-t border-white/[0.06] ${isLanding ? "" : "hidden md:block"}`}>
        <div className="mx-auto grid max-w-page gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-mute">
              A liquid secondary market for locked vesting streams on Cardano: listings, offers, partial sales and
              one-transaction payroll. Built on the IOG contracts-library.
            </p>
            <div className="mt-5">
              <NetworkBadge />
            </div>
          </div>
          <FooterCol
            title="App"
            links={[
              ["Exchange", "/exchange"],
              ["Create a stream", "/create"],
              ["Payroll", "/payroll"],
              ["My streams", "/portfolio"],
              ["Proof", "/verify"],
            ]}
          />
          <FooterCol
            title="Protocol"
            links={[
              ["How it works", "/#lifecycle"],
              ["Refusals", "/#refusals"],
              ["Fees", "/#fees"],
              ["FAQ", "/#faq"],
            ]}
          />
          <FooterCol
            title="Get started"
            links={[
              ["Preprod faucet ↗", FAUCET_URL],
              ["Blockfrost key ↗", "https://blockfrost.io"],
              ["Koios key ↗", "https://koios.rest"],
              ["contracts-library ↗", "https://github.com/input-output-hk/contracts-library"],
            ]}
          />
        </div>
        <div className="border-t border-white/[0.06]">
          <div className="mx-auto flex max-w-page flex-wrap items-center gap-5 px-5 py-6">
            <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-faint">
              {config.testnet
                ? `Live on Preprod and Mainnet · viewing ${config.label}, test ADA`
                : "Live on Preprod and Mainnet · viewing Mainnet, real ADA"}
            </span>
          </div>
        </div>
      </footer>
      {!isLanding && <AppTabBar />}
      {!isLanding && !isDocs && <Tour />}
    </div>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <div className="label">{title}</div>
      <ul className="mt-4 space-y-2.5 text-sm">
        {links.map(([label, to]) => (
          <li key={label}>
            {to.startsWith("http") ? (
              <a href={to} target="_blank" rel="noreferrer" className="text-dim hover:text-paper">
                {label}
              </a>
            ) : to.includes("#") ? (
              <a href={to} className="text-dim hover:text-paper">
                {label}
              </a>
            ) : (
              <Link to={to} className="text-dim hover:text-paper">
                {label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The "More" dropdown. Opens on hover or click, and closes when a page is picked, the route
 * changes, Escape is pressed or the pointer clicks elsewhere.
 */
function MoreMenu({
  links,
  active,
  pill,
}: {
  links: typeof moreLinks;
  active: boolean;
  pill: (active: boolean) => string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} data-tour="nav-more" className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={`${pill(active)} inline-flex items-center gap-1.5`}
      >
        More
        <svg viewBox="0 0 12 12" className={`h-2.5 w-2.5 transition ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M2.5 4.5 6 8l3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div
        className={`absolute left-1/2 top-full z-40 w-72 -translate-x-1/2 whitespace-normal pt-2 transition ${open ? "visible opacity-100" : "invisible opacity-0"}`}
      >
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c0f18] p-1.5 shadow-2xl">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `block rounded-xl px-3.5 py-2.5 transition hover:bg-white/[0.06] ${isActive ? "bg-white/[0.05]" : ""} ${"narrow" in l ? "lg:hidden" : ""}`
              }
            >
              <div className="text-[13.5px] text-paper">{l.label}</div>
              <div className="mt-0.5 text-xs leading-snug text-mute">{l.hint}</div>
            </NavLink>
          ))}
        </div>
      </div>
    </div>
  );
}

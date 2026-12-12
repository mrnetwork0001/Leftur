import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Button, Logo, NetworkBadge } from "./ui";
import { StackLogos } from "./StackLogos";
import { WalletButton } from "./WalletButton";
import { config, FAUCET_URL } from "../lib/config";
import { NetworkSwitch } from "./NetworkSwitch";

const appLinks = [
  { to: "/exchange", label: "Exchange" },
  { to: "/create", label: "Create" },
  { to: "/portfolio", label: "My streams" },
  { to: "/verify", label: "Proof" },
  { to: "/docs", label: "Docs" },
];

// The landing page's menu follows its own sections.
const landingLinks = [
  { id: "lifecycle", label: "How it works" },
  { id: "pricing", label: "Pricing" },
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
  `rounded-full px-3.5 py-1.5 text-[13.5px] transition ${on ? "bg-white/[0.07] text-paper" : "text-mute hover:text-paper"}`;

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

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-ink/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-header items-center gap-4 px-5">
          <Link to="/" aria-label="Leftur home">
            <Logo />
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <nav className="hidden items-center gap-1 md:flex">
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
                : appLinks.map((l) => (
                    <NavLink key={l.to} to={l.to} className={({ isActive }) => pill(isActive)}>
                      {l.label}
                    </NavLink>
                  ))}
            </nav>
            {isLanding || isDocs ? (
              <Button to="/exchange" size="sm" className="hidden sm:inline-flex">
                Launch app
              </Button>
            ) : (
              <>
                <NetworkSwitch />
                <WalletButton />
              </>
            )}
            <button
              className="rounded-full p-2 text-mute hover:text-paper md:hidden"
              onClick={() => setOpen((o) => !o)}
              aria-label="Toggle menu"
              aria-expanded={open}
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>
        {open && (
          <nav className="border-t border-white/[0.06] px-5 py-3 md:hidden">
            {isLanding ? (
              <>
                {landingLinks.map((l) => (
                  <a
                    key={l.id}
                    href={`#${l.id}`}
                    onClick={() => setOpen(false)}
                    className="block py-2.5 text-[15px] text-dim hover:text-paper"
                  >
                    {l.label}
                  </a>
                ))}
                <NavLink to="/docs" className="block py-2.5 text-[15px] text-dim hover:text-paper">
                  Docs
                </NavLink>
                <Button to="/exchange" className="mt-3 w-full">
                  Launch app
                </Button>
              </>
            ) : (
              appLinks.map((l) => (
                <NavLink key={l.to} to={l.to} className="block py-2.5 text-[15px] text-dim hover:text-paper">
                  {l.label}
                </NavLink>
              ))
            )}
          </nav>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="mt-24 border-t border-white/[0.06]">
        <div className="mx-auto grid max-w-page gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-mute">
              A liquid secondary market for locked vesting streams on Cardano. Built on the IOG contracts-library.
              Not audited: on Mainnet, use amounts you can afford to lose.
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
              ["My streams", "/portfolio"],
              ["Proof", "/verify"],
              ["Docs", "/docs"],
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
          <div className="mx-auto flex max-w-page flex-wrap items-center justify-between gap-5 px-5 py-6">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <span className="label">Built with</span>
              <StackLogos size={18} muted />
            </div>
            <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-faint">
              {config.testnet ? `${config.label}, test ADA, no real funds` : "Mainnet, real ADA, not audited"}
            </span>
          </div>
        </div>
      </footer>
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

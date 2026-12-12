import { useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Button, Logo } from "./ui";
import { WalletButton } from "./WalletButton";
import { config } from "../lib/config";

const appLinks = [
  { to: "/market", label: "Marketplace" },
  { to: "/create", label: "Create stream" },
  { to: "/portfolio", label: "My streams" },
  { to: "/verify", label: "Preprod proof" },
];

export function Layout() {
  const { pathname } = useLocation();
  const isLanding = pathname === "/";
  const [open, setOpen] = useState(false);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-line/80 bg-ink/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-page items-center gap-6 px-5">
          <Link to="/" aria-label="Leftur home">
            <Logo className="text-lg" />
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            {appLinks.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  `rounded-lg px-3 py-2 text-sm transition ${isActive ? "bg-raised text-fg" : "text-muted hover:text-fg"}`
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-mint" />
              {config.network}
            </span>
            {isLanding ? (
              <Link to="/market">
                <Button>Launch app</Button>
              </Link>
            ) : (
              <WalletButton />
            )}
            <button
              className="rounded-lg p-2 text-muted hover:text-fg md:hidden"
              onClick={() => setOpen((o) => !o)}
              aria-label="Toggle menu"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>
        {open && (
          <nav className="border-t border-line px-5 py-3 md:hidden">
            {appLinks.map((l) => (
              <NavLink key={l.to} to={l.to} onClick={() => setOpen(false)} className="block py-2 text-sm text-muted hover:text-fg">
                {l.label}
              </NavLink>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-page flex-col gap-3 px-5 py-8 text-sm text-faint sm:flex-row sm:items-center sm:justify-between">
          <Logo className="text-muted" />
          <span>
            Built on Cardano with Aiken, MeshJS and the IOG contracts-library. Testnet software, not audited.
          </span>
        </div>
      </footer>
    </div>
  );
}

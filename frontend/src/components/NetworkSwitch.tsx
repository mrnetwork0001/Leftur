import { useEffect, useRef, useState } from "react";
import { config, NETWORKS, switchNetwork, type Network } from "../lib/config";
import { isDeployed } from "../lib/deployment";

// Header control: which Cardano network the app reads and signs on. Switching
// reloads the app, because the deployment, provider key and wallet are all
// per network.

const BLURB: Record<Network, string> = {
  preprod: "Test ADA from the faucet. Burner wallet available.",
  mainnet: "Real ADA. The contracts are not audited.",
};

const dot = (n: Network) => (NETWORKS[n].testnet ? "bg-stream" : "bg-listed");

export function NetworkSwitch() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Network: ${config.label}. Change network`}
        className={`inline-flex h-8 items-center gap-2 rounded-full border px-3 font-mono text-[10.5px] uppercase tracking-[0.12em] transition ${
          config.testnet
            ? "border-white/10 bg-white/[0.03] text-dim hover:border-white/20 hover:text-paper"
            : "border-listed/40 bg-listed/[0.08] text-listed hover:border-listed/60"
        }`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${dot(config.network)}`} />
        {config.label}
        <svg viewBox="0 0 24 24" className={`h-3 w-3 transition ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Network"
          className="absolute right-0 top-11 z-40 w-[290px] animate-rise rounded-2xl border border-white/10 bg-[#0c0f18]/95 p-1.5 shadow-2xl shadow-black/60 backdrop-blur-xl"
        >
          <div className="label px-3 pb-1.5 pt-2">Network</div>
          {(Object.keys(NETWORKS) as Network[]).map((n) => {
            const active = n === config.network;
            return (
              <button
                key={n}
                role="option"
                aria-selected={active}
                onClick={() => (active ? setOpen(false) : switchNetwork(n))}
                className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                  active ? "bg-white/[0.06]" : "hover:bg-white/[0.04]"
                }`}
              >
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot(n)}`} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[14px] text-paper">
                    {NETWORKS[n].label}
                    {!isDeployed(n) && (
                      <span className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-faint">not deployed yet</span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-mute">{BLURB[n]}</span>
                </span>
                {active && (
                  <svg viewBox="0 0 24 24" className="mt-1 h-4 w-4 shrink-0 text-azure" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M5 12l5 5 9-10" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            );
          })}
          <p className="border-t border-white/[0.06] px-3 pb-1.5 pt-2.5 text-[11px] leading-relaxed text-faint">
            Switching reloads the app and disconnects your wallet.
          </p>
        </div>
      )}
    </div>
  );
}

/** A thin warning strip shown on every page while the app is on Mainnet. */
export function MainnetBanner() {
  if (config.testnet) return null;
  return (
    <div className="border-b border-listed/25 bg-listed/[0.07]">
      <div className="mx-auto flex max-w-page flex-wrap items-center justify-center gap-x-3 gap-y-1 px-5 py-2 text-center text-[12.5px] text-listed">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.14em]">Mainnet</span>
        <span className="text-listed/90">
          Real ADA. Leftur's contracts are not audited. Only lock or trade amounts you can afford to lose.
        </span>
        <button onClick={() => switchNetwork("preprod")} className="underline decoration-listed/40 underline-offset-2 hover:decoration-listed">
          Back to Preprod
        </button>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Spinner } from "./ui";
import { ConnectModal } from "./ConnectModal";
import { shortAddr, useWallet } from "../lib/wallet";
import { config, FAUCET_URL } from "../lib/config";

/** Connect button (opens the centered wallet picker) and, once linked, the wallet menu. */
export function WalletButton() {
  const { connection, connecting, disconnect } = useWallet();
  const [open, setOpen] = useState(false);
  // `?connect` in the URL opens the picker on load (shareable "connect" link).
  const [modal, setModal] = useState(() => new URLSearchParams(window.location.search).has("connect"));
  const closeModal = useCallback(() => setModal(false), []);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  // Not .glass: that class is position: relative and see-through, which put the panel in the
  // header's flow and let the page show through it. The header cluster is nowrap, so wrap again.
  const panel =
    "absolute right-0 top-full z-40 mt-2 w-[22rem] whitespace-normal rounded-2xl border border-white/10 bg-[#0c0f18] p-2 shadow-2xl shadow-black/60 backdrop-blur-xl animate-rise max-sm:fixed max-sm:inset-x-3 max-sm:top-14 max-sm:w-auto";

  if (connection.kind !== "none") {
    const label = connection.kind === "cip30" ? connection.name : "Burner";
    return (
      <div className="relative" ref={ref}>
        <Button variant="secondary" size="sm" onClick={() => setOpen((o) => !o)}>
          <span className="h-1.5 w-1.5 rounded-full bg-stream" />
          <span className="hidden capitalize sm:inline">{label}</span>
          <span className="font-mono text-xs text-dim">{shortAddr(connection.address, 9, 4)}</span>
        </Button>
        {open && (
          <div className={panel}>
            <div className="px-3 pb-2 pt-2">
              <div className="label">Wallet linked</div>
              <div className="mt-3 space-y-2 text-sm">
                <Row k="Wallet" v={<span className="capitalize">{label}</span>} />
                <Row k="Network" v={config.label} />
                <Row k="Signs" v="Create, claim, list, buy, bid, split" />
              </div>
            </div>
            <button
              className="mt-1 w-full break-all rounded-xl bg-ink/70 px-3 py-2.5 text-left font-mono text-[11px] text-dim hover:text-paper"
              onClick={() => {
                void navigator.clipboard.writeText(connection.address);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {connection.address}
              <span className="mt-1 block text-azure">{copied ? "Copied" : "Click to copy"}</span>
            </button>
            {connection.kind === "burner" && (
              <p className="px-3 pt-3 text-xs leading-relaxed text-mute">
                A burner key kept in this browser only. Fund it from the{" "}
                <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="text-azure hover:underline">
                  Preprod faucet ↗
                </a>
                . Test funds only.
              </p>
            )}
            <div className="mt-2 flex gap-2 border-t border-white/[0.06] p-2 pt-3">
              <Button to="/portfolio" size="sm" variant="secondary" className="flex-1" onClick={() => setOpen(false)}>
                My streams
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="flex-1"
                onClick={() => {
                  disconnect();
                  setOpen(false);
                }}
              >
                Disconnect
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <Button size="sm" onClick={() => setModal(true)} disabled={connecting}>
        {connecting ? (
          <>
            <Spinner /> Connecting
          </>
        ) : (
          "Connect wallet"
        )}
      </Button>
      {modal && <ConnectModal onClose={closeModal} />}
    </>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-mute">{k}</span>
      <span className="text-right text-paper">{v}</span>
    </div>
  );
}

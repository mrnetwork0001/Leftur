import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "./ui";
import { shortAddr, useWallet } from "../lib/wallet";
import { FAUCET_URL } from "../lib/config";

export function WalletButton() {
  const { installed, connection, connecting, error, connect, useBurner, disconnect, provider } = useWallet();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  if (connection.kind !== "none") {
    const label = connection.kind === "cip30" ? connection.name : "Burner";
    return (
      <div className="relative" ref={ref}>
        <Button variant="outline" onClick={() => setOpen((o) => !o)}>
          <span className="h-2 w-2 rounded-full bg-mint" />
          <span className="hidden capitalize sm:inline">{label}</span>
          <span className="font-mono text-xs text-muted">{shortAddr(connection.address, 9, 4)}</span>
        </Button>
        {open && (
          <div className="absolute right-0 mt-2 w-80 rounded-xl border border-line bg-surface p-3 shadow-2xl">
            <div className="px-1 text-xs uppercase tracking-wider text-faint">Address</div>
            <button
              className="mt-1 w-full break-all rounded-lg bg-ink px-2 py-2 text-left font-mono text-[11px] text-muted hover:text-fg"
              onClick={() => {
                void navigator.clipboard.writeText(connection.address);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {connection.address}
              <span className="mt-1 block text-mint">{copied ? "Copied ✓" : "Click to copy"}</span>
            </button>
            {connection.kind === "burner" && (
              <p className="mt-2 px-1 text-xs leading-relaxed text-faint">
                Burner wallet kept in this browser only. Fund it from the{" "}
                <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="text-mint hover:underline">
                  Preprod faucet ↗
                </a>
                . Test funds only.
              </p>
            )}
            <button
              className="mt-2 w-full rounded-lg px-3 py-2 text-left text-sm text-muted hover:bg-raised hover:text-fg"
              onClick={() => {
                disconnect();
                setOpen(false);
              }}
            >
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative" ref={ref}>
      <Button onClick={() => setOpen((o) => !o)} disabled={connecting}>
        {connecting ? "Connecting…" : "Connect wallet"}
      </Button>
      {open && (
        <div className="absolute right-0 mt-2 w-72 rounded-xl border border-line bg-surface p-3 shadow-2xl">
          <div className="px-1 pb-2 text-xs uppercase tracking-wider text-faint">Browser wallets (CIP-30)</div>
          {installed.length === 0 && (
            <p className="px-1 pb-2 text-sm text-muted">No wallet extension detected. Use a burner wallet below.</p>
          )}
          {installed.map((w) => (
            <button
              key={w.id}
              onClick={() => {
                setOpen(false);
                void connect(w.id);
              }}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-raised"
            >
              {w.icon ? <img src={w.icon} alt="" className="h-6 w-6 rounded" /> : <span className="h-6 w-6 rounded bg-line" />}
              <span className="capitalize">{w.name}</span>
            </button>
          ))}
          <div className="my-2 border-t border-line" />
          <div className="px-1 pb-1 text-xs uppercase tracking-wider text-faint">No extension?</div>
          <button
            onClick={() => {
              setOpen(false);
              void useBurner();
            }}
            className="w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-raised"
          >
            Use a Preprod burner wallet
            <span className="block text-xs text-faint">Generated and kept in this browser</span>
          </button>
          {!provider && (
            <Link to="/verify" onClick={() => setOpen(false)} className="block px-2 py-1 text-xs text-amber hover:underline">
              Needs a Blockfrost or Koios key: add one →
            </Link>
          )}
          <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="block px-2 py-1 text-xs text-mint hover:underline">
            Get test ADA from the Preprod faucet ↗
          </a>
        </div>
      )}
      {error && !open && (
        <div className="absolute right-0 mt-2 w-72 rounded-xl border border-rose/30 bg-surface p-3 text-xs text-rose shadow-2xl">
          {error}
        </div>
      )}
    </div>
  );
}

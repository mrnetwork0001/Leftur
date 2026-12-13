import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Display, Glass, Logo, Pill, Spinner } from "./ui";
import { useWallet } from "../lib/wallet";
import { config, FAUCET_URL } from "../lib/config";
import { openPeerLink, type PeerLink } from "../lib/peerConnect";

// Centered wallet picker. CIP-30 wallets show whether the extension is
// installed; missing ones link to their official site. A burner key kept in
// this browser covers anyone without an extension.

type Known = { id: string; name: string; icon: string; site: string; blurb: string };

const KNOWN: Known[] = [
  { id: "lace", name: "Lace", icon: "/wallets/lace.png", site: "https://www.lace.io", blurb: "by IOG" },
  { id: "eternl", name: "Eternl", icon: "/wallets/eternl.png", site: "https://eternl.io", blurb: "multi-account" },
  { id: "vespr", name: "Vespr", icon: "/wallets/vespr.png", site: "https://vespr.xyz", blurb: "mobile and extension" },
  { id: "typhoncip30", name: "Typhon", icon: "/wallets/typhon.png", site: "https://typhonwallet.io", blurb: "extension" },
  { id: "yoroi", name: "Yoroi", icon: "/wallets/yoroi.png", site: "https://yoroi-wallet.com", blurb: "by EMURGO" },
];

// Blurbs for other wallets the page may find. Any CIP-30 wallet is listed when detected,
// known here or not; this only gives the familiar ones a line of description.
const BLURBS: Record<string, string> = {
  nami: "extension",
  flint: "extension",
  gerowallet: "extension",
  nufi: "extension and web",
  begin: "mobile and extension",
  tokeo: "mobile and extension",
  okxwallet: "multi-chain",
  exodus: "multi-chain",
  cardwallet: "extension",
};

export function ConnectModal({ onClose }: { onClose: () => void }) {
  const { installed, connection, connecting, error, connect, useBurner, provider, rescan } = useWallet();
  const [pending, setPending] = useState<string | null>(null);

  // Close once a wallet is linked; Esc closes; the page behind does not scroll.
  useEffect(() => {
    if (connection.kind !== "none") onClose();
  }, [connection.kind, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  useEffect(() => {
    if (!connecting) setPending(null);
  }, [connecting]);
  // A wallet unlocked or installed since the page loaded shows up as the dialog opens.
  useEffect(() => rescan(), [rescan]);

  const detected = new Map(installed.map((w) => [w.id, w]));
  // Known wallets first, then any other detected CIP-30 wallet (e.g. Nami) with its own icon.
  const rows = [
    ...KNOWN.map((k) => ({ ...k, ok: detected.has(k.id), icon: detected.get(k.id)?.icon || k.icon })),
    ...installed
      .filter((w) => !KNOWN.some((k) => k.id === w.id))
      .map((w) => ({ id: w.id, name: w.name, icon: w.icon, site: "", blurb: BLURBS[w.id.toLowerCase()] ?? "CIP-30 wallet", ok: true })),
  ];
  const found = rows.filter((w) => w.ok);
  const missing = rows.filter((w) => !w.ok);

  // CIP-45: a code a web or phone wallet can link with, shown on request.
  const [peer, setPeer] = useState<{ state: "off" } | { state: "starting" } | { state: "ready"; link: PeerLink } | { state: "failed"; why: string }>({ state: "off" });
  const [codeCopied, setCodeCopied] = useState(false);
  const showCode = () => {
    setPeer({ state: "starting" });
    openPeerLink((walletId) => {
      // The wallet's API is now in the page: list it and link it straight away.
      rescan();
      setPending(walletId);
      void connect(walletId);
    })
      .then((link) => setPeer({ state: "ready", link }))
      .catch((e) => setPeer({ state: "failed", why: e instanceof Error ? e.message : String(e) }));
  };

  const pick = (id: string) => {
    setPending(id);
    void connect(id);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-ink/75 p-4 backdrop-blur-md sm:items-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-title"
    >
      <div className="max-h-full w-full max-w-[460px] animate-rise overflow-y-auto rounded-[18px]" onClick={(e) => e.stopPropagation()}>
        <Glass lit className="overflow-hidden">
          <div className="flex items-start justify-between gap-4 px-6 pb-2 pt-6">
            <div>
              <div className="flex items-center gap-3">
                <Logo withWord={false} />
                <Pill tone={config.testnet ? "live" : "listed"} dot>
                  {config.network}
                </Pill>
              </div>
              <Display as="h2" className="mt-5 text-[28px] leading-tight" accent="wallet.">
                <span id="connect-title">Connect a</span>
              </Display>
              <p className="mt-2 text-sm leading-relaxed text-dim">
                Any CIP-30 wallet set to {config.label}. You approve every transaction in the wallet; nothing is sent
                without it.
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="-mr-2 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-mute transition hover:bg-white/[0.06] hover:text-paper"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          <div className="px-4 pb-2 pt-4">
            <div className="label px-2 pb-2">Wallets found · any CIP-30 wallet</div>
            <ul className="space-y-1.5">
              {found.length === 0 && (
                <li className="rounded-2xl border border-dashed border-white/10 px-4 py-3 text-sm text-mute">
                  No wallet found in this browser yet. Install or unlock one and it appears here by itself. On a
                  phone, open this page inside your wallet's dApp browser.
                </li>
              )}
              {found.map((w) => {
                const busy = pending === w.id && connecting;
                const body = (
                  <>
                    <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl border border-white/10 bg-white/[0.04]">
                      {w.icon ? (
                        <img src={w.icon} alt="" className="h-7 w-7 rounded-md object-contain" />
                      ) : (
                        <span className="font-mono text-xs uppercase text-mute">{w.name.slice(0, 1)}</span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] capitalize text-paper">{w.name}</span>
                      <span className="block text-xs text-mute">{w.blurb}</span>
                    </span>
                    {busy ? (
                      <span className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-azure">
                        <Spinner /> approve in wallet
                      </span>
                    ) : w.ok ? (
                      <Pill tone="live" dot>
                        detected
                      </Pill>
                    ) : (
                      <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-faint group-hover:text-azure">
                        install ↗
                      </span>
                    )}
                  </>
                );
                const cls =
                  "group flex w-full items-center gap-3.5 rounded-2xl border px-3 py-2.5 text-left transition";
                return (
                  <li key={w.id}>
                    {w.ok ? (
                      <button
                        onClick={() => pick(w.id)}
                        disabled={connecting}
                        className={`${cls} border-white/[0.06] bg-white/[0.02] hover:border-cobalt/50 hover:bg-cobalt/[0.07] disabled:opacity-60`}
                      >
                        {body}
                      </button>
                    ) : (
                      <a href={w.site} target="_blank" rel="noreferrer" className={`${cls} border-transparent opacity-70 hover:bg-white/[0.03] hover:opacity-100`}>
                        {body}
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
            {/* Wallets that are not installed: one compact row of links, not a list of dead ends. */}
            {missing.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 px-2">
                <span className="label !text-[10px]">Get one</span>
                {missing.map((w) => (
                  <a
                    key={w.id}
                    href={w.site}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.02] py-1 pl-1 pr-2.5 text-xs capitalize text-dim transition hover:border-cobalt/50 hover:text-paper"
                  >
                    <span className="grid h-5 w-5 place-items-center overflow-hidden rounded-md bg-white/[0.05]">
                      {w.icon ? (
                        <img src={w.icon} alt="" className="h-4 w-4 object-contain" />
                      ) : (
                        <span className="font-mono text-[9px] uppercase text-mute">{w.name.slice(0, 1)}</span>
                      )}
                    </span>
                    {w.name}
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Wallets with no extension: a web wallet in another tab, or a wallet on a phone. */}
          <div className="mx-4 mt-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 py-3">
            <div className="flex items-center gap-3.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-azure">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9.5 14.5 14.5 9.5M8 11 6.2 12.8a3.5 3.5 0 0 0 5 5L13 16M16 13l1.8-1.8a3.5 3.5 0 0 0-5-5L11 8" />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] text-paper">Web or phone wallet</span>
                <span className="block text-xs text-mute">No extension: link it with a code (CIP-45)</span>
              </span>
              {peer.state === "off" && (
                <button onClick={showCode} className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-azure hover:underline">
                  show code →
                </button>
              )}
              {peer.state === "starting" && <Spinner />}
            </div>
            {peer.state === "ready" && (
              <div className="mt-3 flex items-start gap-3">
                <div
                  className="h-[104px] w-[104px] shrink-0 overflow-hidden rounded-lg bg-white p-1.5 [&>svg]:h-full [&>svg]:w-full"
                  // The library draws its own QR code as SVG markup; nothing in it comes from a user.
                  dangerouslySetInnerHTML={{ __html: peer.link.qrSvg }}
                />
                <div className="min-w-0 flex-1 text-xs leading-relaxed text-mute">
                  In your wallet, open its dApp connect or peer connect screen and scan this, or paste the code:
                  <button
                    className="mt-1.5 block w-full break-all rounded-lg bg-ink/70 px-2.5 py-2 text-left font-mono text-[10.5px] text-dim hover:text-paper"
                    onClick={() => {
                      void navigator.clipboard.writeText(peer.link.address);
                      setCodeCopied(true);
                      setTimeout(() => setCodeCopied(false), 1500);
                    }}
                  >
                    {peer.link.address}
                    <span className="mt-1 block uppercase tracking-[0.12em] text-azure">{codeCopied ? "copied" : "click to copy"}</span>
                  </button>
                  <span className="mt-1.5 block">Waiting for the wallet. It appears above once it links.</span>
                </div>
              </div>
            )}
            {peer.state === "failed" && (
              <div className="mt-2 text-xs text-refused">
                Could not start a link: {peer.why}{" "}
                <button onClick={showCode} className="underline">
                  Try again
                </button>
              </div>
            )}
          </div>

          {/* The burner keeps its seed phrase in localStorage: test networks only. */}
          {config.testnet && (
            <>
              <div className="mx-6 my-3 flex items-center gap-3">
                <span className="h-px flex-1 bg-white/[0.07]" />
                <span className="label">no extension?</span>
                <span className="h-px flex-1 bg-white/[0.07]" />
              </div>

              <div className="px-4">
                <button
                  onClick={() => void useBurner()}
                  className="group flex w-full items-center gap-3.5 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 py-3 text-left transition hover:border-cobalt/50 hover:bg-cobalt/[0.07]"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-cobalt/40 bg-cobalt/15 text-azure">
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M12 3c2 3 5 4.5 5 9a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.3 1.5 1 2.5 2 3 0-3 0-5 1-7.5Z" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] text-paper">Burner wallet</span>
                    <span className="block text-xs text-mute">A Preprod key generated and kept in this browser</span>
                  </span>
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-azure">use →</span>
                </button>
              </div>
            </>
          )}

          {error && (
            <div className="mx-4 mt-3 rounded-2xl border border-refused/30 bg-refused/[0.06] px-4 py-3 text-sm text-refused">
              {error}
            </div>
          )}

          <div className="mt-4 space-y-1.5 border-t border-white/[0.06] px-6 py-4 text-xs">
            {!provider && (
              <Link to="/verify" onClick={onClose} className="block text-listed hover:underline">
                Add a {config.label} provider key first →
              </Link>
            )}
            {config.testnet ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-mute">
                <span>Preprod. Test ADA, no real funds.</span>
                <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="text-azure hover:underline">
                  Get test ADA ↗
                </a>
              </div>
            ) : (
              <div className="text-listed">Mainnet: real ADA. Use amounts you can afford to lose.</div>
            )}
          </div>
        </Glass>
      </div>
    </div>,
    document.body,
  );
}

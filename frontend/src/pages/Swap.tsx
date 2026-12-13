import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ConnectModal } from "../components/ConnectModal";
import { TxStatus, useTx } from "../components/TxStatus";
import { CoinMark } from "../components/CoinMark";
import { Button, Glass, GlassHead, Notice, Pill, Spinner } from "../components/ui";
import { balanceOf, cleanAmount, fmtUnits, parseAmount, unitsToText, useWalletAssets } from "../lib/assets";
import { config, explorer, switchNetwork } from "../lib/config";
import {
  ADA_TOKEN,
  buildSwapTx,
  compareDexes,
  estimate,
  fmtDecimal,
  inspectTx,
  MIN_AGGREGATOR_FEE_ADA,
  routeBrands,
  SLIPPAGES,
  STABLECOINS,
  submitSwap,
  SWAP_TOKENS,
  tokenByUnit,
  usesBatcher,
  type Quote,
  type QuoteRequest,
  type RouteOption,
  type Slippage,
} from "../lib/swap";
import { useWallet } from "../lib/wallet";

// Swap ADA <-> USD stablecoins on Mainnet, signed in the user's own wallet.
// Quotes and the unsigned transaction come from the Minswap aggregator (lib/swap.ts).

const ADA = ADA_TOKEN.unit;
/** ADA kept back by "Max" on the ADA side: aggregator and network fees, plus the ADA that rides with the tokens you receive. */
const ADA_RESERVE = 5_000_000n;
const QUOTE_DEBOUNCE_MS = 450;
const QUOTE_REFRESH_MS = 20_000;

type QuoteState =
  | { kind: "idle" }
  | { kind: "loading"; last: RouteOption[] | null }
  | { kind: "ok"; options: RouteOption[]; at: number }
  | { kind: "error"; message: string };

type Done = { hash: string; from: string; to: string; amountIn: string; expected: string; minOut: string; batcher: boolean; via: string };

const tick = (unit: string) => tokenByUnit(unit)?.ticker ?? "?";

export function Swap() {
  const { connection, signWitnessSet } = useWallet();
  const mainnet = !config.testnet;
  const connected = connection.kind !== "none";
  const assets = useWalletAssets();
  const { state, run } = useTx();

  const [from, setFrom] = useState(ADA);
  // ?to=USDM (from the create page's "Swap for some") starts on that stablecoin.
  const [to, setTo] = useState(() => {
    const want = new URLSearchParams(window.location.search).get("to")?.toLowerCase();
    return (STABLECOINS.find((c) => c.ticker.toLowerCase() === want) ?? STABLECOINS[0]!).unit;
  });
  const [amount, setAmount] = useState("100");
  const [slippage, setSlippage] = useState<Slippage>(0.5);
  const [q, setQ] = useState<QuoteState>({ kind: "idle" });
  const [refresh, setRefresh] = useState(0);
  // The route the user clicked; null follows the top-ranked one.
  const [picked, setPicked] = useState<string | null>(null);
  const [networkFee, setNetworkFee] = useState<bigint | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);

  const fromTok = tokenByUnit(from)!;
  const toTok = tokenByUnit(to)!;
  const units = parseAmount(amount, fromTok.decimals);
  const balance = mainnet && connected ? balanceOf(from, assets) : null;
  const heldTo = mainnet && connected ? balanceOf(to, assets) : null;
  const max = balance === null ? null : from === ADA ? clampZero(((balance - ADA_RESERVE) * 1000n) / 1001n) : balance;
  const over = units !== null && balance !== null && units > balance;

  const req: QuoteRequest | null = useMemo(
    () => (units && units > 0n ? { from, to, amount: unitsToText(units, fromTok.decimals), slippage } : null),
    [from, to, units, fromTok.decimals, slippage],
  );
  const reqKey = req ? `${req.from}|${req.to}|${req.amount}|${req.slippage}` : "";

  // A new quote whenever the inputs settle, and again every 20 s while the tab is in view.
  useEffect(() => {
    setNetworkFee(null);
    setPicked(null);
    if (!req) {
      setQ({ kind: "idle" });
      return;
    }
    const ac = new AbortController();
    setQ((s) => ({ kind: "loading", last: s.kind === "ok" ? s.options : s.kind === "loading" ? s.last : null }));
    const t = setTimeout(() => {
      compareDexes(req, ac.signal)
        .then((options) => !ac.signal.aborted && setQ({ kind: "ok", options, at: Date.now() }))
        .catch((e) => !ac.signal.aborted && setQ({ kind: "error", message: e instanceof Error ? e.message : String(e) }));
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reqKey stands for req
  }, [reqKey]);
  // The periodic refresh keeps the user's pick and the last figures on screen.
  useEffect(() => {
    if (!req || refresh === 0) return;
    const ac = new AbortController();
    compareDexes(req, ac.signal)
      .then((options) => !ac.signal.aborted && setQ({ kind: "ok", options, at: Date.now() }))
      .catch(() => {});
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reqKey stands for req
  }, [refresh]);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && setRefresh((n) => n + 1), QUOTE_REFRESH_MS);
    return () => clearInterval(t);
  }, []);

  const options = (q.kind === "ok" ? q.options : q.kind === "loading" ? q.last : null)?.filter(
    (o) => o.quote.token_in === from && o.quote.token_out === to,
  ) ?? null;
  const selected = options?.find((o) => o.id === picked) ?? options?.[0] ?? null;
  const quote = selected?.quote ?? null;
  const fresh = q.kind === "ok" && quote !== null;

  const pickFrom = (unit: string) => {
    if (unit === from) return;
    setFrom(unit);
    // One side is always ADA, the other a stablecoin.
    if (unit === ADA) {
      if (to === ADA) setTo(from === ADA ? STABLECOINS[0]!.unit : from);
    } else setTo(ADA);
    setAmount("");
  };
  const pickTo = (unit: string) => {
    if (unit === to) return;
    setTo(unit);
    if (unit === ADA) {
      if (from === ADA) setFrom(to === ADA ? STABLECOINS[0]!.unit : to);
    } else setFrom(ADA);
  };
  const flip = () => {
    setFrom(to);
    setTo(from);
    setAmount(quote && fresh ? trimDecimals(quote.amount_out, toTok.decimals) : "");
  };

  const swap = async () => {
    if (!req || !selected || connection.kind === "none") return;
    setDone(null);
    const sender = connection.address;
    const choice = selected;
    // The same protocol filter as the chosen row, so the transaction follows the route the user picked.
    const routed: QuoteRequest = { ...req, include: choice.include };
    let used: Quote | null = null;
    const hash = await run(`Swap ${tick(req.from)} for ${tick(req.to)}`, async () => {
      // Quote again right before building, so the minimum matches the pools as they are now.
      used = await estimate(routed);
      const fresh = used;
      if (choice.id !== "best" && !routeBrands(fresh).includes(choice.title)) {
        throw new Error(`${choice.title} no longer has a route for this amount. Pick another row.`);
      }
      setQ((s) =>
        s.kind === "ok" ? { ...s, options: s.options.map((o) => (o.id === choice.id ? { ...o, quote: fresh, brands: routeBrands(fresh) } : o)) } : s,
      );
      const cbor = await buildSwapTx(routed, sender, fresh.min_amount_out);
      const info = inspectTx(cbor);
      setNetworkFee(info.fee);
      let witnessSet = "";
      let txHash = info.hash;
      return {
        get txHash() {
          return txHash;
        },
        sign: async () => {
          witnessSet = await signWitnessSet(cbor);
        },
        submit: async () => {
          txHash = (await submitSwap(cbor, witnessSet)) || txHash;
        },
      };
    });
    const u = used as Quote | null;
    if (hash && u)
      setDone({
        hash,
        from: req.from,
        to: req.to,
        amountIn: u.amount_in,
        expected: u.amount_out,
        minOut: u.min_amount_out,
        batcher: usesBatcher(u),
        via: routeBrands(u).join(" + "),
      });
  };

  const busy = state.kind === "busy";
  const confirmed = state.kind === "done" && state.confirmed;
  const canSwap = mainnet && connected && fresh && !over && !busy && req !== null;

  return (
    <div className="mx-auto max-w-page px-4 pt-4 sm:px-5 md:pt-8">
      <div className="mx-auto w-full max-w-[500px]">
        <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
          <h1 className="text-[17px] font-semibold text-paper">Swap</h1>
          <span className="truncate text-[11.5px] text-mute">
            Compares Cardano DEXes · {mainnet ? "Mainnet" : "Mainnet prices, you are on Preprod"}
          </span>
        </div>

        <Glass lit className="overflow-hidden">
          <div className="space-y-2.5 p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-3 px-1">
              <span className="label">Slippage</span>
              <div role="group" aria-label="Slippage" className="inline-flex rounded-full border border-white/10 bg-white/[0.02] p-0.5 text-[12px]">
                {SLIPPAGES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={slippage === s}
                    onClick={() => setSlippage(s)}
                    className={`rounded-full px-2.5 py-1 transition ${slippage === s ? "bg-white/[0.08] text-paper" : "text-mute hover:text-paper"}`}
                  >
                    {s}%
                  </button>
                ))}
              </div>
            </div>

            {/* From */}
            <div className="rounded-2xl border border-white/[0.08] bg-ink/50 px-3.5 py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="label">You pay</span>
                {balance !== null && (
                  <span className="text-xs text-mute">
                    Balance <span className="num text-dim">{fmtUnits(balance, fromTok.decimals)}</span>
                    {max !== null && max > 0n && (
                      <button
                        type="button"
                        onClick={() => setAmount(unitsToText(max, fromTok.decimals))}
                        className="ml-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-azure hover:text-paper"
                      >
                        Max
                      </button>
                    )}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-center gap-3">
                <input
                  inputMode="decimal"
                  aria-label={`Amount of ${fromTok.ticker} to pay`}
                  value={amount}
                  onChange={(e) => setAmount(cleanAmount(e.target.value, fromTok.decimals))}
                  placeholder="0"
                  className="num min-w-0 flex-1 bg-transparent text-[26px] text-paper outline-none placeholder:text-faint"
                />
                <TokenSelect value={from} onChange={pickFrom} label="Token you pay" />
              </div>
              {over && <p className="mt-1 text-xs text-refused">More than your wallet holds.</p>}
              {from === ADA && max !== null && units !== null && units > max && !over && (
                <p className="mt-1 text-xs text-listed">Leave about 5 ADA in the wallet for fees and the ADA that travels with the tokens.</p>
              )}
            </div>

            <div className="relative z-10 -my-4 flex justify-center">
              <button
                type="button"
                onClick={flip}
                aria-label="Flip direction"
                className="grid h-9 w-9 place-items-center rounded-full border border-white/10 bg-panel text-dim transition hover:border-white/25 hover:text-paper"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" />
                </svg>
              </button>
            </div>

            {/* To */}
            <div className="rounded-2xl border border-white/[0.08] bg-ink/50 px-3.5 py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="label">You receive (expected)</span>
                {heldTo !== null && (
                  <span className="text-xs text-mute">
                    Balance <span className="num text-dim">{fmtUnits(heldTo, toTok.decimals)}</span>
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-center gap-3">
                <div className="num min-w-0 flex-1 truncate text-[26px] text-paper" aria-live="polite">
                  {quote && req ? fmtDecimal(quote.amount_out) : <span className="text-faint">0</span>}
                </div>
                <TokenSelect value={to} onChange={pickTo} label="Token you receive" />
              </div>
            </div>

            <DexOptions
              q={q}
              options={options}
              selected={selected}
              onPick={(id) => {
                setPicked(id);
                setNetworkFee(null);
              }}
              to={to}
            />

            <QuoteDetails q={q} option={selected} from={from} to={to} slippage={slippage} networkFee={networkFee} />

            {mainnet ? (
              connected ? (
                <Button size="lg" className="w-full" onClick={() => void swap()} disabled={!canSwap}>
                  {busy ? <Spinner /> : null}
                  {req
                    ? `Swap ${fmtDecimal(req.amount)} ${fromTok.ticker} for ${toTok.ticker}`
                    : "Enter an amount"}
                </Button>
              ) : (
                <Button size="lg" className="w-full" onClick={() => setConnectOpen(true)}>
                  Connect a wallet to swap
                </Button>
              )
            ) : (
              <Button size="lg" className="w-full" onClick={() => switchNetwork("mainnet")}>
                Switch to Mainnet to swap
              </Button>
            )}
            <TxStatus state={state} />
          </div>
        </Glass>

        {done && (
          <div className="mt-5">
            <Glass className="overflow-hidden">
              <GlassHead
                title="Your swap"
                right={
                  confirmed ? (
                    <Pill tone="live">confirmed</Pill>
                  ) : (
                    <Pill tone="listed" dot>
                      pending
                    </Pill>
                  )
                }
              />
              <div className="space-y-4 p-5 text-sm text-dim">
                <p>
                  Paid <span className="num text-paper">{fmtDecimal(done.amountIn)}</span> {tick(done.from)} for about{" "}
                  <span className="num text-paper">{fmtDecimal(done.expected)}</span> {tick(done.to)} via {done.via}, never
                  less than <span className="num text-paper">{fmtDecimal(done.minOut)}</span>.
                </p>
                <div>
                  <div className="label !text-[10px]">Transaction</div>
                  <a
                    href={explorer.tx(done.hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 block break-all font-mono text-[12px] text-azure hover:underline"
                  >
                    {done.hash}
                  </a>
                  <span className="mt-1 block text-xs text-mute">
                    {confirmed ? "In a block. Cardanoscan can take a moment to show it." : "Waiting for a block, usually under a minute."}
                  </span>
                </div>
                {done.batcher && (
                  <p className="text-xs leading-relaxed text-mute">
                    Part of this route is an order that a DEX batcher fills after the transaction is in a block, usually
                    within a few minutes. The {tick(done.to)} and the refundable deposit arrive then.
                  </p>
                )}
                {confirmed && (
                  <div className="flex flex-wrap gap-3">
                    <Button to="/create" size="sm">
                      Create a stream with it
                    </Button>
                    <Button to="/payroll" size="sm" variant="secondary">
                      Run payroll
                    </Button>
                  </div>
                )}
              </div>
            </Glass>
          </div>
        )}
      </div>

      <div className="mt-12 space-y-6">
        {!mainnet && (
          <Notice
            tone="warn"
            title="Swaps use Mainnet liquidity"
            action={
              <Button size="sm" onClick={() => switchNetwork("mainnet")}>
                Switch to Mainnet
              </Button>
            }
          >
            Preprod has no real stablecoins or DEX pools. The quotes above are live Mainnet prices.
          </Notice>
        )}

        <section>
          <h2 className="label px-1">How a swap works</h2>
          <ol className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Compare", "Each Cardano DEX quotes the same swap through the Minswap aggregator. You pick a row."],
              ["Build", "The aggregator builds the transaction for your address, held to the DEX you picked."],
              ["Sign", "Your wallet shows it and you sign. If you decline, nothing moves."],
              ["Settle", "It is submitted. If the price moves past your slippage, it does not fill at the worse price."],
            ].map(([t, d], i) => (
              <li key={t}>
                <Glass className="h-full p-5">
                  <span className="num text-[12px] text-azure">{String(i + 1).padStart(2, "0")}</span>
                  <div className="mt-2 text-[15px] font-semibold text-paper">{t}</div>
                  <p className="mt-1.5 text-sm leading-relaxed text-dim">{d}</p>
                </Glass>
              </li>
            ))}
          </ol>
          <p className="mt-3 px-1 text-xs text-mute">
            Leftur adds no fee and never holds your funds. {STABLECOINS.map((s) => s.ticker).join(", ")} are matched by
            full policy id and asset name, never by ticker.
          </p>
        </section>

        <section>
          <h2 className="label px-1">Why swap here</h2>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <Glass className="p-5">
              <div className="text-[15px] font-semibold text-paper">Pay in dollars</div>
              <p className="mt-1.5 text-sm leading-relaxed text-dim">
                A DAO swaps ADA for USDM once, then locks it in a{" "}
                <Link to="/create" className="text-azure hover:underline">
                  stablecoin stream
                </Link>{" "}
                or a{" "}
                <Link to="/payroll" className="text-azure hover:underline">
                  payroll run
                </Link>
                .
              </p>
            </Glass>
            <Glass className="p-5">
              <div className="text-[15px] font-semibold text-paper">Back to ADA</div>
              <p className="mt-1.5 text-sm leading-relaxed text-dim">
                A seller paid in stablecoins for a stream turns them back into ADA here.
              </p>
            </Glass>
          </div>
        </section>
      </div>
      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} />}
    </div>
  );
}

function TokenSelect({ value, onChange, label }: { value: string; onChange: (unit: string) => void; label: string }) {
  // The list is drawn on the page body (the swap card clips what overflows it), under the button.
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const open = at !== null;
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const cur = SWAP_TOKENS.find((t) => t.unit === value) ?? SWAP_TOKENS[0]!;
  const toggle = () => {
    if (open || !box.current) return setAt(null);
    const r = box.current.getBoundingClientRect();
    setAt({ top: r.bottom + 8, right: window.innerWidth - r.right });
  };
  useEffect(() => {
    if (!open) return;
    const close = () => setAt(null);
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !list.current?.contains(t)) close();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        aria-label={`${label}: ${cur.ticker}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
        className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-1.5 pr-3 text-[15px] font-medium text-paper transition hover:border-white/25"
      >
        <CoinMark ticker={cur.ticker} size={26} />
        <span>{cur.ticker}</span>
        <svg viewBox="0 0 16 16" className={`h-3.5 w-3.5 text-mute transition ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {at &&
        createPortal(
          <div
            ref={list}
            role="listbox"
            aria-label={label}
            style={{ position: "fixed", top: at.top, right: at.right }}
            className="z-[60] w-60 overflow-hidden rounded-2xl border border-white/10 bg-[#0d111b] p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)]"
          >
            {SWAP_TOKENS.map((t) => (
              <button
                key={t.unit}
                type="button"
                role="option"
                aria-selected={t.unit === value}
                onClick={() => {
                  onChange(t.unit);
                  setAt(null);
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition ${
                  t.unit === value ? "bg-cobalt/[0.14]" : "hover:bg-white/[0.05]"
                }`}
              >
                <CoinMark ticker={t.ticker} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-paper">{t.ticker}</span>
                  <span className="block truncate text-xs text-mute">
                    {t.unit === "lovelace" ? "Cardano" : `${t.name} · USD stablecoin`}
                  </span>
                </span>
                {t.unit === value && <span className="text-xs text-azure">✓</span>}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}


/** Smooth open/close by animating the grid row from 0fr to 1fr; instant when the user prefers less motion. */
function Collapse({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  return (
    <div
      id={id}
      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
      aria-hidden={!open}
      inert={!open}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 12 12" className={`h-2.5 w-2.5 transition motion-reduce:transition-none ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M2.5 4.5 6 8l3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A small ring that empties until the next quote refresh. */
function RefreshRing({ at, ms, busy }: { at: number; ms: number; busy: boolean }) {
  const ref = useRef<SVGCircleElement>(null);
  const C = 2 * Math.PI * 6;
  useEffect(() => {
    const el = ref.current;
    if (!el || busy || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const a = el.animate([{ strokeDashoffset: "0" }, { strokeDashoffset: String(C) }], { duration: ms, fill: "forwards" });
    return () => a.cancel();
  }, [at, ms, busy, C]);
  return (
    <span title={busy ? "Updating quotes" : `Quotes refresh every ${ms / 1000} s`} className="inline-grid h-4 w-4 place-items-center">
      <svg viewBox="0 0 16 16" className={`h-4 w-4 -rotate-90 ${busy ? "animate-spin" : ""}`} aria-hidden>
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="2" />
        <circle ref={ref} cx="8" cy="8" r="6" fill="none" stroke="#8ea9ff" strokeWidth="2" strokeDasharray={busy ? `${C / 3} ${C}` : String(C)} strokeLinecap="round" />
      </svg>
    </span>
  );
}

/** One line under the amounts (rate, minimum, fee), with a toggle for the full breakdown. */
function QuoteDetails({
  q,
  option,
  from,
  to,
  slippage,
  networkFee,
}: {
  q: QuoteState;
  option: RouteOption | null;
  from: string;
  to: string;
  slippage: number;
  networkFee: bigint | null;
}) {
  const [open, setOpen] = useState(false);
  if (q.kind === "idle" || q.kind === "error" || !option) return null;
  const quote = option.quote;
  const fi = tick(from);
  const ti = tick(to);
  const inN = Number(quote.amount_in);
  const outN = Number(quote.amount_out);
  const impact = quote.avg_price_impact ?? 0;
  const aggFee = Number(quote.aggregator_fee ?? 0);
  const dexFee = Number(quote.total_dex_fee ?? 0);
  const deposit = Number(quote.deposits ?? 0);
  const adaSide = from === ADA ? inN : outN;
  const feeShare = adaSide > 0 ? (aggFee / adaSide) * 100 : 0;
  const paths = quote.paths?.length ?? 0;
  const busy = q.kind === "loading";

  return (
    <div>
      <div className="flex items-center gap-2 px-1 text-[12px] text-mute">
        <RefreshRing at={q.kind === "ok" ? q.at : 0} ms={QUOTE_REFRESH_MS} busy={busy} />
        <span className="min-w-0 flex-1 truncate tabular-nums">
          1 {fi} = {fmtDecimal(inN > 0 ? outN / inN : 0, 4)} {ti} · min {fmtDecimal(quote.min_amount_out, 2)} · fee{" "}
          {fmtDecimal(aggFee + dexFee, 2)} ADA
        </span>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="swap-details"
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-dim hover:text-paper"
        >
          Details <Chevron open={open} />
        </button>
      </div>
      <Collapse open={open} id="swap-details">
        <div className="mt-2 rounded-xl border border-white/[0.07] bg-white/[0.015] px-3.5 py-2 text-[12.5px]">
          <dl className="divide-y divide-white/[0.05]">
            <Row k="Expected" v={`${fmtDecimal(quote.amount_out)} ${ti}`} />
            <Row k={`Minimum at ${slippage}%`} v={`${fmtDecimal(quote.min_amount_out)} ${ti}`} />
            <Row k="Price impact" v={`${impact.toFixed(2)}%`} tone={impact > 5 ? "bad" : impact > 2 ? "warn" : undefined} />
            <Row k="Route" v={<span className="font-sans">{option.brands.join(" + ")}{paths > 1 ? `, ${paths} paths` : ""}</span>} />
            <Row k={`Minswap fee (${quote.aggregator_fee_percent ?? 0.1}%, min ${MIN_AGGREGATOR_FEE_ADA})`} v={`${fmtDecimal(aggFee)} ADA`} />
            {dexFee > 0 && <Row k="DEX batcher fee" v={`${fmtDecimal(dexFee)} ADA`} />}
            {deposit > 0 && <Row k="Deposit, returned" v={`${fmtDecimal(deposit)} ADA`} />}
            <Row k="Network fee" v={networkFee !== null ? `${fmtUnits(networkFee, 6)} ADA` : <span className="font-sans text-mute">shown once built</span>} />
            <Row k="Leftur fee" v="none" />
          </dl>
          <p className="mt-1.5 pb-1 text-[11px] leading-relaxed text-faint">
            Pool fees ({fmtDecimal(quote.total_lp_fee)} {fi}) are inside the price.
            {to !== ADA && " About 1.2 ADA rides with the tokens and stays yours."}
            {feeShare > 2 && ` The ${MIN_AGGREGATOR_FEE_ADA} ADA minimum is ${feeShare.toFixed(1)}% of this swap.`}
          </p>
        </div>
      </Collapse>
      {impact > 2 && (
        <p className="mt-1.5 px-1 text-[11.5px] text-listed">Price impact {impact.toFixed(1)}%. A smaller swap gets a better price.</p>
      )}
    </div>
  );
}

function Row({ k, v, tone }: { k: string; v: ReactNode; tone?: "warn" | "bad" }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-mute">{k}</dt>
      <dd className={`num min-w-0 text-right ${tone === "bad" ? "text-refused" : tone === "warn" ? "text-listed" : "text-paper"}`}>{v}</dd>
    </div>
  );
}

function clampZero(v: bigint) {
  return v > 0n ? v : 0n;
}

/** Decimal text cut to `decimals` fraction digits, for the amount field after a flip. */
function trimDecimals(text: string, decimals: number) {
  const [w = "0", f = ""] = text.split(".");
  const frac = f.slice(0, decimals).replace(/0+$/, "");
  return frac ? `${w}.${frac}` : w;
}

// Each DEX's own logo, served from public/logos/dex. Sources: the projects' official GitHub org
// avatars (github.com/minswap, SundaeSwap-finance, WingRiders, splashprotocol, vyfi,
// MuesliSwapTeam, danogo-io) and, for CSwap, the apple-touch-icon of cswap.fi. Checked by eye.
const DEX_LOGO: Record<string, string> = {
  Minswap: "/logos/dex/minswap.png",
  SundaeSwap: "/logos/dex/sundaeswap.png",
  WingRiders: "/logos/dex/wingriders.png",
  Splash: "/logos/dex/splash.jpg",
  CSwap: "/logos/dex/cswap.jpg",
  VyFi: "/logos/dex/vyfi.png",
  MuesliSwap: "/logos/dex/muesliswap.png",
  Danogo: "/logos/dex/danogo.jpg",
};

/** The DEX's logo, or its initials when the aggregator names a protocol we have no logo for. */
function DexBadge({ name, size = 22 }: { name: string; size?: number }) {
  const src = DEX_LOGO[name];
  if (src)
    return (
      <img
        src={src}
        alt=""
        title={name}
        width={size}
        height={size}
        loading="lazy"
        className="shrink-0 rounded-full ring-1 ring-white/15"
        style={{ width: size, height: size }}
      />
    );
  return (
    <span
      title={name}
      className="grid shrink-0 place-items-center rounded-full border border-white/20 bg-white/[0.06] font-mono text-[9px] font-semibold text-dim"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

/** Title of a route row: the aggregator's split route is named as such, a single-DEX route by its DEX. */
const optionTitle = (o: RouteOption) => (o.best && o.brands.length > 1 ? "Best route (split)" : o.title);

function OptionLine({ o, ti, compact }: { o: RouteOption; ti: string; compact?: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      <span className="flex shrink-0 -space-x-1.5">
        {o.brands.slice(0, 3).map((b) => (
          <DexBadge key={b} name={b} />
        ))}
      </span>
      <span className="min-w-0 flex-1 truncate text-[13.5px] text-paper">
        {optionTitle(o)}
        {compact && o.brands.length > 1 && <span className="text-mute"> · {o.brands.join(" + ")}</span>}
      </span>
      <span className="num shrink-0 text-[13.5px] text-paper">
        {fmtDecimal(o.quote.amount_out, 4)} <span className="text-mute">{ti}</span>
      </span>
    </span>
  );
}

/**
 * The chosen route as one line, and a toggle that opens every DEX's quote, ranked by what you
 * receive after DEX batcher fees.
 */
function DexOptions({
  q,
  options,
  selected,
  onPick,
  to,
}: {
  q: QuoteState;
  options: RouteOption[] | null;
  selected: RouteOption | null;
  onPick: (id: string) => void;
  to: string;
}) {
  const [open, setOpen] = useState(false);
  if (q.kind === "idle") return null;
  if (q.kind === "error")
    return (
      <Notice tone="error" title="No quote">
        {q.message}
      </Notice>
    );
  if (!options || !options.length || !selected)
    return (
      <div className="flex h-[42px] items-center gap-2.5 rounded-xl border border-white/[0.07] px-3.5 text-[12.5px] text-mute">
        <Spinner /> Comparing Cardano DEXes…
      </div>
    );
  const ti = tick(to);
  const top = options[0]!;
  const brands = new Set(options.flatMap((o) => o.brands));
  const meta = (o: RouteOption) => {
    const fee = Number(o.quote.total_dex_fee || 0);
    const dep = Number(o.quote.deposits || 0);
    return `impact ${o.quote.avg_price_impact.toFixed(2)}% · ${fee > 0 ? `batcher fee ${fmtDecimal(fee)} ADA${dep > 0 ? `, ${fmtDecimal(dep)} ADA deposit returned` : ""}` : "no batcher fee"}${o.brands.length > 1 ? ` · ${o.brands.join(" + ")}` : ""}`;
  };
  return (
    <div>
      <div className="flex items-center gap-2 rounded-xl border border-cobalt/40 bg-cobalt/[0.07] px-3.5 py-2.5" title={meta(selected)}>
        <OptionLine o={selected} ti={ti} compact />
        {selected === top && <Pill tone="live">best</Pill>}
      </div>
      <div className="mt-1 flex items-center justify-between gap-3 px-1">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="swap-quotes"
          className="inline-flex items-center gap-1.5 rounded-full py-1 text-[12px] text-azure hover:text-paper"
        >
          {open ? "Hide" : `Compare ${options.length} quote${options.length === 1 ? "" : "s"}`} <Chevron open={open} />
        </button>
        <span className="inline-flex items-center gap-1.5 text-[10.5px] text-faint">
          Quotes from <DexBadge name="Minswap" size={14} /> Minswap aggregator · {brands.size} DEX{brands.size === 1 ? "" : "es"}
        </span>
      </div>
      <Collapse open={open} id="swap-quotes">
        <div className="mt-1 rounded-xl border border-white/[0.07]">
          <div className="flex justify-between px-3.5 pb-1 pt-2 font-mono text-[9.5px] uppercase tracking-[0.12em] text-faint">
            <span>DEX</span>
            <span>You get · vs best after DEX fees</span>
          </div>
          <div role="radiogroup" aria-label="Route" className="divide-y divide-white/[0.05]">
            {options.map((o) => {
              const active = o.id === selected.id;
              const diff = top.net > 0 ? ((o.net - top.net) / top.net) * 100 : 0;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={meta(o)}
                  onClick={() => {
                    onPick(o.id);
                    setOpen(false);
                  }}
                  className={`block w-full px-3.5 py-2 text-left transition ${active ? "bg-cobalt/[0.10]" : "hover:bg-white/[0.04]"}`}
                >
                  <span className="flex items-center gap-2">
                    <OptionLine o={o} ti={ti} />
                    <span className={`num w-14 shrink-0 text-right text-[11.5px] ${o === top ? "text-stream" : "text-mute"}`}>
                      {o === top ? "best" : `${diff.toFixed(2)}%`}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate pl-[34px] text-[10.5px] text-faint">{meta(o)}</span>
                </button>
              );
            })}
          </div>
        </div>
      </Collapse>
    </div>
  );
}

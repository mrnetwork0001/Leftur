import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { config, explorer } from "../lib/config";
import { signAndSubmit, useWallet } from "../lib/wallet";
import { IconCheck, IconCross } from "./Icons";
import { Button, Display, Glass, Logo, Pill, Spinner } from "./ui";

export type TxState =
  | { kind: "idle" }
  | { kind: "busy"; label: string; stage: "build" | "sign" }
  | { kind: "done"; label: string; hash: string; confirmed?: boolean }
  | { kind: "error"; message: string; label?: string; stage?: "build" | "sign" };

/** Building, or submitted and not yet in a block: the inputs are spent, so the same action must wait. */
export const inFlight = (s: TxState) => s.kind === "busy" || (s.kind === "done" && !s.confirmed);

/** Build → sign → submit, with a status line the UI can show. */
export function useTx() {
  const { bump, provider, connection } = useWallet();
  const address = connection.kind === "none" ? null : connection.address;
  const [state, setState] = useState<TxState>({ kind: "idle" });
  const run = async (
    label: string,
    build: () => Promise<{ sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string }>,
  ) => {
    let stage: "build" | "sign" = "build";
    setState({ kind: "busy", label, stage });
    try {
      const built = await build();
      stage = "sign";
      setState({ kind: "busy", label, stage });
      const hash = await signAndSubmit(built);
      setState({ kind: "done", label, hash });
      // A block takes 20 to 90 seconds. Poll until the transaction is in one, then refetch
      // (twice: indexers can serve the transaction before the UTxOs it made).
      let tries = 0;
      // In a block once the provider shows it: either an output of it at the wallet (the change),
      // or the transaction itself (404 until then). Ask both each round and take the first.
      const seen = async () => {
        if (!provider) throw new Error("no provider");
        const checks: Promise<unknown>[] = [provider.fetchTxInfo(hash)];
        if (address)
          checks.push(
            provider.fetchAddressUTxOs(address).then((utxos) => {
              if (!utxos.some((u) => u.input.txHash === hash)) throw new Error("not yet");
            }),
          );
        await Promise.any(checks);
      };
      const poll = () => {
        tries += 1;
        seen()
          .then(() => {
            setState((s) => (s.kind === "done" && s.hash === hash ? { ...s, confirmed: true } : s));
            // The indexer can serve the spent vault or listing for a few more seconds after the
            // wallet sees its change, so read again a few times over the next half minute.
            bump();
            for (const ms of [4_000, 10_000, 20_000, 35_000]) setTimeout(bump, ms);
          })
          .catch(() => {
            if (tries < 100) setTimeout(poll, 3_000);
            else bump();
          });
      };
      setTimeout(poll, 5_000);
      return hash;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setState({ kind: "error", label, stage, message: message.length > 400 ? `${message.slice(0, 400)}…` : message });
      return null;
    }
  };
  return { state, run, reset: () => setState({ kind: "idle" }) };
}

// ---------------------------------------------------------------- the modal

type StepState = "done" | "active" | "todo" | "failed";

function Step({ n, state, title, note }: { n: number; state: StepState; title: string; note: string }) {
  const ring = {
    done: "border-stream/40 bg-stream/10 text-stream",
    active: "border-cobalt/60 bg-cobalt/15 text-azure",
    todo: "border-white/10 bg-white/[0.02] text-faint",
    failed: "border-refused/40 bg-refused/10 text-refused",
  }[state];
  return (
    <li className="flex items-start gap-3.5">
      <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border font-mono text-[11px] ${ring}`}>
        {state === "done" ? <IconCheck /> : state === "failed" ? <IconCross /> : state === "active" ? <Spinner /> : n}
      </span>
      <span className="min-w-0">
        <span className={`block text-[14.5px] ${state === "todo" ? "text-mute" : "text-paper"}`}>{title}</span>
        <span className="block text-xs leading-relaxed text-mute">{note}</span>
      </span>
    </li>
  );
}

function useElapsed(running: boolean, key: string) {
  const [s, setS] = useState(0);
  useEffect(() => {
    setS(0);
    if (!running) return;
    const t0 = Date.now();
    const t = setInterval(() => setS(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running, key]);
  return s;
}

/** The transaction as a dialog: where it is in build → sign → block → confirmed, its hash and its explorer link. */
function TxModal({ state, onClose }: { state: Exclude<TxState, { kind: "idle" }>; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const hash = state.kind === "done" ? state.hash : null;
  const waiting = state.kind === "done" && !state.confirmed;
  const elapsed = useElapsed(waiting, hash ?? "");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const label = state.label ?? "Transaction";
  const failedAt = state.kind === "error" ? (state.stage ?? "build") : null;
  // Position in the four steps: 0 build, 1 sign, 2 block, 3 confirmed (4 = all done).
  const at = state.kind === "busy" ? (state.stage === "build" ? 0 : 1) : state.kind === "done" ? (state.confirmed ? 4 : 2) : failedAt === "build" ? 0 : 1;
  const step = (i: number): StepState =>
    state.kind === "error" && i === at ? "failed" : i < at ? "done" : i === at ? "active" : "todo";
  const accent = state.kind === "error" ? "not sent." : state.kind === "done" && state.confirmed ? "confirmed." : "in progress.";

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center bg-ink/75 p-4 backdrop-blur-md sm:items-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-title"
    >
      <div className="max-h-full w-full max-w-[460px] animate-rise overflow-y-auto rounded-[18px]" onClick={(e) => e.stopPropagation()}>
        <Glass lit className="overflow-hidden">
          <div className="flex items-start justify-between gap-4 px-6 pb-1 pt-6">
            <div className="min-w-0">
              <div className="flex items-center gap-3">
                <Logo withWord={false} />
                <Pill tone={config.testnet ? "listed" : "live"} dot>
                  {config.network}
                </Pill>
              </div>
              <Display as="h2" className="mt-5 text-[28px] leading-tight" accent={accent}>
                <span id="tx-title">{label}</span>
              </Display>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="-mr-2 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-mute transition hover:bg-white/[0.06] hover:text-paper"
            >
              <IconCross />
            </button>
          </div>

          <ol className="space-y-4 px-6 pb-2 pt-5">
            <Step n={1} state={step(0)} title="Build the transaction" note="The validators are evaluated here first; a transaction they would refuse is never sent." />
            <Step n={2} state={step(1)} title="Sign and submit" note="Approve it in your wallet. Nothing leaves before you do." />
            <Step
              n={3}
              state={step(2)}
              title="Wait for a block"
              note={waiting ? `Submitted ${elapsed}s ago. A block usually takes under a minute.` : "The network includes it in a block."}
            />
            <Step n={4} state={at === 4 ? "done" : "todo"} title="Confirmed on chain" note="This page refreshes with the new state." />
          </ol>

          {state.kind === "error" && (
            <div className="mx-6 mt-3 rounded-2xl border border-refused/30 bg-refused/[0.06] px-4 py-3 text-sm text-refused">
              <div className="label !text-refused/80">{failedAt === "build" ? "not built" : "not signed or not accepted"}</div>
              <div className="mt-1 break-words">{state.message}</div>
              <div className="mt-2 text-xs text-refused/80">Nothing was submitted. No funds moved.</div>
            </div>
          )}

          {hash && (
            <div className="mx-6 mt-3 rounded-2xl border border-white/[0.07] bg-ink/60 px-4 py-3">
              <div className="label !text-[10px]">Transaction hash</div>
              <div className="mt-1.5 break-all font-mono text-[11.5px] leading-relaxed text-dim">{hash}</div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
                <a href={explorer.tx(hash)} target="_blank" rel="noreferrer" className="text-azure hover:underline">
                  View on Cardanoscan ↗
                </a>
                <button
                  className="font-mono uppercase tracking-[0.12em] text-mute hover:text-paper"
                  onClick={() => {
                    void navigator.clipboard.writeText(hash);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? "copied" : "copy hash"}
                </button>
              </div>
            </div>
          )}

          <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/[0.06] px-6 py-4">
            <span className="text-xs text-mute">
              {state.kind === "busy" && "Keep this tab open until you have signed."}
              {waiting && "You can close this. The transaction carries on."}
              {state.kind === "done" && state.confirmed && "Done. The explorer can take a moment to show it."}
              {state.kind === "error" && "Change the inputs and try again."}
            </span>
            <Button variant={state.kind === "done" && state.confirmed ? "primary" : "secondary"} size="sm" onClick={onClose}>
              {state.kind === "done" && state.confirmed ? "Done" : "Close"}
            </Button>
          </div>
        </Glass>
      </div>
    </div>,
    document.body,
  );
}

/** The inline record under a button, plus the dialog that opens whenever a transaction starts. */
export function TxStatus({ state }: { state: TxState }) {
  const [open, setOpen] = useState(false);
  // The record the visitor closed. A new run is a new state object, so it shows again.
  const [dismissed, setDismissed] = useState<TxState | null>(null);
  // A new run opens the dialog again, even if the last one was closed.
  useEffect(() => {
    if (state.kind === "busy") setOpen(true);
    if (state.kind === "idle") setOpen(false);
  }, [state.kind]);
  // Declining in the wallet needs no follow-up, so that note clears itself once its dialog is closed.
  const declined = state.kind === "error" && state.message.startsWith("You declined");
  useEffect(() => {
    if (!declined || open) return;
    const t = window.setTimeout(() => setDismissed(state), 6_000);
    return () => window.clearTimeout(t);
  }, [declined, open, state]);

  if (state.kind === "idle" || dismissed === state) return null;
  const modal = open && <TxModal state={state} onClose={() => setOpen(false)} />;
  const details = (
    <button className="ml-2 font-mono text-[10.5px] uppercase tracking-[0.12em] underline-offset-2 hover:underline" onClick={() => setOpen(true)}>
      details
    </button>
  );

  if (state.kind === "busy")
    return (
      <div className="mt-4 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-dim">
        {modal}
        <Spinner />
        <span>
          {state.label}: {state.stage === "build" ? "building" : "check your wallet to sign"}.{details}
        </span>
      </div>
    );
  if (state.kind === "done")
    return (
      <div className="mt-4 rounded-2xl border border-stream/30 bg-stream/[0.06] px-4 py-3 text-sm text-stream">
        {modal}
        <div className="label !text-stream/80">{state.confirmed ? "confirmed" : "submitted"}</div>
        <div className="mt-1">
          {state.confirmed
            ? `${state.label} is confirmed on chain.`
            : `${state.label} is on its way. Waiting for a block, usually under a minute.`}{" "}
          <a href={explorer.tx(state.hash)} target="_blank" rel="noreferrer" className="font-mono underline">
            {state.hash.slice(0, 16)}… ↗
          </a>
          {details}
        </div>
      </div>
    );
  return (
    <div className="relative mt-4 rounded-2xl border border-refused/30 bg-refused/[0.06] py-3 pl-4 pr-10 text-sm text-refused">
      {modal}
      <button
        type="button"
        aria-label="Close"
        title="Close"
        onClick={() => setDismissed(state)}
        className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full text-refused/70 transition hover:bg-refused/10 hover:text-refused"
      >
        <IconCross className="h-3.5 w-3.5" />
      </button>
      <div className="label !text-refused/80">{state.stage === "sign" ? "not signed" : "not built"}</div>
      <div className="mt-1 break-words">
        {state.message}
        {details}
      </div>
    </div>
  );
}

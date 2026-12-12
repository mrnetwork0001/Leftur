import { useState } from "react";
import { explorer } from "../lib/config";
import { signAndSubmit, useWallet } from "../lib/wallet";

export type TxState =
  | { kind: "idle" }
  | { kind: "busy"; label: string }
  | { kind: "done"; label: string; hash: string }
  | { kind: "error"; message: string };

/** Build → sign → submit, with a status line the UI can show. */
export function useTx() {
  const { bump } = useWallet();
  const [state, setState] = useState<TxState>({ kind: "idle" });
  const run = async (
    label: string,
    build: () => Promise<{ sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string }>,
  ) => {
    setState({ kind: "busy", label });
    try {
      const hash = await signAndSubmit(await build());
      setState({ kind: "done", label, hash });
      // Indexers take a few seconds to see a new transaction.
      setTimeout(bump, 8_000);
      setTimeout(bump, 25_000);
      return hash;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setState({ kind: "error", message: message.length > 400 ? `${message.slice(0, 400)}…` : message });
      return null;
    }
  };
  return { state, run, reset: () => setState({ kind: "idle" }) };
}

export function TxStatus({ state }: { state: TxState }) {
  if (state.kind === "idle") return null;
  if (state.kind === "busy")
    return (
      <div className="mt-4 flex items-center gap-2 rounded-xl border border-line bg-raised px-4 py-3 text-sm text-muted">
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-mint border-t-transparent" />
        {state.label}… check your wallet to sign.
      </div>
    );
  if (state.kind === "done")
    return (
      <div className="mt-4 rounded-xl border border-mint/30 bg-mint/5 px-4 py-3 text-sm text-mint">
        {state.label} submitted.{" "}
        <a href={explorer.tx(state.hash)} target="_blank" rel="noreferrer" className="font-mono underline">
          {state.hash.slice(0, 16)}… ↗
        </a>
      </div>
    );
  return (
    <div className="mt-4 break-words rounded-xl border border-rose/30 bg-rose/5 px-4 py-3 text-sm text-rose">
      {state.message}
    </div>
  );
}

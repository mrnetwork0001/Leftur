import { useState } from "react";
import { explorer } from "../lib/config";
import { signAndSubmit, useWallet } from "../lib/wallet";
import { Spinner } from "./ui";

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
      <div className="mt-4 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-dim">
        <Spinner />
        {state.label}: building, then check your wallet to sign.
      </div>
    );
  if (state.kind === "done")
    return (
      <div className="mt-4 rounded-2xl border border-stream/30 bg-stream/[0.06] px-4 py-3 text-sm text-stream">
        <div className="label !text-stream/80">submitted</div>
        <div className="mt-1">
          {state.label} is on its way.{" "}
          <a href={explorer.tx(state.hash)} target="_blank" rel="noreferrer" className="font-mono underline">
            {state.hash.slice(0, 16)}… ↗
          </a>
        </div>
      </div>
    );
  return (
    <div className="mt-4 rounded-2xl border border-refused/30 bg-refused/[0.06] px-4 py-3 text-sm text-refused">
      <div className="label !text-refused/80">not built</div>
      <div className="mt-1 break-words">{state.message}</div>
    </div>
  );
}

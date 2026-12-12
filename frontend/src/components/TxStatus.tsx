import { useState } from "react";
import { explorer } from "../lib/config";
import { signAndSubmit, useWallet } from "../lib/wallet";
import { Spinner } from "./ui";

export type TxState =
  | { kind: "idle" }
  | { kind: "busy"; label: string }
  | { kind: "done"; label: string; hash: string; confirmed?: boolean }
  | { kind: "error"; message: string };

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
    setState({ kind: "busy", label });
    try {
      const hash = await signAndSubmit(await build());
      setState({ kind: "done", label, hash });
      // A block takes 20 to 90 seconds. Poll until the transaction is in one, then refetch
      // (twice: indexers can serve the transaction before the UTxOs it made).
      let tries = 0;
      // In a block once the wallet holds an output of it (the change). Asking for the transaction
      // itself answers 404 until then, so that is only the fallback after a minute.
      const seen = async () => {
        if (!provider) throw new Error("no provider");
        if (address && tries <= 12) {
          const utxos = await provider.fetchAddressUTxOs(address);
          if (!utxos.some((u) => u.input.txHash === hash)) throw new Error("not yet");
        } else await provider.fetchTxInfo(hash);
      };
      const poll = () => {
        tries += 1;
        seen()
          .then(() => {
            setState((s) => (s.kind === "done" && s.hash === hash ? { ...s, confirmed: true } : s));
            bump();
            setTimeout(bump, 10_000);
          })
          .catch(() => {
            if (tries < 60) setTimeout(poll, 5_000);
            else bump();
          });
      };
      setTimeout(poll, 8_000);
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
        <div className="label !text-stream/80">{state.confirmed ? "confirmed" : "submitted"}</div>
        <div className="mt-1">
          {state.confirmed
            ? `${state.label} is confirmed on chain.`
            : `${state.label} is on its way. Waiting for a block, usually under a minute.`}{" "}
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

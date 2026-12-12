import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card, StreamBar } from "../components/ui";
import { TxStatus, useTx } from "../components/TxStatus";
import { useWallet } from "../lib/wallet";

const CREATE_FEE_BPS = 25;
const DAY = 86_400_000;

function toLocalInput(ms: number) {
  const d = new Date(ms - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

export function Create() {
  const { connection, leftur, live } = useWallet();
  const { state, run } = useTx();
  const [recipient, setRecipient] = useState("");
  const [asset, setAsset] = useState("ADA");
  const [amount, setAmount] = useState("1000");
  const [start, setStart] = useState(() => toLocalInput(Date.now() + 10 * 60_000));
  const [end, setEnd] = useState(() => toLocalInput(Date.now() + 180 * DAY));
  const [label, setLabel] = useState("Contributor stream");

  const summary = useMemo(() => {
    const amt = Number(amount) || 0;
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    const days = (e - s) / DAY;
    return {
      amt,
      fee: (amt * CREATE_FEE_BPS) / 10_000,
      days,
      perDay: days > 0 ? amt / days : 0,
      valid: amt > 0 && e > s,
      start: s,
      end: e,
    };
  }, [amount, start, end]);

  const submit = () => {
    if (!leftur) return;
    void run("Stream creation", async () => {
      const r = await leftur.createStream({
        unit: "lovelace",
        amount: BigInt(Math.round(summary.amt * 1e6)),
        start: summary.start,
        end: summary.end,
        recipient: recipient.trim() || undefined,
      });
      return r.built;
    });
  };

  return (
    <div className="mx-auto max-w-page px-5 py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Create a vesting stream</h1>
      <p className="mt-2 max-w-2xl text-muted">
        Lock ADA or a native asset into a linear vesting vault and mint the Position NFT that controls it. You can
        send the NFT to a contributor or keep it and list it later.
      </p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card className="p-6">
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Field label="Stream label" hint="Stored off-chain for display only.">
              <input value={label} onChange={(e) => setLabel(e.target.value)} className={input} />
            </Field>
            <div className="grid gap-5 sm:grid-cols-[1fr_140px]">
              <Field label="Amount to lock">
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  className={`${input} num`}
                />
              </Field>
              <Field label="Asset">
                <select value={asset} onChange={(e) => setAsset(e.target.value)} className={input}>
                  <option>ADA</option>
                  <option value="native" disabled>
                    Native asset (SDK only)
                  </option>
                </select>
              </Field>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Vesting starts">
                <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className={input} />
              </Field>
              <Field label="Fully vested at">
                <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} className={input} />
              </Field>
            </div>
            <Field label="Send the Position NFT to (optional)" hint="Leave empty to keep it in your own wallet.">
              <input
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="addr_test1…"
                className={`${input} font-mono`}
              />
            </Field>
            <Button
              type="submit"
              className="w-full py-3"
              disabled={!summary.valid || connection.kind === "none" || !live || state.kind === "busy"}
            >
              {!live
                ? "Available once deployed to Preprod"
                : connection.kind === "none"
                  ? "Connect a wallet to create"
                  : "Mint Position NFT & lock funds"}
            </Button>
            <TxStatus state={state} />
            {state.kind === "done" && (
              <Link to="/portfolio" className="block text-sm text-mint hover:underline">
                Go to My streams →
              </Link>
            )}
          </form>
        </Card>

        <Card className="h-fit p-6">
          <h2 className="font-semibold">Summary</h2>
          <div className="mt-5">
            <StreamBar claimedPct={0} vestedPct={0} />
            <div className="mt-2 flex justify-between text-xs text-faint">
              <span>{new Date(start).toLocaleDateString()}</span>
              <span>{new Date(end).toLocaleDateString()}</span>
            </div>
          </div>
          <dl className="mt-6 space-y-3 text-sm">
            <Line k="Locked" v={`${summary.amt.toLocaleString()} ${asset === "ADA" ? "ADA" : "tokens"}`} />
            <Line k="Duration" v={summary.days > 0 ? `${Math.round(summary.days)} days` : "—"} />
            <Line k="Unlock rate" v={summary.perDay > 0 ? `${summary.perDay.toFixed(2)} / day` : "—"} />
            <Line k="Creation fee (0.25%)" v={`${summary.fee.toLocaleString(undefined, { maximumFractionDigits: 6 })} ADA`} />
            <Line k="You receive" v="1 × Position NFT" />
          </dl>
          <p className="mt-6 text-xs leading-relaxed text-faint">
            The vault uses the contracts-library linear vesting curve. The holder of the Position NFT can claim at any
            time. 90 days after the end date, you (the creator) can recover anything still unclaimed.
          </p>
        </Card>
      </div>
    </div>
  );
}

const input =
  "w-full rounded-xl border border-line bg-ink px-3.5 py-2.5 text-sm text-fg outline-none transition placeholder:text-faint focus:border-mint/60";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{k}</dt>
      <dd className="num font-medium">{v}</dd>
    </div>
  );
}

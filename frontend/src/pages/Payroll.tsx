import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AssetPicker } from "../components/AssetPicker";
import { TxStatus, useTx } from "../components/TxStatus";
import { VestingChart } from "../components/VestingChart";
import { Button, Field, Glass, GlassHead, inputCls, KeyValue, Notice, PageHeader, Segmented } from "../components/ui";
import {
  ADA,
  addressError,
  addressPrefix,
  assetInfoOf,
  balanceOf,
  cleanAmount,
  fitAmount,
  createFee,
  feePaid,
  fmtUnits,
  heldOrAda,
  minLock,
  parseAmount,
  useWalletAssets,
} from "../lib/assets";
import { config } from "../lib/config";
import { decimalsOf } from "../lib/streams";
import { tokenReady, useTokens } from "../lib/tokens";
import { shortAddr, useWallet } from "../lib/wallet";

const DAY = 86_400_000;
/** The vault script rides in the transaction, so the 16 KB limit caps a batch well below the validator's 40. */
const MAX_ROWS = 12;

function toLocalInput(ms: number) {
  const d = new Date(ms - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

type Preset = "10m" | "30d" | "6mo" | "1y";
const PRESETS: Record<Preset, number> = { "10m": 10 * 60_000, "30d": 30 * DAY, "6mo": 182 * DAY, "1y": 365 * DAY };

type Row = { id: number; address: string; amount: string };
type Created = { unit: string; position: string; recipient: string; amount: string };

/** Lines of `address,amount` (comma, semicolon, tab or space separated). A header line is skipped. */
function parseCsv(text: string): { address: string; amount: string }[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [address = "", ...rest] = line.split(/[\s,;]+/).filter(Boolean);
      return { address: address.replace(/^["']|["']$/g, ""), amount: rest.join("").replace(/["']/g, "") };
    })
    .filter((r) => /^addr(_test)?1/.test(r.address));
}

export function Payroll() {
  const { connection, leftur, live } = useWallet();
  const { state, run } = useTx();
  const assets = useWalletAssets();
  const nextId = useRef(2);
  const [picked, setPicked] = useState(ADA);
  const [rows, setRows] = useState<Row[]>([
    { id: 0, address: "", amount: "" },
    { id: 1, address: "", amount: "" },
  ]);
  const [csvOpen, setCsvOpen] = useState(false);
  const [csv, setCsv] = useState("");
  const [csvNote, setCsvNote] = useState<string | null>(null);
  const [preset, setPreset] = useState<Preset>("30d");
  const [start, setStart] = useState(() => toLocalInput(Date.now() + 2 * 60_000));
  const [end, setEnd] = useState(() => toLocalInput(Date.now() + 2 * 60_000 + PRESETS["30d"]));
  const [created, setCreated] = useState<Created[] | null>(null);

  // A token that left the wallet (other account, spent) falls back to ADA.
  const unit = heldOrAda(picked, assets);
  const tokens = useTokens();
  const asset = assetInfoOf(unit);
  const isAda = unit === ADA;
  const show = (v: bigint) => `${fmtUnits(v, asset.decimals)} ${asset.ticker}`;

  const choose = (p: Preset) => {
    setPreset(p);
    const s = Date.now() + 2 * 60_000;
    setStart(toLocalInput(s));
    setEnd(toLocalInput(s + PRESETS[p]));
  };

  const pick = (next: string) => {
    setPicked(next);
    setRows((rs) => rs.map((r) => ({ ...r, amount: fitAmount(r.amount, decimalsOf(next)) })));
  };

  const setRow = (id: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addRow = () =>
    setRows((rs) => (rs.length >= MAX_ROWS ? rs : [...rs, { id: nextId.current++, address: "", amount: "" }]));
  const removeRow = (id: number) => setRows((rs) => (rs.length <= 1 ? rs : rs.filter((r) => r.id !== id)));

  const fillFromCsv = () => {
    const parsed = parseCsv(csv);
    if (parsed.length === 0) {
      setCsvNote("No lines with an address were found. Use one line per person: address,amount");
      return;
    }
    const kept = parsed.slice(0, MAX_ROWS);
    setRows(
      kept.map((r) => ({
        id: nextId.current++,
        address: r.address,
        amount: fitAmount(r.amount, asset.decimals),
      })),
    );
    setCsvNote(
      parsed.length > MAX_ROWS
        ? `Filled the first ${MAX_ROWS} of ${parsed.length} lines. Run the rest as a second batch.`
        : `Filled ${kept.length} ${kept.length === 1 ? "row" : "rows"}. Check them below.`,
    );
  };

  const f = useMemo(() => {
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    const checked = rows.map((r) => {
      const blank = r.address.trim() === "" && r.amount.trim() === "";
      const units = parseAmount(r.amount, asset.decimals);
      let error: string | null = null;
      if (!blank) {
        error = addressError(r.address);
        if (!error) {
          if (units === null || units <= 0n) error = "Enter an amount above zero.";
          else if (units < minLock(unit)) error = isAda ? "An ADA stream locks at least 2 ADA." : "Enter an amount above zero.";
        }
      }
      return { row: r, blank, units: error || blank ? 0n : (units ?? 0n), error };
    });
    const ready = checked.filter((c) => !c.blank && !c.error);
    const total = ready.reduce((sum, c) => sum + c.units, 0n);
    // One treasury payment, the sum of each stream's fee rounded down (as the validator computes it).
    const fee = ready.reduce((sum, c) => sum + createFee(c.units), 0n);
    // A small ADA fee is paid as a 1.5 ADA output (the ledger minimum).
    const paid = feePaid(unit, fee);
    const balance = balanceOf(unit, assets);
    let problem: string | null = null;
    // Amounts become base units with the token's decimals, so wait until they are known.
    if (!tokenReady(unit)) problem = `Reading ${asset.ticker}'s decimals from the chain.`;
    else if (checked.some((c) => c.error)) problem = "Fix the rows marked in red.";
    else if (checked.some((c) => c.blank)) problem = "Fill in or remove the empty rows.";
    else if (!(e > s)) problem = "The end must be after the start.";
    else if (balance !== null && total + paid > balance) {
      problem = `This wallet holds ${fmtUnits(balance, asset.decimals)} ${asset.ticker}. The run needs ${fmtUnits(total + paid, asset.decimals)} ${asset.ticker}${isAda ? " plus network fees and deposits" : ""}.`;
    }
    return { s, e, checked, ready, total, fee, paid, problem, valid: problem === null && ready.length > 0 };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tokens: tokenReady changed
  }, [rows, start, end, unit, isAda, asset.decimals, asset.ticker, assets, tokens]);

  const submit = async () => {
    const batch = f.ready.map((c) => ({ recipient: c.row.address.trim(), units: c.units }));
    let result: Created[] = [];
    setCreated(null);
    const hash = await run("Payroll run", async () => {
      const r = await leftur!.createStreams(
        batch.map((b) => ({ unit, amount: b.units, start: f.s, end: f.e, recipient: b.recipient })),
      );
      result = r.units.map((u, i) => ({
        unit: u,
        position: r.positions[i]!,
        recipient: batch[i]!.recipient,
        amount: show(batch[i]!.units),
      }));
      return r.built;
    });
    if (hash) setCreated(result);
  };

  const connected = connection.kind !== "none";
  const n = f.ready.length;

  return (
    <div className="mx-auto max-w-page px-5 pt-12">
      <PageHeader label="Payroll" title="Pay a whole team" accent="in one transaction.">
        Enter each person and their amount. Every recipient gets their own vesting stream and the Position NFT that
        controls it, all on one schedule, created by a single transaction with one creation fee payment.
      </PageHeader>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <Glass lit className="min-w-0 overflow-hidden" tour="payroll">
          <GlassHead title="Payroll run" meta="leftur_vault · mint CreateMany" />
          <div className="space-y-6 p-5 sm:p-6">
            <AssetPicker value={unit} onChange={pick} assets={assets} connected={connected} />

            <Field label="Duration" group>
              <Segmented<Preset>
                value={preset}
                onChange={choose}
                options={[
                  ["10m", "10 min demo"],
                  ["30d", "30 days"],
                  ["6mo", "6 months"],
                  ["1y", "1 year"],
                ]}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts">
                <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} />
              </Field>
              <Field label="Fully vested">
                <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} className={inputCls} />
              </Field>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="label">
                  Recipients · {rows.length} of {MAX_ROWS}
                </span>
                <button
                  type="button"
                  onClick={() => setCsvOpen((o) => !o)}
                  className="text-[13px] text-azure hover:text-paper"
                >
                  {csvOpen ? "Hide CSV" : "Paste CSV"}
                </button>
              </div>

              {csvOpen && (
                <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                  <textarea
                    value={csv}
                    onChange={(e) => setCsv(e.target.value)}
                    rows={5}
                    spellCheck={false}
                    aria-label="CSV lines of address,amount"
                    placeholder={`${addressPrefix()}…,${isAda ? "250" : "1000"}\n${addressPrefix()}…,${asset.decimals > 0 ? "400.5" : "2500"}`}
                    className={`${inputCls} resize-y font-mono text-[12px] leading-relaxed`}
                  />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-mute">
                      One line per person: address,amount. Amounts are in the asset picked above ({asset.ticker}).
                      Filling replaces the rows below.
                    </span>
                    <Button size="sm" variant="secondary" onClick={fillFromCsv} disabled={csv.trim() === ""}>
                      Fill rows
                    </Button>
                  </div>
                  {csvNote && <p className="mt-2 text-xs text-dim">{csvNote}</p>}
                </div>
              )}

              <ol className="mt-3 space-y-3">
                {f.checked.map((c, i) => (
                  <li key={c.row.id} className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-3">
                    <div className="grid gap-2 sm:grid-cols-[1.5rem_minmax(0,1fr)_9.5rem_auto] sm:items-center">
                      <div className="flex items-center justify-between sm:block">
                        <span className="num text-xs text-mute">{String(i + 1).padStart(2, "0")}</span>
                        <button
                          type="button"
                          onClick={() => removeRow(c.row.id)}
                          disabled={rows.length <= 1}
                          className="text-xs text-mute hover:text-refused disabled:opacity-30 sm:hidden"
                        >
                          Remove
                        </button>
                      </div>
                      <input
                        value={c.row.address}
                        onChange={(e) => setRow(c.row.id, { address: e.target.value.trim() })}
                        placeholder={`${addressPrefix()}…`}
                        aria-label={`Recipient ${i + 1} address`}
                        aria-invalid={!!c.error}
                        spellCheck={false}
                        autoComplete="off"
                        className={`${inputCls} min-w-0 font-mono text-[13px] ${c.error ? "!border-refused/50" : ""}`}
                      />
                      <div className="relative">
                        <input
                          inputMode={asset.decimals > 0 ? "decimal" : "numeric"}
                          value={c.row.amount}
                          onChange={(e) => setRow(c.row.id, { amount: cleanAmount(e.target.value, asset.decimals) })}
                          placeholder="0"
                          aria-label={`Recipient ${i + 1} amount in ${asset.ticker}`}
                          className={`${inputCls} num pr-16`}
                        />
                        <span className="absolute right-3.5 top-1/2 max-w-12 -translate-y-1/2 truncate text-xs text-mute">
                          {asset.ticker}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeRow(c.row.id)}
                        disabled={rows.length <= 1}
                        aria-label={`Remove recipient ${i + 1}`}
                        className="hidden h-9 w-9 items-center justify-center rounded-full text-lg leading-none text-mute transition hover:bg-white/[0.06] hover:text-refused disabled:opacity-30 sm:flex"
                      >
                        ×
                      </button>
                    </div>
                    {c.error && <p className="mt-2 text-xs text-refused sm:pl-8">{c.error}</p>}
                  </li>
                ))}
              </ol>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <Button size="sm" variant="secondary" onClick={addRow} disabled={rows.length >= MAX_ROWS}>
                  Add recipient
                </Button>
                <span className="text-xs text-mute">
                  Up to {MAX_ROWS} per transaction. For a larger team, run a second batch.
                </span>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-mute">
              Recovery date: 90 days after the end. After it, you as sponsor can take back anything a holder has not
              claimed. Nothing before.
            </p>

            {!live && (
              <Notice tone="warn">Add a {config.label} provider key on the Proof page to create streams on {config.label}.</Notice>
            )}
            {live && !config.testnet && (
              <Notice tone="info">Mainnet: this locks real ADA in the vaults.</Notice>
            )}
            {f.problem && rows.some((r) => r.address !== "" || r.amount !== "") && (
              <p className="text-xs text-listed">{f.problem}</p>
            )}
            <Button
              size="lg"
              className="w-full"
              onClick={() => void submit()}
              disabled={!live || !connected || !f.valid || state.kind === "busy"}
            >
              {!connected
                ? "Connect a wallet to run payroll"
                : n === 0
                  ? "Add recipients to continue"
                  : `Lock ${show(f.total)} in ${n} ${n === 1 ? "stream" : "streams"}`}
            </Button>
            <TxStatus state={state} />
            {state.kind === "error" && rows.length > 1 && (
              <Notice tone="info">
                If the message is about transaction size, the batch does not fit in one transaction. Split the run:
                remove some rows, submit, then run the rest as a second batch.
              </Notice>
            )}
          </div>
        </Glass>

        <div className="min-w-0 space-y-6">
          <Glass className="overflow-hidden">
            <GlassHead title="Run totals" meta={asset.ticker} />
            <KeyValue
              items={[
                { label: "Streams", value: n, mono: true },
                { label: "Total locked", value: show(f.total), mono: true },
                {
                  label: "Creation fee 0.25%",
                  value:
                    f.paid > f.fee
                      ? `${show(f.fee)}, paid as ${show(f.paid)}: an ADA output cannot hold less than 1.5 ADA`
                      : `${show(f.fee)}, one payment to the treasury`,
                  mono: true,
                },
                { label: "You send", value: show(f.total + f.paid), mono: true },
              ]}
            />
            <p className="border-t border-white/[0.06] px-5 py-4 text-xs leading-relaxed text-mute">
              You also pay the network fee and a small ADA deposit that travels with each Position NFT to its
              recipient.
              {!isAda &&
                " Each token vault also holds a small ADA deposit (the ledger minimum for the output). Whoever makes the final claim receives it."}
            </p>
          </Glass>

          <Glass className="overflow-hidden">
            <GlassHead title="Unlock curve" meta="same schedule for every stream" />
            <div className="px-3 pb-4 pt-2">
              <VestingChart
                s={{ total: f.total, locked: f.total, start: f.s, end: Math.max(f.e, f.s + 1) }}
                height={190}
                decimals={asset.decimals}
                ticker={asset.ticker}
              />
            </div>
          </Glass>

          {state.kind === "done" && created && (
            <Glass lit className="overflow-hidden">
              <GlassHead title="Streams created" meta={`${created.length} positions`} />
              <ul className="divide-y divide-white/[0.06]">
                {created.map((c) => (
                  <li key={c.unit} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3">
                    <div className="min-w-0">
                      <Link to={`/stream/${c.unit}`} className="block truncate font-mono text-[13px] text-paper hover:text-azure">
                        {c.position.slice(0, 20)}…
                      </Link>
                      <div className="truncate font-mono text-[11px] text-mute">to {shortAddr(c.recipient)}</div>
                    </div>
                    <span className="num shrink-0 text-[13px] text-dim">{c.amount}</span>
                  </li>
                ))}
              </ul>
              <p className="border-t border-white/[0.06] px-5 py-4 text-xs leading-relaxed text-mute">
                A new stream page can take a few seconds to load while the indexer catches up.
              </p>
            </Glass>
          )}
        </div>
      </div>
    </div>
  );
}

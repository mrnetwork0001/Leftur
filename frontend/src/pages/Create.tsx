import { useMemo, useState } from "react";
import { AssetPicker } from "../components/AssetPicker";
import { LivePosition } from "../components/LivePosition";
import { TxStatus, useTx } from "../components/TxStatus";
import { VestingChart } from "../components/VestingChart";
import { Button, Field, Glass, GlassHead, inputCls, Notice, PageHeader, Segmented } from "../components/ui";
import {
  ADA,
  CREATE_FEE_BPS,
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
  unitsToText,
  useWalletAssets,
} from "../lib/assets";
import { decimalsOf, type StreamView } from "../lib/streams";
import { tokenReady, useTokens } from "../lib/tokens";
import { useWallet } from "../lib/wallet";
import { config } from "../lib/config";
import { intent } from "../lib/intent";

const DAY = 86_400_000;

function toLocalInput(ms: number) {
  const d = new Date(ms - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

type Preset = "10m" | "30d" | "6mo" | "1y";
const PRESETS: Record<Preset, number> = { "10m": 10 * 60_000, "30d": 30 * DAY, "6mo": 182 * DAY, "1y": 365 * DAY };

/** The duration a shared link asks for: a preset when it matches one, otherwise its own length. */
function linkedDuration(): { preset: Preset; span: number } {
  const { minutes, days } = intent();
  const span = minutes ? Number(minutes) * 60_000 : days ? Number(days) * DAY : 0;
  if (!span) return { preset: "10m", span: PRESETS["10m"] };
  const match = (Object.keys(PRESETS) as Preset[]).find((p) => PRESETS[p] === span);
  // No preset matches: none is highlighted, and the dates carry the length.
  return { preset: match ?? ("custom" as Preset), span };
}

// ADA a stream needs beyond what it locks: the ADA that travels with the Position NFT and the network
// fee, plus for a token stream the vault's and the fee output's ledger minimums. Estimates, kept slightly high.
const ADA_EXTRA_FOR_ADA_STREAM = 2_500_000n;
const ADA_EXTRA_FOR_TOKEN_STREAM = 5_000_000n;

/** The most a wallet can lock so that the amount, its 0.25% fee and the ADA extras fit what it holds. */
function maxLock(unit: string, balance: bigint | null, lovelace: bigint | null): bigint {
  if (balance === null) return 0n;
  if (unit !== ADA) {
    let u = (balance * 10_000n) / (10_000n + CREATE_FEE_BPS);
    while (u > 0n && u + createFee(u) > balance) u -= 1n;
    return u;
  }
  const spare = (lovelace ?? 0n) - ADA_EXTRA_FOR_ADA_STREAM;
  if (spare <= 0n) return 0n;
  let u = (spare * 10_000n) / (10_000n + CREATE_FEE_BPS);
  if (feePaid(ADA, createFee(u)) > createFee(u)) u = spare - feePaid(ADA, 1n);
  // Whole hundredths of an ADA, so Max reads cleanly.
  return u > 0n ? u - (u % 10_000n) : 0n;
}

export function Create() {
  const { connection, leftur, live, deployment } = useWallet();
  const { state, run } = useTx();
  const [linked] = useState(linkedDuration);
  const [recipient, setRecipient] = useState(() => intent().recipient);
  const [amount, setAmount] = useState(() => intent().amount || "20");
  const assets = useWalletAssets();
  const tokens = useTokens();
  const [picked, setPicked] = useState(ADA);
  // A token that left the wallet (other account, spent) falls back to ADA.
  const unit = heldOrAda(picked, assets);
  const asset = assetInfoOf(unit);
  const isAda = unit === ADA;
  const [preset, setPreset] = useState<Preset>(linked.preset);
  const [start, setStart] = useState(() => toLocalInput(Date.now() + 2 * 60_000));
  const [end, setEnd] = useState(() => toLocalInput(Date.now() + 2 * 60_000 + linked.span));

  const choose = (p: Preset) => {
    setPreset(p);
    const s = Date.now() + 2 * 60_000;
    setStart(toLocalInput(s));
    setEnd(toLocalInput(s + PRESETS[p]));
  };

  const pick = (next: string) => {
    setPicked(next);
    setAmount((a) => fitAmount(a, decimalsOf(next)));
  };

  const f = useMemo(() => {
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    const units = parseAmount(amount, asset.decimals) ?? 0n;
    const balance = balanceOf(unit, assets);
    const lovelace = balanceOf(ADA, assets);
    const fee = createFee(units);
    // What the wallet must hold: the amount and its fee in the asset, and ADA for deposits and the network fee.
    const needAsset = units + (isAda ? feePaid(ADA, fee) + ADA_EXTRA_FOR_ADA_STREAM : fee);
    const over = balance !== null && units > 0n && needAsset > balance;
    const shortAda = !isAda && lovelace !== null && lovelace < ADA_EXTRA_FOR_TOKEN_STREAM;
    let problem: string | null = null;
    // Amounts become base units with the token's decimals, so wait until they are known.
    if (!tokenReady(unit)) problem = `Reading ${asset.ticker}'s decimals from the chain.`;
    else if (units < minLock(unit))
      problem = isAda ? "Lock at least 2 ADA." : `Lock at least ${fmtUnits(minLock(unit), asset.decimals)} ${asset.ticker}.`;
    else if (over)
      problem = isAda
        ? `More than this wallet can lock. It holds ${fmtUnits(balance!, 6)} ADA; this needs ${fmtUnits(needAsset, 6)} ADA with the fee, the deposit and the network fee.`
        : `More than this wallet holds. It has ${fmtUnits(balance!, asset.decimals)} ${asset.ticker}; this needs ${fmtUnits(needAsset, asset.decimals)} ${asset.ticker} with the 0.25% fee.`;
    else if (shortAda)
      problem = `A token stream also needs about ${fmtUnits(ADA_EXTRA_FOR_TOKEN_STREAM, 6)} ADA for deposits and the network fee. This wallet holds ${fmtUnits(lovelace!, 6)} ADA.`;
    else if (!(e > s)) problem = "The end must be after the start.";
    const max = maxLock(unit, balance, lovelace);
    return { units, fee, s, e, problem, valid: problem === null, over, balance, max };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tokens: tokenReady changed
  }, [amount, start, end, unit, isAda, asset.decimals, asset.ticker, assets, tokens]);
  const show = (v: bigint) => `${fmtUnits(v, asset.decimals)} ${asset.ticker}`;

  const preview: StreamView = {
    id: "preview",
    position: "00preview00000000",
    label: "New vesting stream",
    category: `${asset.ticker} stream`,
    asset,
    stream: { total: f.units, locked: f.units, start: f.s, end: Math.max(f.e, f.s + 1) },
    recovery: f.e + 90 * DAY,
    state: "streaming",
    demo: false,
  };

  const submit = () =>
    run("Stream creation", async () => {
      const r = await leftur!.createStream({
        unit,
        amount: f.units,
        start: f.s,
        end: f.e,
        recipient: recipient.trim() || undefined,
      });
      return r.built;
    });

  return (
    <div className="mx-auto max-w-page px-5 pt-12">
      <PageHeader label="Create" title="Lock a stream," accent="mint its position.">
        Lock ADA or a native token in a linear vesting vault and mint the 1-of-1 Position NFT that controls it. Send the NFT to a
        contributor, or keep it and list it later.
      </PageHeader>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_1fr]">
        <Glass lit className="overflow-hidden" tour="create-terms">
          <GlassHead title="Stream terms" meta="leftur_vault · mint Create" />
          {/* Not a <form>: the segmented controls are plain buttons and would submit one. */}
          <div className="space-y-6 p-6">
            <AssetPicker value={unit} onChange={pick} assets={assets} connected={connection.kind !== "none"} />
            <Field
              label="Amount to lock"
              hint={
                <>
                  Creation fee 0.25%: {show(f.fee)} to the treasury, on top of the amount.
                  {feePaid(unit, f.fee) > f.fee &&
                    " An ADA output cannot hold less than 1.5 ADA, so on this amount the fee is paid as 1.5 ADA."}
                  {!isAda &&
                    " A token vault also holds a small ADA deposit (the ledger minimum for the output). You pay it now and whoever makes the final claim receives it."}
                </>
              }
            >
              <div className="relative">
                <input
                  inputMode={asset.decimals > 0 ? "decimal" : "numeric"}
                  value={amount}
                  aria-invalid={f.over}
                  onChange={(e) => setAmount(cleanAmount(e.target.value, asset.decimals))}
                  className={`${inputCls} num pr-24 text-lg ${f.over ? "!border-refused/70 !ring-refused/30" : ""}`}
                />
                <span className="absolute right-4 top-1/2 max-w-20 -translate-y-1/2 truncate text-sm text-mute">
                  {asset.ticker}
                </span>
              </div>
              {f.balance !== null && (
                <div className="mt-1.5 flex items-start justify-between gap-3 text-xs">
                  <span className={f.over ? "text-refused" : "text-mute"}>
                    {f.over ? "More than this wallet holds, with the fee." : ""}
                  </span>
                  <span className="shrink-0 text-mute">
                    Balance <span className="num text-dim">{fmtUnits(f.balance, asset.decimals)}</span>
                    {f.max > 0n && (
                      <button
                        type="button"
                        onClick={() => setAmount(unitsToText(f.max, asset.decimals))}
                        className="ml-2 rounded-full border border-white/10 px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.1em] text-azure transition hover:border-azure/50"
                      >
                        Max
                      </button>
                    )}
                  </span>
                </div>
              )}
            </Field>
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
            <Field label="Send the Position NFT to" hint="Leave empty to keep it in your own wallet.">
              <input
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder={config.testnet ? "addr_test1…" : "addr1…"}
                className={`${inputCls} font-mono text-[13px]`}
              />
            </Field>
            <p className="text-xs leading-relaxed text-mute">
              Recovery date: 90 days after the end. After it, you as sponsor can take back anything the holder has not
              claimed. Nothing before.
            </p>

            {!live && (
              <Notice tone="warn">Add a {config.label} provider key on the Proof page to create streams on {config.label}.</Notice>
            )}
            {live && !config.testnet && (
              <Notice tone="info">Mainnet: this locks real ADA in the vault.</Notice>
            )}
            {f.problem && amount !== "" && <p className="text-xs text-listed">{f.problem}</p>}
            <Button
              size="lg"
              className="w-full"
              onClick={() => void submit()}
              disabled={!live || connection.kind === "none" || !f.valid || state.kind === "busy"}
            >
              {connection.kind === "none" ? "Connect a wallet to create" : `Lock ${show(f.units)} and mint`}
            </Button>
            <TxStatus state={state} />
            {state.kind === "done" && (
              <Button to="/portfolio" variant="secondary" className="w-full">
                Go to My streams
              </Button>
            )}
          </div>
        </Glass>

        <div className="space-y-6">
          <LivePosition view={preview} preview policyId={deployment?.vaultHash} />
          <Glass className="overflow-hidden" tour="create-curve">
            <GlassHead title="Unlock curve" meta="linear, floored per block" />
            <div className="px-3 pb-4 pt-2">
              <VestingChart s={preview.stream} height={190} decimals={asset.decimals} ticker={asset.ticker} />
            </div>
          </Glass>
        </div>
      </div>
    </div>
  );
}

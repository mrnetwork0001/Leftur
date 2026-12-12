import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ATTACKS, runAttack, type AttackId, type AttackResult, type AttackSpec } from "leftur-off-chain";
import { Address, Button, Glass, GlassHead, Notice, PageHeader, Pill, Spinner } from "../components/ui";
import { config, FAUCET_URL } from "../lib/config";
import { useStreams, type StreamView } from "../lib/streams";
import { shortAddr, useWallet } from "../lib/wallet";
import { fmtAmount } from "../lib/yield";

// The attack lab. Each card builds the transaction an attacker would send
// against a real open listing, and lets the deployed validator judge it. A
// transaction is only built and evaluated: nothing is signed or submitted.
// The catalogue and the verdict logic live in the SDK (off-chain/src/attacks.ts).

type Run = { state: "running" } | { state: "done"; result: AttackResult; ms: number };
type Runs = Partial<Record<AttackId, Run>>;

/** Listings the lab can aim at, the ones where every attack is meaningful first. */
function targetsOf(streams: StreamView[] | null, treasury: string | undefined): StreamView[] {
  const listed = (streams ?? []).filter((s) => !s.demo && s.listing?.live);
  const score = (s: StreamView) => {
    const l = s.listing!;
    let n = 0;
    if (l.seller !== treasury) n += 4; // a fee paid to the seller must not count as the fee
    if (l.ask.unit === "lovelace") n += 2; // a faucet-funded wallet can pay it
    if (l.ask.unit === "lovelace" && l.ask.amount >= 300_000_000n) n += 1; // the fee is a valid output on its own
    return n;
  };
  return [...listed].sort((a, b) => score(b) - score(a));
}

export function AttackLab() {
  const { connection, connecting, error: walletError, leftur, provider, live, useBurner: startBurner } = useWallet();
  const { streams, params, error } = useStreams();
  const targets = useMemo(() => targetsOf(streams, params?.treasury), [streams, params]);
  const [targetId, setTargetId] = useState<string | null>(null);
  const target = targets.find((t) => t.id === targetId) ?? targets[0];
  const address = connection.kind === "none" ? null : connection.address;
  const wallet = connection.kind === "cip30" ? connection.api : connection.kind === "burner" ? connection.wallet : null;

  // Results belong to one (wallet, listing) pair: a run that finishes after
  // either changed is neither shown nor continued.
  const scope = `${address ?? ""}|${target?.listing?.live?.utxo.input.txHash ?? ""}`;
  const scopeRef = useRef(scope);
  useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);
  const [lab, setLab] = useState<{ scope: string; runs: Runs; busy: boolean }>({ scope, runs: {}, busy: false });
  const runs: Runs = lab.scope === scope ? lab.runs : {};
  const busy = lab.scope === scope && lab.busy;
  const [held, setHeld] = useState<{ address: string; lovelace: bigint } | null>(null);
  const balance = held && held.address === address ? held.lovelace : null;

  useEffect(() => {
    if (!address || !provider) return;
    let cancelled = false;
    provider
      .fetchAddressUTxOs(address)
      .then((utxos) => {
        if (cancelled) return;
        setHeld({
          address,
          lovelace: utxos.reduce(
            (sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
            0n,
          ),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [address, provider]);

  const ready = Boolean(leftur && provider && wallet && target?.listing?.live);

  async function run(ids: AttackId[]) {
    if (!leftur || !provider || !wallet || !target?.listing?.live) return;
    const mine = scope;
    const listing = target.listing.live;
    const put = (id: AttackId, r: Run, stillBusy: boolean) =>
      setLab((l) => ({ scope: mine, runs: { ...(l.scope === mine ? l.runs : {}), [id]: r }, busy: stillBusy }));
    for (const [i, id] of ids.entries()) {
      if (scopeRef.current !== mine) return;
      put(id, { state: "running" }, true);
      const t0 = performance.now();
      const result = await runAttack(id, { leftur, provider, network: config.network, wallet }, listing);
      if (scopeRef.current !== mine) return;
      put(id, { state: "done", result, ms: Math.round(performance.now() - t0) }, i < ids.length - 1);
    }
  }

  const done = ATTACKS.map((a) => ({ spec: a, run: runs[a.id] })).filter(
    (x): x is { spec: AttackSpec; run: Extract<Run, { state: "done" }> } => x.run?.state === "done",
  );
  const attacks = ATTACKS.filter((a) => a.kind === "attack");
  const refused = done.filter((x) => x.spec.kind === "attack" && x.run.result.status === "refused").length;
  const accepted = done.filter((x) => x.spec.kind === "attack" && x.run.result.status === "accepted").length;
  const control = runs["control-buy"];
  const controlStatus = control?.state === "done" ? control.result.status : null;
  const needsFunds = done.some((x) => x.run.result.status === "inconclusive" && x.run.result.needsFunds);

  return (
    <div className="mx-auto max-w-page px-5 pt-12">
      <PageHeader
        label="Attack lab"
        title="Try to cheat it."
        accent="Watch the validator refuse."
        right={<Pill tone="cobalt">dry run · nothing is signed or submitted</Pill>}
      >
        Each attack builds the transaction a cheater would send, against a real open listing on {config.label}, and
        runs the deployed validator on it in your browser, the way a node would. The transaction is never signed and
        never sent. The control is the honest purchase, built the same way: it has to pass, or the refusals would
        prove nothing.
      </PageHeader>

      <div className="mt-8 space-y-4">
        {!config.testnet && (
          <Notice tone="warn" title="Mainnet">
            These are still dry runs. Nothing is signed, nothing is submitted, and no ADA moves. Your wallet is only
            asked for its address and UTxOs.
          </Notice>
        )}
        {!live && (
          <Notice
            tone="warn"
            title={`No ${config.label} provider key`}
            action={
              <Button to="/verify" size="sm" variant="secondary">
                Add a provider key
              </Button>
            }
          >
            The lab reads the listing, the Settings UTxO and the scripts from the chain, so it needs a provider key.
          </Notice>
        )}
        {error && (
          <Notice tone="error" title={`Could not read ${config.label}`}>
            {error}
          </Notice>
        )}
        {live && !address && (
          <Notice
            tone="info"
            title="Connect a wallet to play the attacker"
            action={
              config.testnet ? (
                <Button size="sm" onClick={() => void startBurner()} disabled={connecting}>
                  Use the burner wallet
                </Button>
              ) : undefined
            }
          >
            A transaction needs inputs and collateral to be built, so the attacker needs a funded wallet.{" "}
            {config.testnet
              ? "Use the in-browser burner wallet, or connect an extension from the header."
              : "Connect a wallet extension from the header."}{" "}
            It never signs anything here.
          </Notice>
        )}
        {walletError && <Notice tone="error">{walletError}</Notice>}
      </div>

      {live && (
        <div className="mt-8 grid gap-6 xl:grid-cols-[1fr_1.9fr]">
          <div className="space-y-6">
            <Glass className="overflow-hidden">
              <GlassHead title="Target" meta="a real open listing" />
              {streams === null && <div className="px-5 py-8 text-sm text-mute">Reading {config.label}…</div>}
              {streams !== null && targets.length === 0 && (
                <div className="px-5 py-10 text-center">
                  <div className="font-semibold text-paper">Nothing is listed right now</div>
                  <p className="mt-2 text-sm text-dim">
                    The lab attacks a real listing. Create a stream and list its Position NFT, then come back.
                  </p>
                  <div className="mt-5">
                    <Button to="/create" size="sm">
                      Create a stream
                    </Button>
                  </div>
                </div>
              )}
              {targets.length > 0 && (
                <ul className="divide-y divide-white/[0.05]">
                  {targets.map((t) => {
                    const l = t.listing!;
                    const on = t.id === target?.id;
                    return (
                      <li key={t.id}>
                        <button
                          onClick={() => setTargetId(t.id)}
                          disabled={busy}
                          aria-pressed={on}
                          className={`grid w-full grid-cols-[14px_1fr_auto] items-center gap-3 px-5 py-3.5 text-left transition ${
                            on ? "bg-cobalt/[0.07]" : "hover:bg-white/[0.02]"
                          }`}
                        >
                          <span
                            className={`h-2.5 w-2.5 rounded-full border ${on ? "border-azure bg-azure" : "border-white/25"}`}
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-[14px] text-paper">{t.label}</span>
                            <span className="block truncate font-mono text-[11px] text-mute">
                              seller {shortAddr(l.seller, 12, 5)}
                              {l.seller === params?.treasury ? " · the treasury" : ""}
                            </span>
                          </span>
                          <span className="num text-right text-[13px] text-paper">
                            {fmtAmount(l.ask.amount, l.ask.decimals)} {l.ask.ticker}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {target?.listing?.live && (
                <dl className="space-y-2 border-t border-white/[0.06] px-5 py-4 text-[13px]">
                  <Row k="Listing UTxO">
                    <Address value={target.listing.live.utxo.input.txHash} kind="tx" head={10} tail={6} />
                  </Row>
                  <Row k="Ask">
                    {fmtAmount(target.listing.ask.amount, target.listing.ask.decimals)} {target.listing.ask.ticker}
                  </Row>
                  {params && (
                    <Row k={`Fee, ${params.tradeFeeBps / 100}%`}>
                      {fmtAmount((target.listing.ask.amount * BigInt(params.tradeFeeBps)) / 10_000n, target.listing.ask.decimals, 6)}{" "}
                      {target.listing.ask.ticker}
                    </Row>
                  )}
                  {params && (
                    <Row k="Treasury">
                      <Address value={params.treasury} head={10} tail={6} />
                    </Row>
                  )}
                </dl>
              )}
            </Glass>

            {address && (
              <Glass className="overflow-hidden">
                <GlassHead title="Attacker" meta={connection.kind === "burner" ? "burner wallet" : "your wallet"} />
                <dl className="space-y-2 px-5 py-4 text-[13px]">
                  <Row k="Address">
                    <Address value={address} head={10} tail={6} />
                  </Row>
                  <Row k="Holds">{balance === null ? "…" : `${fmtAmount(balance)} ADA`}</Row>
                </dl>
                <p className="border-t border-white/[0.06] px-5 py-3.5 text-xs leading-relaxed text-mute">
                  The buy attacks are built like a real purchase, so the wallet has to hold the ask plus a few ADA for
                  fees and collateral. None of it is spent.
                  {config.testnet && (
                    <>
                      {" "}
                      Get test ADA from the{" "}
                      <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="text-azure hover:underline">
                        Preprod faucet
                      </a>
                      .
                    </>
                  )}
                </p>
              </Glass>
            )}

            <p className="px-1 text-xs leading-relaxed text-mute">
              How a refusal is detected: the transaction builder runs every Plutus script of the transaction locally,
              on the real script bytes and the real UTxOs, and reports the script that failed. The deployed scripts are
              compiled without traces, so the validator says that it failed, not on which line. The rule named on each
              card is the one change that attack makes to the control, and the Aiken test covers the same rule.
            </p>
          </div>

          <div className="space-y-4">
            <Glass className="overflow-hidden">
              <GlassHead
                title="Attacks"
                meta={`1 control · ${attacks.length} attacks`}
                right={
                  <Button size="sm" disabled={!ready || busy} onClick={() => void run(ATTACKS.map((a) => a.id))}>
                    {busy ? (
                      <>
                        <Spinner /> Running…
                      </>
                    ) : (
                      "Run all"
                    )}
                  </Button>
                }
              />
              <ol className="divide-y divide-white/[0.05]">
                {ATTACKS.map((a, i) => (
                  <AttackRow
                    key={a.id}
                    index={i}
                    spec={a}
                    run={runs[a.id]}
                    disabled={!ready || busy}
                    onRun={() => void run([a.id])}
                  />
                ))}
              </ol>
            </Glass>

            {controlStatus === "refused" && (
              <Notice tone="error" title="The control was refused">
                The honest purchase did not pass, so the refusals above prove nothing about the attacks. The listing
                may have changed; reload and run again.
              </Notice>
            )}
            {accepted > 0 && (
              <Notice tone="error" title={`${accepted} attack${accepted > 1 ? "s were" : " was"} accepted`}>
                A validator let an invalid transaction through. Nothing was submitted, but this is a real finding and
                should be reported.
              </Notice>
            )}
            {needsFunds && (
              <Notice
                tone="warn"
                title="The attacker wallet needs funds"
                action={
                  config.testnet ? (
                    <Button href={FAUCET_URL} size="sm" variant="secondary">
                      Open the faucet
                    </Button>
                  ) : undefined
                }
              >
                Some runs could not be built, so no validator ran and they prove nothing either way. Fund the wallet
                and run them again.
              </Notice>
            )}
            {controlStatus === "accepted" && refused === attacks.length && (
              <Notice tone="ok" title={`Control valid · ${refused} of ${attacks.length} attacks refused`}>
                The honest purchase passes every script. Each attack, one change away from it, is refused by the
                deployed validator. Nothing was signed or submitted.
              </Notice>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="shrink-0 text-dim">{k}</dt>
      <dd className="num min-w-0 text-right text-paper">{children}</dd>
    </div>
  );
}

function AttackRow({
  index,
  spec,
  run,
  disabled,
  onRun,
}: {
  index: number;
  spec: AttackSpec;
  run: Run | undefined;
  disabled: boolean;
  onRun: () => void;
}) {
  const isControl = spec.kind === "control";
  return (
    <li className="px-5 py-4">
      <div className="grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-faint">{isControl ? "00" : String(index).padStart(2, "0")}</span>
            <h4 className="text-[14.5px] font-semibold text-paper">{spec.title}</h4>
            {isControl && <Pill tone="neutral">must pass</Pill>}
          </div>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-dim">{spec.attempt}</p>
        </div>
        <Button size="sm" variant="secondary" disabled={disabled} onClick={onRun} className="shrink-0">
          {run?.state === "running" ? <Spinner /> : run ? "Run again" : "Run"}
        </Button>
      </div>
      {run?.state === "running" && (
        <div className="mt-3 flex items-center gap-2 font-mono text-[11px] text-mute">
          Building the transaction and running {spec.validator} on it…
        </div>
      )}
      {run?.state === "done" && <Verdict spec={spec} result={run.result} ms={run.ms} />}
    </li>
  );
}

function Verdict({ spec, result, ms }: { spec: AttackSpec; result: AttackResult; ms: number }) {
  const isControl = spec.kind === "control";
  const proof = (
    <div className="mt-2 space-y-1 text-[12.5px] leading-relaxed">
      <div className="text-dim">
        <span className="label !text-[10px]">Rule</span> <span className="ml-1">{spec.rule}</span>
      </div>
      <div className="min-w-0 break-all font-mono text-[11px] text-mute">
        <span className="text-stream">✓</span> aiken test {spec.test} · {spec.testFile}
      </div>
    </div>
  );

  if (result.status === "refused") {
    // Refusing the honest purchase is a failure of the control, not a pass.
    const first = result.message.split("\n")[0] ?? result.message;
    return (
      <div className="mt-3 animate-rise rounded-2xl border border-refused/25 bg-refused/[0.05] px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-refused">✕</span>
          <Pill tone="refused">refused</Pill>
          <span className="text-[13px] text-paper">
            {isControl ? "The honest purchase was refused" : `by ${result.script === "unknown" ? "a script" : result.script}`}
          </span>
          <span className="ml-auto font-mono text-[10.5px] text-faint">{ms} ms</span>
        </div>
        <div className="mt-2.5 space-y-0.5 break-all font-mono text-[11px] leading-relaxed text-refused/85">
          <div>{first}</div>
          {result.scriptHash && <div>script {result.scriptHash}</div>}
          {result.budget && (
            <div className="text-refused/60">
              stopped after mem {result.budget.mem.toLocaleString("en-US")} · steps{" "}
              {result.budget.steps.toLocaleString("en-US")}
            </div>
          )}
          {result.logs.map((l, i) => (
            <div key={i}>trace: {l}</div>
          ))}
        </div>
        {!isControl && proof}
        {result.note && <p className="mt-2 text-[12.5px] leading-relaxed text-dim">{result.note}</p>}
      </div>
    );
  }

  if (result.status === "accepted") {
    if (isControl) {
      return (
        <div className="mt-3 animate-rise rounded-2xl border border-stream/25 bg-stream/[0.05] px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm text-stream">✳</span>
            <Pill tone="live">valid</Pill>
            <span className="text-[13px] text-paper">every script passed</span>
            <span className="ml-auto font-mono text-[10.5px] text-faint">{ms} ms</span>
          </div>
          <div className="mt-2.5 break-all font-mono text-[11px] leading-relaxed text-stream/80">
            unsigned tx {result.txHash} · network fee {fmtAmount(result.networkFee, 6, 6)} ADA · not submitted
          </div>
          {proof}
        </div>
      );
    }
    return (
      <div className="mt-3 animate-rise rounded-2xl border-2 border-refused bg-refused/[0.12] px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="refused">accepted · this is a bug</Pill>
          <span className="ml-auto font-mono text-[10.5px] text-faint">{ms} ms</span>
        </div>
        <p className="mt-2 text-[13.5px] font-semibold leading-relaxed text-refused">
          The validator did not refuse this transaction. It was not signed or submitted.
        </p>
        {result.note && <p className="mt-1.5 text-[12.5px] leading-relaxed text-paper">{result.note}</p>}
        <div className="mt-2 break-all font-mono text-[11px] text-refused/80">unsigned tx {result.txHash}</div>
      </div>
    );
  }

  return (
    <div className="mt-3 animate-rise rounded-2xl border border-listed/25 bg-listed/[0.05] px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone="demo">inconclusive</Pill>
        <span className="text-[13px] text-paper">no validator ran</span>
        <span className="ml-auto font-mono text-[10.5px] text-faint">{result.code.toLowerCase()}</span>
      </div>
      <p className="mt-2 break-words text-[13px] leading-relaxed text-listed/90">{result.reason}</p>
    </div>
  );
}

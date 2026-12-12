import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

import { mint, type NativeScript, output, resolveNativeScriptHash, TxBuilder } from "@meshsdk/core";

import { hasBundledBlueprint, LefturContract, paymentKeyHash } from "./leftur.js";
import { brewWords, DEFAULT_PARAMS, returnAll, runLifecycle, walletFrom } from "./lifecycle.js";
import {
  createLefturFromEnv,
  createWalletFromEnv,
  type Deployment,
  deploymentFile,
  envVar,
  type LefturEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import { chainTime, launchSettings, ProtocolSettings } from "./settings.js";

// Leftur command line. Every command reads ../.env (network, provider) and
// .env.local (MNEMONIC, provider key). See .env.example.
//
//   status                         blueprint, env, deployment, settings, market
//   settings-init [treasury]       launch the Settings instance (fees 0.5% / 0.25%)
//   set-paused <true|false>        propose + apply the pause switch
//   streams | listings             list what is on chain
//   create <ada> <minutes> [recipient]
//   claim <position>
//   list <position> <askAda> [expiryHours]
//   buy <listingTxHash>
//   cancel <listingTxHash>
//   batch <ada> <minutes> <recipient> [recipient ...]
//                                  open one stream per recipient in one transaction
//   split <position> <firstAda>    split a position in two (to sell part of it)
//   offer <position> <ada> [expiryHours]
//   accept <offerTxHash>           as the NFT's holder, take an offer
//   withdraw <offerTxHash>         as the bidder, take an offer back
//   offers                         list open offers
//   seed                           on a test network: open demo streams, list
//                                  them, and place offers, so the market has stock
//   recover <position>             as the stream's creator, take back what is
//                                  left after its recovery time
//   smoke [minutes]                full lifecycle on the configured network,
//                                  recording every tx hash in the deployment
//   return-smoke                   send what the smoke run's helper wallets
//                                  hold back to your wallet
//
// On mainnet every command that submits a transaction asks you to type
// "mainnet" first (or set LEFTUR_CONFIRM_MAINNET=yes).

const ada = (lovelace: bigint) => `${(Number(lovelace) / 1e6).toLocaleString("en-US")} ADA`;

function requireEnv(): LefturEnv {
  const r = loadEnv();
  if (!r.ok) {
    console.error("Missing configuration (see off-chain/.env.example):");
    for (const k of r.missing) console.error(`  - ${k}`);
    process.exit(1);
  }
  return r.env;
}

function requireDeployment(env: LefturEnv): Deployment {
  const d = loadDeployment(env.network);
  if (!d) {
    console.error(`No deployment for ${env.network} (${deploymentFile(env.network)}). Run settings-init first.`);
    process.exit(1);
  }
  return d;
}

async function connect() {
  const env = requireEnv();
  const deployment = requireDeployment(env);
  const ctx = await createLefturFromEnv({ env, deployment: deployment.settings });
  return { env, deployment, ...ctx };
}

function recordScripts(d: Deployment, leftur: LefturContract, settings: ProtocolSettings): Deployment {
  return {
    ...d,
    settingsPolicyId: settings.ref.policyId,
    settingsTokenName: settings.ref.tokenName,
    settingsAddress: settings.ref.address,
    vaultHash: leftur.scripts.vault.hash,
    vaultAddress: leftur.scripts.vault.address,
    marketHash: leftur.scripts.market.hash,
    marketAddress: leftur.scripts.market.address,
    offerHash: leftur.scripts.offer.hash,
    offerAddress: leftur.scripts.offer.address,
  };
}

async function status() {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled. Run `just build` at the project root.");
    return;
  }
  const r = loadEnv();
  if (!r.ok) {
    console.log("Blueprint bundled. To talk to a chain, set (see .env.example):");
    for (const k of r.missing) console.log(`  - ${k}`);
    return;
  }
  const d = loadDeployment(r.env.network);
  if (!d) {
    console.log(`Environment ready for ${r.env.network}. Launch Settings with: just -f off-chain/Justfile settings-init`);
    return;
  }
  const { leftur, settings, wallet } = await createLefturFromEnv({ env: r.env, deployment: d.settings });
  const { params, pending } = await settings.read();
  console.log(`Network        ${r.env.network}`);
  console.log(`Wallet         ${await wallet.getChangeAddress()}`);
  console.log(`Settings NFT   ${settings.ref.policyId}`);
  console.log(`Vault / NFT    ${leftur.scripts.vault.hash}  ${leftur.scripts.vault.address}`);
  console.log(`Market         ${leftur.scripts.market.hash}  ${leftur.scripts.market.address}`);
  console.log(`Offers         ${leftur.scripts.offer.hash}  ${leftur.scripts.offer.address}`);
  console.log(
    `Params         paused=${params.paused} trade=${params.tradeFeeBps}bps create=${params.createFeeBps}bps treasury=${params.treasury}`,
  );
  if (pending) console.log(`Pending        applies after ${new Date(pending.applyAfter).toISOString()}`);
  const [streams, listings, offers] = await Promise.all([
    leftur.fetchStreams(),
    leftur.fetchListings(),
    leftur.fetchOffers(),
  ]);
  console.log(`On chain       ${streams.length} stream(s), ${listings.length} listing(s), ${offers.length} offer(s)`);
}

async function settingsInit(treasuryArg?: string) {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) console.log("Funded the wallet from the devnet faucet.");
  const treasury = treasuryArg ?? (envVar(env.network, "TREASURY_ADDRESS") || address);
  const launch = await launchSettings({ provider, wallet, network, applyDelay: 0, params: DEFAULT_PARAMS(treasury) });
  await launch.built.sign();
  await launch.built.submit();
  console.log(`Submitted ${launch.built.txHash}, waiting for confirmation ...`);
  await waitForTx(provider, launch.built.txHash, address);
  const settings = new ProtocolSettings({ provider, wallet, network, deployment: launch.deployment });
  const leftur = new LefturContract({ provider, network, networkId: env.networkId, settings: settings.ref });
  const d = recordScripts(
    { network: env.network, settings: launch.deployment, txs: { settings: launch.built.txHash } },
    leftur,
    settings,
  );
  saveDeployment(d);
  console.log(`Settings live. Deployment written to ${deploymentFile(env.network)}`);
}

async function setPaused(paused: boolean) {
  const { settings, provider } = await connect();
  const { params } = await settings.read();
  const proposal = await settings.propose({ ...params, paused });
  await proposal.built.sign();
  await proposal.built.submit();
  await waitForTx(provider, proposal.built.txHash);
  await waitUntil(provider, proposal.applyAfter);
  const apply = await settings.apply();
  await apply.sign();
  await apply.submit();
  await waitForTx(provider, apply.txHash);
  console.log(`paused = ${paused} (propose ${proposal.built.txHash}, apply ${apply.txHash})`);
}

async function create(adaAmount: string, minutes: string, recipient?: string) {
  const { leftur, provider } = await connect();
  const start = await chainTime(provider);
  const r = await leftur.createStream({
    unit: "lovelace",
    amount: BigInt(Math.round(Number(adaAmount) * 1e6)),
    start,
    end: start + Number(minutes) * 60_000,
    recipient,
  });
  await r.built.sign();
  await r.built.submit();
  await waitForTx(provider, r.built.txHash);
  console.log(`Stream created: ${r.built.txHash}\nPosition: ${r.position}\nNFT unit: ${r.unit}`);
}

async function claim(position: string) {
  const { leftur, provider } = await connect();
  const s = await leftur.findStream(position);
  if (!s) throw new Error("Stream not found");
  const r = await leftur.claim(s, await chainTime(provider));
  await r.built.sign();
  await r.built.submit();
  await waitForTx(provider, r.built.txHash);
  console.log(`${r.final ? "Final claim (NFT burned)" : "Claimed"} ${ada(r.claimed.lovelace ?? 0n)}: ${r.built.txHash}`);
}

async function list(position: string, askAda: string, expiryHours?: string) {
  const { leftur, provider } = await connect();
  const expiry = expiryHours ? (await chainTime(provider)) + Number(expiryHours) * 3_600_000 : null;
  const built = await leftur.list({
    position,
    askUnit: "lovelace",
    askAmount: BigInt(Math.round(Number(askAda) * 1e6)),
    expiry,
  });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  console.log(`Listed: ${built.txHash}`);
}

async function buyOrCancel(kind: "buy" | "cancel", txHash: string) {
  const { leftur, provider } = await connect();
  const l = await leftur.listingFromTx(txHash);
  if (!l) throw new Error("Listing not found");
  const built = kind === "buy" ? (await leftur.buy(l, await chainTime(provider))).built : await leftur.cancel(l);
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  console.log(`${kind === "buy" ? "Bought" : "Cancelled"}: ${built.txHash}`);
}

async function showStreams() {
  const { leftur } = await connect();
  for (const s of await leftur.fetchStreams()) {
    const d = s.datum;
    console.log(
      `${d.position}  locked ${ada(s.locked.lovelace ?? 0n)}  ${new Date(d.start).toISOString()} → ${new Date(d.end).toISOString()}`,
    );
  }
}

async function showListings() {
  const { leftur } = await connect();
  for (const l of await leftur.fetchListings()) {
    console.log(`${l.utxo.input.txHash}#${l.utxo.input.outputIndex}  ${l.datum.position}  ask ${ada(l.datum.askAmount)}`);
  }
}

const toLovelace = (adaAmount: string | number) => BigInt(Math.round(Number(adaAmount) * 1e6));

async function batch(adaAmount: string, minutes: string, recipients: string[]) {
  const { leftur, provider } = await connect();
  const start = await chainTime(provider);
  const r = await leftur.createStreams(
    recipients.map((recipient) => ({
      unit: "lovelace",
      amount: toLovelace(adaAmount),
      start,
      end: start + Number(minutes) * 60_000,
      recipient,
    })),
  );
  await r.built.sign();
  await r.built.submit();
  await waitForTx(provider, r.built.txHash);
  console.log(`${recipients.length} streams created: ${r.built.txHash}`);
  r.positions.forEach((p, i) => console.log(`  ${p}  →  ${recipients[i]}`));
}

async function split(position: string, firstAda: string) {
  const { leftur, provider } = await connect();
  const s = await leftur.findStream(position);
  if (!s) throw new Error("Stream not found");
  const r = await leftur.split(s, toLovelace(firstAda));
  await r.built.sign();
  await r.built.submit();
  await waitForTx(provider, r.built.txHash);
  console.log(`Split: ${r.built.txHash}\n  ${r.positions[0]}\n  ${r.positions[1]}`);
}

async function offer(position: string, adaAmount: string, expiryHours?: string) {
  const { leftur, provider } = await connect();
  const expiry = expiryHours ? (await chainTime(provider)) + Number(expiryHours) * 3_600_000 : null;
  const built = await leftur.makeOffer({ position, offerUnit: "lovelace", offerAmount: toLovelace(adaAmount), expiry });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  console.log(`Offer placed: ${built.txHash}`);
}

async function acceptOrWithdraw(kind: "accept" | "withdraw", txHash: string) {
  const { leftur, provider } = await connect();
  const o = await leftur.offerFromTx(txHash);
  if (!o) throw new Error("Offer not found");
  const built =
    kind === "accept" ? (await leftur.acceptOffer(o, await chainTime(provider))).built : await leftur.withdrawOffer(o);
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  console.log(`${kind === "accept" ? "Accepted" : "Withdrawn"}: ${built.txHash}`);
}

async function showOffers() {
  const { leftur } = await connect();
  for (const o of await leftur.fetchOffers()) {
    console.log(`${o.utxo.input.txHash}#${o.utxo.input.outputIndex}  ${o.datum.position}  offers ${ada(o.datum.offerAmount)}`);
  }
}

const DAY_MS = 86_400_000;

/**
 * Stock a test network's market: the operator opens six streams for a seller
 * wallet in one batch (five in ADA, one in a freshly minted test token), the
 * seller lists most of them at a discount, and a bidder wallet places offers.
 * The seller and bidder are the smoke run's saved helper wallets.
 */
async function seed() {
  const env = requireEnv();
  if (env.network === "mainnet") throw new Error("seed is for test networks only");
  const { leftur, provider, wallet, deployment } = await connect();
  const network = await resolveNetwork(env, provider);
  const saved = smokeWallets(env.network);
  const sellerWallet = walletFrom(provider, env.networkId, saved.contributor);
  const bidderWallet = walletFrom(provider, env.networkId, saved.buyer);
  await sellerWallet.init();
  await bidderWallet.init();
  const [operator, seller, bidder] = await Promise.all(
    [wallet, sellerWallet, bidderWallet].map((w) => w.getChangeAddress()),
  );
  const as = (w: typeof wallet) =>
    new LefturContract({ provider, network, networkId: env.networkId, wallet: w, settings: leftur.settings });
  const txs: Record<string, string> = {};
  const send = async (step: string, built: Awaited<ReturnType<LefturContract["list"]>>, address?: string) => {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, address);
    await new Promise((r) => setTimeout(r, 20_000));
    txs[step] = built.txHash;
    console.log(`  ✓ ${step.padEnd(16)} ${built.txHash}`);
  };

  // A test token, minted under a policy only the operator's key can use.
  const script: NativeScript = { type: "sig", keyHash: paymentKeyHash(operator) };
  const tokenName = Buffer.from("tLFT").toString("hex");
  const tokenUnit = resolveNativeScriptHash(script) + tokenName;
  const builder = new TxBuilder({ network, provider });
  await send(
    "seed-fund",
    await builder.build(
      [
        mint.native({ script, assets: { [tokenName]: 1_000_000n } }),
        output({ address: operator, value: { [tokenUnit]: 1_000_000n } }),
        output({ address: seller, value: { lovelace: 5_000_000n } }),
        output({ address: seller, value: { lovelace: 40_000_000n } }),
        output({ address: bidder, value: { lovelace: 5_000_000n } }),
        output({ address: bidder, value: { lovelace: 700_000_000n } }),
      ],
      { payer: wallet },
    ),
    bidder,
  );

  const now = await chainTime(provider);
  // [amount, days long, share already elapsed, ask as a share of what is left (null = not listed)]
  const plan: [string, bigint, number, number, number | null][] = [
    ["lovelace", 1_200_000_000n, 180, 0.2, 0.9],
    ["lovelace", 450_000_000n, 90, 0.1, 0.94],
    ["lovelace", 2_400_000_000n, 365, 0, 0.82],
    ["lovelace", 300_000_000n, 30, 0.5, 0.97],
    ["lovelace", 900_000_000n, 270, 0.05, null],
    [tokenUnit, 250_000n, 120, 0.25, null],
  ];
  const opened = await as(wallet).createStreams(
    plan.map(([unit, amount, days, elapsed]) => {
      const start = now - Math.floor(days * DAY_MS * elapsed);
      return { unit, amount, start, end: start + days * DAY_MS, recipient: seller };
    }),
  );
  await send("seed-create", opened.built, seller);

  const sellerSide = as(sellerWallet);
  for (const [i, [, amount, , elapsed, askShare]] of plan.entries()) {
    const position = opened.positions[i]!;
    const left = Number(amount) * (1 - elapsed);
    if (plan[i]![0] !== "lovelace") {
      // The token stream is listed for ADA at a flat price.
      await send(`seed-list-${i + 1}`, await sellerSide.list({ position, askUnit: "lovelace", askAmount: 60_000_000n }), seller);
    } else if (askShare !== null) {
      await send(
        `seed-list-${i + 1}`,
        await sellerSide.list({
          position,
          askUnit: "lovelace",
          askAmount: BigInt(Math.round((left * askShare) / 1e6)) * 1_000_000n,
          expiry: i === 1 ? now + 14 * DAY_MS : null,
        }),
        seller,
      );
    }
  }

  // Two bids: one on the unlisted stream, one under the ask of a listed one.
  const bidderSide = as(bidderWallet);
  await send(
    "seed-offer-1",
    await bidderSide.makeOffer({ position: opened.positions[4]!, offerUnit: "lovelace", offerAmount: 400_000_000n, expiry: now + 7 * DAY_MS }),
    bidder,
  );
  await send(
    "seed-offer-2",
    await bidderSide.makeOffer({ position: opened.positions[3]!, offerUnit: "lovelace", offerAmount: 130_000_000n, expiry: now + 7 * DAY_MS }),
    bidder,
  );

  saveDeployment({ ...deployment, txs: { ...deployment.txs, ...txs } });
  console.log(`\nSeeded. Test token unit: ${tokenUnit}`);
}

// The smoke run's helper wallets (contributor, buyer) are saved here, gitignored,
// before any ADA is sent to them, so a failed run on a paid network loses nothing.
const smokeWalletsFile = (network: string) => `.smoke-wallets/${network}.json`;

function smokeWallets(network: string): { contributor: string[]; buyer: string[] } {
  const path = smokeWalletsFile(network);
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf-8"));
  const w = { contributor: brewWords(), buyer: brewWords() };
  mkdirSync(".smoke-wallets", { recursive: true });
  writeFileSync(path, `${JSON.stringify(w, null, 2)}\n`, { mode: 0o600 });
  return w;
}

// Smoke sizes: generous on test networks, small on mainnet (real ADA).
// Override with SMOKE_STREAM_ADA and SMOKE_FUND_ADA.
function smokeSizes(network: string) {
  const main = network === "mainnet";
  const n = (name: string, dflt: number) => BigInt(Math.round(Number(process.env[name] || dflt) * 1e6));
  const opt = (name: string) => (process.env[name] ? n(name, 0) : undefined);
  return {
    stream: n("SMOKE_STREAM_ADA", main ? 10 : 100),
    fund: n("SMOKE_FUND_ADA", main ? 15 : 120),
    batch: opt("SMOKE_BATCH_ADA"),
    offer: opt("SMOKE_OFFER_ADA"),
  };
}

async function smoke(minutes = "12") {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const address = await wallet.getChangeAddress();
  await topupOnDevnet(provider, address, "10000");
  const existing = loadDeployment(env.network);
  let d: Deployment = existing ?? { network: env.network, settings: undefined as never, txs: {} };
  const sizes = smokeSizes(env.network);
  // Stop before spending anything if the wallet cannot cover the whole run:
  // both helper wallets (5 ADA collateral + their balance each), the stream,
  // and a margin for fees and minimum-ADA outputs (plus Settings if new).
  const needed =
    2n * (sizes.fund + 5_000_000n) +
    sizes.stream +
    2n * (sizes.batch ?? sizes.stream / 2n) +
    (existing ? 7_000_000n : 10_000_000n);
  const balance = (await provider.fetchAddressUTxOs(address)).reduce(
    (sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0),
    0n,
  );
  if (balance < needed) {
    throw new Error(
      `The wallet holds ${ada(balance)}; this run needs about ${ada(needed)}. ` +
        "Fund it, or lower SMOKE_STREAM_ADA / SMOKE_FUND_ADA. Nothing was submitted.",
    );
  }
  const wallets = smokeWallets(env.network);
  console.log(`Running the full Leftur lifecycle on ${env.network} from ${address}`);
  console.log(
    `Stream ${ada(sizes.stream)}, each helper wallet funded with ${ada(sizes.fund + 5_000_000n)} (returned at the end).`,
  );
  console.log(`Helper wallets saved in off-chain/${smokeWalletsFile(env.network)}`);
  const result = await runLifecycle({
    provider,
    network,
    networkId: env.networkId,
    operator: wallet,
    settings: existing?.settings,
    streamLovelace: sizes.stream,
    batchLovelace: sizes.batch,
    offerLovelace: sizes.offer,
    durationMs: Number(minutes) * 60_000,
    fundLovelace: sizes.fund,
    wallets,
    settleMs: env.provider.kind === "yaci" ? 0 : 20_000,
    returnFunds: true,
    log: console.log,
    onStep: (step, hash) => {
      d = { ...d, txs: { ...d.txs, [step]: hash } };
      if (d.settings) saveDeployment(d);
    },
  });
  const settings = new ProtocolSettings({ provider, wallet, network, deployment: result.settings });
  d = recordScripts({ ...d, settings: result.settings, txs: { ...d.txs, ...result.txs } }, result.leftur, settings);
  saveDeployment(d);
  console.log(`\nLifecycle complete. Recorded in ${deploymentFile(env.network)}`);
}

/** Send whatever the saved smoke helper wallets hold back to the operator. */
async function returnSmoke() {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const path = smokeWalletsFile(env.network);
  if (!existsSync(path)) throw new Error(`No saved smoke wallets for ${env.network} (${path}).`);
  const saved = JSON.parse(readFileSync(path, "utf-8")) as { contributor: string[]; buyer: string[] };
  const to = await wallet.getChangeAddress();
  for (const [role, words] of Object.entries(saved)) {
    const helper = walletFrom(provider, env.networkId, words);
    await helper.init();
    const built = await returnAll(provider, network, helper, to);
    if (!built) {
      console.log(`${role.padEnd(12)} empty`);
      continue;
    }
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash);
    console.log(`${role.padEnd(12)} returned: ${built.txHash}`);
  }
}

async function recover(position: string) {
  const { leftur, provider } = await connect();
  const s = await leftur.findStream(position);
  if (!s) throw new Error("Stream not found");
  const built = await leftur.recover(s, await chainTime(provider));
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  console.log(`Recovered: ${built.txHash}`);
}

// Commands that submit transactions.
const WRITES = new Set([
  "settings-init", "set-paused", "create", "claim", "list", "buy", "cancel", "recover", "smoke", "return-smoke",
  "batch", "split", "offer", "accept", "withdraw", "seed",
]);

/** On mainnet, ask before anything that spends real ADA. */
async function confirmMainnet(cmd: string | undefined) {
  if (!cmd || !WRITES.has(cmd)) return;
  const r = loadEnv();
  if (!r.ok || r.env.network !== "mainnet" || process.env.LEFTUR_CONFIRM_MAINNET === "yes") return;
  if (!process.stdin.isTTY) {
    throw new Error(`"${cmd}" on mainnet spends real ADA. Re-run with LEFTUR_CONFIRM_MAINNET=yes to confirm.`);
  }
  console.log(`\n  MAINNET: "${cmd}" submits transactions that spend real ADA.`);
  console.log("  Use amounts you can afford to lose.\n");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question('  Type "mainnet" to continue: ')).trim();
  rl.close();
  if (answer !== "mainnet") {
    console.log("Cancelled. Nothing was submitted.");
    process.exit(1);
  }
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  await confirmMainnet(cmd);
  switch (cmd) {
    case undefined:
    case "status":
      return status();
    case "settings-init":
      return settingsInit(args[0]);
    case "set-paused":
      return setPaused(args[0] === "true");
    case "create":
      if (args.length < 2) throw new Error("usage: create <ada> <minutes> [recipient]");
      return create(args[0]!, args[1]!, args[2]);
    case "claim":
      return claim(args[0]!);
    case "list":
      return list(args[0]!, args[1]!, args[2]);
    case "buy":
      return buyOrCancel("buy", args[0]!);
    case "cancel":
      return buyOrCancel("cancel", args[0]!);
    case "streams":
      return showStreams();
    case "listings":
      return showListings();
    case "recover":
      return recover(args[0]!);
    case "batch":
      if (args.length < 3) throw new Error("usage: batch <ada> <minutes> <recipient> [recipient ...]");
      return batch(args[0]!, args[1]!, args.slice(2));
    case "split":
      if (args.length < 2) throw new Error("usage: split <position> <firstAda>");
      return split(args[0]!, args[1]!);
    case "offer":
      if (args.length < 2) throw new Error("usage: offer <position> <ada> [expiryHours]");
      return offer(args[0]!, args[1]!, args[2]);
    case "accept":
      return acceptOrWithdraw("accept", args[0]!);
    case "withdraw":
      return acceptOrWithdraw("withdraw", args[0]!);
    case "offers":
      return showOffers();
    case "seed":
      return seed();
    case "smoke":
      return smoke(args[0]);
    case "return-smoke":
      return returnSmoke();
    default:
      throw new Error(`Unknown command: ${cmd}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

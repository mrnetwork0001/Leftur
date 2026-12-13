import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

import { metadata, mint, type NativeScript, output, resolveNativeScriptHash, TxBuilder } from "@meshsdk/core";

import { assetLabel, formatAmount, isAssetUnit, MAINNET_STABLECOINS, parseAmount } from "./amounts.js";
import { hasBundledBlueprint, LefturContract, MIN_OUTPUT_LOVELACE, paymentKeyHash } from "./leftur.js";
import { brewWords, DEFAULT_PARAMS, describeError, returnAll, runLifecycle, walletFrom } from "./lifecycle.js";
import {
  type ChainProvider,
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
//   streams | listings             list what is on chain (amounts in display units)
//   create <ada> <minutes> [recipient]
//   create-token <token> <amount> <minutes> [recipient]
//                                  a stream in any native token; <amount> in
//                                  display units (e.g. 1000.5 tUSD)
//   claim <position>
//   list <position> <askAda> [expiryHours]
//   list-token <position> <amount> <token> [expiryHours]
//                                  list for an ask in any token (display units)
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
//   mint-test-usd <amount> [recipient]
//                                  on a test network: mint tUSD, a 6-decimal
//                                  test token worth nothing, under a policy
//                                  only your key signs (default recipient: you)
//   token-smoke [token] [amount] [minutes]
//                                  the stream lifecycle in a token (default
//                                  1000 tUSD over 12 minutes; on mainnet name a
//                                  real token, e.g. USDM, and confirm):
//                                  create, partial claim, list for the token,
//                                  buy, final claim; tx hashes recorded
//
// <token> is a native asset unit (policy id + asset name, hex), "ADA", or a
// ticker: "tUSD" (the deployment's test stablecoin, test networks) or, on
// mainnet, USDM, DJED, iUSD or USDA. Decimals come from the deployment's
// testStablecoin, the known stablecoins, or the provider's token registry
// metadata (else 0).
//
// On mainnet every command that submits a transaction asks you to type
// "mainnet" first (or set LEFTUR_CONFIRM_MAINNET=yes).

const ada = (lovelace: bigint) => `${(Number(lovelace) / 1e6).toLocaleString("en-US")} ADA`;

// ---- tokens ------------------------------------------------------------------

/** The test stablecoin minted by mint-test-usd, recorded in the deployment. */
type TestStablecoin = { unit: string; ticker: string; name: string; decimals: number; policyId: string };
type TokenDeployment = Deployment & { testStablecoin?: TestStablecoin };
/** How an asset is shown and parsed: its unit, a ticker and its decimals. */
type Token = { unit: string; ticker: string; decimals: number };

const ADA_TOKEN: Token = { unit: "lovelace", ticker: "ADA", decimals: 6 };
const TEST_USD = { ticker: "tUSD", name: "tUSD (test token)", decimals: 6 } as const;

/** Decimals and ticker from the provider's token registry entry (Blockfrost-compatible /assets). */
async function registryToken(provider: ChainProvider, unit: string): Promise<{ decimals?: number; ticker?: string }> {
  try {
    const a = await provider.get(`assets/${unit}`);
    const decimals = Number(a?.metadata?.decimals ?? a?.onchain_metadata?.decimals);
    const ticker = a?.metadata?.ticker ?? a?.onchain_metadata?.ticker;
    return {
      decimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 18 ? decimals : undefined,
      ticker: typeof ticker === "string" && ticker ? ticker : undefined,
    };
  } catch {
    return {};
  }
}

const tokenCache = new Map<string, Token>();

/** Display details for `unit`: the deployment's test stablecoin, a known stablecoin, the registry, else 0 decimals. */
async function tokenOf(unit: string, network: string, deployment: TokenDeployment, provider: ChainProvider): Promise<Token> {
  if (unit === "lovelace") return ADA_TOKEN;
  const cached = tokenCache.get(unit);
  if (cached) return cached;
  let token: Token;
  const test = deployment.testStablecoin;
  const known = network === "mainnet" ? Object.entries(MAINNET_STABLECOINS).find(([, k]) => k.unit === unit) : undefined;
  if (test && test.unit === unit) token = { unit, ticker: test.ticker, decimals: test.decimals };
  else if (known) token = { unit, ticker: known[0], decimals: known[1].decimals };
  else {
    const r = await registryToken(provider, unit);
    token = { unit, ticker: r.ticker ?? assetLabel(unit), decimals: r.decimals ?? 0 };
  }
  tokenCache.set(unit, token);
  return token;
}

/** Resolve a command-line token: "ADA", "tUSD", a mainnet stablecoin ticker, or a unit. */
async function resolveToken(
  spec: string,
  network: string,
  deployment: TokenDeployment,
  provider: ChainProvider,
): Promise<Token> {
  const s = spec.trim();
  if (/^(ada|lovelace)$/i.test(s)) return ADA_TOKEN;
  if (s.toLowerCase() === "tusd") {
    if (network === "mainnet") throw new Error("tUSD is a test token; there is none on mainnet.");
    const t = deployment.testStablecoin;
    if (!t) throw new Error(`No test stablecoin in ${deploymentFile(network)}. Mint it first: mint-test-usd <amount>`);
    return { unit: t.unit, ticker: t.ticker, decimals: t.decimals };
  }
  const ticker = Object.keys(MAINNET_STABLECOINS).find((k) => k.toLowerCase() === s.toLowerCase());
  if (ticker) {
    if (network !== "mainnet") {
      throw new Error(`${ticker} only exists on mainnet. On ${network}, use the test stablecoin: tUSD.`);
    }
    return { unit: MAINNET_STABLECOINS[ticker]!.unit, ticker, decimals: MAINNET_STABLECOINS[ticker]!.decimals };
  }
  const unit = s.toLowerCase().replace(/\./, "");
  if (!isAssetUnit(unit)) {
    throw new Error(`Unknown token "${spec}": give ADA, tUSD${network === "mainnet" ? ", USDM, DJED, iUSD, USDA" : ""} or a unit (policy id + asset name, hex).`);
  }
  return tokenOf(unit, network, deployment, provider);
}

const fmt = (amount: bigint, t: Token) => `${formatAmount(amount, t.decimals)} ${t.ticker}`;

/** Every asset of a value map in display units, e.g. "12.5 tUSD, 1.2 ADA". */
async function fmtValue(
  value: Record<string, bigint>,
  network: string,
  deployment: TokenDeployment,
  provider: ChainProvider,
): Promise<string> {
  const parts: string[] = [];
  for (const [unit, q] of Object.entries(value)) parts.push(fmt(q, await tokenOf(unit, network, deployment, provider)));
  return parts.join(", ") || "nothing";
}

/** Merge tx hashes (and optional extra keys) into the deployment file, re-read first so nothing is lost. */
function recordTxs(network: string, txs: Record<string, string>, extra: Partial<TokenDeployment> = {}): void {
  const d = loadDeployment(network) as TokenDeployment | null;
  if (!d) throw new Error(`No deployment for ${network}`);
  saveDeployment({ ...d, ...extra, txs: { ...d.txs, ...txs } } as Deployment);
}

/** The first `base`, `base-2`, `base-3`, ... not yet used as a tx name. */
function freshTxName(network: string, base: string): string {
  const txs = loadDeployment(network)?.txs ?? {};
  if (!(base in txs)) return base;
  let i = 2;
  while (`${base}-${i}` in txs) i++;
  return `${base}-${i}`;
}

const cardanoscan = (network: string, hash: string) =>
  network === "mainnet"
    ? `https://cardanoscan.io/transaction/${hash}`
    : `https://${network}.cardanoscan.io/transaction/${hash}`;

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
  const { env, deployment, leftur, provider } = await connect();
  const s = await leftur.findStream(position);
  if (!s) throw new Error("Stream not found");
  const r = await leftur.claim(s, await chainTime(provider));
  await r.built.sign();
  await r.built.submit();
  await waitForTx(provider, r.built.txHash);
  const claimed = await fmtValue(r.claimed, env.network, deployment, provider);
  console.log(`${r.final ? "Final claim (NFT burned)" : "Claimed"} ${claimed}: ${r.built.txHash}`);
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
  const { env, deployment, leftur, provider } = await connect();
  for (const s of await leftur.fetchStreams()) {
    const d = s.datum;
    const locked = await fmtValue(s.locked, env.network, deployment, provider);
    console.log(`${d.position}  locked ${locked}  ${new Date(d.start).toISOString()} → ${new Date(d.end).toISOString()}`);
  }
}

async function showListings() {
  const { env, deployment, leftur, provider } = await connect();
  for (const l of await leftur.fetchListings()) {
    const ask = fmt(l.datum.askAmount, await tokenOf(l.datum.askUnit, env.network, deployment, provider));
    const locked = l.stream ? await fmtValue(l.stream.locked, env.network, deployment, provider) : "?";
    console.log(`${l.utxo.input.txHash}#${l.utxo.input.outputIndex}  ${l.datum.position}  ask ${ask}  (locked ${locked})`);
  }
}

/** Open a stream of `amount` (display units) of `tokenSpec`, vesting over `minutes`. */
async function createToken(tokenSpec: string, amount: string, minutes: string, recipient?: string) {
  const { env, deployment, leftur, provider } = await connect();
  const token = await resolveToken(tokenSpec, env.network, deployment, provider);
  const quantity = parseAmount(amount, token.decimals);
  if (quantity <= 0n) throw new Error("Amount must be positive");
  if (!(Number(minutes) > 0)) throw new Error("Minutes must be positive");
  const start = await chainTime(provider);
  const r = await leftur.createStream({
    unit: token.unit,
    amount: quantity,
    start,
    end: start + Math.round(Number(minutes) * 60_000),
    recipient,
  });
  await r.built.sign();
  await r.built.submit();
  await waitForTx(provider, r.built.txHash);
  console.log(`Stream of ${fmt(quantity, token)} created: ${r.built.txHash}\nPosition: ${r.position}\nNFT unit: ${r.unit}`);
}

/** List Position NFT `position` for `amount` (display units) of `tokenSpec`. */
async function listToken(position: string, amount: string, tokenSpec: string, expiryHours?: string) {
  const { env, deployment, leftur, provider } = await connect();
  const token = await resolveToken(tokenSpec, env.network, deployment, provider);
  const askAmount = parseAmount(amount, token.decimals);
  const expiry = expiryHours ? (await chainTime(provider)) + Number(expiryHours) * 3_600_000 : null;
  const built = await leftur.list({ position, askUnit: token.unit, askAmount, expiry });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  console.log(`Listed for ${fmt(askAmount, token)}: ${built.txHash}`);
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
  const { env, deployment, leftur, provider } = await connect();
  for (const o of await leftur.fetchOffers()) {
    const amount = fmt(o.datum.offerAmount, await tokenOf(o.datum.offerUnit, env.network, deployment, provider));
    console.log(`${o.utxo.input.txHash}#${o.utxo.input.outputIndex}  ${o.datum.position}  offers ${amount}`);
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

/** The test stablecoin's policy: a native script only the operator's payment key signs. */
function testUsdPolicy(operator: string) {
  const script: NativeScript = { type: "sig", keyHash: paymentKeyHash(operator) };
  const policyId = resolveNativeScriptHash(script);
  const assetName = Buffer.from(TEST_USD.ticker).toString("hex");
  return { script, policyId, assetName, unit: policyId + assetName };
}

/** CIP-25 (721, version 2) metadata naming tUSD as a worthless test token. */
function testUsdMetadata(policyId: string, assetName: string) {
  const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)));
  const entry = {
    name: "tUSD (Leftur test token)",
    ticker: TEST_USD.ticker,
    decimals: TEST_USD.decimals,
    description: ["A test token for trying Leftur on a test network.", "It is not a stablecoin and is worth nothing."],
  };
  const value = new Map<unknown, unknown>([
    [bytes(policyId), new Map([[bytes(assetName), entry]])],
    ["version", 2],
  ]);
  return metadata({ metadataLabel: 721, value: value as never });
}

/**
 * On a test network, mint `amount` tUSD (display units, 6 decimals) to
 * `recipient` (default: the operator). The policy is the operator's key, so the
 * unit is the same on every run. Records the token and the mint in the deployment.
 */
async function mintTestUsd(amount: string, recipient?: string) {
  const env = requireEnv();
  if (env.network === "mainnet") throw new Error("mint-test-usd is for test networks only");
  const { wallet, provider, network } = await connect();
  const operator = await wallet.getChangeAddress();
  const { script, policyId, assetName, unit } = testUsdPolicy(operator);
  const quantity = parseAmount(amount, TEST_USD.decimals);
  if (quantity <= 0n) throw new Error("Amount must be positive");
  const to = recipient ?? operator;
  const built = await new TxBuilder({ network, provider }).build(
    [
      mint.native({ script, assets: { [assetName]: quantity } }),
      output({ address: to, value: { [unit]: quantity } }),
      testUsdMetadata(policyId, assetName),
    ],
    { payer: wallet },
  );
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, to);
  const step = freshTxName(env.network, "tusd-mint");
  recordTxs(env.network, { [step]: built.txHash }, { testStablecoin: { unit, ...TEST_USD, policyId } });
  console.log(`Minted ${formatAmount(quantity, TEST_USD.decimals)} tUSD to ${to}`);
  console.log(`  tx      ${built.txHash}  (${step})`);
  console.log(`  unit    ${unit}`);
  console.log(`  policy  ${policyId}`);
}

/** Poll `read` until `ok` holds (an indexer can trail a confirmed transaction). */
async function until<T>(what: string, read: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 120_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let v: T | undefined;
    try {
      v = await read();
    } catch {
      v = undefined;
    }
    if (v !== undefined && ok(v)) return v;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 4_000));
  }
}

/**
 * On a test network, the stream lifecycle in a native token, with the smoke
 * run's helper wallets: the operator funds them (the buyer also gets the
 * token), opens a stream for the contributor, the contributor claims part of
 * it and lists the rest for the same token, the buyer buys it (the trade fee
 * goes to the treasury in the token), and after the end the buyer claims the
 * rest, burning the Position NFT. Every tx is recorded as <prefix>-<step>.
 */
async function tokenSmoke(tokenSpec = "tUSD", amount = "1000", minutes = "12") {
  const env = requireEnv();
  const { leftur, provider, wallet, deployment, network } = await connect();
  const token = await resolveToken(tokenSpec, env.network, deployment, provider);
  if (token.unit === "lovelace") throw new Error("token-smoke runs a native token; for ADA use smoke");
  const quantity = parseAmount(amount, token.decimals);
  const durationMs = Math.round(Number(minutes) * 60_000);
  if (quantity <= 0n || !(durationMs > 0)) throw new Error("Amount and minutes must be positive");
  const prefix = token.ticker.toLowerCase().replace(/[^a-z0-9]+/g, "") || "token";
  const settleMs = env.provider.kind === "yaci" ? 0 : 20_000;

  const saved = smokeWallets(env.network);
  const sellerWallet = walletFrom(provider, env.networkId, saved.contributor);
  const buyerWallet = walletFrom(provider, env.networkId, saved.buyer);
  await sellerWallet.init();
  await buyerWallet.init();
  const [operator, seller, buyer] = await Promise.all([wallet, sellerWallet, buyerWallet].map((w) => w.getChangeAddress()));
  const as = (w: typeof wallet) =>
    new LefturContract({ provider, network, networkId: env.networkId, wallet: w, settings: leftur.settings });
  const { params } = await leftur.fetchParams();
  const treasury = params.treasury;
  if (treasury === seller) throw new Error("The seller is the treasury, so no trade fee would be paid");

  // The operator must hold the stream, its creation fee and the buyer's ask.
  const held = (await provider.fetchAddressUTxOs(operator)).reduce(
    (sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === token.unit)?.quantity ?? "0"),
    0n,
  );
  const buyerFunds = quantity; // more than any ask on what is left after the partial claim
  if (process.env.SMOKE_SKIP_FUND !== "yes" && held < 2n * quantity + quantity / 100n) {
    throw new Error(`The wallet holds ${fmt(held, token)}; this run needs about ${fmt(2n * quantity, token)}. Nothing was submitted.`);
  }

  console.log(`Token lifecycle on ${env.network}: ${fmt(quantity, token)} over ${minutes} min`);
  console.log(`  seller   ${seller}\n  buyer    ${buyer}\n  treasury ${treasury}`);
  const txs: Record<string, string> = {};
  const send = async (step: string, built: Awaited<ReturnType<LefturContract["list"]>>, address: string) => {
    const name = `${prefix}-${step}`;
    await built.sign();
    try {
      await built.submit();
    } catch (e) {
      throw new Error(`${name} was rejected: ${describeError(e)}`);
    }
    await waitForTx(provider, built.txHash, address);
    txs[name] = built.txHash;
    recordTxs(env.network, { [name]: built.txHash });
    console.log(`  ✓ ${name.padEnd(18)} ${cardanoscan(env.network, built.txHash)}`);
    if (settleMs) await new Promise((r) => setTimeout(r, settleMs));
    return built.txHash;
  };

  // 1. Fund the helpers: a collateral-sized UTxO and a balance each, and the token for the buyer.
  // On mainnet the ADA is real, so each helper gets only what its steps need; return-smoke sends
  // the rest back.
  const main = env.network === "mainnet";
  const collateral = main ? 2_000_000n : 5_000_000n;
  const balance = main ? 4_000_000n : 15_000_000n;
  // SMOKE_SKIP_FUND=yes reuses helpers an earlier, interrupted run already funded.
  if (process.env.SMOKE_SKIP_FUND === "yes") {
    console.log("  · fund skipped: the helper wallets were funded by an earlier run");
  } else {
    const fund = await new TxBuilder({ network, provider }).build(
      [
        output({ address: seller, value: { lovelace: collateral } }),
        output({ address: seller, value: { lovelace: balance } }),
        output({ address: buyer, value: { lovelace: collateral } }),
        output({ address: buyer, value: { lovelace: balance } }),
        output({ address: buyer, value: { [token.unit]: buyerFunds } }),
      ],
      { payer: wallet },
    );
    await send("fund", fund, buyer);
  }

  // 2. The operator opens a stream for the seller.
  const start = await chainTime(provider);
  const end = start + durationMs;
  const created = await as(wallet).createStream({
    unit: token.unit,
    amount: quantity,
    start,
    end,
    recovery: end + 60 * 60_000,
    recipient: seller,
  });
  const createHash = await send("create", created.built, seller);

  // 3. The seller claims what has vested, about a third of the way in.
  const sellerSide = as(sellerWallet);
  await waitUntil(provider, start + Math.floor(durationMs / 3));
  let stream = await until("the new stream", () => sellerSide.findStream(created.position), (s) => s?.utxo.input.txHash === createHash);
  const partial = await sellerSide.claim(stream!, await chainTime(provider));
  if (partial.final) throw new Error("Expected a partial claim");
  console.log(`    claiming ${fmt(partial.claimed[token.unit] ?? 0n, token)} (partial)`);
  const claimHash = await send("claim", partial.built, seller);

  // 4. The seller lists what is left for 90% of it, in the same token.
  stream = await until("the continuing stream", () => sellerSide.findStream(created.position), (s) => s?.utxo.input.txHash === claimHash);
  const left = stream!.locked[token.unit] ?? 0n;
  const ask = (left * 90n) / 100n;
  console.log(`    listing ${fmt(left, token)} still locked for ${fmt(ask, token)}`);
  const listHash = await send("list", await sellerSide.list({ position: created.position, askUnit: token.unit, askAmount: ask }), seller);

  // 5. The buyer takes it; seller and treasury are paid in the token in the same transaction.
  const buyerSide = as(buyerWallet);
  const listing = await until("the listing", () => buyerSide.listingFromTx(listHash), (l) => l !== undefined);
  const bought = await buyerSide.buy(listing!, await chainTime(provider));
  const buyHash = await send("buy", bought.built, buyer);

  // The fee check: the treasury output tagged with the listing's reference.
  const outs = await until("the buy outputs", () => provider.fetchUTxOs(buyHash), (u) => u.length > 0);
  const qty = (u: (typeof outs)[number], unit: string) => BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0");
  const feeOut = outs.find((u) => u.output.address === treasury && qty(u, token.unit) > 0n);
  const sellerOut = outs.find((u) => u.output.address === seller && qty(u, token.unit) > 0n);
  const feePaid = feeOut ? qty(feeOut, token.unit) : 0n;
  console.log(
    `    trade fee: expected ${fmt(bought.fee, token)} (${params.tradeFeeBps} bps of ${fmt(ask, token)}), ` +
      `treasury got ${fmt(feePaid, token)} + ${ada(feeOut ? qty(feeOut, "lovelace") : 0n)}`,
  );
  console.log(
    `    seller got ${fmt(sellerOut ? qty(sellerOut, token.unit) : 0n, token)} + ${ada(sellerOut ? qty(sellerOut, "lovelace") : 0n)}`,
  );
  if (!feeOut || feePaid < bought.fee || bought.fee <= 0n) throw new Error("The treasury did not receive the trade fee");
  if (qty(feeOut, "lovelace") < MIN_OUTPUT_LOVELACE) console.log("    note: fee output carries less than 1.5 ADA");

  // 6. After the end, the buyer claims the rest and burns the Position NFT.
  await waitUntil(provider, end + 1_000);
  stream = await until("the stream before the final claim", () => buyerSide.findStream(created.position), (s) => s !== undefined);
  const final = await buyerSide.claim(stream!, await chainTime(provider));
  if (!final.final) throw new Error("Expected the final claim");
  console.log(`    claiming ${fmt(final.claimed[token.unit] ?? 0n, token)} (final, burns the Position NFT)`);
  await send("final-claim", final.built, buyer);

  console.log(`\nToken lifecycle complete. Recorded in ${deploymentFile(env.network)}`);
}

// Commands that submit transactions.
const WRITES = new Set([
  "settings-init", "set-paused", "create", "claim", "list", "buy", "cancel", "recover", "smoke", "return-smoke",
  "batch", "split", "offer", "accept", "withdraw", "seed", "create-token", "list-token", "mint-test-usd", "token-smoke",
]);
// Commands that only make sense on a test network: refused on mainnet before anything else.
const TEST_ONLY = new Set(["seed", "mint-test-usd"]);

/** On mainnet, ask before anything that spends real ADA. */
async function confirmMainnet(cmd: string | undefined) {
  if (!cmd || !WRITES.has(cmd)) return;
  const r = loadEnv();
  if (r.ok && r.env.network === "mainnet" && TEST_ONLY.has(cmd)) throw new Error(`"${cmd}" is for test networks only`);
  if (!r.ok || r.env.network !== "mainnet" || process.env.LEFTUR_CONFIRM_MAINNET === "yes") return;
  if (!process.stdin.isTTY) {
    throw new Error(`"${cmd}" on mainnet spends real ADA. Re-run with LEFTUR_CONFIRM_MAINNET=yes to confirm.`);
  }
  console.log(`\n  MAINNET: "${cmd}" submits transactions that spend real ADA.`);
  console.log("");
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
    case "create-token":
      if (args.length < 3) throw new Error("usage: create-token <unit|ticker> <amount> <minutes> [recipient]");
      return createToken(args[0]!, args[1]!, args[2]!, args[3]);
    case "list-token":
      if (args.length < 3) throw new Error("usage: list-token <position> <amount> <unit|ticker> [expiryHours]");
      return listToken(args[0]!, args[1]!, args[2]!, args[3]);
    case "mint-test-usd":
      if (args.length < 1) throw new Error("usage: mint-test-usd <amount> [recipient]");
      return mintTestUsd(args[0]!, args[1]);
    case "token-smoke":
      return tokenSmoke(args[0], args[1], args[2]);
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

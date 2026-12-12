import { hasBundledBlueprint, LefturContract } from "./leftur.js";
import { DEFAULT_PARAMS, runLifecycle } from "./lifecycle.js";
import {
  createLefturFromEnv,
  createWalletFromEnv,
  type Deployment,
  deploymentFile,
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
//   smoke [minutes]                full lifecycle on the configured network,
//                                  recording every tx hash in the deployment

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
  console.log(
    `Params         paused=${params.paused} trade=${params.tradeFeeBps}bps create=${params.createFeeBps}bps treasury=${params.treasury}`,
  );
  if (pending) console.log(`Pending        applies after ${new Date(pending.applyAfter).toISOString()}`);
  const [streams, listings] = await Promise.all([leftur.fetchStreams(), leftur.fetchListings()]);
  console.log(`On chain       ${streams.length} stream(s), ${listings.length} listing(s)`);
}

async function settingsInit(treasuryArg?: string) {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) console.log("Funded the wallet from the devnet faucet.");
  const treasury = treasuryArg ?? process.env.TREASURY_ADDRESS ?? address;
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

async function smoke(minutes = "12") {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const address = await wallet.getChangeAddress();
  await topupOnDevnet(provider, address, "10000");
  const existing = loadDeployment(env.network);
  let d: Deployment = existing ?? { network: env.network, settings: undefined as never, txs: {} };
  console.log(`Running the full Leftur lifecycle on ${env.network} from ${address}`);
  const result = await runLifecycle({
    provider,
    network,
    networkId: env.networkId,
    operator: wallet,
    settings: existing?.settings,
    streamLovelace: 100_000_000n,
    durationMs: Number(minutes) * 60_000,
    fundLovelace: 120_000_000n,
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

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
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
    case "smoke":
      return smoke(args[0]);
    default:
      throw new Error(`Unknown command: ${cmd}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

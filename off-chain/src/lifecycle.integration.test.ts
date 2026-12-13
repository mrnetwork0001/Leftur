import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./leftur.js";
import { runLifecycle } from "./lifecycle.js";
import { resolveNetwork } from "./node.js";

// End-to-end test of the whole Leftur lifecycle on a local Yaci DevKit devnet:
//
//   Settings → create stream → partial claim → list → cancel → relist
//   → buy (0.5% fee to treasury) → batch create → split → offer & accept
//   → offer & withdraw → final claims & burns
//
// Runs only when a devnet is up (INDEXER_URL, set by the devnet's `just test`)
// and the blueprint is bundled; otherwise it skips so `just test` stays green.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

(canRun ? describe : describe.skip)("Leftur lifecycle on a Yaci devnet", () => {
  it("creates, claims, lists, cancels, sells with a protocol fee, and closes a stream", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const operator = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
    await operator.init();
    const address = await operator.getChangeAddress();
    // The devnet faucet can refuse a top-up while its previous one is still
    // waiting for a block, so retry each one for up to ~30 s.
    const topup = async (ada: string) => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await provider.addressTopup(address, ada);
        } catch (err) {
          if (attempt >= 15) throw err;
          await wait(2000);
        }
      }
    };
    await topup("10");
    await topup("10000");
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(address)).length < 2; i++) await wait(1000);

    const network = await resolveNetwork(
      { network: "preprod", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: words },
      provider,
    );

    const r = await runLifecycle({
      provider,
      network,
      networkId: 0,
      operator,
      streamLovelace: 100_000_000n,
      durationMs: 90_000,
      fundLovelace: 150_000_000n,
      returnFunds: true,
      log: console.log,
    });

    for (const step of [
      "settings", "create", "claim-partial", "list", "cancel", "relist", "buy", "claim-final",
      "batch-create", "split", "offer", "offer-accept", "offer-2", "offer-withdraw",
      "claim-batch", "claim-part-1", "claim-part-2",
      "return-contributor", "return-buyer",
    ]) {
      expect(r.txs[step], step).toMatch(/^[0-9a-f]{64}$/);
    }

    // The protocol fee landed at the treasury, tagged with the listing it settled.
    const buyOutputs = await provider.fetchUTxOs(r.txs.buy!);
    const feeOut = buyOutputs.find((u) => u.output.address === r.treasury && u.output.plutusData);
    expect(feeOut, "treasury fee output").toBeDefined();
    expect(BigInt(feeOut!.output.amount.find((a) => a.unit === "lovelace")!.quantity)).toBeGreaterThanOrEqual(r.fee);

    // The stream is closed: no vault UTxO left and the Position NFT is burned.
    expect(await r.leftur.findStream(r.position)).toBeUndefined();
    const operatorUtxos = await provider.fetchAddressUTxOs(address);
    expect(operatorUtxos.some((u) => u.output.amount.some((a) => a.unit.endsWith(r.position)))).toBe(false);

    // The accepted offer paid its fee to the treasury, tagged with the offer.
    const acceptOutputs = await provider.fetchUTxOs(r.txs["offer-accept"]!);
    const offerFeeOut = acceptOutputs.find((u) => u.output.address === r.treasury && u.output.plutusData);
    expect(offerFeeOut, "treasury fee output of the accepted offer").toBeDefined();
    expect(BigInt(offerFeeOut!.output.amount.find((a) => a.unit === "lovelace")!.quantity)).toBeGreaterThanOrEqual(r.offerFee);

    // Every batch and split stream is closed too, and nothing is left on offer.
    for (const position of [...r.batch, ...r.parts]) {
      expect(await r.leftur.findStream(position), position).toBeUndefined();
    }
    expect(await r.leftur.fetchOffers()).toHaveLength(0);

    // Everything the helper wallets held went back to the operator.
    expect(await provider.fetchAddressUTxOs(r.contributor)).toHaveLength(0);
    expect(await provider.fetchAddressUTxOs(r.buyer)).toHaveLength(0);
  }, 900_000);
});

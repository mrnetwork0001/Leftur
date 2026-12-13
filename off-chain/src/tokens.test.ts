import { describe, expect, it } from "vitest";
import { MAINNET_STABLECOINS, bareAssetName, fallbackInfo, knownTokens, nameFromUnit, parseAssetResponse } from "./tokens.js";

const POLICY = "ab".repeat(28);
const USDM = MAINNET_STABLECOINS[0]!.unit;

describe("token metadata", () => {
  it("strips CIP-67 labels from asset names", () => {
    expect(bareAssetName(USDM)).toBe("5553444d");
    expect(nameFromUnit(USDM)).toBe("USDM");
    expect(nameFromUnit(`${POLICY}000de1404e4654`)).toBe("NFT");
    expect(nameFromUnit(`${POLICY}744c4654`)).toBe("tLFT");
    // Not printable: the first hex characters.
    expect(nameFromUnit(`${POLICY}00ff00ff00ff`)).toBe("00ff00ff");
  });

  it("falls back to the asset name and 0 decimals", () => {
    expect(fallbackInfo(`${POLICY}744c4654`)).toMatchObject({ ticker: "tLFT", decimals: 0, stablecoin: false });
    expect(parseAssetResponse(`${POLICY}744c4654`, { asset: "x", metadata: null, onchain_metadata: null })).toMatchObject({
      ticker: "tLFT",
      decimals: 0,
    });
    expect(parseAssetResponse(`${POLICY}744c4654`, null).decimals).toBe(0);
  });

  it("reads the CIP-26 registry first", () => {
    const i = parseAssetResponse(USDM, {
      metadata: { name: "USDM", ticker: "USDM", decimals: 6, description: "stablecoin" },
      onchain_metadata: { name: "Mehen USD", decimals: 2 },
    });
    expect(i).toMatchObject({ ticker: "USDM", name: "USDM", decimals: 6 });
  });

  it("reads CIP-68 on-chain metadata when there is no registry entry", () => {
    const unit = `${POLICY}0014df10465553440a`.slice(0, 56 + 16);
    const i = parseAssetResponse(unit, { metadata: null, onchain_metadata: { name: "Foo Dollar", ticker: "FUSD", decimals: "6" } });
    expect(i).toMatchObject({ ticker: "FUSD", name: "Foo Dollar", decimals: 6 });
    // Name only: the ticker comes from the label-stripped asset name.
    const j = parseAssetResponse(`${POLICY}0014df10464f4f`, { onchain_metadata: { name: "Foo", decimals: 3 } });
    expect(j).toMatchObject({ ticker: "FOO", name: "Foo", decimals: 3 });
  });

  it("ignores nonsense decimals", () => {
    expect(parseAssetResponse(`${POLICY}41`, { metadata: { decimals: -1 } }).decimals).toBe(0);
    expect(parseAssetResponse(`${POLICY}41`, { metadata: { decimals: "6.5" } }).decimals).toBe(0);
    expect(parseAssetResponse(`${POLICY}41`, { metadata: { decimals: 40 } }).decimals).toBe(0);
  });

  it("knows the Mainnet stablecoins and the deployment's test token", () => {
    const main = knownTokens("mainnet");
    expect(main.get(USDM)).toMatchObject({ ticker: "USDM", decimals: 6, stablecoin: true, test: false });
    expect(main.size).toBe(4);
    expect(knownTokens("preprod").size).toBe(0);
    const t = knownTokens("preprod", { unit: `${POLICY}74555344`, ticker: "tUSD", name: "Leftur test USD", decimals: 6 });
    expect(t.get(`${POLICY}74555344`)).toMatchObject({ ticker: "tUSD", decimals: 6, stablecoin: true, test: true });
    expect(knownTokens("preprod", { unit: "not hex" }).size).toBe(0);
  });
});

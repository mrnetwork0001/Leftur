import { describe, expect, it } from "vitest";

import { assetLabel, formatAmount, isAssetUnit, MAINNET_STABLECOINS, parseAmount } from "./amounts.js";

describe("parseAmount", () => {
  it("converts display units to base units exactly", () => {
    expect(parseAmount("1000", 6)).toBe(1_000_000_000n);
    expect(parseAmount("1,000.25", 6)).toBe(1_000_250_000n);
    expect(parseAmount("0.000001", 6)).toBe(1n);
    expect(parseAmount(".5", 6)).toBe(500_000n);
    expect(parseAmount("7", 0)).toBe(7n);
    expect(parseAmount("7.000", 0)).toBe(7n);
    // No floating point drift on large amounts.
    expect(parseAmount("123456789012.345678", 6)).toBe(123_456_789_012_345_678n);
  });
  it("rejects junk, negatives and excess precision", () => {
    expect(() => parseAmount("", 6)).toThrow();
    expect(() => parseAmount(".", 6)).toThrow();
    expect(() => parseAmount("-1", 6)).toThrow();
    expect(() => parseAmount("1e6", 6)).toThrow();
    expect(() => parseAmount("1.0000001", 6)).toThrow(/decimal/);
    expect(() => parseAmount("1.5", 0)).toThrow(/decimal/);
  });
});

describe("formatAmount", () => {
  it("formats base units with separators and trims zeros", () => {
    expect(formatAmount(1_000_250_000n, 6)).toBe("1,000.25");
    expect(formatAmount(1_000_000_000_000n, 6)).toBe("1,000,000");
    expect(formatAmount(1n, 6)).toBe("0.000001");
    expect(formatAmount(250_000n, 0)).toBe("250,000");
    expect(formatAmount(0n, 6)).toBe("0");
  });
  it("round-trips with parseAmount", () => {
    for (const s of ["0.1", "12,345.678901", "999,999,999"]) expect(formatAmount(parseAmount(s, 6), 6)).toBe(s);
  });
});

describe("units and labels", () => {
  it("recognises native asset units", () => {
    for (const { unit } of Object.values(MAINNET_STABLECOINS)) expect(isAssetUnit(unit)).toBe(true);
    expect(isAssetUnit("lovelace")).toBe(false);
    expect(isAssetUnit("ab".repeat(27))).toBe(false);
    expect(isAssetUnit("ab".repeat(28))).toBe(true);
  });
  it("labels units by their asset name", () => {
    expect(assetLabel("lovelace")).toBe("ADA");
    expect(assetLabel("ab".repeat(28) + Buffer.from("tUSD").toString("hex"))).toBe("tUSD");
    // CIP-68 (333) fungible token label prefix is skipped.
    expect(assetLabel(MAINNET_STABLECOINS.USDM!.unit)).toBe("USDM");
    expect(assetLabel("ab".repeat(28) + "ff00ff")).toBe("ff00ff");
  });
});

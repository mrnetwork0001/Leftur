import { describe, expect, it } from "vitest";
import { deserializeDatum, serializeData } from "@meshsdk/core";

import {
  certificateSvg,
  decodeListingDatum,
  decodeOfferDatum,
  decodePositionDatum,
  derivedName,
  offerDatumData,
  decodeSettingsParams,
  hasBundledBlueprint,
  LefturContract,
  listingDatumData,
  positionDatumData,
  positionName,
  protocolSettingsData,
} from "./leftur.js";
import { claimable, feeOf, quote, requiredRemainder, vestedQuantity, YEAR_MS } from "./pricing.js";

const ADDR = "addr_test1qpw0djgj0x59ngrjvqthn7enhvruxnsavsw5th63la3mjel3tkc974sr23jmlzgq5zda4gtv8k9cy38756r9y3qgmkqqjz6aa7";
const cbor = (d: Parameters<typeof serializeData>[0]) => serializeData(d);

describe("Position NFT naming (mirrors position_nft.position_name)", () => {
  it("is the output index byte followed by 31 bytes of the tx id", () => {
    const txHash = "5eed".repeat(16);
    expect(positionName({ txHash, outputIndex: 3 })).toBe("03" + txHash.slice(0, 62));
    expect(positionName({ txHash, outputIndex: 3 })).toHaveLength(64);
  });
  it("differs by output index and rejects indexes above 255", () => {
    const txHash = "ab".repeat(32);
    expect(positionName({ txHash, outputIndex: 0 })).not.toBe(positionName({ txHash, outputIndex: 1 }));
    expect(() => positionName({ txHash, outputIndex: 256 })).toThrow();
  });
});

describe("derived names (mirror position_nft.derived_name)", () => {
  const ref = { txHash: "5eed".repeat(16), outputIndex: 3 };
  it("is Blake2b-256 of tx id ++ output index (2 bytes) ++ index (1 byte)", () => {
    // The devnet lifecycle proves these match the validator: a batch or a
    // split mints under exactly these names or the transaction fails.
    expect(derivedName(ref, 0)).toBe("1d126c89743a055e0b143e815c6a5e98d1b76720254f803b88070be6847b9f49");
    expect(derivedName(ref, 1)).toBe("3e9001e3e3fd722e1fbe61c0db9eedf72424a237d369b3591f0f3a5fcfdd0218");
  });
  it("differs by reference and index, and rejects indexes above 255", () => {
    expect(derivedName(ref, 0)).not.toBe(derivedName({ ...ref, outputIndex: 4 }, 0));
    expect(() => derivedName(ref, 256)).toThrow();
  });
});

describe("position certificate", () => {
  it("is plain ASCII, so it encodes to base64 in any runtime", () => {
    const svg = certificateSvg({ position: "ab".repeat(32), unit: "lovelace", total: 1_250_500_000n, end: 1_800_000_000_000 });
    expect(svg).toMatch(/^[\x20-\x7e]+$/);
    expect(svg).toContain("1,250.5 ADA");
    expect(svg).toContain("2027-01-15");
  });

  it("writes a token amount in display units with its ticker", () => {
    const usdm = "c48cbb3d5e57ed56e276bc45f99ab39abe94e6cd7ac39fb402da47ad0014df105553444d";
    const at = (unit: string, total: bigint) => certificateSvg({ position: "ab".repeat(32), unit, total, end: 1_800_000_000_000 });
    expect(at(usdm, 1_500_000n)).toContain("1.5 USDM");
    // A token with no known decimals shows its name and whole units.
    expect(at("00".repeat(28) + Buffer.from("tLFT").toString("hex"), 250_000n)).toContain("250,000 tLFT");
  });
});

describe("datum codecs round-trip", () => {
  it("OfferDatum with and without expiry", () => {
    for (const expiry of [null, 1_700_000_000_000]) {
      const d = {
        positionPolicy: "bb".repeat(28),
        position: "aa".repeat(32),
        bidder: ADDR,
        offerUnit: "lovelace",
        offerAmount: 400_000_000n,
        expiry,
      };
      expect(decodeOfferDatum(cbor(offerDatumData(d)), 0)).toEqual(d);
    }
  });
  it("PositionDatum", () => {
    const d = {
      position: "03" + "aa".repeat(31),
      beneficiaryScript: "bb".repeat(28),
      lockerKeyHash: "cc".repeat(28),
      bundle: [{ unit: "lovelace", total: 1_000_000_000n }],
      start: 1_000,
      end: 2_000,
      recovery: 3_000,
    };
    expect(decodePositionDatum(cbor(positionDatumData(d)))).toEqual(d);
  });
  it("ListingDatum with and without expiry", () => {
    for (const expiry of [null, 1_700_000_000_000]) {
      const d = { position: "01" + "aa".repeat(31), seller: ADDR, askUnit: "lovelace", askAmount: 940_000_000n, expiry };
      expect(decodeListingDatum(cbor(listingDatumData(d)), 0)).toEqual(d);
    }
  });
  it("ProtocolSettings, wrapped as the Settings datum's current value", () => {
    const p = { paused: true, treasury: ADDR, tradeFeeBps: 50, createFeeBps: 25 };
    const settingsDatum = cbor({ alternative: 0, fields: [protocolSettingsData(p), { alternative: 1, fields: [] }, { alternative: 1, fields: [] }] });
    expect(decodeSettingsParams(settingsDatum, 0)).toEqual(p);
    // The typed Settings validator only admits Constr(0, [_]).
    const current = deserializeDatum<{ constructor: number; fields: unknown[] }>(cbor(protocolSettingsData(p)));
    expect(Number(current.constructor)).toBe(0);
    expect(current.fields).toHaveLength(1);
  });
});

describe("pricing", () => {
  it("vests linearly with floor rounding, like the library", () => {
    expect(vestedQuantity(1000n, 0, 3, 1)).toBe(333n);
    expect(vestedQuantity(1000n, 0, 100, -5)).toBe(0n);
    expect(vestedQuantity(1000n, 0, 100, 500)).toBe(1000n);
    expect(requiredRemainder(1000n, 0, 3, 1)).toBe(667n);
  });
  it("splits fees exactly", () => {
    expect(feeOf(940_000_000n, 50)).toBe(4_700_000n);
    expect(feeOf(1_000_000_000n, 25)).toBe(2_500_000n);
    expect(feeOf(199n, 50)).toBe(0n);
  });
  it("prices a 12-month stream at 94% of face as ~13% APY", () => {
    const q = quote({ total: 10_000n, locked: 10_000n, start: 0, end: YEAR_MS }, 9_400, 0);
    expect(q.discount).toBeCloseTo(0.06, 5);
    expect(q.apy!).toBeGreaterThan(0.12);
    expect(q.apy!).toBeLessThan(0.14);
  });
  it("counts already-vested funds as immediately claimable", () => {
    const s = { total: 1000n, locked: 800n, start: 0, end: 100 };
    expect(claimable(s, 50)).toBe(300n);
  });
});

describe.runIf(hasBundledBlueprint())("scripts", () => {
  it("derive the vault (= Position NFT policy) and market from the Settings NFT", () => {
    const settings = { policyId: "11".repeat(28), tokenName: "", address: "" };
    const a = LefturContract.deriveScripts(settings, () => "addr");
    const b = LefturContract.deriveScripts({ ...settings, policyId: "22".repeat(28) }, () => "addr");
    expect(a.vault.hash).toMatch(/^[0-9a-f]{56}$/);
    expect(a.market.hash).not.toBe(a.vault.hash);
    expect(a.offer.hash).toMatch(/^[0-9a-f]{56}$/);
    expect(new Set([a.vault.hash, a.market.hash, a.offer.hash]).size).toBe(3);
    expect(a.vault.hash).not.toBe(b.vault.hash);
  });
});

// Known USD stablecoins on Cardano Mainnet. Units (policy id + asset name hex)
// checked against the chain's asset registry on 2026-12-13: each exists and has
// 6 decimals. Preprod has no real stablecoins; its test token ("tUSD", minted by
// the Leftur operator) comes from deployments/preprod.json `testStablecoin`.

export type Stablecoin = {
  unit: string;
  ticker: string;
  name: string;
  decimals: number;
  /** A token Leftur minted for testing, worth nothing. */
  test?: boolean;
};

export const MAINNET_STABLECOINS: Stablecoin[] = [
  {
    unit: "c48cbb3d5e57ed56e276bc45f99ab39abe94e6cd7ac39fb402da47ad0014df105553444d",
    ticker: "USDM",
    name: "USDM",
    decimals: 6,
  },
  {
    unit: "8db269c3ec630e06ae29f74bc39edd1f87c819f1056206e879a1cd61446a65644d6963726f555344",
    ticker: "DJED",
    name: "Djed USD",
    decimals: 6,
  },
  {
    unit: "f66d78b4a3cb3d37afa0ec36461e51ecbde00f26c8f0a68f94b6988069555344",
    ticker: "iUSD",
    name: "iUSD",
    decimals: 6,
  },
  {
    unit: "fe7c786ab321f41c654ef6c1af7b3250a613c24e4213e0425a7ae45655534441",
    ticker: "USDA",
    name: "USDA",
    decimals: 6,
  },
];

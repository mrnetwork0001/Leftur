import { config } from "./config";

// The deployment record written by `just deploy-preprod` (off-chain CLI) to
// ../deployments/<network>.json. Absent until the protocol is deployed, in
// which case the app shows clearly labelled demo data.

export type Deployment = {
  network: string;
  settingsPolicyId?: string;
  settingsTokenName?: string;
  settingsAddress?: string;
  vaultHash?: string;
  vaultAddress?: string;
  marketHash?: string;
  marketAddress?: string;
  txs: Record<string, string>;
};

const files = import.meta.glob<Deployment>("../../../deployments/*.json", { eager: true, import: "default" });

export const deployment: Deployment | null =
  Object.entries(files).find(([path]) => path.endsWith(`/${config.network}.json`))?.[1] ?? null;

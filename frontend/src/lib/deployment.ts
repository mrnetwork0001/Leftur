import { config } from "./config";

// The deployment record written by `just deploy-preprod` / `just deploy-mainnet` to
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
  offerHash?: string;
  offerAddress?: string;
  txs: Record<string, string>;
};

const files = import.meta.glob<Deployment>("../../../deployments/*.json", { eager: true, import: "default" });

/** The deployment record for any network, whichever one the app is on. */
export const deploymentFor = (n: string): Deployment | null => byNetwork(n);

const byNetwork = (n: string) => Object.entries(files).find(([path]) => path.endsWith(`/${n}.json`))?.[1] ?? null;

/** The deployment on the network the app is on. */
export const deployment: Deployment | null = byNetwork(config.network);

/** Whether Leftur has a deployment record for a network (the switch marks those without). */
export const isDeployed = (n: string) => byNetwork(n)?.settingsPolicyId != null;

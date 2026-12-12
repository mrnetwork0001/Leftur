import { useState } from "react";
import { Badge, Button, Card } from "../components/ui";
import { config, explorer, type ProviderKind } from "../lib/config";
import { useWallet } from "../lib/wallet";

const lifecycle: [string, string][] = [
  ["settings", "Settings deployed (contracts-library)"],
  ["create", "Stream created · Position NFT minted"],
  ["claim-partial", "Partial claim"],
  ["list", "Listed for sale"],
  ["cancel", "Listing cancelled by seller"],
  ["relist", "Listed again"],
  ["buy", "Bought · 0.5% fee to treasury"],
  ["claim-final", "Final claim · NFT burned"],
];

function Hash({ value, href }: { value?: string; href?: string }) {
  if (!value) return <Badge tone="amber">not deployed yet</Badge>;
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className="break-all font-mono text-xs text-mint hover:underline">
      {value} ↗
    </a>
  ) : (
    <span className="break-all font-mono text-xs text-muted">{value}</span>
  );
}

export function Verify() {
  const { deployment, providerSettings, setProviderSettings, live } = useWallet();
  const [provider, setProvider] = useState<ProviderKind>(providerSettings.provider);
  const [key, setKey] = useState(providerSettings.key);
  const [saved, setSaved] = useState(false);
  const d = deployment;

  const rows: [string, string, string | undefined, string | undefined][] = [
    ["Position NFT policy ID", "leftur_vault · mint", d?.vaultHash, d?.vaultHash && explorer.policy(d.vaultHash)],
    ["Vault script address", "leftur_vault · spend", d?.vaultAddress, d?.vaultAddress && explorer.address(d.vaultAddress)],
    ["Market script hash", "leftur_market · spend", d?.marketHash, undefined],
    ["Market script address", "leftur_market · spend", d?.marketAddress, d?.marketAddress && explorer.address(d.marketAddress)],
    ["Settings NFT policy ID", "contracts-library settings_typed", d?.settingsPolicyId, d?.settingsPolicyId && explorer.policy(d.settingsPolicyId)],
    ["Settings address", "contracts-library settings_typed", d?.settingsAddress, d?.settingsAddress && explorer.address(d.settingsAddress)],
  ];

  return (
    <div className="mx-auto max-w-page px-5 py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Preprod proof</h1>
      <p className="mt-2 max-w-2xl text-muted">
        Script hashes, addresses and a Cardanoscan link for every lifecycle transaction on {config.network}.
      </p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="border-b border-line px-5 py-4 font-semibold">Deployed scripts</div>
            <ul className="divide-y divide-line">
              {rows.map(([name, kind, value, href]) => (
                <li key={name} className="grid gap-1 px-5 py-4 sm:grid-cols-[220px_1fr] sm:gap-4">
                  <div>
                    <div className="text-sm">{name}</div>
                    <div className="font-mono text-[11px] text-faint">{kind}</div>
                  </div>
                  <div className="min-w-0 self-center">
                    <Hash value={value} href={href} />
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="overflow-hidden">
            <div className="border-b border-line px-5 py-4 font-semibold">Lifecycle transactions</div>
            <ol className="divide-y divide-line">
              {lifecycle.map(([key, label], i) => {
                const hash = d?.txs?.[key];
                return (
                  <li key={key} className="grid gap-1 px-5 py-4 sm:grid-cols-[260px_1fr] sm:gap-4">
                    <span className="flex items-center gap-3 text-sm">
                      <span className="font-mono text-xs text-faint">{String(i + 1).padStart(2, "0")}</span>
                      {label}
                    </span>
                    <div className="min-w-0 self-center">
                      {hash ? <Hash value={hash} href={explorer.tx(hash)} /> : <span className="text-xs text-faint">pending</span>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>

        <Card className="h-fit p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Chain provider</h2>
            {live ? <Badge tone="mint">connected</Badge> : <Badge>not set</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted">
            Bring your own free Blockfrost or Koios key. It is kept in this browser's local storage and only sent to
            that provider.
          </p>
          <div className="mt-5 flex rounded-xl border border-line p-1 text-sm">
            {(["blockfrost", "koios"] as ProviderKind[]).map((p) => (
              <button
                key={p}
                onClick={() => setProvider(p)}
                className={`flex-1 rounded-lg px-3 py-1.5 capitalize transition ${provider === p ? "bg-raised text-fg" : "text-muted"}`}
              >
                {p}
              </button>
            ))}
          </div>
          <input
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setSaved(false);
            }}
            placeholder={provider === "blockfrost" ? "preprodXXXXXXXXXXXXXXXX" : "Koios API token"}
            className="mt-3 w-full rounded-xl border border-line bg-ink px-3.5 py-2.5 font-mono text-sm outline-none focus:border-mint/60"
          />
          <Button
            className="mt-3 w-full"
            onClick={() => {
              setProviderSettings({ provider, key: key.trim() });
              setSaved(true);
            }}
          >
            {saved ? "Saved ✓" : "Save provider"}
          </Button>
          <p className="mt-3 text-xs text-faint">
            Free keys:{" "}
            <a href="https://blockfrost.io" target="_blank" rel="noreferrer" className="text-mint hover:underline">
              blockfrost.io
            </a>{" "}
            (choose Preprod) or{" "}
            <a href="https://koios.rest" target="_blank" rel="noreferrer" className="text-mint hover:underline">
              koios.rest
            </a>
            .
          </p>
          {!d && (
            <p className="mt-4 rounded-xl border border-amber/25 bg-amber/5 p-3 text-xs text-amber">
              No deployment record for {config.network} yet. Run <code>just deploy-preprod</code> to create one.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

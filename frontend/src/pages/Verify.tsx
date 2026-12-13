import { IconCheck } from "../components/Icons";
import { useState, type ReactNode } from "react";
import {
  Address,
  Button,
  Glass,
  GlassHead,
  inputCls,
  KeyValue,
  Notice,
  PageHeader,
  Pill,
  Segmented,
  Spinner,
} from "../components/ui";
import { config, explorer, hasDefaultProvider, hasOwnProviderSettings, keyNetworkMismatch, type ProviderKind } from "../lib/config";
import { useStreams } from "../lib/streams";
import { useWallet } from "../lib/wallet";

// Every claim the landing page makes, the validator code that enforces it, the
// Aiken tests that prove it, and the on-chain transaction that shows it.

type Claim = { claim: string; where: string; tests: string[]; tx?: string };

const CLAIMS: Claim[] = [
  {
    claim: "Each Position NFT is unique and exists only with a fully funded vault.",
    where: "leftur_vault · mint Create",
    tests: ["create_without_spending_seed_fails", "create_minting_two_tokens_fails", "create_underfunded_vault_fails"],
    tx: "create",
  },
  {
    claim: "Every new stream pays the 0.25% creation fee to the treasury in Settings.",
    where: "leftur_vault · mint Create",
    tests: ["create_with_underpaid_fee_fails", "create_with_untagged_fee_fails", "prop_create_fee_short_is_rejected"],
    tx: "create",
  },
  {
    claim: "Only the NFT holder can claim, and never more than has vested.",
    where: "leftur_vault · spend Claim → vesting/linear",
    tests: ["vault_claim_without_position_nft_fails", "vault_over_claim_by_one_lovelace_fails", "prop_vault_claim_one_more_than_vested_fails"],
    tx: "claim-partial",
  },
  {
    claim: "A claim cannot rewrite the schedule or merge two streams.",
    where: "vesting/linear continuation rules",
    tests: ["vault_continuation_with_tampered_end_time_fails", "vault_two_instances_cannot_merge_into_one_continuation"],
    tx: "claim-partial",
  },
  {
    claim: "Only the seller can cancel a listing.",
    where: "leftur_market · spend Cancel",
    tests: ["market_cancel_without_signature_fails", "market_cancel_by_buyer_fails"],
    tx: "cancel",
  },
  {
    claim: "A sale pays the seller and the 0.5% trade fee in the same transaction.",
    where: "leftur_market · spend Buy",
    tests: ["market_buy_underpaying_seller_fails", "market_buy_underpaying_fee_fails", "prop_market_buy_exact_split_succeeds"],
    tx: "buy",
  },
  {
    claim: "One payment cannot settle two listings.",
    where: "protocol.paid_to · output tagged with the listing's out ref",
    tests: ["market_one_payment_cannot_settle_two_listings", "market_untagged_payment_fails"],
    tx: "buy",
  },
  {
    claim: "Fees come from the authenticated Settings UTxO and never exceed 10%.",
    where: "protocol.read · contracts-library get_settings_datum",
    tests: ["market_buy_with_counterfeit_zero_fee_settings_fails", "market_buy_with_out_of_range_fee_setting_fails"],
    tx: "settings",
  },
  {
    claim: "The final claim empties the vault and burns the NFT.",
    where: "leftur_vault · spend Claim + mint Burn",
    tests: ["vault_final_claim_with_burn", "vault_final_claim_without_burn_fails"],
    tx: "claim-final",
  },
  {
    claim: "A payroll batch pays the creation fee for every stream it opens.",
    where: "leftur_vault · mint CreateMany",
    tests: ["create_many_paying_only_one_streams_fee_fails", "create_many_reusing_one_vault_for_two_nfts_fails", "prop_create_many_fee_short_is_rejected"],
    tx: "batch-create",
  },
  {
    claim: "Splitting a position moves no value out and changes no schedule.",
    where: "leftur_vault · spend SplitPosition + mint MintSplit",
    tests: ["split_with_inflated_totals_fails", "split_with_unfair_shares_fails", "prop_split_losing_one_lovelace_is_rejected"],
    tx: "split",
  },
  {
    claim: "An offer is paid out only if the bidder gets the NFT and the treasury its fee.",
    where: "leftur_offer · spend Accept",
    tests: ["offer_accept_without_delivering_the_nft_fails", "offer_accept_underpaying_fee_fails", "offer_one_nft_cannot_settle_two_offers"],
    tx: "offer-accept",
  },
  {
    claim: "Only the bidder can take an offer back.",
    where: "leftur_offer · spend Withdraw",
    tests: ["offer_withdraw_without_signature_fails", "offer_withdraw_by_seller_fails"],
    tx: "offer-withdraw",
  },
  {
    claim: "A sale by the treasury itself cannot skip the fee.",
    where: "leftur_market · spend Buy, seller == treasury",
    tests: ["market_buy_from_treasury_seller_skipping_fee_fails", "market_buy_from_treasury_seller_paying_in_full"],
  },
  {
    claim: "Pausing never blocks claims, cancels or recovery.",
    where: "LefturParams.paused checked in Create and Buy only",
    tests: ["market_cancel_is_allowed_while_paused", "create_while_paused_fails", "market_buy_while_paused_fails"],
  },
];

const LIFECYCLE: [string, string][] = [
  ["settings", "Settings deployed (contracts-library)"],
  ["create", "Stream created · Position NFT minted"],
  ["claim-partial", "Partial claim"],
  ["list", "Listed for sale"],
  ["cancel", "Listing cancelled by the seller"],
  ["relist", "Listed again"],
  ["buy", "Bought · fee to treasury"],
  ["batch-create", "Payroll: two streams in one transaction"],
  ["split", "Position split in two"],
  ["offer", "Offer placed"],
  ["offer-accept", "Offer accepted · NFT to bidder, fee to treasury"],
  ["offer-withdraw", "A second offer withdrawn by its bidder"],
  ["claim-final", "Final claim · NFT burned"],
];

export function Verify() {
  const { deployment, providerSettings, setProviderSettings, resetProviderSettings, live } = useWallet();
  const { streams, params, error } = useStreams();
  // Leftur's own key is the default. A visitor can save their own, kept in this browser only;
  // the form starts empty so the shared key is never shown in it.
  const [own, setOwn] = useState(hasOwnProviderSettings);
  const [editing, setEditing] = useState(!hasDefaultProvider && !hasOwnProviderSettings());
  const [provider, setProvider] = useState<ProviderKind>(own ? providerSettings.provider : "blockfrost");
  const [key, setKey] = useState(own ? providerSettings.key : "");
  const [apiKey, setApiKey] = useState(own ? (providerSettings.apiKey ?? "") : "");
  const [saved, setSaved] = useState(false);
  const ownLabel =
    providerSettings.provider === "koios"
      ? "Koios"
      : providerSettings.provider === "url"
        ? (() => {
            try {
              return new URL(providerSettings.key).host;
            } catch {
              return "your endpoint";
            }
          })()
        : "Blockfrost";
  const d = deployment;
  const txs = d?.txs ?? {};

  const checks: { k: string; v: ReactNode; ok: boolean | null }[] = [
    {
      k: "Settings UTxO found by its NFT",
      v: params ? "yes" : live ? (error ? "could not read" : "reading…") : "needs a provider key",
      ok: params ? true : live && error ? false : null,
    },
    { k: "Trade fee", v: params ? `${params.tradeFeeBps} bps` : "—", ok: params ? params.tradeFeeBps <= 1000 : null },
    { k: "Creation fee", v: params ? `${params.createFeeBps} bps` : "—", ok: params ? params.createFeeBps <= 1000 : null },
    { k: "Protocol paused", v: params ? (params.paused ? "yes" : "no") : "—", ok: params ? !params.paused : null },
    {
      k: "Open vaults / listings",
      v: live && streams ? `${streams.length} / ${streams.filter((s) => s.state === "listed").length}` : "—",
      ok: live && streams ? true : null,
    },
  ];

  return (
    <div className="mx-auto max-w-page px-5 pt-12">
      <PageHeader
        label="Proof"
        title="Every claim,"
        accent="next to its test."
        right={live ? <Pill tone="live" dot>reading {config.network}</Pill> : <Pill tone="demo">no provider key</Pill>}
      >
        What Leftur says, the validator code that enforces it, the Aiken tests that try to break it, and the{" "}
        {config.network} transaction that shows it working.
      </PageHeader>

      <div className="mt-10 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <Glass className="overflow-hidden">
            <GlassHead title="Claims" meta={`${CLAIMS.length} claims · 121 tests in on-chain/validators`} />
            <ul className="divide-y divide-white/[0.05]">
              {CLAIMS.map((c) => (
                <li key={c.claim} className="grid gap-3 px-5 py-4 lg:grid-cols-[1.2fr_1fr]">
                  <div>
                    <div className="text-[14.5px] text-paper">{c.claim}</div>
                    <div className="mt-1 font-mono text-[11px] text-azure">{c.where}</div>
                  </div>
                  <div className="min-w-0 space-y-1">
                    {c.tests.map((t) => (
                      <div key={t} className="flex items-center gap-2 font-mono text-[11px] text-dim">
                        <IconCheck className="text-stream" />
                        <span className="truncate" title={t}>
                          {t}
                        </span>
                      </div>
                    ))}
                    {c.tx && (
                      <div className="pt-1 font-mono text-[11px]">
                        {txs[c.tx] ? (
                          <a href={explorer.tx(txs[c.tx]!)} target="_blank" rel="noreferrer" className="text-azure hover:underline">
                            {c.tx} tx {txs[c.tx]!.slice(0, 12)}… ↗
                          </a>
                        ) : (
                          <span className="text-faint">{c.tx} tx: pending deployment</span>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Glass>

          <Glass className="overflow-hidden" tour="proof">
            <GlassHead title={`Lifecycle on ${config.label}`} meta={`written by just smoke-${config.network}`} />
            <ol className="divide-y divide-white/[0.05]">
              {LIFECYCLE.map(([k, label], i) => (
                <li key={k} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[280px_1fr] sm:gap-4">
                  <span className="flex items-center gap-3 text-sm text-paper">
                    <span className="num text-xs text-azure">{String(i + 1).padStart(2, "0")}</span>
                    {label}
                  </span>
                  <span className="min-w-0 self-center">
                    {txs[k] ? <Address value={txs[k]!} kind="tx" head={16} tail={8} /> : <span className="font-mono text-xs text-faint">pending</span>}
                  </span>
                </li>
              ))}
            </ol>
          </Glass>
        </div>

        <div className="space-y-6">
          <Glass lit className="overflow-hidden" tour="provider">
            <GlassHead title="Chain provider" right={live ? <Pill tone="live">connected</Pill> : <Pill>not set</Pill>} />
            <div className="p-5">
              {!editing && !own && hasDefaultProvider && (
                <>
                  <p className="text-sm leading-relaxed text-dim">
                    Using <span className="text-paper">Leftur's shared key</span>. Nothing to set up. You can use your own
                    free key instead; it stays in this browser and is only sent to that provider.
                  </p>
                  <Button className="mt-4 w-full" variant="secondary" onClick={() => setEditing(true)}>
                    Use your own key
                  </Button>
                </>
              )}
              {!editing && own && (
                <>
                  <p className="text-sm leading-relaxed text-dim">
                    Using <span className="text-paper">your own key</span> ({ownLabel}), saved in this browser only.
                  </p>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <Button variant="secondary" onClick={() => setEditing(true)}>
                      Change
                    </Button>
                    {hasDefaultProvider && (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          resetProviderSettings();
                          setOwn(false);
                          setKey("");
                          setApiKey("");
                          setProvider("blockfrost");
                        }}
                      >
                        Back to Leftur's key
                      </Button>
                    )}
                  </div>
                </>
              )}
              {editing && (
                <>
                  <p className="text-sm leading-relaxed text-dim">
                    {hasDefaultProvider
                      ? "Your own free key. It stays in this browser's local storage and is only sent to that provider."
                      : "Bring your own free key. It stays in this browser's local storage and is only sent to that provider."}
                  </p>
              <div className="mt-5">
                <Segmented<ProviderKind>
                  value={provider}
                  onChange={setProvider}
                  options={[
                    ["blockfrost", "Blockfrost"],
                    ["koios", "Koios"],
                    ["url", "Endpoint URL"],
                  ]}
                />
              </div>
              <input
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setSaved(false);
                }}
                placeholder={
                  provider === "blockfrost"
                    ? `${config.network}XXXXXXXXXXXXXXXX`
                    : provider === "koios"
                      ? "Koios API token"
                      : `https://cardano-${config.network}.blockfrost-m1.dmtr.host`
                }
                className={`${inputCls} mt-3 font-mono`}
              />
              {provider === "url" && (
                <input
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setSaved(false);
                  }}
                  placeholder="API key (Demeter port key, if the endpoint needs one)"
                  type="password"
                  autoComplete="off"
                  className={`${inputCls} mt-2 font-mono`}
                />
              )}
              {keyNetworkMismatch({ provider, key }) && (
                <p className="mt-2 text-xs text-refused">
                  This is a {keyNetworkMismatch({ provider, key })} key. {config.label} needs a key that starts with "
                  {config.network}".
                </p>
              )}
              <Button
                className="mt-3 w-full"
                disabled={!key.trim()}
                onClick={() => {
                  setProviderSettings({ provider, key: key.trim(), apiKey: provider === "url" ? apiKey.trim() : undefined });
                  setSaved(true);
                  setOwn(true);
                  setEditing(false);
                }}
              >
                {saved ? "Saved" : "Save provider"}
              </Button>
                  {hasDefaultProvider && (
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="mt-2 w-full text-center text-xs text-mute hover:text-paper"
                    >
                      Cancel
                    </button>
                  )}
                </>
              )}
              <p className="mt-3 text-xs text-mute">
                Free keys:{" "}
                <a href="https://blockfrost.io" target="_blank" rel="noreferrer" className="text-azure hover:underline">
                  blockfrost.io
                </a>{" "}
                (choose {config.label}),{" "}
                <a href="https://koios.rest" target="_blank" rel="noreferrer" className="text-azure hover:underline">
                  koios.rest
                </a>{" "}
                or a Blockfrost port from{" "}
                <a href="https://demeter.run" target="_blank" rel="noreferrer" className="text-azure hover:underline">
                  demeter.run
                </a>{" "}
                (its endpoint and API key).
              </p>
            </div>
          </Glass>

          <Glass className="overflow-hidden">
            <GlassHead title="Live checks" meta="read on page load" right={live && !params && !error ? <Spinner /> : undefined} />
            <ul className="divide-y divide-white/[0.05]">
              {checks.map((c) => (
                <li key={c.k} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                  <span className="text-dim">{c.k}</span>
                  <span className={`num text-[13px] ${c.ok === true ? "text-stream" : c.ok === false ? "text-refused" : "text-faint"}`}>
                    {c.v}
                  </span>
                </li>
              ))}
            </ul>
            {params && (
              <div className="border-t border-white/[0.06] px-5 py-3 text-sm">
                <span className="label">Treasury</span>
                <div className="mt-1.5">
                  <Address value={params.treasury} />
                </div>
              </div>
            )}
          </Glass>

          <Glass className="overflow-hidden">
            <GlassHead title="Deployed scripts" meta={config.network} />
            {d ? (
              <KeyValue
                items={[
                  { label: "Position NFT policy", value: d.vaultHash ? <Address value={d.vaultHash} kind="policy" /> : "—" },
                  { label: "Vault address", value: d.vaultAddress ? <Address value={d.vaultAddress} /> : "—" },
                  { label: "Market hash", value: d.marketHash ? <Address value={d.marketHash} kind="none" /> : "—" },
                  { label: "Market address", value: d.marketAddress ? <Address value={d.marketAddress} /> : "—" },
                  { label: "Offer hash", value: d.offerHash ? <Address value={d.offerHash} kind="none" /> : "—" },
                  { label: "Offer address", value: d.offerAddress ? <Address value={d.offerAddress} /> : "—" },
                  { label: "Settings policy", value: d.settingsPolicyId ? <Address value={d.settingsPolicyId} kind="policy" /> : "—" },
                  { label: "Settings address", value: d.settingsAddress ? <Address value={d.settingsAddress} /> : "—" },
                ]}
              />
            ) : (
              <div className="p-5">
                <Notice tone="warn">
                  No deployment record for {config.network} yet. Run <code>just deploy-{config.network}</code> to create one.
                </Notice>
              </div>
            )}
          </Glass>
        </div>
      </div>
    </div>
  );
}

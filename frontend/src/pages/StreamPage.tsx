import { useEffect, useRef, useState } from "react";
import { intent } from "../lib/intent";
import { Link, useParams } from "react-router-dom";
import { LivePosition } from "../components/LivePosition";
import { OffersPanel, type OfferRole } from "../components/Offers";
import { CancelButton, ClaimButton, ListForm } from "../components/PositionActions";
import { SplitForm, SplitLinks, recallSplit } from "../components/SplitForm";
import { VestingChart } from "../components/VestingChart";
import {
  Address,
  Button,
  Glass,
  GlassHead,
  KeyValue,
  Notice,
  PageHeader,
  Pill,
  Stat,
  StatePill,
} from "../components/ui";
import { useHoldings } from "../lib/holdings";
import { useOffers } from "../lib/offers";
import { findDemo, useNow, useStreams, type StreamView } from "../lib/streams";
import { useWallet } from "../lib/wallet";
import { TokenTag } from "../components/AssetPicker";
import { claimable, fmtAmount, fmtDuration, fmtPct, quote, vestedQuantity } from "../lib/yield";
import { BuyDialog } from "./BuyDialog";
import { config } from "../lib/config";

const fmtTime = (ms: number) =>
  new Date(ms).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** One Position NFT and its vault: terms, schedule, and what the connected wallet may do with it. */
export function StreamPage() {
  const { id = "" } = useParams();
  const { streams, params, live } = useStreams();
  const { deployment } = useWallet();
  const { address, holdings } = useHoldings();
  const { offers, byUnit, error: offersError } = useOffers();
  const now = useNow(1000);
  // The listing as it was when the dialog opened: it stays up to show the confirmation after the listing is gone.
  const [buying, setBuying] = useState<StreamView | null>(null);

  const view = id.startsWith("demo-") ? findDemo(id) : streams?.find((s) => s.id === id);

  // A shared link with ?action=buy opens the buy dialog once the listing is read.
  const [linked] = useState(intent);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || linked.action !== "buy" || !view || view.state !== "listed" || view.demo) return;
    opened.current = true;
    setBuying(view);
  }, [linked, view]);

  if (!view) {
    const parts = streams !== null ? recallSplit(id) : null;
    return (
      <div className="mx-auto max-w-page px-5 pt-12">
        <PageHeader label="Stream" title="Position" accent="not found." />
        <div className="mt-8">
          <Notice
            tone="empty"
            title={streams === null ? `Reading ${config.label}…` : "No open vault holds this Position NFT"}
            action={
              <Button to="/exchange" size="sm" variant="secondary">
                Back to the exchange
              </Button>
            }
          >
            {streams === null
              ? "Looking up the vault."
              : live
                ? "It may have been fully claimed, which burns the NFT and closes the stream."
                : "Add a provider key on the Proof page to read live streams."}
          </Notice>
        </div>
        {parts && (
          <div className="mt-6 max-w-xl">
            <div className="label">You split this position into two</div>
            <SplitLinks parts={parts} />
          </div>
        )}
      </div>
    );
  }

  const s = view.stream;
  const vested = vestedQuantity(s.total, s.start, s.end, now);
  const c = claimable(s, now);
  const q = view.listing?.sameAsset ? quote(s, Number(view.listing.ask.amount), now) : null;
  const holds = holdings?.units.has(view.id) ?? false;
  const isSeller = Boolean(address && view.listing?.seller === address);
  const amt = (v: bigint) => `${fmtAmount(v, view.asset.decimals, 2)} ${view.asset.ticker}`;
  const feeBps = params?.tradeFeeBps ?? 50;
  const role: OfferRole = holds ? "holder" : isSeller ? "seller" : address ? "other" : "none";

  return (
    <div className="mx-auto max-w-page px-5 pt-12">
      <Link to="/exchange" className="label hover:text-paper">
        ← Exchange
      </Link>
      <div className="mt-6">
        <PageHeader
          label={`${view.category} · Position ${view.position.slice(0, 8)}`}
          title={view.label}
          right={
            <div className="flex flex-wrap gap-2">
              <StatePill state={view.state} />
              <TokenTag unit={view.asset.unit} />
              {view.demo ? <Pill tone="demo">demo sample</Pill> : <Pill tone={config.testnet ? "listed" : "live"} dot>{config.network}</Pill>}
            </div>
          }
        />
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
        {/* Left: the certificate and what you can do */}
        <div className="space-y-6">
          <LivePosition view={view} policyId={deployment?.vaultHash} />

          <Glass lit className="overflow-hidden">
            <GlassHead title="Actions" meta={address ? "wallet connected" : "read only"} />
            <div className="space-y-4 p-5">
              {view.demo && (
                <Notice tone="warn">Demo sample. Connect a provider key to act on live {config.label} streams.</Notice>
              )}
              {!view.demo && view.state === "listed" && !isSeller && (
                <>
                  <p className="text-sm text-dim">
                    Listed for{" "}
                    <span className="num text-paper">
                      {fmtAmount(view.listing!.ask.amount, view.listing!.ask.decimals)} {view.listing!.ask.ticker}
                    </span>
                    {q && (
                      <>
                        {" "}
                        · implied APY <span className="num text-azure">{fmtPct(q.apy)}</span>
                      </>
                    )}
                  </p>
                  <Button className="w-full" onClick={() => setBuying(view)}>
                    Buy this stream
                  </Button>
                </>
              )}
              {!view.demo && view.state === "listed" && isSeller && (
                <>
                  <p className="text-sm text-dim">You listed this position. Cancel to take the NFT back to your wallet.</p>
                  <CancelButton view={view} />
                </>
              )}
              {!view.demo && view.state === "streaming" && holds && (
                <>
                  <ClaimButton view={view} now={now} />
                  {now < s.end && (
                    <div className="border-t border-white/[0.06] pt-5">
                      <div className="label mb-4">List for sale</div>
                      <ListForm view={view} now={now} />
                    </div>
                  )}
                  {now < s.end && (
                    <details className="group border-t border-white/[0.06] pt-5" open={linked.action === "split" || undefined}>
                      <summary className="label cursor-pointer list-none hover:text-paper">
                        <span className="text-azure group-open:hidden">+ </span>
                        <span className="hidden text-azure group-open:inline">− </span>
                        Split to sell a part
                      </summary>
                      <div className="mt-4">
                        <SplitForm view={view} />
                      </div>
                    </details>
                  )}
                </>
              )}
              {!view.demo && view.state === "streaming" && !holds && (
                <p className="text-sm leading-relaxed text-dim">
                  {address
                    ? "The Position NFT is in another wallet. Only its holder can claim or list."
                    : "Connect the wallet that holds the Position NFT to claim or list it."}
                </p>
              )}
              {view.demo && view.state === "listed" && (
                <Button className="w-full" onClick={() => setBuying(view)}>
                  Preview the purchase
                </Button>
              )}
            </div>
          </Glass>

          <OffersPanel
            view={view}
            now={now}
            offers={byUnit.get(view.id)}
            loading={offers === null}
            error={offersError}
            role={role}
            address={address}
            feeBps={feeBps}
          />
        </div>

        {/* Right: schedule and facts */}
        <div className="space-y-6">
          <Glass className="overflow-hidden">
            <GlassHead title="Unlock schedule" meta="contracts-library vesting/linear" />
            <div className="grid grid-cols-2 gap-6 p-5 md:grid-cols-4">
              <Stat label="Vested" value={`${s.total > 0n ? (Number((vested * 10_000n) / s.total) / 100).toFixed(1) : 0}%`} />
              <Stat label="Claimable now" value={fmtAmount(c, view.asset.decimals, 2)} accent hint={view.asset.ticker} />
              <Stat label="In the vault" value={fmtAmount(s.locked, view.asset.decimals, view.asset.unit === "lovelace" ? 0 : Math.min(2, view.asset.decimals))} hint={view.asset.ticker} />
              <Stat label="Time left" value={fmtDuration(s.end - now)} hint={now < s.start ? "not started" : undefined} />
            </div>
            <div className="px-3 pb-4">
              <VestingChart s={s} decimals={view.asset.decimals} ticker={view.asset.ticker} />
            </div>
          </Glass>

          <Glass className="overflow-hidden">
            <GlassHead title="Terms the vault enforces" meta={view.demo ? "sample" : "read from the inline datum"} />
            <KeyValue
              items={[
                { label: "State", value: <StatePill state={view.state} /> },
                { label: "Scheduled", value: amt(s.total), mono: true },
                { label: "Vesting", value: `${fmtTime(s.start)} → ${fmtTime(s.end)}`, mono: true },
                {
                  label: "Sponsor may recover",
                  value: (
                    <span>
                      <span className="num">{fmtTime(view.recovery)}</span>
                      <span className="mt-1 block text-xs text-mute">Only what is still unclaimed at that date.</span>
                    </span>
                  ),
                },
                {
                  label: "Position NFT",
                  value: view.demo ? (
                    <span className="num text-[12.5px] text-dim">{view.position.slice(0, 24)}…</span>
                  ) : (
                    <Address value={view.id} kind="none" head={16} tail={8} />
                  ),
                },
                ...(deployment?.vaultHash
                  ? [{ label: "Policy = vault hash", value: <Address value={deployment.vaultHash} kind="policy" /> }]
                  : []),
                ...(view.vaultAddress ? [{ label: "Vault address", value: <Address value={view.vaultAddress} /> }] : []),
                ...(view.vaultRef
                  ? [{ label: "Vault UTxO", value: <Address value={view.vaultRef.split("#")[0]!} kind="tx" /> }]
                  : []),
                ...(view.lockerKeyHash
                  ? [{ label: "Sponsor key hash", value: <Address value={view.lockerKeyHash} kind="none" /> }]
                  : []),
                ...(view.listing
                  ? [
                      {
                        label: "Ask",
                        value: `${fmtAmount(view.listing.ask.amount, view.listing.ask.decimals)} ${view.listing.ask.ticker}`,
                        mono: true,
                      },
                      { label: "Seller", value: view.demo ? view.listing.seller : <Address value={view.listing.seller} /> },
                      {
                        label: "Listing expires",
                        value: view.listing.expiry ? fmtTime(view.listing.expiry) : "never",
                        mono: true,
                      },
                    ]
                  : []),
              ]}
            />
          </Glass>
        </div>
      </div>

      {buying && <BuyDialog view={buying} now={now} feeBps={feeBps} onClose={() => setBuying(null)} />}
    </div>
  );
}

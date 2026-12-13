// The Leftur MCP server, for AI agents (Claude, Codex, Cursor, any MCP client).
//
// Read tools report live chain state: the market, one stream, a wallet, the
// treasury's revenue. Prepare tools build a transaction for a wallet address
// the person gives, unsigned, together with a link that opens the same action
// in the Leftur app. Nothing here holds a key, signs or submits: a transaction
// only happens when its owner signs it in their own wallet.
//
// Served over Streamable HTTP, stateless (see handleMcpHttp), so it runs on a
// serverless host. Node-safe; not exported from the browser entry point.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { BlockfrostProvider } from "@meshsdk/core";
import * as z from "zod";

import { readActivity, type TxRef } from "./activity.js";
import { bundledDeployments } from "./deployments.generated.js";
import { blockfrostAt } from "./endpoint.js";
import {
  LefturContract,
  MIN_OUTPUT_LOVELACE,
  type LefturParams,
  type Listing,
  type Offer,
  type SettingsRef,
  type Stream,
} from "./leftur.js";
import { claimable, feeOf, quote, requiredRemainder, vestedQuantity } from "./pricing.js";
import { chainTime } from "./settings.js";
import { ADA_INFO, fallbackInfo, knownTokens, parseAssetResponse, type TokenInfo } from "./tokens.js";

export type McpNetwork = "preprod" | "mainnet";

export type McpEndpoint = {
  /** A Blockfrost-compatible endpoint (a Demeter port, or Leftur's shared proxy). */
  url: string;
  /** Sent as `dmtr-api-key`, for a Demeter port. */
  apiKey?: string;
  /** Extra request headers, e.g. the Origin the shared proxy expects. */
  headers?: Record<string, string>;
};

export type LefturMcpOptions = {
  /** The Leftur app the links point to, e.g. https://leftur.vercel.app */
  appUrl: string;
  /** How to read each network. */
  endpoint: (network: McpNetwork) => McpEndpoint;
};

const NETWORKS: Record<McpNetwork, { id: 0 | 1; prefix: string; explorer: string; label: string }> = {
  preprod: { id: 0, prefix: "addr_test1", explorer: "https://preprod.cardanoscan.io", label: "Preprod (test ADA)" },
  mainnet: { id: 1, prefix: "addr1", explorer: "https://cardanoscan.io", label: "Mainnet (real ADA)" },
};

type DeploymentRecord = {
  settingsPolicyId?: string;
  settingsTokenName?: string;
  settingsAddress?: string;
  vaultAddress?: string;
  marketAddress?: string;
  offerAddress?: string;
  txs?: Record<string, string>;
};

const DAY = 86_400_000;

// ---------------------------------------------------------------- formats ---

/**
 * Ticker and decimals of every token seen, filled by Ctx.loadTokens before a
 * tool formats amounts. Units are policy + name, so one map serves both networks.
 */
const tokenInfo = new Map<string, TokenInfo>();
const infoOf = (unit: string): TokenInfo => (unit === "lovelace" ? ADA_INFO : (tokenInfo.get(unit) ?? fallbackInfo(unit)));
const tickerOf = (unit: string) => infoOf(unit).ticker;
/** An amount in display units: ADA with 6 decimals, a token with its own (from its metadata; 0 when it has none). */
const show = (amount: bigint, unit: string): number => {
  const d = infoOf(unit).decimals;
  return d === 0 ? Number(amount) : Number(amount) / 10 ** d;
};
/** A display amount back to base units. */
const toBase = (value: number, unit: string): bigint => BigInt(Math.round(value * 10 ** infoOf(unit).decimals));
/**
 * What an agent needs to read a token amount: its unit, decimals, and whether it
 * is a stablecoin. Nothing for ADA, so ADA output stays as it was.
 */
const assetFields = (unit: string, prefix = ""): Record<string, string | number | boolean> => {
  if (unit === "lovelace") return {};
  const i = infoOf(unit);
  return {
    [`${prefix}asset_unit`]: unit,
    [`${prefix}decimals`]: i.decimals,
    ...(i.stablecoin ? { [`${prefix}stablecoin`]: true } : {}),
    ...(i.test ? { [`${prefix}test_token`]: true } : {}),
  };
};
const pct = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 10);
/** An APY in percent; above 10,000% (a big discount with little time left) it says so instead of a meaningless number. */
const apyPct = (x: number | null | undefined): number | string | null => (x != null && x > 100 ? "above 10000" : pct(x));
const iso = (ms: number) => new Date(ms).toISOString();
const shortRef = (u: { input: { txHash: string; outputIndex: number } }) => `${u.input.txHash}#${u.input.outputIndex}`;

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) }] };
}

/** Runs a tool body and turns a thrown error into a tool error the agent can read. */
function tool<A>(fn: (args: A) => Promise<unknown>) {
  return async (args: A) => {
    try {
      return json(await fn(args));
    } catch (e) {
      return { content: [{ type: "text" as const, text: (e as Error)?.message || String(e) }], isError: true };
    }
  };
}

// ------------------------------------------------------------- chain reads ---

type Snapshot = {
  at: number;
  params: LefturParams;
  streams: Stream[];
  listings: Listing[];
  offers: Offer[];
};

function makeContext(options: LefturMcpOptions) {
  const providers = new Map<McpNetwork, BlockfrostProvider>();
  const snapshots = new Map<McpNetwork, { at: number; value: Promise<Snapshot> }>();

  const deployment = (network: McpNetwork): DeploymentRecord => {
    const d = bundledDeployments[network] as DeploymentRecord | undefined;
    if (!d?.settingsPolicyId) throw new Error(`Leftur is not deployed on ${network}.`);
    return d;
  };

  const settingsRef = (network: McpNetwork): SettingsRef => {
    const d = deployment(network);
    return { policyId: d.settingsPolicyId!, tokenName: d.settingsTokenName ?? "", address: d.settingsAddress ?? "" };
  };

  const provider = (network: McpNetwork) => {
    let p = providers.get(network);
    if (!p) {
      const e = options.endpoint(network);
      p = blockfrostAt(e.url, e.apiKey, e.headers);
      providers.set(network, p);
    }
    return p;
  };

  /** Read ticker and decimals of every unit not yet known: built-in stablecoins first, then GET /assets/<unit>. */
  const loadTokens = async (network: McpNetwork, units: Iterable<string>): Promise<void> => {
    const known = knownTokens(network, bundledDeployments[network]?.testStablecoin);
    const todo = [...new Set(units)].filter((u) => u !== "lovelace" && !tokenInfo.has(u));
    await Promise.all(
      todo.map(async (unit) => {
        const k = known.get(unit);
        if (k) return void tokenInfo.set(unit, k);
        try {
          tokenInfo.set(unit, parseAssetResponse(unit, await provider(network).get(`assets/${unit}`)));
        } catch {
          // Unknown to the provider (404) or unreachable: the asset name and 0 decimals, retried on a later call.
        }
      }),
    );
  };

  const contract = (network: McpNetwork, wallet?: string) =>
    new LefturContract({ provider: provider(network), network, networkId: NETWORKS[network].id, settings: settingsRef(network), wallet });

  /** Everything the market tools read, cached for a few seconds so a burst of calls costs one read. */
  const snapshot = (network: McpNetwork): Promise<Snapshot> => {
    const hit = snapshots.get(network);
    if (hit && Date.now() - hit.at < 8_000) return hit.value;
    const c = contract(network);
    const value = Promise.all([c.fetchParams(), c.fetchStreams(), c.fetchListings(), c.fetchOffers()]).then(
      async ([{ params }, streams, listings, offers]) => {
        await loadTokens(network, [
          ...streams.flatMap((s) => s.datum.bundle.map((b) => b.unit)),
          ...listings.map((l) => l.datum.askUnit),
          ...offers.map((o) => o.datum.offerUnit),
        ]);
        return { at: Date.now(), params, streams, listings, offers };
      },
    );
    value.catch(() => snapshots.delete(network));
    snapshots.set(network, { at: Date.now(), value });
    return value;
  };

  return { deployment, provider, contract, snapshot, loadTokens };
}

type Ctx = ReturnType<typeof makeContext>;

/** Find a stream by its Position NFT unit, asset name, or a unique prefix of the name (8+ hex characters). */
function findStream(snap: Snapshot, position: string): Stream {
  const p = position.trim().toLowerCase();
  const exact = snap.streams.find((s) => s.unit === p || s.datum.position === p);
  if (exact) return exact;
  if (p.length >= 8) {
    const hits = snap.streams.filter((s) => s.datum.position.startsWith(p) || s.unit.startsWith(p));
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) throw new Error(`"${position}" matches ${hits.length} streams. Give more of the position id.`);
  }
  throw new Error(`No open stream "${position}". It may have been fully claimed. Use list_streams to find one.`);
}

function streamState(s: Stream) {
  const asset = s.datum.bundle[0]!;
  return { unit: asset.unit, state: { total: asset.total, locked: s.locked[asset.unit] ?? 0n, start: s.datum.start, end: s.datum.end } };
}

function summarize(snap: Snapshot, s: Stream, now: number, appUrl: string, network: McpNetwork) {
  const { unit, state } = streamState(s);
  const listing = snap.listings.find((l) => l.unit === s.unit);
  const offers = snap.offers.filter((o) => o.unit === s.unit);
  const vested = vestedQuantity(state.total, state.start, state.end, now);
  const remaining = requiredRemainder(state.total, state.start, state.end, now);
  const face = claimable(state, now) + remaining;
  const best = offers
    .filter((o) => o.datum.offerUnit === unit)
    .sort((a, b) => (b.datum.offerAmount > a.datum.offerAmount ? 1 : -1))[0];
  const feeBps = snap.params.tradeFeeBps;

  let sale = null;
  if (listing) {
    const ask = listing.datum.askAmount;
    const same = listing.datum.askUnit === unit;
    const q = same ? quote(state, Number(ask), now) : null;
    const fee = feeOf(ask, feeBps);
    sale = {
      ask: show(ask, listing.datum.askUnit),
      ask_asset: tickerOf(listing.datum.askUnit),
      ...assetFields(listing.datum.askUnit, "ask_"),
      seller: listing.datum.seller,
      expires: listing.datum.expiry ? iso(listing.datum.expiry) : null,
      discount_pct: q ? pct(q.discount) : null,
      implied_apy_pct: q ? apyPct(q.apy) : null,
      trade_fee: show(fee, listing.datum.askUnit),
      seller_receives: show(ask - fee, listing.datum.askUnit),
      listing_ref: shortRef(listing.utxo),
    };
  }

  return {
    position: s.datum.position,
    unit: s.unit,
    asset: tickerOf(unit),
    ...assetFields(unit),
    status: listing ? "for_sale" : now >= state.end ? "fully_vested" : now < state.start ? "not_started" : "vesting",
    total: show(state.total, unit),
    still_in_vault: show(state.locked, unit),
    claimable_now: show(claimable(state, now), unit),
    vested_pct: pct(state.total > 0n ? Number(vested) / Number(state.total) : 0),
    face_value_for_a_buyer: show(face, unit),
    starts: iso(state.start),
    ends: iso(state.end),
    sponsor_can_recover_after: iso(s.datum.recovery),
    for_sale: sale,
    offers: { count: offers.length, best: best ? { amount: show(best.datum.offerAmount, best.datum.offerUnit), asset: tickerOf(best.datum.offerUnit), ...assetFields(best.datum.offerUnit) } : null },
    app_url: `${appUrl}/stream/${s.unit}?network=${network}`,
  };
}

function offerView(o: Offer) {
  return {
    offer_ref: shortRef(o.utxo),
    position: o.datum.position,
    bidder: o.datum.bidder,
    amount: show(o.datum.offerAmount, o.datum.offerUnit),
    asset: tickerOf(o.datum.offerUnit),
    ...assetFields(o.datum.offerUnit),
    expires: o.datum.expiry ? iso(o.datum.expiry) : null,
  };
}

/** An address's transactions, newest first, one request per 100 (Blockfrost). */
function txLister(p: BlockfrostProvider) {
  return async (address: string): Promise<TxRef[]> => {
    const out: TxRef[] = [];
    for (let page = 1; page <= 20; page++) {
      const rows = (await p.get(`/addresses/${address}/transactions?page=${page}&count=100&order=desc`)) as { tx_hash: string; block_time: number }[];
      out.push(...rows.map((r) => ({ hash: r.tx_hash, blockTime: r.block_time })));
      if (rows.length < 100) break;
    }
    return out;
  };
}

// ------------------------------------------------------------------ server ---

const INSTRUCTIONS = `Leftur is a market for linear vesting streams on Cardano. Each stream is a vault that unlocks ADA (or a token) in a straight line between two dates, controlled by a 1-of-1 Position NFT: whoever holds the NFT claims what has vested. Holders can sell the NFT at a discount (the buyer earns that discount as a fixed yield), split it in two, or accept offers.

Networks: "preprod" uses test ADA; "mainnet" uses real ADA. Default to preprod unless the person asks for mainnet, and say which network you used.

You never hold keys and nothing you do moves funds by itself. The prepare_transaction tool returns an unsigned transaction and an app link. The person must open the link (or sign the transaction in their own wallet) for anything to happen. Never say a transaction was made, bought, listed or claimed until the person confirms they signed it. Before preparing a mainnet transaction, state the amounts and fees and ask the person to confirm.

Amounts are in display units: ADA, or a token with its decimals applied (100 USDM, not 100000000). Token results carry asset_unit and decimals; stablecoin: true marks a known USD stablecoin, and test_token: true marks a test token that is worth nothing.

Fees: 0.25% to create a stream, 0.5% on each sale or accepted offer, read live from the protocol's on-chain Settings. A fee paid in ADA is sent as at least 1.5 ADA (a Cardano output minimum), so on small amounts that floor applies. About 1.2 to 1.8 ADA travels with each Position NFT and moves with it. Streams have a recovery date (by default 90 days after the end) after which the sponsor may take back anything unclaimed: holders and buyers should claim before it.`;

const network = z.enum(["preprod", "mainnet"]).default("preprod").describe('"preprod" (test ADA, the default) or "mainnet" (real ADA)');
const position = z.string().min(8).describe("The stream's Position NFT: its asset name, its full unit (policy + name), or a unique prefix of 8+ hex characters");

export function createLefturMcp(options: LefturMcpOptions): McpServer {
  const ctx = makeContext(options);
  const app = options.appUrl.replace(/\/$/, "");
  const server = new McpServer({ name: "leftur", title: "Leftur vesting stream market", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const ro = { readOnlyHint: true, openWorldHint: true } as const;

  server.registerTool(
    "get_protocol",
    {
      title: "Protocol settings and contracts",
      description: "Leftur's live on-chain settings (fee rates, pause flag, treasury), its script addresses and Position NFT policy, and how many streams, listings and offers are open.",
      inputSchema: { network },
      annotations: ro,
    },
    tool(async ({ network }: { network: McpNetwork }) => {
      const snap = await ctx.snapshot(network);
      const d = ctx.deployment(network);
      const c = ctx.contract(network);
      return {
        network: NETWORKS[network].label,
        paused: snap.params.paused,
        paused_means: "When paused, new streams, purchases and accepted offers are refused. Claims, splits, cancels and withdrawals always work.",
        trade_fee_pct: snap.params.tradeFeeBps / 100,
        create_fee_pct: snap.params.createFeeBps / 100,
        min_ada_fee_output: show(MIN_OUTPUT_LOVELACE, "lovelace"),
        treasury: snap.params.treasury,
        position_nft_policy: c.positionPolicy,
        scripts: { vault: d.vaultAddress, market: d.marketAddress, offer: d.offerAddress, settings: d.settingsAddress },
        open: { streams: snap.streams.length, listings: snap.listings.length, offers: snap.offers.length },
        explorer: `${NETWORKS[network].explorer}/address/${d.vaultAddress}`,
        app_url: `${app}/exchange?network=${network}`,
      };
    }),
  );

  server.registerTool(
    "list_streams",
    {
      title: "List vesting streams",
      description: "Open vesting streams with what is locked, vested and claimable, and for those for sale the ask, discount and implied fixed APY a buyer would lock in. Sorted as asked.",
      inputSchema: {
        network,
        filter: z.enum(["for_sale", "all"]).default("for_sale").describe("for_sale: listed streams only (default); all: every open stream"),
        sort: z.enum(["apy", "discount", "ending", "size"]).default("apy").describe("apy (default), discount, ending (soonest end first) or size"),
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: ro,
    },
    tool(async ({ network, filter, sort, limit }: { network: McpNetwork; filter: "for_sale" | "all"; sort: string; limit: number }) => {
      const snap = await ctx.snapshot(network);
      const now = Date.now();
      let rows = snap.streams.map((s) => summarize(snap, s, now, app, network));
      if (filter === "for_sale") rows = rows.filter((r) => r.for_sale);
      const key = (r: (typeof rows)[number]) =>
        sort === "apy"
          ? (typeof r.for_sale?.implied_apy_pct === "number" ? r.for_sale.implied_apy_pct : r.for_sale?.implied_apy_pct ? 1e9 : -1)
          : sort === "discount"
            ? (r.for_sale?.discount_pct ?? -1)
            : sort === "ending"
              ? -Date.parse(r.ends)
              : r.still_in_vault;
      rows.sort((a, b) => key(b) - key(a));
      return { network, count: rows.length, streams: rows.slice(0, limit) };
    }),
  );

  server.registerTool(
    "get_stream",
    {
      title: "One stream in full",
      description: "One stream: its schedule, what is claimable now, its listing if any, and every open offer on it.",
      inputSchema: { network, position },
      annotations: ro,
    },
    tool(async ({ network, position }: { network: McpNetwork; position: string }) => {
      const snap = await ctx.snapshot(network);
      const s = findStream(snap, position);
      return {
        ...summarize(snap, s, Date.now(), app, network),
        vault_utxo: shortRef(s.utxo),
        sponsor_key_hash: s.datum.lockerKeyHash,
        open_offers: snap.offers.filter((o) => o.unit === s.unit).map(offerView),
      };
    }),
  );

  server.registerTool(
    "quote_stream",
    {
      title: "Price a stream",
      description: "What a buyer gets for a given price: face value (claimable now plus still to vest), discount, the implied fixed APY, the trade fee and what the seller receives. Use it to judge a listing or to suggest an ask or an offer.",
      inputSchema: { network, position, price: z.number().positive().describe("Price in the stream's asset, in display units (ADA for an ADA stream; for a token, its decimals applied)") },
      annotations: ro,
    },
    tool(async ({ network, position, price }: { network: McpNetwork; position: string; price: number }) => {
      const snap = await ctx.snapshot(network);
      const s = findStream(snap, position);
      const { unit, state } = streamState(s);
      const now = Date.now();
      const base = toBase(price, unit);
      const q = quote(state, Number(base), now);
      const fee = feeOf(base, snap.params.tradeFeeBps);
      return {
        position: s.datum.position,
        asset: tickerOf(unit),
        ...assetFields(unit),
        price,
        face_value: show(BigInt(Math.round(q.face)), unit),
        claimable_at_once: show(claimable(state, now), unit),
        still_to_vest: show(requiredRemainder(state.total, state.start, state.end, now), unit),
        vests_until: iso(state.end),
        discount_pct: pct(q.discount),
        implied_apy_pct: apyPct(q.apy),
        trade_fee: show(fee, unit),
        seller_receives: show(base - fee, unit),
        note: unit === "lovelace" && fee < MIN_OUTPUT_LOVELACE ? "The treasury output is at least 1.5 ADA, so the buyer pays that minimum instead of the percentage." : undefined,
      };
    }),
  );

  server.registerTool(
    "get_wallet",
    {
      title: "A wallet's positions",
      description: "For a wallet address: its ADA balance, the Position NFTs it holds with what each can claim now, its listings, its open offers, and offers others made on its positions.",
      inputSchema: { network, address: z.string().describe("A Cardano bech32 address (addr_test1… on preprod, addr1… on mainnet)") },
      annotations: ro,
    },
    tool(async ({ network, address }: { network: McpNetwork; address: string }) => {
      checkAddress(network, address);
      const [snap, utxos] = await Promise.all([ctx.snapshot(network), ctx.provider(network).fetchAddressUTxOs(address)]);
      const policy = ctx.contract(network).positionPolicy;
      const now = Date.now();
      let lovelace = 0n;
      const held = new Set<string>();
      for (const u of utxos)
        for (const a of u.output.amount) {
          if (a.unit === "lovelace") lovelace += BigInt(a.quantity);
          else if (a.unit.startsWith(policy) && BigInt(a.quantity) > 0n) held.add(a.unit);
        }
      const positions = snap.streams.filter((s) => held.has(s.unit)).map((s) => summarize(snap, s, now, app, network));
      return {
        network,
        address,
        ada: show(lovelace, "lovelace"),
        positions_held: positions,
        listed_by_this_wallet: snap.streams
          .filter((s) => snap.listings.some((l) => l.unit === s.unit && l.datum.seller === address))
          .map((s) => summarize(snap, s, now, app, network)),
        offers_made: snap.offers.filter((o) => o.datum.bidder === address).map(offerView),
        offers_received: snap.offers.filter((o) => held.has(o.unit)).map(offerView),
        app_url: `${app}/portfolio?network=${network}`,
      };
    }),
  );

  server.registerTool(
    "get_revenue",
    {
      title: "Protocol revenue",
      description: "How Leftur makes money, read from the chain: fees the treasury has received from stream creation and trades, totals per asset, and the most recent fee events.",
      inputSchema: { network, limit: z.number().int().min(1).max(50).default(10).describe("How many recent events to return") },
      annotations: ro,
    },
    tool(async ({ network, limit }: { network: McpNetwork; limit: number }) => {
      const p = ctx.provider(network);
      const activity = await readActivity(ctx.contract(network), p, { network, listTxs: txLister(p) });
      await ctx.loadTokens(network, [...activity.totals.map((t) => t.unit), ...activity.events.map((e) => e.unit)]);
      return {
        network,
        treasury: activity.params.treasury,
        transactions_read: activity.scanned,
        totals: activity.totals.map((t) => ({
          asset: tickerOf(t.unit),
          ...assetFields(t.unit),
          streams_created: t.creates,
          sales: t.sales,
          offers_accepted: t.offers,
          volume_created: show(t.created, t.unit),
          volume_traded: show(t.traded, t.unit),
          create_fees: show(t.createFees, t.unit),
          trade_fees: show(t.tradeFees, t.unit),
          treasury_received: show(t.received, t.unit),
        })),
        recent: activity.events.slice(0, limit).map((e) => ({
          kind: e.kind,
          when: e.time ? iso(e.time) : null,
          position: e.position,
          amount: show(e.amount, e.unit),
          fee: show(e.fee, e.unit),
          treasury_received: show(e.received, e.unit),
          asset: tickerOf(e.unit),
          ...assetFields(e.unit),
          tx: `${NETWORKS[network].explorer}/transaction/${e.txHash}`,
        })),
        app_url: `${app}/revenue?network=${network}`,
      };
    }),
  );

  server.registerTool(
    "prepare_transaction",
    {
      title: "Prepare a transaction for a person to sign",
      description: `Builds a Leftur transaction for the given wallet address and returns it unsigned, with a summary and an app link that opens the same action for the person to review and sign. Nothing is sent.
Actions and their fields:
- create: amount (ADA to lock), minutes (vesting duration; or days), recipient (optional: who gets the Position NFT)
- claim: position
- split: position, amount (how much of the stream's total goes into the first part)
- list: position, amount (asking price in ADA), days (optional listing expiry)
- cancel_listing: position
- buy: position
- make_offer: position, amount (ADA offered), days (optional offer expiry)
- accept_offer: position, offer_ref (optional; defaults to the best offer)
- withdraw_offer: offer_ref, or position (the address's own offer on it)`,
      inputSchema: {
        network,
        action: z.enum(["create", "claim", "split", "list", "cancel_listing", "buy", "make_offer", "accept_offer", "withdraw_offer"]),
        address: z.string().describe("The wallet that will sign: its bech32 address. Its UTxOs pay and receive."),
        position: position.optional(),
        amount: z.number().positive().optional().describe("ADA: the amount to lock, the ask, the offer, or the first part of a split"),
        minutes: z.number().int().positive().optional().describe("create: vesting duration in minutes"),
        days: z.number().positive().optional().describe("create: vesting duration in days; list and make_offer: expiry in days"),
        recipient: z.string().optional().describe("create: address to receive the Position NFT (default: the signer)"),
        offer_ref: z.string().optional().describe("accept_offer / withdraw_offer: the offer's txhash#index from get_stream"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    tool(async (a: PrepareArgs) => prepare(ctx, app, a)),
  );

  return server;
}

type PrepareArgs = {
  network: McpNetwork;
  action: "create" | "claim" | "split" | "list" | "cancel_listing" | "buy" | "make_offer" | "accept_offer" | "withdraw_offer";
  address: string;
  position?: string;
  amount?: number;
  minutes?: number;
  days?: number;
  recipient?: string;
  offer_ref?: string;
};

function checkAddress(network: McpNetwork, address: string) {
  const prefix = NETWORKS[network].prefix;
  if (!address.startsWith(prefix)) {
    throw new Error(`"${address.slice(0, 16)}…" is not a ${network} address (those start with ${prefix}).`);
  }
}

function need<T>(v: T | undefined, what: string): T {
  if (v === undefined || v === null || (typeof v === "string" && !v.trim())) throw new Error(`This action needs ${what}.`);
  return v;
}

async function prepare(ctx: Ctx, app: string, a: PrepareArgs) {
  const { network, action, address } = a;
  checkAddress(network, address);
  const c = ctx.contract(network, address);
  const snap = await ctx.snapshot(network);
  const now = await chainTime(ctx.provider(network));
  const ada = (x: bigint) => show(x, "lovelace");
  const q = (params: Record<string, string | number | undefined>) =>
    Object.entries({ network, ...params })
      .filter(([, v]) => v !== undefined && String(v) !== "")
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
  const streamUrl = (s: Stream, params: Record<string, string | number | undefined>) => `${app}/stream/${s.unit}?${q(params)}`;

  let built;
  let summary: string[];
  let approveUrl: string;

  switch (action) {
    case "create": {
      const amount = toBase(need(a.amount, "amount (ADA to lock)"), "lovelace");
      const span = a.minutes ? a.minutes * 60_000 : a.days ? a.days * DAY : null;
      if (!span) throw new Error("create needs minutes or days (the vesting duration).");
      if (a.recipient) checkAddress(network, a.recipient);
      const start = now + 60_000;
      const end = start + span;
      const fee = feeOf(amount, snap.params.createFeeBps);
      const feePaid = fee < MIN_OUTPUT_LOVELACE ? MIN_OUTPUT_LOVELACE : fee;
      ({ built } = await c.createStream({ unit: "lovelace", amount, start, end, recipient: a.recipient }));
      summary = [
        `Locks ${ada(amount)} ADA in a vault that vests linearly from ${iso(start)} to ${iso(end)}.`,
        `Mints the Position NFT to ${a.recipient ?? "the signer"}.`,
        `Creation fee ${snap.params.createFeeBps / 100}%: ${ada(feePaid)} ADA to the treasury${feePaid > fee ? " (the 1.5 ADA output minimum)" : ""}.`,
        "About 1.3 ADA travels with the NFT, plus the network fee.",
      ];
      approveUrl = `${app}/create?${q({ amount: ada(amount), minutes: a.minutes, days: a.minutes ? undefined : a.days, recipient: a.recipient })}`;
      break;
    }
    case "claim": {
      const s = findStream(snap, need(a.position, "position"));
      const res = await c.claim(s, now);
      built = res.built;
      const { unit } = streamState(s);
      summary = [
        `Claims ${Object.entries(res.claimed).map(([u, v]) => `${show(v, u)} ${tickerOf(u)}`).join(", ") || `the vested ${tickerOf(unit)}`} to the signer.`,
        res.final ? "This is the final claim: the vault is emptied and the Position NFT is burned." : "The NFT stays with the signer; the rest keeps vesting.",
      ];
      approveUrl = streamUrl(s, {});
      break;
    }
    case "split": {
      const s = findStream(snap, need(a.position, "position"));
      const { unit, state } = streamState(s);
      const first = toBase(need(a.amount, "amount (the first part's total)"), unit);
      if (first <= 0n || first >= state.total) throw new Error(`The first part must be between 0 and ${show(state.total, unit)} ${tickerOf(unit)}.`);
      ({ built } = await c.split(s, first));
      summary = [
        `Splits the stream into two positions with the same schedule: ${show(first, unit)} and ${show(state.total - first, unit)} ${tickerOf(unit)} in total.`,
        "The old Position NFT is burned and two new ones come to the signer. No Leftur fee.",
      ];
      approveUrl = streamUrl(s, { action: "split", amount: show(first, unit) });
      break;
    }
    case "list": {
      const s = findStream(snap, need(a.position, "position"));
      const { unit, state } = streamState(s);
      const ask = toBase(need(a.amount, "amount (the asking price)"), unit);
      const expiry = a.days ? now + a.days * DAY : null;
      built = await c.list({ position: s.datum.position, askUnit: unit, askAmount: ask, expiry });
      const qt = quote(state, Number(ask), Date.now());
      const fee = feeOf(ask, snap.params.tradeFeeBps);
      summary = [
        `Lists the Position NFT for ${show(ask, unit)} ${tickerOf(unit)}${expiry ? `, until ${iso(expiry)}` : ""}.`,
        `At that price a buyer gets a ${pct(qt.discount)}% discount, about ${apyPct(qt.apy)}% APY.`,
        `On a sale the signer receives ${show(ask - fee, unit)} ${tickerOf(unit)} (after the ${snap.params.tradeFeeBps / 100}% fee) plus the ADA that travels with the NFT.`,
        "The signer can cancel the listing at any time.",
      ];
      approveUrl = streamUrl(s, { action: "list", amount: show(ask, unit) });
      break;
    }
    case "cancel_listing": {
      const s = findStream(snap, need(a.position, "position"));
      const l = snap.listings.find((x) => x.unit === s.unit);
      if (!l) throw new Error("That stream is not listed.");
      if (l.datum.seller !== address) throw new Error("Only the seller can cancel this listing, and this address is not the seller.");
      built = await c.cancel(l);
      summary = ["Cancels the listing and returns the Position NFT to the seller."];
      approveUrl = streamUrl(s, {});
      break;
    }
    case "buy": {
      const s = findStream(snap, need(a.position, "position"));
      const l = snap.listings.find((x) => x.unit === s.unit);
      if (!l) throw new Error("That stream is not for sale. You can make an offer instead.");
      const res = await c.buy(l, now);
      built = res.built;
      const { unit, state } = streamState(s);
      const ask = l.datum.askAmount;
      const qt = l.datum.askUnit === unit ? quote(state, Number(ask), Date.now()) : null;
      summary = [
        `Buys the stream for ${show(ask, l.datum.askUnit)} ${tickerOf(l.datum.askUnit)}. The Position NFT comes to the signer in the same transaction.`,
        `Trade fee ${show(res.fee, l.datum.askUnit)} ${tickerOf(l.datum.askUnit)} to the treasury${l.datum.askUnit === "lovelace" ? " (paid as at least 1.5 ADA)" : ", with the ledger's minimum ADA alongside"}.`,
        qt ? `The signer receives ${show(BigInt(Math.round(qt.face)), unit)} ${tickerOf(unit)} as it vests until ${iso(state.end)}: a ${pct(qt.discount)}% discount, about ${apyPct(qt.apy)}% APY.` : "",
        `Claim before ${iso(s.datum.recovery)}, after which the sponsor may recover what is unclaimed.`,
      ].filter(Boolean);
      approveUrl = streamUrl(s, { action: "buy" });
      break;
    }
    case "make_offer": {
      const s = findStream(snap, need(a.position, "position"));
      const amount = toBase(need(a.amount, "amount (ADA offered)"), "lovelace");
      const expiry = a.days ? now + a.days * DAY : null;
      built = await c.makeOffer({ position: s.datum.position, offerUnit: "lovelace", offerAmount: amount, expiry });
      summary = [
        `Offers ${ada(amount)} ADA for the stream${expiry ? `, until ${iso(expiry)}` : ""}. The ADA waits at the offer script.`,
        "If the holder accepts, the Position NFT comes to the signer. The signer can withdraw the offer at any time before that.",
      ];
      approveUrl = streamUrl(s, { action: "offer", amount: ada(amount) });
      break;
    }
    case "accept_offer": {
      const s = findStream(snap, need(a.position, "position"));
      const offers = snap.offers.filter((o) => o.unit === s.unit);
      const o = a.offer_ref
        ? offers.find((x) => shortRef(x.utxo) === a.offer_ref!.trim())
        : offers.sort((x, y) => (y.datum.offerAmount > x.datum.offerAmount ? 1 : -1))[0];
      if (!o) throw new Error(a.offer_ref ? `No open offer ${a.offer_ref} on that stream.` : "There are no open offers on that stream.");
      if (snap.listings.some((l) => l.unit === s.unit)) throw new Error("The stream is listed. Cancel the listing first, then accept the offer.");
      const res = await c.acceptOffer(o, now);
      built = res.built;
      summary = [
        `Accepts ${show(o.datum.offerAmount, o.datum.offerUnit)} ${tickerOf(o.datum.offerUnit)} from ${o.datum.bidder}.`,
        `The Position NFT goes to the bidder, ${show(res.fee, o.datum.offerUnit)} ${tickerOf(o.datum.offerUnit)} to the treasury, the rest to the signer.`,
      ];
      approveUrl = streamUrl(s, {});
      break;
    }
    case "withdraw_offer": {
      let o: Offer | undefined;
      if (a.offer_ref) o = snap.offers.find((x) => shortRef(x.utxo) === a.offer_ref!.trim());
      else if (a.position) {
        const s = findStream(snap, a.position);
        o = snap.offers.find((x) => x.unit === s.unit && x.datum.bidder === address);
      } else throw new Error("withdraw_offer needs offer_ref or position.");
      if (!o) throw new Error("No such open offer from this address.");
      if (o.datum.bidder !== address) throw new Error("Only the bidder can withdraw this offer, and this address is not the bidder.");
      built = await c.withdrawOffer(o);
      summary = [`Withdraws the ${show(o.datum.offerAmount, o.datum.offerUnit)} ${tickerOf(o.datum.offerUnit)} offer back to the bidder.`];
      approveUrl = `${app}/portfolio?network=${network}`;
      break;
    }
  }

  return {
    action,
    network,
    signer: address,
    summary,
    approve_url: approveUrl,
    unsigned_tx_cbor: built.tx,
    tx_hash: built.txHash,
    how_to_sign:
      "Easiest: open approve_url, connect the wallet for this address, check the details and sign there. Or sign unsigned_tx_cbor with any wallet that holds this address's key (CIP-30 signTx, then submit). The transaction is only valid for a few minutes; prepare it again if it goes stale.",
    status: "prepared, not signed or submitted",
  };
}

// --------------------------------------------------------------- transport ---

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version",
};

/**
 * One MCP request over Streamable HTTP, stateless: a fresh server per request, JSON responses.
 * GET (the optional server-to-client stream) and DELETE answer 405, as the spec allows for a
 * server that keeps no session.
 */
export async function handleMcpHttp(req: Request, options: LefturMcpOptions): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed: this server is stateless, use POST" }, id: null }),
      { status: 405, headers: { ...CORS, allow: "POST, OPTIONS", "content-type": "application/json" } },
    );
  }
  const server = createLefturMcp(options);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const res = await transport.handleRequest(req);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

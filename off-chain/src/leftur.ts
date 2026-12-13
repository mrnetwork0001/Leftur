import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  type IFetcher,
  type ISubmitter,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  metadata,
  mint,
  mNone,
  mOutputReference,
  mPubKeyAddress,
  mScriptAddress,
  mSome,
  type NetworkInput,
  output,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  spend,
  TxBuilder,
  type TxPart,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";

import { blake2b } from "@noble/hashes/blake2b";

import { bundledBlueprint } from "./blueprint.generated.js";
import { bundledDeployments } from "./deployments.generated.js";
import { knownTokens, nameFromUnit, type TokenInfo } from "./tokens.js";
import { feeOf, requiredRemainder } from "./pricing.js";

// Framework-agnostic Leftur bindings: script derivation, datum codecs,
// transaction builders and chain queries. No Node-only imports, so this is
// safe in a browser bundle. The validators come from the CIP-57 blueprint
// bundled at build time (../blueprint/plutus.json).

export const LANGUAGE_VERSION = "V3" as const;

/** Minimum lovelace we put in any payment output we create. */
export const MIN_OUTPUT_LOVELACE = 1_500_000n;

// ---------------------------------------------------------------------------
// Blueprint
// ---------------------------------------------------------------------------

export type Blueprint = {
  validators: { title: string; compiledCode: string; hash?: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

export function findValidator(blueprint: Blueprint, suffix: string): string {
  const v = blueprint.validators.find((x) => x.title === suffix || x.title.endsWith(`.${suffix}`));
  if (!v) {
    const known = blueprint.validators.map((x) => x.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in blueprint. Available: ${known}`);
  }
  return v.compiledCode;
}

export { bundledBlueprint };

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

function requireBlueprint(): Blueprint {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Run `just build` at the project root " +
        "(the on-chain build writes ../blueprint/plutus.json).",
    );
  }
  return bundledBlueprint;
}

// ---------------------------------------------------------------------------
// Settings reference
// ---------------------------------------------------------------------------

/** The contracts-library Settings instance Leftur reads (see ./settings.ts). */
export type SettingsRef = {
  policyId: string;
  tokenName: string;
  address: string;
};

export type LefturProvider = IFetcher & ISubmitter;

/** The UTxO holding the settings NFT, or undefined if it is not on chain. */
export async function findSettingsUtxo(
  fetcher: IFetcher,
  settings: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(settings.address, settings.policyId + settings.tokenName);
  return utxos.find((u) => u.output.plutusData !== undefined);
}

// ---------------------------------------------------------------------------
// Plutus data helpers
// ---------------------------------------------------------------------------

type PJ = {
  constructor?: number | bigint;
  fields?: PJ[];
  int?: number | bigint;
  bytes?: string;
  list?: PJ[];
};

const ctor = (v: PJ | undefined) =>
  typeof v?.constructor === "number" || typeof v?.constructor === "bigint" ? Number(v.constructor) : -1;
const int = (v: PJ | undefined) => {
  if (v?.int === undefined) throw new Error("expected an integer");
  return BigInt(v.int);
};
const bytes = (v: PJ | undefined) => {
  if (v?.bytes === undefined) throw new Error("expected bytes");
  return v.bytes;
};

/** A bech32 address as Plutus `Address` data. */
export function addressToData(bech32: string): Data {
  const a = deserializeAddress(bech32);
  const stakeScript = a.stakeScriptCredentialHash || "";
  const stake = a.stakeCredentialHash || stakeScript || undefined;
  if (a.pubKeyHash) return mPubKeyAddress(a.pubKeyHash, stake, stakeScript !== "");
  return mScriptAddress(a.scriptHash, stake, stakeScript !== "");
}

/** Plutus `Address` data (as decoded JSON) back to bech32. */
export function dataToAddress(value: unknown, networkId: number): string {
  return serializeAddressObj(value as Parameters<typeof serializeAddressObj>[0], networkId);
}

export function paymentKeyHash(bech32: string): string {
  const { pubKeyHash } = deserializeAddress(bech32);
  if (!pubKeyHash) throw new Error("Address has no payment key");
  return pubKeyHash;
}

/** Split a unit into (policy, name); "lovelace" is ("", ""). */
export function splitUnit(unit: string): { policy: string; name: string } {
  return unit === "lovelace" || unit === "" ? { policy: "", name: "" } : { policy: unit.slice(0, 56), name: unit.slice(56) };
}

export function joinUnit(policy: string, name: string): string {
  return policy === "" ? "lovelace" : policy + name;
}

// ---------------------------------------------------------------------------
// Position NFT naming
// ---------------------------------------------------------------------------

/** Mirrors `position_nft.position_name`: index byte ++ first 31 bytes of tx id. */
export function positionName(seed: { txHash: string; outputIndex: number }): string {
  if (seed.outputIndex < 0 || seed.outputIndex > 255) {
    throw new Error("Seed output index must be below 256");
  }
  return seed.outputIndex.toString(16).padStart(2, "0") + seed.txHash.slice(0, 62);
}

const hexToBytes = (hex: string): Uint8Array => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
};
const bytesToHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/**
 * Mirrors `position_nft.derived_name`: Blake2b-256 of the reference's tx id,
 * its output index (two bytes, big endian) and `index` (one byte). Names the
 * NFTs of a batch (`ref` is the seed) and of a split (`ref` is the vault UTxO).
 */
export function derivedName(ref: { txHash: string; outputIndex: number }, index: number): string {
  if (index < 0 || index > 255) throw new Error("Derived index must be below 256");
  if (ref.outputIndex < 0 || ref.outputIndex > 65_535) throw new Error("Output index out of range");
  const preimage = ref.txHash + ref.outputIndex.toString(16).padStart(4, "0") + index.toString(16).padStart(2, "0");
  return bytesToHex(blake2b(hexToBytes(preimage), { dkLen: 32 }));
}

/** The most streams one batch may open on-chain (`position_nft.max_batch`). */
export const MAX_BATCH = 40;

// ---------------------------------------------------------------------------
// Position certificate (CIP-25 metadata, so wallets show the NFT as a card)
// ---------------------------------------------------------------------------

export type CertificateInfo = {
  /** Position NFT asset name (hex). */
  position: string;
  unit: string;
  total: bigint;
  end: number;
};

const chunk64 = (text: string): string[] => text.match(/.{1,64}/g) ?? [];

// Tokens whose ticker and decimals are known without a network call: the Mainnet
// stablecoins and each test network's test stablecoin. Units are unique per
// policy, so one table serves every network.
const certificateTokens: Map<string, TokenInfo> = new Map([
  ...knownTokens("mainnet"),
  ...Object.values(bundledDeployments).flatMap((d) => [...knownTokens("", d?.testStablecoin)]),
]);

function certificateAmount(unit: string, total: bigint): string {
  const known = unit === "lovelace" ? { ticker: "ADA", decimals: 6 } : certificateTokens.get(unit);
  const ticker = known?.ticker ?? nameFromUnit(unit);
  const decimals = BigInt(known?.decimals ?? 0);
  const scale = 10n ** decimals;
  const whole = total / scale;
  const frac = decimals > 0n ? (total % scale).toString().padStart(Number(decimals), "0").replace(/0+$/, "") : "";
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""} ${ticker}`;
}

/** The certificate image: a small self-contained SVG. */
export function certificateSvg(c: CertificateInfo): string {
  const date = new Date(c.end).toISOString().slice(0, 10);
  const t = (y: number, fill: string, size: number, body: string, extra = "") =>
    `<text x="40" y="${y}" fill="${fill}" font-family="monospace" font-size="${size}"${extra}>${body}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">` +
    `<rect width="400" height="400" rx="28" fill="#07090f"/>` +
    `<rect x="14" y="14" width="372" height="372" rx="18" fill="none" stroke="#2f5bff" stroke-width="2"/>` +
    t(76, "#8ea9ff", 18, "LEFTUR / POSITION") +
    t(196, "#eceae4", 34, certificateAmount(c.unit, c.total), ` font-weight="700"`) +
    t(232, "#79d4c0", 17, "vesting linearly") +
    t(330, "#eceae4", 16, `fully unlocked ${date}`) +
    t(356, "#8ea9ff", 13, `#${c.position.slice(0, 16)}`) +
    `</svg>`
  );
}

/**
 * CIP-25 (label 721, version 2) metadata for freshly minted Position NFTs.
 * Informational only: the validators never read it, and the amount shown is
 * the stream's size at mint, not what is still locked.
 */
export function certificateMetadata(policy: string, certs: CertificateInfo[], withImage = true): TxPart {
  const assets = new Map<Uint8Array, Record<string, string | string[]>>();
  for (const c of certs) {
    const entry: Record<string, string | string[]> = {
      name: `Leftur Position #${c.position.slice(0, 8)}`,
      description: "Vesting stream position. The holder claims what vests.",
      amount: certificateAmount(c.unit, c.total),
      unlocked: new Date(c.end).toISOString().slice(0, 10),
    };
    if (withImage) {
      entry.mediaType = "image/svg+xml";
      entry.image = chunk64(`data:image/svg+xml;base64,${btoa(certificateSvg(c))}`);
    }
    assets.set(hexToBytes(c.position), entry);
  }
  const value = new Map<unknown, unknown>([
    [hexToBytes(policy), assets],
    ["version", 2],
  ]);
  return metadata({ metadataLabel: 721, value: value as never });
}

// ---------------------------------------------------------------------------
// Datums
// ---------------------------------------------------------------------------

export type VestedAsset = { unit: string; total: bigint };

export type PositionDatum = {
  position: string;
  beneficiaryScript: string;
  lockerKeyHash: string;
  bundle: VestedAsset[];
  start: number;
  end: number;
  recovery: number;
};

export function positionDatumData(d: PositionDatum): Data {
  return mConStr0([
    d.position,
    mConStr0([
      mConStr1([d.beneficiaryScript]),
      mConStr0([d.lockerKeyHash]),
      d.bundle.map((a) => {
        const { policy, name } = splitUnit(a.unit);
        return mConStr0([policy, name, a.total]);
      }),
      BigInt(d.start),
      BigInt(d.end),
      BigInt(d.recovery),
    ]),
  ]);
}

export function decodePositionDatum(cbor: string): PositionDatum {
  const j = deserializeDatum<PJ>(cbor);
  const [position, vesting] = j.fields ?? [];
  const [beneficiary, locker, bundle, start, end, recovery] = vesting?.fields ?? [];
  if (ctor(j) !== 0 || ctor(vesting) !== 0 || ctor(beneficiary) !== 1 || ctor(locker) !== 0) {
    throw new Error("Not a Leftur position datum");
  }
  return {
    position: bytes(position),
    beneficiaryScript: bytes(beneficiary?.fields?.[0]),
    lockerKeyHash: bytes(locker?.fields?.[0]),
    bundle: (bundle?.list ?? []).map((a) => ({
      unit: joinUnit(bytes(a.fields?.[0]), bytes(a.fields?.[1])),
      total: int(a.fields?.[2]),
    })),
    start: Number(int(start)),
    end: Number(int(end)),
    recovery: Number(int(recovery)),
  };
}

export type ListingDatum = {
  position: string;
  seller: string; // bech32
  askUnit: string;
  askAmount: bigint;
  expiry: number | null;
};

export function listingDatumData(d: ListingDatum): Data {
  const { policy, name } = splitUnit(d.askUnit);
  return mConStr0([
    d.position,
    addressToData(d.seller),
    policy,
    name,
    d.askAmount,
    d.expiry === null ? mNone() : mSome(BigInt(d.expiry)),
  ]);
}

export function decodeListingDatum(cbor: string, networkId: number): ListingDatum {
  const j = deserializeDatum<PJ>(cbor);
  const [position, seller, askPolicy, askName, askAmount, expiry] = j.fields ?? [];
  if (ctor(j) !== 0) throw new Error("Not a Leftur listing datum");
  return {
    position: bytes(position),
    seller: dataToAddress(seller, networkId),
    askUnit: joinUnit(bytes(askPolicy), bytes(askName)),
    askAmount: int(askAmount),
    expiry: ctor(expiry) === 0 ? Number(int(expiry?.fields?.[0])) : null,
  };
}

export type OfferDatum = {
  positionPolicy: string;
  position: string;
  bidder: string; // bech32
  offerUnit: string;
  offerAmount: bigint;
  expiry: number | null;
};

export function offerDatumData(d: OfferDatum): Data {
  const { policy, name } = splitUnit(d.offerUnit);
  return mConStr0([
    d.positionPolicy,
    d.position,
    addressToData(d.bidder),
    policy,
    name,
    d.offerAmount,
    d.expiry === null ? mNone() : mSome(BigInt(d.expiry)),
  ]);
}

export function decodeOfferDatum(cbor: string, networkId: number): OfferDatum {
  const j = deserializeDatum<PJ>(cbor);
  const [positionPolicy, position, bidder, offerPolicy, offerName, offerAmount, expiry] = j.fields ?? [];
  if (ctor(j) !== 0 || (j.fields ?? []).length !== 7) throw new Error("Not a Leftur offer datum");
  return {
    positionPolicy: bytes(positionPolicy),
    position: bytes(position),
    bidder: dataToAddress(bidder, networkId),
    offerUnit: joinUnit(bytes(offerPolicy), bytes(offerName)),
    offerAmount: int(offerAmount),
    expiry: ctor(expiry) === 0 ? Number(int(expiry?.fields?.[0])) : null,
  };
}

/** Leftur's parameters inside the Settings datum. */
export type LefturParams = {
  paused: boolean;
  treasury: string; // bech32
  tradeFeeBps: number;
  createFeeBps: number;
};

/** `ProtocolSettings { params: LefturParams }` as Plutus data. */
export function protocolSettingsData(p: LefturParams): Data {
  return mConStr0([
    mConStr0([
      p.paused ? mConStr1([]) : mConStr0([]),
      addressToData(p.treasury),
      BigInt(p.tradeFeeBps),
      BigInt(p.createFeeBps),
    ]),
  ]);
}

export function decodeProtocolSettings(value: unknown, networkId: number): LefturParams {
  const v = value as PJ;
  const params = v?.fields?.[0];
  const [paused, treasury, trade, create] = params?.fields ?? [];
  if (ctor(v) !== 0 || ctor(params) !== 0) throw new Error("Settings value is not Leftur's ProtocolSettings");
  return {
    paused: ctor(paused) === 1,
    treasury: dataToAddress(treasury, networkId),
    tradeFeeBps: Number(int(trade)),
    createFeeBps: Number(int(create)),
  };
}

/** Decode Leftur's params straight from the Settings UTxO's inline datum. */
export function decodeSettingsParams(datumCbor: string, networkId: number): LefturParams {
  const j = deserializeDatum<PJ>(datumCbor);
  return decodeProtocolSettings(j.fields?.[0], networkId);
}

/** Does a builder UTxO value hold at least one of `unit`? */
function holds(value: Record<string, bigint | undefined>, unit: string): boolean {
  return (value[unit] ?? 0n) > 0n;
}

// Redeemers
const CLAIM = mConStr0([]);
const RECOVER = mConStr1([]);
const BURN = mConStr1([]);
const BUY = mConStr0([]);
const CANCEL = mConStr1([]);
const ACCEPT = mConStr0([]);
const WITHDRAW = mConStr1([]);

/** Lovelace we put in each half of a split, at least (covers the min-UTxO). */
export const MIN_VAULT_LOVELACE = 2_000_000n;

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

export type Script = { code: string; hash: string; address: string };

export type LefturScripts = {
  vault: Script; // also the Position NFT policy: policyId === vault.hash
  market: Script;
  offer: Script;
};

export type Stream = {
  utxo: UTxO;
  datum: PositionDatum;
  /** Position NFT unit. */
  unit: string;
  /** Currently locked quantity of each bundle asset. */
  locked: Record<string, bigint>;
};

export type Listing = {
  utxo: UTxO;
  datum: ListingDatum;
  unit: string;
  stream: Stream | undefined;
};

export type Offer = {
  utxo: UTxO;
  datum: OfferDatum;
  /** Position NFT unit the offer is for. */
  unit: string;
  stream: Stream | undefined;
};

export type LefturInput = {
  provider: LefturProvider;
  network: NetworkInput;
  networkId: 0 | 1;
  settings: SettingsRef;
  /**
   * Needed only to build transactions: a CIP-30 or Mesh wallet, or a bech32 address on its
   * own. Given an address, the SDK reads its UTxOs from the provider and builds the
   * transaction unsigned, for that address's owner to sign elsewhere (an AI agent prepares
   * a transaction this way without holding a key).
   */
  wallet?: TxWallet | string;
};

export type CreateStreamInput = {
  /** "lovelace" or a native asset unit. */
  unit: string;
  amount: bigint;
  start: number;
  end: number;
  /** Defaults to end + 90 days. */
  recovery?: number;
  /** Who receives the Position NFT; defaults to the creator. */
  recipient?: string;
};

const DAY = 86_400_000;

export class LefturContract {
  readonly scripts: LefturScripts;
  readonly settings: SettingsRef;
  private readonly provider: LefturProvider;
  private readonly wallet?: TxWallet | string;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;

  constructor(input: LefturInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.settings = input.settings;
    this.networkId = input.networkId;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.scripts = LefturContract.deriveScripts(input.settings, (code) =>
      this.builder.scriptAddress({ code, version: LANGUAGE_VERSION }),
    );
  }

  /** Apply the Settings parameters to the blueprint's validators. */
  static deriveScripts(settings: SettingsRef, addressOf: (code: string) => string): LefturScripts {
    const bp = requireBlueprint();
    const make = (suffix: string): Script => {
      const code = applyParamsToScript(findValidator(bp, suffix), [settings.policyId, settings.tokenName]);
      return { code, hash: resolveScriptHash(code, LANGUAGE_VERSION), address: addressOf(code) };
    };
    return { vault: make("vault.spend"), market: make("market.spend"), offer: make("offer.spend") };
  }

  get positionPolicy(): string {
    return this.scripts.vault.hash;
  }

  private requireWallet(): TxWallet | string {
    if (!this.wallet) throw new Error("A wallet is required to build transactions");
    return this.wallet;
  }

  /**
   * The wallet, once its view of its own UTxOs agrees with the chain. Right after a
   * transaction a browser wallet can still list outputs that transaction spent; a build
   * that picks one is refused by the ledger. So any UTxO the wallet lists at its change
   * address that the chain no longer has is checked: if its transaction is on chain, the
   * output was spent and the wallet is behind, and we ask it again for up to `waitMs`.
   * (An output whose transaction the provider has not indexed yet is the provider being
   * behind, not the wallet, and is fine to use.)
   */
  private async syncedWallet(waitMs = 45_000): Promise<TxWallet | string> {
    const wallet = this.requireWallet();
    if (typeof wallet === "string") return wallet; // read from the provider itself
    const deadline = Date.now() + waitMs;
    for (;;) {
      const payer = await this.builder.readPayer(wallet);
      let onChain: Set<string>;
      try {
        onChain = new Set(
          (await this.provider.fetchAddressUTxOs(payer.changeAddress)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`),
        );
      } catch {
        return wallet; // cannot check: build as before
      }
      const missing = payer.utxos.filter((u) => u.address === payer.changeAddress && !onChain.has(`${u.txHash}#${u.outputIndex}`));
      let spent = false;
      for (const u of missing) {
        try {
          await this.provider.fetchTxInfo(u.txHash);
          spent = true; // its transaction is on chain, the output is not: spent
          break;
        } catch {
          // the provider does not know the transaction yet: it is behind, not the wallet
        }
      }
      if (!spent) return wallet;
      if (Date.now() > deadline) {
        throw new Error(
          "Your wallet still lists funds that an earlier transaction already spent. Wait a few seconds for it to catch up, then try again.",
        );
      }
      await new Promise((r) => setTimeout(r, 3_000));
    }
  }

  /**
   * The wallet's UTxOs with the one holding `unit`. A browser wallet's own view can trail the
   * chain by a block or two, so a Position NFT that was just minted, bought or split can be
   * on chain before the wallet lists it. When the chain already shows the NFT at the wallet's
   * address, ask the wallet again for up to `waitMs` before giving up.
   */
  private async readHolding(wallet: TxWallet | string, unit: string, missing: string, waitMs = 45_000) {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const payer = await this.builder.readPayer(wallet);
      const nftUtxo = payer.utxos.find((u) => holds(u.value, unit));
      if (nftUtxo) return { ...payer, nftUtxo };
      let onChain = false;
      try {
        onChain = (await this.provider.fetchAddressUTxOs(payer.changeAddress)).some((u) =>
          u.output.amount.some((a) => a.unit === unit && BigInt(a.quantity) > 0n),
        );
      } catch {
        onChain = false;
      }
      if (!onChain) throw new Error(missing);
      if (Date.now() > deadline) {
        throw new Error("The chain shows the Position NFT in this wallet, but the wallet has not caught up yet. Wait a few seconds and try again.");
      }
      await new Promise((r) => setTimeout(r, 3_000));
    }
  }

  private script(s: Script) {
    return { code: s.code, version: LANGUAGE_VERSION };
  }

  // ---- reads ---------------------------------------------------------------

  async fetchParams(): Promise<{ utxo: UTxO; params: LefturParams }> {
    const utxo = await findSettingsUtxo(this.provider, this.settings);
    if (!utxo) throw new Error(`Settings UTxO not found at ${this.settings.address}`);
    return { utxo, params: decodeSettingsParams(utxo.output.plutusData!, this.networkId) };
  }

  private toStream(utxo: UTxO): Stream | undefined {
    if (!utxo.output.plutusData) return undefined;
    let datum: PositionDatum;
    try {
      datum = decodePositionDatum(utxo.output.plutusData);
    } catch {
      return undefined;
    }
    if (datum.beneficiaryScript !== this.positionPolicy) return undefined;
    const locked: Record<string, bigint> = {};
    for (const a of datum.bundle) {
      locked[a.unit] = BigInt(utxo.output.amount.find((x) => x.unit === a.unit)?.quantity ?? "0");
    }
    return { utxo, datum, unit: this.positionPolicy + datum.position, locked };
  }

  /** Every live stream in the vault. */
  async fetchStreams(): Promise<Stream[]> {
    const utxos = await this.provider.fetchAddressUTxOs(this.scripts.vault.address);
    return utxos.map((u) => this.toStream(u)).filter((s): s is Stream => s !== undefined);
  }

  /** The vault UTxO controlled by a Position NFT (the best-funded one). */
  async findStream(position: string): Promise<Stream | undefined> {
    const all = (await this.fetchStreams()).filter((s) => s.datum.position === position);
    return all.sort((a, b) => Number(b.locked[b.datum.bundle[0]!.unit]! - a.locked[a.datum.bundle[0]!.unit]!))[0];
  }

  /** Every open listing, joined with its stream. */
  async fetchListings(): Promise<Listing[]> {
    const [utxos, streams] = await Promise.all([
      this.provider.fetchAddressUTxOs(this.scripts.market.address),
      this.fetchStreams(),
    ]);
    const listings: Listing[] = [];
    for (const utxo of utxos) {
      if (!utxo.output.plutusData) continue;
      let datum: ListingDatum;
      try {
        datum = decodeListingDatum(utxo.output.plutusData, this.networkId);
      } catch {
        continue;
      }
      const unit = this.positionPolicy + datum.position;
      // Only listings that really hold the Position NFT they advertise.
      if (!utxo.output.amount.some((a) => a.unit === unit && a.quantity === "1")) continue;
      listings.push({ utxo, datum, unit, stream: streams.find((s) => s.datum.position === datum.position) });
    }
    return listings;
  }

  /** The listing UTxO created by `txHash`. */
  async listingFromTx(txHash: string): Promise<Listing | undefined> {
    const all = await this.fetchListings();
    return all.find((l) => l.utxo.input.txHash === txHash);
  }

  /** Every open offer for a position of this vault, joined with its stream. */
  async fetchOffers(): Promise<Offer[]> {
    const [utxos, streams] = await Promise.all([
      this.provider.fetchAddressUTxOs(this.scripts.offer.address),
      this.fetchStreams(),
    ]);
    const offers: Offer[] = [];
    for (const utxo of utxos) {
      if (!utxo.output.plutusData) continue;
      let datum: OfferDatum;
      try {
        datum = decodeOfferDatum(utxo.output.plutusData, this.networkId);
      } catch {
        continue;
      }
      if (datum.positionPolicy !== this.positionPolicy || datum.offerAmount <= 0n) continue;
      // Only offers that really hold what they promise.
      const held = BigInt(utxo.output.amount.find((a) => a.unit === datum.offerUnit)?.quantity ?? "0");
      if (held < datum.offerAmount) continue;
      offers.push({
        utxo,
        datum,
        unit: this.positionPolicy + datum.position,
        stream: streams.find((s) => s.datum.position === datum.position),
      });
    }
    return offers;
  }

  /** The offer UTxO created by `txHash`. */
  async offerFromTx(txHash: string): Promise<Offer | undefined> {
    return (await this.fetchOffers()).find((o) => o.utxo.input.txHash === txHash);
  }

  // ---- builders ------------------------------------------------------------

  /**
   * Open a stream: mint a Position NFT, lock `amount` of `unit` in a new vault
   * UTxO, and pay the creation fee to the treasury.
   */
  async createStream(input: CreateStreamInput): Promise<{ built: BuiltTx; position: string; unit: string }> {
    const wallet = await this.syncedWallet();
    const { utxos, changeAddress } = await this.builder.readPayer(wallet);
    const seed = utxos.find((u) => u.outputIndex < 256);
    if (!seed) throw new Error("No usable UTxO in the wallet to seed the Position NFT");
    const seedRef = { txHash: seed.txHash, outputIndex: seed.outputIndex };
    const { utxo: settingsUtxo, params } = await this.fetchParams();

    const position = positionName(seedRef);
    const unit = this.positionPolicy + position;
    const datum: PositionDatum = {
      position,
      beneficiaryScript: this.positionPolicy,
      lockerKeyHash: paymentKeyHash(changeAddress),
      bundle: [{ unit: input.unit, total: input.amount }],
      start: input.start,
      end: input.end,
      recovery: input.recovery ?? input.end + 90 * DAY,
    };
    if (!(datum.start < datum.end && datum.end < datum.recovery)) {
      throw new Error("Schedule must satisfy start < end < recovery");
    }
    if (input.amount <= 0n) throw new Error("Amount must be positive");

    const fee = feeOf(input.amount, params.createFeeBps);
    const lockedValue =
      input.unit === "lovelace" ? { lovelace: input.amount } : { [input.unit]: input.amount };

    const parts: TxPart[] = [
      spend.pubKey({ utxo: seed, label: "seed" }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      mint.plutus({
        script: this.script(this.scripts.vault),
        redeemer: {
          data: (tx) => mConStr0([mOutputReference(seedRef.txHash, seedRef.outputIndex), tx.output("vault")]),
        },
        assets: { [position]: 1n },
      }),
      output({
        address: this.scripts.vault.address,
        value: lockedValue,
        datum: { type: "inline", data: positionDatumData(datum) },
        label: "vault",
      }),
      output({
        address: input.recipient ?? changeAddress,
        value: { [unit]: 1n },
        label: "position",
      }),
    ];
    if (fee > 0n) {
      parts.push(
        output({
          address: params.treasury,
          value: this.payment(input.unit, fee),
          datum: { type: "inline", data: mOutputReference(seedRef.txHash, seedRef.outputIndex) },
          label: "fee",
        }),
      );
    }
    parts.push(
      certificateMetadata(this.positionPolicy, [{ position, unit: input.unit, total: input.amount, end: input.end }]),
    );
    const built = await this.builder.build(parts, { payer: wallet });
    return { built, position, unit };
  }

  /**
   * Open several streams in one transaction (a payroll run): one Position NFT
   * per stream, each sent to its recipient, and one creation-fee payment per
   * asset covering all of them.
   */
  async createStreams(
    inputs: CreateStreamInput[],
  ): Promise<{ built: BuiltTx; positions: string[]; units: string[] }> {
    const wallet = await this.syncedWallet();
    if (inputs.length < 1 || inputs.length > MAX_BATCH) {
      throw new Error(`A batch opens between 1 and ${MAX_BATCH} streams`);
    }
    const { utxos, changeAddress } = await this.builder.readPayer(wallet);
    const seed = utxos[0];
    if (!seed) throw new Error("No usable UTxO in the wallet to seed the Position NFTs");
    const seedRef = { txHash: seed.txHash, outputIndex: seed.outputIndex };
    const seedData = mOutputReference(seedRef.txHash, seedRef.outputIndex);
    const { utxo: settingsUtxo, params } = await this.fetchParams();
    if (params.paused) throw new Error("The protocol is paused");
    const locker = paymentKeyHash(changeAddress);

    const positions = inputs.map((_, i) => derivedName(seedRef, i));
    const minted: Record<string, bigint> = {};
    const fees: Record<string, bigint> = {};
    const outputs: TxPart[] = [];
    inputs.forEach((input, i) => {
      const position = positions[i]!;
      const datum: PositionDatum = {
        position,
        beneficiaryScript: this.positionPolicy,
        lockerKeyHash: locker,
        bundle: [{ unit: input.unit, total: input.amount }],
        start: input.start,
        end: input.end,
        recovery: input.recovery ?? input.end + 90 * DAY,
      };
      if (!(datum.start < datum.end && datum.end < datum.recovery)) {
        throw new Error(`Stream ${i + 1}: schedule must satisfy start < end < recovery`);
      }
      if (input.amount <= 0n) throw new Error(`Stream ${i + 1}: amount must be positive`);
      minted[position] = 1n;
      fees[input.unit] = (fees[input.unit] ?? 0n) + feeOf(input.amount, params.createFeeBps);
      outputs.push(
        output({
          address: this.scripts.vault.address,
          value: input.unit === "lovelace" ? { lovelace: input.amount } : { [input.unit]: input.amount },
          datum: { type: "inline", data: positionDatumData(datum) },
          label: `vault-${i}`,
        }),
        output({
          address: input.recipient ?? changeAddress,
          value: { [this.positionPolicy + position]: 1n },
          label: `position-${i}`,
        }),
      );
    });

    const parts: TxPart[] = [
      spend.pubKey({ utxo: seed, label: "seed" }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      mint.plutus({
        script: this.script(this.scripts.vault),
        redeemer: {
          data: (tx) => mConStr2([seedData, inputs.map((_, i) => BigInt(tx.output(`vault-${i}`)))]),
        },
        assets: minted,
      }),
      ...outputs,
    ];
    for (const [unit, fee] of Object.entries(fees)) {
      if (fee <= 0n) continue;
      parts.push(
        output({
          address: params.treasury,
          value: this.payment(unit, fee),
          datum: { type: "inline", data: seedData },
          label: `fee-${unit}`,
        }),
      );
    }
    // The vault script travels in the transaction, so room is tight: a batch
    // carries the certificate text, and the picture only when it is small.
    parts.push(
      certificateMetadata(
        this.positionPolicy,
        inputs.map((input, i) => ({ position: positions[i]!, unit: input.unit, total: input.amount, end: input.end })),
        inputs.length <= 2,
      ),
    );
    const built = await this.builder.build(parts, { payer: wallet });
    return { built, positions, units: positions.map((p) => this.positionPolicy + p) };
  }

  /**
   * Split a position in two (to sell part of a stream): the Position NFT is
   * burned and two new ones minted, each controlling a vault with the same
   * schedule. `firstTotal` is the first part's share of the first bundle
   * asset's scheduled total; what is still locked is shared in proportion.
   */
  async split(
    stream: Stream,
    firstTotal: bigint,
  ): Promise<{ built: BuiltTx; positions: [string, string]; units: [string, string] }> {
    const wallet = await this.syncedWallet();
    const { utxos, changeAddress, nftUtxo } = await this.readHolding(
      wallet,
      stream.unit,
      "This wallet does not hold the stream's Position NFT",
    );
    const d = stream.datum;
    const whole = d.bundle[0]!.total;
    if (firstTotal <= 0n || firstTotal >= whole) throw new Error("The split amount must be between 0 and the stream's total");

    const ref = stream.utxo.input;
    const names: [string, string] = [derivedName(ref, 0), derivedName(ref, 1)];
    const bundles: [VestedAsset[], VestedAsset[]] = [[], []];
    const values: [Record<string, bigint>, Record<string, bigint>] = [{}, {}];
    for (const a of d.bundle) {
      const first = (a.total * firstTotal) / whole;
      if (first <= 0n || first >= a.total) throw new Error("That split leaves one part with nothing");
      const locked = stream.locked[a.unit] ?? 0n;
      const firstLocked = (locked * first) / a.total;
      bundles[0].push({ unit: a.unit, total: first });
      bundles[1].push({ unit: a.unit, total: a.total - first });
      values[0][a.unit] = firstLocked;
      values[1][a.unit] = locked - firstLocked;
    }
    const partOutputs = ([0, 1] as const).map((i) => {
      const value: Record<string, bigint> = {};
      for (const [unit, q] of Object.entries(values[i])) if (q > 0n) value[unit] = q;
      if ((value.lovelace ?? 0n) < MIN_VAULT_LOVELACE) value.lovelace = MIN_VAULT_LOVELACE;
      return output({
        address: stream.utxo.output.address,
        value,
        datum: { type: "inline", data: positionDatumData({ ...d, position: names[i], bundle: bundles[i] }) },
        label: `part-${i}`,
      });
    });

    const parts: TxPart[] = [
      spend.plutus({
        utxo: stream.utxo,
        script: this.script(this.scripts.vault),
        redeemer: { data: (tx) => mConStr2([BigInt(tx.output("part-0")), BigInt(tx.output("part-1"))]) },
        label: "vault",
      }),
      spend.pubKey({ utxo: nftUtxo, label: "position" }),
      mint.plutus({
        script: this.script(this.scripts.vault),
        redeemer: { data: mConStr3([mOutputReference(ref.txHash, ref.outputIndex)]) },
        assets: { [d.position]: -1n, [names[0]]: 1n, [names[1]]: 1n },
      }),
      ...partOutputs,
      output({
        address: changeAddress,
        value: { [this.positionPolicy + names[0]]: 1n, [this.positionPolicy + names[1]]: 1n },
        label: "positions",
      }),
      certificateMetadata(
        this.positionPolicy,
        ([0, 1] as const).map((i) => ({
          position: names[i],
          unit: bundles[i][0]!.unit,
          total: bundles[i][0]!.total,
          end: d.end,
        })),
      ),
    ];
    const built = await this.builder.build(parts, { payer: wallet });
    return {
      built,
      positions: names,
      units: [this.positionPolicy + names[0], this.positionPolicy + names[1]],
    };
  }

  /** Bid for a Position NFT: lock `offerAmount` that its holder may take. */
  async makeOffer(input: {
    position: string;
    offerUnit: string;
    offerAmount: bigint;
    expiry?: number | null;
  }): Promise<BuiltTx> {
    const wallet = await this.syncedWallet();
    const { changeAddress } = await this.builder.readPayer(wallet);
    if (input.offerAmount <= 0n) throw new Error("Offer must be positive");
    if (input.offerUnit === "lovelace" && input.offerAmount < 2n * MIN_OUTPUT_LOVELACE) {
      throw new Error("An ADA offer must be at least 3 ADA");
    }
    const datum: OfferDatum = {
      positionPolicy: this.positionPolicy,
      position: input.position,
      bidder: changeAddress,
      offerUnit: input.offerUnit,
      offerAmount: input.offerAmount,
      expiry: input.expiry ?? null,
    };
    return this.builder.build(
      [
        output({
          address: this.scripts.offer.address,
          value: input.offerUnit === "lovelace" ? { lovelace: input.offerAmount } : { [input.offerUnit]: input.offerAmount },
          datum: { type: "inline", data: offerDatumData(datum) },
          label: "offer",
        }),
      ],
      { payer: wallet },
    );
  }

  /**
   * As the Position NFT's holder, accept an offer: the NFT goes to the
   * bidder, the fee to the treasury, the rest of the offer to this wallet.
   */
  async acceptOffer(offer: Offer, now: number): Promise<{ built: BuiltTx; fee: bigint }> {
    const wallet = await this.syncedWallet();
    const { utxos, nftUtxo } = await this.readHolding(
      wallet,
      offer.unit,
      "This wallet does not hold the Position NFT the offer is for",
    );
    const { utxo: settingsUtxo, params } = await this.fetchParams();
    if (params.paused) throw new Error("The protocol is paused");
    const d = offer.datum;
    const fee = feeOf(d.offerAmount, params.tradeFeeBps);
    const tag = mOutputReference(offer.utxo.input.txHash, offer.utxo.input.outputIndex);

    const until = d.expiry !== null ? Math.min(d.expiry - 1_000, now + 10 * 60_000) : null;
    if (until !== null && until <= now) throw new Error("This offer has expired");

    const parts: TxPart[] = [
      spend.plutus({
        utxo: offer.utxo,
        script: this.script(this.scripts.offer),
        redeemer: { data: ACCEPT },
        label: "offer",
      }),
      spend.pubKey({ utxo: nftUtxo, label: "position" }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      output({
        address: d.bidder,
        value: { [offer.unit]: 1n },
        datum: { type: "inline", data: tag },
        label: "bidder",
      }),
      validity(until !== null ? { from: now, until } : { from: now }),
    ];
    if (fee > 0n) {
      parts.push(
        output({
          address: params.treasury,
          value: this.payment(d.offerUnit, fee),
          datum: { type: "inline", data: tag },
          label: "fee",
        }),
      );
    }
    const built = await this.builder.build(parts, { payer: wallet });
    return { built, fee };
  }

  /** As the bidder, take an offer back. */
  async withdrawOffer(offer: Offer): Promise<BuiltTx> {
    const wallet = await this.syncedWallet();
    return this.builder.build(
      [
        spend.plutus({
          utxo: offer.utxo,
          script: this.script(this.scripts.offer),
          redeemer: { data: WITHDRAW },
          label: "offer",
        }),
        guard.pubKey({ address: offer.datum.bidder }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Claim everything vested so far from `stream`. Before the end date a
   * continuation keeps the unvested remainder locked; at or after it, the
   * claim takes everything and burns the Position NFT.
   * `now` defaults to the chain tip's time.
   */
  async claim(stream: Stream, now: number): Promise<{ built: BuiltTx; final: boolean; claimed: Record<string, bigint> }> {
    const wallet = await this.syncedWallet();
    const { utxos, changeAddress, nftUtxo } = await this.readHolding(
      wallet,
      stream.unit,
      "This wallet does not hold the stream's Position NFT",
    );

    const d = stream.datum;
    const final = now >= d.end;
    const claimed: Record<string, bigint> = {};
    const remainder: Record<string, bigint> = {};
    for (const a of d.bundle) {
      const req = final ? 0n : requiredRemainder(a.total, d.start, d.end, now);
      remainder[a.unit] = req;
      claimed[a.unit] = (stream.locked[a.unit] ?? 0n) - req;
    }

    const parts: TxPart[] = [
      spend.plutus({
        utxo: stream.utxo,
        script: this.script(this.scripts.vault),
        redeemer: { data: CLAIM },
        label: "vault",
      }),
      spend.pubKey({ utxo: nftUtxo, label: "position" }),
      // The vault reads "now" from the finite lower bound; an open upper bound
      // keeps the range inside every network's time horizon.
      validity({ from: now }),
    ];
    if (final) {
      parts.push(
        mint.plutus({
          script: this.script(this.scripts.vault),
          redeemer: { data: BURN },
          assets: { [d.position]: -1n },
        }),
      );
    } else {
      const value: Record<string, bigint> = {};
      for (const [unit, q] of Object.entries(remainder)) {
        if (unit === "lovelace") value.lovelace = q > MIN_OUTPUT_LOVELACE ? q : MIN_OUTPUT_LOVELACE;
        else value[unit] = q;
      }
      parts.push(
        output({
          address: stream.utxo.output.address,
          value,
          datum: { type: "inline", data: { type: "CBOR", content: stream.utxo.output.plutusData! } },
          label: "continuation",
        }),
        output({ address: changeAddress, value: { [stream.unit]: 1n }, label: "position-back" }),
      );
    }
    const built = await this.builder.build(parts, { payer: wallet });
    return { built, final, claimed };
  }

  /** List a Position NFT for sale. */
  async list(input: {
    position: string;
    askUnit: string;
    askAmount: bigint;
    expiry?: number | null;
  }): Promise<BuiltTx> {
    const wallet = await this.syncedWallet();
    const unit = this.positionPolicy + input.position;
    const { utxos, changeAddress, nftUtxo } = await this.readHolding(wallet, unit, "This wallet does not hold that Position NFT");
    if (input.askAmount <= 0n) throw new Error("Ask must be positive");
    const datum: ListingDatum = {
      position: input.position,
      seller: changeAddress,
      askUnit: input.askUnit,
      askAmount: input.askAmount,
      expiry: input.expiry ?? null,
    };
    return this.builder.build(
      [
        spend.pubKey({ utxo: nftUtxo, label: "position" }),
        output({
          address: this.scripts.market.address,
          value: { [unit]: 1n },
          datum: { type: "inline", data: listingDatumData(datum) },
          label: "listing",
        }),
      ],
      { payer: wallet },
    );
  }

  /** Buy a listing atomically: pay seller and treasury, take the NFT. */
  async buy(listing: Listing, now: number): Promise<{ built: BuiltTx; fee: bigint }> {
    const wallet = await this.syncedWallet();
    const { changeAddress } = await this.builder.readPayer(wallet);
    const { utxo: settingsUtxo, params } = await this.fetchParams();
    if (params.paused) throw new Error("The protocol is paused");
    const d = listing.datum;
    // A seller who is the treasury is paid the whole ask in one output.
    const sameParty = d.seller === params.treasury;
    const fee = sameParty ? 0n : feeOf(d.askAmount, params.tradeFeeBps);
    const tag = mOutputReference(listing.utxo.input.txHash, listing.utxo.input.outputIndex);
    // The ADA the seller locked beside the NFT when listing goes back to the seller, on top of
    // the ask. The validator asks for at least the ask less the fee, so this is allowed; without
    // it the deposit would fall into the buyer's change.
    const deposit = BigInt(listing.utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

    // An expiring listing needs a finite upper bound before the deadline.
    const until = d.expiry !== null ? Math.min(d.expiry - 1_000, now + 10 * 60_000) : null;
    if (until !== null && until <= now) throw new Error("This listing has expired");

    const parts: TxPart[] = [
      spend.plutus({
        utxo: listing.utxo,
        script: this.script(this.scripts.market),
        redeemer: { data: BUY },
        label: "listing",
      }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      output({
        address: d.seller,
        value: this.sellerPayment(d.askUnit, d.askAmount - fee, deposit),
        datum: { type: "inline", data: tag },
        label: "seller",
      }),
      output({ address: changeAddress, value: { [listing.unit]: 1n }, label: "position" }),
      validity(until !== null ? { from: now, until } : { from: now }),
    ];
    if (fee > 0n) {
      parts.push(
        output({
          address: params.treasury,
          value: this.payment(d.askUnit, fee),
          datum: { type: "inline", data: tag },
          label: "fee",
        }),
      );
    }
    const built = await this.builder.build(parts, { payer: wallet });
    return { built, fee };
  }

  /** Cancel your listing and take the Position NFT back. */
  async cancel(listing: Listing): Promise<BuiltTx> {
    const wallet = await this.syncedWallet();
    const { changeAddress } = await this.builder.readPayer(wallet);
    return this.builder.build(
      [
        spend.plutus({
          utxo: listing.utxo,
          script: this.script(this.scripts.market),
          redeemer: { data: CANCEL },
          label: "listing",
        }),
        guard.pubKey({ address: listing.datum.seller }),
        output({ address: changeAddress, value: { [listing.unit]: 1n }, label: "position" }),
      ],
      { payer: wallet },
    );
  }

  /** After the recovery time, the creator takes back whatever is left. */
  async recover(stream: Stream, now: number): Promise<BuiltTx> {
    const wallet = await this.syncedWallet();
    return this.builder.build(
      [
        spend.plutus({
          utxo: stream.utxo,
          script: this.script(this.scripts.vault),
          redeemer: { data: RECOVER },
          label: "vault",
        }),
        guard.pubKey({ keyHash: stream.datum.lockerKeyHash }),
        validity({ from: Math.max(now, stream.datum.recovery + 1) }),
      ],
      { payer: wallet },
    );
  }

  /** A payment of `amount` of `unit`, with enough ada to be a valid output. */
  /** The seller's output on a sale: their share of the ask plus the listing deposit returned. */
  private sellerPayment(unit: string, amount: bigint, deposit: bigint): Record<string, bigint> {
    if (unit === "lovelace") return { lovelace: this.payment(unit, amount).lovelace + deposit };
    return { [unit]: amount, ...(deposit > 0n && { lovelace: deposit }) };
  }

  private payment(unit: string, amount: bigint): Record<string, bigint> {
    if (unit === "lovelace") return { lovelace: amount > MIN_OUTPUT_LOVELACE ? amount : MIN_OUTPUT_LOVELACE };
    return { [unit]: amount };
  }
}

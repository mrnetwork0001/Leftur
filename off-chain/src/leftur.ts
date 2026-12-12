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

import { bundledBlueprint } from "./blueprint.generated.js";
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

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

export type Script = { code: string; hash: string; address: string };

export type LefturScripts = {
  vault: Script; // also the Position NFT policy: policyId === vault.hash
  market: Script;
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

export type LefturInput = {
  provider: LefturProvider;
  network: NetworkInput;
  networkId: 0 | 1;
  settings: SettingsRef;
  /** Needed only to build transactions. */
  wallet?: TxWallet;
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
  private readonly wallet?: TxWallet;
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
    return { vault: make("vault.spend"), market: make("market.spend") };
  }

  get positionPolicy(): string {
    return this.scripts.vault.hash;
  }

  private requireWallet(): TxWallet {
    if (!this.wallet) throw new Error("A wallet is required to build transactions");
    return this.wallet;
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

  // ---- builders ------------------------------------------------------------

  /**
   * Open a stream: mint a Position NFT, lock `amount` of `unit` in a new vault
   * UTxO, and pay the creation fee to the treasury.
   */
  async createStream(input: CreateStreamInput): Promise<{ built: BuiltTx; position: string; unit: string }> {
    const wallet = this.requireWallet();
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
    const built = await this.builder.build(parts, { payer: wallet });
    return { built, position, unit };
  }

  /**
   * Claim everything vested so far from `stream`. Before the end date a
   * continuation keeps the unvested remainder locked; at or after it, the
   * claim takes everything and burns the Position NFT.
   * `now` defaults to the chain tip's time.
   */
  async claim(stream: Stream, now: number): Promise<{ built: BuiltTx; final: boolean; claimed: Record<string, bigint> }> {
    const wallet = this.requireWallet();
    const { utxos, changeAddress } = await this.builder.readPayer(wallet);
    const nftUtxo = utxos.find((u) => holds(u.value, stream.unit));
    if (!nftUtxo) throw new Error("This wallet does not hold the stream's Position NFT");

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
    const wallet = this.requireWallet();
    const { utxos, changeAddress } = await this.builder.readPayer(wallet);
    const unit = this.positionPolicy + input.position;
    const nftUtxo = utxos.find((u) => holds(u.value, unit));
    if (!nftUtxo) throw new Error("This wallet does not hold that Position NFT");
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
    const wallet = this.requireWallet();
    const { changeAddress } = await this.builder.readPayer(wallet);
    const { utxo: settingsUtxo, params } = await this.fetchParams();
    if (params.paused) throw new Error("The protocol is paused");
    const d = listing.datum;
    const fee = feeOf(d.askAmount, params.tradeFeeBps);
    const tag = mOutputReference(listing.utxo.input.txHash, listing.utxo.input.outputIndex);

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
        value: this.payment(d.askUnit, d.askAmount - fee),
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
    const wallet = this.requireWallet();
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
    const wallet = this.requireWallet();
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
  private payment(unit: string, amount: bigint): Record<string, bigint> {
    if (unit === "lovelace") return { lovelace: amount > MIN_OUTPUT_LOVELACE ? amount : MIN_OUTPUT_LOVELACE };
    return { [unit]: amount };
  }
}

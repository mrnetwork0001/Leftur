import { BlockfrostProvider, KoiosProvider } from "@meshsdk/core";
import type { TxRef } from "leftur-off-chain";
import type { Provider } from "./wallet";

/**
 * An address's transactions as hashes and block times, one request per 100 (Blockfrost) or one
 * request in all (Koios). Mesh's own history call fetches every transaction in full first, two
 * requests each, one after another: on a busy script address that took tens of seconds.
 */
export function txLister(provider: Provider | null): ((address: string) => Promise<TxRef[]>) | undefined {
  if (provider instanceof BlockfrostProvider) {
    return async (address) => {
      const out: TxRef[] = [];
      for (let page = 1; page <= 50; page++) {
        const rows = (await provider.get(`/addresses/${address}/transactions?page=${page}&count=100&order=desc`)) as {
          tx_hash: string;
          block_time: number;
        }[];
        out.push(...rows.map((r) => ({ hash: r.tx_hash, blockTime: r.block_time })));
        if (rows.length < 100) break;
      }
      return out;
    };
  }
  if (provider instanceof KoiosProvider) {
    return async (address) => {
      const rows = (await provider.post("address_txs", { _addresses: [address] })) as {
        tx_hash: string;
        block_time: number;
        block_height: number;
      }[];
      return rows
        .sort((a, b) => b.block_height - a.block_height)
        .map((r) => ({ hash: r.tx_hash, blockTime: r.block_time }));
    };
  }
  return undefined;
}

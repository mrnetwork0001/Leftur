import { useEffect, useState } from "react";
import { useTick, WALLET_POLL_MS } from "./assets";
import { useWallet } from "./wallet";

/** Units and lovelace held by the connected wallet, re-read after every transaction. */
export function useHoldings() {
  const { provider, connection, version } = useWallet();
  const address = connection.kind === "none" ? null : connection.address;
  const [h, setH] = useState<{ units: Set<string>; lovelace: bigint } | null>(null);
  const tick = useTick(WALLET_POLL_MS);
  useEffect(() => {
    if (!provider || !address) {
      setH(null);
      return;
    }
    let cancelled = false;
    provider
      .fetchAddressUTxOs(address)
      .then((utxos) => {
        if (cancelled) return;
        setH({
          units: new Set(utxos.flatMap((u) => u.output.amount.map((a) => a.unit))),
          lovelace: utxos.reduce(
            (s, u) => s + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
            0n,
          ),
        });
      })
      .catch(() => !cancelled && setH((prev) => prev ?? { units: new Set(), lovelace: 0n }));
    return () => {
      cancelled = true;
    };
  }, [provider, address, version, tick]);
  return { address, holdings: h };
}

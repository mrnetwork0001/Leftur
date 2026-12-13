import { useEffect, useState } from "react";
import { useTick, WALLET_POLL_MS } from "./assets";
import { readWalletBalances, useWallet } from "./wallet";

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
    readWalletBalances(connection, provider)
      .then((sums) => {
        if (cancelled || !sums) return;
        setH({ units: new Set(sums.keys()), lovelace: sums.get("lovelace") ?? 0n });
      })
      .catch(() => !cancelled && setH((prev) => prev ?? { units: new Set(), lovelace: 0n }));
    return () => {
      cancelled = true;
    };
  }, [provider, address, version, tick]);
  return { address, holdings: h };
}

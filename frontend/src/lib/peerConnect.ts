// CIP-45: a wallet that is not a browser extension (a web or phone wallet) links to this
// page over an encrypted peer-to-peer channel. The page shows a code; the wallet's owner
// enters or scans it in the wallet. Once linked, the library puts the wallet's CIP-30 API
// under `window.cardano`, where the ordinary wallet scan finds it like any extension.
//
// The library is loaded only when someone asks for a code, so it costs nothing otherwise.

export type PeerLink = {
  /** The code to give the wallet. */
  address: string;
  /** The code as an SVG QR picture, for a phone to scan. */
  qrSvg: string;
};

type Listener = (walletId: string) => void;

let link: Promise<PeerLink> | null = null;
let onReady: Listener | null = null;

/** Start (once) the peer that wallets connect to, and return its code. */
export function openPeerLink(listener: Listener): Promise<PeerLink> {
  onReady = listener;
  link ??= (async () => {
    const { DAppPeerConnect } = await import("@fabianbormann/cardano-peer-connect");
    const dapp = new DAppPeerConnect({
      dAppInfo: { name: "Leftur", url: window.location.origin },
      // The person on this page asked for the code and handed it to their own wallet, and the
      // wallet still asks its owner to approve every signature: the link itself is accepted.
      verifyConnection: (wallet, accept) => accept(true, false, wallet),
      onApiInject: (name) => onReady?.(name),
    });
    const holder = document.createElement("div");
    dapp.generateQRCode(holder);
    return { address: dapp.getAddress(), qrSvg: holder.innerHTML };
  })();
  // A failed start (no network, blocked WebRTC) must not be remembered as the answer.
  link.catch(() => (link = null));
  return link;
}

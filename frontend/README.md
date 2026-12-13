# Leftur frontend

Vite + React + Tailwind dApp for Leftur on Cardano Preprod.

```bash
just frontend      # from the repository root: build the SDK, then serve http://localhost:5173
```

No configuration is needed: without a `.env`, the app reads the chain through
Leftur's shared connection (a proxy that adds the provider key on the server).
To use your own provider, copy `.env.example` to `.env` and set `VITE_NETWORK`,
`VITE_PROVIDER` (`blockfrost` | `koios`), `VITE_BLOCKFROST_KEY` or
`VITE_KOIOS_KEY`, or enter a key on the app's Proof page.

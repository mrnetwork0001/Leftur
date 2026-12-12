# Leftur frontend

Vite + React + Tailwind dApp for Leftur on Cardano Preprod.

```bash
just frontend      # from the repository root: build the SDK, then serve http://localhost:5173
```

Configuration is in `.env` (copy `.env.example`): `VITE_NETWORK`, `VITE_PROVIDER`
(`blockfrost` | `koios`), `VITE_BLOCKFROST_KEY`, `VITE_KOIOS_KEY`. A key can also
be entered on the app's Preprod proof page.

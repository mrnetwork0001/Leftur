# Chain-provider proxy

The deployed app reads the chain through a small Caddy reverse proxy that adds
the Demeter API key on the server, so no key is shipped to browsers.

- Live at `https://leftur-api.38.49.216.120.sslip.io/preprod` and `/mainnet`
  (Blockfrost-compatible; the app appends `/api/v0`).
- Accepts only the app's origins (`leftur*.vercel.app`, `lefture*.vercel.app`,
  `http://localhost` or `127.0.0.1` on any port); anything else gets 403. POST is limited to
  `tx/submit` and `utils/txs/evaluate`.
- Visitors can still use their own Blockfrost or Koios key from the Proof page.

## Use it from the app

Set these at build time (Vercel project settings), with no `*_DEMETER_API_KEY`:

```
VITE_PREPROD_BLOCKFROST_URL=https://leftur-api.38.49.216.120.sslip.io/preprod
VITE_MAINNET_BLOCKFROST_URL=https://leftur-api.38.49.216.120.sslip.io/mainnet
```

## Install on a Caddy host

`leftur.caddy` is the site block with placeholder keys. On a host whose
Caddyfile has `import /etc/caddy/conf.d/*.caddy`:

1. Copy it to `/etc/caddy/conf.d/leftur.caddy`, replace `__PREPROD_DEMETER_KEY__`
   and `__MAINNET_DEMETER_KEY__`, then `chown root:caddy` and `chmod 640` it.
2. `caddy validate --config /etc/caddy/Caddyfile`, then `systemctl reload caddy`
   (graceful; other sites keep running). Caddy obtains the certificate itself.
3. Undo: delete the file and reload.

To allow another origin (a custom domain), add it to the `@foreign` regular
expression. Rotate a key by editing the file and reloading.

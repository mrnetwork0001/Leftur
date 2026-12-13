import { BlockfrostProvider } from "@meshsdk/core";

// A Blockfrost-compatible endpoint given as a URL, optionally with an API key
// sent as a header. Demeter's Blockfrost ports work this way: an endpoint such
// as https://cardano-preprod.blockfrost-m1.dmtr.host plus a per-port key.
// Mesh's URL mode sends no credentials, so the key is added to its HTTP client.
// Browser-safe: used by the CLI and the frontend alike.

export function blockfrostAt(url: string, apiKey?: string, headers?: Record<string, string>): BlockfrostProvider {
  const provider = new BlockfrostProvider(normalizeEndpoint(url));
  const common = (provider as unknown as { _axiosInstance: { defaults: { headers: { common: Record<string, string> } } } })
    ._axiosInstance.defaults.headers.common;
  const key = apiKey?.trim();
  if (key) common["dmtr-api-key"] = key;
  // Extra headers, e.g. the Origin a server-side caller presents to Leftur's shared proxy.
  for (const [name, value] of Object.entries(headers ?? {})) common[name] = value;
  return provider;
}

/** Trailing slashes off; the Blockfrost API version path on (Demeter endpoints are shown without it). */
export function normalizeEndpoint(url: string): string {
  const u = url.trim().replace(/\/+$/, "");
  return /\/api\/v\d+$/.test(u) ? u : `${u}/api/v0`;
}

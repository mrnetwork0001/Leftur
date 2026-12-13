// Leftur's MCP server for AI agents, as a Vercel function at /api/mcp.
// The tools live in the SDK (off-chain/src/mcp.ts); this file only serves them.
//
// Connect with, for example:
//   claude mcp add --transport http leftur https://<this site>/api/mcp
//
// Chain reads go through Leftur's shared proxy, presenting this site as the
// origin. Set LEFTUR_<NETWORK>_BLOCKFROST_URL (and LEFTUR_<NETWORK>_DEMETER_API_KEY)
// on the host to read through a provider of your own instead.

import { handleMcpHttp, type LefturMcpOptions, type McpNetwork } from "leftur-off-chain/mcp";

const PROXY = "https://leftur-api.38.49.216.120.sslip.io";
const PROXY_ORIGIN = "https://leftur.vercel.app";

function appUrl(req: Request): string {
  const set = process.env.LEFTUR_APP_URL;
  if (set) return set.replace(/\/$/, "");
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

function options(req: Request): LefturMcpOptions {
  return {
    appUrl: appUrl(req),
    endpoint: (network: McpNetwork) => {
      const N = network.toUpperCase();
      const url = process.env[`LEFTUR_${N}_BLOCKFROST_URL`];
      if (url) return { url, apiKey: process.env[`LEFTUR_${N}_DEMETER_API_KEY`] };
      return { url: `${PROXY}/${network}`, headers: { Origin: PROXY_ORIGIN } };
    },
  };
}

const handle = (req: Request) => handleMcpHttp(req, options(req));

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
export const OPTIONS = handle;

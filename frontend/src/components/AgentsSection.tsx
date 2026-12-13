import { useState, type ComponentType } from "react";
import { Link } from "react-router-dom";
import { MCP_URL } from "../lib/config";
import { AGENT_PATHS } from "./agent-paths";
import { Glass, cx } from "./ui";

// AI agents over MCP: the landing section, and the marks and setup snippets the docs reuse.

type Mark = ComponentType<{ className?: string }>;

export const ClaudeMark: Mark = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden>
    <path fill="#D97757" d={AGENT_PATHS.claude} />
  </svg>
);
export const OpenAIMark: Mark = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden>
    <path fill="currentColor" d={AGENT_PATHS.openai} />
  </svg>
);
export const CursorMark: Mark = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden>
    <path fill="currentColor" d={AGENT_PATHS.cursor} />
  </svg>
);
export const GrokMark: Mark = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden>
    <path fill="currentColor" fillRule="evenodd" d={AGENT_PATHS.grok} />
  </svg>
);
export const McpMark: Mark = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden>
    <path fill="currentColor" d={AGENT_PATHS.mcp} />
  </svg>
);
export const AntigravityMark: Mark = ({ className }) => (
  <img src="/logos/antigravity.svg" alt="" aria-hidden className={cx("object-contain", className)} />
);

export const AGENTS: { name: string; by: string; mark: Mark }[] = [
  { name: "Claude", by: "Anthropic", mark: ClaudeMark },
  { name: "Codex", by: "OpenAI", mark: OpenAIMark },
  { name: "Cursor", by: "Anysphere", mark: CursorMark },
  { name: "Grok", by: "xAI", mark: GrokMark },
  { name: "Antigravity", by: "Google", mark: AntigravityMark },
];

export const SETUP: { id: string; label: string; hint: string; code: string }[] = [
  { id: "claude", label: "Claude Code", hint: "Run in a terminal", code: `claude mcp add --transport http leftur ${MCP_URL}` },
  { id: "claude-app", label: "Claude app", hint: "Settings, Connectors, Add custom connector, paste the URL", code: MCP_URL },
  { id: "codex", label: "Codex", hint: "Run in a terminal", code: `codex mcp add leftur --url ${MCP_URL}` },
  {
    id: "cursor",
    label: "Cursor",
    hint: "~/.cursor/mcp.json, or Settings, MCP, Add new server",
    code: `{\n  "mcpServers": {\n    "leftur": { "url": "${MCP_URL}" }\n  }\n}`,
  },
  {
    id: "antigravity",
    label: "Antigravity",
    hint: "Agent panel, MCP Servers, Manage, View raw config",
    code: `{\n  "mcpServers": {\n    "leftur": { "serverUrl": "${MCP_URL}" }\n  }\n}`,
  },
  {
    id: "grok",
    label: "Grok",
    hint: "xAI API: add to the request's tools",
    code: `"tools": [{\n  "type": "mcp",\n  "server_label": "leftur",\n  "server_url": "${MCP_URL}"\n}]`,
  },
];

export const EXAMPLE_PROMPT = "Which Leftur stream for sale on Preprod has the best APY? Quote it, then prepare the buy for my wallet addr_test1…";

const STEPS = [
  ["Your agent reads", "Every stream, its unlock schedule, the ask, the discount and the fixed APY, and any wallet's positions."],
  ["Your agent prepares", "A create, claim, split, list, buy or offer, built for your address and simulated against the chain."],
  ["You sign", "It opens in Leftur with the details filled in. Nothing moves until you approve it in your own wallet."],
] as const;

export function SetupCard() {
  const [tab, setTab] = useState(SETUP[0]!.id);
  const [copied, setCopied] = useState(false);
  const cur = SETUP.find((s) => s.id === tab)!;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cur.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard blocked: the text stays selectable
    }
  };
  return (
    <Glass lit className="min-w-0 overflow-hidden">
      <div className="flex items-center gap-3 border-b border-white/[0.06] px-5 py-3.5">
        <McpMark className="h-[18px] w-[18px] text-paper" />
        <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-dim">MCP server · no key · you sign</span>
      </div>
      <div className="flex overflow-x-auto border-b border-white/[0.06]" role="tablist" aria-label="Agent">
        {SETUP.map((s) => (
          <button
            key={s.id}
            role="tab"
            aria-selected={s.id === tab}
            onClick={() => {
              setTab(s.id);
              setCopied(false);
            }}
            className={cx(
              "shrink-0 px-4 py-3 text-[13px] transition",
              s.id === tab ? "text-paper shadow-[inset_0_-2px_0_var(--color-azure)]" : "text-mute hover:text-paper",
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="p-5">
        <div className="mb-2.5 flex items-center justify-between gap-4">
          <span className="text-xs text-mute">{cur.hint}</span>
          <button
            onClick={copy}
            className="shrink-0 rounded-full border border-white/12 px-3 py-1 font-mono text-[10.5px] uppercase tracking-[0.1em] text-dim transition hover:border-white/25 hover:text-paper"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-xl border border-white/[0.06] bg-ink/70 px-4 py-3.5 font-mono text-[12.5px] leading-relaxed text-paper">
          {cur.code}
        </pre>
        <p className="mt-4 text-[13px] leading-relaxed text-dim">
          Then ask: <span className="text-paper">“{EXAMPLE_PROMPT}”</span>
        </p>
      </div>
    </Glass>
  );
}

export function AgentsSection() {
  return (
    <div className="mt-12 grid min-w-0 gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:items-start">
      <div className="min-w-0">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" data-rv="stagger">
          {AGENTS.map(({ name, by, mark: M }) => (
            <Glass key={name} className="lift flex flex-col items-start gap-3.5 p-4">
              <span className="chip grid h-11 w-11 place-items-center rounded-xl border border-white/10 bg-white/[0.04]">
                <M className="h-6 w-6 text-paper" />
              </span>
              <div className="min-w-0 max-w-full">
                <div className="truncate text-[15px] text-paper">{name}</div>
                <div className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-mute">{by}</div>
              </div>
            </Glass>
          ))}
          <Glass className="flex flex-col items-start gap-3.5 p-4 sm:hidden">
            <span className="grid h-11 w-11 place-items-center rounded-xl border border-white/10 bg-white/[0.04]">
              <McpMark className="h-6 w-6 text-mute" />
            </span>
            <div className="text-[13px] leading-tight text-dim">Any MCP client</div>
          </Glass>
        </div>
        <p className="mt-3 font-mono text-[10.5px] uppercase tracking-[0.1em] text-mute">And any other MCP client: Windsurf, VS Code, your own</p>

        <ol className="mt-10 grid gap-5 sm:grid-cols-3" data-rv="stagger">
          {STEPS.map(([t, b], i) => (
            <li key={t} className="border-t border-white/[0.08] pt-4">
              <div className="font-mono text-[11px] text-azure">0{i + 1}</div>
              <div className="mt-2 text-[15px] text-paper">{t}</div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-dim">{b}</p>
            </li>
          ))}
        </ol>
      </div>

      <div className="flex min-w-0 flex-col gap-4" data-rv="rise">
        <SetupCard />
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/docs/agents"
            className="btn-gloss inline-flex items-center rounded-full px-5 py-2.5 text-sm font-medium text-white hover:brightness-110"
          >
            Agent docs and tools
          </Link>
          <span className="text-[13px] text-mute">Seven tools · Preprod and Mainnet</span>
        </div>
      </div>
    </div>
  );
}

/** A one-line pointer for the hero: the agents' marks and a link down to the AI agents section. */
export function AgentsPill() {
  return (
    <a
      href="#agents"
      className="group inline-flex max-w-full items-center gap-3 rounded-full border border-white/10 bg-white/[0.03] py-2 pl-3.5 pr-4 text-[13px] text-dim backdrop-blur transition hover:border-white/20 hover:text-paper"
    >
      <span className="flex shrink-0 items-center gap-1.5">
        {AGENTS.map(({ name, mark: M }) => (
          <M key={name} className="h-[17px] w-[17px] text-paper" />
        ))}
      </span>
      <span className="min-w-0 truncate">
        <span className="text-paper">New:</span> use Leftur from Claude, Codex, Cursor, Grok or Antigravity over MCP
      </span>
      <span aria-hidden className="text-mute transition-transform group-hover:translate-x-0.5">
        →
      </span>
    </a>
  );
}

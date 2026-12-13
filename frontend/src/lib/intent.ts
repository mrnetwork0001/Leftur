// What a shared link asks a page to fill in, e.g. a link an AI agent prepared over
// Leftur's MCP server: /stream/<unit>?action=buy, /create?amount=5&minutes=10.
// Only fills in forms; the person still reviews and signs everything.

export type Intent = {
  action: "buy" | "offer" | "list" | "split" | null;
  amount: string;
  days: string;
  minutes: string;
  recipient: string;
};

const num = (v: string | null) => (v && /^\d+(\.\d+)?$/.test(v) ? v : "");

/** Read from the current address, so a form fills in only on the page the link opened. */
export function intent(): Intent {
  const q = new URLSearchParams(window.location.search);
  const a = q.get("action");
  return {
    action: a === "buy" || a === "offer" || a === "list" || a === "split" ? a : null,
    amount: num(q.get("amount")),
    days: num(q.get("days")),
    minutes: num(q.get("minutes")),
    recipient: (q.get("recipient") ?? "").trim(),
  };
}

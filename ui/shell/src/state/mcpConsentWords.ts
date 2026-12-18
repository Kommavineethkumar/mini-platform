// The words for the request that asks to start a tool (an MCP server) the person set up in Settings. One place for the
// sentence, so the approval card and Settings' "Allow and start" line (`consentText` in pages/settings/mcpServersModel.ts)
// say the same thing about what will run. Pure: the card cleans what it shows (secrets, control characters).
import type { ApprovalRequest } from "@mini/types";

/** What starting the tool does, read from the host's request detail (names only: no env or header values are in it). */
export interface McpStart {
  server: string;
  transport: "stdio" | "http";
  /** A program: the command and its arguments, as one line. */
  command?: string;
  /** An address, for a tool that is reached over the network. */
  url?: string;
  /** The host name of that address. */
  host?: string;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** The start request of a tool, or none for any other request (or one that does not say what would run). */
export function mcpStart(r: Pick<ApprovalRequest, "kind" | "capability" | "detail">): McpStart | undefined {
  if (r.kind !== "capability" || r.capability !== "mcp") return undefined;
  const d = r.detail && typeof r.detail === "object" && !Array.isArray(r.detail) ? (r.detail as Record<string, unknown>) : undefined;
  const server = str(d?.server);
  if (!d) return undefined;
  if (d.op !== "start" || !server) return undefined;
  const url = str(d.url);
  if (d.transport === "http" || (url && !str(d.command))) {
    if (!url) return undefined;
    let host: string | undefined;
    try { host = new URL(url).host || undefined; } catch { host = undefined; }
    return { server, transport: "http", url, ...(host ? { host } : {}) };
  }
  const command = str(d.command);
  if (!command) return undefined;
  const args = Array.isArray(d.args) ? d.args.filter((a): a is string => typeof a === "string") : [];
  return { server, transport: "stdio", command: [command, ...args].filter(Boolean).join(" ") };
}

/** "run <command args>" or "connect to <url>": the first clause of Settings' consent line. */
export function mcpStartWhat(detail: unknown): string | undefined {
  const s = mcpStart({ kind: "capability", capability: "mcp", detail: detail as ApprovalRequest["detail"] });
  if (!s) return undefined;
  return s.transport === "stdio" ? `run ${s.command}` : `connect to ${s.url}`;
}

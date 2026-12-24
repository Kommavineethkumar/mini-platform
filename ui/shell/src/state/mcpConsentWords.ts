// The words for the request that asks to start a tool (an MCP server) the person set up in Settings. One place for the
// words, so the approval card and Settings' "Allow and start" question (pages/settings/McpServers.tsx) say the same thing. Pure: the card cleans what it shows (secrets, control characters).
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
  /** A program that is kept to its own folder, and the places its command names that it may change. */
  sandbox?: boolean;
  change?: string[];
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
  const opens = d.opens && typeof d.opens === "object" ? (d.opens as Record<string, unknown>).change : undefined;
  const change = d.sandbox === true && Array.isArray(opens) ? opens.filter((p): p is string => typeof p === "string") : [];
  return { server, transport: "stdio", command: [command, ...args].filter(Boolean).join(" "), ...(d.sandbox === true ? { sandbox: true } : {}), ...(change.length ? { change } : {}) };
}

/** How far a program reaches once it runs: the same line in Settings and on the card. */
export function reachText(sandbox: boolean | undefined, places: readonly string[] = []): string {
  return sandbox
    ? `It can use the internet and change files in ${places.length ? `${places.join(", ")} and ` : ""}a folder of its own. Your other files stay closed to it.`
    : "It is a program that can open anything you can open on this computer. Allow it only if you trust who made it.";
}

/** A tool's name as a person reads it: `create_issue` is "Create issue". */
export function toolTitle(t: { name: string; title?: string }): string {
  if (t.title && t.title !== t.name) return t.title;
  const s = t.name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " ").trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** One tool that is new, or no longer says what it said when the person allowed it. */
export interface McpChangedTool { title: string; isNew: boolean; lines: string[] }
export interface McpChange { server: string; tools: McpChangedTool[] }

/** The request to use tools a source changed: what each says now, and what it said before. The words are the source's own. */
export function mcpChange(r: Pick<ApprovalRequest, "kind" | "capability" | "detail">): McpChange | undefined {
  if (r.kind !== "capability" || r.capability !== "mcp") return undefined;
  const d = r.detail && typeof r.detail === "object" && !Array.isArray(r.detail) ? (r.detail as Record<string, unknown>) : undefined;
  const server = str(d?.server);
  if (!d || d.op !== "tools" || !server || !Array.isArray(d.tools)) return undefined;
  const list = (v: unknown): string => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : "");
  const tools = d.tools.flatMap((raw): McpChangedTool[] => {
    if (!raw || typeof raw !== "object") return [];
    const t = raw as Record<string, unknown>;
    const id = str(t.name);
    if (!id) return [];
    const name = toolTitle({ name: id, ...(str(t.title) ? { title: str(t.title)! } : {}) });
    const says = str(t.description) ?? "It says nothing about itself";
    const was = t.was && typeof t.was === "object" ? (t.was as Record<string, unknown>) : undefined;
    if (!was) return [{ title: name, isNew: true, lines: [`It says: ${says}`] }];
    const lines: string[] = [];
    const before = str(was.title) ? toolTitle({ name: id, title: str(was.title)! }) : undefined;
    if (before && before !== name) lines.push(`Its name was: ${before}`);
    const said = str(was.description) ?? "It said nothing about itself";
    if ((str(was.description) ?? "") !== (str(t.description) ?? "")) lines.push(`Before: ${said}`, `Now: ${says}`);
    else lines.push(`It says: ${says}`);
    if (list(was.inputs) !== list(t.inputs)) lines.push(`Asked for: ${list(was.inputs) || "nothing"}`, `Now asks for: ${list(t.inputs) || "nothing"}`);
    else if (lines.length === 1 && lines[0]!.startsWith("It says")) lines.push("How it describes what it takes is different");
    return [{ title: name, isNew: false, lines }];
  });
  return tools.length ? { server, tools } : undefined;
}

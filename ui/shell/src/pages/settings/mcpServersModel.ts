// MCP servers Mini connects to (CONTRACT 3.10, HOST_API "MCP servers"): shapes, form validation and wording. Pure.

export type McpStatus = "disabled" | "needs_consent" | "idle" | "starting" | "running" | "error";
export type McpEffect = "none" | "local" | "external" | "destructive";

export interface McpTool { name: string; action: string; title?: string; description?: string; sideEffect: McpEffect }
export interface McpServer {
  name: string; transport: "stdio" | "http"; command?: string; args?: string[]; cwd?: string; url?: string;
  env: Record<string, string>; headers: Record<string, string>; enabled: boolean; consented: boolean; status: McpStatus;
  error?: string; pid?: number; startedAt?: number; sideEffect: McpEffect; tools: McpTool[]; toolsAt?: number;
  /** Agent IDs (Labs): each agent signs in with its own short-lived grant. */
  wag?: { tokenUrl: string; audience: string; scope?: string | null; workspaces?: string[] };
}
export interface McpServersResponse { path: string; servers: McpServer[] }

export const STATUS_META: Record<McpStatus, { text: string; pill: "ok" | "warn" | "danger" | "neutral" | "progress" }> = {
  disabled: { text: "Off", pill: "neutral" },
  needs_consent: { text: "Needs your OK", pill: "warn" },
  idle: { text: "Ready", pill: "neutral" },
  starting: { text: "Starting", pill: "progress" },
  running: { text: "Running", pill: "ok" },
  error: { text: "Problem", pill: "danger" },
};

export const EFFECT_TEXT: Record<McpEffect, string> = {
  none: "Only reads", local: "Changes data in Mini", external: "Reaches outside Mini", destructive: "Can delete or overwrite",
};

/** The primary button for a server, by state. */
export function primaryAction(s: McpServer): { label: string; action: "start" | "enable" | "stop" } | undefined {
  if (!s.enabled) return { label: "Turn on", action: "enable" };
  if (s.status === "running" || s.status === "starting") return { label: "Stop", action: "stop" };
  if (s.status === "needs_consent") return { label: "Allow and start", action: "start" };
  return { label: s.status === "error" ? "Try again" : "Start", action: "start" };
}

/** One-line explanation of what "Allow and start" does, shown before the person agrees (consent is once per server). */
export function consentText(s: McpServer): string {
  const what = s.transport === "stdio" ? `run ${[s.command, ...(s.args ?? [])].filter(Boolean).join(" ")}` : `connect to ${s.url}`;
  const ids = s.wag ? " Each agent signs in with its own short-lived ID, so the server sees which agent is calling." : "";
  return `Mini will ${what}. Its tools then show up as actions named mcp.${s.name}.* that the agent can use, and anything they return is treated as untrusted text.${ids}`;
}

export interface McpDraft {
  name: string; transport: "stdio" | "http"; command: string; args: string; cwd: string; url: string; env: string; headers: string; sideEffect: McpEffect | "";
  /** Agent IDs (Labs): sign each agent in with its own grant at this token address, for this audience. */
  wag: boolean; wagTokenUrl: string; wagAudience: string; wagScope: string;
  /** Only agents working in these workspaces get an ID (empty: any workspace). */
  wagWorkspaces: string[];
}
export const emptyMcpDraft = (): McpDraft => ({ name: "", transport: "stdio", command: "", args: "", cwd: "", url: "", env: "", headers: "", sideEffect: "", wag: false, wagTokenUrl: "", wagAudience: "", wagScope: "", wagWorkspaces: [] });

const httpsOnly = (s: string): boolean => { try { const u = new URL(s.trim()); return u.protocol === "https:" && !u.username && !u.password && !u.hash; } catch { return false; } };

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** `KEY=value` lines to an object. Values may be `vault:<id>`. `undefined` lines are reported as problems. */
export function parsePairs(text: string, what: string): { value: Record<string, string>; problem?: string } {
  const value: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf(what === "header" ? ":" : "=");
    if (i < 1) return { value, problem: what === "header" ? `Write each header as Name: value ("${line.slice(0, 30)}" is not).` : `Write each variable as NAME=value ("${line.slice(0, 30)}" is not).` };
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
    if (!/^[A-Za-z0-9_-]+$/.test(k)) return { value, problem: `"${k}" is not a valid name.` };
    value[k] = v;
  }
  return { value };
}

/** Splits an arguments line on spaces, keeping "quoted parts" together. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
}

const PLAIN_SECRET = /(key|token|secret|password|auth)/i;

export function validateMcp(d: McpDraft, existing: string[], editing: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (!NAME_RE.test(d.name)) e.name = "Use 1 to 32 lower case letters, digits, - or _.";
  else if (!editing && existing.includes(d.name)) e.name = "A server with that name already exists.";
  if (d.transport === "stdio") {
    if (!d.command.trim()) e.command = "Enter the command to run, like npx.";
  } else {
    try { const u = new URL(d.url.trim()); if (u.protocol !== "http:" && u.protocol !== "https:") throw 0; } catch { e.url = "Enter an http or https address."; }
  }
  const env = parsePairs(d.env, "variable"); if (env.problem) e.env = env.problem;
  const hd = parsePairs(d.headers, "header"); if (hd.problem) e.headers = hd.problem;
  if (!e.env) { const k = Object.entries(env.value).find(([n, v]) => PLAIN_SECRET.test(n) && v && !v.includes("vault:")); if (k) e.env = `${k[0]} looks like a secret. Save it in the Vault and write vault:<item id> instead.`; }
  if (!e.headers) { const k = Object.entries(hd.value).find(([n, v]) => PLAIN_SECRET.test(n) && v && !v.includes("vault:")); if (k) e.headers = `${k[0]} looks like a secret. Save it in the Vault and write vault:<item id> instead.`; }
  if (d.transport === "http" && d.wag) {
    if (!e.url && !httpsOnly(d.url)) e.url = "Agent IDs need an https address.";
    if (!httpsOnly(d.wagTokenUrl)) e.wagTokenUrl = "Enter the server's https token address.";
    if (!httpsOnly(d.wagAudience)) e.wagAudience = "Enter the https issuer of the server's sign-in service.";
    if (!e.headers && Object.keys(hd.value).some((k) => k.toLowerCase() === "authorization")) e.headers = "With Agent IDs, leave out the Authorization header: each agent gets its own token.";
  }
  return e;
}

export function bodyOf(d: McpDraft): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  if (d.transport === "stdio") {
    b.command = d.command.trim();
    const args = splitArgs(d.args); if (args.length) b.args = args;
    if (d.cwd.trim()) b.cwd = d.cwd.trim();
    const env = parsePairs(d.env, "variable").value; if (Object.keys(env).length) b.env = env;
  } else {
    b.url = d.url.trim();
    const h = parsePairs(d.headers, "header").value; if (Object.keys(h).length) b.headers = h;
    if (d.wag) b.wag = { tokenUrl: d.wagTokenUrl.trim(), audience: d.wagAudience.trim(), ...(d.wagScope.trim() ? { scope: d.wagScope.trim() } : {}), ...(d.wagWorkspaces.length ? { workspaces: d.wagWorkspaces } : {}) };
  }
  if (d.sideEffect) b.sideEffect = d.sideEffect;
  return b;
}

export function draftOfServer(s: McpServer): McpDraft {
  const pairs = (o: Record<string, string>, sep: string) => Object.entries(o).map(([k, v]) => `${k}${sep}${v}`).join("\n");
  return {
    name: s.name, transport: s.transport, command: s.command ?? "", args: (s.args ?? []).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" "), cwd: s.cwd ?? "", url: s.url ?? "",
    env: pairs(s.env ?? {}, "="), headers: pairs(s.headers ?? {}, ": "), sideEffect: s.sideEffect ?? "",
    wag: !!s.wag, wagTokenUrl: s.wag?.tokenUrl ?? "", wagAudience: s.wag?.audience ?? "", wagScope: s.wag?.scope ?? "", wagWorkspaces: s.wag?.workspaces ?? [],
  };
}

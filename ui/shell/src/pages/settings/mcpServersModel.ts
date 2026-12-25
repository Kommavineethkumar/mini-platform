// MCP servers Mini connects to (CONTRACT 3.10, HOST_API "MCP servers"): shapes, form validation and wording. Pure.
import { reachText } from "../../state/mcpConsentWords";

export { toolTitle } from "../../state/mcpConsentWords";

export type McpStatus = "disabled" | "needs_consent" | "needs_sign_in" | "idle" | "starting" | "running" | "error";
export type McpEffect = "none" | "local" | "external" | "destructive";

export interface McpTool {
  name: string; action: string; title?: string; description?: string; sideEffect: McpEffect;
  /** Off by the person's choice: the agent is not told of it. */
  on?: boolean;
  /** What its maker says it does: only reads, or deletes. Never believed when it asks for less care. */
  says?: "reads" | "deletes" | null;
  inputs?: string[];
  /** New or changed since the person agreed: it waits until they have looked. `fp` names exactly what they are looking at. */
  change?: "new" | "changed"; fp?: string;
  was?: { title: string; description: string; inputs: string[] };
}
export interface McpServer {
  name: string; transport: "stdio" | "http"; command?: string; args?: string[]; cwd?: string; url?: string;
  env: Record<string, string>; headers: Record<string, string>; enabled: boolean; consented: boolean; status: McpStatus;
  error?: string; pid?: number; startedAt?: number; sideEffect: McpEffect; tools: McpTool[]; toolsAt?: number;
  /** Agent IDs (Labs): each agent signs in with its own short-lived grant. */
  wag?: { tokenUrl: string; audience: string; scope?: string | null; workspaces?: string[] };
  /** A program kept to its own folder, and the places its command names that it may change. */
  sandbox?: boolean; opens?: { change: string[] };
  /** How many tools wait for the person. */
  waiting?: number;
  /** Signed in on its own page (to `host`, with this access; `wants`: a tool wanted more, `more` names it where the service did), or it needs that. */
  signIn?: { state: "in"; host: string; scopes: string[]; at: number; more: string[]; wants: boolean } | { state: "needed"; ended: boolean } | null;
}
/** A sign-in that is ready to open: the page, whose it is, and what is asked for there (`new`: not given before). */
export interface McpSignIn { id: string; page: string; host: string; server: string; scopes: string[]; new: string[]; endsAt: number }
export interface McpSignInStep { state: "waiting" | "checking" | "done" | "failed"; message?: string; reason?: string | null }
export interface McpServersResponse { path: string; servers: McpServer[]; /** Whether this computer can keep a program to its own folder. */ canLimit?: boolean }

export const STATUS_META: Record<McpStatus, { text: string; pill: "ok" | "warn" | "danger" | "neutral" | "progress" }> = {
  disabled: { text: "Off", pill: "neutral" },
  needs_consent: { text: "Needs your OK", pill: "warn" },
  needs_sign_in: { text: "Needs sign-in", pill: "warn" },
  idle: { text: "Ready", pill: "neutral" },
  starting: { text: "Starting", pill: "progress" },
  running: { text: "Running", pill: "ok" },
  error: { text: "Problem", pill: "danger" },
};

export const EFFECT_TEXT: Record<McpEffect, string> = {
  none: "Only reads", local: "Changes data in Mini", external: "Reaches outside Mini", destructive: "Can delete or overwrite",
};

/** What a tool can do, in a word or two, beside its name. Mini's own judgement; only the first is the maker's. */
export function toolEffect(t: Pick<McpTool, "sideEffect" | "says">): string {
  if (t.sideEffect === "destructive") return "Can delete or overwrite";
  if (t.says === "reads") return "Says it only reads";
  return EFFECT_TEXT[t.sideEffect] ?? "Reaches outside Mini";
}

/** "11 tools", "9 of 11 tools on", "2 tools to look at". */
export function toolsLine(s: Pick<McpServer, "tools" | "waiting">): string {
  const n = s.tools.length, count = (k: number) => `${k} ${k === 1 ? "tool" : "tools"}`;
  if (s.waiting) return `${count(s.waiting)} to look at`;
  const on = s.tools.filter((t) => t.on !== false).length;
  return on === n ? count(n) : `${on} of ${count(n)} on`;
}

/** The primary button for a server, by state. */
export function primaryAction(s: McpServer): { label: string; action: "start" | "enable" | "stop" | "sign-in" } | undefined {
  if (!s.enabled) return { label: "Turn on", action: "enable" };
  if (s.consented && s.signIn?.state === "in" && s.signIn.wants) return { label: "Give more access", action: "sign-in" };
  if (s.status === "running" || s.status === "starting") return { label: "Stop", action: "stop" };
  if (s.status === "needs_consent") return { label: "Allow and start", action: "start" };
  if (s.status === "needs_sign_in") return { label: "Sign in", action: "sign-in" };
  return { label: s.status === "error" ? "Try again" : "Start", action: "start" };
}

/** Exactly what "Allow and start" runs or connects to: the command line, or the address. */
export const consentText = (s: McpServer): string => (s.transport === "stdio" ? [s.command, ...(s.args ?? [])].filter(Boolean).join(" ") : s.url ?? "");

/** How far it reaches once it runs, and what stays asked: the lines under the command. `short` writes a folder as people do. */
export function consentLines(s: McpServer, short: (path: string) => string = (p) => p): string[] {
  const out: string[] = [];
  if (s.transport === "stdio") out.push(reachText(s.sandbox, (s.opens?.change ?? []).map(short)));
  if (s.wag) out.push("Each agent signs in with its own short-lived ID, so the service sees which agent is calling.");
  out.push(s.sideEffect === "none" || s.sideEffect === "local"
    ? "The agent may use its tools without asking you, because of what you chose for them."
    : "The agent asks you before it uses a tool, unless you allow that tool for longer.");
  return out;
}

export interface McpDraft {
  name: string; transport: "stdio" | "http"; command: string; args: string; cwd: string; url: string; env: string; headers: string; sideEffect: McpEffect | "";
  /** Agent IDs (Labs): sign each agent in with its own grant at this token address, for this audience. */
  wag: boolean; wagTokenUrl: string; wagAudience: string; wagScope: string;
  /** Only agents working in these workspaces get an ID (empty: any workspace). */
  wagWorkspaces: string[];
  /** Keep a program to its own folder and the places its command names. */
  sandbox: boolean;
}
export const emptyMcpDraft = (): McpDraft => ({ name: "", transport: "stdio", command: "", args: "", cwd: "", url: "", env: "", headers: "", sideEffect: "", wag: false, wagTokenUrl: "", wagAudience: "", wagScope: "", wagWorkspaces: [], sandbox: false });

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

/** Stands in a field for a stored value Mini does not show. Left as it is, the stored one is kept. */
export const KEPT_VALUE = "(kept)";
const PLAIN_SECRET = /(key|token|secret|password|auth)/i;
/** Values the host moves to the Vault by itself when it saves (`mcp_setup.rs`), so they may be typed as they are. */
const movesToVault = (v: string): boolean => { const k = v.replace(/^(?:bearer|basic|token)\s+/i, ""); return k.length >= 24 || (k.length >= 8 && !/[\\/]/.test(k)); };
/** The two spellings the host can resolve (mcp_client.rs): a whole value `vault:<item id>`, or `${vault:<item id>}` inside one. */
const VAULT_REF = /^vault:[^\s<>${}]+$/;
const VAULT_INLINE = /\$\{vault:[^\s<>${}]+\}/;
export const isVaultRef = (v: string): boolean => VAULT_REF.test(v) || VAULT_INLINE.test(v);
const needsVault = (name: string, v: string): boolean => PLAIN_SECRET.test(name) && !!v && v !== KEPT_VALUE && !isVaultRef(v) && (v.includes("vault:") || !movesToVault(v));
const secretProblem = (name: string, value: string): string =>
  value.includes("vault:")
    ? `${name} names no real Vault item. Pick your token from the list, or write vault: and the item's id.`
    : `${name} looks like a secret. Save it in the Vault and write vault:<item id> instead.`;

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
  if (!e.env) { const k = Object.entries(env.value).find(([n, v]) => needsVault(n, v)); if (k) e.env = secretProblem(k[0], k[1]); }
  if (!e.headers) { const k = Object.entries(hd.value).find(([n, v]) => needsVault(n, v)); if (k) e.headers = secretProblem(k[0], k[1]); }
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
  // The host keeps the stored value where it reads null.
  const kept = (o: Record<string, string>): Record<string, string | null> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === KEPT_VALUE ? null : v]));
  if (d.transport === "stdio") {
    b.command = d.command.trim();
    const args = splitArgs(d.args); if (args.length) b.args = args;
    if (d.cwd.trim()) b.cwd = d.cwd.trim();
    const env = parsePairs(d.env, "variable").value; if (Object.keys(env).length) b.env = kept(env);
    if (d.sandbox) b.sandbox = true;
  } else {
    b.url = d.url.trim();
    const h = parsePairs(d.headers, "header").value; if (Object.keys(h).length) b.headers = kept(h);
    if (d.wag) b.wag = { tokenUrl: d.wagTokenUrl.trim(), audience: d.wagAudience.trim(), ...(d.wagScope.trim() ? { scope: d.wagScope.trim() } : {}), ...(d.wagWorkspaces.length ? { workspaces: d.wagWorkspaces } : {}) };
  }
  if (d.sideEffect) b.sideEffect = d.sideEffect;
  return b;
}

export function draftOfServer(s: McpServer): McpDraft {
  const pairs = (o: Record<string, string | null>, sep: string) => Object.entries(o).map(([k, v]) => `${k}${sep}${v ?? KEPT_VALUE}`).join("\n");
  return {
    name: s.name, transport: s.transport, command: s.command ?? "", args: (s.args ?? []).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" "), cwd: s.cwd ?? "", url: s.url ?? "",
    env: pairs(s.env ?? {}, "="), headers: pairs(s.headers ?? {}, ": "), sideEffect: s.sideEffect ?? "",
    wag: !!s.wag, wagTokenUrl: s.wag?.tokenUrl ?? "", wagAudience: s.wag?.audience ?? "", wagScope: s.wag?.scope ?? "", wagWorkspaces: s.wag?.workspaces ?? [],
    sandbox: s.sandbox === true,
  };
}

export type McpPresetId = "slack" | "figma";
export interface McpPreset {
  id: McpPresetId;
  /** "Slack", "Figma". */
  name: string;
  /** One line on what the agent gets, and its honest limit. */
  blurb: string;
  /** Three to four plain steps, shown above the token picker. */
  steps: string[];
  command: string;
  args: string[];
  /** The environment name the server reads its token from. */
  tokenEnv: string;
  /** "Slack token", "Figma token". */
  tokenLabel: string;
  sideEffect: McpEffect;
}

/**
 * Starting points for third-party servers (Settings > Tools for the agent > Add server). Each pins an exact version so a later
 * release cannot change what runs after the person has said yes (consent is per command and arguments). Checked on npm on
 * 2026-12-17: figma-developer-mcp 0.13.2 (`--stdio`, `FIGMA_API_KEY`) and slack-mcp-server 1.3.0 (`--transport stdio`,
 * `SLACK_MCP_XOXP_TOKEN`). Both run through npx, so the person needs Node.js on this computer.
 */
export const MCP_PRESETS: readonly McpPreset[] = [
  {
    id: "slack", name: "Slack", tokenEnv: "SLACK_MCP_XOXP_TOKEN", tokenLabel: "Slack token", sideEffect: "external",
    blurb: "Lets the agent read your Slack channels and messages. It cannot post unless you turn that on yourself.",
    steps: [
      "Create a Slack app for your workspace and copy its user token.",
      "Save that token in the Vault.",
      "Pick it below.",
      "Needs Node.js on this computer. The first start downloads the server from the npm registry, and it then runs with your token.",
    ],
    command: "npx", args: ["-y", "slack-mcp-server@1.3.0", "--transport", "stdio"],
  },
  {
    id: "figma", name: "Figma", tokenEnv: "FIGMA_API_KEY", tokenLabel: "Figma token", sideEffect: "external",
    blurb: "Lets the agent read a Figma file or frame when you give it the link. It does not search or change your designs.",
    steps: [
      "In Figma, open your account settings and create a personal access token that can read files.",
      "Save that token in the Vault.",
      "Pick it below.",
      "Needs Node.js on this computer. The first start downloads the server from the npm registry, and it then runs with your token.",
    ],
    command: "npx", args: ["-y", "figma-developer-mcp@0.13.2", "--stdio"],
  },
];

/** A name for a preset's server that no other server has: `slack`, then `slack-2`, `slack-3`, all within 32 characters. */
export function uniquePresetName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base.slice(0, 32 - String(n).length - 1)}-${n}`;
    if (!taken.includes(name)) return name;
  }
}

/**
 * The draft a preset starts from. The token is only ever a Vault reference, never a value: with no item picked yet the
 * variable is named and left empty, and `presetProblems` stops the save.
 */
export function presetDraft(p: McpPreset, tokenItemId: string, taken: readonly string[]): McpDraft {
  return {
    ...emptyMcpDraft(), name: uniquePresetName(p.id, taken), transport: "stdio", command: p.command,
    args: p.args.join(" "), sideEffect: p.sideEffect,
    env: envWithToken(p, "", tokenItemId),
  };
}

/** `env` with the preset's token line set to the picked Vault item (or emptied), every other line kept as the person wrote it. */
export function envWithToken(p: McpPreset, env: string, tokenItemId: string): string {
  const line = `${p.tokenEnv}=${tokenItemId ? `vault:${tokenItemId}` : ""}`;
  const lines = env.split("\n").filter((l) => l.trim() !== "");
  const at = lines.findIndex((l) => l.trim().startsWith(`${p.tokenEnv}=`));
  if (at >= 0) lines[at] = line; else lines.unshift(line);
  return lines.join("\n");
}

/** What a preset still needs before it can be saved. Not part of `validateMcp`, so editing a saved server is unaffected. */
export function presetProblems(p: McpPreset, d: McpDraft): Record<string, string> {
  const line = d.env.split("\n").map((l) => l.trim()).find((l) => l.startsWith(`${p.tokenEnv}=`));
  const value = line ? line.slice(p.tokenEnv.length + 1).trim() : "";
  return value ? {} : { token: `Pick the ${p.tokenLabel} from your Vault.` };
}

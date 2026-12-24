// "Add tools": what a person copies from a service's page, read into a source's settings. It may be a web address, a command
// line, the command another assistant is set up with (`claude mcp add …`), or the block of settings every service's page
// shows (`{"mcpServers": {…}}`). Pure: nothing is run, fetched or saved here.
import { emptyMcpDraft, splitArgs, type McpDraft } from "./mcpServersModel";

/** A key the source needs: typed once, sent to the host, which keeps it in the Vault. */
export interface McpKey { name: string; where: "env" | "header"; label: string; optional?: boolean }
export type PasteResult = { ok: true; draft: McpDraft; keys: McpKey[] } | { ok: false; problem: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const quote = (a: string): string => (/\s/.test(a) || a === "" ? `"${a}"` : a);

/** A value that stands for one the person has to fill in: `<your key>`, `YOUR_API_KEY`, `${input:key}`, `xxx`. */
export const isBlank = (v: string): boolean => !v.trim() || /^<.*>$|^\[.*\]$|^\$\{(?!vault:)[^}]*\}$|^\$[A-Z_]+$|\byour[-_ ]|\bxxx+|^\*+$|^\.{3}$|^…$|\b(?:insert|replace|changeme|paste)\b/i.test(v.trim());

/** "LINEAR_API_KEY" as a label: "Linear API key". */
export function keyLabel(name: string): string {
  if (/^authorization$/i.test(name)) return "Key or token";
  const words = name.split(/[_-]+/).filter(Boolean).map((w) => w.toLowerCase());
  const s = words.map((w) => (/^(?:api|id|url|pat)$/.test(w) ? w.toUpperCase() : w)).join(" ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A short name for a source, from its address or its command, that no other one has. */
export function sourceName(d: Pick<McpDraft, "transport" | "url" | "command" | "args">, taken: readonly string[], said = ""): string {
  let base = said;
  if (!base && d.transport === "http") {
    try {
      const host = new URL(d.url).hostname;
      const parts = host.split(".").filter((p) => !/^(?:www|mcp|api|app|tools?|server)$/i.test(p));
      base = /^[\d.:[\]]+$|^localhost$/.test(host) ? "local" : (parts.length > 1 ? parts[parts.length - 2] : parts[0]) ?? host;
    } catch { /* no address yet */ }
  } else if (!base) {
    // The package or script it runs: the first word that is not a switch, without "mcp", "server" and its version.
    const words = [d.command, ...splitArgs(d.args)];
    const runner = /(?:^|[\\/])(?:npx|bunx|uvx|uv|pipx|pnpm|yarn|node|deno|bun|python3?|ruby|docker|sh|bash)(?:\.\w+)?$/i;
    const main = words.find((w) => w && !w.startsWith("-") && !runner.test(w) && !/^(?:run|dlx|exec|tool|x)$/.test(w)) ?? d.command;
    const last = main.replace(/@[^@/]*$/, (v) => (main.startsWith("@") && v === main ? v : "")).split(/[\\/]/).filter(Boolean);
    // `@acme/mcp` and `dist/index.js` say more one step up.
    const bare = (w: string) => w.replace(/\.(?:[cm]?[jt]s|py|rb|jar|exe)$/i, "").replace(/(?:^|[-_])(?:mcp|server|modelcontextprotocol)(?=$|[-_])/gi, "").replace(/^[-_@]+|[-_]+$/g, "");
    base = [...last].reverse().map(bare).find((w) => w && !/^(?:index|main|dist|build|src|bin|cli)$/i.test(w)) ?? "";
  }
  base = base.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").slice(0, 32) || "tools";
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base.slice(0, 32 - String(n).length - 1)}-${n}`;
    if (!taken.includes(name)) return name;
  }
}

/** Pairs into lines, with the ones the person has to fill in taken out as keys. */
function pairs(v: unknown, where: McpKey["where"]): { lines: string; keys: McpKey[] } {
  const lines: string[] = [], keys: McpKey[] = [];
  for (const [name, raw] of Object.entries(isObj(v) ? v : {})) {
    const value = typeof raw === "number" || typeof raw === "boolean" ? String(raw) : text(raw);
    // `Bearer <token>`: the word stays with the host, which puts it back.
    if (isBlank(value.replace(/^(?:bearer|basic|token)\s+/i, "")) || /^(?:bearer|basic|token)$/i.test(value)) keys.push({ name, where, label: keyLabel(name) });
    else lines.push(where === "header" ? `${name}: ${value}` : `${name}=${value}`);
  }
  return { lines: lines.join("\n"), keys };
}

function fromEntry(e: Obj, said: string, taken: readonly string[], sandbox: boolean): PasteResult {
  const url = text(e.url) || text(e.serverUrl) || text(e.httpUrl);
  const d: McpDraft = emptyMcpDraft();
  let keys: McpKey[];
  if (url) {
    const h = pairs(e.headers ?? e.http_headers, "header");
    Object.assign(d, { transport: "http", url, headers: h.lines });
    // A web address often needs a key its page does not show in the block, so the field is there and may stay empty.
    keys = h.keys.length || h.lines ? h.keys : [{ name: "Authorization", where: "header", label: "Key or token", optional: true }];
  } else {
    const list = Array.isArray(e.command) ? e.command : [e.command, ...(Array.isArray(e.args) ? e.args : [])];
    const [command = "", ...args] = list.filter((a): a is string => typeof a === "string");
    if (!command.trim()) return { ok: false, problem: "This names no address and no command. Copy the whole block." };
    const env = pairs(e.env ?? e.environment, "env");
    Object.assign(d, { transport: "stdio", command: command.trim(), args: args.map(quote).join(" "), cwd: text(e.cwd), env: env.lines, sandbox });
    keys = env.keys;
  }
  d.name = sourceName(d, taken, said);
  return { ok: true, draft: d, keys };
}

function json(t: string): unknown {
  // A block copied out of the middle of a file, with the comma it had there.
  const tidy = t.replace(/,\s*$/, "").replace(/,(\s*[}\]])/g, "$1");
  for (const s of [t, tidy, `{${tidy}}`]) {
    try { return JSON.parse(s); } catch { /* the next way */ }
  }
  return undefined;
}

function fromJson(v: unknown, taken: readonly string[], sandbox: boolean): PasteResult {
  if (!isObj(v)) return { ok: false, problem: "This looks like settings, but a part is missing. Copy the whole block." };
  if ("command" in v || "url" in v || "serverUrl" in v || "httpUrl" in v) return fromEntry(v, text(v.name), taken, sandbox);
  const holder = ["mcpServers", "servers", "context_servers", "mcp"].map((k) => v[k]).find(isObj) ?? v;
  const inner = isObj(holder.servers) ? holder.servers : holder;
  const all = Object.entries(inner).filter((x): x is [string, Obj] => isObj(x[1]));
  if (all.length > 1) return { ok: false, problem: `This holds ${all.length} (${all.map(([n]) => n).slice(0, 3).join(", ")}${all.length > 3 ? "…" : ""}). Paste one at a time.` };
  const one = all[0];
  return one ? fromEntry(one[1], one[0], taken, sandbox) : { ok: false, problem: "This names no address and no command. Copy the whole block." };
}

/** `claude mcp add [--transport http] [--env K=V] [--header "K: V"] name [--] command args…`, and the same from others. */
function fromAddCommand(words: string[], taken: readonly string[], sandbox: boolean): PasteResult {
  const env: Record<string, string> = {}, headers: Record<string, string> = {}, rest: string[] = [];
  let i = 0;
  for (; i < words.length; i++) {
    const w = words[i] ?? "";
    const [flag = w, glued] = w.startsWith("--") && w.includes("=") ? [w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)] : [w, undefined];
    const next = () => glued ?? words[++i] ?? "";
    if (w === "--") { rest.push(...words.slice(i + 1)); break; }
    if (/^(?:-e|--env)$/.test(flag)) { const p = next(); const at = p.indexOf("="); if (at > 0) env[p.slice(0, at)] = p.slice(at + 1); }
    else if (/^(?:-H|--header)$/.test(flag)) { const p = next(); const at = p.indexOf(":"); if (at > 0) headers[p.slice(0, at).trim()] = p.slice(at + 1).trim(); }
    else if (/^(?:-t|--transport|-s|--scope|--url)$/.test(flag)) { const v = next(); if (flag === "--url") rest.push(v); }
    // After the name and the command, everything is the command's own.
    else if (rest.length >= 2 && !/^https?:/.test(rest[1] ?? "")) { rest.push(...words.slice(i)); break; }
    else if (!w.startsWith("-")) rest.push(w);
  }
  const [name = "", first = "", ...args] = rest;
  if (!first) return { ok: false, problem: "This names no address and no command. Copy the whole line." };
  return fromEntry(/^https?:\/\//i.test(first) ? { url: first, headers } : { command: first, args, env }, name, taken, sandbox);
}

/** Read what was pasted. `sandbox`: whether a program is to be kept to its own folder. */
export function readPaste(input: string, taken: readonly string[], sandbox: boolean): PasteResult {
  const t = input.replace(/^```\w*\n?|```$/g, "").trim();
  if (!t) return { ok: false, problem: "Paste an address or a command." };
  if (/^[[{"]/.test(t)) return fromJson(json(t), taken, sandbox);
  if (/^https?:\/\//i.test(t)) {
    if (/\s/.test(t)) return { ok: false, problem: "Paste the address alone, with nothing after it." };
    try { new URL(t); } catch { return { ok: false, problem: "This address is not complete." }; }
    return fromEntry({ url: t }, "", taken, sandbox);
  }
  // One word each: `KEY=<your token>` and `KEY="two words"`, as pages write them.
  const line = t.replace(/^\$\s+/, "").replace(/\\\r?\n/g, " ").replace(/<[^<>\n]{1,60}>/g, (v) => v.replace(/\s+/g, "-")).replace(/(^|\s)([A-Za-z_]\w*)=(["'])([^"']*)\3/g, '$1"$2=$4"');
  const words = splitArgs(line);
  const add = words.findIndex((w, i) => w === "add" && words[i - 1] === "mcp");
  if (add > 0) return fromAddCommand(words.slice(add + 1), taken, sandbox);
  // A bare host, as people write them.
  if (words.length === 1 && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/\S*)?$/i.test(t) && !/\.(?:js|mjs|cjs|ts|py|rb|sh|exe)$/i.test(t)) return fromEntry({ url: `https://${t}` }, "", taken, sandbox);
  if (words.some((w) => /^(?:&&|\|\|?|;|>|<)$/.test(w)) || /^(?:cd|export|sudo)$/.test(words[0] ?? "")) return { ok: false, problem: "Paste one command, without anything that joins it to another." };
  const env: Record<string, string> = {};
  while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) { const w = words.shift() ?? ""; env[w.slice(0, w.indexOf("="))] = w.slice(w.indexOf("=") + 1); }
  return fromEntry({ command: words[0] ?? "", args: words.slice(1), env }, "", taken, sandbox);
}

/** The draft with the typed keys in it. The host moves each one to the Vault and keeps only a reference. */
export function withKeys(d: McpDraft, keys: readonly McpKey[], typed: Readonly<Record<string, string>>): McpDraft {
  const out = { ...d };
  for (const k of keys) {
    const v = (typed[k.name] ?? "").trim();
    if (!v) continue;
    if (k.where === "env") out.env = [out.env, `${k.name}=${v}`].filter(Boolean).join("\n");
    else out.headers = [out.headers, `${k.name}: ${/^authorization$/i.test(k.name) && !/^(?:bearer|basic|token)\s/i.test(v) ? `Bearer ${v}` : v}`].filter(Boolean).join("\n");
  }
  return out;
}

/** The keys still to be typed, by name. */
export const missingKeys = (keys: readonly McpKey[], typed: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(keys.filter((k) => !k.optional && !(typed[k.name] ?? "").trim()).map((k) => [k.name, `Type the ${k.label.charAt(0).toLowerCase()}${k.label.slice(1)}. Its page says where to get it.`]));

/** What to look at twice in a command before it runs, in words. */
export function commandWarnings(command: string, args: readonly string[]): string[] {
  const all = [command, ...args].join(" ");
  const out: string[] = [];
  if (/(?:^|[\\/\s])(?:sudo|doas|runas)\b/i.test(all)) out.push("It asks for control of the whole computer (sudo).");
  if (/(?:^|[\\/])(?:sh|bash|zsh|cmd|powershell|pwsh)(?:\.exe)?$/i.test(command) && args.some((a) => /^(?:-\w*c\w*|\/c|-enc\w*|-command)$/i.test(a))) out.push("It runs a line of shell commands, which can do anything.");
  if (/\b(?:curl|wget|iwr|Invoke-WebRequest)\b/i.test(all)) out.push("It downloads something and may run it.");
  if (/\brm\s+-\w*[rf]|\bdel\s+\/|\bbase64\b/i.test(all)) out.push("It deletes files or hides what it does.");
  return out;
}

/** A web address that anybody between here and there can read along on. */
export function openAddress(url: string | undefined): boolean {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "http:" && !/^(?:localhost|127(?:\.\d+){3}|\[::1\])$/.test(u.hostname);
  } catch { return false; }
}

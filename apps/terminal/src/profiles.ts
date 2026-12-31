// Profiles (what a new terminal runs, where, and in which colours) and snippets (saved commands). Pure: validation and
// expansion only. Both live in storage.kv; nothing secret belongs in them, and env values are never logged.
import type { AgentPattern } from "./agents";
import { isThemeId } from "./themes/registry";

export interface Profile {
  id: string;
  name: string;
  /** Program to run: an absolute path or a bare name looked up on PATH; empty = the login shell. */
  shell: string;
  args: string[];
  /** Folder to start in; empty = the workspace folder. `~` means home. */
  cwd: string;
  env: Record<string, string>;
  /** Theme for terminals of this profile, one of Mini's or the person's own; "" = the app setting. */
  scheme: string;
}

export const DEFAULT_PROFILE: Profile = { id: "default", name: "Default shell", shell: "", args: [], cwd: "", env: {}, scheme: "" };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export function readProfile(raw: unknown): Profile | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = str(o.id, 64).trim();
  const name = str(o.name, 60).trim();
  if (!id || !name) return null;
  const env: Record<string, string> = {};
  if (o.env && typeof o.env === "object") {
    for (const [k, v] of Object.entries(o.env as Record<string, unknown>).slice(0, 32)) if (ENV_KEY.test(k) && typeof v === "string") env[k] = v.slice(0, 4096);
  }
  const scheme = isThemeId(o.scheme) ? o.scheme : "";
  return {
    id, name,
    shell: str(o.shell, 512).trim(),
    args: Array.isArray(o.args) ? o.args.filter((a): a is string => typeof a === "string").slice(0, 32).map((a) => a.slice(0, 1024)) : [],
    cwd: str(o.cwd, 1024).trim(),
    env, scheme,
  };
}

/** Stored profiles, deduplicated by id; the default profile is always first. */
export function readProfiles(raw: unknown): Profile[] {
  const out: Profile[] = [DEFAULT_PROFILE];
  if (!Array.isArray(raw)) return out;
  // Far more than anyone makes. One left out here would be gone with the next save.
  for (const r of raw.slice(0, 500)) {
    const p = readProfile(r);
    if (p && !out.some((x) => x.id === p.id)) out.push(p);
  }
  return out;
}

/** Options every SSH profile carries: a dead link is noticed in under a minute instead of hanging. */
const SSH_ALIVE = ["-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "ConnectTimeout=10"];
/** Tabs to one host share a single connection (the first signs in, the rest open instantly). The socket lives in ~/.ssh, which OpenSSH keeps private, under a hashed name so the path stays short. It needs that folder to exist; without it ssh warns and each tab connects on its own. Windows OpenSSH has no connection sharing, so Windows profiles leave these out. */
const SSH_SHARE = ["-o", "ControlMaster=auto", "-o", "ControlPath=~/.ssh/mini-%C", "-o", "ControlPersist=10m"];
/** Where a person can reach: `host` or `user@host`, a name from their ssh config included. A leading dash or a space would turn it into an ssh option, so neither is allowed. */
const SSH_HOST = /^[A-Za-z0-9_][A-Za-z0-9._@:%[\]-]{0,252}$/;
export const isSshHost = (host: string) => SSH_HOST.test(host);
/** The ssh command line for one host. Interactive on purpose: passwords, passphrases and the first-time host-key question all show in the terminal. */
export function sshArgs(host: string, os?: string): string[] {
  return [...(os === "win" ? [] : SSH_SHARE), ...SSH_ALIVE, "--", host];
}
/** The host a profile connects to, when it was made as an SSH profile; null for anything else. */
export function sshHost(p: Pick<Profile, "shell" | "args">): string | null {
  if (p.shell !== "ssh" || p.args.length < 2) return null;
  const host = p.args.at(-1);
  if (host === undefined) return null;
  // Made on this machine's platform or another one (a profile can be synced): both option sets are ours.
  const ours = [sshArgs(host), sshArgs(host, "win")].some((expected) => expected.length === p.args.length && expected.every((a, i) => a === p.args[i]));
  return isSshHost(host) && ours ? host : null;
}

/**
 * Split a typed argument line (`-l -c "npm run dev"`) into arguments. Quotes may start inside one (`--rcfile="/my files/rc"`), as in a
 * shell. In double quotes a backslash only stands for a quote or a backslash after it, so `"C:\Program Files"` stays what it is.
 */
export function splitArgs(line: string): string[] {
  const words = line.match(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|\S)+/g) ?? [];
  return words.map((w) => w.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g, (_, two?: string, one?: string) => (two !== undefined ? two.replace(/\\(["\\])/g, "$1") : one ?? "")));
}

/**
 * What `mini.pty.spawn` gets for a profile. `cwd` from the caller (a link, a worktree) wins over the profile's.
 * `shellIntegration` is always said out loud when the caller knows it (so "off" reaches the host too); the person's own
 * agent commands go along only when there are some.
 */
export function spawnArgs(p: Profile, extra: { cwd?: string; cols: number; rows: number; name?: string; shellIntegration?: boolean; agentPatterns?: readonly AgentPattern[] }) {
  const cwd = extra.cwd || p.cwd;
  return {
    cols: extra.cols, rows: extra.rows,
    ...(p.shell ? { shell: p.shell, ...(p.args.length ? { args: p.args } : {}) } : {}),
    ...(cwd ? { cwd } : {}),
    ...(Object.keys(p.env).length ? { env: p.env } : {}),
    ...(extra.name ? { name: extra.name } : p.id !== DEFAULT_PROFILE.id ? { name: p.name } : {}),
    ...(typeof extra.shellIntegration === "boolean" ? { shellIntegration: extra.shellIntegration } : {}),
    ...(extra.agentPatterns?.length ? { agentPatterns: extra.agentPatterns.map((x) => ({ pattern: x.pattern, agent: x.agent })) } : {}),
  };
}

// ------------------------------------------------------------------ snippets

/** What a snippet's text and the list of them are cut to when they are read back. */
export const SNIPPET_MAX_CHARS = 8192;
export const SNIPPETS_MAX = 200;

export interface Snippet {
  id: string;
  name: string;
  /** The text typed into the shell. `{{name}}` placeholders are asked for before it runs. */
  text: string;
  /** Press Enter after typing it. */
  run: boolean;
}

export function readSnippets(raw: unknown): Snippet[] {
  if (!Array.isArray(raw)) return [];
  const out: Snippet[] = [];
  for (const r of raw.slice(0, SNIPPETS_MAX)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const id = str(o.id, 64), name = str(o.name, 80).trim(), text = str(o.text, SNIPPET_MAX_CHARS);
    if (!id || !name || !text.trim() || out.some((s) => s.id === id)) continue;
    out.push({ id, name, text, run: o.run === true });
  }
  return out;
}

/** A part of a snippet to fill in: `{{name}}`. */
export const PLACE = /\{\{\s*([A-Za-z_][\w-]{0,31})\s*\}\}/g;

/** Placeholder names in a snippet, in order of first use. */
export function placeholders(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACE)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** What was filled in for `name`, never something the object has by itself ("constructor"). */
const filled = (values: Record<string, string>, name: string): string => (Object.hasOwn(values, name) ? values[name] ?? "" : "");

/** Fill the placeholders. Values are inserted as typed: the person sees the whole line before it runs. */
export function expandSnippet(text: string, values: Record<string, string>): string {
  return text.replace(PLACE, (_, k: string) => filled(values, k));
}

/** The filled-in text in pieces, for the preview: a part still empty comes back as its name, marked `empty`. */
export function snippetParts(text: string, values: Record<string, string>): { text: string; empty: boolean }[] {
  const out: { text: string; empty: boolean }[] = [];
  let at = 0;
  for (const m of text.matchAll(PLACE)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), empty: false });
    const name = m[1] ?? "";
    const value = filled(values, name);
    out.push(value ? { text: value, empty: false } : { text: name, empty: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), empty: false });
  return out;
}

/**
 * What is written to the shell for a snippet: multi-line snippets keep their lines; `run` adds the final Enter.
 * `pastes`: the shell takes a paste as text (bracketed paste). A line with a tab goes in as one then: typed, the tab would ask the
 * shell to complete, which adds words nobody wrote or stops to ask "Display all 1560 possibilities?" and eats what follows.
 */
export function snippetInput(text: string, run: boolean, pastes = false): string {
  const body = text.replace(/\r?\n/g, "\r").replace(/\r+$/, "").split("\r").map((l) => (pastes && l.includes("\t") ? `\x1b[200~${l}\x1b[201~` : l)).join("\r");
  return run ? body + "\r" : body;
}

export function searchSnippets<T extends Pick<Snippet, "name" | "text">>(list: readonly T[], q: string): T[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((s) => { const x = `${s.name}\n${s.text}`.toLowerCase(); return terms.every((t) => x.includes(t)); });
}

/** Moving about and looking: typed again faster than it is found in a list. */
const LOOKING = /^(?:cd|ls|ll|la|cat|less|head|tail|echo|man|open|clear|exit|which|pwd|rm|mv|cp|mkdir|touch|history|vim?|nano|code)\b/;
/** Long enough to be worth keeping, and not one of those. */
const SAVE_FROM = 12;
/** Up to `max` commands from the history (newest first) that would be worth a snippet and are not one yet. */
export function worthSaving(history: readonly string[], snippets: readonly Snippet[], max = 4): string[] {
  const kept = new Set(snippets.flatMap((s) => s.text.split("\n").map((l) => l.trim())));
  return history.filter((c) => c.length >= SAVE_FROM && c.includes(" ") && !LOOKING.test(c) && !kept.has(c)).slice(0, max);
}

// ------------------------------------------------------------------ export

/** A file name for an exported transcript: `terminal-zsh-mini-2026-11-16-1530.txt`. */
export function exportName(title: string, at: Date): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "session";
  const p = (n: number) => String(n).padStart(2, "0");
  return `terminal-${slug}-${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}.txt`;
}

/** The transcript: a short header, then the text. Trailing spaces on lines are dropped. */
export function exportText(title: string, cwd: string, text: string, at: Date): string {
  const body = text.split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").replace(/\n+$/, "");
  return `# ${title}\n# ${cwd || "(unknown folder)"} · exported ${at.toISOString()}\n\n${body}\n`;
}

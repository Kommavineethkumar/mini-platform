// Switch branches from the Editor (Labs, `labsBranches`): what git says of the branches and of what was put aside, in the order
// and the words the menu shows, and a branch's name out of plain words. Pure.
import type { GitBranch, GitStash } from "@mini/types";
import { fuzzy } from "../fuzzy";

export interface BranchRow {
  /** What the person calls it, and what it is called here. */
  name: string;
  /** What git is given: `origin/fix` for a branch that is only on the server. */
  ref: string;
  place: "open" | "here" | "server";
  /** Which server, when there are several. */
  server?: string;
  subject: string;
  /** When its last commit was made, in ms. */
  at: number;
  /** Known only where git was asked for it. */
  send?: number;
  get?: number;
  /** It never was on the server, though this repository has one. */
  onlyHere?: boolean;
  /** Its branch on the server was deleted. */
  gone?: boolean;
  merged?: boolean;
}

const serverOf = (ref: string): string => ref.slice(0, Math.max(0, ref.indexOf("/")));
const nameOn = (ref: string): string => ref.slice(ref.indexOf("/") + 1);

/** The open branch first, then the ones used here lately, the other ones here by their last commit, and those only on the server. */
export function rowsOf(branches: readonly GitBranch[], recent: readonly string[] = []): BranchRow[] {
  const here = branches.filter((b) => !b.remote), there = branches.filter((b) => b.remote);
  const servers = new Set(there.map((b) => serverOf(b.name))), taken = new Set(here.flatMap((b) => [b.name, ...(b.upstream ? [`\0${b.upstream}`] : [])]));
  const rank = (name: string) => { const i = recent.indexOf(name); return i < 0 ? recent.length : i; };
  const mine = here.map((b): BranchRow => ({
    name: b.name, ref: b.name, place: b.current ? "open" : "here", subject: b.subject, at: b.at,
    ...(b.ahead === undefined ? {} : { send: b.ahead, get: b.behind ?? 0 }),
    ...(b.upstream ? {} : servers.size ? { onlyHere: true } : {}), ...(b.gone ? { gone: true } : {}), ...(b.merged ? { merged: true } : {}),
  })).sort((a, b) => Number(b.place === "open") - Number(a.place === "open") || rank(a.name) - rank(b.name) || b.at - a.at || (a.name < b.name ? -1 : 1));
  const seen = new Set<string>(), server: BranchRow[] = [];
  for (const b of [...there].sort((a, c) => Number(serverOf(c.name) === "origin") - Number(serverOf(a.name) === "origin") || c.at - a.at)) {
    const name = nameOn(b.name);
    if (taken.has(name) || taken.has(`\0${b.name}`) || seen.has(name)) continue;
    seen.add(name);
    server.push({ name, ref: b.name, place: "server", subject: b.subject, at: b.at, ...(servers.size > 1 ? { server: serverOf(b.name) } : {}) });
  }
  return [...mine, ...server.sort((a, b) => b.at - a.at)];
}

/** Rows whose name, or last commit's words, match what was typed; the best names first. */
export function findRows(rows: readonly BranchRow[], typed: string): BranchRow[] {
  const q = typed.trim();
  if (!q) return [...rows];
  const slug = branchName(q), low = q.toLowerCase();
  const score = (r: BranchRow): number => {
    const best = Math.max(...[q, slug].map((x) => (x ? fuzzy(x, r.name)?.score ?? Number.NEGATIVE_INFINITY : Number.NEGATIVE_INFINITY)));
    return r.name.toLowerCase() === low || r.name === slug ? 1e6 : best > Number.NEGATIVE_INFINITY ? best + 100 : r.subject.toLowerCase().includes(low) ? 0 : Number.NEGATIVE_INFINITY;
  };
  return rows.map((r, i) => ({ r, i, n: score(r) })).filter((x) => x.n > Number.NEGATIVE_INFINITY).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.r);
}

/** Rows drawn at once; a repository can have thousands. */
export const MOST_ROWS = 60;
export interface Group { title: string; rows: BranchRow[] }
export function groupsOf(rows: readonly BranchRow[]): Group[] {
  const groups = [{ title: "On this computer", rows: rows.filter((r) => r.place !== "server") }, { title: "Only on the server", rows: rows.filter((r) => r.place === "server") }];
  return groups.filter((g) => g.rows.length > 0);
}

// ------------------------------------------------------------------ names

/** What the host (crates/mini-caps/src/git.rs `valid_branch`) and git take as a branch's name. */
export function validBranch(name: string): boolean {
  return !!name && new TextEncoder().encode(name).length <= 200 && !/^[-/]|[/.]$|\.lock$|\.\.|\/\/|@\{/.test(name) && name !== "@" && name !== "HEAD"
    && !name.split("/").some((p) => p.startsWith(".")) && /^[\p{Alphabetic}\p{N}._\-/#+@=,%]+$/u.test(name);
}

/** "Fix the rota, again!" → `fix-the-rota-again`. A name git takes as it is stays as it is. Empty when nothing usable was typed. */
export function branchName(typed: string): string {
  const t = typed.normalize("NFC").trim();
  if (validBranch(t)) return t;
  let name = (/\s/.test(t) ? t.toLowerCase().normalize("NFC") : t)
    .replace(/['’`"“”]/g, "").replace(/[^\p{Alphabetic}\p{N}._\-/#+@=,%]+/gu, "-").replace(/,+(?=-|$)/g, "")
    .replace(/@(?=-|$)/g, "").replace(/\.{2,}/g, ".").replace(/-{2,}/g, "-").replace(/\/{2,}/g, "/")
    .split("/").map((p) => p.replace(/^[-.]+|[-.]+$/g, "")).filter(Boolean).join("/");
  while (new TextEncoder().encode(name).length > 100) name = [...name].slice(0, -1).join("");
  name = name.replace(/[-./]+$/, "").replace(/(?:\.lock)+$/, "");
  return validBranch(name) ? name : "";
}

/** The branches used here lately, the newest first. */
export const MOST_RECENT = 8;
export const withRecent = (recent: readonly string[], name: string): string[] => [name, ...recent.filter((x) => x !== name)].slice(0, MOST_RECENT);
export const readRecent = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && validBranch(x)).slice(0, MOST_RECENT) : []);

// ------------------------------------------------------------------ words

const n = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
export const commits = (count: number): string => n(count, "commit");
export const files = (count: number): string => n(count, "file");

/** "2 to send, 1 to get", or what else sets a branch apart. */
export function rowState(r: BranchRow): string {
  if (r.gone) return "deleted on the server";
  const parts = [r.send ? `${r.send.toLocaleString("en-US")} to send` : "", r.get ? `${r.get.toLocaleString("en-US")} to get` : ""].filter(Boolean);
  return parts.join(", ") || (r.merged ? "merged" : r.onlyHere ? "not on the server" : "");
}

/** "a.ts", "a.ts and b.ts", "a.ts, b.ts and 4 more". */
export function named(paths: readonly string[]): string {
  const names = paths.map((p) => p.slice(p.lastIndexOf("/") + 1)), [a = "a file", b = ""] = names;
  return names.length < 2 ? a : names.length === 2 ? `${a} and ${b}` : `${a}, ${b} and ${names.length - 2} more`;
}

// ------------------------------------------------------------------ changes put aside

/** The words an entry is kept under, for one made on the way to something else: that is how it is known when the way leads back. */
export const ASIDE_BEFORE = "Before ";
export const asideTitle = (s: Pick<GitStash, "message" | "branch">): string => s.message || (s.branch ? `Changes on ${s.branch}` : "Changes on no branch");

/** Changes put aside on the way out of `branch`: worth offering once it is open again. */
export const waitingFor = (list: readonly GitStash[], branch: string | null, put: ReadonlySet<string> = new Set()): GitStash | undefined =>
  (branch ? list.find((s) => s.branch === branch && !put.has(s.sha) && s.message?.startsWith(ASIDE_BEFORE)) : undefined);

/** Whether `.git/config` names a server at all. */
export const hasRemote = (config: string): boolean => /^\s*\[remote\s+"[^"]+"\s*\]/m.test(config);

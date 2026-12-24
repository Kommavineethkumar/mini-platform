// Compare two points of the history (Labs, `labsHistory`): which two were meant, and the words about them. Plain data in and out.
import type { GitBranch, GitDiffFile } from "@mini/types";

/** From one commit or branch to another, or (null) to the files as they are in the folder now. */
export interface Ends { from: string; to: string | null }

/** "compare", "compare main", "compare main with fix/x", "compare 1a2b3c4..main": what was typed after it, or null when it is something else. */
export function compareIn(typed: string): { from: string; to: string } | null {
  const m = /^\s*compare(?:\s+(.*?))?\s*$/i.exec(typed);
  if (!m) return null;
  const said = (m[1] ?? "").replace(/^(?:from|with)\s+/i, "").split(/\s*\.{2,3}\s*|\s+(?:(?:with|to|and)\s+)?/i).filter(Boolean);
  return said.length > 2 ? null : { from: said[0] ?? "", to: said[1] ?? "" };
}

/** The branch a few letters mean: its whole name first, then how it begins or what follows a slash, then any part of it. Branches here before a server's. */
export function branchFor(branches: readonly GitBranch[], typed: string): GitBranch | null {
  const q = typed.trim().toLowerCase();
  if (!q) return null;
  const ways: ((n: string) => boolean)[] = [(n) => n === q, (n) => n.startsWith(q), (n) => n.includes(`/${q}`), (n) => n.includes(q)];
  const exact = branches.find((b) => b.name === typed.trim());
  if (exact) return exact;
  for (const is of ways) for (const remote of [false, true]) { const b = branches.find((x) => x.remote === remote && is(x.name.toLowerCase())); if (b) return b; }
  return null;
}

/** What is most often asked for: the main line of work from any other branch, and on it the copy on the server, or else the last commit. */
export function usualFrom(branches: readonly GitBranch[], current: string | null): string {
  const has = (name: string) => branches.some((b) => b.name === name);
  const main = ["main", "master", "trunk", "develop"].find((n) => n !== current && has(n));
  if (main && !["main", "master"].includes(current ?? "")) return main;
  const upstream = branches.find((b) => b.current)?.upstream;
  return upstream && has(upstream) ? upstream : "HEAD";
}

const ID = /^[0-9a-f]{7,64}$/;
/** An end as it is said: a branch by its name, a commit by the start of its id. */
export const endName = (rev: string | null): string => (rev === null ? "Your files now" : rev === "HEAD" ? "Last commit" : ID.test(rev) ? rev.slice(0, 8) : rev);
export const isId = (rev: string): boolean => ID.test(rev);

/** "Compare main with your files now". */
export const compareTitle = ({ from, to }: Ends): string => { const low = (r: string | null) => { const n = endName(r); return r === null || r === "HEAD" ? n.charAt(0).toLowerCase() + n.slice(1) : n; }; return `Compare ${low(from)} with ${low(to)}`; };

const byPath = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export const inPathOrder = <T extends Pick<GitDiffFile, "path">>(files: readonly T[]): T[] => [...files].sort((a, b) => byPath.compare(a.path, b.path));

/** The rows of the list of points to pick from, for what is typed: every branch or commit that has all of its words. */
export const hasWords = (text: string, typed: string): boolean => { const t = text.toLowerCase(); return typed.toLowerCase().split(/\s+/).every((w) => t.includes(w)); };

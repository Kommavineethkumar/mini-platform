// The tree's history (design 6.6): commits, each a list of what changed in which file since the one before. Pure.
//
// A history never outlives the notes it is about. `prune` drops every line of a note that is no longer held, so
// forgetting a note (or a task lapsing, or a chat being deleted) also removes what its commits said. What stays is
// how the notes still held came to read as they do: added, reworded, merged, filed, faded.
import type { TreeEntry } from "./files";

export interface Change {
  itemId: string;
  path: string;
  op: "add" | "edit" | "move" | "remove";
  /** Where it was, when the file changed. */
  from?: string;
  before?: string;
  after?: string;
}

export interface Commit {
  id: string;
  at: number;
  /** Who made the changes: "dream" for a tidy, else the authors of what changed in between ("person, agent"). */
  by: string;
  message: string;
  /** The Dream pass this commit records, so the sheet can offer to take it back. */
  run?: string;
  changes: Change[];
}

export interface History {
  /** The tree as of the last commit: note id to its file and words. */
  head: Record<string, { path: string; text: string }>;
  commits: Commit[];
}

/** Commits one history keeps, and the room all of it may take in storage. */
export const HIST_COMMITS = 150;
export const HIST_BYTES = 250_000;

export const emptyHistory = (): History => ({ head: {}, commits: [] });

/** What differs between the last commit and the tree now, in a stable order. */
export function diffHead(head: History["head"], entries: readonly TreeEntry[]): Change[] {
  const out: Change[] = [];
  const now = new Map(entries.map((e) => [e.id, e]));
  for (const e of entries) {
    const was = head[e.id];
    if (!was) out.push({ itemId: e.id, path: e.path, op: "add", ...(e.text ? { after: e.text } : {}) });
    else if (was.text !== e.text) out.push({ itemId: e.id, path: e.path, op: "edit", ...(was.path !== e.path ? { from: was.path } : {}), before: was.text, after: e.text });
    else if (was.path !== e.path) out.push({ itemId: e.id, path: e.path, op: "move", from: was.path });
  }
  for (const [id, was] of Object.entries(head)) {
    if (!now.has(id)) out.push({ itemId: id, path: was.path, op: "remove", ...(was.text ? { before: was.text } : {}) });
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.itemId < b.itemId ? -1 : 1));
}

/** "2 added, 1 changed, 1 moved, 1 removed". */
export function summarise(changes: readonly Change[]): string {
  const n = (op: Change["op"]) => changes.filter((c) => c.op === op).length;
  const parts = [[n("add"), "added"], [n("edit"), "changed"], [n("move"), "moved"], [n("remove"), "removed"]] as const;
  return parts.filter(([k]) => k > 0).map(([k, w]) => `${k} ${w}`).join(", ") || "nothing changed";
}

/**
 * A commit with some of its changes taken out, or more put in: its message counts the changes it has now, so a
 * commit never says "3 added" over two lines.
 */
export function withChanges(c: Commit, changes: Change[]): Commit {
  const was = summarise(c.changes);
  const now = summarise(changes);
  const message = c.message === was ? now : c.message.endsWith(` (${was})`) ? `${c.message.slice(0, -was.length - 3)} (${now})` : c.message;
  return { ...c, changes, message };
}

/**
 * Records the tree as a commit when it differs from the last one. Returns the commit made, or nothing when the
 * tree is as it was (no empty commits). `hist` is changed in place.
 */
export function commitTree(hist: History, entries: readonly TreeEntry[], meta: { id: string; at: number; by: string; message?: string; run?: string }): Commit | undefined {
  const changes = diffHead(hist.head, entries);
  if (!changes.length) return undefined;
  const commit: Commit = { id: meta.id, at: meta.at, by: meta.by, message: meta.message ? `${meta.message} (${summarise(changes)})` : summarise(changes), ...(meta.run ? { run: meta.run } : {}), changes };
  hist.commits.push(commit);
  hist.head = Object.fromEntries(entries.map((e) => [e.id, { path: e.path, text: e.text }]));
  trimHistory(hist);
  return commit;
}

/**
 * Drops everything said about notes that are no longer held: their lines in the head and in every commit, and any
 * commit left empty. Returns true when something went.
 */
export function prune(hist: History, held: ReadonlySet<string>): boolean {
  let changed = false;
  for (const id of Object.keys(hist.head)) {
    if (held.has(id)) continue;
    delete hist.head[id];
    changed = true;
  }
  const commits: Commit[] = [];
  for (const c of hist.commits) {
    const kept = c.changes.filter((x) => held.has(x.itemId));
    if (kept.length !== c.changes.length) changed = true;
    if (kept.length) commits.push(kept.length === c.changes.length ? c : withChanges(c, kept));
  }
  hist.commits = commits;
  return changed;
}

/** Keeps the newest commits that fit the count and the room given; the oldest go first. */
export function trimHistory(hist: History, bytes = HIST_BYTES): void {
  if (hist.commits.length > HIST_COMMITS) hist.commits = hist.commits.slice(-HIST_COMMITS);
  let size = JSON.stringify(hist).length;
  while (size > bytes && hist.commits.length) {
    size -= JSON.stringify(hist.commits[0]).length + 1;
    hist.commits.shift();
  }
}

/** Whether a stored value is a history at all. One that is not, cut short or from a newer Mini, is left as it is. */
export const isHistory = (raw: unknown): boolean => typeof raw === "object" && raw !== null && Array.isArray((raw as Partial<History>).commits);
/** A stored value read back as a history, or an empty one when it is not one. */
export function readHistory(raw: unknown): History {
  if (!raw || typeof raw !== "object") return emptyHistory();
  const r = raw as Partial<History>;
  const head: History["head"] = {};
  if (r.head && typeof r.head === "object") {
    for (const [id, v] of Object.entries(r.head)) {
      if (v && typeof v.path === "string" && typeof v.text === "string") head[id] = { path: v.path, text: v.text };
    }
  }
  const commits = Array.isArray(r.commits) ? r.commits.filter((c): c is Commit => !!c && typeof c.id === "string" && typeof c.at === "number" && Array.isArray(c.changes)) : [];
  return { head, commits };
}

/** Several stores' commits as one log, newest first. One pass over several stores is one commit, by everyone any of them names. */
export function mergeLogs(hists: readonly History[]): Commit[] {
  const byId = new Map<string, Commit>();
  for (const h of hists) {
    for (const c of h.commits) {
      const seen = byId.get(c.id);
      if (!seen) byId.set(c.id, { ...c, changes: [...c.changes] });
      else byId.set(c.id, { ...withChanges(seen, [...seen.changes, ...c.changes]), at: Math.max(seen.at, c.at), by: [...new Set([...seen.by.split(", "), ...c.by.split(", ")])].sort().join(", ") });
    }
  }
  return [...byId.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
}

/** One commit as text: its header, then each change as lines removed (-) and added (+). */
export function showCommit(c: Commit, day: (t: number) => string): string {
  const lines = [`commit ${c.id}`, `By: ${c.by}`, `Date: ${day(c.at)}`, "", `    ${c.message}`, ""];
  for (const x of c.changes) {
    lines.push(x.op === "move" ? `moved ${x.from} -> ${x.path} ^${x.itemId}` : `${x.op === "add" ? "added to" : x.op === "remove" ? "removed from" : "changed in"} ${x.path} ^${x.itemId}`);
    if (x.op === "edit" && x.from) lines.push(`  (was in ${x.from})`);
    if (x.before) lines.push(`- ${x.before}`);
    if (x.after) lines.push(`+ ${x.after}`);
  }
  return lines.join("\n");
}

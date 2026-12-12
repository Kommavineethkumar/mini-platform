// Knowledge repository in the Portal app: the server's JSON turned into typed values, plus the small pure helpers the page needs.
// The server may omit fields or send values this client does not know, so every norm* takes `unknown` and never throws.
import { fmtTime, plural } from "./util";

export type Share = "client" | "portal";
export type EntryKind = "note" | "link" | "runbook" | "decision" | "handover";
export interface Stamp { commit: string | null; syncedAt: number | null }
export interface EntryHead { path: string; title: string; kind: EntryKind; share: Share; state: "reviewed" | "captured"; pin: "onboarding" | null; url: string | null; author: string; updatedAt: number }
export interface Entry extends EntryHead { text: string; commit: string }
export interface FolderNode { path: string; label: string; scope: { kind: "org" | "workspace" | "project"; id: string | null; name: string | null } | null; canPropose: boolean; canApprove: boolean; fault: boolean }
export interface Tree { connected: boolean; path: string; folders: FolderNode[]; entries: EntryHead[]; stamp: Stamp }
export interface SearchHit extends EntryHead { snippet: string }
export interface RepoStatus {
  available: boolean;
  reason: string | null;
  connected: boolean;
  syncing: boolean;
  repo: { url: string; branch: string; username: string; auth: "token" | "sshKey" | "none"; tokenSet: boolean; tokenHint: string | null; sshKey: string | null } | null;
  indexedCommit: string | null;
  lastSyncAt: number | null;
  lastError: { at: number; message: string } | null;
  unreachableSince: number | null;
  counts: { entries: number; folders: number };
  skipped: { path: string; reason: string }[];
  skippedTotal: number;
  faults: { folder: string; message: string }[];
  unattached: string[];
}

/** Three missed fetches (the server fetches every five minutes). */
export const STALE_AFTER_MS = 15 * 60_000;

export const SKIP_REASON: Record<string, string> = {
  too_large: "Over 256 KB",
  not_markdown: "Not a Markdown file",
  not_text: "Not readable as text",
  outside_layout: "Outside org/ and workspaces/",
  bad_path: "Unsafe file name",
};

const KINDS: readonly EntryKind[] = ["note", "link", "runbook", "decision", "handover"];
const SCOPE_KINDS = ["org", "workspace", "project"] as const;
/** The server's sign-in kinds, keyed to the form's names: the server says `ssh`, the form says `sshKey`. */
const AUTHS = new Map<string, RepoForm["auth"]>([["token", "token"], ["ssh", "sshKey"], ["none", "none"]]);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const obj = (v: unknown): Record<string, unknown> => (isObj(v) ? v : {});
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const lastSegment = (path: string): string => path.split("/").filter(Boolean).pop() ?? path;

export function normStamp(raw: unknown): Stamp {
  const r = obj(raw);
  return { commit: strOrNull(r.commit), syncedAt: numOrNull(r.syncedAt) };
}

function normHead(raw: unknown): EntryHead | null {
  const r = obj(raw);
  const path = str(r.path);
  if (!path) return null;
  return {
    path,
    title: str(r.title) || lastSegment(path),
    kind: KINDS.includes(r.kind as EntryKind) ? (r.kind as EntryKind) : "note",
    share: r.share === "client" ? "client" : "portal",
    state: r.state === "reviewed" ? "reviewed" : "captured",
    pin: r.pin === "onboarding" ? "onboarding" : null,
    url: strOrNull(r.url),
    author: str(r.author),
    updatedAt: num(r.updatedAt),
  };
}

function normFolder(raw: unknown): FolderNode | null {
  const r = obj(raw);
  const path = str(r.path);
  if (!path) return null;
  const s = obj(r.scope);
  const known = SCOPE_KINDS.find((k) => k === s.kind);
  return {
    path,
    label: str(r.label) || lastSegment(path),
    scope: known ? { kind: known, id: strOrNull(s.id), name: strOrNull(s.name) } : null,
    canPropose: r.canPropose === true,
    canApprove: r.canApprove === true,
    fault: r.fault === true,
  };
}

export function normTree(raw: unknown): Tree {
  const r = obj(raw);
  return {
    // The server leaves the key out when a repository is connected and sends `connected: false` when there is none.
    connected: isObj(raw) && r.connected !== false,
    path: str(r.path),
    folders: arr(r.folders).map(normFolder).filter((f): f is FolderNode => f !== null),
    entries: arr(r.entries).map(normHead).filter((e): e is EntryHead => e !== null),
    stamp: normStamp(r.stamp),
  };
}

/** Takes the whole entry response body and reads `entry` from it. */
export function normEntry(raw: unknown): Entry | null {
  const e = obj(obj(raw).entry);
  const head = normHead(e);
  if (!head || typeof e.text !== "string") return null;
  return { ...head, text: e.text, commit: str(e.commit) };
}

export function normHits(raw: unknown): { query: string; results: SearchHit[]; stamp: Stamp } {
  const r = obj(raw);
  const results: SearchHit[] = [];
  for (const item of arr(r.results)) {
    const head = normHead(item);
    if (head) results.push({ ...head, snippet: str(obj(item).snippet) });
  }
  return { query: str(r.query), results, stamp: normStamp(r.stamp) };
}

export function normStatus(raw: unknown): RepoStatus {
  const r = obj(raw);
  const repo = isObj(r.repo) ? r.repo : null;
  const err = isObj(r.lastError) ? r.lastError : null;
  const counts = obj(r.counts);
  return {
    available: r.available === true,
    reason: strOrNull(r.reason),
    connected: r.connected === true,
    syncing: r.syncing === true,
    repo: repo
      ? {
          url: str(repo.url),
          branch: str(repo.branch),
          username: str(repo.username),
          auth: AUTHS.get(str(repo.auth)) ?? "none",
          tokenSet: repo.tokenSet === true,
          tokenHint: strOrNull(repo.tokenHint),
          sshKey: strOrNull(repo.sshKey),
        }
      : null,
    indexedCommit: strOrNull(r.indexedCommit),
    lastSyncAt: numOrNull(r.lastSyncAt),
    lastError: err ? { at: num(err.at), message: str(err.message) } : null,
    unreachableSince: numOrNull(r.unreachableSince),
    counts: { entries: num(counts.entries), folders: num(counts.folders) },
    skipped: arr(r.skipped).map((s) => ({ path: str(obj(s).path), reason: str(obj(s).reason) })),
    skippedTotal: num(r.skippedTotal),
    faults: arr(r.faults).map((f) => ({ folder: str(obj(f).folder), message: str(obj(f).message) })),
    unattached: arr(r.unattached).filter((u): u is string => typeof u === "string"),
  };
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The trail above a folder: "Knowledge" first, then one crumb per segment, named from `labels` (keyed by full path) or the segment itself. */
export function crumbs(path: string, labels: Record<string, string>): { path: string; label: string }[] {
  const out = [{ path: "", label: "Knowledge" }];
  let at = "";
  for (const seg of path.split("/").filter(Boolean)) {
    at = at ? `${at}/${seg}` : seg;
    out.push({ path: at, label: labels[at] ?? capitalise(seg) });
  }
  return out;
}

export function freshness(stamp: Stamp, now: number): "current" | "stale" | "never" {
  if (stamp.syncedAt === null) return "never";
  return now - stamp.syncedAt > STALE_AFTER_MS ? "stale" : "current";
}

/** `_now` is unused but kept: the signature is fixed for the page that calls it. */
export function statusLine(s: RepoStatus, _now: number): { text: string; kind: "ok" | "neutral" | "warn" | "danger" } {
  if (!s.available) return { text: s.reason ?? "The knowledge repository is not available.", kind: "danger" };
  if (!s.connected) return { text: "No repository connected.", kind: "neutral" };
  if (s.syncing) return { text: "Syncing…", kind: "neutral" };
  if (s.unreachableSince !== null) return { text: `The repository has been unreachable since ${fmtTime(s.unreachableSince)}. Showing what was last fetched.`, kind: "warn" };
  if (s.lastError && (s.lastSyncAt === null || s.lastError.at > s.lastSyncAt)) return { text: s.lastError.message.trim() === "" ? "The last sync failed." : s.lastError.message, kind: "danger" };
  const look = s.faults.length + s.unattached.length;
  if (look > 0) return { text: `Synced, with ${plural(look, "thing")} to look at.`, kind: "warn" };
  if (s.lastSyncAt === null) return { text: "Waiting for the first sync.", kind: "neutral" };
  return { text: `Last recorded sync ${fmtTime(s.lastSyncAt)}.`, kind: "ok" };
}

export interface RepoForm { url: string; branch: string; username: string; auth: "token" | "sshKey" | "none"; token: string; sshKey: string }

/** The body for saving a repository. An empty token field is left out (a stored token stays); a token that no longer applies is cleared with null; a token and an SSH key are never sent together. The sign-in kind itself is not sent: the server works it out from the token and the key. */
export function repoBody(form: RepoForm): Record<string, unknown> {
  // The server fills in a branch and a username only when the key is absent; it refuses an empty one.
  const body: Record<string, unknown> = { url: form.url.trim() };
  if (form.branch.trim() !== "") body.branch = form.branch.trim();
  if (form.username.trim() !== "") body.username = form.username.trim();
  if (form.auth !== "token") body.token = null;
  else if (form.token !== "") body.token = form.token;
  if (form.auth === "sshKey" && form.sshKey !== "") body.sshKey = form.sshKey;
  return body;
}

/** The entry path as it goes into the request URL: empty, `.` and `..` segments dropped, the rest encoded one by one, `/` kept as the separator. */
export function entryUrlPath(path: string): string {
  return path
    .split("/")
    .filter((seg) => seg !== "" && seg !== "." && seg !== "..")
    .map(encodeURIComponent)
    .join("/");
}

/** The folder an entry or folder sits in: the path without its last segment ("" is the top). */
export function parentPath(path: string): string {
  return path.split("/").filter(Boolean).slice(0, -1).join("/");
}

/** The address as it may be shown as a link: only `http://` and `https://` addresses, else null (the page then shows it as plain text). */
export function safeLink(url: string | null): string | null {
  const u = (url ?? "").trim();
  return /^https?:\/\/[^\s]+$/i.test(u) ? u : null;
}

export const SEARCH_MAX = 200;

/** What to send to the search, or null when there is nothing to ask (empty after trimming, or over 200 characters). */
export function searchTerm(raw: string): string | null {
  const q = raw.trim();
  return q.length >= 1 && q.length <= SEARCH_MAX ? q : null;
}

/** Folder names by full path, so the trail above an open folder can name folders seen on the way down. Returns a new map. */
export function mergeLabels(labels: Record<string, string>, folders: { path: string; label: string }[]): Record<string, string> {
  const out = { ...labels };
  for (const f of folders) out[f.path] = f.label;
  return out;
}

/** Show the index timestamp when it is old. Unchanged scheduled checks leave this time as it was. */
export function staleNote(stamp: Stamp, now: number): string | null {
  return freshness(stamp, now) === "stale" && stamp.syncedAt !== null ? `Last recorded sync ${fmtTime(stamp.syncedAt)}.` : null;
}

/** The tags shown beside an entry, in order. */
export function entryTags(h: Pick<EntryHead, "share" | "state">): string[] {
  const tags: string[] = [];
  if (h.share === "portal") tags.push("Stays on the portal");
  if (h.state === "captured") tags.push("Captured, not reviewed");
  return tags;
}


/** The connection form's starting values. The token is never filled in: an empty field keeps the stored one. */
export function repoForm(repo: RepoStatus["repo"]): RepoForm {
  return { url: repo?.url ?? "", branch: repo?.branch ?? "", username: repo?.username ?? "", auth: repo?.auth ?? "token", token: "", sshKey: repo?.sshKey ?? "" };
}

/** Save needs an address, a portal that can run git, and (with an SSH key) a key file name. */
export function canSave(form: RepoForm, available: boolean): boolean {
  return available && form.url.trim() !== "" && (form.auth !== "sshKey" || form.sshKey.trim() !== "");
}

/** Whether the page keeps reading the repository status while a sync runs. */
export function shouldPoll(c: { manage: boolean; syncing: boolean; failed: boolean; visible: boolean }): boolean {
  return c.manage && c.syncing && !c.failed && c.visible;
}

/** What to call the folder an entry sits in: its label when known, else its path, else "Knowledge" for the top. */
export function entryFolderLabel(entryPath: string, labels: Record<string, string>): string {
  const folder = parentPath(entryPath);
  return folder === "" ? "Knowledge" : (labels[folder] ?? folder);
}

/**
 * How many entries of one folder changed between two reads of it (PTL-10): added, removed, or with a new title or date.
 * `null` when the two reads are not of the same folder, or the repository was not connected for one of them.
 */
export function treeChanges(before: Pick<Tree, "connected" | "path" | "entries">, after: Pick<Tree, "connected" | "path" | "entries">): number | null {
  if (!before.connected || !after.connected || before.path !== after.path) return null;
  const old = new Map(before.entries.map((e) => [e.path, e]));
  let n = 0;
  for (const e of after.entries) {
    const was = old.get(e.path);
    if (!was || was.updatedAt !== e.updatedAt || was.title !== e.title) n++;
    old.delete(e.path);
  }
  return n + old.size;
}

/** The line after a Refresh: what changed in the folder on screen. */
export function refreshedLine(changed: number): string {
  return changed === 0 ? "Refreshed just now: nothing changed in this folder." : `Refreshed just now: ${plural(changed, "entry", "entries")} changed in this folder.`;
}

/** Where read access comes from; entries the person cannot read are never listed, so the page says so instead. */
export const ACCESS_NOTE = "Who can read an entry comes from the ACCESS files in the repository. Entries you cannot read are not listed here.";

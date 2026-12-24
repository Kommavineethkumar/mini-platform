// Kept in Notes (`kept.items` v1, provider side): the Portal lists the organisation's knowledge (the Markdown documents in the
// repository it connected, Knowledge in the Portal) for Notes, through `portal.kept.list.v1` and `portal.kept.about.v1`.
// Notes only shows the rows and opens each one here, in the Portal's own Knowledge section on that entry. Nothing is copied:
// every answer is read from the portal when it is asked for.
//
// Who gets rows. Only the Notes app acting for the person: the host-verified actor `{ kind: "app", appId: "dev.mini.notes" }`
// with no agent run attached (`ctx.task`). The Portal has no other action that reads knowledge (its only read actions are its
// two widgets, about approvals and counts), and the app's `portal.api` capability is the Portal's alone, so no agent and no
// other app can read an organisation's documents through Mini today. These actions keep it so: every other caller (an
// agent run, an external agent, the person's shell or CLI, another app, a Notes call made inside a run) hears that Portal
// keeps nothing here, with no source and no count.
//
// What is listed. Only what the person could open in the Portal's Knowledge section, and only for where Notes is now: the
// organisation of the current context (its `org/` folder), the current workspace's folder (without the projects under it)
// and the current project's folder. Another organisation, another workspace or another project is never asked about. The
// portal itself applies the person's rights (membership, the repository's ACCESS files: a folder the person may not read
// answers no entries), so the rows are exactly what its tree shows them. A local workspace, no portal account or no
// repository connected: nothing. Each row is the entry's head (title, kind, when it changed); a snippet only comes with a
// search, as the portal's own search returns it, cut to 300 characters. An entry's text is never read here: reading one
// that "stays on the portal" writes an audit row, and a list must not do that. Text that looks like a credential
// (`looksLikeSecret`, the rule the Portal app never shows such text by) is left out.
//
// Pure apart from the reads passed in as `KeptReads`; no `URL` (the worker runs in QuickJS).
import { looksLikeSecret } from "./approvalCard";

export const KEPT_LIST = "portal.kept.list.v1";
export const KEPT_ABOUT = "portal.kept.about.v1";
export const NOTES_APP = "dev.mini.notes";

/** The spec's limits (`kept.items` v1). */
export const KEPT_LIMITS = { id: 128, title: 200, snippet: 300, badge: 24, scope: 60, list: 100, about: 50, params: 1024 } as const;
const LIST_DEFAULT = 50;
const ABOUT_DEFAULT = 10;
/** The portal's own search caps: a query of at most 200 characters, at most 50 results. */
const MAX_QUERY = 200;
const SEARCH_LIMIT = 50;
/** Folder reads one answer may make (the tree is read a folder at a time), and entries it keeps. */
export const MAX_READS = 40;
const MAX_ENTRIES = 1000;
const MAX_PATH = 900;

export interface KeptSource { id: string; label: string; icon?: string; count?: number; private?: boolean }
export interface KeptItem {
  id: string; source: string; title: string; snippet?: string; badge?: string; scope?: string; updatedAt?: number; pinned?: boolean;
  open: { view: string; params?: Record<string, unknown> };
}
export interface KeptList { sources: KeptSource[]; items: KeptItem[]; total: number; nextCursor?: string }
export interface KeptSection { id: string; label: string; total: number; items: KeptItem[] }

export type ScopeId = "org" | "team" | "project";
const SOURCE: Record<ScopeId, KeptSource> = {
  org: { id: "org", label: "Org documents", icon: "org" },
  team: { id: "team", label: "Team documents", icon: "layers" },
  project: { id: "project", label: "Project documents", icon: "folder" },
};
const KIND_BADGE: Record<string, string> = { note: "Note", link: "Link", runbook: "Runbook", decision: "Decision", handover: "Handover" };

type Actor = { kind?: string; appId?: string } | undefined;

/** May this caller read documents? Only the Notes app itself, as the host verified its token, with no run behind the call. */
export function readsDocuments(actor: Actor, task: unknown): boolean {
  return actor?.kind === "app" && actor.appId === NOTES_APP && !(typeof task === "string" && task);
}

/** Where Notes is, as bare portal ids: the organisation, and the workspace and project when the context has them. */
export interface KeptWhere { org: string; workspace?: string; project?: string }

/** The portal reads these actions make: GETs only. A part the person may not see answers null. */
export interface KeptReads {
  tree(path: string): Promise<unknown>;
  search(q: string, limit: number): Promise<unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

/** One line of plain text within `max`: control and direction characters out, white space folded, a cut ends in "…". */
export function plain(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  let cut = t.slice(0, max - 1);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** How many bytes `s` takes as UTF-8 (QuickJS has no TextEncoder). */
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/** A stable id from text (two FNV-1a passes, 16 hex digits). */
function hashId(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/**
 * An entry path the Knowledge section may open: relative, `/`-separated, no empty, `.` or `..` step, no backslash or
 * control character, at most 900 characters. Null otherwise. The same rule reads the view's `entry` param (`entryParam`).
 */
export function safeEntryPath(v: unknown): string | null {
  if (typeof v !== "string" || !v || v.length > MAX_PATH) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (/[\u0000-\u001f\u007f-\u009f\\]/.test(v) || v.startsWith("/")) return null;
  const parts = v.split("/");
  return parts.every((p) => p !== "" && p !== "." && p !== "..") ? v : null;
}

/** The Portal view's `entry` param (a row from Notes): an entry path for the Knowledge section, or none. Untrusted. */
export function entryParam(params: unknown): string | undefined {
  if (!isRecord(params) || params.section !== "knowledge") return undefined;
  return safeEntryPath(params.entry) ?? undefined;
}

/** True when `path` is `folder` or below it. */
export const atOrUnder = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

// ---------------------------------------------------------------- reading the tree

interface Head { path: string; title: string; kind: string; state: string; pin: boolean; url: string | null; updatedAt?: number; snippet?: string }
interface Folder { path: string; scope: { kind: string; id: string; name: string } | null }

function headOf(raw: unknown): Head | null {
  if (!isRecord(raw)) return null;
  const path = safeEntryPath(raw.path);
  if (!path) return null;
  const at = typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? raw.updatedAt : undefined;
  return {
    path,
    title: typeof raw.title === "string" ? raw.title : "",
    kind: typeof raw.kind === "string" && KIND_BADGE[raw.kind] ? raw.kind : "note",
    state: raw.state === "captured" ? "captured" : "reviewed",
    pin: raw.pin === "onboarding",
    url: typeof raw.url === "string" ? raw.url : null,
    ...(at !== undefined ? { updatedAt: at } : {}),
    ...(typeof raw.snippet === "string" ? { snippet: raw.snippet } : {}),
  };
}

function folderOf(raw: unknown): Folder | null {
  if (!isRecord(raw) || typeof raw.path !== "string" || !safeEntryPath(raw.path)) return null;
  const s = isRecord(raw.scope) ? raw.scope : null;
  const scope = s && typeof s.kind === "string" && typeof s.id === "string" ? { kind: s.kind, id: s.id, name: typeof s.name === "string" ? s.name : "" } : null;
  return { path: raw.path, scope };
}

interface TreeRead { connected: boolean; folders: Folder[]; entries: Head[] }
function treeOf(raw: unknown): TreeRead | null {
  if (!isRecord(raw)) return null;
  if (raw.connected === false) return { connected: false, folders: [], entries: [] };
  const folders = (Array.isArray(raw.folders) ? raw.folders : []).map(folderOf).filter((f): f is Folder => !!f);
  const entries = (Array.isArray(raw.entries) ? raw.entries : []).map(headOf).filter((h): h is Head => !!h);
  return { connected: true, folders, entries };
}

/** One of the folders the context names: where it is, which source it feeds, what its scope is called, what is not part of it. */
export interface Base { source: ScopeId; path: string; name: string; skip?: string }

/**
 * The folders that apply where Notes is, as the portal names them for this person: the organisation's `org/` folder, the
 * current workspace's folder and the current project's folder, each only when the portal's tree has it with exactly that
 * id. Null when no repository is connected. The workspace's `projects/` folder is not part of its documents: a project's
 * folder is listed only for that project.
 */
export async function basesFor(read: KeptReads, where: KeptWhere): Promise<Base[] | null> {
  const root = treeOf(await read.tree(""));
  if (!root?.connected) return null;
  const out: Base[] = [];
  const org = root.folders.find((f) => f.path === "org" && f.scope?.kind === "org" && f.scope.id === where.org);
  if (org) out.push({ source: "org", path: org.path, name: org.scope?.name ?? "" });
  if (where.workspace) {
    const all = treeOf(await read.tree("workspaces"));
    const ws = all?.folders.find((f) => f.scope?.kind === "workspace" && f.scope.id === where.workspace && /^workspaces\/[^/]+$/.test(f.path));
    if (ws) {
      out.push({ source: "team", path: ws.path, name: ws.scope?.name ?? "", skip: `${ws.path}/projects` });
      if (where.project) {
        const projects = treeOf(await read.tree(`${ws.path}/projects`));
        const pj = projects?.folders.find((f) => f.scope?.kind === "project" && f.scope.id === where.project && f.path.startsWith(`${ws.path}/projects/`));
        if (pj) out.push({ source: "project", path: pj.path, name: pj.scope?.name ?? "" });
      }
    }
  }
  return out;
}

/** The entries of each base, a folder at a time (a level read at once), at most `MAX_READS` folder reads in all. */
async function walk(read: KeptReads, bases: Base[]): Promise<{ base: Base; head: Head }[]> {
  const out: { base: Base; head: Head }[] = [];
  let level = bases.map((base) => ({ base, path: base.path }));
  let reads = 0;
  const seen = new Set<string>();
  while (level.length && reads < MAX_READS && out.length < MAX_ENTRIES) {
    const batch = level.slice(0, MAX_READS - reads);
    reads += batch.length;
    const trees = await Promise.all(batch.map((f) => read.tree(f.path).then(treeOf)));
    const next: typeof level = [];
    batch.forEach((f, i) => {
      const t = trees[i];
      if (!t) return;
      for (const head of t.entries) {
        // An entry of this folder (never one the answer places elsewhere), listed once.
        if (!atOrUnder(head.path, f.path) || (f.base.skip && atOrUnder(head.path, f.base.skip)) || seen.has(head.path)) continue;
        seen.add(head.path);
        out.push({ base: f.base, head });
      }
      for (const sub of t.folders) {
        if (sub.path === f.path || !atOrUnder(sub.path, f.path) || (f.base.skip && atOrUnder(sub.path, f.base.skip))) continue;
        next.push({ base: f.base, path: sub.path });
      }
    });
    level = next;
  }
  return out.slice(0, MAX_ENTRIES);
}

/** Which base an entry path belongs to: the deepest one it is under (a project's folder is inside its workspace's). */
function baseOf(path: string, bases: Base[]): Base | undefined {
  return bases.filter((b) => atOrUnder(path, b.path) && !(b.skip && atOrUnder(path, b.skip))).sort((a, b) => b.path.length - a.path.length)[0];
}

// ---------------------------------------------------------------- rows

/** Where a row opens: the Portal's Knowledge section on that entry. Null when the params would not fit the spec's 1 KB. */
export function openEntry(path: string): KeptItem["open"] | null {
  const params = { section: "knowledge", entry: path };
  return utf8Length(JSON.stringify(params)) <= KEPT_LIMITS.params ? { view: "main", params } : null;
}

const lastSegment = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/i, "");

/** An entry as a row: its title, kind, scope and date, and the way back to it. Text that looks like a credential is left out. */
export function entryRow(head: Head, base: Base): KeptItem | undefined {
  const open = openEntry(head.path);
  if (!open) return undefined;
  let title = plain(head.title, KEPT_LIMITS.title);
  if (!title || looksLikeSecret(title)) title = plain(lastSegment(head.path), KEPT_LIMITS.title);
  if (!title || looksLikeSecret(title)) return undefined;
  // A heading mark at the start of a line is markdown, not words: plain text only.
  const snippet = head.snippet !== undefined && !looksLikeSecret(head.snippet) ? plain(head.snippet.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, ""), KEPT_LIMITS.snippet) : "";
  const scope = plain(base.name, KEPT_LIMITS.scope);
  const id = head.path.length <= KEPT_LIMITS.id ? head.path : `k-${hashId(head.path)}`;
  return {
    id, source: base.source, title,
    ...(snippet && snippet !== title ? { snippet } : {}),
    badge: head.state === "captured" ? "Captured, not reviewed" : (KIND_BADGE[head.kind] ?? "Note"),
    ...(scope ? { scope } : {}),
    ...(head.updatedAt !== undefined ? { updatedAt: head.updatedAt } : {}),
    ...(head.pin ? { pinned: true } : {}),
    open,
  };
}

/** Pinned (onboarding) first, then newest; rows with no date after the dated ones, by title. */
export function keptOrder(a: KeptItem, b: KeptItem): number {
  if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
  const ta = a.updatedAt ?? -Infinity, tb = b.updatedAt ?? -Infinity;
  if (ta !== tb) return tb - ta;
  return a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// ---------------------------------------------------------------- list

export interface KeptListInput { source?: unknown; query?: unknown; limit?: unknown; cursor?: unknown }

function limitOf(v: unknown, max: number, dflt: number): number {
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max) throw invalid(`limit must be a whole number from 1 to ${max}.`);
  return v;
}

const CURSOR = /^[1-9][0-9]{0,5}$/;
export const EMPTY_LIST: KeptList = { sources: [], items: [], total: 0 };

/**
 * `portal.kept.list.v1` for the Notes app: the documents of the folders that apply where Notes is. With `query`, the
 * portal's own search (only folders the person may read) kept to those folders, with its snippets. `pages`: the
 * organisation's pages the person may open (orgPages.ts), a source of their own, listed even with no repository connected.
 */
export async function keptList(input: KeptListInput, read: KeptReads, where: KeptWhere, pages: { source: KeptSource; rows: KeptItem[] } | null = null): Promise<KeptList> {
  const p = isRecord(input) ? input : {};
  if (p.source !== undefined && p.source !== null && typeof p.source !== "string") throw invalid("source must be text.");
  if (p.query !== undefined && p.query !== null && typeof p.query !== "string") throw invalid("query must be text.");
  const limit = limitOf(p.limit, KEPT_LIMITS.list, LIST_DEFAULT);
  if (p.cursor !== undefined && p.cursor !== null && (typeof p.cursor !== "string" || !CURSOR.test(p.cursor))) throw invalid("cursor is not one this action gave.");
  const offset = typeof p.cursor === "string" ? Number(p.cursor) : 0;
  const source = typeof p.source === "string" && p.source ? p.source : undefined;
  const query = typeof p.query === "string" ? p.query.trim().slice(0, MAX_QUERY) : "";

  const bases = await basesFor(read, where);
  const extra = pages?.rows ?? [];
  if (!bases && !extra.length) return EMPTY_LIST;
  const all = !bases ? [] : (await walk(read, bases)).map(({ base, head }) => entryRow(head, base)).filter((r): r is KeptItem => !!r);
  const sources: KeptSource[] = !bases ? [] : (["org", "team", "project"] as const)
    .filter((s) => s === "org" || (s === "team" ? !!where.workspace : !!where.project))
    .map((s) => ({ ...SOURCE[s], count: all.filter((r) => r.source === s).length }));

  if (pages && extra.length) sources.push({ ...pages.source, count: extra.length });

  let pool: KeptItem[];
  if (query) {
    const raw = await read.search(query, SEARCH_LIMIT);
    const hits = isRecord(raw) && Array.isArray(raw.results) ? raw.results.map(headOf).filter((h): h is Head => !!h) : [];
    // The portal's search covers the repository; a page is found by its title.
    pool = extra.filter((r) => r.title.toLowerCase().includes(query.toLowerCase()));
    for (const head of hits) {
      const base = bases ? baseOf(head.path, bases) : undefined;
      const row = base ? entryRow(head, base) : undefined;
      if (row && !pool.some((r) => r.id === row.id)) pool.push(row);
    }
  } else pool = [...all, ...extra].sort(keptOrder);
  const hits = pool.filter((r) => source === undefined || r.source === source);
  const items = hits.slice(offset, offset + limit);
  const next = offset + limit;
  return { sources, items, total: hits.length, ...(next < hits.length ? { nextCursor: String(next) } : {}) };
}

// ---------------------------------------------------------------- about

/** A web address as a page key (scheme and host lower case, default port, trailing slash and fragment dropped), or null. */
export function pageKey(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (/[\s\u0000-\u001f\u007f-\u009f\\]/.test(raw)) return null;
  const m = /^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i.exec(raw);
  if (!m || (m[2] ?? "").includes("@")) return null;
  const scheme = (m[1] ?? "").toLowerCase();
  const host = (m[2] ?? "").toLowerCase().replace(/\.$/, "").replace(scheme === "https" ? /:443$/ : /:80$/, "");
  const path = (m[3] || "/").replace(/\/+$/, "") || "/";
  return `${scheme}://${host}${path}${m[4] && m[4] !== "?" ? m[4] : ""}`;
}

export interface KeptAboutInput { subject?: unknown; limit?: unknown }

/**
 * `portal.kept.about.v1` for the Notes app. A web page: the link entries of the folders that apply where Notes is whose
 * address is that page. A document or a chat: no sections (a knowledge entry is a file in the organisation's repository,
 * never a file on this computer, so no document path names one).
 */
export async function keptAbout(input: KeptAboutInput, read: KeptReads, where: KeptWhere, subject: { kind: string; url?: string } | null): Promise<{ sections: KeptSection[] }> {
  const p = isRecord(input) ? input : {};
  const limit = limitOf(p.limit, KEPT_LIMITS.about, ABOUT_DEFAULT);
  if (subject?.kind !== "page") return { sections: [] };
  const key = pageKey(subject.url);
  if (!key) return { sections: [] };
  const bases = await basesFor(read, where);
  if (!bases) return { sections: [] };
  const rows = (await walk(read, bases))
    .filter(({ head }) => head.kind === "link" && pageKey(head.url) === key)
    .map(({ base, head }) => entryRow(head, base))
    .filter((r): r is KeptItem => !!r)
    .sort(keptOrder);
  return rows.length ? { sections: [{ id: "links", label: "Documents that link to this page", total: rows.length, items: rows.slice(0, limit) }] } : { sections: [] };
}

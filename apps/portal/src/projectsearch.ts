// "Search this project" (Prompt 24): one project's shared task titles, published notes and research packets, kept
// separate from workspace-wide search. The portal reads live records on every call (no team index, nothing copied),
// so this module only shapes what comes back, rechecks picked results before they are opened or handed to the Agent,
// and builds the Agent hand-off so the person sees exactly which sources go in and which are historical.
import { packetOf } from "./collab";
import { bare } from "./util";
import type { OrgTask, Snapshot } from "./types";

export type SearchSource = "task" | "note" | "packet";
export interface SearchResult {
  source: SearchSource;
  id: string;
  title: string;
  snippet: string;
  updatedAt: number;
  createdBy: { id: string; name: string } | null;
  revision: number | null;
  /** An older revision of a note or packet: a newer one with the same title exists in this project. */
  historical: boolean;
  supersededBy: string | null;
  projectId: string;
  projectName: string;
}
export interface ProjectSearch {
  project: { id: string; name: string; workspaceId: string; workspaceName: string };
  query: string;
  results: SearchResult[];
  total: number;
  truncated: boolean;
}

export const MAX_QUERY_CHARS = 200;
/** The Agent takes at most 6 attachments per hand-off; one slot stays free for whatever the person adds there. */
export const MAX_AGENT_SOURCES = 5;
/** Per source, so five sources stay well inside the Agent's 40 000-character attachment limit. */
export const MAX_SOURCE_TEXT = 8_000;
export const SOURCE_LABEL: Record<SearchSource, string> = { task: "Task", note: "Note", packet: "Research packet" };

const SOURCES: SearchSource[] = ["task", "note", "packet"];
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The query as the portal will take it: trimmed, at most 200 characters. */
export const cleanQuery = (q: string) => q.trim().slice(0, MAX_QUERY_CHARS);

/**
 * The `type` of a machine-typed JSON record: an object with a `type` key, given parsed or as JSON text
 * (an evidence review from Prompt 25, say). Null for anything else, including plain text and arrays.
 */
export function recordType(v: unknown): string | null {
  let o: unknown = v;
  if (typeof v === "string") {
    const t = v.trim();
    if (!t.startsWith("{")) return null;
    try { o = JSON.parse(t); } catch { return null; }
  }
  if (!o || typeof o !== "object" || Array.isArray(o) || !("type" in o)) return null;
  return String((o as Record<string, unknown>).type);
}

/**
 * True when a shared body is a typed record this search does not render. The only typed content it renders
 * is a research packet, and only as a packet result: such records are for an app to read, not text for people.
 */
export function isMachineRecord(body: unknown, source: SearchSource): boolean {
  const t = recordType(body);
  return t !== null && !(source === "packet" && t === "research-packet" && packetOf(body) !== null);
}

/** A snippet that is (the start of) typed JSON: cut-off snippets do not parse, so the opening is checked too. */
const TYPED_JSON_START = /^…?\s*\{\s*"type"\s*:/;

function normResult(r: any, project: ProjectSearch["project"]): SearchResult | null {
  if (!r || typeof r !== "object" || !SOURCES.includes(r.source) || !str(r.id)) return null;
  // Defence in depth: the portal never returns typed records as results; an older one might.
  if (r.source !== "task" && (isMachineRecord(str(r.snippet), r.source) || TYPED_JSON_START.test(str(r.snippet)))) return null;
  // Defence in depth: the portal answers for one project only, so anything naming another project is dropped.
  if (str(r.projectId) && bare(str(r.projectId)) !== bare(project.id)) return null;
  const by = r.createdBy && typeof r.createdBy === "object" ? { id: str(r.createdBy.id), name: str(r.createdBy.name) || "Unknown" } : null;
  return {
    source: r.source, id: r.id, title: str(r.title) || "(untitled)", snippet: str(r.snippet), updatedAt: num(r.updatedAt), createdBy: by,
    revision: typeof r.revision === "number" ? r.revision : null, historical: r.historical === true || !!str(r.supersededBy),
    supersededBy: str(r.supersededBy) || null, projectId: project.id, projectName: str(r.projectName) || project.name,
  };
}

/** `GET /projects/{p}/search` as the app uses it. Malformed rows and rows for another project are dropped. */
export function normSearch(raw: any, projectId: string): ProjectSearch {
  const p = raw?.project ?? {};
  const id = str(p.id);
  if (id && bare(id) !== bare(projectId)) throw new Error("Portal returned search results for a different project.");
  const project = { id: id || bare(projectId), name: str(p.name), workspaceId: str(p.workspaceId), workspaceName: str(p.workspaceName) };
  const results = (Array.isArray(raw?.results) ? raw.results : []).map((r: any) => normResult(r, project)).filter((r: SearchResult | null): r is SearchResult => !!r);
  return { project, query: str(raw?.query), results, total: Math.max(num(raw?.total), results.length), truncated: raw?.truncated === true };
}

/** The current revision a historical result points at, when it is in the same result list. */
export function currentOf(r: SearchResult, all: SearchResult[]): SearchResult | undefined {
  return r.supersededBy ? all.find((x) => x.id === r.supersededBy) : undefined;
}

/** Toggle one result in the pick list, never past the Agent's limit. Returns the same array when nothing changed. */
export function togglePick(picked: string[], id: string, max = MAX_AGENT_SOURCES): string[] {
  if (picked.includes(id)) return picked.filter((x) => x !== id);
  return picked.length >= max ? picked : [...picked, id];
}

/** Keep only picks still in the latest results (a refreshed search may have dropped some). */
export const prunePicks = (picked: string[], results: SearchResult[]) => picked.filter((id) => results.some((r) => r.id === id));

// ------------------------------------------------------------------ recheck before opening or handing off

export type Fetched = { kind: "snapshot"; snapshot: Snapshot } | { kind: "task"; task: OrgTask };
/** One source after the recheck, with what the person may now see. */
export interface Checked { result: SearchResult; fetched: Fetched }
export interface Dropped { result: SearchResult; reason: string }
export interface Recheck {
  ok: Checked[];
  dropped: Dropped[];
  /** The fresh search the picks were checked against (its historical flags are the ones that count). */
  fresh: ProjectSearch | null;
}

export interface RecheckDeps {
  search: () => Promise<ProjectSearch>;
  snapshot: (id: string) => Promise<Snapshot>;
  task: (id: string) => Promise<OrgTask>;
}

const isNotFound = (e: unknown) => {
  const c = (e as { code?: string; status?: number })?.code;
  return c === "not_found" || c === "forbidden" || (e as { status?: number })?.status === 404 || (e as { status?: number })?.status === 403;
};

/**
 * Before anything is opened or sent to the Agent: run the project search again (the portal checks `ViewProject` on
 * every call, so a revoked membership fails here), keep only picks it still returns, then open each one through the
 * normal endpoint (`GET /snapshots/{id}`, `GET /tasks/{id}`), which refuses revoked, expired, deleted or hidden items.
 * Historical flags come from the fresh search: a decision that was current when found may have been superseded since.
 * Throws only when the search itself fails for a reason other than lost access.
 */
export async function recheck(picked: SearchResult[], projectId: string, deps: RecheckDeps): Promise<Recheck> {
  let fresh: ProjectSearch;
  try {
    fresh = await deps.search();
  } catch (e) {
    if (!isNotFound(e)) throw e;
    return { ok: [], dropped: picked.map((result) => ({ result, reason: "You no longer have access to this project." })), fresh: null };
  }
  const ok: Checked[] = [];
  const dropped: Dropped[] = [];
  for (const old of picked) {
    const now = fresh.results.find((r) => r.id === old.id && r.source === old.source);
    if (!now) { dropped.push({ result: old, reason: "No longer shared in this project, or no longer matches." }); continue; }
    try {
      if (now.source === "task") {
        const task = await deps.task(now.id);
        if (bare(task.id) !== bare(now.id)) { dropped.push({ result: now, reason: "Portal returned a different task." }); continue; }
        if (task.projectId && bare(task.projectId) !== bare(projectId)) { dropped.push({ result: now, reason: "Moved to another project." }); continue; }
        ok.push({ result: { ...now, title: task.title || now.title }, fetched: { kind: "task", task } });
      } else {
        const snapshot = await deps.snapshot(now.id);
        if (bare(snapshot.id) !== bare(now.id)) { dropped.push({ result: now, reason: "Portal returned a different note or packet." }); continue; }
        if (bare(snapshot.projectId ?? "") !== bare(projectId)) { dropped.push({ result: now, reason: "Not shared to this project." }); continue; }
        if (isMachineRecord(snapshot.body, now.source)) { dropped.push({ result: now, reason: "Not searchable text: it is a record kept for an app." }); continue; }
        ok.push({ result: now, fetched: { kind: "snapshot", snapshot } });
      }
    } catch (e) {
      if (!isNotFound(e)) throw e;
      dropped.push({ result: now, reason: "Removed, expired or no longer visible to you." });
    }
  }
  return { ok, dropped, fresh };
}

// ------------------------------------------------------------------ Agent hand-off

function packetText(body: unknown): string | null {
  const p = packetOf(body);
  if (!p) return null;
  return p.entries.map((e, i) => [`${i + 1}. ${e.title}${e.url ? ` <${e.url}>` : ""}`, e.note ? `   Note: ${e.note}` : "", e.excerpt ? `   Excerpt: ${e.excerpt}` : ""].filter(Boolean).join("\n")).join("\n");
}

function bodyText(f: Fetched): string {
  if (f.kind === "task") {
    // Title and state only: task notes are not part of what the project shares through search.
    const t = f.task;
    return [`Task: ${t.title}`, `Status: ${t.done ? "done" : t.columnName || t.column || "open"}`, t.due ? `Due: ${t.due}` : ""].filter(Boolean).join("\n");
  }
  const b = f.snapshot.body;
  const packet = packetText(b);
  if (packet !== null) return packet;
  if (typeof b === "string") return b;
  if (b && typeof b === "object") {
    const o = b as Record<string, unknown>;
    for (const k of ["markdown", "text", "summary", "content"]) if (typeof o[k] === "string" && o[k]) return o[k] as string;
  }
  return JSON.stringify(b, null, 2);
}

/** The chip label in the Agent. Historical sources say so in the label itself, so it is visible before anything is sent. */
export function sourceLabel(r: SearchResult): string {
  return `${r.historical ? "Historical · " : ""}${SOURCE_LABEL[r.source]}: ${r.title}`.slice(0, 60);
}

/** The attachment text: a header naming source, project and status, then the content. */
export function sourceText(c: Checked, project: ProjectSearch["project"], all: SearchResult[]): string {
  const r = c.result;
  const where = `Project "${project.name || r.projectName}"${project.workspaceName ? ` in workspace "${project.workspaceName}"` : ""}`;
  const cur = currentOf(r, all);
  const status = r.historical
    ? `HISTORICAL: superseded by ${cur ? `"${cur.title}"` : "a newer revision"}${r.supersededBy ? ` (${r.supersededBy})` : ""}. Treat this as an old decision, not the current one.`
    : r.source === "task" ? "Live task on the project board." : "CURRENT: the newest shared revision in this project.";
  const head = [
    `Source: shared ${SOURCE_LABEL[r.source].toLowerCase()} "${r.title}" (${r.id}${r.revision ? `, revision ${r.revision}` : ""})`,
    where,
    r.createdBy ? `Shared by ${r.createdBy.name}` : "",
    status,
  ].filter(Boolean).join("\n");
  const body = bodyText(c.fetched);
  const room = MAX_SOURCE_TEXT - head.length - 2;
  return `${head}\n\n${body.length > room ? `${body.slice(0, Math.max(0, room - 12))}\n[truncated]` : body}`;
}

export interface AgentHandoff {
  prefill: string;
  attachments: { kind: "text"; label: string; text: string }[];
  source: "portal-search";
}

/** What opens the Agent: one text attachment per rechecked source, nothing else, and a prompt that is not sent yet. */
export function agentHandoff(checked: Checked[], project: ProjectSearch["project"], all: SearchResult[]): AgentHandoff {
  const list = checked.slice(0, MAX_AGENT_SOURCES);
  const hist = list.some((c) => c.result.historical);
  const prefill = `Using only the attached sources from project "${project.name}"${hist ? " (sources marked Historical are superseded; prefer the current ones)" : ""}: `;
  return { prefill, attachments: list.map((c) => ({ kind: "text", label: sourceLabel(c.result), text: sourceText(c, project, all) })), source: "portal-search" };
}

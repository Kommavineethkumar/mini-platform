// Shared snapshots and team skills: rules mirrored from docs/PORTAL_API.md so the UI can explain them before the
// server refuses. The server stays the authority. Pure, unit-tested in collab.test.ts.
import type { EffectivePolicy, MeOrg, Skill, SkillScope, SnapshotKind, SnapshotMeta } from "./types";
import { isAdminRole } from "./perms";
import { bare } from "./util";

// ---------------------------------------------------------------- snapshots

export const SNAPSHOT_KINDS: SnapshotKind[] = ["page", "board", "run", "note", "dashboard", "report"];
export const SNAPSHOT_LABEL: Record<SnapshotKind, string> = { board: "Board", run: "Agent run", note: "Note", dashboard: "Dashboard", report: "Report", page: "Page" };
export const SNAPSHOT_ICON: Record<SnapshotKind, string> = { board: "kanban", run: "agent", note: "note", dashboard: "chart", report: "note", page: "globe" };
export const snapshotLabel = (k: string) => SNAPSHOT_LABEL[k as SnapshotKind] ?? k.charAt(0).toUpperCase() + k.slice(1);
export const snapshotIcon = (k: string) => SNAPSHOT_ICON[k as SnapshotKind] ?? "file";

/**
 * The Portal answers a snapshot with `createdBy: { id, name }`; the app reads `authorId` / `authorName`. Fill them
 * in (keeping anything already there) so author-based rules and per-reviewer grouping have a real person to use.
 */
export function snapshotMetaOf(raw: unknown): SnapshotMeta {
  const r = (raw && typeof raw === "object" ? raw : {}) as any;
  const by = r.createdBy && typeof r.createdBy === "object" ? r.createdBy : null;
  const authorId = typeof r.authorId === "string" && r.authorId ? r.authorId : by?.id ?? (typeof r.createdBy === "string" ? r.createdBy : "");
  const authorName = typeof r.authorName === "string" && r.authorName ? r.authorName : typeof by?.name === "string" ? by.name : undefined;
  return { ...r, authorId: String(authorId ?? ""), authorName } as SnapshotMeta;
}

/** Who may delete: the author, an org owner/admin, or an admin of the workspace (manager of the project) it is shared to. */
export function canDeleteSnapshot(s: Pick<SnapshotMeta, "authorId" | "workspaceId" | "projectId">, meId: string, org: Pick<MeOrg, "role" | "workspaces">): boolean {
  if (bare(s.authorId) === bare(meId) || isAdminRole(String(org.role))) return true;
  for (const w of org.workspaces) {
    if (s.workspaceId && bare(w.id) === bare(s.workspaceId) && w.role === "admin") return true;
    if (s.projectId && w.projects.some((p) => bare(p.id) === bare(s.projectId) && p.role === "manager")) return true;
  }
  return false;
}

/** Where a snapshot is shared, in words. */
export function snapshotWhere(s: Pick<SnapshotMeta, "workspaceId" | "projectId">, org: Pick<MeOrg, "workspaces">): string {
  for (const w of org.workspaces) {
    if (s.projectId) { const p = w.projects.find((x) => bare(x.id) === bare(s.projectId)); if (p) return `${w.name} › ${p.name}`; }
    else if (s.workspaceId && bare(w.id) === bare(s.workspaceId)) return w.name;
  }
  return s.projectId ? "A project" : s.workspaceId ? "A workspace" : "Whole organisation";
}

/** What Shared's own find field and kind chips leave of the snapshots loaded: every word typed is in the title, the kind, who
 *  shared it or where. */
export function findSnapshots(list: readonly SnapshotMeta[], q: string, org: Pick<MeOrg, "workspaces">, nameOf: (id: string) => string): SnapshotMeta[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((m) => {
    const hay = `${m.title} ${snapshotLabel(m.kind)} ${m.authorName ?? nameOf(m.authorId)} ${snapshotWhere(m, org)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The kinds in a list with how many there are of each, in the order Shared names them; a kind it does not know comes last. */
export function snapshotKindCounts(list: readonly Pick<SnapshotMeta, "kind">[]): { kind: string; n: number }[] {
  const n = new Map<string, number>();
  for (const m of list) n.set(m.kind, (n.get(m.kind) ?? 0) + 1);
  return [...new Set<string>([...SNAPSHOT_KINDS, ...n.keys()])].flatMap((kind) => { const count = n.get(kind); return count ? [{ kind, n: count }] : []; });
}

export type SnapshotView =
  | { kind: "text"; text: string }
  | { kind: "columns"; columns: { name: string; items: string[] }[] }
  | { kind: "board"; columns: { name: string; tasks: { title: string; notes: string | null }[] }[] }
  | { kind: "list"; items: string[] }
  | { kind: "pairs"; rows: [string, string][] }
  | { kind: "json"; text: string }
  | { kind: "packet"; title: string; revision: number; entries: PacketView[] };

/** One page in a research packet. `href` is set only for web links: anything else is shown as plain text. */
export interface PacketView { title: string; url: string; href: string | null; note: string | null; excerpt: string | null; addedAt: number | null; evidence: EvidenceKind | null; capturedAt: number | null; by: string | null }

/** What a saved entry is: a quote a person selected, a summary an Agent wrote, or a claim nobody has checked. Null on packets from before evidence review. */
export type EvidenceKind = "quote" | "summary" | "claim";
export const EVIDENCE_KINDS: readonly EvidenceKind[] = ["quote", "summary", "claim"];
export const EVIDENCE_LABEL: Record<EvidenceKind, string> = { quote: "Quote", summary: "Agent summary", claim: "Unverified claim" };

/** A research packet (Browser: "Send research packet"): an ordered list of pages with notes. Null when `body` is not one. */
export function packetOf(body: unknown): Extract<SnapshotView, { kind: "packet" }> | null {
  let b: any = body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { return null; } }
  if (!b || typeof b !== "object" || b.type !== "research-packet" || !Array.isArray(b.entries)) return null;
  const entries: PacketView[] = b.entries
    .filter((e: any) => e && typeof e === "object" && typeof e.url === "string" && e.url)
    .map((e: any) => ({
      title: str(e.title) ?? e.url, url: e.url, href: /^https?:\/\//i.test(e.url) ? e.url : null,
      note: str(e.note), excerpt: str(e.excerpt), addedAt: typeof e.addedAt === "number" ? e.addedAt : null,
      evidence: EVIDENCE_KINDS.includes(e.kind) ? e.kind : null,
      capturedAt: typeof e.capturedAt === "number" ? e.capturedAt : null,
      by: e.kind === "summary" ? str(e.by) : null,
    }));
  return { kind: "packet", title: str(b.title) ?? "Research packet", revision: typeof b.revision === "number" ? b.revision : 1, entries };
}

/** What a reviewer saw when they reopened the page: it still holds, it differs, or it could not be opened. */
export type ReviewCheck = "unchanged" | "changed" | "unavailable" | "unchecked";
export interface ReviewView {
  entry: number; url: string; verdict: "verified" | "disputed"; note: string | null; check: ReviewCheck;
  checkedAt: number | null; reviewerId: string; reviewerName: string; at: number;
}
const CHECKS: readonly ReviewCheck[] = ["unchanged", "changed", "unavailable", "unchecked"];

/** One teammate's review of one entry (a `note` snapshot the Browser writes). Null when `body` is not one. */
export function reviewOf(body: unknown, who: { id: string; name?: string | null; at?: number }): (ReviewView & { packetId: string }) | null {
  let b: any = body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { return null; } }
  if (!b || typeof b !== "object" || b.type !== "evidence-review" || typeof b.packetId !== "string") return null;
  if (b.verdict !== "verified" && b.verdict !== "disputed") return null;
  if (!Number.isInteger(b.entry) || b.entry < 0) return null;
  return {
    packetId: b.packetId, entry: b.entry, url: typeof b.url === "string" ? b.url : "", verdict: b.verdict, note: str(b.note),
    check: CHECKS.includes(b.check) ? b.check : "unchecked", checkedAt: typeof b.checkedAt === "number" ? b.checkedAt : null,
    reviewerId: who.id, reviewerName: who.name?.trim() || "Someone", at: who.at ?? 0,
  };
}

/**
 * Reviews for one packet grouped by entry. Each reviewer counts once per entry: their latest review wins, so changing
 * your mind is a new review, never an edit of the old one or of the citation.
 */
export function reviewsByEntry(packetId: string, notes: { id: string; authorId: string; authorName?: string | null; createdAt: number; body: unknown }[]): Map<number, ReviewView[]> {
  const latest = new Map<string, ReviewView>();
  for (const n of [...notes].sort((a, c) => a.createdAt - c.createdAt)) {
    const r = reviewOf(n.body, { id: n.authorId, name: n.authorName, at: n.createdAt });
    if (!r || r.packetId !== packetId) continue;
    const { packetId: _p, ...view } = r;
    latest.set(`${r.entry}\u0000${r.reviewerId}`, view);
  }
  const out = new Map<number, ReviewView[]>();
  for (const v of latest.values()) out.set(v.entry, [...(out.get(v.entry) ?? []), v]);
  return out;
}

/** The standing of one entry: nobody has looked, only confirmations, only objections, or teammates disagree. */
export function entryStatus(reviews: readonly ReviewView[]): "unreviewed" | "verified" | "disputed" | "contested" {
  const v = reviews.some((r) => r.verdict === "verified"), d = reviews.some((r) => r.verdict === "disputed");
  return v && d ? "contested" : v ? "verified" : d ? "disputed" : "unreviewed";
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const titleOf = (v: any): string => str(v?.title) ?? str(v?.name) ?? str(v?.label) ?? str(v?.text) ?? (typeof v === "string" ? v : JSON.stringify(v));

/**
 * A readable picture of a snapshot body. Bodies are free-form JSON written by the sharing app, so this recognises the
 * common shapes (text, a board's columns and tasks, a list of items, flat key-value data) and falls back to JSON.
 */
function boardReport(text: string): Extract<SnapshotView, { kind: "board" }> | null {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  const record = (value: unknown): Record<string, unknown> | undefined =>
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  const data = record(parsed), board = record(data?.board);
  if (!data || (data.view !== "board" && data.view !== "table") || !record(data.filter) ||
      !str(board?.id) || !Array.isArray(board?.columns) || !Array.isArray(data.tasks) ||
      record(data.counts)?.shown !== data.tasks.length) return null;
  const groups = new Map<string, { name: string; tasks: { title: string; notes: string | null }[] }>();
  for (const column of board.columns) {
    const meta = record(column), id = str(meta?.id), name = str(meta?.name);
    if (!id || !name || groups.has(id)) return null;
    groups.set(id, { name, tasks: [] });
  }
  const other: { name: string; tasks: { title: string; notes: string | null }[] } = { name: "Other tasks", tasks: [] };
  for (const task of data.tasks) {
    const item = record(task), title = str(item?.title), column = str(item?.column);
    if (!title || !column) return null;
    (groups.get(column) ?? other).tasks.push({ title, notes: str(item?.notes) });
  }
  return { kind: "board", columns: [...groups.values(), ...(other.tasks.length ? [other] : [])] };
}

export function viewOfSnapshot(body: unknown): SnapshotView {
  const packet = packetOf(body);
  if (packet) return packet;
  if (typeof body === "string" && body.startsWith("{") && body.includes('"type":"pdf-revision"')) {
    try { return viewOfSnapshot(JSON.parse(body)); } catch { /* not JSON after all: shown as text below */ }
  }
  if (typeof body === "string") return boardReport(body) ?? { kind: "text", text: body };
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const b = body as Record<string, any>;
    // A document-review revision (Prompt 32): show its page text, never the base64 PDF it also carries.
    if (b.type === "pdf-revision") {
      const pages = Array.isArray(b.pages) ? b.pages : [];
      const head = `Revision ${Number(b.revision) || 1} of ${str(b.fileName) ?? "a PDF"} under review (${pages.length} page${pages.length === 1 ? "" : "s"}). Comments are in the project's Document reviews.`;
      return { kind: "text", text: [head, ...pages.map((p: any) => `Page ${p?.page}: ${str(p?.text) ?? "(no text layer)"}`)].join("\n\n") };
    }
    const text = str(b.markdown) ?? str(b.text) ?? str(b.summary) ?? str(b.output) ?? str(b.result) ?? str(b.content);
    if (text) return { kind: "text", text };
    if (Array.isArray(b.columns) && Array.isArray(b.tasks)) {
      const cols = b.columns.map((c: any) => ({ id: String(c?.id ?? c?.name ?? ""), name: String(c?.name ?? c?.id ?? "") }));
      return {
        kind: "columns",
        columns: cols.map((c: { id: string; name: string }) => ({ name: c.name, items: b.tasks.filter((t: any) => String(t?.column ?? t?.columnId ?? "") === c.id).map(titleOf) })),
      };
    }
    for (const k of ["tasks", "items", "widgets", "steps", "lines"]) if (Array.isArray(b[k]) && b[k].length) return { kind: "list", items: b[k].map(titleOf) };
    const flat = Object.entries(b).filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v));
    if (flat.length && flat.length === Object.keys(b).length) return { kind: "pairs", rows: flat.map(([k, v]) => [k, String(v)]) };
  }
  if (Array.isArray(body) && body.length && body.every((x) => typeof x === "string" || (x && typeof x === "object"))) return { kind: "list", items: body.map(titleOf) };
  return { kind: "json", text: JSON.stringify(body, null, 2) };
}

// ---------------------------------------------------------------- skills

/** Owner, admin and developer may publish; owner and admin may retract; the same three read version history. */
export const canPublishSkill = (role?: string) => role === "owner" || role === "admin" || role === "developer";
export const canRetractSkill = (role?: string) => isAdminRole(role);
export const canSeeSkillVersions = canPublishSkill;

// Scoped skills (owner decision 4): a workspace admin publishes for their workspace, a project manager for their project.
export type SkillScopeKind = SkillScope["kind"];
function scopeRoles(scope: SkillScope, org: Pick<MeOrg, "workspaces">): { ws?: string; project?: string } {
  if (scope.kind === "org") return {};
  for (const w of org.workspaces) {
    if (scope.kind === "workspace" && bare(w.id) === bare(scope.id)) return { ws: w.role };
    const p = scope.kind === "project" ? w.projects.find((x) => bare(x.id) === bare(scope.id)) : undefined;
    if (p) return { ws: p.sharedFrom ? undefined : w.role, project: p.role };
  }
  return {};
}
/** Org skills: owner, admin, developer. Workspace skills: org admins and that workspace's admins. Project skills: also its managers. */
export function canPublishScoped(scope: SkillScope, role: string | undefined, org: Pick<MeOrg, "workspaces">): boolean {
  if (scope.kind === "org") return canPublishSkill(role);
  if (isAdminRole(role)) return true;
  const r = scopeRoles(scope, org);
  return r.ws === "admin" || (scope.kind === "project" && r.project === "manager");
}
/** Org skills: owner and admin retract. Workspace and project skills: whoever may publish there. */
export const canRetractScoped = (scope: SkillScope, role: string | undefined, org: Pick<MeOrg, "workspaces">) => (scope.kind === "org" ? canRetractSkill(role) : canPublishScoped(scope, role, org));

/** The pill on a skill: "Org", "Workspace · Design", "Project · Launch". */
export function skillScopeLabel(scope: SkillScope | undefined, org: Pick<MeOrg, "workspaces">): string {
  if (!scope || scope.kind === "org") return "Org";
  for (const w of org.workspaces) {
    if (scope.kind === "workspace" && bare(w.id) === bare(scope.id)) return `Workspace · ${w.name}`;
    const p = scope.kind === "project" ? w.projects.find((x) => bare(x.id) === bare(scope.id)) : undefined;
    if (p) return `Project · ${p.name}`;
  }
  return scope.kind === "workspace" ? "Workspace" : "Project";
}

export const SKILL_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const SKILL_MAX_BYTES = 64 * 1024;
export const SKILL_MAX_DESCRIPTION = 300;
export const SKILL_MAX_PER_ORG = 100;

export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

export interface SkillDraft { name: string; description: string; body: string }
/** Field errors in plain words, empty when the server would accept it. */
export function skillErrors(d: SkillDraft): Partial<Record<keyof SkillDraft, string>> {
  const e: Partial<Record<keyof SkillDraft, string>> = {};
  const name = d.name.trim();
  if (!name) e.name = "Give the skill a name.";
  else if (!SKILL_NAME.test(name)) e.name = "Use lowercase letters, numbers, dashes and underscores, starting with a letter or number, up to 64 characters.";
  if (/[\r\n]/.test(d.description)) e.description = "Keep the description to one line.";
  else if (d.description.trim().length > SKILL_MAX_DESCRIPTION) e.description = `Keep the description under ${SKILL_MAX_DESCRIPTION} characters.`;
  const bytes = utf8Bytes(d.body);
  if (!d.body.trim()) e.body = "Write the instructions agents should follow.";
  else if (bytes > SKILL_MAX_BYTES) e.body = `The instructions are ${fmtBytes(bytes)}. Keep them under 64 KB.`;
  else if (d.body.includes("\u0000")) e.body = "The instructions contain a NUL character.";
  return e;
}

/** True when publishing would change nothing (the server then returns the current version and writes no row). */
export const skillUnchanged = (d: SkillDraft, current?: { description: string; body: string } | null) =>
  !!current && current.body === d.body && (current.description ?? "") === d.description.trim();

/** A name from a title: "Release notes" -> "release-notes". */
export function skillSlug(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9_]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------- news for every member

export const NEWS_DAYS = 14;
export interface NewsItem { id: string; at: number; who?: string; title: string; body: string; kind: "Policy" | "Team skill" }

/** Policy and skill news any member can read (no audit access needed): what was published in the last two weeks. */
export function memberNews(policy: EffectivePolicy | undefined, skills: Skill[] | undefined, now = Date.now()): NewsItem[] {
  const since = now - NEWS_DAYS * 86_400_000;
  const out: NewsItem[] = [];
  for (const [area, p] of Object.entries(policy?.policies ?? {})) {
    if (!p?.publishedAt || p.publishedAt < since) continue;
    const who = typeof p.publishedBy === "object" && p.publishedBy ? p.publishedBy.name : undefined;
    out.push({ id: `policy:${area}:${p.version}`, at: p.publishedAt, who, kind: "Policy", title: `${area.charAt(0).toUpperCase()}${area.slice(1)} policy v${p.version} published`, body: "New rules apply to organisation workspaces on members' devices." });
  }
  for (const k of skills ?? []) {
    if (!k.publishedAt || k.publishedAt < since) continue;
    out.push({ id: `skill:${k.name}:${k.version}`, at: k.publishedAt, who: k.publishedBy?.name, kind: "Team skill", title: `${k.name} v${k.version} ${k.version === 1 ? "added" : "updated"}`, body: k.description || "Agents in your organisation use it from their next sync." });
  }
  return out.sort((a, b) => b.at - a.at);
}

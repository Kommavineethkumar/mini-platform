// "Find in your organisation" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): projects,
// then people, then shared pages and snapshots of the organisation the person is in, across every workspace they can see. With
// nothing typed: their own projects. Data only: Mini draws it.
//
// Who gets rows: only the person, through Mini's own search (`asksAsPerson`). An agent run, another app and an outside agent
// hear nothing here, so this is no new way to read an organisation's directory. The portal applies the person's own rights to
// every read, so a row is never more than they could open in the Portal.
//
// Pure apart from the reads passed in. What teammates wrote (names, titles) is checked field by field and drawn as text.
import type { LauncherAction, LauncherAnswer, LauncherItem, LauncherSection, LauncherTag } from "@mini/types";
import { launcherLineOk } from "@mini/types/launcher";
import { looksLikeSecret } from "./approvalCard";
import { SNAPSHOT_KINDS, findSnapshots, snapshotIcon, snapshotLabel, snapshotMetaOf } from "./collab";
import { pageParam } from "./orgPages";
import { HEALTH_KIND, HEALTH_LABEL, STATUS_KIND, STATUS_LABEL, isClosed, isHealth, isStatus } from "./projects";
import type { MeWorkspace } from "./types";
import { bare } from "./util";
import { oneLine } from "./widgets";

export const LAUNCHER_SEARCH = "portal.launcher.search.v1";
/** Rows of each kind: a found thing is a word or two away, so a long list is no help. */
export const LAUNCHER_CAPS = { own: 20, projects: 8, people: 6, pages: 6 } as const;
/** Workspaces one answer asks for project status. */
export const STATUS_READS = 6;
const QUERY_MAX = 100;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** May this caller search? Only the person themselves: the host says who calls, and a call made inside a run is the run's. */
export const asksAsPerson = (actor: { kind?: string } | undefined, task: unknown): boolean => actor?.kind === "user" && !task;

/** GETs only. `null`: this person may not see that part, or the portal does not have it. */
export interface LauncherReads {
  me(): Promise<unknown>;
  people(q: string): Promise<unknown>;
  snapshots(): Promise<unknown>;
  projects(workspace: string): Promise<unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (raw: unknown, key: string): unknown[] => { const v = isRecord(raw) ? raw[key] : raw; return Array.isArray(v) ? v : []; };
const idOf = (v: unknown): string => { const id = typeof v === "string" ? bare(v) : ""; return ID.test(id) ? id : ""; };
/** One visible line, or "" for text that draws nothing. */
const line = (v: unknown, max: number): string => { const t = oneLine(v, max); return launcherLineOk(t, max * 2) ? t : ""; };
const words = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);
/** A name that starts with what was typed comes before one that only has it. */
const nearest = (q: string) => (a: { name: string }, b: { name: string }): number =>
  Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name);

const screen = (sections: LauncherSection[], empty: { title: string; text?: string }): LauncherAnswer =>
  ({ screen: "list", placeholder: "Find a project, person or shared page", search: "app", sections: sections.filter((s) => s.items.length), empty });

/** Why there is nothing to search, in words that say what to do. */
export type LauncherNothing = "personal" | "none" | "signedOut" | "notYou";
const NOTHING: Record<LauncherNothing, { title: string; text: string }> = {
  personal: { title: "This is a personal workspace", text: "It is not part of an organisation. Switch to a team workspace to search there." },
  none: { title: "No organisation here", text: "Your account is not in this workspace's organisation. Ask an admin for an invitation." },
  signedOut: { title: "You are signed out", text: "Sign in to your organisation again in Settings, under Accounts." },
  notYou: { title: "Nothing to show", text: "Only you can search your organisation, from Mini's own search." },
};
export const nothingScreen = (why: LauncherNothing): LauncherAnswer => screen([], NOTHING[why]);

/** The portal no longer knows this session. */
const signedOut = (e: unknown): boolean => {
  const x = e as { status?: unknown; code?: unknown } | null;
  return x?.status === 401 || x?.code === "unauthenticated" || x?.code === "unauthorized";
};

// ---------------------------------------------------------------- projects

interface Project { id: string; name: string; workspaceId: string; workspace: string; mine: boolean }

/** The organisation's workspaces and projects as this person's own tree has them; null when they are not in it. */
function treeOf(raw: unknown, org: string): { me: string; guest: boolean; workspaces: MeWorkspace[]; projects: Project[] } | null {
  const found = list(raw, "orgs").filter(isRecord).find((o) => idOf(o.id) === org);
  if (!found) return null;
  const projects: Project[] = [], workspaces: MeWorkspace[] = [];
  for (const w of list(found, "workspaces").filter(isRecord)) {
    const workspaceId = idOf(w.id), workspace = line(w.name, 80);
    if (!workspaceId) continue;
    const known: MeWorkspace = { id: workspaceId, name: workspace || "A workspace", role: "", projects: [] };
    workspaces.push(known);
    for (const p of list(w, "projects").filter(isRecord)) {
      const id = idOf(p.id), name = line(p.name, 160);
      if (!id || !name) continue;
      projects.push({ id, name, workspaceId, workspace, mine: typeof p.role === "string" && p.role !== "" });
      known.projects.push({ id, name, slug: "", role: "" } as MeWorkspace["projects"][number]);
    }
  }
  const user = isRecord(raw) && isRecord(raw.user) ? raw.user : {};
  return { me: idOf(user.id), guest: found.role === "guest", workspaces, projects };
}

/** Status and a manager's health by project, for the workspaces of the rows. A workspace that cannot say leaves its rows without. */
async function standings(rows: Project[], read: LauncherReads): Promise<Map<string, { status: unknown; health: unknown }>> {
  const ids = [...new Set(rows.map((r) => r.workspaceId))].slice(0, STATUS_READS);
  const answers = await Promise.all(ids.map((id) => read.projects(id).catch(() => null)));
  return new Map(answers.flatMap((a) => list(a, "projects")).filter(isRecord).map((p) => [idOf(p.id), { status: p.status, health: p.health }]));
}

function projectItem(p: Project, at: { status: unknown; health: unknown } | undefined, now: number): LauncherItem {
  const tone = (k: string) => (k === "ok" || k === "warn" || k === "danger" ? { tone: k as "ok" | "warn" | "danger" } : {});
  const tags: LauncherTag[] = [];
  // Most projects are active: only another standing is worth a tag.
  if (isStatus(at?.status) && at.status !== "active") tags.push({ text: STATUS_LABEL[at.status], ...tone(STATUS_KIND[at.status]) });
  if (isHealth(at?.health) && at.health !== "on_track" && HEALTH_LABEL[at.health] !== tags[0]?.text) tags.push({ text: HEALTH_LABEL[at.health], ...tone(HEALTH_KIND[at.health]) });
  const params = { section: "projects", project: p.id };
  return {
    id: `project:${p.id}`, title: p.name, icon: "folder", ...(p.workspace ? { subtitle: p.workspace } : {}), tags,
    actions: [
      { do: "open", title: "Open project", icon: "folder", view: "main", params },
      // A screen opens only its own app's views, so the Portal passes the person on to Board (launcherOpen.ts).
      { do: "open", title: "Open board", icon: "kanban", view: "main", params: { ...params, board: String(now) } },
    ],
  };
}

// ---------------------------------------------------------------- people

function peopleItems(raw: unknown, q: string, me: string, guest: boolean, now: number): LauncherItem[] {
  const rows = list(raw, "people").filter(isRecord).flatMap((p) => {
    const id = idOf(p.userId), email = line(p.email, 200), name = line(p.name, 160) || email;
    return id && name ? [{ id, name, email, about: line(p.title, 160) || (typeof p.role === "string" && p.role !== "member" ? roleWord(p.role) : "") }] : [];
  });
  return rows.sort(nearest(q)).slice(0, LAUNCHER_CAPS.people).map((p) => {
    const message: LauncherAction = { do: "open", title: "Write a message", icon: "mail", view: "main", params: { section: "messages", to: p.email || p.name, at: String(now) } };
    // A guest sees names and no more, so there is no page about a person to open.
    const open: LauncherAction = { do: "open", title: guest ? "Open People" : "Open person", icon: "user", view: "main", params: guest ? { section: "people" } : { section: "people", person: p.id } };
    const about = p.id === me ? "You" : p.about;
    return { id: `person:${p.id}`, title: p.name, icon: "user", ...(about ? { subtitle: about } : {}), actions: p.id === me ? [open] : guest ? [message, open] : [open, message] };
  });
}
const ROLE_WORD: Record<string, string> = { owner: "Owner", admin: "Admin", approver: "Approver", developer: "Developer", guest: "Guest" };
const roleWord = (role: string): string => (Object.hasOwn(ROLE_WORD, role) && ROLE_WORD[role]) || "";

// ---------------------------------------------------------------- shared pages and snapshots

function pageItems(raw: unknown, q: string, workspaces: MeWorkspace[]): LauncherItem[] {
  const shared = list(raw, "snapshots").filter(isRecord).flatMap((r) => {
    const m = snapshotMetaOf(r), title = line(m.title, 160);
    // The view reads the same param, so a row is only made for what it will open.
    const id = pageParam({ section: "shared", page: m.id });
    return id && title && !looksLikeSecret(title) ? [{ ...m, id, title, kind: typeof m.kind === "string" ? m.kind : "", authorName: line(m.authorName, 80) }] : [];
  });
  // Found by its title before found by its kind, who shared it or where.
  const titled = (m: { title: string }) => Number(m.title.toLowerCase().includes(q));
  return findSnapshots(shared, q, { workspaces }, () => "").sort((a, b) => titled(b) - titled(a)).slice(0, LAUNCHER_CAPS.pages).map((m) => {
    const kind = (SNAPSHOT_KINDS as string[]).includes(m.kind) ? snapshotLabel(m.kind) : "Shared item";
    return {
      id: `page:${m.id}`, title: m.title, icon: snapshotIcon(m.kind), subtitle: m.authorName ? `${kind}, shared by ${m.authorName}` : kind,
      actions: [{ do: "open", title: "Open", icon: "right", view: "main", params: { section: "shared", page: m.id } }],
    };
  });
}

// ---------------------------------------------------------------- the screen

/** `portal.launcher.search.v1` for the person, in the organisation `org`. */
export async function findScreen(input: unknown, org: string, read: LauncherReads, now = Date.now()): Promise<LauncherAnswer> {
  const q = isRecord(input) ? oneLine(input.query, QUERY_MAX).toLowerCase() : "";
  // Everything is asked at once; only a project's status waits, for the tree to say which workspaces the rows are in.
  const soft = (p: Promise<unknown>) => p.then((value) => ({ value, failed: false }), () => ({ value: null as unknown, failed: true }));
  const others = Promise.all(q ? [soft(read.people(q)), soft(read.snapshots())] : []);
  let raw: unknown;
  try { raw = await read.me(); } catch (e) { if (signedOut(e)) return nothingScreen("signedOut"); throw e; }
  const tree = treeOf(raw, org);
  if (!tree) return nothingScreen("none");

  const typed = words(q);
  const found = tree.projects
    .filter((p) => (typed.length ? typed.every((w) => `${p.name} ${p.workspace}`.toLowerCase().includes(w)) : p.mine))
    .sort(nearest(q)).slice(0, q ? LAUNCHER_CAPS.projects : LAUNCHER_CAPS.own);
  const [at, [people, pages]] = await Promise.all([standings(found, read), others]);
  // Finished and archived projects stay findable, after the ones that are going on.
  const closed = (p: Project) => { const s = at.get(p.id)?.status; return Number(isStatus(s) && isClosed({ status: s })); };
  const projects = [...found].sort((a, b) => closed(a) - closed(b)).map((p) => projectItem(p, at.get(p.id), now));
  if (!q) return screen([{ title: "Your projects", items: projects }], { title: "You are not in a project yet", text: "Type to find a project, a person or a shared page." });

  const sections: LauncherSection[] = [
    { title: "Projects", items: projects },
    { title: "People", items: peopleItems(people?.value, q, tree.me, tree.guest, now) },
    { title: "Shared", items: pageItems(pages?.value, q, tree.workspaces) },
  ];
  // A part that could not be read is never told as "no match".
  const missing = [people?.failed && "people", pages?.failed && "shared pages"].filter(Boolean).join(" and ");
  if (missing && !sections.some((s) => s.items.length)) return screen([], { title: `Could not look through ${missing}`, text: "Check your connection and try again." });
  if (missing) sections.push({ items: [{ id: "missing", title: `Could not look through ${missing}`, subtitle: "Try again in a moment.", icon: "info", actions: [{ do: "open", title: "Open Portal", view: "main" }] }] });
  return screen(sections, { title: "Nothing found", text: "Try a shorter name." });
}

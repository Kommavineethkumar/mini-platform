// "Find in your organisation" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): projects,
// then workspaces, then what teams work from (their boards, notes and files, teamItems.ts), then people, then shared pages and
// snapshots of the organisation the person is in, across every workspace they can see. With nothing typed: their own projects. Data only: Mini draws it.
//
// Who gets rows: only the person, through Mini's own search (`asksAsPerson`). An agent run, another app and an outside agent
// hear nothing here, so this is no new way to read an organisation's directory. The portal applies the person's own rights to
// every read, so a row is never more than they could open in the Portal.
//
// Pure apart from the reads passed in. What teammates wrote (names, titles) is checked field by field and drawn as text.
import type { LauncherAction, LauncherAnswer, LauncherItem, LauncherSection, LauncherTag } from "@mini/types";
import { appNameFromId, isMiniAppId, noteAppNames } from "@mini/types/appNames";
import { itemLink } from "@mini/types/itemLink";
import { launcherLineOk } from "@mini/types/launcher";
import { looksLikeSecret } from "./approvalCard";
import { SNAPSHOT_KINDS, findSnapshots, snapshotIcon, snapshotLabel, snapshotMetaOf } from "./collab";
import type { Place } from "./itemDiscussions";
import { pageParam } from "./orgPages";
import { isAdminRole } from "./perms";
import { foundBy, foundWords } from "./profile";
import { HEALTH_KIND, HEALTH_LABEL, STATUS_KIND, STATUS_LABEL, canPostUpdate, isClosed, isHealth, isStatus, looksOnly } from "./projects";
import { TEAM_PLACES, inTurn, isProject, isWith, itemAt, itemWords, placesOf, teamItems, type NamedPlace, type TeamItem } from "./teamItems";
import type { MeWorkspace } from "./types";
import { bare, byWords, plural } from "./util";
import { oneLine } from "./widgets";

export const LAUNCHER_SEARCH = "portal.launcher.search.v1";
/** Rows of each kind: a found thing is a word or two away, so a long list is no help. */
export const LAUNCHER_CAPS = { own: 20, projects: 8, workspaces: 4, team: 6, people: 6, pages: 6 } as const;
/** Workspaces one answer asks for project status. */
export const STATUS_READS = 6;
/** Workspaces and projects whose shared items are read at the same time. */
export const TEAM_AT_ONCE = 4;
/** How long the rest of an answer waits for them. What came back by then is shown, and the host's short memory has it for the next letter typed. */
export const TEAM_WAIT_MS = 2_500;
/** One letter is in most titles, and would read every workspace for nothing. */
const TEAM_LETTERS = 2;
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
  /** The team shelf of a workspace or project, or its index of discussions, as Mini keeps them. */
  room(place: Place, room: "shelf" | "items"): Promise<unknown>;
  /** The apps here, by id and by the name they have now. Read only when a row is in an app that Mini did not make. */
  apps?(): Promise<unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (raw: unknown, key: string): unknown[] => { const v = isRecord(raw) ? raw[key] : raw; return Array.isArray(v) ? v : []; };
const idOf = (v: unknown): string => { const id = typeof v === "string" ? bare(v) : ""; return ID.test(id) ? id : ""; };
/** One visible line, or "" for text that draws nothing. */
const line = (v: unknown, max: number): string => { const t = oneLine(v, max); return launcherLineOk(t, max * 2) ? t : ""; };
const words = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);
/** A name that starts with what was typed comes before one that only has it. */
const nearest = (q: string) => (a: { name: string }, b: { name: string }): number =>
  Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) || byWords(a.name, b.name);

const screen = (sections: LauncherSection[], empty: { title: string; text?: string }): LauncherAnswer =>
  ({ screen: "list", placeholder: "Find a project, board, note or person", search: "app", sections: sections.filter((s) => s.items.length), empty });

/** Why there is nothing to search, in words that say what to do. */
export type LauncherNothing = "personal" | "none" | "signedOut" | "notYou";
const NOTHING: Record<LauncherNothing, { title: string; text: string }> = {
  personal: { title: "This is a personal workspace", text: "It is not part of an organisation. Switch to a team workspace to search there." },
  none: { title: "No organisation here", text: "Your account is not in this workspace's organisation. Ask an admin for an invitation." },
  signedOut: { title: "You are signed out", text: "Sign in to your organisation again in Settings › Accounts." },
  notYou: { title: "Nothing to show", text: "Only you can search your organisation, from Mini's own search." },
};
export const nothingScreen = (why: LauncherNothing): LauncherAnswer => screen([], NOTHING[why]);

/** The portal no longer knows this session. */
const signedOut = (e: unknown): boolean => {
  const x = e as { status?: unknown; code?: unknown } | null;
  return x?.status === 401 || x?.code === "unauthenticated" || x?.code === "unauthorized";
};

// ---------------------------------------------------------------- projects

interface Project { id: string; name: string; workspaceId: string; workspace: string; mine: boolean; /** They may post a check-in there; the Portal's own view and the portal check again. */ posts: boolean }

interface Tree { me: string; guest: boolean; workspaces: MeWorkspace[]; projects: Project[] }

/** The organisation's workspaces and projects as this person's own tree has them; null when they are not in it. */
function treeOf(raw: unknown, org: string): Tree | null {
  const found = list(raw, "orgs").filter(isRecord).find((o) => idOf(o.id) === org);
  if (!found) return null;
  const projects: Project[] = [], workspaces: MeWorkspace[] = [];
  const role = typeof found.role === "string" ? found.role : "", orgAdmin = isAdminRole(role);
  for (const w of list(found, "workspaces").filter(isRecord)) {
    const workspaceId = idOf(w.id), workspace = line(w.name, 80);
    if (!workspaceId) continue;
    const known: MeWorkspace = { id: workspaceId, name: workspace || "A workspace", role: "", projects: [] };
    workspaces.push(known);
    for (const p of list(w, "projects").filter(isRecord)) {
      const id = idOf(p.id), name = line(p.name, 160);
      if (!id || !name) continue;
      const mine = typeof p.role === "string" && p.role !== "";
      const pRole = mine ? String(p.role) : undefined, around = !p.sharedFrom && typeof w.role === "string" ? w.role : undefined;
      const posts = canPostUpdate({ kind: "project", member: mine, manages: orgAdmin || around === "admin", role: looksOnly(pRole, around, orgAdmin) ? "viewer" : null }, role);
      projects.push({ id, name, workspaceId, workspace, mine, posts });
      known.projects.push({ id, name, slug: "", role: "", ...(p.sharedFrom ? { sharedFrom: line(p.sharedFrom, 80) } : {}) } as MeWorkspace["projects"][number]);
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
      ...(p.posts ? [{ do: "open", title: "Check in…", icon: "flag", view: "main", params: { ...params, checkin: String(now) } } satisfies LauncherAction] : []),
    ],
  };
}

// ---------------------------------------------------------------- workspaces

/** Found by its own name only: a project in it has a row of its own. Opens the workspace's Home. */
function workspaceItems(q: string, workspaces: readonly MeWorkspace[]): LauncherItem[] {
  const typed = words(q);
  return workspaces.filter((w) => typed.every((t) => w.name.toLowerCase().includes(t))).sort(nearest(q)).slice(0, LAUNCHER_CAPS.workspaces).map((w) => ({
    id: `workspace:${w.id}`, title: w.name, icon: "layers", subtitle: w.projects.length ? `Workspace, ${plural(w.projects.length, "project")}` : "Workspace",
    actions: [{ do: "open", title: "Open workspace", icon: "layers", view: "main", params: { section: "projects", workspace: w.id } }],
  }));
}

// ---------------------------------------------------------------- people

function peopleItems(raw: unknown, q: string, me: string, guest: boolean, now: number): LauncherItem[] {
  const rows = list(raw, "people").filter(isRecord).flatMap((p) => {
    const id = idOf(p.userId), email = line(p.email, 200), name = line(p.name, 160) || email;
    // What they can help with or speak, where that is what was typed: it says why they are in the list.
    const by = guest ? undefined : foundBy(p.found), found = by ? line(foundWords(by), 160) : "";
    return id && name ? [{ id, name, email, found: looksLikeSecret(found) ? "" : found, guest: p.role === "guest", about: line(p.title, 160) || (typeof p.role === "string" && p.role !== "member" ? roleWord(p.role) : "") }] : [];
  });
  const typed = words(q), named = (r: { name: string }) => Number(typed.every((w) => r.name.toLowerCase().includes(w)));
  const near = nearest(q);
  return rows.sort((a, b) => named(b) - named(a) || near(a, b)).slice(0, LAUNCHER_CAPS.people).map((p) => {
    const message: LauncherAction = { do: "open", title: "Write a message", icon: "mail", view: "main", params: { section: "messages", to: p.email || p.name, at: String(now) } };
    // A guest sees names and no more, so there is no page about a person to open, and the Portal takes no message from them.
    const open: LauncherAction = { do: "open", title: guest ? "Open People" : "Open person", icon: "user", view: "main", params: guest ? { section: "people" } : { section: "people", person: p.id } };
    // Their sheet knows the boards both work on, and only then opens the form. A guest is given nothing.
    const give: LauncherAction[] = p.guest ? [] : [{ do: "open", title: "Give a task…", icon: "check", view: "main", params: { section: "people", person: p.id, give: String(now) } }];
    const about = [p.id === me ? "You" : p.about, p.found].filter(Boolean).join(" · ");
    return { id: `person:${p.id}`, title: p.name, icon: "user", ...(about ? { subtitle: about } : {}), actions: p.id === me || guest ? [open] : [open, message, ...give] };
  });
}
const ROLE_WORD: Record<string, string> = { owner: "Owner", admin: "Admin", approver: "Approver", developer: "Developer", guest: "Guest" };
const roleWord = (role: string): string => (Object.hasOwn(ROLE_WORD, role) && ROLE_WORD[role]) || "";

// ---------------------------------------------------------------- what teams work from

/** The shared items of these places, as the Portal lists them. `part`: some of it could not be read, or not in time. */
async function teamsWork(places: readonly NamedPlace[], me: string, read: LauncherReads): Promise<{ items: TeamItem[]; part: boolean }> {
  const items: TeamItem[] = [], at = { failed: false, late: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fail = () => { at.failed = true; return null; };
  const all = inTurn(places, TEAM_AT_ONCE, async ({ place }) => {
    const [shelf, talks] = await Promise.all([read.room(place, "shelf").catch(fail), read.room(place, "items").catch(fail)]);
    if (!at.late) items.push(...teamItems({ shelf, items: talks }, place, me));
  }, () => !at.late).catch(fail);
  await Promise.race([all, new Promise<void>((done) => { timer = setTimeout(() => { at.late = true; done(); }, TEAM_WAIT_MS); })]);
  clearTimeout(timer);
  return { items, part: at.failed || at.late };
}

/** `listed`: the projects that have a row already, so one that is also discussed is not there twice unless it is with the person. */
function teamRows(items: readonly TeamItem[], q: string, tree: Tree, listed: readonly Project[], now: number): LauncherItem[] {
  const typed = words(q);
  const rows = items.flatMap((item) => {
    const { place } = item, title = line(item.title, 160), mine = isWith(item, tree.me), app = line(appNameFromId(item.app), 80);
    const where = (place.kind === "project" ? tree.projects : tree.workspaces).find((x) => x.id === place.id)?.name ?? "";
    // Its app and place help to tell things apart, but alone they would list everything a project has.
    const own = `${title} ${item.kept?.note ?? ""}`.toLowerCase(), about = `${own} ${app} ${where}`.toLowerCase();
    if (!title || looksLikeSecret(title) || !typed.some((w) => own.includes(w)) || !typed.every((w) => about.includes(w))) return [];
    if (!mine && listed.some((p) => isProject(item, p.id))) return [];
    // The one Mini link a row may hold: it names the item and its place, and Mini checks both again when it is pressed.
    const url = itemLink({ app: item.app, key: item.key, ...(item.view ? { view: item.view } : {}), ...(place.kind === "project" ? { workspace: place.workspaceId, project: place.id } : { workspace: place.id }) });
    return url ? [{ item, title, mine, app, where, url, name: title.toLowerCase() }] : [];
  });
  const titled = (r: { name: string }) => Number(typed.every((w) => r.name.includes(w))) + Number(r.name.startsWith(q));
  return rows.sort((a, b) => Number(b.mine) - Number(a.mine) || titled(b) - titled(a) || itemAt(b.item, now) - itemAt(a.item, now))
    .slice(0, LAUNCHER_CAPS.team).map(({ item, title, app, where, url }) => {
      const said = line(itemWords(item, tree.me), 120), at = [app, where].filter(Boolean).join(" · ");
      // A teammate's own line stays as they wrote it; Mini's words go on in the same sentence.
      const fact = !said || looksLikeSecret(said) ? "" : !item.with && item.kept?.note ? ` · ${said}` : `, ${said.charAt(0).toLowerCase()}${said.slice(1)}`;
      return { id: `team:${item.place.kind}/${item.place.id}:${item.id}`, title, icon: item.kept ? "pin" : "chat", subtitle: at + fact, actions: [{ do: "link", title: `Open in ${app}`, icon: "right", url }] };
    });
}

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
  const places = [...q].length >= TEAM_LETTERS ? placesOf(tree.workspaces) : [], asked = places.slice(0, TEAM_PLACES);
  const [at, [people, pages], team] = await Promise.all([standings(found, read), others, teamsWork(asked, tree.me, read)]);
  // An app made in Builder may have a new name, which its id doesn't say.
  if (read.apps && team.items.some((i) => !isMiniAppId(i.app))) noteAppNames(await read.apps().catch(() => null));
  // Finished and archived projects stay findable, after the ones that are going on.
  const closed = (p: Project) => { const s = at.get(p.id)?.status; return Number(isStatus(s) && isClosed({ status: s })); };
  const projects = [...found].sort((a, b) => closed(a) - closed(b)).map((p) => projectItem(p, at.get(p.id), now));
  if (!q) return screen([{ title: "Your projects", items: projects }], { title: "You are not in a project yet", text: "Type to find a project, a person, or a board or note your teams work from." });

  const sections: LauncherSection[] = [
    { title: "Projects", items: projects },
    { title: "Workspaces", items: workspaceItems(q, tree.workspaces) },
    { title: "With your teams", items: teamRows(team.items, q, tree, found, now) },
    { title: "People", items: peopleItems(people?.value, q, tree.me, tree.guest, now) },
    { title: "Shared", items: pageItems(pages?.value, q, tree.workspaces) },
  ];
  // A part that could not be read is never told as "no match".
  const missing = [people?.failed && "people", pages?.failed && "shared pages", team.part && "all of your teams' boards and notes"].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1");
  if (missing && !sections.some((s) => s.items.length)) return screen([], { title: `Could not look through ${missing}`, text: "Check your connection and try again." });
  if (missing) sections.push({ items: [{ id: "missing", title: `Could not look through ${missing}`, subtitle: "Try again in a moment.", icon: "info", actions: [{ do: "open", title: "Open Portal", view: "main" }] }] });
  const some = places.length > asked.length ? ` Boards and notes were looked for in the first ${asked.length} of your ${places.length} workspaces and projects.` : "";
  return screen(sections, { title: "Nothing found", text: `Try a shorter name.${some}` });
}

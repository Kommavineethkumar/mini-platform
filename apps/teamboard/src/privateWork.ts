// Linked work that only this person can open: a file, a PDF, a chat, one of their apps, an event, or something in an app Board
// knows nothing about. Nobody else on a team's board could open it, and a path or the name of a chat is nobody else's business,
// so these links stay in Board's own `storage.kv` on this device, one list for each account and board. They are never put in the
// board's room and never sent to the portal. So is a person's own note, which their team never had (findWork.ts). Pure: what is read, how it is kept, and the words; usePrivateWork.ts keeps it.
import { parseKeptOpen } from "@mini/sdk/kept";
import { sha256Hex } from "@mini/sdk/sha256";
import { SHARED_PARAM } from "@mini/types/sharedItem";
import { cannotRead } from "./boardParts";
import { bare } from "./core";
import type { Ctx } from "./core";
import { FULL_TASK, TASK_ID, WORK_APPS, WORK_PER_TASK, isAppId, isTitle, madeBack, only, openAt, openWork, readBack, rec, siteOf, wayTo, workKey } from "./linkedWork";
import type { MadeBack, OpenHost, Work, WorkApp, WorkLink } from "./linkedWork";
import type { KvStore } from "./personal";
import { isDay } from "./plan";

/** `app` is the id Mini gave for the sender, never one from the data. `back` opens the thing again in that app. */
export interface PrivateWork { app: string; title: string; back: { view: string; params: Record<string, unknown> } }
export interface PrivateLink extends PrivateWork { key: string; task: string; at: number }
export type AnyWork = Work | PrivateWork;
export type AnyLink = WorkLink | PrivateLink;
export const isPrivate = <W extends AnyWork>(w: W): w is Extract<W, PrivateWork> => "app" in w;

/** The most private links one board keeps on this device. */
export const PRIVATE_PER_BOARD = 200;
export const FULL_PRIVATE = `This board holds ${PRIVATE_PER_BOARD} links that only you see. Remove some that are no longer needed, then try again.`;

export { isAppId };
export const BOARD = "dev.mini.teamboard";

/** The event of Schedule a link of either kind is about, or null. */
export function eventOf(w: AnyWork): string | null {
  if (!isPrivate(w)) return "eventId" in w.back ? w.back.eventId : null;
  const id = w.app === WORK_APPS.schedule.id ? w.back.params.eventId : null;
  return typeof id === "string" ? id : null;
}
/** The record of a made app that a link of either kind is about, or null. */
export function recordOf(w: AnyWork): MadeBack | null {
  if (!isPrivate(w)) return "key" in w.back ? w.back : null;
  return w.back.view === "main" && only(w.back.params, [SHARED_PARAM]) ? madeBack(w.app, w.back.params[SHARED_PARAM]) : null;
}
/** What both kinds of link can be about, and the team may have added already. */
const aboutBoth = (w: AnyWork): string | null => { const id = eventOf(w), r = id === null ? recordOf(w) : null; return id ?? (r && `${r.app} ${r.key}`); };
/** Whether the board already shares the event or the record that a private link is about. Then the shared one says it all. */
export const sharedToo = (w: PrivateWork, there: readonly AnyLink[] | undefined): boolean => {
  const about = aboutBoth(w);
  return about !== null && !!there?.some((l) => !isPrivate(l) && aboutBoth(l) === about);
};

type Params = Record<string, unknown>;
const matches = (v: unknown, rule: RegExp): v is string => typeof v === "string" && rule.test(v);
/** The portal's own id of a workspace, a project or an organisation, without the account before it. */
const PLACE_ID = /^[A-Za-z0-9._:-]{1,200}$/;
const count = (v: unknown, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= max;

const PATH_MAX = 1024;
// biome-ignore lint/suspicious/noTemplateCurlyInString: Mini's name for the workspace folder, not a template
const WORKSPACE = "${workspace}/";
/**
 * A place in the workspace folder, written from that folder (`docs/plan.md`), as Files, Editor and Reader read it. Null for a full
 * path, a drive, any step up (`..`), and a path that is not written plainly.
 */
export function insidePath(v: unknown): string | null {
  if (typeof v !== "string" || v.length > PATH_MAX || /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\\]/u.test(v)) return null;
  const path = v.startsWith(WORKSPACE) ? v.slice(WORKSPACE.length) : v;
  if (!path || path !== path.trim() || /^(?:\/|~\/|[a-z]:|\$\{)/i.test(path)) return null;
  return path.split("/").some((part) => part === "" || part === "." || part === "..") ? null : path;
}

interface Known { name: string; icon: string; /** The view params, exactly as that app reads them; null for anything else. */ read: (p: Params) => Params | null; /** What makes it the same thing, when that is less than all of `read`. */ thing?: (p: Params) => Params }
const pathOnly = ({ path }: Params): Params => ({ path });
/** An app whose things a team can open too, for one the team does not have: a personal note, or any of them for someone who can only view the board. */
const alsoShared = (from: WorkApp): Known => ({ name: WORK_APPS[from].name, icon: WORK_APPS[from].icon, read: (p) => { const back = readBack(from, p); return back && { ...back }; } });
/** The apps whose view params Board knows. Each rule follows that app's own reader, named beside it. */
const KNOWN: Record<string, Known> = {
  "dev.mini.notes": alsoShared("notes"),
  "dev.mini.canvas": alsoShared("canvas"),
  "dev.mini.browser": { ...alsoShared("browser"), thing: ({ url }) => ({ url }) },
  // apps/files/src/App.tsx goTo: a file is `path`, a folder is `folder`; or a handle that names no place (apps/files/src/handle/ref.ts)
  "dev.mini.files": { name: "Files", icon: "folder", read: (p) => {
    if ("ref" in p) return only(p, ["ref"]) && matches(p.ref, /^f_[0-9a-f]{16}$/) ? { ref: p.ref } : null;
    const key = "folder" in p ? "folder" : "path", at = insidePath(p[key]);
    return at && only(p, [key]) ? { [key]: at } : null;
  } },
  // apps/editor/src/App.tsx openParams
  "dev.mini.editor": { name: "Editor", icon: "code", thing: pathOnly, read: (p) => {
    const path = insidePath(p.path);
    return path && only(p, ["path", "line"]) && (p.line === undefined || count(p.line, 10_000_000)) ? { path, ...(p.line !== undefined ? { line: p.line } : {}) } : null;
  } },
  // apps/reader/src/policy.ts openTarget, requirePdfPath
  "dev.mini.reader": { name: "Reader", icon: "book", thing: pathOnly, read: (p) => {
    const path = insidePath(p.path);
    return path && /\.pdf$/i.test(path) && only(p, ["path", "page"]) && (p.page === undefined || count(p.page, 100_000)) ? { path, ...(p.page !== undefined ? { page: p.page } : {}) } : null;
  } },
  // apps/agent/src/core/chatLink.ts CHAT_LINK_RULES. No other param: words for its message box are never kept.
  "dev.mini.agent": { name: "Agent", icon: "agent", read: (p) => (only(p, ["conversationId"]) && matches(p.conversationId, /^[A-Za-z0-9_-]{1,64}$/) ? { conversationId: p.conversationId } : null) },
  // apps/builder/src/core/handoff.ts projectParam
  "dev.mini.builder": { name: "Builder", icon: "box", read: (p) => (only(p, ["project"]) && matches(p.project, /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/) ? { project: p.project } : null) },
  // apps/schedule/src/openAt.ts readEventAt
  // A task on another board this person copied to or from (copyTo.ts). Only an organisation's board: nothing here can name a
  // personal one. Board writes these itself; no app can send one (`mayLink`).
  [BOARD]: { name: "Board", icon: "kanban", thing: ({ task }) => ({ task }), read: (p) => {
    const { task, account, org, workspace, project } = p;
    if (!only(p, ["task", "account", "org", "workspace", "project"]) || !matches(task, TASK_ID) || !matches(account, PLACE_ID) || !matches(org, PLACE_ID) || !matches(workspace, PLACE_ID)) return null;
    if (project !== undefined && !matches(project, PLACE_ID)) return null;
    return { task, account, org, workspace, ...(project !== undefined ? { project } : {}) };
  } },
  "dev.mini.schedule": { name: "Schedule", icon: "cal", read: (p) => (only(p, ["eventId", "day"]) && matches(p.eventId, /^[^\s\p{Cc}]{1,256}$/u) && typeof p.day === "string" && isDay(p.day) ? { eventId: p.eventId, day: p.day } : null) },
};
const known = (app: string): Known | undefined => (Object.hasOwn(KNOWN, app) ? KNOWN[app] : undefined);

/** The way back into `app`, read strictly: exactly for an app Board knows, and as small plain JSON for any other. */
export function readPrivateBack(app: string, v: unknown): PrivateWork["back"] | null {
  const open = parseKeptOpen(v), rule = known(app);
  if (!open) return null;
  const params = open.params ?? {};
  if (!rule) return { view: open.view, params };
  const read = open.view === "main" ? rule.read(params) : null;
  return read && { view: "main", params: read };
}

/** `v` with every key in order, so the same params written another way are the same text. */
const inOrder = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(inOrder);
  const r = rec(v);
  return r ? Object.fromEntries(Object.keys(r).sort().map((k) => [k, inOrder(r[k])])) : v;
};
/** What makes two links the same thing: the file (at whatever line), the PDF (at whatever page), or the whole of the params. */
export const privateThing = (w: Pick<PrivateWork, "app" | "back">): string => `${w.app} ${JSON.stringify([w.back.view, inOrder(known(w.app)?.thing?.(w.back.params) ?? w.back.params)])}`;
/** The key a link of `w` on `task` has. A private one is never written in the room, so the two can not be taken for each other. */
export const keyOf = (task: string, w: AnyWork): string => (isPrivate(w) ? `p:${task}:${sha256Hex(privateThing(w)).slice(0, 16)}` : workKey(task, w));

/** The link to keep; null when the task's id cannot be part of one. */
export const privateLinkOf = (task: string, w: PrivateWork, at: number): PrivateLink | null =>
  (TASK_ID.test(task) ? { key: keyOf(task, w), task, app: w.app, title: w.title, back: w.back, at } : null);

// ---- kept on this device

/** One list for each person's account and each board. The account is in it because a workspace can be opened with another one. */
export const privateKey = (ctx: Pick<Ctx, "account" | "workspace" | "project">): string =>
  `teamboard.links.v1:${[bare(ctx.account) || "device", bare(ctx.workspace) || "default", bare(ctx.project) || "workspace"].map(encodeURIComponent).join(":")}`;

function readOne(v: unknown): PrivateLink | null {
  const r = rec(v);
  if (!r || !isAppId(r.app) || !isTitle(r.title) || typeof r.task !== "string" || typeof r.at !== "number" || !Number.isFinite(r.at)) return null;
  const back = readPrivateBack(r.app, r.back);
  return back && privateLinkOf(r.task, { app: r.app, title: r.title, back }, r.at);
}
/** What is kept, as it can be trusted: anything unexpected is left out. */
export function readPrivate(raw: unknown): PrivateLink[] {
  const r = rec(raw), out = new Map<string, PrivateLink>();
  for (const v of r?.v === 1 && Array.isArray(r.links) ? r.links : []) {
    const link = readOne(v);
    if (link && !out.has(link.key) && out.size < PRIVATE_PER_BOARD) out.set(link.key, link);
  }
  return [...out.values()];
}
const kept = (links: readonly PrivateLink[]) => ({ v: 1, links: links.map(({ key: _key, ...link }) => link) });

/** With one more link, or the same list when it is there. Throws in words when there is no room. */
export function withPrivate(links: readonly PrivateLink[], link: PrivateLink): readonly PrivateLink[] {
  if (links.some((l) => l.key === link.key)) return links;
  if (links.filter((l) => l.task === link.task).length >= WORK_PER_TASK) throw new Error(FULL_TASK);
  if (links.length >= PRIVATE_PER_BOARD) throw new Error(FULL_PRIVATE);
  return [...links, link];
}

/** One change over what is stored now. A write of another window in between is kept: the change is made again on top of it. */
export async function changePrivate(store: KvStore, key: string, edit: (links: readonly PrivateLink[]) => readonly PrivateLink[]): Promise<readonly PrivateLink[]> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const raw = await store.get(key), was = readPrivate(raw), next = edit(was);
    if (next === was) return was;
    const o = rec(raw);
    if (raw !== undefined && raw !== null && (o?.v !== 1 || !Array.isArray(o.links))) throw cannotRead("The links only you see");
    // One that could not be read stays with the rest.
    const all = { v: 1, links: [...kept(next).links, ...(Array.isArray(o?.links) ? o.links : []).filter((v: unknown) => v !== null && !readOne(v))] };
    if (store.compareExchange) {
      try { if (await store.compareExchange(key, raw ?? undefined, all)) return next; continue; }
      catch (e) { if ((e as { code?: unknown })?.code !== "unsupported") throw e; }
    }
    await store.set(key, all);
    return next;
  }
  throw new Error("These links kept changing in another window. Try again.");
}

// ---- shown together with the shared ones

export type AnyLinksByTask = ReadonlyMap<string, readonly AnyLink[]>;
const oldestFirst = (a: AnyLink, b: AnyLink) => a.at - b.at || (a.key < b.key ? -1 : 1);
/** Both kinds by task, oldest first. An event or a record that is there both ways is one row, the shared one. */
export function allLinks(shared: AnyLinksByTask, mine: readonly PrivateLink[]): AnyLinksByTask {
  if (!mine.length) return shared;
  const out = new Map<string, AnyLink[]>([...shared].map(([task, links]) => [task, [...links]]));
  for (const link of mine) {
    const list = out.get(link.task);
    if (sharedToo(link, list)) continue;
    if (list) list.push(link); else out.set(link.task, [link]);
  }
  for (const list of out.values()) list.sort(oldestFirst);
  return out;
}

/** What apps are called now, by id, as Mini lists them. */
export type AppNames = ReadonlyMap<string, string>;
export function appNames(rows: unknown): AppNames {
  return new Map((Array.isArray(rows) ? rows : []).flatMap((row) => { const r = rec(row); return r && isAppId(r.id) && isTitle(r.name) ? [[r.id, r.name] as const] : []; }));
}
/** How a link's app looks: its id (for its own icon), a stand-in icon, its name now, and for a page its site. */
export interface WorkFace { app: string; icon: string; name: string; site?: string }
export function faceOf(w: AnyWork, names: AppNames): WorkFace {
  if (isPrivate(w)) {
    const k = known(w.app), at = w.app === WORK_APPS.browser.id && typeof w.back.params.url === "string" ? siteOf(w.back.params.url) : "";
    return { app: w.app, icon: k?.icon ?? "box", name: names.get(w.app) ?? k?.name ?? "Another app", ...(at ? { site: at } : {}) };
  }
  const app = wayTo(w), site = "url" in w.back ? siteOf(w.back.url) : "";
  return { app: app.id, icon: app.icon, name: names.get(app.id) ?? app.name, ...(site ? { site } : {}) };
}

/** A task on another board, in a pane beside this one. An older Mini goes there instead. */
export function openOnItsBoard({ task, account, org, workspace, project }: Params, open: OpenHost["openView"]): void {
  open({ app: BOARD, view: "main", params: { task }, beside: true,
    context: { account: String(account), org: String(org), workspace: `${account}/${workspace}`, ...(project !== undefined ? { project: String(project) } : {}) } });
}

export const openAny = (w: AnyWork, host: OpenHost): Promise<string | null> =>
  (isPrivate(w) && w.app === BOARD ? Promise.resolve(w.back.params).then((at) => { openOnItsBoard(at, host.openView); return null; })
    : isPrivate(w) ? openAt({ app: w.app, name: known(w.app)?.name ?? "The app this is in", view: w.back.view, params: { ...w.back.params } }, host) : openWork(w, host));

export const ONLY_YOU = "Only you will see this link.";
export const TEAM_SEES = "Everyone on this board will see its title and address.";
/** For an event: the same words elsewhere in Schedule make a link that only the person sees. */
export const TEAM_SEES_EVENT = "Everyone on this board will see its title and when it is.";

/** Whether a link may belong to `app`: any app but Board itself, whose tasks are not linked to tasks this way. */
export const mayLink = (app: unknown): app is string => isAppId(app) && app !== BOARD;

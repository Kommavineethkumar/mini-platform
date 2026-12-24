// "Kept on Home" (labs.keptOnHome, docs/design/home.md), the pure part: the things a person keeps on the home page, from any app and
// any of their workspaces, in one order of their own. No signals and no storage here (state/homeKeptStore.ts owns those).
//
// It only ever points, as a project does, and may hold exactly what a project may (`itemOf`): never a private tab, and never sign-in
// details in an address. Each workspace's things are a file of their own, so nothing of a team's is in a personal one's.
import type { Context, ContextsTree } from "@mini/types";
import { plainName } from "@mini/types/projectNames";
import type { Place } from "./acrossDay";
import { AGENT_APP, EDITOR_APP, FILES_APP, hitTarget, NOTES_APP, TEAMBOARD_APP, type CrossKind, type HitTarget } from "./crossSearch";
import { BROWSER_APP } from "./intentTile";
import { followItems, heldBy, holds, itemKey, itemOf, parseItem, type Held, type ProjectItem } from "./projects";
import type { SbEntry } from "./sidebarModel";
import { orderedWorkspaces } from "./workspaceStepModel";

export interface KeptItem extends ProjectItem {
  /** Its place among everything kept, across workspaces: the lowest first. */
  order: number;
  /** What the person wrote about it. */
  line?: string;
  /** The team's project the window was in, whose own space the thing is in. */
  project?: string;
}
export interface KeptFile { /** The account the workspace belongs to, so its things can go with it. */ account?: string; items: readonly KeptItem[]; /** Saved by a newer Mini, or damaged: never written over. */ locked: boolean }
/** What is kept, by workspace. */
export type KeptFiles = ReadonlyMap<string, KeptFile>;

export const KEPT_VERSION = 1;
/** Things of one workspace. */
export const KEPT_MAX = 24;
/** Rows in sight before "Show more". */
export const KEPT_SHOWN = 5;
export const LINE_MAX = 80;

const cleanLine = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, LINE_MAX);
/** The same id can be in a workspace and in a project of it, so the place is part of the key. */
const keyIn = (ws: string, i: KeptItem): string => [ws, i.project ?? "", itemKey(i)].join("\n");

// ---------------------------------------------------------------- what is on the page

export interface KeptRow extends Held<KeptItem> { key: string; place: Place }

/** Things kept in the very place `context` is, a workspace or a project of it. */
export const keptIn = (files: KeptFiles, context: Context | null | undefined): KeptItem[] =>
  (context ? files.get(context.workspace)?.items ?? [] : []).filter((i) => (i.project ?? "") === (context?.project ?? ""));

/** Every row in the person's order, with the sidebar's row for what is listed now. One that is private or hidden now is left out. */
export function keptRows(files: KeptFiles, tree: ContextsTree | null | undefined, active: Context | null | undefined, entries: readonly SbEntry[]): KeptRow[] {
  const live = new Map(heldBy({ items: keptIn(files, active) }, entries).map((h) => [h.item, h.live] as const));
  const projects = new Map((tree?.accounts ?? []).flatMap((a) => a.orgs.flatMap((o) => o.workspaces.flatMap((w) => w.projects.map((p) => [`${w.id}\n${p.id}`, p.name] as const)))));
  return orderedWorkspaces(tree).flatMap(({ context, label }) => (files.get(context.workspace)?.items ?? []).map((item): KeptRow => {
    const ws = context.workspace, name = plainName(label, 60) || "Workspace", project = item.project ? plainName(projects.get(`${ws}\n${item.project}`), 60) : "";
    const place: Place = {
      key: `${ws}|${item.project ?? ""}`, context: item.project ? { ...context, project: item.project } : context, name: project ? `${name}, ${project}` : name,
      here: active?.workspace === ws && (active.project ?? "") === (item.project ?? ""),
    };
    return { key: keyIn(ws, item), item, live: live.get(item) ?? null, place };
  })).filter((r) => !r.live?.private && !r.live?.redacted).sort((a, b) => a.item.order - b.item.order || b.item.addedAt - a.item.addedAt);
}

const KIND: Readonly<Record<string, CrossKind>> = { [NOTES_APP]: "note", [AGENT_APP]: "chat", [TEAMBOARD_APP]: "task", [FILES_APP]: "recent", [EDITOR_APP]: "recent" };
/** The view that shows this very thing in a workspace that is not in front, or null for an app that has no such address. */
export function keptTarget(i: ProjectItem): HitTarget | null {
  if (i.kind === "tab") return i.url ? { appId: BROWSER_APP, params: { url: i.url } } : null;
  const kind = i.appId === AGENT_APP && i.kind !== "chat" ? undefined : KIND[i.appId];
  return kind ? hitTarget({ id: i.id, ref: i.id, kind, title: i.title, appId: i.appId }, () => false) : null;
}

// ---------------------------------------------------------------- edits (each returns the same map when nothing changed)

function put(files: KeptFiles, ws: string, items: readonly KeptItem[]): KeptFiles {
  const f = files.get(ws);
  return !f || f.locked || f.items === items ? files : new Map(files).set(ws, { ...f, items });
}

/** Keep rows of the place in front, on top of the others. One that is there already, or may not be kept, changes nothing. */
export function keepRows(files: KeptFiles, at: Context, rows: readonly SbEntry[], now: number): { files: KeptFiles; added: string[]; /** Left out because the workspace is full. */ full: number } {
  const f = files.get(at.workspace), had = keptIn(files, at), add: KeptItem[] = [];
  let full = 0;
  for (const e of rows) {
    const i = itemOf(e, now);
    if (!f || f.locked || !i || holds({ items: [...had, ...add] }, e)) continue;
    if (f.items.length + add.length >= KEPT_MAX) full++;
    else add.push({ ...i, order: 0, ...(at.project ? { project: at.project } : {}) });
  }
  if (!f || !add.length) return { files, added: [], full };
  const top = Math.min(0, ...[...files.values()].flatMap((x) => x.items.map((i) => i.order))) - add.length;
  const items = add.map((i, n) => ({ ...i, order: top + n }));
  return { files: put(files, at.workspace, [...f.items, ...items]), added: items.map((i) => keyIn(at.workspace, i)), full };
}

const edit = (files: KeptFiles, r: Pick<KeptRow, "key" | "place">, f: (items: readonly KeptItem[], at: number) => readonly KeptItem[]): KeptFiles => {
  const ws = r.place.context.workspace, items = files.get(ws)?.items ?? [], at = items.findIndex((i) => keyIn(ws, i) === r.key);
  return at < 0 ? files : put(files, ws, f(items, at));
};
export const takeOff = (files: KeptFiles, r: KeptRow): KeptFiles => edit(files, r, (items, at) => items.filter((_, n) => n !== at));
/** Undo: back as it was, unless it was kept again meanwhile or there is no room now. */
export function putBack(files: KeptFiles, r: KeptRow): KeptFiles {
  const ws = r.place.context.workspace, items = files.get(ws)?.items ?? [];
  return items.length >= KEPT_MAX || items.some((i) => keyIn(ws, i) === r.key) ? files : put(files, ws, [...items, r.item]);
}
/** What the person says about it; empty takes the line away. */
export function setLine(files: KeptFiles, r: KeptRow, text: string): KeptFiles {
  const line = cleanLine(text);
  return edit(files, r, (items, at) => ((items[at]?.line ?? "") === line ? items : items.map((i, n) => { if (n !== at) return i; const { line: _, ...rest } = i; return line ? { ...rest, line } : rest; })));
}

/** One step up or down among the rows on the page. Everything is numbered again, so two windows that gave one number to two things do no harm. */
export function moveKept(files: KeptFiles, rows: readonly KeptRow[], key: string, dir: -1 | 1): KeptFiles {
  const at = rows.findIndex((r) => r.key === key), beside = rows[at + dir]?.key;
  if (at < 0 || !beside) return files;
  const all = [...files].flatMap(([ws, f]) => f.items.map((i) => ({ key: keyIn(ws, i), i }))).sort((a, b) => a.i.order - b.i.order || b.i.addedAt - a.i.addedAt).map((x) => x.key).filter((k) => k !== key);
  all.splice(all.indexOf(beside) + (dir > 0 ? 1 : 0), 0, key);
  const place = new Map(all.map((k, n) => [k, n] as const));
  let next = files;
  for (const [ws, f] of files) {
    const items = f.items.map((i) => { const order = place.get(keyIn(ws, i)) ?? i.order; return order === i.order ? i : { ...i, order }; });
    if (items.some((i, n) => i !== f.items[n])) next = put(next, ws, items);
  }
  return next;
}

/** Names and addresses follow what is open, in the place in front. */
export function followKept(files: KeptFiles, at: Context, entries: readonly SbEntry[]): KeptFiles {
  const here = keptIn(files, at), now = followItems(here, entries);
  if (now === here) return files;
  const next = new Map(here.map((i, n) => [i, now[n] ?? i] as const));
  return put(files, at.workspace, (files.get(at.workspace)?.items ?? []).map((i) => next.get(i) ?? i));
}

// ---------------------------------------------------------------- storage

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const id = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= 200 ? v : undefined);

/** Read what was saved. A thing that does not read is left out without losing the others. */
export function parseKept(raw: string | null | undefined): KeptFile {
  if (!raw) return { items: [], locked: false };
  let o: Record<string, unknown> | null = null;
  try { const v: unknown = JSON.parse(raw); if (v && typeof v === "object") o = v as Record<string, unknown>; } catch { /* damaged */ }
  const account = id(o?.account), whose = account ? { account } : {};
  if (o?.v !== KEPT_VERSION || !Array.isArray(o.items)) return { ...whose, items: [], locked: true };
  const seen = new Set<string>();
  const items = o.items.flatMap((v: unknown): KeptItem[] => {
    const i = parseItem(v);
    if (!i) return [];
    const x = v as Record<string, unknown>, line = typeof x.line === "string" ? cleanLine(x.line) : "", project = id(x.project);
    const item: KeptItem = { ...i, order: num(x.order), ...(line ? { line } : {}), ...(project ? { project } : {}) }, key = keyIn("", item);
    if (seen.has(key)) return [];
    seen.add(key);
    return [item];
  }).slice(0, KEPT_MAX);
  return { ...whose, items, locked: false };
}
export const serializeKept = (f: KeptFile): string => JSON.stringify({ v: KEPT_VERSION, ...(f.account ? { account: f.account } : {}), items: f.items });

/**
 * Does the file of `ws` go: its account is no longer on this computer or signed out, or the person is no longer in the workspace. That
 * last is known only while the account is online. A workspace without an account is this computer's own, and stays.
 */
export function keptGone(accounts: ContextsTree["accounts"], ws: string, account: string | undefined): boolean {
  if (!account) return false;
  const a = accounts.find((x) => x.id === account);
  return !a || a.status === "signed_out" || (a.status === "online" && !a.orgs.some((o) => o.workspaces.some((w) => w.id === ws)));
}

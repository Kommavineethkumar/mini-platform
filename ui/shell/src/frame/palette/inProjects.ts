// The palette's rows for what is in a project (labs.projects; state/projectFind.ts finds it), and where they stand in its list. Pure:
// useInProjects.tsx reads the store and acts.
import { elsewhereWords, hitKeys, itemKeys, keysOf, type Elsewhere, type Finding, type InProject } from "../../state/projectFind";
import type { Project, ProjectItem } from "../../state/projects";
import { fileWords } from "../../state/projectSearch";
import { pinCommandTitleMatch, titleMatch, type PaletteItem } from "../../state/rank";
import { domainOf } from "../../state/sidebarModel";
import type { ThingData } from "../picker/appThings";
import { namedGroupKey } from "../picker/named";
import type { PaletteGroup } from "./bar";
import { ALWAYS_FIRST, ANSWERS, foundOf as behindOf, openOf } from "./openNow";
import { foundOf } from "./pickState";
import { pickUpOf } from "./pickUp";
import { PINNED_GROUP_KEY } from "./pins";

export const IN_PROJECT_GROUP_KEY = "launcher:in-project:", ELSEWHERE_GROUP_KEY = "launcher:elsewhere";
/** The palette's row that opens a project (`PROJECT_OPEN`, frame/projectsCommands.ts), before the project's id. */
export const OPENS_ROW = "command:projects.open:";
const PREFIX = "in-project:", ELSEWHERE_ID = "in-project-elsewhere";

/** A thing of a project. `appId` gives the row its app's icon. */
export interface InProjectData { appId: string; project: string; name: string; item: ProjectItem }
export const inProjectOf = (it: PaletteItem | undefined): InProjectData | null => (it?.id.startsWith(PREFIX) ? (it.data as InProjectData) : null);
export const elsewhereOf = (it: PaletteItem | undefined): Elsewhere | null => (it?.id === ELSEWHERE_ID ? (it.data as Elsewhere) : null);

/** Where it is: a page's site, a file's folder and app, else its app. */
const subOf = (i: ProjectItem, appName: (id: string) => string): string => (i.kind === "tab" ? domainOf(i.url) : fileWords(i, appName)) || appName(i.appId);
const rowOf = (f: InProject, item: ProjectItem, appName: (id: string) => string): PaletteItem => ({
  id: `${PREFIX}${f.project.id}:${item.appId}:${item.id}`, kind: "view", title: item.title, sub: subOf(item, appName),
  data: { appId: item.appId, project: f.project.id, name: f.project.name, item } satisfies InProjectData,
});

/** What an ordinary row is known by, for the project it is in; nothing for a command, an app or one of the rows above. */
export function keysOfRow(it: PaletteItem): string[] {
  const row = behindOf(it) as PaletteItem;
  const hit = pickUpOf(row) ?? foundOf(row);
  if (hit) return hitKeys(hit);
  const open = openOf(row), thing = row.kind === "thing" ? (row.data as ThingData) : null;
  if (open) return open.row ? keysOf({ appId: open.appId, id: open.row }) : [];
  return thing ? keysOf({ appId: thing.search.appId, id: thing.item.id }) : [];
}

/** Rows that take whatever is typed, or only say it again. What was found goes before them. */
const LAST: ReadonlySet<string> = new Set(["typed", "verb", "agent", "web"]);
/** A group of the ranked list, and not one another part of the palette placed for a reason of its own. */
const plain = (g: PaletteGroup): boolean => !g.key || g.key === namedGroupKey(g.kind) || g.key.endsWith(":named");
/** A row the palette itself put first for these words (its command, page or app). */
const picked = (it: PaletteItem, query: string): boolean => { const one = [{ items: [it] }]; return !it.id.startsWith(OPENS_ROW) && pinCommandTitleMatch(one, query) !== one; };
/** A group placed whole is stood under whole up to this many rows; under a longer one only its first row stays above. */
const WHOLE = 3;

export interface PlaceProjects {
  query: string;
  finding: Finding;
  elsewhere: Elsewhere | null;
  appName: (id: string) => string;
  /** The palette's own row that opens a project, or undefined (the project the window is in has none). */
  opens: (project: string) => PaletteItem | undefined;
}
/**
 * Puts "In Kitchen" in the list. Nothing found any other way is taken out or moved apart: a thing the list has already stays where it is and
 * is left out here, and the first row stays first when the words name it at least as well as they name the project. Only the
 * project's own "Open project" row comes along, so it is listed once.
 */
export function placeInProjects(groups: PaletteGroup[], o: PlaceProjects): PaletteGroup[] {
  const { query } = o;
  const ordinary = groups.filter((g) => !LAST.has(g.kind)), rows = ordinary.flatMap((g) => g.items);
  const isNamed = rows.some((i) => titleMatch(query, i.title) > 0);
  const found = o.finding.found.filter((f) => !f.close || !isNamed);
  if (!found.length) {
    const good = isNamed || ordinary.some((g) => !plain(g) || g.items.some((i) => { const h = foundOf(i); return !!h && !h.close; }));
    if (!o.elsewhere || good) return groups;
    const last = groups.findIndex((g) => LAST.has(g.kind)), at = last < 0 ? groups.length : last;
    const row: PaletteItem = { id: ELSEWHERE_ID, kind: "view", ...elsewhereWords(o.elsewhere), icon: "layers", data: o.elsewhere };
    return [...groups.slice(0, at), { kind: "view", key: ELSEWHERE_GROUP_KEY, title: "In another workspace", items: [row] }, ...groups.slice(at)];
  }

  const listed = new Set(rows.flatMap(keysOfRow));
  // A row the person pinned or has a word for stays where they put it.
  const held = new Set(groups.filter((g) => g.key === PINNED_GROUP_KEY || ALWAYS_FIRST.has(g.key ?? "")).flatMap((g) => g.items.map((i) => i.id)));
  const come = new Set<string>();
  const ours = found.flatMap((f): PaletteGroup[] => {
    const opens = f.alone ? o.opens(f.project.id) : undefined, open = opens && !held.has(opens.id) ? [opens] : [];
    for (const i of open) come.add(i.id);
    const items = [...open, ...f.items.filter((i) => !itemKeys(i).some((k) => listed.has(k))).map((i) => rowOf(f, i, o.appName))];
    return items.length ? [{ kind: "view", key: `${IN_PROJECT_GROUP_KEY}${f.project.id}`, title: `In ${f.project.name}`, items }] : [];
  });
  if (!ours.length) return groups;
  const rest = come.size ? groups.map((g) => (g.items.some((i) => come.has(i.id)) ? { ...g, items: g.items.filter((i) => !come.has(i.id)) } : g)).filter((g) => g.items.length) : groups;

  const under = rest.findIndex((g) => !(ANSWERS.has(g.kind) || ALWAYS_FIRST.has(g.key ?? "") || g.key === PINNED_GROUP_KEY)), at = under < 0 ? rest.length : under;
  const head = rest[at], first = head?.items[0];
  const mine = found[0]?.alone ? (found[0].exact ? 3 : 2) : 1;
  if (!head || !first || LAST.has(head.kind) || (plain(head) && titleMatch(query, first.title) < mine && !picked(first, query))) return [...rest.slice(0, at), ...ours, ...rest.slice(at)];
  if (!plain(head) && head.items.length <= WHOLE) return [...rest.slice(0, at + 1), ...ours, ...rest.slice(at + 1)];
  const more: PaletteGroup[] = head.items.length > 1 ? [{ ...head, key: `${head.key ?? head.kind}:more`, items: head.items.slice(1) }] : [];
  return [...rest.slice(0, at), { ...head, items: [first] }, ...ours, ...more, ...rest.slice(at + 1)];
}

/** Where the selection goes when a row of a project is left out because its app has found the same thing since; -1 when there is none. */
export function twinOf(gone: string, projects: readonly Project[], now: readonly PaletteItem[]): number {
  if (!gone.startsWith(PREFIX)) return -1;
  const was = projects.flatMap((p) => (gone.startsWith(`${PREFIX}${p.id}:`) ? p.items : [])).find((i) => gone.endsWith(`:${i.appId}:${i.id}`));
  const keys = new Set(was && itemKeys(was));
  return now.findIndex((i) => keysOfRow(i).some((k) => keys.has(k)));
}

// The launcher finds an app by what it is for, as the Library's search does (pages/library/findApps.ts): "split a dinner" lists
// Shared costs, and an app that is not here yet is offered as "Get Shared costs", which opens it in the Library. Nothing is added
// from the launcher, and what is typed goes nowhere: the catalogue on this computer is read once, then looked through here.
// Pure; useFoundApps.ts reads the catalogue.
import { isWord, plainer, queryWords } from "../../state/appWords";
import { bestFirst, findIn, helpsWith, type Findable } from "../../pages/library/findApps";
import { isEnginePack, isShared, kindOf, type RichEntry } from "../../pages/library/logic";
import { KIND_TITLE, type PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";

export const GET_GROUP_KEY = "launcher:get";
export const GET_PREFIX = "get:";
/** What is offered at most: a first guess and two others. */
export const GETS_MAX = 3;
export const MIN_CHARS = 3;

/** An app by its name, its everyday words or what its card says; nothing weaker (what it can do, words here and there). */
const CLEARLY = 2.9;
/** A few letters begin many words: they count when they begin the app's name or are all that something it helps with says ("gym"). */
function clear(a: Findable, q: string): boolean {
  const found = findIn(a, q);
  if (!found || found.rank > CLEARLY || found.why?.startsWith("“")) return false;
  if (q.length > 4 || found.rank === 0) return true;
  const typed = queryWords(q), said = [typed, plainer(typed) ?? typed];
  return helpsWith(a).map(queryWords).some((help) => said.some((words) => words.length === help.length && words.every((w) => help.some((x) => isWord(w, x)))));
}

/** A question or a request in a sentence is for the agent, not a search for an app: "what can I cook with eggs". */
export const isAsked = (query: string): boolean => {
  const q = query.trim().toLowerCase();
  return q.endsWith("?") || q.split(/\s+/).length > 6 || /^(what|why|how|when|who|which|can|could|should|would|is|are|do|does|did|tell|explain|summari[sz]e)\s/.test(q);
};

/** The apps of `from` that the words clearly name or describe, best first. */
export function clearlyFound<T extends Findable>(from: readonly T[], query: string, most = GETS_MAX): T[] {
  const q = query.trim().toLowerCase();
  if (q.length < MIN_CHARS) return [];
  return bestFirst(from.filter((a) => clear(a, q)), q).slice(0, most);
}

/** What the catalogue has that is not installed, as far as it is an app a person opens. */
export const gettable = <T extends RichEntry>(entries: readonly T[], has: (id: string) => boolean): T[] =>
  entries.filter((e) => !e.installed && !has(e.packageId) && !e.blocked && kindOf(e) === "app" && !isEnginePack(e));

export const getItem = (e: Findable & { packageId: string; icon?: string; source?: string; scopeKind?: RichEntry["scopeKind"] }, query: string): PaletteItem => ({
  id: `${GET_PREFIX}${e.packageId}`, kind: "view", title: `Get ${e.name}`,
  // Whose it is comes first for one a teammate shares: two of those can have one name.
  sub: [...(e.source && e.scopeKind && e.publisher && isShared({ source: e.source, scopeKind: e.scopeKind }) ? [`Shared by ${e.publisher}`] : []), e.summary || e.description || ""].filter(Boolean).join(" · "),
  data: { route: `library/show/${e.packageId}`, icon: e.icon, why: findIn(e, query)?.why },
});
/** An app, here or in the Library: a search that lists one first did find something. */
export const isFoundApp = (it: PaletteItem | undefined): boolean => !!it && (it.kind === "app" || it.id.startsWith(GET_PREFIX));
/** The picture of the app a "Get …" row offers. */
export const getIcon = (it: PaletteItem): string | undefined => (it.id.startsWith(GET_PREFIX) ? (it.data as { icon?: string }).icon : undefined);

const TOP: ReadonlySet<string> = new Set(["calc", "quicklink"]);
/** Rows that are there for any words, signs to type ("¤" for "money") and switches in Labs: an app about the words comes before them. */
const ALWAYS: ReadonlySet<string> = new Set(["verb", "agent", "web"]);
const aside = (g: PaletteGroup): boolean => ALWAYS.has(g.kind) || g.items.every((i) => i.id.startsWith("symbol:") || i.id.startsWith("lab:"));

/** `open`: installed apps that are about the words. They join the other apps, and come right after the first thing found, not
 *  under every action that has the word in it. `get`: apps to add, after those; first when nothing here was found. */
export function placeFound(groups: readonly PaletteGroup[], open: readonly PaletteItem[], get: readonly PaletteItem[]): PaletteGroup[] {
  const listed = new Set(groups.flatMap((g) => g.items.map((i) => i.id)));
  const more = open.filter((i) => !listed.has(i.id));
  const isApps = (g: PaletteGroup) => g.kind === "app" && !g.key;
  const first = groups.findIndex((g) => !TOP.has(g.kind)), top = groups[first];
  const lead = top && !aside(top) ? top : undefined;
  const apps = groups.find(isApps);
  const joined = apps && more.length ? { ...apps, items: [...apps.items, ...more] } : apps;
  const lift = !open.length ? undefined : joined ? (apps !== lead ? joined : undefined) : more.length ? { kind: "app" as const, title: KIND_TITLE.app, items: more } : undefined;
  const add: PaletteGroup[] = [...(lift ? [lift] : []), ...(get.length ? [{ kind: "view" as const, key: GET_GROUP_KEY, title: "In the Library", items: [...get] }] : [])];
  const at = first < 0 ? groups.length : lead ? first + 1 : first;
  const as = (g: PaletteGroup): PaletteGroup[] => (g !== apps ? [g] : lift || !joined ? [] : [joined]);
  return [...groups.slice(0, at).flatMap(as), ...add, ...groups.slice(at).flatMap(as)];
}

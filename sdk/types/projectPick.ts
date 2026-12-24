// "Add to project…" from inside an app (Labs: Projects, core setting `labs.projects`; docs/design/projects.md, "From inside an app"): the
// app says which of its own things the person means, and Mini's window asks which project, in its own picker. The app is told only that it
// may offer the command: no project's name, no choice made, and not that there is a project at all. Shared by the shell and the kit. Pure.
//
// A thing is named by the id its sidebar row has. A web page that no tab is open for has no row: the Browser, and no other app, names it by
// its address, already without any sign-in part (`isCleanPageUrl`), and the project keeps it as it keeps a closed page.
import { isCleanPageUrl, pageUrl } from "./pageAddress";
import { plainName } from "./projectNames";

/** The app asks: `{items: [{id, title} | {url, title}], at?: {x, y}}`. `at` is where the picker opens, in the app's own view. */
export const PICK_ASKED = "project.pick";
/** The app's list starts a drag that a project may take: `{items}`; no items when the drag is over. */
export const CARRY_SAID = "project.carry";
/** The shell says whether the app may offer it: `{on}`. */
export const PICK_LAB = "labs.projects.pick";
/** The shell says to the Browser whether pages opened now may go in the project the person is in ("Keep pages I open here"): `{on}`. */
export const KEEP_LAB = "labs.projects.keep";
/** While it does, the Browser says which tab the person has just opened there themselves: `{id}`. The shell decides the rest. */
export const OPENED_SAID = "project.opened";
/** The only thing about projects a drag itself carries: a mark, which any app it passes over may read. */
export const CARRY_MARK = "application/x-mini-project-items";
export const PICK_MAX = { items: 50, idBytes: 200, title: 120, at: 100_000 } as const;

export interface PickItem { /** The id its row in Mini's sidebar has, or would have. */ id: string; title: string; /** Only for a page with no tab: its address. The id is then `pageItemId`. */ url?: string }
/** What an app says: a thing by its id, or, from the Browser alone, a page by its address. */
export type PickNamed = { id: string; title: string; url?: undefined } | { url: string; title: string; id?: undefined };
export interface PickAsk { items: PickItem[]; at?: { x: number; y: number } }

/** An id a sidebar row can have (the host's rule, `openItemId` in @mini/sdk/openItems): up to 200 bytes on one line. */
export const isPickId = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v === v.trim() && !/\p{Cc}/u.test(v) && new TextEncoder().encode(v).length <= PICK_MAX.idBytes;

/** The id a project has for a page no tab is open for. Once a tab shows that address, the project takes the tab's own id. */
export const pageItemId = (url: string): string => `page:${url}`.slice(0, 2048);

/** The items of a message, each id once, its title one plain line; null when anything in it does not read. An app id in it is not read. */
export function parsePickItems(v: unknown, least: 0 | 1 = 1): PickItem[] | null {
  if (!Array.isArray(v) || v.length < least || v.length > PICK_MAX.items) return null;
  const out = new Map<string, PickItem>();
  for (const x of v as unknown[]) {
    const { id: named, title, url: address } = (x ?? {}) as { id?: unknown; title?: unknown; url?: unknown };
    // An address is checked, not cleaned, so an app that forgot to clean it is refused; then written the one way projects compare it.
    const url = named === undefined && isCleanPageUrl(address) ? pageUrl(address) : undefined;
    const id = url ? pageItemId(url) : address === undefined && isPickId(named) ? named : undefined;
    if (!id || typeof title !== "string") return null;
    if (!out.has(id)) out.set(id, { id, title: plainName(title, PICK_MAX.title), ...(url ? { url } : {}) });
  }
  return [...out.values()];
}
const place = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= PICK_MAX.at;
/** What `project.pick` asks for, or null. */
export function parsePick(d: { items?: unknown; at?: unknown }): PickAsk | null {
  const items = parsePickItems(d.items);
  if (!items) return null;
  const at = d.at as { x?: unknown; y?: unknown } | null | undefined;
  if (at === undefined) return { items };
  return at && place(at.x) && place(at.y) ? { items, at: { x: at.x, y: at.y } } : null;
}

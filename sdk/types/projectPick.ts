// "Add to project…" from inside an app (Labs: Projects, core setting `labs.projects`; docs/design/projects.md, "From inside an app"): the
// app says which of its own things the person means, and Mini's window asks which project, in its own picker. The app is told only that it
// may offer the command: no project's name, no choice made, and not that there is a project at all. Shared by the shell and the kit. Pure.
import { plainName } from "./projectNames";

/**
 * The app asks: `{items: [{id, title}], at?: {x, y}, here?: true}`. `at` is where the picker opens, in the app's own view. With `here` there is no
 * picker: they go in the project the window is in, when it is in one, with the shell's own notice and Undo. Only Schedule is heard saying it,
 * for an event the person made while it shows that project's events alone (Labs: Events in projects).
 */
export const PICK_ASKED = "project.pick";
/** The app's list starts a drag that a project may take: `{items}`; no items when the drag is over. */
export const CARRY_SAID = "project.carry";
/** The shell says whether the app may offer it: `{on}`. */
export const PICK_LAB = "labs.projects.pick";
/** The only thing about projects a drag itself carries: a mark, which any app it passes over may read. */
export const CARRY_MARK = "application/x-mini-project-items";
export const PICK_MAX = { items: 50, idBytes: 200, title: 120, at: 100_000 } as const;

export interface PickItem { /** The id its row in Mini's sidebar has, or would have. */ id: string; title: string }
export interface PickAsk { items: PickItem[]; at?: { x: number; y: number }; here?: true }

/** An id a sidebar row can have (the host's rule, `openItemId` in @mini/sdk/openItems): up to 200 bytes on one line. */
export const isPickId = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v === v.trim() && !/\p{Cc}/u.test(v) && new TextEncoder().encode(v).length <= PICK_MAX.idBytes;

/** The items of a message, each id once, its title one plain line; null when anything in it does not read. An app id in it is not read. */
export function parsePickItems(v: unknown, least: 0 | 1 = 1): PickItem[] | null {
  if (!Array.isArray(v) || v.length < least || v.length > PICK_MAX.items) return null;
  const out = new Map<string, PickItem>();
  for (const x of v as unknown[]) {
    const { id, title } = (x ?? {}) as { id?: unknown; title?: unknown };
    if (!isPickId(id) || typeof title !== "string") return null;
    if (!out.has(id)) out.set(id, { id, title: plainName(title, PICK_MAX.title) });
  }
  return [...out.values()];
}
const place = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= PICK_MAX.at;
/** What `project.pick` asks for, or null. */
export function parsePick(d: { items?: unknown; at?: unknown; here?: unknown }): PickAsk | null {
  const items = parsePickItems(d.items);
  if (!items || (d.here !== undefined && d.here !== true)) return null;
  if (d.here) return { items, here: true };
  const at = d.at as { x?: unknown; y?: unknown } | null | undefined;
  if (at === undefined) return { items };
  return at && place(at.x) && place(at.y) ? { items, at: { x: at.x, y: at.y } } : null;
}

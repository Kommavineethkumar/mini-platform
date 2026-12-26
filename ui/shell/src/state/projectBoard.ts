// What Canvas may be told of a project (labs.projects; docs/design/projects.md, "On a board"; `@mini/types/projectBoard`): the things in it,
// by name and the address or id that opens each, with everything else left behind (its environment, what the team was given, when a thing
// went in). A thing whose row is private or hidden now is left out, and so is the project's own board. Pure.
import * as MINI from "@mini/types/appIds";
import { BOARD_MAX, type BoardLay, type BoardThing, type BoardWord } from "@mini/types/projectBoard";
import { heldBy, itemKey, type Project } from "./projects";
import type { SbEntry } from "./sidebarModel";

export const CANVAS_APP = MINI.canvas;

/** The things of `p` that can stand on its board, in the order they went in. */
export function boardThings(p: Pick<Project, "items" | "board">, entries: readonly SbEntry[], appName: (id: string) => string): BoardThing[] {
  const own = p.board ? itemKey({ appId: CANVAS_APP, id: p.board }) : null;
  return heldBy(p, entries).flatMap(({ item: i, live }): BoardThing[] =>
    live?.private || live?.redacted || itemKey(i) === own || (i.kind === "tab" && !i.url) ? []
      : [{ app: i.appId, appName: appName(i.appId), kind: i.kind as BoardThing["kind"], id: i.id, title: i.title, ...(i.kind === "tab" && i.url ? { url: i.url } : {}) }]);
}

/** What goes with the person's press on "Lay out on a board". */
export const layOf = (p: Project, entries: readonly SbEntry[], appName: (id: string) => string): BoardLay =>
  ({ name: p.name, ...(p.about ? { about: p.about.slice(0, BOARD_MAX.about) } : {}), things: boardThings(p, entries, appName) });
/** What a view of Canvas hears while the board of `p` is the one open in it. */
export const wordOf = (p: Project & { board: string }, entries: readonly SbEntry[], appName: (id: string) => string): BoardWord =>
  ({ board: p.board, name: p.name, things: boardThings(p, entries, appName) });

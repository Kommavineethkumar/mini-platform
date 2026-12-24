// "Make an app" in Mini's launcher, and the ready-made apps among its results (docs/design/builder-ready.md). A press opens Builder's list
// on that app; nothing is made until the person presses Use this app there.
import type { LauncherAnswer, LauncherItem } from "@mini/types/launcher";
import { findReady, type ReadyApp } from "./index";

export interface MakeInput { query?: string }

/** The app symbols Mini's launcher can draw, which has the kit's and not Builder's own; the rest get a plain window. */
const DRAWN = new Set(["kanban", "cal", "check", "users", "book", "box", "clock", "chat"]);
const OWN = { do: "open", title: "Describe your own app", view: "main", params: { start: true } } as const;

const row = (r: ReadyApp, subtitle: string) => ({
  id: `ready-${r.id}`, title: r.name, subtitle, icon: DRAWN.has(r.icon) ? r.icon : "window",
  actions: [{ do: "open" as const, title: "See this app", view: "main", params: { ready: r.id } }],
}) satisfies LauncherItem;

/** The command's own screen: describing an app first, then every ready-made one. */
export function makeScreen({ query = "" }: MakeInput = {}): LauncherAnswer {
  const typed = query.trim();
  return {
    screen: "list", search: "app", placeholder: "Search ready-made apps",
    items: [
      ...(typed ? [] : [{ id: "own", title: "Describe your own app", subtitle: "Say what it should do, and Builder makes it", icon: "edit", actions: [OWN] }]),
      ...findReady(typed).map((r) => ({ ...row(r, r.has[0] ?? ""), detail: { heading: r.name, markdown: r.has.map((h) => `- ${h}`).join("\n") } })),
    ],
    empty: { title: "No ready-made app like that", text: "You can describe it, and Builder makes it.", icon: "edit", action: OWN },
  };
}

/** What is typed into Mini's own box: the person's apps, then up to three ready-made ones that fit. */
export function readyFound(apps: LauncherAnswer, query = ""): LauncherAnswer {
  if (!query.trim() || !("items" in apps)) return apps;
  // Mini keeps the rows that have the words typed. These were found by other words ("wedding"), so each carries what was typed.
  const keywords = query.trim().slice(0, 100).split(/\s+/).slice(0, 12);
  return { ...apps, items: [...apps.items, ...findReady(query).slice(0, 3).map((r) => ({ ...row(r, "Ready-made app"), keywords }))] };
}

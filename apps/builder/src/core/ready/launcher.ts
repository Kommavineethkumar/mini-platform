// "Make an app" in Mini's launcher, and the ready-made apps among its results (docs/design/builder-ready.md). A press opens Builder's list
// on that app; nothing is made until the person presses Use this app there.
import type { LauncherAnswer } from "@mini/sdk";
import { findReady } from "./index";

export interface MakeInput {
  query?: string;
  /** Set by the command, not by the search over everything: then a way to describe an app of one's own is there too. */
  command?: boolean;
}

/** The app symbols Mini's launcher can draw, which has the kit's and not Builder's own; the rest get a plain window. */
const DRAWN = new Set(["kanban", "cal", "check", "users", "book", "box", "clock", "chat"]);

const OWN = { do: "open", title: "Describe your own app", view: "main", params: { start: true } } as const;

export function makeScreen({ query = "", command }: MakeInput = {}): LauncherAnswer {
  const typed = query.trim();
  // What is typed into Mini's own box finds apps by all of it; nothing typed there finds none.
  const found = typed || command ? findReady(typed) : [];
  return {
    screen: "list", search: "app", placeholder: "Search ready-made apps",
    items: [
      ...(command && !typed ? [{ id: "own", title: "Describe your own app", subtitle: "Say what it should do, and Builder makes it", icon: "edit", actions: [OWN] }] : []),
      ...found.map((r) => ({
        id: r.id, title: r.name, icon: DRAWN.has(r.icon) ? r.icon : "window", subtitle: command ? r.has[0] : `Ready-made app: ${r.has[0].charAt(0).toLowerCase()}${r.has[0].slice(1)}`,
        ...(command ? { detail: { heading: r.name, markdown: r.has.map((h) => `- ${h}`).join("\n") } } : {}),
        actions: [{ do: "open" as const, title: "See this app", view: "main", params: { ready: r.id } }],
      })),
    ],
    empty: { title: "No ready-made app like that", text: "You can describe it, and Builder makes it.", icon: "edit", action: OWN },
  };
}

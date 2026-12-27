// "Make an app" in Mini's launcher, and the ready-made apps among its results (docs/design/builder-ready.md). A press opens Builder's list
// on that app; nothing is made until the person presses Use this app there. Starters of the person's own come before the ready-made ones.
import type { LauncherAnswer, LauncherItem } from "@mini/types/launcher";
import { ownEntry, type StarterRow } from "../starters";
import { teamEntry, type TeamStarterRow } from "../teamStarters";
import { findIn, findReady, type ReadyApp } from "./index";

export interface MakeInput { query?: string }

/** The app symbols Mini's launcher can draw, which has the kit's and not Builder's own; the rest get a plain window. */
const DRAWN = new Set(["kanban", "cal", "check", "users", "book", "box", "clock", "chat"]);
const OWN = { do: "open", title: "Describe your own app", view: "main", params: { start: true } } as const;

const row = (r: Omit<ReadyApp, "group">, subtitle: string) => ({
  id: `ready-${r.id}`, title: r.name, subtitle, icon: DRAWN.has(r.icon) ? r.icon : "window",
  actions: [{ do: "open" as const, title: "See this app", view: "main", params: { ready: r.id } }],
}) satisfies LauncherItem;

/** The starters of the person's own that fit, newest first when nothing is typed. */
const findOwn = (own: readonly StarterRow[], query: string) => findIn(own.map(ownEntry), query);
/** The organisation's shared starters that fit. */
const findTeam = (team: readonly TeamStarterRow[], query: string) => findIn(team.map(teamEntry), query);

/** The command's own screen: describing an app first, then personal starters, then organisation starters, then ready-made ones. */
export function makeScreen({ query = "" }: MakeInput = {}, own: readonly StarterRow[] = [], team: readonly TeamStarterRow[] = []): LauncherAnswer {
  const typed = query.trim();
  return {
    screen: "list", search: "app", placeholder: "Search ready-made apps",
    items: [
      ...(typed ? [] : [{ id: "own", title: "Describe your own app", subtitle: "Say what it should do, and Builder makes it", icon: "edit", actions: [OWN] }]),
      // What is in one of these comes from the app it was kept of, so it is shown as plain text.
      ...findOwn(own, typed).map((r) => ({ ...row(r, r.text || "Your starter"), detail: { heading: r.name, text: r.has.join("\n") } })),
      ...findTeam(team, typed).map((r) => ({ ...row(r, r.text || "Shared starter"), detail: { heading: r.name, text: r.has.join("\n") } })),
      ...findReady(typed).map((r) => ({ ...row(r, r.has[0] ?? ""), detail: { heading: r.name, markdown: r.has.map((h) => `- ${h}`).join("\n") } })),
    ],
    empty: { title: "No ready-made app like that", text: "You can describe it, and Builder makes it.", icon: "edit", action: OWN },
  };
}

/** What is typed into Mini's own box: the person's apps, then up to three starters that fit, personal and team before ready-made. */
export function readyFound(apps: LauncherAnswer, query = "", own: readonly StarterRow[] = [], team: readonly TeamStarterRow[] = []): LauncherAnswer {
  if (!query.trim() || !("items" in apps)) return apps;
  // Mini keeps the rows that have the words typed. These were found by other words ("wedding"), so each carries what was typed.
  const keywords = query.trim().slice(0, 100).split(/\s+/).slice(0, 12);
  const found = [
    ...findOwn(own, query).map((r) => row(r, "Your starter")),
    ...findTeam(team, query).map((r) => row(r, "Shared starter")),
    ...findReady(query).map((r) => row(r, "Ready-made app")),
  ];
  return { ...apps, items: [...apps.items, ...found.slice(0, 3).map((r) => ({ ...r, keywords }))] };
}

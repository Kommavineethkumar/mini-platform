// "Widgets for this project…": which widgets make a set for a project, each already set to show the project's own things where its app
// offers that ("Choose what it shows…", state/widgetOptions.ts). The model only: no signals, no host (projectWidgets.test.ts). The
// dialog (frame/sidebar/ProjectWidgetsDialog.tsx) shows the list before anything is kept, so a wrong guess is seen and not found later.
import * as MINI from "@mini/types/appIds";
import { widgetOptionDefault, withWidgetOption, type WidgetChoice, type WidgetOption } from "@mini/types";
import type { Project } from "./projects";
import { addSidebarWidget, type SidebarWidget } from "./widgetsModel";

type Subject = Pick<Project, "name" | "team" | "items">;
interface Plan {
  app: string; widget: string;
  /** The option that can hold the project's own thing. */
  option: string;
  /** What a team's project is in that option, when the app need not be asked. */
  team?: (id: string) => string;
  /** Only where something of the project's was found: it says nothing about the project otherwise. */
  found?: true;
}
/** In the order they stand in the sidebar. */
export const PROJECT_PLAN: readonly Plan[] = [
  // Board's own list of boards leaves out the one that is open, which may be this project's.
  { app: MINI.teamboard, widget: "my-open", option: "project", team: (id) => id },
  { app: MINI.notes, widget: "todos", option: "note" },
  { app: MINI.schedule, widget: "next", option: "calendar", team: () => "shared" },
  { app: MINI.schedule, widget: "days", option: "event", found: true },
];

/** One widget the apps here offer for the sidebar. */
export interface Offered { app: string; appName: string; widget: string; title: string; options: readonly WidgetOption[] }
export interface ProjectWidget extends Offered { input?: Record<string, unknown>; /** What it shows, in words: the project's own thing, or what it shows by itself. */ shows?: string; /** It is set to something of the project's. */ own: boolean }

const plain = (s: string): string => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The project's thing among the choices: one it holds, one called the same, or one that has its whole name in it. */
export function choiceFor(p: Subject, app: string, choices: readonly WidgetChoice[]): WidgetChoice | undefined {
  const held = new Set(p.items.filter((i) => i.appId === app).map((i) => i.id)), name = plain(p.name);
  return choices.find((c) => c.value && held.has(c.value))
    ?? (name ? choices.find((c) => c.value && plain(c.label) === name) ?? (name.length > 2 ? choices.find((c) => c.value && ` ${plain(c.label)} `.includes(` ${name} `)) : undefined) : undefined);
}
/** The options whose lists have to be asked for before `projectWidgets` can choose. */
export const toAsk = (p: Subject, offered: readonly Offered[]): { app: string; widget: string; option: WidgetOption }[] =>
  PROJECT_PLAN.flatMap((x) => {
    const option = offered.find((o) => o.app === x.app && o.widget === x.widget)?.options.find((o) => o.id === x.option);
    return option?.from && !(p.team && x.team) ? [{ app: x.app, widget: x.widget, option }] : [];
  });
export const askKey = (x: { app: string; widget: string }): string => `${x.app}/${x.widget}`;

/** The set for a project. `answers`: what the apps offer now, by `askKey`; one that did not answer shows what it shows by itself. */
export function projectWidgets(p: Subject, offered: readonly Offered[], answers: Readonly<Record<string, readonly WidgetChoice[]>>): ProjectWidget[] {
  return PROJECT_PLAN.flatMap((x): ProjectWidget[] => {
    const o = offered.find((w) => w.app === x.app && w.widget === x.widget);
    if (!o) return [];
    const option = o.options.find((q) => q.id === x.option);
    const list = answers[askKey(x)] ?? [], value = p.team && x.team?.(p.team);
    const own = !option ? undefined : value ? list.find((c) => c.value === value) ?? { value, label: value === p.team ? p.name : "Shared with the team" } : choiceFor(p, x.app, list);
    if (!own) return x.found ? [] : [{ ...o, own: false, ...(option ? { shows: option.choices?.find((c) => c.value === widgetOptionDefault(option))?.label } : {}) }];
    return [{ ...o, own: true, shows: own.label, input: withWidgetOption(o.options, undefined, x.option, own.value) }];
  });
}
/** The same as the sidebar keeps them. */
export const asSidebar = (list: readonly ProjectWidget[]): SidebarWidget[] =>
  list.reduce((out: SidebarWidget[], w) => addSidebarWidget(out, { app: w.app, widget: w.widget, size: "m", ...(w.input ? { input: w.input } : {}) }), []);

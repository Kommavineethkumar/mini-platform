// The person's buttons as rows of Mini's command bar (CONTRACT § 2 "Launcher search", § 5 "Launcher screens"). A row says in words what
// its button will do, never what is filled in, and Return opens Remote at that button: it shows what it does with Run ready to press.
// Nothing here runs a button. An action of this worker that did would run other apps' actions in Remote's name instead of the person's.
import type { LauncherAnswer, LauncherItem, LauncherTag } from "@mini/types/launcher";
import type { ActionInfo } from "@mini/types";
import type { RemoteAppDescriptor } from "../../protocol";
import type { ButtonPage, PageButton, PagesDoc } from "../model";
import { cutAt } from "../../tophone";
import { EFFECT_WORDS, isRisky } from "../share/preview";
import { BUTTON_PARAM, asksFirst, ownView, type OwnView } from "./own";

/** The rows given for one search. The command bar shows the first five. */
const FOUND_MAX = 20;
/** The most a list of the command bar holds. */
const LIST_MAX = 200;

type Listed = Pick<ActionInfo, "id" | "appId" | "title" | "sideEffect"> & Partial<Pick<ActionInfo, "appName" | "description" | "handler" | "input">>;

/** The host's list of actions as the apps Remote knows them by, with what a button's steps need of them. */
export function appsFrom(list: unknown): RemoteAppDescriptor[] {
  const by = new Map<string, RemoteAppDescriptor>();
  for (const a of Array.isArray(list) ? (list as Listed[]) : []) {
    if (typeof a?.appId !== "string" || typeof a.id !== "string" || typeof a.title !== "string") continue;
    const app = by.get(a.appId) ?? { id: a.appId, name: a.appName ?? a.appId, version: "", kind: "app", iconUrl: "", views: [], topbarActions: [], proactiveAlerts: [], actions: [], widgets: [], settingsSchema: [], settingsValues: {} };
    app.actions.push({ id: a.id, title: a.title, description: a.description, sideEffect: a.sideEffect, handler: a.handler ?? "worker", input: a.input as Record<string, unknown> | undefined });
    by.set(a.appId, app);
  }
  return [...by.values()];
}

/** One line the command bar takes: nothing in it that breaks, hides or turns the words around. */
const line = (s: string, max: number): string => cutAt(s.replace(/[\p{Cc}\u200b\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim(), max).trim();

/** "Create a note in Notes", "Notes, then Board, then Notes". */
export function rowSays(b: PageButton, view: OwnView | null): string {
  const [first] = b.steps, one = view?.steps[0];
  if (b.steps.length === 1) return first.kind === "open" ? `Opens ${first.appName}` : `${one?.title ?? first.title} in ${one?.appName ?? first.appName}`;
  const apps = b.steps.map((s, i) => view?.steps[i]?.appName ?? s.appName).filter((n, i, l) => n !== l[i - 1]);
  const named = apps.length > 4 ? `${apps.slice(0, 3).join(", then ")} and more` : apps.join(", then ");
  return `${b.steps.length} steps: ${named}`;
}

function rowOf(b: PageButton, page: ButtonPage, apps: readonly RemoteAppDescriptor[], more: { page: boolean; detail: boolean }): LauncherItem {
  // Without the list of apps nothing is said of what is asked, changed or missing: the look before it runs says all of it.
  const known = apps.length ? ownView({ ...b, steps: b.steps.filter((s) => s.kind !== "open") }, apps) : null;
  let at = 0;
  const steps = known && b.steps.map((s) => (s.kind === "open" ? { title: `Open ${s.appName}`, appName: s.appName, effects: [], confirm: null, values: [], asks: [], dropped: [], left: [] } : known.steps[at++]!));
  const view = known && steps ? { ...known, steps } : null;
  const tags: LauncherTag[] = view?.problem ? [{ text: "Can't run now", tone: "warn", icon: "warn" }]
    : (view?.effects ?? []).flatMap((e) => (e !== "none" && isRisky(e) ? [{ text: EFFECT_WORDS[e], tone: e === "final" || e === "deletes" ? "danger" as const : "warn" as const }] : [])).slice(0, 2);
  const says = [rowSays(b, view), ...(view?.problem ? [] : view && asksFirst(view.steps) ? ["asks first"] : []), ...(more.page ? [page.name] : [])].join(" · ");
  return {
    id: b.id, title: line(b.label, 200) || "Button", subtitle: line(says, 300) || "Button", icon: b.icon, ...(tags.length ? { tags } : {}),
    ...(more.detail ? { detail: { text: stepsText(view ? view.steps : b.steps.map((s) => ({ title: s.kind === "open" ? `Open ${s.appName}` : s.title, appName: s.appName }))) } } : {}),
    actions: [{ do: "open", title: "Show it, ready to run", icon: "play", view: "main", params: { [BUTTON_PARAM]: b.id } }],
  };
}
const stepsText = (steps: readonly { title: string; appName: string }[]): string =>
  `${steps.map((s, i) => `${steps.length > 1 ? `${i + 1}. ` : ""}${line(s.title, 200)}${s.title === `Open ${s.appName}` ? "" : ` (${line(s.appName, 80)})`}`).join("\n")}\n\nReturn shows all it will do. Return once more runs it.`;

const wordsIn = (s: string): string[] => s.toLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Words that say what to do with a button, not which one. */
const SAID = new Set(["run", "press", "do", "my", "the", "button", "buttons"]);

const EMPTY: Extract<LauncherAnswer, { items: unknown }>["empty"] = { title: "You have no buttons yet", text: "Make a page of buttons in Remote. Then you can run each one from here.", icon: "dock", action: { do: "open", title: "Open Remote", icon: "dock", view: "main" } };

/** The buttons whose name, or whose page's name, has every word typed. What a step does is not looked at: "note" would bring up half of them. */
export function buttonSearch(doc: PagesDoc, apps: readonly RemoteAppDescriptor[], query: unknown): LauncherAnswer {
  const typed = typeof query === "string" && query.length <= 200 ? wordsIn(query) : [], all = doc.pages.flatMap((page) => page.buttons.map((button) => ({ page, button })));
  const words = typed.filter((w) => !SAID.has(w));
  const has = ({ page, button }: (typeof all)[number]) => { const own = wordsIn(`${button.label} ${page.name}`); return (words.length ? words : typed).every((w) => own.some((o) => o.startsWith(w))); };
  // Asked for all there is (nothing typed), Mini looks for a slip in the words itself.
  return { screen: "list", search: "app", items: (typed.length ? all.filter(has).slice(0, FOUND_MAX) : all.slice(0, LIST_MAX)).map(({ page, button }) => rowOf(button, page, apps, { page: doc.pages.length > 1, detail: false })) };
}

/** Every button, under the name of its page. */
export function buttonScreen(doc: PagesDoc, apps: readonly RemoteAppDescriptor[]): LauncherAnswer {
  let room = LIST_MAX;
  const sections = doc.pages.flatMap((page) => {
    const items = page.buttons.slice(0, room).map((b) => rowOf(b, page, apps, { page: false, detail: true }));
    room -= items.length;
    return items.length ? [{ title: line(page.name, 60) || "My buttons", items }] : [];
  });
  return { screen: "list", placeholder: "Find a button", sections, empty: EMPTY };
}

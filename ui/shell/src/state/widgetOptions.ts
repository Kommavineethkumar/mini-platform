// "Choose what it shows…": what a person chose about a placed widget (docs/CONTRACT.md § 3.7 "Choosing what it shows"). The app declares
// the options (`widgets[].options`), the placement keeps the answers in its `input`, and the widget's own data says what was chosen.
// Which sheet is open is here; frame/WidgetChoices.tsx draws it, for the sidebar, the top bar, the menu bar and the Widget Gallery alike.
import { signal, untracked } from "@preact/signals";
import { readWidgetChoices, readWidgetMore, readWidgetNone, WIDGET_FIND_KEY, widgetTitleParts, withWidgetOption, type WidgetChoice, type WidgetData, type WidgetOption } from "@mini/types";
import { api } from "../api/client";
import { appById, dismissToast, toast } from "./store";
import { audienceFilter } from "./widgetAudience";
import { buttonAllowed, instanceKey, type SidebarWidget, type StatusLine } from "./widgetsModel";
import { menubarChoices, menubarPrefs, saveMenubar, setMenubarInput } from "./menubarPrefs";
import { keptWidgets, saveKept, setSidebarInput, setTopbarInput, sidebarWidgets, topbarWidgets, widgetStates } from "./widgets";

type Ref = Pick<SidebarWidget, "app" | "widget" | "input">;
/** `screen`: a widget kept on screen (state/keptWidgets.ts). */
export type ChoicePlace = "sidebar" | "topbar" | "menubar" | "screen";
/** The open sheet: one that is placed, changed at once, or one more of a widget, placed with its choices by the sheet's button. */
export type ChoiceAsk = { kind: "placed"; place: ChoicePlace; /** In the menu bar a widget stands once, so there it is `menubarId`. */ id: string } | { kind: "another"; app: string; widget: string; size: "s" | "m" };
export const choiceAsk = signal<ChoiceAsk | null>(null);

const defOf = (w: Pick<Ref, "app" | "widget">) => appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget);
/** What there is to choose; empty for a widget that declares nothing, and then nothing of this shows. */
export const optionsOf = (w: Pick<Ref, "app" | "widget">): readonly WidgetOption[] => defOf(w)?.options ?? [];
/**
 * There is something to choose, and it may be shown now: the names of a person's notes and events stand in the sheet, so it follows the
 * widget's own buttons and is not there while Mini is locked, or while Presenting for a widget that is not public.
 */
export const canChoose = (w: Ref): boolean => optionsOf(w).length > 0 && audienceFilter({}, defOf(w)?.privacy, "sidebar", instanceKey(w.app, w.widget, w.input)).interactive;

/** What the data on screen says was chosen, only where the widget is shown in full. */
function chosenOf(w: Ref): WidgetData["chosen"] {
  const st = widgetStates.value[instanceKey(w.app, w.widget, w.input)];
  if (!st?.data || st.status === "off" || !optionsOf(w).length) return undefined;
  const f = audienceFilter(st.data, defOf(w)?.privacy, "sidebar", instanceKey(w.app, w.widget, w.input));
  return f.level === "full" ? (f.data as unknown as WidgetData | undefined)?.chosen ?? undefined : undefined;
}
/** What the widget is called, in two parts: its own title, and what was chosen where its data says so ("Packing for Goa" alone, for an option that is the title). */
export const titleParts = (w: Ref, title: string) => widgetTitleParts(optionsOf(w), title, chosenOf(w)?.text);
/** The same in one line: "My open tasks · Website". */
export const titleWithChoice = (w: Ref, title: string): string => titleParts(w, title).said;

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** "Choose a recipe": the name of an option as the thing to choose. */
const chooseOne = (o: WidgetOption): string => `Choose ${/^[aeiou]/i.test(o.label) ? "an" : "a"} ${lower(o.label)}`;
/**
 * The line of a widget whose chosen note, event or board is gone: it shows what it shows by default, and says so. And of one that has
 * nothing to show until something is chosen ("One note"): its button opens the sheet.
 */
export function choiceLine(w: Ref): StatusLine | null {
  const chosen = chosenOf(w), find = (id?: string) => (id ? optionsOf(w).find((x) => x.id === id) : undefined);
  const gone = find(chosen?.gone), ask = find(chosen?.ask);
  const button = (label: string) => (canChoose(w) ? { action: "choose" as const, actionLabel: label } : {});
  if (gone) {
    const shows = ask ? undefined : gone.choices?.find((c) => c.value === (gone.default ?? gone.choices?.[0]?.value))?.label;
    return { tone: "info", text: `That ${lower(gone.label)} is not here.${shows ? ` Showing: ${shows}.` : ""}`, ...button(ask ? "Choose another" : "Choose") };
  }
  return ask ? { tone: "info", text: "Nothing chosen yet", said: true, ...button(chooseOne(ask)) } : null;
}

/** Where a widget on screen is placed, to open its sheet from its own card. */
export function placeOf(w: Ref & { id: string }): ChoicePlace {
  const at = (list: readonly { id: string }[]) => list.some((x) => x === w);
  return at(topbarWidgets.peek()) ? "topbar" : at(keptWidgets.peek()) ? "screen" : "sidebar";
}
function setKeptInput(id: string, input: Ref["input"]): boolean {
  const list = keptWidgets.peek(), w = list.find((x) => x.id === id);
  if (!w || list.some((x) => x !== w && instanceKey(x.app, x.widget, x.input) === instanceKey(w.app, w.widget, input))) return false;
  const { input: _was, ...rest } = w;
  saveKept(list.map((x) => (x === w ? { ...rest, ...(input ? { input } : {}) } : x)));
  return true;
}
export const openChoices = (place: ChoicePlace, id: string): void => { choiceAsk.value = { kind: "placed", place, id }; };

/** What `from` answered: the choices, and with none of them what makes there be some, in the app's words. */
export interface Choices { list: WidgetChoice[]; none?: string; /** The app has others: what is typed is asked for too. */ more?: boolean }
export const menubarId = (w: Pick<Ref, "app" | "widget">): string => `${w.app}/${w.widget}`;
/** The widget a sheet is about, as it is placed now. Read inside a component it follows the change. */
export function placedAt(place: ChoicePlace, id: string): Ref | undefined {
  if (place === "menubar") return menubarChoices.value.widgets.find((w) => menubarId(w) === id);
  return (place === "topbar" ? topbarWidgets.value : place === "screen" ? keptWidgets.value : sidebarWidgets.value).find((x) => x.id === id);
}
/** False when another one there shows the same already; in the menu bar there is only one of each. */
function setInput(place: ChoicePlace, id: string, input: Ref["input"]): boolean {
  if (place !== "menubar") return (place === "topbar" ? setTopbarInput : place === "screen" ? setKeptInput : setSidebarInput)(id, input);
  const w = placedAt(place, id);
  if (w) void saveMenubar(setMenubarInput(menubarPrefs.peek(), w, input));
  return true;
}

/** What `from` answers for a widget that is set like this, or for the words `typed` to find one. Refused or failed is an error in words. */
export async function askChoices(app: string, o: WidgetOption, input: Ref["input"], typed?: string): Promise<Choices> {
  if (!o.from || !buttonAllowed(appById.peek().get(app), o.from)) return { list: [] };
  const r = await api.invoke({ action: o.from, input: { ...input, ...(typed ? { [WIDGET_FIND_KEY]: typed } : {}) } });
  if (r.status === "denied") throw new Error(r.error.message);
  return r.status === "pending" ? { list: [] } : { list: readWidgetChoices(r.output), none: readWidgetNone(r.output), more: readWidgetMore(r.output) };
}

/** "Add another recipe" for a widget that is the thing chosen, else "Add another My open tasks". */
export const anotherTitle = (w: Pick<Ref, "app" | "widget">, title: string): string => { const o = optionsOf(w).find((x) => x.title); return `Add another ${o ? lower(o.label) : title}`; };

export const SAME_THERE = "You have one that shows this already.";
let lastSaid: number | undefined;
/** Change one choice of a placed widget at once, with Undo. Answers why not, in words. */
export function choose(place: ChoicePlace, id: string, option: string, value: string | number | boolean): string | undefined {
  const w = untracked(() => placedAt(place, id));
  if (!w) return undefined;
  const was = w.input, next = withWidgetOption(optionsOf(w), was, option, value);
  if (instanceKey(w.app, w.widget, next) === instanceKey(w.app, w.widget, was)) return undefined;
  if (!setInput(place, id, next)) return SAME_THERE;
  // One notice for the sheet: the one before it goes, so Undo always takes back what was changed last.
  if (lastSaid !== undefined) dismissToast(lastSaid);
  lastSaid = toast(`Changed what ${defOf(w)?.title ?? "the widget"} shows`, { icon: "check", undo: true, action: "Undo", onAction: () => { setInput(place, id, was); } });
  return undefined;
}

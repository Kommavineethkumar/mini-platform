// "Choose what it shows…": what a person chose about a placed widget (docs/CONTRACT.md § 3.7 "Choosing what it shows"). The app declares
// the options (`widgets[].options`), the placement keeps the answers in its `input`, and the widget's own data says what was chosen.
// Which sheet is open is here; frame/WidgetChoices.tsx draws it, for the sidebar, the top bar and the Widget Gallery alike.
import { signal, untracked } from "@preact/signals";
import { readWidgetChoices, withWidgetOption, type WidgetChoice, type WidgetData, type WidgetOption } from "@mini/types";
import { api } from "../api/client";
import { appById, dismissToast, toast } from "./store";
import { audienceFilter } from "./widgetAudience";
import { buttonAllowed, instanceKey, type SidebarWidget, type StatusLine } from "./widgetsModel";
import { keptWidgets, saveKept, setSidebarInput, setTopbarInput, sidebarWidgets, topbarWidgets, widgetStates } from "./widgets";

type Ref = Pick<SidebarWidget, "app" | "widget" | "input">;
/** `screen`: a widget kept on screen (state/keptWidgets.ts). */
export type ChoicePlace = "sidebar" | "topbar" | "screen";
/** The open sheet: one that is placed, changed at once, or one more of a widget, placed with its choices by the sheet's button. */
export type ChoiceAsk = { kind: "placed"; place: ChoicePlace; id: string } | { kind: "another"; app: string; widget: string; size: "s" | "m" };
export const choiceAsk = signal<ChoiceAsk | null>(null);

const defOf = (w: Pick<Ref, "app" | "widget">) => appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget);
/** What there is to choose; empty for a widget that declares nothing, and then nothing of this shows. */
export const optionsOf = (w: Pick<Ref, "app" | "widget">): readonly WidgetOption[] => defOf(w)?.options ?? [];
/**
 * There is something to choose, and it may be shown now: the names of a person's notes and events stand in the sheet, so it follows the
 * widget's own buttons and is not there while Mini is locked, or while Presenting for a widget that is not public.
 */
export const canChoose = (w: Pick<Ref, "app" | "widget">): boolean => optionsOf(w).length > 0 && audienceFilter({}, defOf(w)?.privacy, "sidebar").interactive;

/** What the data on screen says was chosen, only where the widget is shown in full. */
function chosenOf(w: Ref): WidgetData["chosen"] {
  const st = widgetStates.value[instanceKey(w.app, w.widget, w.input)];
  if (!st?.data || st.status === "off" || !optionsOf(w).length) return undefined;
  const f = audienceFilter(st.data, defOf(w)?.privacy, "sidebar");
  return f.level === "full" ? (f.data as unknown as WidgetData | undefined)?.chosen ?? undefined : undefined;
}
const TEXT_MAX = 60;
/** "My open tasks · Website": the widget's title with what was chosen, where its data says so. */
export function titleWithChoice(w: Ref, title: string): string {
  const text = chosenOf(w)?.text?.trim();
  return text ? `${title} · ${[...text].slice(0, TEXT_MAX).join("")}` : title;
}

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** The line of a widget whose chosen note, event or board is gone: it shows what it shows by default, and says so. */
export function goneLine(w: Ref): StatusLine | null {
  const gone = chosenOf(w)?.gone;
  const o = gone ? optionsOf(w).find((x) => x.id === gone) : undefined;
  if (!o) return null;
  const shows = o.choices?.find((c) => c.value === (o.default ?? o.choices?.[0]?.value))?.label;
  return { tone: "info", text: `That ${lower(o.label)} is not here.${shows ? ` Showing: ${shows}.` : ""}`, ...(canChoose(w) ? { action: "choose" as const, actionLabel: "Choose" } : {}) };
}

/** Where a widget on screen is placed, to open its sheet from its own card. */
export function placeOf(w: Ref & { id: string }): ChoicePlace {
  const at = (list: readonly { id: string }[]) => list.some((x) => x === w);
  return at(topbarWidgets.peek()) ? "topbar" : at(keptWidgets.peek()) ? "screen" : "sidebar";
}
/** The placed widget a sheet is about. Read in a component, so it follows the list. */
export const placedAt = (place: ChoicePlace, id: string): (Ref & { id: string }) | undefined =>
  (place === "topbar" ? topbarWidgets.value : place === "screen" ? keptWidgets.value : sidebarWidgets.value).find((x) => x.id === id);
function setKeptInput(id: string, input: Ref["input"]): boolean {
  const list = keptWidgets.peek(), w = list.find((x) => x.id === id);
  if (!w || list.some((x) => x !== w && instanceKey(x.app, x.widget, x.input) === instanceKey(w.app, w.widget, input))) return false;
  const { input: _was, ...rest } = w;
  saveKept(list.map((x) => (x === w ? { ...rest, ...(input ? { input } : {}) } : x)));
  return true;
}
export const openChoices = (place: ChoicePlace, id: string): void => { choiceAsk.value = { kind: "placed", place, id }; };

/** What `from` answers for a widget that is set like this. Refused or failed is an error in words. */
export async function askChoices(app: string, o: WidgetOption, input: Ref["input"]): Promise<WidgetChoice[]> {
  if (!o.from || !buttonAllowed(appById.peek().get(app), o.from)) return [];
  const r = await api.invoke({ action: o.from, input: input ?? {} });
  if (r.status === "denied") throw new Error(r.error.message);
  return r.status === "pending" ? [] : readWidgetChoices(r.output);
}

export const SAME_THERE = "You have one that shows this already.";
let lastSaid: number | undefined;
/** Change one choice of a placed widget at once, with Undo. Answers why not, in words. */
export function choose(place: ChoicePlace, id: string, option: string, value: string | number | boolean): string | undefined {
  const set = place === "topbar" ? setTopbarInput : place === "screen" ? setKeptInput : setSidebarInput;
  const w = untracked(() => placedAt(place, id));
  if (!w) return undefined;
  const was = w.input, next = withWidgetOption(optionsOf(w), was, option, value);
  if (instanceKey(w.app, w.widget, next) === instanceKey(w.app, w.widget, was)) return undefined;
  if (!set(id, next)) return SAME_THERE;
  // One notice for the sheet: the one before it goes, so Undo always takes back what was changed last.
  if (lastSaid !== undefined) dismissToast(lastSaid);
  lastSaid = toast(`Changed what ${defOf(w)?.title ?? "the widget"} shows`, { icon: "check", undo: true, action: "Undo", onAction: () => { set(id, was); } });
  return undefined;
}

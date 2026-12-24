// What a person chose for one tile (`widgets[].options`, CONTRACT § 3.7 "Choosing what it shows"): its title, the line and button under
// it, and whether there is something to choose. The answers are the tile's `input`, as any settings are; ChoicesDialog.tsx is the sheet.
import { Button, WidgetStateLine } from "@mini/kit";
import { widgetChoiceNote, widgetTitleParts, type WidgetChosen, type WidgetOption } from "@mini/types";
import type { Instance, WidgetData } from "../core/types";
import type { Store } from "../store";
import { modal } from "./ctx";
import { audience, redact } from "./Redacted";

export const tileOptions = (store: Store, inst: Instance): readonly WidgetOption[] => store.decl(inst)?.options ?? [];

/** The sheet shows the names of a person's notes and boards, so it is there only while the tile's own buttons work, and not on a layout that is set. */
export function canChooseTile(store: Store, inst: Instance): boolean {
  void audience.value; // subscribe
  return !store.fixed.value && tileOptions(store, inst).length > 0 && redact({}, store.decl(inst)?.privacy).interactive;
}

/** What the tile's data says was chosen, only where it is shown in full. */
function chosenOf(store: Store, inst: Instance, data: WidgetData | undefined): WidgetChosen | undefined {
  if (!data?.chosen || !tileOptions(store, inst).length) return undefined;
  const r = redact(data, store.decl(inst)?.privacy);
  return r.level === "full" ? (r.data as WidgetData | undefined)?.chosen : undefined;
}

/** The tile's title with what was chosen. A name the person gave the tile stands as they wrote it. */
export const chosenTitle = (store: Store, inst: Instance, title: string, data: WidgetData | undefined): string =>
  (inst.title ? title : widgetTitleParts(tileOptions(store, inst), title, chosenOf(store, inst, data)?.text).said);

/** "That note is not here. Showing: Every note." with Choose, or only the button when nothing is chosen yet. */
export function ChoiceLine({ store, inst, data }: { store: Store; inst: Instance; data: WidgetData | undefined }) {
  const note = widgetChoiceNote(tileOptions(store, inst), chosenOf(store, inst, data));
  if (!note) return null;
  const open = canChooseTile(store, inst) ? () => { modal.value = { t: "choices", id: inst.id }; } : undefined;
  if (!note.text) return open ? <div><Button size="sm" haspopup="dialog" onClick={open}>{note.button}</Button></div> : null;
  return <WidgetStateLine tone="muted" text={note.text} action={open && { label: note.button, onClick: open }} />;
}

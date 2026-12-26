// The line under a widget in the list of what the menu bar shows (Settings › Menu bar): what its row says now, or, for one that has
// nothing to say, that its row is left out until it does. Without it a widget ticked while it is quiet looks as if it did not work.
import { audienceFilter } from "./widgetAudience";
import { glanceButton } from "./glanceModel";
import { appById } from "./store";
import { readWidget, widgetStates } from "./widgets";
import { buttonAllowed, instanceKey, topbarChip } from "./widgetsModel";

type Ref = { app: string; widget: string; input?: Record<string, unknown> };

/** Nothing until the widget has answered, or while it is off. Its words are its glance and a button's label, never a name. */
export function menubarNote(w: Ref): string | undefined {
  const app = appById.value.get(w.app), key = instanceKey(w.app, w.widget, w.input), st = widgetStates.value[key];
  const data = st?.data as { kind?: string; actions?: { id: string }[]; empty?: { action?: { id: string } } } | null | undefined;
  if (!app || !data || st?.status === "off") return undefined;
  const privacy = app.manifest.widgets?.find((x) => x.id === w.widget)?.privacy;
  const chip = topbarChip(audienceFilter(data, privacy, "topbar", key), "");
  if (!chip) return undefined;
  if (data.kind !== "empty") return chip.text ? `Now: ${chip.text}` : undefined;
  const first = Array.isArray(data.actions) ? data.actions[0] : data.empty?.action;
  const button = first && buttonAllowed(app, first.id) && audienceFilter(data, privacy, "sidebar", key).interactive ? glanceButton(first) : undefined;
  return `Nothing to say now. The row appears when there is.${button ? ` Until then, “${button.label}” is in ${app.manifest.name}.` : ""}`;
}

/** Ask those that have not answered yet, one after the other: the list opens at once and fills in. */
export async function readForNotes(list: readonly Ref[], stop: () => boolean): Promise<void> {
  for (const w of list) {
    if (stop()) return;
    if (!widgetStates.peek()[instanceKey(w.app, w.widget, w.input)]) await readWidget({ app: w.app, widget: w.widget, input: w.input });
  }
}

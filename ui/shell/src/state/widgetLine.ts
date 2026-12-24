// What a widget says besides its data (out of date, paused, failing, stopped because an area was taken back) and the one thing that
// puts it right. The sidebar's card and the top bar's card both ask this, so they say and do the same.
import type { WidgetState } from "@mini/types";
import { appById, openCore, openView } from "./store";
import { readWidget, resumeWidget, widgetNow } from "./widgets";
import { choiceLine, openChoices, placeOf } from "./widgetOptions";
import { statusLine, type SidebarWidget, type StatusLine } from "./widgetsModel";
import { takenAreas, takenLibraryParams, takenWidgetText, widgetTakenBy, type WidgetTaken } from "./widgetsTaken";

type Placed = Pick<SidebarWidget, "id" | "app" | "widget" | "input">;
export interface WidgetLine { line: StatusLine | null; taken?: WidgetTaken }

/** Read in a component, so it redraws as the state and the clock move on. */
export function widgetLine(w: Placed, st: WidgetState | undefined): WidgetLine {
  const name = appById.value.get(w.app)?.manifest.name;
  // Round one hundred and nine: a widget that needs an area the person took back stopped asking; its line says so and why.
  const taken = widgetTakenBy(w);
  return taken
    ? { taken, line: { tone: "warn", text: takenWidgetText(taken, name ?? "its app", st?.updatedAt, widgetNow.value), action: "allow", actionLabel: "Open in Library" } }
    : { line: statusLine(st, widgetNow.value, name) ?? choiceLine(w) };
}

/** Press the line's button. */
export function fixWidget(w: Placed, { line, taken }: WidgetLine): void {
  if (line?.action === "resume") void resumeWidget(w);
  else if (line?.action === "retry") void readWidget(w, true);
  else if (line?.action === "signin") openView({ appId: "core", viewId: "settings", params: { section: "accounts" } });
  else if (line?.action === "install") openCore("widgets");
  else if (line?.action === "enable") openCore("library", `app/${w.app}`);
  else if (line?.action === "choose") openChoices(placeOf(w), w.id);
  else if (line?.action === "allow") openCore("library", `app/${w.app}`, takenLibraryParams(w.app, taken ? takenAreas(taken) : undefined)); // round 145: at those areas
}

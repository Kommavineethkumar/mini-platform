// "Widgets for this project…", the shell's side: which widgets of its plan (state/projectWidgets.ts) the apps here offer, and whether they
// may be named now. Apart from the dialog, so a project's menu can ask without loading it.
import { supportsPlacement } from "@mini/types";
import { lockedNow, presenting } from "./audience";
import { PROJECT_PLAN, type Offered } from "./projectWidgets";
import { appById } from "./store";
import { optionsOf } from "./widgetOptions";

/** The widgets of the plan that the apps here have, for the sidebar. */
export function offeredNow(): Offered[] {
  return PROJECT_PLAN.flatMap((x) => {
    const app = appById.value.get(x.app), def = app?.enabled ? app.manifest.widgets?.find((w) => w.id === x.widget) : undefined;
    return app && def && supportsPlacement(def, "sidebar") ? [{ app: x.app, appName: app.manifest.name, widget: x.widget, title: def.title, options: optionsOf(x) }] : [];
  });
}
/** A project can have widgets of its own here, and they may be named now. */
export const canMakeProjectWidgets = (): boolean => !lockedNow.value && !presenting.value && offeredNow().length > 0;

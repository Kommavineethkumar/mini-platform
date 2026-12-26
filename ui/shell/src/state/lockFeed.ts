// Feeds the lock screen's widgets (state/lockWidgets.ts) from the widgets the shell already keeps fresh while Mini is unlocked: the
// sidebar's widget block (AK8). While locked nothing is fetched and nothing is published, so the lock screen only ever holds forms
// that were reduced before the lock (`publishLockWidget` keeps raw data only when the widget could show in full while locked anyway).
import { effect, untracked } from "@preact/signals";
import { lockedNow, widgetsWhenLocked } from "./audience";
import { lockFeed, publishLockWidget, removeLockWidget } from "./lockWidgets";
import { appById } from "./store";
import { widgetStates, sidebarWidgets } from "./widgets";
import { widgetsCovered } from "./widgetsCovered";
import { instanceKey } from "./widgetsModel";

/** Start mirroring on-screen widget data into the lock feed. Returns the stop function. */
export function startLockFeed(): () => void {
  return effect(() => {
    if (lockedNow.value) return;
    const whenLocked = widgetsWhenLocked.value;
    const states = widgetStates.value;
    // Covered, they are not on the lock screen either.
    const list = widgetsCovered.value ? [] : sidebarWidgets.value;
    const apps = appById.value;
    untracked(() => {
      const live = new Set<string>();
      for (const w of list) {
        const app = apps.get(w.app);
        const def = app?.manifest.widgets?.find((x) => x.id === w.widget);
        const st = states[instanceKey(w.app, w.widget, w.input)];
        if (!app || !def || !st?.data) continue;
        const key = `${w.app}/${w.widget}`;
        live.add(key);
        publishLockWidget({ key, appId: w.app, title: def.title, icon: app.manifest.icon && !/[./]/.test(app.manifest.icon) ? app.manifest.icon : undefined, privacy: def.privacy, data: st.data }, whenLocked);
      }
      for (const k of Object.keys(lockFeed.peek())) if (!live.has(k)) removeLockWidget(k);
    });
  });
}

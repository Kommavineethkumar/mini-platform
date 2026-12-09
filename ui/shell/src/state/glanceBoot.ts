// Connects the glance relay to the main shell's state: what is published to the menu bar popover and the notch island, and which
// existing shell functions carry out what the person presses there. Only the main window runs this; it is the single owner of live
// state (islandActivities.ts), so the surfaces outside it are told what to show rather than keeping lists of their own.
import { computed, effect, signal } from "@preact/signals";
import { api } from "../api/client";
import { routeEnv } from "../frame/voice/routeEnv";
import { audienceContext, lockedNow } from "./audience";
import { glancePopoverOpen, postGlance, postGlanceResult, setGlanceDispatchHandler, setGlanceResendHandler } from "./desktopBridge";
import { buildGlance, type GlanceAudience, type GlanceTarget } from "./glanceModel";
import { createGlancePublisher, performGlanceAct, type GlanceEnv } from "./glanceWire";
import { activityNow, activityState, buildPresented, routeAct } from "./islandActivities";
import { wireIsland } from "./islandWire";
import { menubarPrefs, placedInMenubar, wireMenubarPrefs } from "./menubarPrefs";
import { dnd } from "./proactive";
import { statusView, wireStatus } from "./status";
import { appById, islandEntries, pendingRequests } from "./store";
import { pressTopbarAction } from "./topbarActions";
import { audienceFilter } from "./widgetAudience";
import { unwatchWidgets, watchWidgets, widgetStates, wireWidgets } from "./widgets";
import { instanceKey, topbarChip } from "./widgetsModel";

/** Set when the popover's "Customize…" was pressed; the main window opens the dialog and clears it. */
export const menubarCustomizeOpen = signal(false);

const WIDGET_HOLDER = "menubar";
const nameOf = (appId: string) => appById.value.get(appId)?.manifest.name ?? appId;
const manifestOf = (appId: string) => appById.value.get(appId)?.manifest;

/** The placed widgets and pinned actions installed apps still offer (menubarPrefs.ts). */
const placed = computed(() => placedInMenubar(menubarPrefs.value, manifestOf));

/**
 * A placed widget as one line: its title and the text of its `glance`, after the shared redaction function for the top bar surface
 * (never above a glance, whoever is looking). A widget that has not answered yet, or is off, shows its title alone.
 */
export const glanceWidgets = computed(() => placed.value.widgets.map((w) => {
  const st = widgetStates.value[instanceKey(w.appId, w.widget)];
  const def = manifestOf(w.appId)?.widgets?.find((x) => x.id === w.widget);
  const chip = st && st.status !== "off" && st.data ? topbarChip(audienceFilter(st.data, def?.privacy, "topbar"), w.title) : null;
  return { ...w, text: chip?.text ?? "" };
}));

export const glanceAudience = computed<GlanceAudience>(() => (lockedNow.value ? "locked" : audienceContext.value.presenting ? "presenting" : dnd.value ? "dnd" : "open"));

export const glanceNow = computed(() => {
  const prefs = menubarPrefs.value;
  // A pending request is already listed under "Needs you"; the old-style island entry for it would say the same thing twice.
  const activities = buildPresented(activityState.value, islandEntries.value, nameOf, activityNow.value, audienceContext.value)
    .filter((a) => !a.legacy?.requestId && a.legacy?.state !== "needs" && !prefs.hideActivities.includes(a.appId));
  const status = statusView.value.shown.filter((s) => !prefs.hideStatus.includes(s.appId))
    .map((s) => ({ appId: s.appId, icon: s.icon, text: s.text, tint: s.tint, progress: s.progress }));
  return buildGlance({
    audience: glanceAudience.value, requests: pendingRequests.value, activities, status,
    widgets: glanceWidgets.value, actions: placed.value.actions, nameOf,
  });
});

function open(target: GlanceTarget) {
  // The desktop has already brought the main window forward; this only goes to the right place in it.
  if (target === "mini") return;
  if (target === "requests") routeEnv.openRequests();
  else if (target === "customize") menubarCustomizeOpen.value = true;
  else routeEnv.openApp(target.appId);
}

export const glanceEnv: GlanceEnv = {
  async decide(id, decision) { await api.decide(id, decision === "allow" ? "allow_once" : "deny", undefined, undefined, undefined, "menubar"); },
  routeActivity: (key, action) => routeAct(routeEnv, "action", key, action, activityState.value, islandEntries.value, audienceContext.peek()) === "ok" ? "ok" : "ignored",
  async invokeAction(appId, id) {
    const a = appById.value.get(appId)?.manifest.topbar?.actions?.find((x) => x.id === id);
    if (!a) throw new Error("No longer available");
    await pressTopbarAction(appId, a);
  },
  open,
};

let wired = false;
/** Idempotent. Main window only. */
export function wireGlance(): void {
  if (wired) return;
  wired = true;
  wireStatus();
  wireIsland();
  wireWidgets();
  wireMenubarPrefs();
  // Placed widgets refresh only while the popover is on screen and Mini is unlocked, like a hidden or locked top bar.
  effect(() => {
    const list = glancePopoverOpen.value && !lockedNow.value ? placed.value.widgets : [];
    if (list.length) void watchWidgets(WIDGET_HOLDER, list.map((w) => ({ app: w.appId, widget: w.widget })));
    else void unwatchWidgets(WIDGET_HOLDER);
  });
  const publisher = createGlancePublisher(postGlance);
  effect(() => { publisher.offer(glanceNow.value); });
  setGlanceResendHandler(() => publisher.resend());
  setGlanceDispatchHandler((msg) => {
    void performGlanceAct(glanceNow.peek(), msg.act, glanceEnv).then((r) => postGlanceResult(msg.from, msg.id, r.ok, r.message));
  });
}

export { glancePopoverOpen };

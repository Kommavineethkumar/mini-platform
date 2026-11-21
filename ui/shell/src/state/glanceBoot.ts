// Connects the glance relay to the main shell's state: what is published to the menu bar popover and the notch island, and which
// existing shell functions carry out what the person presses there. Only the main window runs this; it is the single owner of live
// state (islandActivities.ts), so the surfaces outside it are told what to show rather than keeping lists of their own.
import { computed, effect, signal } from "@preact/signals";
import { api } from "../api/client";
import { routeEnv } from "../frame/voice/routeEnv";
import { audienceContext, lockedNow, presenting } from "./audience";
import { glancePopoverOpen, postGlance, postGlanceResult, setGlanceDispatchHandler, setGlanceResendHandler } from "./desktopBridge";
import { buildGlance, type GlanceAction, type GlanceAudience, type GlanceTarget, type GlanceWidget } from "./glanceModel";
import { createGlancePublisher, performGlanceAct, type GlanceEnv } from "./glanceWire";
import { activityNow, activityState, buildPresented, routeAct } from "./islandActivities";
import { wireIsland } from "./islandWire";
import { dnd } from "./proactive";
import { statusView, wireStatus } from "./status";
import { appById, islandEntries, pendingRequests } from "./store";
import { pressTopbarAction } from "./topbarActions";

/** What the person placed in the menu bar: widgets and pinned actions. Filled by menubarPrefs.ts; empty until then. */
export const glancePlaced = signal<{ widgets: GlanceWidget[]; actions: GlanceAction[] }>({ widgets: [], actions: [] });
/** Apps whose activities or status items the person hid from the menu bar. */
export const glanceHidden = signal<{ activities: ReadonlySet<string>; status: ReadonlySet<string> }>({ activities: new Set(), status: new Set() });
/** Set when the popover's "Customize…" was pressed; the main window opens the dialog and clears it. */
export const menubarCustomizeOpen = signal(false);

const nameOf = (appId: string) => appById.value.get(appId)?.manifest.name ?? appId;

export const glanceAudience = computed<GlanceAudience>(() => (lockedNow.value ? "locked" : presenting.value ? "presenting" : dnd.value ? "dnd" : "open"));

export const glanceNow = computed(() => {
  const hidden = glanceHidden.value;
  // A pending request is already listed under "Needs you"; the old-style island entry for it would say the same thing twice.
  const activities = buildPresented(activityState.value, islandEntries.value, nameOf, activityNow.value, audienceContext.value)
    .filter((a) => !a.legacy?.requestId && a.legacy?.state !== "needs" && !hidden.activities.has(a.appId));
  const status = statusView.value.shown.filter((s) => !hidden.status.has(s.appId))
    .map((s) => ({ appId: s.appId, icon: s.icon, text: s.text, tint: s.tint, progress: s.progress }));
  return buildGlance({
    audience: glanceAudience.value, requests: pendingRequests.value, activities, status,
    widgets: glancePlaced.value.widgets, actions: glancePlaced.value.actions, nameOf,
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
  const publisher = createGlancePublisher(postGlance);
  effect(() => { publisher.offer(glanceNow.value); });
  setGlanceResendHandler(() => publisher.resend());
  setGlanceDispatchHandler((msg) => {
    void performGlanceAct(glanceNow.peek(), msg.act, glanceEnv).then((r) => postGlanceResult(msg.from, msg.id, r.ok, r.message));
  });
}

export { glancePopoverOpen };

// Who is looking at the widgets (docs/design/app-kinds.md § 7.4, AK9; CONTRACT § 3.7 "Presentation levels").
//
// The shell knows four things that decide how much a widget may show: whether Mini is locked (state/lock.ts), the Presenting switch
// (core setting `privacy.presenting`), `privacy.widgetsWhenLocked`, and the organisation's ceilings (`dashboard.audience.*` in
// `GET /api/v1/policy`). They are combined here into one `AudienceContext`, handed to the shared redaction function
// (`redactWidgetOutput`, `@mini/types`) by whatever draws a widget, and posted to every app frame as the bridge message `audience`
// so the Dashboard (an app) redacts the same way.
import { computed, effect, signal } from "@preact/signals";
import { audiencePolicyFromOrg, redactWidgetOutput, type AudienceContext, type AudiencePolicy, type RedactedWidget, type WidgetSurface, type WidgetsWhenLocked } from "@mini/types";
import { api } from "../api/client";
import { broadcast } from "../frame/bridge";
import { eventTaps, failToast } from "./store";
import { protection, showsLock } from "./lock";
import { PRESENTING_KEY, WHEN_LOCKED_KEY, audienceSettings } from "./audienceModel";

/** The Presenting switch: screen sharing mode that redacts private data everywhere. */
export const presenting = signal(false);
export const widgetsWhenLocked = signal<WidgetsWhenLocked>("redact");
/** The organisation's ceilings (`dashboard.audience.*`); empty outside an organisation. */
export const orgAudience = signal<AudiencePolicy>({});
/** Mini is locked (idle lock, vault locked, the person locked it). */
export const lockedNow = computed(() => showsLock(protection.value));

/** Glance-safe (Labs, state/glanceSafeStore.ts): someone beside you, sharing or away. While set, the window redacts as if presenting,
 *  without touching the Presenting switch itself. False with the lab off. */
export const shieldFromGlance = signal(false);

/** The viewer for anything drawn in the main window. A drawing surface adds its own `surface`. */
export const audienceContext = computed<AudienceContext>(() => ({
  locked: lockedNow.value,
  presenting: presenting.value || shieldFromGlance.value,
  widgetsWhenLocked: widgetsWhenLocked.value,
  policy: orgAudience.value,
}));

/** **Every widget the shell draws goes through this**: the shared redaction function with the current audience. */
export function redactForShell(data: unknown, privacy: string | undefined, surface: WidgetSurface = "dashboard"): RedactedWidget {
  return redactWidgetOutput(data, privacy, { ...audienceContext.value, surface });
}

/** Apply `privacy.presenting` and `privacy.widgetsWhenLocked` from the core settings. */
export function applyAudienceSettings(settings: unknown): void {
  const a = audienceSettings(settings);
  if (presenting.value !== a.presenting) presenting.value = a.presenting;
  if (widgetsWhenLocked.value !== a.widgetsWhenLocked) widgetsWhenLocked.value = a.widgetsWhenLocked;
}

/** Turn the Presenting switch on or off. Optimistic: the redaction is on screen before the save returns. */
export function setPresenting(on: boolean): void {
  const before = presenting.value;
  presenting.value = on;
  api.saveCoreSettings({ [PRESENTING_KEY]: on }).catch((e) => { presenting.value = before; failToast(e); });
}

export function setWidgetsWhenLocked(v: WidgetsWhenLocked): void {
  const before = widgetsWhenLocked.value;
  widgetsWhenLocked.value = v;
  api.saveCoreSettings({ [WHEN_LOCKED_KEY]: v }).catch((e) => { widgetsWhenLocked.value = before; failToast(e); });
}

/** The organisation's ceilings for the active context (`GET /api/v1/policy`). A host that cannot answer leaves the last known value. */
export async function refreshOrgAudience(): Promise<void> {
  try {
    const p = await api.policy();
    orgAudience.value = p.org ? audiencePolicyFromOrg(p.policy?.dashboard) : {};
  } catch { /* keep what we know */ }
}

let wired = false;
/** Once the shell is ready: read the settings and the policy, keep them fresh, and tell every app frame the audience. */
export function wireAudience(): void {
  if (wired) return;
  wired = true;
  const load = async () => { const cs = await api.coreSettings().catch(() => null); if (cs) applyAudienceSettings(cs); };
  void load();
  void refreshOrgAudience();
  eventTaps.add((ev) => {
    if (ev.type === "settings.changed") {
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (!keys.length || keys.some((k) => k === PRESENTING_KEY || k === WHEN_LOCKED_KEY || k === "privacy")) void load();
    } else if (ev.type === "contexts.changed" || ev.type === "policy.changed") void refreshOrgAudience();
  });
  // Frames hear every change (a frame that loads later gets it with its first messages: AppFrame).
  effect(() => { broadcast({ type: "audience", audience: audienceContext.value }); });
  // The lock screen's widgets come from the widgets on screen (state/lockFeed.ts); loaded lazily to keep module cycles out of the store.
  void import("./lockFeed").then((m) => m.startLockFeed());
}

// Ambient rim (Labs, `labs.rim`), the live part: follows the shell's own state and says which pane on screen lights, with what, and how
// strongly for whoever may be looking. The rules are state/rim.ts; the light is frame/Rim.tsx. Display only: nothing here sends, asks
// or changes what the Agent may do. The one preference (Whisper or Clear) stays in this device's localStorage.
import { computed, signal } from "@preact/signals";
import { columnSlots, dockOf, type ViewItem } from "./layout";
import { labRim } from "./labSignals";
import { lockedNow, presenting } from "./audience";
import { glanceAudience, screenShared } from "./glanceSafeStore";
import { activityState } from "./islandActivities";
import { focusedId, islands, layout, pendingRequests } from "./store";
import { toolbarStates } from "./toolbar";
import { talkTarget, voiceLive } from "./talkPointLive";
import { micActive } from "../frame/micRuntime";
import { takeover } from "../frame/voice/hostState";
import { RIM_PREFS_DEFAULT, RIM_PREFS_KEY, parseRimPrefs, rimByPane, rimFor, type RimKind, type RimPane, type RimPrefs, type RimStrength } from "./rim";

function readPrefs(): RimPrefs {
  try { return parseRimPrefs(JSON.parse(globalThis.localStorage?.getItem(RIM_PREFS_KEY) ?? "null")); }
  catch { return { ...RIM_PREFS_DEFAULT }; }
}
export const rimPrefs = signal<RimPrefs>(readPrefs());

/** Whisper or Clear, kept on this device. */
export function setRimStrength(strength: RimStrength): void {
  rimPrefs.value = { ...rimPrefs.peek(), strength };
  try { globalThis.localStorage?.setItem(RIM_PREFS_KEY, JSON.stringify(rimPrefs.peek())); } catch { /* private mode or full: it lasts this session */ }
}

/** The views on screen now: the shown columns and the dock. */
export function shownPanes(): RimPane[] {
  const l = layout.value;
  const items = [...columnSlots(l, l.mode).filter((c): c is ViewItem => !!c), ...(dockOf(l) ? [dockOf(l)!] : [])];
  return items.map((it) => ({ id: it.id, appId: it.appId }));
}

/** How the light shows now, or null when it is out (the lab off, Mini locked, Presenting, sharing, away, Voice on the whole stage). */
export const rimStrength = computed<RimStrength | null>(() => {
  if (!labRim.value) return null;
  // The desktop's word that the screen is shared counts whether or not Glance-safe is on (its audience is "you" with that lab off).
  const audience = screenShared.value ? "sharing" : glanceAudience.value;
  return rimFor({ locked: lockedNow.value, presenting: presenting.value, audience, stage: takeover.value === "stage" }, rimPrefs.value.strength);
});

/** The light for each view on screen, by view id. Empty while the light is out. */
export const rimPanes = computed<ReadonlyMap<string, RimKind>>(() => {
  if (!rimStrength.value) return new Map();
  const tb = toolbarStates.value;
  const holds = new Set(Object.entries(tb).filter(([, s]) => s.agent).map(([id]) => id));
  const mic = micActive.value;
  return rimByPane({
    panes: shownPanes(),
    focusedId: focusedId.value,
    appStates: Object.values(islands.value),
    activities: Object.values(activityState.value.items),
    requests: pendingRequests.value,
    agentHolds: holds,
    micApp: mic?.appId ?? null,
    voiceTarget: voiceLive.value.listening ? talkTarget.value?.instance ?? null : null,
  });
});

/** The light on one view, or null. */
export const rimOf = (id: string): RimKind | null => rimPanes.value.get(id) ?? null;

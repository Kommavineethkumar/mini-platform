// The reads behind the first card (ui/FirstCard.tsx) and the pulse strip (kit MetricExplainer), near the top of the Dashboard.
import { MetricExplainer, useMakesRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import { modal } from "./ctx";
import { pulseMetrics } from "../core/setup";
import type { Store } from "../store";

const PULSE_EVERY_MS = 60_000;

/**
 * Read the checklist state and the pulse once the Dashboard is on screen; the pulse refreshes while it is visible. No timer
 * runs while parked, and showing it again does not tick at once: the store's resume reloads the pulse itself.
 */
export function useSetupAndPulse(store: Store): void {
  useEffect(() => {
    void store.loadSetup();
    void store.loadPulse();
    // `store.hidden` also counts the lifecycle, which the frame's activity does not.
    return mini.activeInterval(() => { if (!store.hidden) void store.loadPulse(); }, PULSE_EVERY_MS, { resume: "never" });
  }, [store]);
  // Opening the gallery, from anywhere, is remembered as having looked through the widgets.
  const m = modal.value;
  useEffect(() => { if (m?.t === "gallery") store.noteSetup("explored"); }, [m?.t]);
}

export function PulseStrip({ store }: { store: Store }) {
  const doc = store.doc.value;
  const box = useRef<HTMLDivElement>(null);
  // Calm at rest: only counts that are known and above zero, the widget count only while editing, and no activity count over a
  // dashboard whose Recent activity says it in words (unless something was refused or failed).
  const editing = store.editing.value, told = !!doc?.items.some((i) => i.ref.t === "builtin" && i.ref.id === "activity");
  // While the first card asks what to do first, how much was done is not worth a word yet.
  const first = !!store.setup.value && !store.setup.value.dismissed;
  const metrics = !doc ? [] : pulseMetrics(doc, store.pulse.value, store.minute.value)
    .filter((m) => typeof m.value === "number" && m.value > 0 && (editing || (m.id !== "widgets" && !(m.id === "activity" && (first || (told && m.status !== "warn"))))));
  // The counts come and go with Edit: what stands under them slides that far.
  useMakesRoom(box, metrics.length ? "pulse" : "");
  return (
    <div ref={box}>{metrics.length > 0 && <div class="pulse" role="group" aria-label="Workspace pulse" data-mini-region="pulse" data-mini-region-label="Workspace pulse">
      {metrics.map((m) => (
        <MetricExplainer key={m.id} compact label={m.label} value={m.value} status={m.status} note={m.note}
          breakdown={m.parts.length ? m.parts.map((p) => ({ label: p.label, value: p.value, share: p.share })) : undefined} />
      ))}
    </div>}</div>
  );
}

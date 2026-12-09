// The first-run checklist (kit SetupChecklistCard) and the pulse strip (kit MetricExplainer), both near the top of the Dashboard.
import { MetricExplainer, SetupChecklistCard, type SetupChecklistItem } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect } from "preact/hooks";
import { modal } from "./ctx";
import { pulseMetrics, setupSteps, type SetupStepId } from "../core/setup";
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
  // Opening the gallery, from anywhere, is the "look through the widgets" step.
  const m = modal.value;
  useEffect(() => { if (m?.t === "gallery") store.noteSetup("explored"); }, [m?.t]);
}

/** The Ask box on the Greeting tile, when the layout has one. */
const askBox = () => document.querySelector<HTMLInputElement>('.greet input[aria-label="Ask the agent anything"]');

function act(store: Store, id: SetupStepId): void {
  switch (id) {
    case "ask": {
      const box = askBox();
      if (box) { box.scrollIntoView?.({ block: "center" }); box.focus(); return; }
      // No Greeting tile: open the Agent's panel instead; going there to ask counts.
      try { store.host.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { source: "dashboard" } }); store.noteSetup("asked"); }
      catch { store.say("Couldn't open the Agent."); }
      return;
    }
    case "widgets": store.editing.value = true; modal.value = { t: "gallery" }; return;
    case "customize": store.editing.value = true; store.say("Editing your dashboard. Drag tiles to move them; press Done when you're finished."); return;
    case "requests": store.open({ app: "core", view: "requests" }); return;
  }
}

export function SetupChecklist({ store }: { store: Store }) {
  const flags = store.setup.value, doc = store.doc.value;
  if (!flags || flags.dismissed || !doc) return null;
  const items: SetupChecklistItem[] = setupSteps({ flags, doc, fixed: store.fixed.value, requests: store.pulse.value?.requests ?? null, runs: store.pulse.value?.runs ?? null })
    .map((s) => ({ id: s.id, title: s.title, detail: s.detail, done: s.done, actionLabel: s.actionLabel, onAction: () => act(store, s.id) }));
  return (
    <div class="setup-wrap" data-mini-region="setup" data-mini-region-label="Setup checklist">
      <SetupChecklistCard items={items} title="Get your dashboard ready" doneTitle="Your dashboard is ready" onDismiss={() => store.dismissSetup()} />
    </div>
  );
}

export function PulseStrip({ store }: { store: Store }) {
  const doc = store.doc.value;
  if (!doc) return null;
  const metrics = pulseMetrics(doc, store.pulse.value, store.minute.value);
  return (
    <div class="pulse" role="group" aria-label="Workspace pulse" data-mini-region="pulse" data-mini-region-label="Workspace pulse">
      {metrics.map((m) => (
        <MetricExplainer key={m.id} compact label={m.label} value={m.value ?? "—"} status={m.status} note={m.note}
          breakdown={m.parts.length ? m.parts.map((p) => ({ label: p.label, value: p.value, share: p.share })) : undefined} />
      ))}
    </div>
  );
}

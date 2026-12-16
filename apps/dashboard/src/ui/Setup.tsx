// The first-run checklist (kit SetupChecklistCard) and the pulse strip (kit MetricExplainer), both near the top of the Dashboard.
import { MetricExplainer, SetupChecklistCard, type SetupChecklistItem } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect } from "preact/hooks";
import { modal } from "./ctx";
import { pulseMetrics, setupSteps, type SetupStep } from "../core/setup";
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

/** The Ask box on the Greeting tile, when the layout has one. */
const askBox = () => document.querySelector<HTMLInputElement>('.greet input[aria-label="Ask the agent anything"]');

/** Try the agent: the Greeting's Ask box, or the Agent's panel when the layout has none (going there to ask counts). */
function tryAgent(store: Store): void {
  const box = askBox();
  if (box) { box.scrollIntoView?.({ block: "center" }); box.focus(); return; }
  try { store.host.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { source: "dashboard" } }); store.noteSetup("asked"); }
  catch { store.say("Couldn't open the Agent."); }
}

function act(store: Store, s: SetupStep): void {
  if (s.open) store.open(s.open);
  else if (s.id === "agent") tryAgent(store);
}

export function SetupChecklist({ store }: { store: Store }) {
  const flags = store.setup.value, doc = store.doc.value;
  if (!flags || flags.dismissed || !doc) return null;
  const pulse = store.pulse.value;
  const items: SetupChecklistItem[] = setupSteps({ flags, inOrg: store.orgWorkspace(), runs: pulse?.runs ?? null, activity: pulse?.activity ?? null })
    .map((s) => ({ id: s.id, title: s.title, detail: s.detail, done: s.done, actionLabel: s.actionLabel, onAction: () => act(store, s) }));
  return (
    <div class="setup-wrap" data-mini-region="setup" data-mini-region-label="Setup checklist">
      <SetupChecklistCard items={items} title="Finish setting up" doneTitle="You're set up" onDismiss={() => store.dismissSetup()} />
    </div>
  );
}

export function PulseStrip({ store }: { store: Store }) {
  const doc = store.doc.value;
  if (!doc) return null;
  // Calm at rest: only counts that are known and above zero, and the widget count only while editing.
  const editing = store.editing.value;
  const metrics = pulseMetrics(doc, store.pulse.value, store.minute.value)
    .filter((m) => typeof m.value === "number" && m.value > 0 && (editing || m.id !== "widgets"));
  if (!metrics.length) return null;
  return (
    <div class="pulse" role="group" aria-label="Workspace pulse" data-mini-region="pulse" data-mini-region-label="Workspace pulse">
      {metrics.map((m) => (
        <MetricExplainer key={m.id} compact label={m.label} value={m.value} status={m.status} note={m.note}
          breakdown={m.parts.length ? m.parts.map((p) => ({ label: p.label, value: p.value, share: p.share })) : undefined} />
      ))}
    </div>
  );
}

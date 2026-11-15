import { effect, signal, untracked } from "@preact/signals";
import { engineOfTab, reopenTab } from "../pages";
import { tabs } from "../state";
import { engineAction, engineBusy, engineById, engines, loadEngines, startEngineEvents } from "./registry";

export interface PendingSwitch { token: number; engineId: string; phase: "preparing" | "download" | "warming" | "switching" | "error"; error?: string; dismissed?: boolean }
export const pendingSwitches = signal<Record<string, PendingSwitch>>({});
let requestToken = 0;
const current = (id: string, r: PendingSwitch) => pendingSwitches.value[id]?.token === r.token;
const put = (id: string, request: PendingSwitch) => { pendingSwitches.value = { ...pendingSwitches.value, [id]: request }; };
const drop = (id: string) => { const { [id]: _old, ...rest } = pendingSwitches.value; pendingSwitches.value = rest; };
export const dismissEngineProgress = (id: string) => { const r = pendingSwitches.value[id]; if (r) put(id, { ...r, dismissed: true }); };

export async function requestEngine(tabId: string, engineId: string) {
  startEngineEvents();
  const engine = engineById(engineId);
  if (!engine) throw new Error("This engine is no longer available.");
  if (engine.builtIn || (engine.downloaded && !engineBusy(engine) && !engine.startError)) {
    drop(tabId); await reopenTab(tabId, { engine: engineId }); return;
  }
  const request: PendingSwitch = { token: ++requestToken, engineId, phase: "preparing" };
  put(tabId, request);
  try {
    if (!engineBusy(engine)) await engineAction({ action: engine.startError ? "repair" : "download", engineId });
    await loadEngines();
    if (current(tabId, request)) put(tabId, { ...request, dismissed: pendingSwitches.value[tabId]?.dismissed, phase: "download" });
  } catch (e) { if (current(tabId, request)) put(tabId, { ...request, phase: "error", error: (e as Error).message }); }
}

export async function cancelEngineSwitch(tabId: string) {
  const request = pendingSwitches.value[tabId];
  if (!request) return;
  // Cancel every pending tab for this shared engine before awaiting the host.
  for (const [id, r] of Object.entries(pendingSwitches.value)) if (r.engineId === request.engineId) drop(id);
  await engineAction({ action: "cancel", engineId: request.engineId });
  await loadEngines();
}

export function startPendingSwitches() {
  startEngineEvents();
  return effect(() => {
    const list = engines.value, requests = pendingSwitches.value, liveTabs = tabs.value.tabs;
    untracked(() => {
      for (const [id, request] of Object.entries(requests)) {
        if (!liveTabs.some((t) => t.id === id)) { drop(id); continue; }
        if (request.phase !== "download") continue;
        const engine = list.find((e) => e.id === request.engineId);
        if (engine?.download?.phase === "error") put(id, { ...request, phase: "error", error: engine.download.error ?? "The download failed. Try again." });
        else if (engine?.download?.phase === "cancelled") put(id, { ...request, phase: "error", error: "Download cancelled" });
        else if (engine?.downloaded && !engineBusy(engine)) void finishSwitch(id, request);
      }
    });
  });
}

async function finishSwitch(id: string, request: PendingSwitch) {
  const warming: PendingSwitch = { ...request, phase: "warming" };
  put(id, warming);
  try {
    await engineAction({ action: "warm", engineId: request.engineId });
    if (!current(id, warming) || !tabs.value.tabs.some((t) => t.id === id)) return;
    put(id, { ...warming, dismissed: pendingSwitches.value[id]?.dismissed, phase: "switching" });
    await reopenTab(id, { engine: request.engineId });
    if (!current(id, request)) return;
    if (engineOfTab(id) === request.engineId) drop(id);
    else put(id, { ...request, phase: "error", error: "The page could not switch engines. Your original page is still open." });
  } catch (e) { if (current(id, request)) put(id, { ...request, phase: "error", error: (e as Error).message }); }
}

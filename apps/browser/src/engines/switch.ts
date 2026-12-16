import { effect, signal, untracked } from "@preact/signals";
import { engineOfTab, reopenTab } from "../pages";
import type { Tab } from "../core/types";
import { quietToast } from "../live";
import { tabs } from "../state";
import { engineAction, engineBusy, engineById, engines, loadEngines, startEngineEvents } from "./registry";

export interface PendingSwitch { token: number; engineId: string; source: Pick<Tab, "url" | "openedAt" | "private">; phase: "preparing" | "download" | "warming" | "switching" | "error"; error?: string; dismissed?: boolean }
export const pendingSwitches = signal<Record<string, PendingSwitch>>({});
let requestToken = 0;
const current = (id: string, r: PendingSwitch) => pendingSwitches.value[id]?.token === r.token;
const put = (id: string, request: PendingSwitch) => { pendingSwitches.value = { ...pendingSwitches.value, [id]: request }; };
const drop = (id: string) => { const { [id]: _old, ...rest } = pendingSwitches.value; pendingSwitches.value = rest; };
export const dismissEngineProgress = (id: string) => { const r = pendingSwitches.value[id]; if (r) put(id, { ...r, dismissed: true }); };

// Failure arrives after an await. Keep UI choices made for that same request in the meantime.
const markFailed = (id: string, request: PendingSwitch, error: string) => {
  const latest = pendingSwitches.peek()[id];
  if (latest?.token === request.token) put(id, { ...latest, phase: "error", error });
};

const TAB_CHANGED = "The page or tab controls changed. Open How Mini browses again.";
const tabFor = (id: string) => tabs.peek().tabs.find(t => t.id === id);
const agentDriving = (tab: Tab) => tab.agent && tab.control !== "person";

/** Retire only this tab's still-waiting switch, not the shared engine download. */
function keepRequest(id: string, request: PendingSwitch, tab = tabFor(id)): boolean {
  if (!current(id, request)) return false;
  if (tab && tab.url === request.source.url && tab.openedAt === request.source.openedAt &&
      tab.private === request.source.private && !agentDriving(tab)) return true;
  drop(id);
  if (tab) quietToast(TAB_CHANGED);
  return false;
}

export async function requestEngine(tabId: string, engineId: string) {
  const tab = tabFor(tabId);
  if (!tab || agentDriving(tab)) throw new Error(TAB_CHANGED);
  startEngineEvents();
  const engine = engineById(engineId);
  if (!engine) throw new Error("This engine is no longer available.");
  if (engine.builtIn || (engine.downloaded && !engineBusy(engine) && !engine.startError)) {
    drop(tabId); await reopenTab(tabId, { engine: engineId }); return;
  }
  const { url, openedAt, private: privateTab } = tab;
  const request: PendingSwitch = { token: ++requestToken, engineId, source: { url, openedAt, private: privateTab }, phase: "preparing" };
  put(tabId, request);
  try {
    if (!engineBusy(engine)) await engineAction({ action: engine.startError ? "repair" : "download", engineId });
    await loadEngines();
    if (keepRequest(tabId, request)) put(tabId, { ...request, dismissed: pendingSwitches.value[tabId]?.dismissed, phase: "download" });
  } catch (e) { if (keepRequest(tabId, request)) markFailed(tabId, request, (e as Error).message); }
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
        const tab = liveTabs.find(t => t.id === id);
        if (!tab) { if (current(id, request)) drop(id); continue; }
        // Once reopen was dispatched, this controller cannot undo or relabel it.
        if (request.phase === "switching" || !keepRequest(id, request, tab)) continue;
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
    if (!keepRequest(id, warming)) return;
    put(id, { ...warming, dismissed: pendingSwitches.value[id]?.dismissed, phase: "switching" });
    await reopenTab(id, { engine: request.engineId });
    if (!current(id, request)) return;
    if (engineOfTab(id) === request.engineId) drop(id);
    else markFailed(id, request, "The page could not switch engines. Your original page is still open.");
  } catch (e) {
    const latest = pendingSwitches.peek()[id];
    if (latest?.token === request.token && (latest.phase === "switching" || keepRequest(id, request))) {
      markFailed(id, request, (e as Error).message);
    }
  }
}

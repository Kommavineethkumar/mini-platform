// What the Browser knows about engines: the list the host gave, the engine Mini browses with, the site rules.
// Signals, so the toolbar badge and menus follow `engine.changed` and edits at once.
import { signal } from "@preact/signals";
import type { Automation } from "../core/automation";
import { KV } from "../core/types";
import { engineAction, hostGet, mini } from "../mini";
import {
  chooseTarget, currentOf, parseEngines, readRules, ruleFor, siteOf, withRule, type EngineInfo, type EngineMenuCtx, type SiteRules, type Target,
} from "./model";

export const engines = signal<EngineInfo[]>([]);
/** The engine new pages open in. Undefined until the host has told (an older host never does: pages then use its default). */
export const currentEngine = signal<string | undefined>(undefined);
export const siteRules = signal<SiteRules>({});
/** Tab id -> hosts whose rule the person declined for that tab ("Open here"). */
const declined = new Map<string, Set<string>>();

export const declinedFor = (tabId: string): Set<string> => declined.get(tabId) ?? new Set();
export function decline(tabId: string, host: string) {
  const s = declined.get(tabId) ?? new Set<string>();
  s.add(host);
  declined.set(tabId, s);
}
const accepted = new Map<string, Set<string>>();
export function acceptSite(tabId: string, host: string) {
  const sites = accepted.get(tabId) ?? new Set<string>();
  sites.add(host); accepted.set(tabId, sites);
}
export const acceptedSite = (tabId: string, host: string) => accepted.get(tabId)?.has(host) ?? false;
export const forgetTab = (tabId: string) => { declined.delete(tabId); accepted.delete(tabId); };

export const engineById = (id: string | null | undefined) => (id ? engines.value.find((e) => e.id === id) : undefined);

/** What the engine can do for page automation (`features.automation`), or undefined when the host did not say. */
export const automationOf = (engineId: string | null | undefined): Automation | undefined => engineById(engineId ?? currentEngine.value ?? "system")?.features?.automation;

/** Which engine this tab opens in now (before its page exists). */
export function targetFor(tab: { id: string; url: string; engine?: string | null }): Target {
  const rule = ruleFor(siteRules.value, tab.url);
  const skip = rule && declinedFor(tab.id).has(siteOf(tab.url)) ? null : rule;
  return chooseTarget({ engines: engines.value, current: currentEngine.value, tabEngine: tab.engine, siteEngine: skip });
}

let loading: Promise<unknown> | null = null;
let engineRevision = 0;
/** Resolves once the first `loadEngines` has finished (at once when nobody asked yet, e.g. a standalone preview). */
export const enginesSettled = (): Promise<unknown> => loading ?? Promise.resolve();

/** Ask the host for the engines. Leaves everything as it was when the host has no such endpoint. */
export function loadEngines(): Promise<EngineInfo[]> {
  startEngineEvents();
  const p = fetchEngines();
  loading ??= p.catch(() => {});
  return p;
}

async function fetchEngines(): Promise<EngineInfo[]> {
  const revision = engineRevision;
  const raw = await hostGet<unknown>("/api/v1/engines");
  if (raw == null) return engines.value;
  const list = parseEngines(raw);
  let last: string | undefined;
  try { last = (await mini.kv.get<string>(KV.engine)) ?? undefined; } catch { /* none */ }
  if (revision !== engineRevision) return engines.value;
  engines.value = list;
  const cur = currentOf(list, currentEngine.value ?? last);
  if (cur !== undefined) setCurrent(cur);
  return list;
}

export function setCurrent(id: string | undefined) {
  currentEngine.value = id;
  if (id) void mini.kv.set(KV.engine, id).catch(() => {});
}

let ruleWrites = Promise.resolve();
let ruleRevision = 0;
export async function loadRules() {
  const revision = ruleRevision;
  try {
    const stored = readRules(await mini.kv.get(KV.siteEngines));
    if (revision === ruleRevision) siteRules.value = stored;
  } catch { /* Keep the last confirmed rules. */ }
}

/** Only a confirmed save changes the displayed rules or lets the caller act on them. */
export function saveRule(host: string, engine: string | null): Promise<void> {
  const write = ruleWrites.then(async () => {
    const stored = readRules(await mini.kv.get(KV.siteEngines));
    const next = withRule(stored, host, engine);
    await mini.kv.set(KV.siteEngines, next);
    ruleRevision++;
    siteRules.value = next;
  });
  ruleWrites = write.catch(() => {});
  return write;
}

/** What menus and the sidebar need to offer "Reopen in …" and "Always open … in …". */
export function menuCtx(effective: (tabId: string) => string | undefined): EngineMenuCtx {
  return { engines: engines.value, current: currentEngine.value, rules: siteRules.value, effective };
}

export { engineAction };
export const engineBusy = (engine?: EngineInfo) => !!engine?.download && ["downloading", "unpacking", "extracting", "warming", "starting", "verifying"].includes(engine.download.phase);

/** A `storage.changed` event about this app's own site rules in this workspace (another view, or Settings, wrote them). */
export function rulesChangedElsewhere(e: { appId?: string; workspace?: string; key?: string } | null | undefined, appId: string, workspace: string | undefined): boolean {
  return !!e && e.key === KV.siteEngines && (e.appId === undefined || e.appId === appId) && (e.workspace === undefined || workspace === undefined || e.workspace === workspace);
}

let eventsStarted = false;
export function startEngineEvents() {
  if (eventsStarted) return;
  eventsStarted = true;
  mini.on("engine.progress", (raw) => {
    const event = raw as unknown as { id?: string; engineId?: string; phase?: string; received?: number; total?: number; error?: string };
    const id = event.id ?? event.engineId;
    if (!id || typeof event.phase !== "string") return;
    engineRevision++;
    engines.value = engines.value.map((e) => e.id !== id ? e : {
      ...e, download: { phase: event.phase!, received: event.received, total: event.total ?? e.download?.total, error: event.error },
      ...(event.phase === "ready" ? { downloaded: true, installed: true, startError: undefined } : {}),
    });
    if (!engines.value.some((e) => e.id === id)) void loadEngines();
  });
  // Settings › Browser engine lists these rules and removes them in this same store (ENG-07): pick that up at once.
  mini.on("storage.changed", (raw) => {
    const e = raw as unknown as { appId?: string; workspace?: string; key?: string };
    if (rulesChangedElsewhere(e, mini.app.id, mini.context.workspace)) void loadRules();
  });
  mini.on("engine.changed", (raw) => {
    const e = raw as unknown as { to?: string; engineId?: string; state?: { current?: string } };
    const id = e.state?.current ?? e.to ?? e.engineId;
    if (!id) return;
    engineRevision++;
    setCurrent(id);
    engines.value = engines.value.map((e) => ({ ...e, current: e.id === id, selected: e.id === id }));
  });
}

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

export async function loadRules() {
  try { siteRules.value = readRules(await mini.kv.get(KV.siteEngines)); } catch { /* none */ }
}

/** Set (or with null remove) the rule for a site, in memory and in storage. */
export async function saveRule(host: string, engine: string | null) {
  siteRules.value = withRule(siteRules.value, host, engine);
  try { await mini.kv.set(KV.siteEngines, siteRules.value); } catch (e) { console.warn("site rule not saved", e); }
}

/** What menus and the sidebar need to offer "Reopen in …" and "Always open … in …". */
export function menuCtx(effective: (tabId: string) => string | undefined): EngineMenuCtx {
  return { engines: engines.value, current: currentEngine.value, rules: siteRules.value, effective };
}

export { engineAction };
export const engineBusy = (engine?: EngineInfo) => !!engine?.download && ["downloading", "unpacking", "extracting", "warming", "starting", "verifying"].includes(engine.download.phase);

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
  mini.on("engine.changed", (raw) => {
    const e = raw as unknown as { to?: string; engineId?: string; state?: { current?: string } };
    const id = e.state?.current ?? e.to ?? e.engineId;
    if (!id) return;
    engineRevision++;
    setCurrent(id);
    engines.value = engines.value.map((e) => ({ ...e, current: e.id === id, selected: e.id === id }));
  });
}

// Small bits of live UI state that pages.ts feeds and the views draw: downloads, page prompts, quiet toasts.
import { signal } from "@preact/signals";
import { applyDownload, storable, type Download, type DownloadEvent } from "./core/downloads";
import { addPrompt, dropExpired, dropForTab, dropPrompt, forgetOne, remember, remembered, type Prompt, type SitePerms } from "./core/prompts";
import { KV } from "./core/types";
import { mini } from "./mini";

// ---------------------------------------------------------------- downloads

export const downloads = signal<Download[]>([]);
/** Set when something was downloaded since the popover was last opened (draws the dot on the toolbar button). */
export const downloadsUnseen = signal(0);
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const rid = () => `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function noteDownload(e: DownloadEvent, ctx: { private?: boolean; tabId?: string; now?: number }) {
  const before = downloads.value;
  const next = applyDownload(before, e, { now: ctx.now ?? Date.now(), id: rid, private: ctx.private, tabId: ctx.tabId });
  downloads.value = next;
  downloadsUnseen.value++;
  if (!ctx.private && !saveTimer) saveTimer = setTimeout(() => { saveTimer = null; void mini.kv.set(KV.downloads, storable(downloads.value)).catch(() => {}); }, 1500);
  return next[0]!;
}
export const clearDownloads = () => { downloads.value = downloads.value.filter((d) => d.state === "started"); void mini.kv.set(KV.downloads, storable(downloads.value)).catch(() => {}); };
export const removeDownload = (id: string) => { downloads.value = downloads.value.filter((d) => d.id !== id); void mini.kv.set(KV.downloads, storable(downloads.value)).catch(() => {}); };
export async function loadDownloads() {
  try { const v = await mini.kv.get<Download[]>(KV.downloads); if (Array.isArray(v)) downloads.value = v.filter((d) => d && typeof d.name === "string").slice(0, 30); } catch { /* none */ }
}

// ---------------------------------------------------------------- prompts

export const prompts = signal<Prompt[]>([]);
export const sitePerms = signal<SitePerms>({});
export const queuePrompt = (p: Prompt) => { prompts.value = addPrompt(prompts.value, p); };
export const dropExpiredPrompts = (now = Date.now()) => { const next = dropExpired(prompts.value, now); if (next !== prompts.value) prompts.value = next; };
export const settlePrompt = (requestId: string) => { prompts.value = dropPrompt(prompts.value, requestId); };
export const dropTabPrompts = (tabId: string) => { if (prompts.value.some((p) => p.tabId === tabId)) prompts.value = dropForTab(prompts.value, tabId); };
export const rememberedAnswer = (origin: string, permission: string) => remembered(sitePerms.value, origin, permission);
export function rememberAnswer(origin: string, permission: string, decision: "allow" | "deny") {
  sitePerms.value = remember(sitePerms.value, origin, permission, decision);
  void mini.kv.set(KV.sitePerms, sitePerms.value).catch(() => {});
}
/** Take back one remembered answer; the page is asked again next time. */
export function forgetAnswer(origin: string, permission: string) {
  sitePerms.value = forgetOne(sitePerms.value, origin, permission);
  void mini.kv.set(KV.sitePerms, sitePerms.value).catch(() => {});
}
export async function loadSitePerms() {
  try { const v = await mini.kv.get<SitePerms>(KV.sitePerms); if (v && typeof v === "object") sitePerms.value = v; } catch { /* none */ }
}

// ---------------------------------------------------------------- quiet toasts (inside the Browser, not the shell's)

export interface QuietToast { id: number; text: string; action?: { label: string; run(): void } }
export const toasts = signal<QuietToast[]>([]);
let toastN = 0;
export function quietToast(text: string, action?: QuietToast["action"], ms = 4200) {
  const id = ++toastN;
  toasts.value = [...toasts.value.slice(-2), { id, text, action }];
  setTimeout(() => dismissToast(id), ms);
  return id;
}
export const dismissToast = (id: number) => { toasts.value = toasts.value.filter((t) => t.id !== id); };

// ---------------------------------------------------------------- what the agent is doing (the control bar's words)

export interface AgentStep { text: string; at: number; error?: string }
export const agentSteps = signal<Record<string, AgentStep>>({});
export const setAgentStep = (tabId: string, text: string) => { agentSteps.value = { ...agentSteps.value, [tabId]: { text, at: Date.now() } }; };
export const failAgentStep = (tabId: string, error: string) => {
  const cur = agentSteps.value[tabId];
  agentSteps.value = { ...agentSteps.value, [tabId]: { text: cur?.text ?? "", at: Date.now(), error } };
};
export const clearAgentStep = (tabId: string) => { if (tabId in agentSteps.value) { const { [tabId]: _g, ...rest } = agentSteps.value; agentSteps.value = rest; } };

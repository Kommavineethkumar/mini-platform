import type { BrowserTabDrag } from "@mini/types";
import { columns, type ShellLayout } from "./layout";

export const BROWSER_TAB_MIME = "application/x-mini-browser-tab";
export function parseTabDrag(raw: unknown): BrowserTabDrag | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.appId !== "dev.mini.browser") return null;
  for (const key of ["tabId", "url", "title", "sourceInstance"] as const) {
    if (typeof r[key] !== "string" || r[key].length > (key === "url" ? 16384 : 500)) return null;
  }
  if (!r.tabId) return null;
  return { appId: r.appId, tabId: r.tabId as string, url: r.url as string, title: r.title as string, sourceInstance: r.sourceInstance as string };
}
export type TabDropTarget = { instance: string } | { index: number } | { window: true };
/** The params a Browser view opens with to take a tab over from another instance (Panes drops and the Pair lab share them). */
export const tabAdoptParams = (tab: Pick<BrowserTabDrag, "tabId" | "sourceInstance">) => ({ tabId: tab.tabId, adoptFrom: tab.sourceInstance, moveTab: true });
export function tabDropRequest(l: ShellLayout, tab: BrowserTabDrag, target: TabDropTarget) {
  const params = tabAdoptParams(tab);
  const base = { appId: tab.appId, viewId: "main", params };
  if ("instance" in target) {
    const item = l.items.find((i) => i.id === target.instance && i.appId === tab.appId);
    if (!item || item.id === tab.sourceInstance) return null;
    return { ...base, viewId: item.viewId, instance: item.id };
  }
  if ("window" in target || columns(l).length >= 3) return { ...base, slot: "window" as const, newInstance: true };
  return { ...base, slot: "pane" as const, newInstance: true, index: Math.max(0, Math.min(columns(l).length, target.index)), placement: "beside" as const };
}

/** A failed native drop outside the shell tears the tab into a new window. */
export function outsideTabDrop(x: number, y: number, width: number, height: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && (x < 0 || y < 0 || x >= width || y >= height);
}

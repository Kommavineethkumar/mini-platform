// Widgets of the Browser (CONTRACT § 3.7): pure shaping of what the Browser keeps in storage.kv into `WidgetData`.
// No DOM, no ctx: the worker reads the real keys and calls these. Private tabs live in another key and never get here.
import type { BookmarksState, HistoryEntry, Tab, TabsState } from "./core/types";
import { identityOf, profileField } from "./core/identity";
import { hostOf, urlKey } from "./core/url";

export const APP_ID = "dev.mini.browser";
const LIMIT = 6;
const open = (params?: Record<string, unknown>) => ({ app: APP_ID, view: "main", ...(params ? { params } : {}) });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clean = (s: unknown) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "");

type Item = { id?: string; title: string; subtitle?: string; icon?: string; badge?: string; time?: number; tint?: "accent" | "agent"; private: true; open: { app: string; view: string; params?: Record<string, unknown> } };

/** The name a page goes by: its title, else its host, else its address. */
const nameOf = (title: unknown, url: unknown): string => clip(clean(title) || hostOf(clean(url)) || clean(url) || "Untitled", 80);

/**
 * Open tabs, most recently used first (the active one leads). Snoozed tabs are counted, not listed; private tabs are not
 * in what the worker reads. Titles are marked private, so a locked or shared screen keeps only the headline.
 */
export function tabsWidget(state: Pick<TabsState, "tabs" | "activeId"> | undefined | null, now = Date.now()) {
  const all = (Array.isArray(state?.tabs) ? state!.tabs : []).filter((t): t is Tab => !!t && typeof t === "object" && !t.private);
  const snoozed = all.filter((t) => t.snoozedUntil && t.snoozedUntil > now).length;
  const shown = all.filter((t) => !(t.snoozedUntil && t.snoozedUntil > now));
  const base = { title: "Open tabs", updatedAt: now };
  if (!shown.length) {
    return {
      kind: "empty" as const, ...base,
      empty: { text: snoozed === 1 ? "Your only tab is snoozed. It comes back on its own." : snoozed ? `All ${snoozed} tabs are snoozed. They come back on their own.` : "No tabs open. Open the Browser to start." },
      glance: { text: snoozed ? `${snoozed} snoozed` : "No tabs", icon: "globe" },
    };
  }
  const order = [...shown].sort((a, b) => Number(b.id === state?.activeId) - Number(a.id === state?.activeId) || (Number(b.lastActive) || 0) - (Number(a.lastActive) || 0));
  const items: Item[] = order.slice(0, LIMIT).map((t) => {
    const host = hostOf(clean(t.url));
    return {
      id: clip(clean(t.id), 100), title: nameOf(t.title, t.url), ...(host ? { subtitle: host } : {}),
      icon: t.agent ? "agent" : t.pinned ? "pin" : "globe", ...(t.id === state?.activeId ? { tint: "accent" as const } : t.agent ? { tint: "agent" as const } : {}),
      ...(t.sleeping ? { badge: "Sleeping" } : {}), private: true as const, open: open({ tabId: t.id }),
    };
  });
  const rest = shown.length - items.length;
  const parts = [rest > 0 ? `${rest} more` : "", snoozed ? `${snoozed} snoozed` : ""].filter(Boolean);
  return {
    kind: "list" as const, ...base, subtitle: plural(shown.length, "tab"), items,
    footer: { text: parts.length ? parts.join(" · ") : "All tabs", open: open() },
    glance: { text: plural(shown.length, "tab"), icon: "globe" },
  };
}

/** Pages visited lately (newest first, each page once): yours and the agent's, with who opened it. */
export function recentPagesWidget(history: HistoryEntry[] | undefined | null, bookmarks?: Pick<BookmarksState, "items"> | null, now = Date.now()) {
  const list = (Array.isArray(history) ? history : []).filter((e) => e && typeof e === "object" && typeof e.url === "string" && e.url);
  const seen = new Set<string>();
  const items: Item[] = [];
  let distinct = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]!;
    const key = urlKey(e.url);
    if (seen.has(key)) continue;
    seen.add(key);
    distinct++;
    if (items.length >= LIMIT) continue;
    const host = hostOf(e.url);
    items.push({
      title: nameOf(e.title, e.url), ...(host ? { subtitle: host } : {}), icon: e.by === "agent" ? "agent" : "history",
      ...(e.by === "agent" ? { tint: "agent" as const } : {}), ...(Number.isFinite(e.visitedAt) && e.visitedAt >= 0 ? { time: e.visitedAt } : {}),
      private: true, open: open({
        url: e.url,
        historyProfile: profileField(identityOf({ private: false, agent: e.by === "agent", profile: typeof e.profile === "string" ? e.profile : undefined })) ?? null,
      }),
    });
  }
  // A bookmark made in a private tab is not counted: the widget is shown to whoever looks at the dashboard.
  const kept = bookmarks?.items;
  const marks = Array.isArray(kept) ? kept.filter((b) => !b?.private).length : 0;
  if (!items.length) {
    return { kind: "empty" as const, title: "Recent pages", updatedAt: now, empty: { text: "No pages visited yet. Pages you open show up here." }, glance: { text: "No history", icon: "history" } };
  }
  const rest = distinct - items.length;
  return {
    kind: "list" as const, title: "Recent pages", updatedAt: now, items,
    footer: { text: [rest > 0 ? `${rest} more` : "", marks ? plural(marks, "bookmark") : ""].filter(Boolean).join(" · ") || "History", open: open() },
    glance: { text: plural(distinct, "recent page"), icon: "history" },
  };
}

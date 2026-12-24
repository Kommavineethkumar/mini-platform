// Widgets of the Browser (CONTRACT § 3.7): pure shaping of what the Browser keeps in storage.kv into `WidgetData`.
// No DOM, no ctx: the worker reads the real keys and calls these. Private tabs live in another key and never get here.
import type { BookmarksState, HistoryEntry, Tab, TabsState } from "./core/types";
import { identityOf, profileField } from "./core/identity";
import { hostOf, urlKey } from "./core/url";
import { laterName, minutesWords, waitingLater, type LaterList } from "./core/readLater";

export const APP_ID = "dev.mini.browser";
const LIMIT = 6;
const open = (params?: Record<string, unknown>) => ({ app: APP_ID, view: "main", ...(params ? { params } : {}) });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clean = (s: unknown) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "");

interface Act { id: string; label: string; icon?: string; input?: Record<string, unknown>; done?: string; undo?: { id: string; input?: Record<string, unknown> } }
type Item = { id?: string; title: string; subtitle?: string; icon?: string; badge?: string; time?: number; tint?: "accent" | "agent"; private: true; open: { app: string; view: string; params?: Record<string, unknown> }; action?: Act };

/** The name a page goes by: its title, else its host, else its address. */
const nameOf = (title: unknown, url: unknown): string => clip(clean(title) || hostOf(clean(url)) || clean(url) || "Untitled", 80);

/**
 * Open tabs, most recently used first (the active one leads). Snoozed tabs follow while there is room, with when they come back;
 * opening one brings it back now. Private tabs are not in what the worker reads. Titles are marked private, so a locked or shared
 * screen keeps only the count. `closed`: a tab was closed lately, so the last line opens the Browser and reopens it.
 */
export function tabsWidget(state: Pick<TabsState, "tabs" | "activeId"> | undefined | null, now = Date.now(), closed = false) {
  const all = (Array.isArray(state?.tabs) ? state!.tabs : []).filter((t): t is Tab => !!t && typeof t === "object" && !t.private);
  const snoozed = all.filter((t) => t.snoozedUntil && t.snoozedUntil > now).sort((a, b) => (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0));
  const shown = all.filter((t) => !(t.snoozedUntil && t.snoozedUntil > now));
  const base = { title: "Open tabs", updatedAt: now };
  const reopen = { text: "Reopen the last closed tab", open: open({ reopen: "last" }) };
  if (!all.length) {
    return {
      kind: "empty" as const, ...base, empty: { text: "No tabs are open." },
      footer: closed ? reopen : { text: "Open the Browser", open: open() },
      glance: { text: "No tabs", icon: "globe" },
    };
  }
  const order = [...shown].sort((a, b) => Number(b.id === state?.activeId) - Number(a.id === state?.activeId) || (Number(b.lastActive) || 0) - (Number(a.lastActive) || 0));
  const row = (t: Tab): Item => {
    const host = hostOf(clean(t.url));
    return { id: clip(clean(t.id), 100), title: nameOf(t.title, t.url), ...(host ? { subtitle: host } : {}), private: true, open: open({ tabId: t.id }) };
  };
  const items: Item[] = [
    ...order.map((t): Item => ({
      ...row(t), icon: t.agent ? "agent" : t.pinned ? "pin" : "globe",
      ...(t.id === state?.activeId ? { tint: "accent" as const } : t.agent ? { tint: "agent" as const } : {}),
      ...(t.sleeping ? { badge: "Sleeping" } : {}),
    })),
    ...snoozed.map((t): Item => ({ ...row(t), icon: "clock", ...(Number.isFinite(t.snoozedUntil) ? { time: Number(t.snoozedUntil) } : {}) })),
  ].slice(0, LIMIT);
  const count = shown.length || snoozed.length;
  return {
    kind: "list" as const, ...base, value: count, subtitle: !shown.length ? "snoozed" : count === 1 ? "tab" : "tabs", items,
    footer: closed ? reopen : { text: shown.length && snoozed.length ? `${snoozed.length} snoozed` : "All tabs", open: open() },
    glance: { text: shown.length ? plural(count, "tab") : `${count} snoozed`, icon: "globe" },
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
  return {
    kind: "list" as const, title: "Recent pages", updatedAt: now, value: distinct, subtitle: distinct === 1 ? "page" : "pages", items,
    footer: { text: marks ? plural(marks, "bookmark") : "History", open: open() },
    glance: { text: plural(distinct, "recent page"), icon: "history" },
  };
}

/** What waits on the Read later page: a tick marks a page as read, with a way back, and the box takes a pasted link. Undefined: a list this Mini cannot read. */
export function readLaterWidget(later: LaterList | undefined, now = Date.now()) {
  if (!later) return { kind: "empty" as const, title: "Read later", updatedAt: now, empty: { text: "Your Read later list can't be read right now." } };
  const list = waitingLater(later);
  const base = {
    title: "Read later", updatedAt: now,
    add: { id: "browser.readLater.add.v1", label: "Add a link to read later", placeholder: "Paste a link", field: "url", done: "Saved to read later" },
  };
  if (!list.length) {
    return { kind: "empty" as const, ...base, empty: { text: "Nothing waiting to be read." }, glance: { text: "Nothing to read", icon: "book" } };
  }
  return {
    kind: "list" as const, ...base, value: list.length, subtitle: "to read",
    items: list.slice(0, LIMIT).map((b): Item => {
      const about = [hostOf(b.url), minutesWords(b.minutes)].filter(Boolean).join(" · ");
      return {
        id: b.id, title: laterName(b).slice(0, 200), ...(about ? { subtitle: about } : {}), icon: "book", private: true, open: open({ url: b.url }),
        action: { id: "browser.readLater.done.v1", label: "Done reading", icon: "check", input: { id: b.id }, done: "Marked as read", undo: { id: "browser.readLater.done.v1", input: { id: b.id, read: false } } },
      };
    }),
    glance: { text: `${list.length} to read`, icon: "book" },
  };
}

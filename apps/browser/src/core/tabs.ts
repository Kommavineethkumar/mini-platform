// Tab state reducer. Pure; the UI persists the result to storage.kv.
import { GROUP_COLORS, type Group, type Tab, type TabsState } from "./types";

export const emptyTabs = (): TabsState => ({ tabs: [], groups: [], activeId: null, rev: 0 });

export type TabAction =
  | { type: "open"; id: string; url: string; title?: string; private?: boolean; agent?: boolean; group?: string | null; pinned?: boolean; activate?: boolean; now: number; after?: string }
  | { type: "close"; id: string }
  | { type: "activate"; id: string; now: number }
  | { type: "update"; id: string; patch: Partial<Pick<Tab, "url" | "title" | "zoom">> }
  | { type: "pin"; id: string; pinned: boolean }
  | { type: "setGroup"; id: string; group: string | null }
  | { type: "createGroup"; id: string; name: string; tabId?: string; color?: string }
  | { type: "renameGroup"; id: string; name: string }
  | { type: "toggleGroup"; id: string }
  | { type: "removeGroup"; id: string }
  | { type: "move"; id: string; beforeId: string | null }
  | { type: "touch"; id: string; now: number }
  | { type: "sleep"; id: string }
  | { type: "wake"; id: string }
  | { type: "control"; id: string; control: "agent" | "person" }
  | { type: "release"; id: string }
  | { type: "closePrivate" }
  | { type: "replace"; state: TabsState };

const bump = (s: TabsState, patch: Partial<TabsState>): TabsState => ({ ...s, ...patch, rev: s.rev + 1 });

/** Tab to show after `id` closes: the most recently used tab in the same privacy mode, else any. */
function neighbour(s: TabsState, closing: Tab): string | null {
  const rest = s.tabs.filter((t) => t.id !== closing.id);
  if (!rest.length) return null;
  const same = rest.filter((t) => t.private === closing.private && !t.agent);
  const pool = same.length ? same : rest.filter((t) => !t.agent).length ? rest.filter((t) => !t.agent) : rest;
  return [...pool].sort((a, b) => b.lastActive - a.lastActive)[0]!.id;
}

export function tabsReducer(s: TabsState, a: TabAction): TabsState {
  switch (a.type) {
    case "replace":
      return a.state;
    case "open": {
      if (s.tabs.some((t) => t.id === a.id)) return s;
      const tab: Tab = {
        id: a.id, url: a.url, title: a.title ?? "", group: a.group ?? null, pinned: !!a.pinned,
        private: !!a.private, agent: !!a.agent, control: a.agent ? "agent" : undefined, lastActive: a.now,
      };
      let tabs = [...s.tabs];
      const at = a.after ? tabs.findIndex((t) => t.id === a.after) : -1;
      if (at >= 0) { tab.group = tab.group ?? tabs[at]!.group ?? null; tabs.splice(at + 1, 0, tab); } else tabs.push(tab);
      const activate = a.activate ?? !a.agent;
      return bump(s, { tabs, activeId: activate ? a.id : s.activeId });
    }
    case "close": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t) return s;
      const tabs = s.tabs.filter((x) => x.id !== a.id);
      const activeId = s.activeId === a.id ? neighbour(s, t) : s.activeId;
      return bump(s, { tabs, activeId });
    }
    case "activate": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t) return s;
      const tabs = s.tabs.map((x) => (x.id === a.id ? { ...x, lastActive: a.now, sleeping: false } : x));
      return bump(s, { tabs, activeId: a.id });
    }
    case "touch":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, lastActive: a.now } : t)) });
    case "update":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, ...a.patch } : t)) });
    case "pin": {
      const tabs = s.tabs.map((t) => (t.id === a.id ? { ...t, pinned: a.pinned, group: a.pinned ? null : t.group } : t));
      // pinned tabs lead the list
      const pinned = tabs.filter((t) => t.pinned);
      return bump(s, { tabs: [...pinned, ...tabs.filter((t) => !t.pinned)] });
    }
    case "setGroup": {
      if (a.group && !s.groups.some((g) => g.id === a.group)) return s;
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, group: a.group, pinned: a.group ? false : t.pinned } : t)) });
    }
    case "createGroup": {
      const g: Group = { id: a.id, name: a.name.trim() || "Group", color: a.color ?? GROUP_COLORS[s.groups.length % GROUP_COLORS.length]!, collapsed: false };
      const tabs = a.tabId ? s.tabs.map((t) => (t.id === a.tabId ? { ...t, group: g.id, pinned: false } : t)) : s.tabs;
      return bump(s, { groups: [...s.groups, g], tabs });
    }
    case "renameGroup":
      return bump(s, { groups: s.groups.map((g) => (g.id === a.id ? { ...g, name: a.name.trim() || g.name } : g)) });
    case "toggleGroup":
      return bump(s, { groups: s.groups.map((g) => (g.id === a.id ? { ...g, collapsed: !g.collapsed } : g)) });
    case "removeGroup":
      return bump(s, { groups: s.groups.filter((g) => g.id !== a.id), tabs: s.tabs.map((t) => (t.group === a.id ? { ...t, group: null } : t)) });
    case "move": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t || a.id === a.beforeId) return s;
      const rest = s.tabs.filter((x) => x.id !== a.id);
      const idx = a.beforeId ? rest.findIndex((x) => x.id === a.beforeId) : -1;
      const target = idx >= 0 ? rest[idx]! : null;
      const moved: Tab = target ? { ...t, group: target.group ?? null, pinned: target.pinned } : t;
      if (idx >= 0) rest.splice(idx, 0, moved); else rest.push(moved);
      return bump(s, { tabs: rest });
    }
    case "sleep": {
      const t = s.tabs.find((x) => x.id === a.id);
      if (!t || t.id === s.activeId || t.sleeping) return s;
      return bump(s, { tabs: s.tabs.map((x) => (x.id === a.id ? { ...x, sleeping: true } : x)) });
    }
    case "wake":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, sleeping: false } : t)) });
    case "control":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id && t.agent ? { ...t, control: a.control } : t)) });
    case "release":
      return bump(s, { tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, agent: false, control: undefined } : t)) });
    case "closePrivate": {
      const tabs = s.tabs.filter((t) => !t.private);
      const active = s.tabs.find((t) => t.id === s.activeId);
      return bump(s, { tabs, activeId: active?.private ? tabs.sort((x, y) => y.lastActive - x.lastActive)[0]?.id ?? null : s.activeId });
    }
  }
}

/** Ids of tabs that should fall asleep: idle for `minutes`, not active, not agent-driven. */
export function tabsToSleep(s: TabsState, now: number, minutes: number): string[] {
  if (minutes <= 0) return [];
  const limit = minutes * 60_000;
  return s.tabs
    .filter((t) => t.id !== s.activeId && !t.sleeping && !t.agent && now - t.lastActive >= limit)
    .map((t) => t.id);
}

/** Split into the sections the tab list shows: pinned, groups (in order), loose, private. Agent tabs sit among the others and carry a mark. */
export function sections(s: TabsState) {
  const pinned = s.tabs.filter((t) => t.pinned && !t.private);
  const grouped = s.groups.map((g) => ({ group: g, tabs: s.tabs.filter((t) => t.group === g.id && !t.private && !t.pinned) }));
  const loose = s.tabs.filter((t) => !t.private && !t.pinned && !t.group);
  const priv = s.tabs.filter((t) => t.private);
  return { pinned, grouped, loose, priv };
}

export const splitPrivate = (s: TabsState) => ({
  shared: { ...s, tabs: s.tabs.filter((t) => !t.private), activeId: s.tabs.find((t) => t.id === s.activeId && !t.private)?.id ?? null },
  priv: s.tabs.filter((t) => t.private),
});

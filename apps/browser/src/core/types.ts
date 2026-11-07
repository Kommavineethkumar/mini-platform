// Shared data model. Pure types, used by the UI and the worker.

export interface Tab {
  id: string;
  url: string;
  title: string;
  group?: string | null;
  pinned: boolean;
  private: boolean;
  agent: boolean;
  /** Who currently drives an agent tab. "person" = the person took over; agent actions are refused. */
  control?: "agent" | "person";
  lastActive: number;
  sleeping?: boolean;
  /** Per-tab zoom factor (1 = 100%). */
  zoom?: number;
}

export interface Group { id: string; name: string; color: string; collapsed: boolean }

export interface TabsState {
  tabs: Tab[];
  groups: Group[];
  activeId: string | null;
  rev: number;
}

export interface HistoryEntry { url: string; title: string; visitedAt: number; by: "you" | "agent" }

export interface BookmarkFolder { id: string; name: string }
export interface Bookmark { id: string; url: string; title: string; folder: string | null; addedAt: number }
export interface BookmarksState { folders: BookmarkFolder[]; items: Bookmark[] }

export type SearchEngine = "duckduckgo" | "google" | "bing";
export interface Settings {
  searchEngine: SearchEngine;
  homePage: string;
  sleepAfterMinutes: number;
  blockThirdPartyCookies: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  searchEngine: "duckduckgo",
  homePage: "mini://newtab",
  sleepAfterMinutes: 30,
  blockThirdPartyCookies: true,
};

export const KV = {
  tabs: "browser.tabs",
  /** Private tabs live in their own key, wiped when a fresh Browser session starts. Never read by the worker. */
  private: "browser.private",
  history: "browser.history",
  bookmarks: "browser.bookmarks",
  settings: "browser.settings",
  /** Sidebar heartbeat (ms) so the main view knows whether the tab list is already on screen. */
  sidebarAlive: "browser.sidebarAlive",
  /** Request from the sidebar to a main-view instance: show this tab. */
  nav: "browser.nav",
  /** Last main-view instance the person interacted with. */
  focus: "browser.focus",
  /** Time (ms) the person pressed Stop on an agent tab; agent actions are refused for a while after. */
  agentStop: "browser.agentStop",
  /** Mailbox: the sidebar view forwards UI-handled agent actions to the main view (the shell may pick either frame). */
  sidebarOffered: "browser.sidebarOffered",
  rpc: "browser.rpc",
  rpcResult: "browser.rpcResult",
  readerPrefs: "browser.readerPrefs",
} as const;

export const HISTORY_CAP = 5000;
export const GROUP_COLORS = ["#2f6fe4", "#178542", "#c2477d", "#8a5cd6", "#d9822b", "#2b8fbd"];

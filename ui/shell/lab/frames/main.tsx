// A page that renders the real shell frame with fixture data and no native host, for src/frame/frames/frames.browser.mjs and for
// looking at a theme frame by hand: /lab/frames/index.html?pack=<id>&dark=1&panes=<0..3>&working=1. The apps, lists and Browser
// toolbar below go through the real stores. Not part of the shipped bundle (index.html is the only entry).
import { render } from "preact";
import "@mini/kit";
import type { InstalledApp } from "@mini/types";
import { parseToolbarState } from "@mini/types/toolbar";
import "../../src/styles.css";
import "../../src/sidebar.css";
import "../../src/frame/frames/frames.css";
import "../../src/frame/frames/lamp/lamp.css";
import "../../src/frame/frames/ruler/ruler.css";
import "../../src/frame/frames/leaf/leaf.css";
import "../../src/frame/frames/wall/wall.css";
import "../../src/frame/frames/poster/poster.css";
import "../../src/frame/frames/island/island.css";
import "../../src/frame/frames/dial/dial.css";
import "../../src/frame/frames/sheet/sheet.css";
import "../../src/frame/frames/tint/tint.css";
// Frame is imported first: the stores and the bridge import each other in a ring that only starts cleanly from there.
import { Frame } from "../../src/frame/Frame";
import { bootstrap } from "../../src/api/client";
import { registerFrame } from "../../src/frame/bridge";
import { FRAMES } from "../../src/frame/frames/registry";
import type { Mode, ViewItem } from "../../src/state/layout";
import { lookPref, setGlassSupported } from "../../src/state/glass";
import { foldCutoff, isLayout, type SbEntry } from "../../src/state/sidebarModel";
import { isLens } from "../../src/state/threadModel";
import { receiveFullScreen } from "../../src/state/fullScreen";
import * as sidebar from "../../src/state/sidebar";
import * as store from "../../src/state/store";
import { BUILTIN_PACKS, setThemePack } from "../../src/state/themePack";
import * as toolbar from "../../src/state/toolbar";

const app = (id: string, name: string, topbar?: InstalledApp["manifest"]["topbar"]): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, source: "lab", sha256: "", installedAt: 0, dir: "", scope: { kind: "user" },
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", publisher: { id: "lab", name: "Lab" }, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], topbar },
});
// The focused app declares top-bar actions, so a frame's "More actions" control (the default chrome's menu) has something to list,
// and a "New tab" drawn with a plus, as the real Browser's is, so a frame's "+" on its list (model.ts newAction) has one to press.
const BROWSER_TOPBAR = { actions: [
  { id: "new-tab", title: "New tab", icon: "plus", action: "newTab" },
  { id: "reload", title: "Reload", icon: "refresh", action: "reload" }, { id: "share", title: "Share", icon: "share", action: "share" },
] };
// The Agent declares a "New chat" with a plus as well, so the "+" on the Chats list has one to press (each list's "+" is its owning app's).
const AGENT_TOPBAR = { actions: [{ id: "new-chat", title: "New chat", icon: "plus", action: "newChat" }] };
const BROWSER = "dev.mini.browser";
const AGENT = "dev.mini.agent";
const APPS: InstalledApp[] = [app(BROWSER, "Browser", BROWSER_TOPBAR), app(AGENT, "Agent", AGENT_TOPBAR), app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files"), app("dev.mini.terminal", "Terminal"), app("dev.mini.editor", "Editor")];

const entry = (kind: SbEntry["kind"], appId: string, n: number, title: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id: `${kind}-${n}`, kind, title, ...extra });
const ENTRIES: SbEntry[] = [
  entry("tab", BROWSER, 1, "Pull request 18", { subtitle: "github.com", state: { active: true } }),
  entry("tab", BROWSER, 2, "Design notes", { subtitle: "mini.example" }),
  entry("tab", BROWSER, 3, "Release checklist", { subtitle: "docs.example" }),
  entry("tab", BROWSER, 4, "Inbox", { subtitle: "mail.example" }),
  entry("chat", AGENT, 1, "Plan the release", { subtitle: "2 minutes ago" }),
  entry("chat", AGENT, 2, "Fix the flaky test", { subtitle: "Yesterday" }),
  entry("chat", AGENT, 3, "Summarise the thread", { subtitle: "Monday" }),
  entry("chat", AGENT, 4, "Plan the release of every theme frame across all window widths and pointers", { subtitle: "Last week" }),
  entry("item", BROWSER, 1, "Bookmarks"),
  entry("item", BROWSER, 2, "History"),
  entry("item", BROWSER, 3, "Downloads"),
];

const PANE_ITEMS: ViewItem[] = [
  { id: "b1", appId: BROWSER, viewId: "main", slot: "pane" },
  { id: "a1", appId: AGENT, viewId: "main", slot: "pane" },
  { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" },
];

const params = new URLSearchParams(location.search);
const panes = Math.min(3, Math.max(0, Number(params.get("panes") ?? "2") || 0));

// chats=<n>: n more Agent chats, touched from a few minutes to two days ago, so the sidebar's lists have more than they show.
// A recent one is working (its run nests under it) and an old one waits on the person. The fixture's own tabs and chats get
// times too, a tab from before this part of the day among them, so the tabs fold as well. Without it the fixture has no times.
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const TOPICS = ["Sketch the onboarding flow", "Tidy the release notes", "Find the slow query", "Draft the weekly update", "Compare the theme packs", "Trace the crash on wake"];
const chats = Math.min(200, Math.max(0, Number(params.get("chats")) || 0));
function timed(now: number): SbEntry[] {
  const ago: Record<string, number> = { "tab-2": 5 * MIN, "tab-3": now - foldCutoff(now) + 30 * MIN, "tab-4": DAY + 2 * 60 * MIN, "chat-1": 2 * MIN, "chat-2": DAY, "chat-3": 3 * DAY, "chat-4": 7 * DAY };
  return ENTRIES.map((e) => (ago[e.id] === undefined ? e : { ...e, lastActiveAt: now - ago[e.id] }));
}
function manyChats(n: number, now: number): SbEntry[] {
  const at = (i: number) => now - 3 * MIN - Math.round(((2 * DAY - 3 * MIN) * i) / Math.max(1, n - 1));
  const rows = Array.from({ length: n }, (_, i) => entry("chat", AGENT, 5 + i, `${TOPICS[i % TOPICS.length]} ${Math.floor(i / TOPICS.length) + 1}`, {
    lastActiveAt: at(i),
    ...(i === 1 ? { state: { agent: true, loading: true } } : i === n - 2 ? { state: { unread: true } } : {}),
  }));
  return n > 1 ? [...rows, entry("run", AGENT, 1, "Reading the repository", { parentId: "chat-6", lastActiveAt: at(1), state: { agent: true, loading: true } })] : rows;
}

store.apps.value = APPS;
const now = Date.now();
sidebar.sidebarEntries.value = chats ? [...timed(now), ...manyChats(chats, now)] : ENTRIES;
// sidebar=browser|thread picks the layout and lens=day|stacks|tabs the Classic lens (for every app, as its lens control would),
// through the same setters as the sidebar's menu. open=<ids> opens those folds: an id kept closed is dropped and the others are
// kept as `open:<id>`, the convention of the folds that start closed (state/sidebar.ts folded); nothing is saved.
const layout = params.get("sidebar");
if (isLayout(layout)) sidebar.setSidebarLayout(layout);
const lens = params.get("lens");
if (isLens(lens)) for (const id of [null, ...APPS.map((a) => a.id)]) sidebar.setLens(id, lens);
const open = params.get("open")?.split(",").filter(Boolean) ?? [];
if (open.length) sidebar.folded.value = new Set([...[...sidebar.folded.value].filter((k) => !open.includes(k)), ...open.map((id) => `open:${id}`)]);
store.layout.value = { mode: Math.max(1, panes) as Mode, items: PANE_ITEMS.slice(0, panes) };
store.focusedId.value = panes > 0 ? "b1" : null;
// The Browser publishes its page's title, as the real one does, so a pane head can show "Browser / page".
store.titles.value = { b1: { title: "Pull request 18" } };
// A person and a workspace, so a frame's foot has a name and, under it, the context's name (model.ts frameUserName, frameContextName).
store.contexts.value = {
  local: [{ id: "w1", name: "Personal" }],
  accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "vinny@example.com", name: "Vinny" }, orgs: [] }],
  active: { workspace: "w1" },
};
store.themePref.value = params.get("dark") === "1" ? "dark" : "light";
// resume=1: the shell has just restored two panes, so the "Restored 2 panes" strip shows above the stage.
if (params.get("resume") === "1") {
  store.resumeStripEnabled.value = true;
  store.resumeInfo.value = { paneNames: ["Browser", "Notes"], pendingRequests: 0 };
}
if (params.get("working") === "1") store.islands.value = { [AGENT]: { appId: AGENT, kind: "working", text: "Reading the repository", at: Date.now() } };
const pack = params.get("pack");
if (pack) setThemePack(pack);

interface Command { type?: string; id?: string; name?: string; args?: unknown }
/** A stand-in for the Browser's frame: answers the band's commands like the app would. */
function fake(id: string, handle: (name: string, args: unknown) => unknown): void {
  const win = {
    postMessage(m: Command) {
      if (m.type !== "command") return;
      setTimeout(() => {
        const ev = new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output: handle(m.name ?? "", m.args) }, origin: "null" });
        Object.defineProperty(ev, "source", { value: win });
        window.dispatchEvent(ev);
      }, 0);
    },
  };
  // The bridge only calls postMessage on it and compares it with a message's source, so this is enough of a Window.
  registerFrame({ itemId: id, appId: BROWSER, win: win as unknown as Window, hostOrigin: "", handler: () => {} });
}

const BROWSER_STATE = parseToolbarState({
  v: 1, url: "https://github.com/mini-platform/pull/18", text: "github.com", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: true, loading: false, tabs: 4,
  items: [{ id: "bookmark", title: "Bookmark this page", icon: "star", default: "band" }], menu: [{ id: "menu:newTab", label: "New tab", icon: "plus" }],
});
/** What the Browser does with `sidebar.activate {id}`: the tab becomes its active one, so the store's current follows the press. */
function browserCommand(name: string, args: unknown): null {
  const id = (args as { id?: string } | null)?.id;
  if (name === "sidebar.activate" && id) {
    sidebar.sidebarEntries.value = sidebar.sidebarEntries.value.map((e) => e.appId !== BROWSER || e.kind !== "tab" ? e
      : { ...e, state: { ...e.state, active: e.id === id } });
  }
  return null;
}
if (panes > 0 && BROWSER_STATE) { fake("b1", browserCommand); toolbar.toolbarStates.value = { b1: BROWSER_STATE }; }

/** The built-in packs whose frame is drawn by a registered frame: the ones the harness visits. */
const frames = BUILTIN_PACKS.filter((p) => p.frame !== "classic" && p.frame in FRAMES).map((p) => ({ pack: p.id, frame: p.frame }));

// No native host: the shell is told it has one at this page's own origin, so a pane can build its frame's address.
// `mac=1`: as if in the macOS desktop, which draws its window buttons over the window's top-left (the shell keeps their room,
// actions.tsx trafficRoom); `__lab.fullScreen(on)` is what the desktop calls when the window enters or leaves full screen.
Object.assign(window, { __MINI__: { token: "lab", hostUrl: location.origin, ...(params.get("mac") === "1" ? { platform: "macos" } : {}) } });
await bootstrap();
// After bootstrap, which reads the saved look. `material=liquid`: Liquid Glass as the person's look, as if the host said glass is supported.
if (params.get("material") === "liquid") { setGlassSupported(true); lookPref.value = "liquid"; }
Object.assign(window, { __lab: { store, toolbar, parseToolbarState, fake, frames, fullScreen: receiveFullScreen } });
const root = document.getElementById("root");
if (root) render(<Frame />, root);

// @vitest-environment happy-dom
// Workspace search in the palette (P8): results come from the workspace in front only, an answer that lands after a
// workspace switch is dropped, a source that fails shows a small notice, and a stale tab / file / chat says so instead
// of opening. openWorkspaceSearch() is the entry point keyboard commands use.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, layout, openWorkspaceSearch, paletteOpen, paletteSeed, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";

const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
const ACTIONS = [A("browser.tabs.list.v1", "dev.mini.browser", "Browser"), A("editor.files.recent.v1", "dev.mini.editor", "Editor"), A("agent.conversations.search.v1", "dev.mini.agent", "Agent"), A("agent.conversations.list.v1", "dev.mini.agent", "Agent")];
type Out = Record<string, Record<string, unknown>>;
let data: Out = {};
let hold: Promise<void> | null = null;
const invoke = vi.fn(async (r: InvokeRequest) => {
  if (hold) await hold;
  const out = data[r.context?.workspace ?? ""]?.[r.action];
  if (out instanceof Error) throw out;
  return { status: "ok", invocation: "i", output: out ?? {} };
});
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string, category = "productivity") => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "A" }, { id: "ws-b", name: "B" }], accounts: [], active: { workspace: ws } }) as never;
const SAME_NAMES = (ws: string) => ({
  "browser.tabs.list.v1": { tabs: [{ id: `tab-${ws}`, title: "Release notes", url: `https://${ws}.test/release` }, { id: `priv-${ws}`, title: "Release private", url: "https://p.test", private: true }] },
  "editor.files.recent.v1": { files: [{ path: "docs/release.md", active: true }] },
  "agent.conversations.search.v1": { conversations: [{ id: `chat-${ws}`, title: "Release plan" }] },
  "agent.conversations.list.v1": { conversations: [{ id: `chat-${ws}`, title: "Release plan" }] },
});

let root: HTMLElement;
const field = () => root.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const groups = () => [...root.querySelectorAll<HTMLElement>('[role="group"]')].map((g) => g.getAttribute("aria-label"));
const notice = () => root.querySelector(".pal-notice")?.textContent ?? null;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
const opened = (appId: string) => layout.value.items.find((i) => i.appId === appId);
async function open(query?: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  if (query !== undefined) { await type(query); await flush(240); }
}
const lastToast = () => toasts.value.at(-1)?.text;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  data = { "ws-a": SAME_NAMES("ws-a"), "ws-b": SAME_NAMES("ws-b") };
  hold = null;
  apps.value = [app("dev.mini.browser", "Browser", "browser"), app("dev.mini.editor", "Editor", "developer"), app("dev.mini.agent", "Agent", "agent")];
  contexts.value = tree("ws-a");
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("workspace search in the palette", () => {
  it("shows the tab, Editor file and chat of the workspace in front, each under its type, never private tabs", async () => {
    await open("release");
    expect(groups()).toEqual(expect.arrayContaining(["Open tabs", "Open in the Editor", "Agent chats"]));
    expect(option("Release notes")?.textContent).toContain("ws-a.test");
    expect(option("release.md")?.textContent).toContain("docs · In front in the Editor");
    expect(option("Release private")).toBeUndefined();
    expect(invoke.mock.calls.every(([r]) => r.context?.workspace === "ws-a")).toBe(true);
  });

  it("drops an answer that lands after a workspace switch", async () => {
    let release!: () => void;
    hold = new Promise((r) => { release = r; });
    await open("release");
    act(() => { contexts.value = tree("ws-b"); }); // switched while ws-a's answer was on its way
    release(); hold = null;
    await flush(240);
    // Only ws-b's own answer (searched again after the switch) is shown.
    expect(option("Release notes")?.textContent).toContain("ws-b.test");
    expect(options().some((o) => o.textContent?.includes("ws-a.test"))).toBe(false);
  });

  it("shows a small notice naming a source that failed, and keeps the others", async () => {
    data["ws-a"]!["browser.tabs.list.v1"] = new Error("offline") as never;
    await open("release");
    expect(notice()).toBe("Couldn't search Browser just now, so its results are missing.");
    expect(option("release.md")).toBeDefined();
  });

  it("brings a live tab to the front, and opens the Editor file and chat in their apps", async () => {
    data["ws-a"]!["editor.files.recent.v1"] = { files: [{ path: "docs/release.md", active: true, exists: true }] };
    await open("release");
    await act(async () => { option("Release notes")!.click(); });
    await flush();
    expect(opened("dev.mini.browser")?.params).toEqual({ tabId: "tab-ws-a" });
    await act(async () => { option("release.md")!.click(); });
    await flush();
    expect(opened("dev.mini.editor")?.params).toEqual({ path: "docs/release.md" });
    await act(async () => { option("Release plan")!.click(); });
    await flush();
    expect(opened("dev.mini.agent")?.params).toEqual({ conversationId: "chat-ws-a" });
    expect(toasts.value).toEqual([]);
  });

  it("says a closed tab is no longer available instead of opening a new one", async () => {
    await open("release");
    data["ws-a"]!["browser.tabs.list.v1"] = { tabs: [] }; // closed after the search
    await act(async () => { option("Release notes")!.click(); });
    await flush();
    expect(lastToast()).toBe('"Release notes" is no longer available. The tab was closed.');
    expect(opened("dev.mini.browser")).toBeUndefined();
  });

  it("says a moved Editor file is no longer available", async () => {
    await open("release");
    data["ws-a"]!["editor.files.recent.v1"] = { files: [{ path: "docs/release.md", exists: false }] };
    await act(async () => { option("release.md")!.click(); });
    await flush();
    expect(lastToast()).toBe("docs/release.md is no longer available. It was moved or deleted.");
    expect(opened("dev.mini.editor")).toBeUndefined();
  });

  it("says a deleted chat is no longer available", async () => {
    await open("release");
    data["ws-a"]!["agent.conversations.list.v1"] = { conversations: [] };
    data["ws-a"]!["agent.conversations.search.v1"] = { conversations: [] };
    await act(async () => { option("Release plan")!.click(); });
    await flush();
    expect(lastToast()).toBe('The conversation "Release plan" is no longer available.');
    expect(opened("dev.mini.agent")).toBeUndefined();
  });

  it("refuses a result once the person has switched workspace", async () => {
    await open("release");
    const row = option("Release plan")!;
    contexts.value = tree("ws-b"); // the row is still on screen for a moment
    await act(async () => { row.click(); });
    await flush();
    expect(opened("dev.mini.agent")).toBeUndefined();
  });

  it("openWorkspaceSearch opens the palette with the query, and fills an open palette", async () => {
    act(() => { openWorkspaceSearch("release"); });
    expect(paletteOpen.value).toBe(true);
    await open();
    expect(field().value).toBe("release");
    act(() => { openWorkspaceSearch("plan"); });
    await flush();
    expect(field().value).toBe("plan");
  });
});

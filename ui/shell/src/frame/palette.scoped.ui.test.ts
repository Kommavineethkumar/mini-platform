// @vitest-environment happy-dom
// Search this workspace (SRC-20): scoped to the workspace in front, results grouped under each app's name with its icon
// and count, a "Scoped to <workspace>" label and "Search everything" to widen. The Agent's skills as rows (SRC-21):
// with the Agent's pane focused, its skills are rows, and choosing one asks that pane to start it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, focusedId, layout, openWorkspaceSearch, paletteOpen, paletteScoped, paletteSeed, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";

const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
const ACTIONS = [A("browser.tabs.list.v1", "dev.mini.browser", "Browser"), A("browser.history.search.v1", "dev.mini.browser", "Browser"), A("editor.files.recent.v1", "dev.mini.editor", "Editor"), A("agent.conversations.search.v1", "dev.mini.agent", "Agent")];
const OUT: Record<string, unknown> = {
  "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Release notes", url: "https://a.test/release" }] },
  "browser.history.search.v1": { entries: [{ title: "Release history", url: "https://a.test/history" }] },
  "editor.files.recent.v1": { files: [{ path: "docs/release.md", active: true }] },
  "agent.conversations.search.v1": { conversations: [{ id: "c1", title: "Release plan" }] },
};
const invoke = vi.fn(async (r: InvokeRequest) => ({ status: "ok", invocation: "i", output: OUT[r.action] ?? {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: (id: string) => `icon:${id}` } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const skills = vi.hoisted(() => ({
  load: vi.fn(async (_itemId: string) => [
    { name: "triage", description: "Sort the inbox", source: "your skills folder" },
    { name: "summarize", description: "Summarize a note", source: "the app dev.mini.notes" },
  ]),
  start: vi.fn(async (_itemId: string, _name: string) => ({ ok: true }) as { ok: true } | { ok: false; message: string }),
}));
vi.mock("./palette/agentSkills", async (orig) => {
  const m = await orig<typeof import("./palette/agentSkills")>();
  return { ...m, loadPaneSkills: (id: string) => skills.load(id), startPaneSkill: (id: string, name: string) => skills.start(id, name) };
});

const app = (id: string, name: string, category = "productivity") => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

let root: HTMLElement;
/** The element the test expects, or a clear failure. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected element is missing"); return x; };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const groups = () => [...root.querySelectorAll<HTMLElement>('[role="group"]')].map((g) => g.getAttribute("aria-label"));
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function open(query?: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  if (query !== undefined) { await type(query); await flush(240); }
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [app("dev.mini.browser", "Browser", "browser"), app("dev.mini.editor", "Editor", "developer"), app("dev.mini.agent", "Agent", "agent")];
  contexts.value = { local: [{ id: "ws-a", name: "Design" }], accounts: [], active: { workspace: "ws-a" } } as never;
  layout.value = { mode: 1, items: [] }; focusedId.value = null; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; paletteScoped.value = false; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; focusedId.value = null; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("search this workspace (SRC-20)", () => {
  it("is scoped to the workspace in front, says so, and groups what it finds under each app with its icon and count", async () => {
    act(() => { openWorkspaceSearch("", true); });
    await open();
    expect(root.querySelector(".pal-scoped-label")?.textContent).toContain("Scoped to Design");
    expect(field().placeholder).toBe("Search Design");
    expect(root.querySelector(".pal-empty")?.textContent).toBe("Type to search the open tabs, Editor files, Agent chats and more in Design.");
    await type("release"); await flush(240);
    expect(groups()).toEqual(["Browser, 2 results", "Editor, 1 result", "Agent, 1 result"]);
    const head = must(root.querySelector('[data-group="scope:app:dev.mini.browser"] .pal-sec-app'));
    expect(head.textContent).toBe("Browser2");
    // The app's icon (its picture once loaded, the kit's icon until then) leads the heading.
    expect(head.firstElementChild?.matches("img, svg")).toBe(true);
    // Within the Browser the keyboard goes tab, then history, as the palette lists them anyway.
    expect(options()).toHaveLength(4);
    expect(options()[0]?.textContent).toContain("Release notes");
    expect(options()[1]?.textContent).toContain("Release history");
    // Only the workspace's own things: no commands, no ask.
    expect(option("Ask the agent")).toBeUndefined();
    expect(invoke.mock.calls.every(([r]) => r.context?.workspace === "ws-a")).toBe(true);
  });

  it("widens to everything: the whole palette, results under their kinds again, the same text kept", async () => {
    act(() => { openWorkspaceSearch("", true); });
    await open("release");
    await act(async () => { must(button("Search everything")).click(); });
    await flush(240);
    expect(paletteScoped.value).toBe(false);
    expect(root.querySelector(".pal-scoped-label")).toBeNull();
    expect(field().value).toBe("release");
    expect(groups()).toEqual(expect.arrayContaining(["Open tabs", "Open in the Editor", "Agent chats"]));
    expect(option("Ask the agent")).toBeDefined();
  });

  it("says when nothing in the workspace matches, and is not scoped the next time the palette opens", async () => {
    act(() => { openWorkspaceSearch("", true); });
    await open("zzzz");
    expect(root.querySelector(".pal-empty")?.textContent).toBe('Nothing in Design matches "zzzz".');
    act(() => render(null, root));
    expect(paletteScoped.value).toBe(false);
  });

  it("stays unscoped when opened plainly, as other callers open it", async () => {
    act(() => { openWorkspaceSearch("release"); });
    await open();
    await flush(240);
    expect(root.querySelector(".pal-scoped-label")).toBeNull();
    expect(groups()).toEqual(expect.arrayContaining(["Open tabs", "Agent chats"]));
  });
});

describe("the Agent's skills as palette rows (SRC-21)", () => {
  const focusAgent = () => { layout.value = { mode: 1, items: [{ id: "ag1", appId: "dev.mini.agent", viewId: "main", slot: "pane" }] } as never; focusedId.value = "ag1"; };

  it("lists the focused Agent's skills with description and source, and choosing one asks that pane to start it", async () => {
    focusAgent();
    await open();
    await flush();
    expect(skills.load).toHaveBeenCalledWith("ag1");
    expect(groups()).toContain("Skills in Agent");
    expect(option("/triage")?.textContent).toContain("Sort the inbox · from your skills folder");
    await type("summ"); await flush(240);
    expect(option("/triage")).toBeUndefined();
    await act(async () => { must(option("/summarize")).click(); });
    await flush();
    expect(skills.start).toHaveBeenCalledWith("ag1", "summarize");
    expect(paletteOpen.value).toBe(false);
    expect(toasts.value).toEqual([]);
  });

  it("says why when the Agent could not start it", async () => {
    skills.start.mockResolvedValueOnce({ ok: false, message: "There is no skill called /triage in this chat." });
    focusAgent();
    await open("triage");
    await act(async () => { must(option("/triage")).click(); });
    await flush();
    expect(toasts.value.at(-1)?.text).toBe("There is no skill called /triage in this chat.");
  });

  it("asks nothing and shows no skills when another app's pane is focused, or in the scoped search", async () => {
    layout.value = { mode: 1, items: [{ id: "ed1", appId: "dev.mini.editor", viewId: "main", slot: "pane" }] } as never; focusedId.value = "ed1";
    await open("triage");
    expect(skills.load).not.toHaveBeenCalled();
    expect(groups()).not.toContain("Skills in Agent");
    act(() => render(null, root));
    focusAgent();
    act(() => { openWorkspaceSearch("", true); });
    await open("triage");
    expect(groups()).not.toContain("Skills in Agent");
  });
});

// @vitest-environment happy-dom
// Search this workspace (SRC-20): scoped to the workspace in front, results grouped under each app's name with its icon
// and count, a "Scoped to <workspace>" label and "Search everything" to widen. The Agent's skills as rows (SRC-21):
// with the Agent's pane focused, its skills are rows, and choosing one asks that pane to start it.
import { keyWord } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterWord } from "@mini/kit";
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
  start: vi.fn(async (_itemId: string, _name: string, _run?: boolean) => ({ ok: true }) as { ok: true; note?: string } | { ok: false; message: string }),
  browse: vi.fn(async (_itemId: string) => ({ ok: true }) as { ok: true } | { ok: false; message: string }),
  /** The Agent views the bridge knows (ready or not). */
  frames: [] as { itemId: string; appId: string; ready: boolean }[],
}));
vi.mock("./bridge", async (orig) => {
  const m = await orig<typeof import("./bridge")>();
  return { ...m, framesOf: (appId: string) => skills.frames.filter((f) => f.appId === appId) as never };
});
vi.mock("./palette/agentSkills", async (orig) => {
  const m = await orig<typeof import("./palette/agentSkills")>();
  return { ...m, loadPaneSkills: (id: string) => skills.load(id), startPaneSkill: (id: string, name: string, run?: boolean) => skills.start(id, name, run), browsePaneSkills: (id: string) => skills.browse(id) };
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
  skills.frames = [];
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
    expect(skills.start).toHaveBeenCalledWith("ag1", "summarize", false);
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

  it("runs the skill when its whole name is typed and Return is pressed, and says so on the row and in the footer", async () => {
    focusAgent();
    await open("triage");
    expect(option("/triage")?.textContent).toContain(`Press ${enterWord()} to run it · Sort the inbox`);
    expect(root.textContent).toContain("Runs /triage in the Agent now. Nothing else is sent.");
    await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await flush();
    expect(skills.start).toHaveBeenCalledWith("ag1", "triage", true);
    expect(paletteOpen.value).toBe(false);
    expect(toasts.value).toEqual([]);
  });

  it("only fills the box for a partial name, and the row does not promise a run", async () => {
    focusAgent();
    await open("tria");
    expect(option("/triage")?.textContent).not.toContain(`Press ${enterWord()}`);
    expect(root.textContent).toContain("Puts /triage at the start of the Agent's message box");
    await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await flush();
    expect(skills.start).toHaveBeenCalledWith("ag1", "triage", false);
  });

  it("shows the Agent's note when it only filled the box instead of running", async () => {
    skills.start.mockResolvedValueOnce({ ok: true, note: "Your message is still in the box, so /triage was added to it." });
    focusAgent();
    await open("/Triage");
    await act(async () => { must(option("/triage")).click(); });
    await flush();
    expect(skills.start).toHaveBeenCalledWith("ag1", "triage", true);
    expect(toasts.value.at(-1)?.text).toBe("Your message is still in the box, so /triage was added to it.");
  });

  it("lists the skills of an open Agent view when another app's pane is focused", async () => {
    skills.frames = [{ itemId: "ag2", appId: "dev.mini.agent", ready: true }];
    layout.value = { mode: 1, items: [{ id: "ed1", appId: "dev.mini.editor", viewId: "main", slot: "pane" }] } as never; focusedId.value = "ed1";
    await open("triage");
    expect(skills.load).toHaveBeenCalledWith("ag2");
    expect(groups()).toContain("Skills in Agent");
    await act(async () => { must(option("/triage")).click(); });
    await flush();
    expect(skills.start).toHaveBeenCalledWith("ag2", "triage", true);
  });

  it("offers Browse skills when you type skills, and opens the Agent's skills in the Agent view that is open", async () => {
    skills.frames = [{ itemId: "ag2", appId: "dev.mini.agent", ready: true }];
    await open("skills");
    expect(option("Browse skills")?.textContent).toContain("Try a skill on the page you're viewing");
    expect(root.textContent).toContain("Opens the Agent's skills so you can try one.");
    await act(async () => { must(option("Browse skills")).click(); });
    await flush();
    expect(skills.browse).toHaveBeenCalledWith("ag2");
    expect(paletteOpen.value).toBe(false);
  });

  it("lists Browse skills among the first rows when you type skill, not at the bottom", async () => {
    skills.frames = [{ itemId: "ag2", appId: "dev.mini.agent", ready: true }];
    await open("skill");
    const ids = [...root.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
    const at = ids.findIndex((t) => t.includes("Browse skills"));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThan(5);
  });

  it("opens an Agent beside the current view with the skills sheet when none is open", async () => {
    await open("browse");
    await act(async () => { must(option("Browse skills")).click(); });
    await flush();
    expect(skills.browse).not.toHaveBeenCalled();
    const agentItem = layout.value.items.find((i) => i.appId === "dev.mini.agent");
    expect(agentItem?.params).toEqual({ skills: true });
  });

  it("keeps Browse skills out of ordinary searches and last in the idle skills list", async () => {
    focusAgent();
    await open("release");
    expect(option("Browse skills")).toBeUndefined();
    await act(async () => { await type(""); });
    await flush(240);
    const titles = options().map((o) => o.textContent ?? "");
    expect(titles.findIndex((t) => t.includes("Browse skills"))).toBeGreaterThan(titles.findIndex((t) => t.includes("/summarize")));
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

// @vitest-environment happy-dom
// Looking in one place by typing it: "in notes budget", "notes: budget", "in settings theme".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, layout, paletteOpen, paletteScoped, paletteSeed, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { labReel } from "../state/labs";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
const ACTIONS = [
  A("notes.search.v1", "dev.mini.notes", "Notes"), A("notes.list.v1", "dev.mini.notes", "Notes"), A("files.search.v1", "dev.mini.files", "Files"),
  A("browser.tabs.list.v1", "dev.mini.browser", "Browser"), A("browser.history.search.v1", "dev.mini.browser", "Browser"), A("agent.conversations.search.v1", "dev.mini.agent", "Agent"), A("agent.conversations.list.v1", "dev.mini.agent", "Agent"),
];
let out: Record<string, unknown> = {};
const invoke = vi.fn(async (r: InvokeRequest) => {
  const o = out[r.action];
  if (o instanceof Error) throw o;
  return { status: "ok", invocation: "i", output: o ?? {} };
});
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: id.endsWith("agent") ? "agent" : "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const INSTALLED = [app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files"), app("dev.mini.browser", "Browser"), app("dev.mini.agent", "Agent")];
const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "A" }, { id: "ws-b", name: "B" }], accounts: [], active: { workspace: ws } }) as never;

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the field");
const options = () => [...root.querySelectorAll<HTMLElement>('[id="pal-list"] [role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const group = (name: string) => [...root.querySelectorAll<HTMLElement>('#pal-list [role="group"]')].find((g) => g.getAttribute("aria-label") === name);
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? field()).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await flush(); };
async function open(query?: string, standalone = false) {
  act(() => render(h(Palette, { standalone }), root));
  await flush();
  if (query !== undefined) { await type(query); await flush(240); }
}
const shut = () => act(() => render(null, root));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  out = {
    "notes.search.v1": { notes: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, title: `Budget ${i}`, text: "private words" })) },
    "files.search.v1": { results: [{ path: "docs/budget.md", kind: "file" }] },
    "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Budget site", url: "https://money.test/budget" }] },
    "browser.history.search.v1": { entries: [{ title: "Budget news", url: "https://news.test/budget" }] },
  };
  apps.value = INSTALLED; contexts.value = tree("ws-a");
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  shut(); root.remove(); labReel.value = false; paletteOpen.value = false; paletteScoped.value = false; paletteSeed.value = ""; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] };
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

const chip = () => root.querySelector<HTMLElement>("#pal-place");
const asked = () => [...new Set(invoke.mock.calls.map(([r]) => r.action))];
const said = () => root.querySelector(".pal-empty")?.textContent ?? "";

describe("one place, typed", () => {
  it("asks only that place's app, lists more of it than usual, and says so beside the field", async () => {
    await open("in notes budget");
    expect(field().value).toBe("budget");
    expect(chip()?.textContent).toBe("Only in Notes");
    expect(field().getAttribute("aria-describedby")).toContain("pal-place");
    expect(asked()).toEqual(["notes.search.v1"]);
    expect(options()).toHaveLength(12);
    expect(options().every((o) => /^Budget \d+/.test(o.querySelector(".a")?.textContent ?? ""))).toBe(true);
  });
  it("comes on as the word is finished, and goes on Backspace before the first letter", async () => {
    await open("notes: ");
    expect(chip()?.textContent).toBe("Only in Notes");
    expect(field().value).toBe("");
    expect(said()).toContain("Only in Notes. Type what to look for.");
    await type("budget"); await flush(240);
    field().setSelectionRange(0, 0);
    await key("Backspace"); await flush(240);
    expect(chip()).toBeNull();
    expect(field().value).toBe("budget");
    expect(asked()).toContain("files.search.v1");
    expect(option("budget.md")).toBeDefined();
  });
  it("leaves Backspace after a letter to the field", async () => {
    await open("in notes budget");
    field().setSelectionRange(6, 6);
    await key("Backspace");
    expect(chip()).not.toBeNull();
  });
  it("goes on the first Escape and on its button, and Mini stays open with the words", async () => {
    paletteOpen.value = true;
    await open("in notes budget");
    expect(root.querySelector(".pal-tip-esc")?.textContent).toContain("search everywhere");
    await key("Escape");
    expect(chip()).toBeNull();
    expect(field().value).toBe("budget");
    expect(paletteOpen.value).toBe(true);
    await type(""); await type("in notes budget");
    await act(async () => { must(chip()?.querySelector("button"), "its button").click(); });
    expect(chip()).toBeNull();
    expect(document.activeElement).toBe(field());
  });
  it("says a place has nothing, and Return then looks everywhere", async () => {
    await open("in chats budget");
    expect(said()).toBe('Nothing in Chats matches “budget”.');
    expect(options().map((o) => o.querySelector(".a")?.textContent)).toEqual(["Search everywhere for “budget”"]);
    await key("Enter"); await flush(240);
    expect(chip()).toBeNull();
    expect(option("budget.md")).toBeDefined();
  });
  it("does not call a place empty when its app did not answer", async () => {
    out["notes.search.v1"] = new Error("down");
    await open("in notes budget");
    expect(said()).toBe("");
    expect(root.querySelector(".pal-notice")?.textContent).toContain("Couldn't search Notes");
  });
  it("says nothing is missing while the words are still being looked for everywhere again", async () => {
    await open("in chats budget");
    await key("Escape");
    expect(root.querySelector(".pal-nomatch")?.textContent ?? "").not.toContain("Nothing");
  });
  it("turns to the tab Mini has for Settings and Apps, and back", async () => {
    await open("in settings theme");
    const tab = () => root.querySelector('.scopes [aria-selected="true"]')?.textContent;
    expect(tab()).toBe("Settings");
    expect(chip()?.textContent).toBe("Only in Settings");
    expect(options().length).toBeGreaterThan(0);
    await key("Escape");
    expect(tab()).toBe("All");
    expect(field().value).toBe("theme");
  });
  it("ends when another tab is picked, and does not come back with the first", async () => {
    await open("in notes budget");
    const tabs = () => [...root.querySelectorAll<HTMLElement>('.scopes [role="tab"]')];
    await act(async () => { must(tabs()[2], "a tab").click(); }); await flush();
    expect(chip()).toBeNull();
    await act(async () => { must(tabs()[0], "All").click(); }); await flush();
    expect(chip()).toBeNull();
  });
  it("leaves ordinary searches alone", async () => {
    for (const q of ["in progress", "notes", "files changed", "in notes"]) {
      await open(q);
      expect(chip(), q).toBeNull();
      expect(field().value).toBe(q);
      shut();
    }
  });
  it("offers the places while one is typed, and Return takes the first", async () => {
    await open("in ");
    expect(group("Look in one place")?.querySelectorAll('[role="option"]').length).toBe(6);
    await type("in no");
    expect(options()[0]?.textContent).toContain("Search only in Notes");
    await key("Enter");
    expect(chip()?.textContent).toBe("Only in Notes");
    expect(field().value).toBe("");
    expect(document.activeElement).toBe(field());
  });
  it("is off while the Reel or the search of one workspace says where to look", async () => {
    labReel.value = true;
    await open("in notes budget");
    expect(chip()).toBeNull();
    expect(field().value).toBe("in notes budget");
    shut();
    labReel.value = false; paletteScoped.value = true;
    await open("in notes budget");
    expect(chip()).toBeNull();
  });
  it("is mentioned in the foot until it has been used once", async () => {
    await open();
    expect(root.querySelector(".pal-foot")?.textContent).toContain("Type “in notes” to look only there");
    await type("in notes ");
    await key("Escape");
    expect(root.querySelector(".pal-foot")?.textContent).not.toContain("to look only there");
  });
  it("works in the floating launcher, and starts without a place there each time", async () => {
    await open("in notes budget", true);
    expect(chip()?.textContent).toBe("Only in Notes");
    await key("Escape"); await key("Escape");
    await flush();
    expect(chip()).toBeNull();
    expect(field().value).toBe("");
  });
});

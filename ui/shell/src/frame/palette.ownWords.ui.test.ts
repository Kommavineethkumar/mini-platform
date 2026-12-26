// @vitest-environment happy-dom
// Through the palette as a person uses it: a word of their own for a command and for a found note, given, seen on the row,
// typed, changed and taken off from the Actions menu; "What you can type"; and the one example where nothing is found.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { apps, contexts, layout, paletteOpen, toasts } from "../state/store";
import { foundWords, FOUND_WORDS_KEY } from "../state/foundWords";
import { launcherSettings } from "../state/launcherSettings";
import { paletteSession } from "../state/desktopBridge";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";
import { SHEET_LINE } from "./palette/typeSheet";

const A = (id: string, appId: string, appName: string, title: string, sideEffect = "none", properties: Record<string, unknown> = {}) => ({ id, appId, appName, title, sideEffect, input: { type: "object", properties } });
const ACTIONS = [
  A("notes.search.v1", "dev.mini.notes", "Notes", "Search notes"), A("notes.list.v1", "dev.mini.notes", "Notes", "List notes"),
  A("notes.create.v1", "dev.mini.notes", "Notes", "Create a note", "local", { text: { type: "string" } }),
  A("schedule.event.create.v1", "dev.mini.schedule", "Schedule", "Add an event to my schedule", "local"),
];
let notes: { id: string; title: string; body: string }[] = [];
let stored: Record<string, unknown> = {};
const opened: unknown[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => stored, saveCoreSettings: async (v: Record<string, unknown>) => { stored = { ...stored, ...v }; return {}; }, usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string }) => ({ status: "ok", invocation: "i", output: r.action.startsWith("notes.") ? { notes } : {} }) } };
});
vi.mock("../state/store", async (orig) => { const m = await orig<typeof import("../state/store")>(); return { ...m, openView: (r: unknown) => { opened.push(r); } }; });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });

const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "A" }, { id: "ws-b", name: "B" }], accounts: [], active: { workspace: ws } }) as never;

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('.pal-in input[role="combobox"], [role="combobox"]'));
const options = () => [...root.querySelectorAll<HTMLElement>('#pal-list [role="option"]')];
const title = (el: Element | undefined) => el?.querySelector(".a")?.textContent ?? "";
const tag = (el: Element | undefined) => el?.querySelector(".lp-alias")?.textContent ?? null;
const menu = () => [...root.querySelectorAll(".lp-act .t")].map((x) => x.textContent);
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const type = async (v: string) => { const el = document.activeElement as HTMLInputElement; el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const search = async (v: string) => { field().focus(); await type(v); await flush(350); };
const actions = async (find: string) => { await key("k", { ctrlKey: true }); await type(find); };
const text = () => root.textContent ?? "";
const mount = async (props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), root)); await flush(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); foundWords.value = []; launcherSettings.value = NO_LAUNCHER_SETTINGS; stored = {}; opened.length = 0; toasts.value = []; usageInfo.value = null;
  notes = [{ id: "n1", title: "Q3 plan", body: "numbers" }]; layout.value = { mode: 1, items: [] };
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.schedule", "Schedule")] as never;
  contexts.value = tree("ws-a"); paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; contexts.value = null; vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("a word of your own", () => {
  it("is given to a found note from its Actions menu, stands on its row, and puts it first when typed", async () => {
    await mount(); await search("q3 plan");
    expect(title(options()[0])).toBe("Q3 plan");
    await actions("own word"); expect(menu()).toEqual(["Give it your own word…"]);
    await key("Enter"); await type("Zed"); await key("Enter"); await flush();
    expect(JSON.parse(localStorage.getItem(FOUND_WORDS_KEY) ?? "[]")).toMatchObject([{ word: "zed", title: "Q3 plan", ref: "n1" }]);
    expect(tag(options().find((o) => title(o) === "Q3 plan"))).toBe("zed");
    notes = []; // Nothing its app searches by has the word.
    await search("zed");
    expect(title(options()[0])).toBe("Q3 plan");
    expect(text()).not.toContain("Nothing in Mini matches");
    notes = [{ id: "n1", title: "Q3 plan", body: "" }];
    await key("Enter"); await flush(20);
    expect(opened).toMatchObject([{ appId: "dev.mini.notes", params: { noteId: "n1" } }]);
  });

  it("is free again when what it was for has gone", async () => {
    await mount(); await search("q3 plan"); await actions("own word"); await key("Enter"); await type("zed"); await key("Enter");
    notes = []; await search("zed"); await key("Enter"); await flush(20);
    expect(opened).toEqual([]);
    expect(toasts.value.at(-1)?.text ?? JSON.stringify(toasts.value.at(-1))).toContain("Your word “zed” is free again.");
    expect(foundWords.value).toEqual([]);
  });

  it("means one thing: a word in use says whose it is, for a command and a found thing alike", async () => {
    launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, aliases: { "app:dev.mini.schedule": "s" } }; stored = { launcher: launcherSettings.value };
    await mount(); await search("q3 plan"); await actions("own word"); await key("Enter");
    await type("S"); await key("Enter");
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("“s” is already your word for Schedule. Pick another, or take it off there first.");
    await type("two words"); await key("Enter");
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Use one word");
    await type("plan"); await key("Enter"); await flush();
    await search("schedule"); await actions("change your word"); await key("Enter"); await type("plan"); await key("Enter");
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("already your word for Q3 plan");
  });

  it("is taken off from the same menu, and an old name for it still finds the way there", async () => {
    launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, aliases: { "app:dev.mini.schedule": "s" } }; stored = { launcher: launcherSettings.value };
    await mount(); await search("schedule");
    expect(tag(options().find((o) => o.id.includes("app:dev.mini.schedule")))).toBe("s");
    await actions("alias"); expect(menu()).toEqual(["Change your word, s…", "Take your word off"]);
    await key("ArrowDown"); await key("Enter"); await flush();
    expect(launcherSettings.value.aliases).toEqual({});
  });

  it("does nothing in another workspace, and shows nothing while Mini is locked", async () => {
    foundWords.value = [{ ws: "ws-b", id: "note:n1", kind: "note", title: "Q3 plan", appId: "dev.mini.notes", ref: "n1", at: 1, n: 1, word: "zed" }];
    localStorage.setItem(FOUND_WORDS_KEY, JSON.stringify(foundWords.value)); notes = [];
    await mount(); await search("zed"); expect(text()).not.toContain("Q3 plan");
    act(() => render(null, root));
    foundWords.value = [{ ...must(foundWords.value[0]), ws: "ws-a" }]; localStorage.setItem(FOUND_WORDS_KEY, JSON.stringify(foundWords.value));
    paletteSession.value = { shown: true, locked: true, seq: 2 };
    await mount({ standalone: true }); await search("zed"); expect(text()).not.toContain("Q3 plan");
  });
});

describe("what you can type", () => {
  it("is all there is for ?, and Return puts the example in the field, where it works", async () => {
    await mount(); await search("?");
    expect(text()).toContain(SHEET_LINE);
    expect(options().map(title)).toEqual(expect.arrayContaining(["in notes budget", "lunch with Sam tomorrow 1pm", "text size large", "18% of 240"]));
    expect(options().map(title)).not.toContain("how do I get better at naming things?"); // No Agent here.
    const at = options().findIndex((o) => title(o) === "lunch with Sam tomorrow 1pm");
    for (let i = 0; i < at; i++) await key("ArrowDown");
    expect(root.querySelector(".pal-detail")?.textContent).toContain("Puts it in your calendar.");
    await key("Enter"); await flush();
    expect(field().value).toBe("lunch with Sam tomorrow 1pm");
    expect(document.activeElement).toBe(field());
    expect(options()[0]?.closest("[data-group]")?.getAttribute("data-group")).toBe("quick:add");
  });
  it("narrows while typing after ?, and its place example turns into the search of that place", async () => {
    await mount(); await search("? only");
    expect(options().map(title)).toEqual(["in notes budget"]); expect(text()).toContain(SHEET_LINE);
    await key("Enter"); await flush();
    expect(root.querySelector("#pal-place")?.textContent).toContain("Only in Notes");
    expect(field().value).toBe("budget");
  });
  it("is one row for a plain question, and Return on it shows the sheet for that subject", async () => {
    await mount(); await search("help with numbers");
    expect(options().filter((o) => title(o) === "What you can type")).toHaveLength(1);
    expect(title(options()[0])).toBe("What you can type"); expect(text()).not.toContain("Nothing in Mini matches"); expect(text()).not.toContain(SHEET_LINE);
    await key("Enter"); await flush();
    expect(field().value).toBe("? numbers"); expect(text()).toContain(SHEET_LINE); expect(options().map(title)).toContain("18% of 240");
  });
  it("runs nothing on Return: an example that changes a setting only stands in the field", async () => {
    await mount(); await search("? setting");
    const before = JSON.stringify([stored, launcherSettings.value]), at = options().findIndex((o) => title(o) === "text size large");
    for (let i = 0; i < at; i++) await key("ArrowDown");
    await key("Enter");
    expect(field().value).toBe("text size large"); expect(JSON.stringify([stored, launcherSettings.value])).toBe(before);
  });
  it("is found by what it is called, and opens from there", async () => {
    await mount(); await search("examples");
    const it = options().findIndex((o) => title(o) === "What you can type");
    expect(it).toBeGreaterThanOrEqual(0);
    act(() => options()[it]?.click()); await flush();
    expect(field().value).toBe("?"); expect(text()).toContain(SHEET_LINE);
  });
});

describe("a search that finds nothing", () => {
  it("shows one line with an example close to it, and nothing of the kind when something is found", async () => {
    notes = []; await mount(); await search("zorpzorp friday 3pmm");
    expect(root.querySelectorAll(".pal-try")).toHaveLength(1);
    await search("zorpzorp");
    expect(root.querySelector(".pal-try")?.textContent).toBe("Try “in notes budget”, or type ? to see more.");
    act(() => root.querySelector<HTMLElement>(".pal-try-it")?.click()); await flush();
    expect(field().value).toBe("budget");
    act(() => render(null, root));
    await mount(); await search("schedule");
    expect(root.querySelector(".pal-try")).toBeNull();
  });
});

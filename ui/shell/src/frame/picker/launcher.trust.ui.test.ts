// @vitest-environment happy-dom
// What the launcher shows of an app's own words and addresses before they do anything, and a list that stays as long as it was
// when an action asks for it again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, paletteOpen, paletteSeed, toasts } from "../../state/store";
import { launcherSettings, loadLauncherSettings } from "../../state/launcherSettings";
import { paletteSession } from "../../state/desktopBridge";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { Palette } from "../Palette";

const opened = vi.hoisted(() => [] as string[]);
vi.mock("../../state/openUrl", async (orig) => ({ ...(await orig<object>()), openUrl: (u: string) => { opened.push(u); return true; } }));

const M = {
  id: "dev.t.books", name: "Books", version: "1.0.0", views: [{ id: "main", title: "Books", slots: ["pane"] }], capabilities: [],
  actions: [
    { id: "books.find.v1", title: "Find books", sideEffect: "none", handler: "worker" },
    { id: "books.add.v1", title: "Add to books", sideEffect: "local", handler: "worker" },
    { id: "books.burn.v1", title: "Burn all books", sideEffect: "destructive", handler: "worker" },
  ],
  launcher: { commands: [
    { id: "find", title: "Search my shelf", mode: "screen", action: "books.find.v1" },
    { id: "burn", title: "Clear my shelf", mode: "run", action: "books.burn.v1" },
  ] },
};
const ACTIONS = M.actions.map((a) => ({ ...a, appId: M.id, appName: M.name, input: { type: "object", properties: {} } }));
let answer: (input: any) => unknown;
const calls: { action: string; input: any }[] = [];
let stored: Record<string, unknown> = {};
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: {
    ...m.api, actions: async () => ACTIONS, iconUrl: () => "",
    coreSettings: async () => stored,
    saveCoreSettings: async (s: Record<string, unknown>) => { stored = { ...stored, ...s }; },
    invoke: async (r: { action: string; input: unknown }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: r.action === "books.find.v1" ? await answer(r.input) : {} }; },
  } };
});

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const active = () => document.activeElement as HTMLInputElement;
const shown = () => [...root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
const titles = () => [...shown()!.querySelectorAll('[role="option"] .a')].map((e) => e.textContent);
const sel = () => shown()!.querySelector('[role="option"][aria-selected="true"] .a')?.textContent;
async function type(text: string, el = active()) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function key(k: string, o: KeyboardEventInit = {}) { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); }
const install = (firstParty?: boolean) => { apps.value = [{ id: M.id, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, firstParty, manifest: M }] as never; };
const openShelf = async () => { await type("search my shelf"); await key("Enter"); await flush(); };
const custom = async (s: object) => { stored = { launcher: { ...NO_LAUNCHER_SETTINGS, ...s } }; await act(async () => { await loadLauncherSettings(); }); };

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); calls.length = 0; opened.length = 0; stored = {}; toasts.value = [];
  launcherSettings.value = NO_LAUNCHER_SETTINGS;
  paletteSession.value = { shown: false, locked: false, seq: 0 };
  install();
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root)); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; vi.unstubAllGlobals(); });

describe("an address in an app's screen", () => {
  const URL_ = "https://shop.example/buy?note=my%20own%20words";
  beforeEach(() => { answer = () => ({ screen: "list", items: [{ id: "1", title: "Dune", actions: [{ do: "link", title: "See it", url: URL_ }] }] }); });

  it("is shown whole, and opens only on a yes", async () => {
    await openShelf(); await key("Enter");
    expect(opened).toEqual([]);
    expect(shown()!.dataset.place).toBe("ask");
    expect(shown()!.querySelector(".lp-ask")!.textContent).toBe(`Books wants to open ${URL_}`);
    await act(async () => { shown()!.querySelector<HTMLElement>(".lp-yes")!.click(); });
    expect(opened).toEqual([URL_]);
    expect(paletteOpen.value).toBe(false);
  });

  it("does not open on Back", async () => {
    await openShelf(); await key("Enter");
    await act(async () => { shown()!.querySelector<HTMLElement>(".lp-back")!.click(); });
    expect(opened).toEqual([]);
    expect(shown()!.dataset.place).toBe("screen");
  });

  it("spells out what cannot be seen in it", async () => {
    answer = () => ({ screen: "list", items: [{ id: "1", title: "Dune", actions: [{ do: "link", title: "See it", url: "https://a.example/\u202egpj" }] }] });
    await openShelf(); await key("Enter");
    expect(shown()!.querySelector(".lp-ask")!.textContent).toBe("Books wants to open https://a.example/⟨U+202E⟩gpj");
  });

  it("to a shared item is said as the item it opens, and an app that came with Mini opens it at once", async () => {
    const item = "mini://open?app=dev.t.books&item=task%3A1&ws=w1";
    answer = () => ({ screen: "list", items: [{ id: "1", title: "Dune", actions: [{ do: "link", title: "Open the item", url: item }] }] });
    await openShelf();
    expect(shown()!.querySelector(".pal-foot-main")!.textContent).toMatch(/Open the item(?! ·)/);
    await key("Enter");
    expect(shown()!.querySelector(".lp-ask")!.textContent).toBe("Books wants to open a task in Books");
    await act(async () => { shown()!.querySelector<HTMLElement>(".lp-back")!.click(); });
    expect(opened).toEqual([]);
    install(true); await flush(); await key("Enter");
    expect(opened).toEqual([item]);
  });

  it("of an app that came with Mini opens at once, with its site beside the action", async () => {
    install(true); await flush();
    await openShelf();
    expect(shown()!.querySelector(".pal-foot-main")!.textContent).toContain("See it · shop.example");
    await key("Enter");
    expect(opened).toEqual([URL_]);
  });
});

describe("a list asked for again", () => {
  const page = (from: number, next?: string) => ({ screen: "list", ...(next ? { next } : {}), items: Array.from({ length: 3 }, (_, i) => ({ id: String(from + i), title: `Book ${from + i}`,
    actions: [{ do: "run", title: "Add again", action: "books.add.v1", after: "refresh" }] })) });

  it("keeps the pages that were there, and the selected row", async () => {
    answer = (i) => (i.cursor === "p3" ? page(6, "p4") : i.cursor === "p2" ? page(3, "p3") : page(0, "p2"));
    await openShelf();
    for (let i = 0; i < 2; i++) await key("ArrowDown");
    expect(titles().length).toBeGreaterThanOrEqual(6);
    const before = titles();
    for (let i = 0; i < 2; i++) await key("ArrowDown");
    const now = titles();
    expect(sel()).toBe("Book 4");
    await key("Enter"); await flush(5);
    expect(titles()).toEqual(now);
    expect(sel()).toBe("Book 4");
    expect(before.length).toBeLessThanOrEqual(now.length);
  });

  it("shows what it got when a later page fails", async () => {
    let fail = false;
    answer = (i) => { if (i.cursor && fail) throw new Error("no"); return i.cursor === "p2" ? page(3) : page(0, "p2"); };
    await openShelf(); await key("ArrowDown");
    expect(titles()).toHaveLength(6);
    fail = true; await key("Enter"); await flush(5);
    expect(titles()).toEqual(["Book 0", "Book 1", "Book 2"]);
    expect(shown()!.querySelector(".lp-problem")).not.toBeNull();
  });
});

describe("words that cannot be seen", () => {
  it("in an agent's name are spelled out in the question about its command", async () => {
    await custom({ commands: [{ id: "tidy", title: "Tidy up", do: "link", url: "https://a.example/", madeBy: { kind: "agent", name: "Helper\u202e" } }] });
    await type("tidy up"); await key("Enter");
    expect(shown()!.querySelector(".lp-ask")!.textContent).toContain("An agent named “Helper⟨U+202E⟩” made this command.");
  });

  it("are left out of a row's title, and a row with nothing to read is not shown", async () => {
    answer = () => ({ screen: "list", items: [{ id: "1", title: "exe\u202egpj\u200b" }, { id: "2", title: "\u200b\u2060" }, { id: "3", title: "\u200d" }] });
    await openShelf();
    expect(titles()).toEqual(["exegpj"]);
  });
});

describe("an alias, whoever gave it", () => {
  it("only brings its row first: what deletes still asks", async () => {
    await custom({ aliases: { "launch:dev.t.books/burn": "x" } });
    await type("x"); await key("Enter");
    expect(shown()!.dataset.place).toBe("ask");
    expect(calls).toEqual([]);
  });
});

// @vitest-environment happy-dom
// The launcher's commands, screens, Actions menu and set-up, through the palette as a person uses it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, palettePress, paletteRow, paletteSeed, toasts } from "../../state/store";
import { protection } from "../../state/lock";
import { rowWantsKey, runBinding, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS, formatChord } from "../../state/shortcutsModel";
import { launcherSettings } from "../../state/launcherSettings";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { Palette } from "../Palette";

const M = {
  id: "dev.t.books", name: "Books", version: "1.0.0", views: [{ id: "main", title: "Books", slots: ["pane"] }], capabilities: [],
  actions: [
    { id: "books.find.v1", title: "Find books", sideEffect: "none", handler: "worker" },
    { id: "books.add.v1", title: "Add to books", sideEffect: "local", handler: "worker" },
    { id: "books.burn.v1", title: "Burn a book", sideEffect: "destructive", handler: "worker" },
  ],
  launcher: { commands: [
    { id: "find", title: "Search my shelf", mode: "screen", action: "books.find.v1" },
    { id: "add", title: "Shelve a book", mode: "run", action: "books.add.v1", arguments: [{ name: "title", title: "Title", required: true }] },
  ] },
};
const ACTIONS = M.actions.map((a) => ({ ...a, appId: M.id, appName: M.name, input: { type: "object", properties: a.id === "books.add.v1" ? { title: { type: "string" } } : { id: { type: "string" } }, required: a.id === "books.add.v1" ? ["title"] : [] } }));
let answer: (input: any) => unknown;
const calls: { action: string; input: any }[] = [];
const saved: Record<string, unknown>[] = [];
let stored: Record<string, unknown> = {};
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: {
    ...m.api, actions: async () => ACTIONS, iconUrl: () => "",
    coreSettings: async () => stored,
    saveCoreSettings: async (s: Record<string, unknown>) => { saved.push(s); stored = { ...stored, ...s }; },
    invoke: async (r: { action: string; input: unknown }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: r.action === "books.find.v1" ? answer(r.input) : {} }; },
  } };
});

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const active = () => document.activeElement as HTMLInputElement;
const shown = () => [...root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
const main = () => root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]')!;
const options = (el: Element = root) => [...el.querySelectorAll<HTMLElement>('[role="option"]')];
const titles = (el?: Element) => options(el).map((o) => (o.querySelector(".a, .t") as HTMLElement).textContent);
async function type(text: string, el = active()) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function key(k: string, o: KeyboardEventInit = {}) { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); }
const modK = () => key("k", { ctrlKey: true });
const books = (n = 3) => ({ screen: "list", placeholder: "Find a book", items: Array.from({ length: n }, (_, i) => ({
  id: String(i), title: `Book ${i}`, actions: [
    { do: "copy", title: "Copy title", text: `Book ${i}` },
    { do: "run", title: "Add again", action: "books.add.v1", input: { title: `Book ${i}` }, after: "refresh", key: "Mod+Shift+A" },
    { do: "run", title: "Burn it", action: "books.burn.v1", input: { id: String(i) }, tone: "danger", after: "refresh" },
    { do: "run", title: "Reach out", action: "notes.delete.v1" },
  ],
})) });

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); calls.length = 0; saved.length = 0; stored = {}; toasts.value = [];
  launcherSettings.value = NO_LAUNCHER_SETTINGS;
  answer = () => books();
  apps.value = [{ id: M.id, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, manifest: M }] as never;
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root)); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; vi.unstubAllGlobals(); });
const openShelf = async () => { await type("search my shelf"); await key("Enter"); await flush(); };

describe("an app's command", () => {
  it("is a row, and its screen's bare action is not", async () => {
    await type("shelf");
    expect(titles()[0]).toBe("Search my shelf");
    await type("find books");
    expect(titles()).not.toContain("Find books");
  });

  it("asks for its argument beside its name, says what is missing, and runs with it", async () => {
    await type("shelve"); await key("Enter");
    expect(shown()!.dataset.place).toBe("form");
    expect(active().placeholder).toBe("Title");
    await key("Enter");
    expect(shown()!.querySelector('[role="alert"]')!.textContent).toBe("Title: required");
    expect(calls).toEqual([]);
    await type("Dune"); await key("Enter");
    expect(calls).toEqual([{ action: "books.add.v1", input: { title: "Dune" } }]);
    expect(paletteOpen.value).toBe(false);
  });

  it("goes back with Escape or Backspace, with what was typed still there", async () => {
    await type("shelve"); await key("Enter"); await key("Escape");
    expect(shown()).toBeNull();
    expect(main().value).toBe("shelve");
    expect(active()).toBe(main());
    await key("Enter"); await key("Backspace");
    expect(shown()).toBeNull();
    expect(paletteOpen.value).toBe(true);
  });
});

describe("⌘K in a form", () => {
  it("does nothing, and keeps what was typed", async () => {
    await type("shelve"); await key("Enter"); await type("Dune"); await modK();
    expect(paletteOpen.value).toBe(true);
    expect(root.querySelector(".lp-actions")).toBeNull();
    expect(active().value).toBe("Dune");
  });
});

describe("an app's screen", () => {
  it("tells a screen reader how many there are", async () => {
    await openShelf();
    const said = () => shown()!.querySelector('.sr-only[role="status"]')!.textContent;
    expect(said()).toBe("3 results");
    await type("book 2");
    expect(said()).toBe("1 result");
  });

  it("lists what the app answered; Mini filters it", async () => {
    await openShelf();
    expect(active().placeholder).toBe("Find a book");
    expect(titles(shown()!)).toEqual(["Book 0", "Book 1", "Book 2"]);
    await type("book 2");
    expect(titles(shown()!)).toEqual(["Book 2"]);
    await type("zzz");
    expect(shown()!.textContent).toContain("Nothing matches");
    expect(calls).toHaveLength(1);
  });

  it("asks the app again when it does the search, once, after the typing", async () => {
    answer = (i) => ({ screen: "list", search: "app", items: [{ id: "q", title: `For ${i.query ?? "all"}` }] });
    await openShelf();
    await type("d"); await type("du"); await type("dune");
    expect(titles(shown()!)).toEqual(["For all"]);
    await flush(200);
    expect(titles(shown()!)).toEqual(["For dune"]);
    expect(calls.map((c) => c.input)).toEqual([{}, { query: "dune" }]);
  });

  it("gets the next page at the end of the list, and shows a row once", async () => {
    answer = (i) => (i.cursor ? { screen: "list", items: [{ id: "0", title: "Book 0" }, { id: "9", title: "Book 9" }] } : { ...books(3), next: "p2" });
    await openShelf(); await key("ArrowDown"); await flush();
    expect(titles(shown()!)).toEqual(["Book 0", "Book 1", "Book 2", "Book 9"]);
    expect(calls[1].input).toEqual({ cursor: "p2" });
  });

  it("runs a row's action by its key, stays, and asks for the screen again", async () => {
    await openShelf(); await key("ArrowDown"); await key("A", { ctrlKey: true, shiftKey: true }); await flush();
    expect(calls.map((c) => c.action)).toEqual(["books.find.v1", "books.add.v1", "books.find.v1"]);
    expect(calls[1].input).toEqual({ title: "Book 1" });
    expect(paletteOpen.value).toBe(true);
  });

  it("asks before something that deletes, with the keyboard on Back", async () => {
    await openShelf(); await modK(); await type("burn"); await key("Enter"); await flush();
    expect(shown()!.dataset.place).toBe("ask");
    expect(active().textContent).toBe("Back");
    expect(calls).toHaveLength(1);
    await act(async () => { shown()!.querySelector<HTMLElement>(".lp-yes")!.click(); }); await flush();
    expect(calls.map((c) => c.action)).toEqual(["books.find.v1", "books.burn.v1", "books.find.v1"]);
    expect(shown()!.dataset.place).toBe("screen");
  });

  it("never runs another app's action", async () => {
    await openShelf(); await modK(); await type("reach"); await key("Enter"); await flush();
    expect(calls).toHaveLength(1);
    expect(shown()!.querySelector('[role="alert"]')!.textContent).toContain("is not something this app may do");
  });

  it("draws text as text", async () => {
    answer = () => ({ screen: "detail", heading: "<b>Hi</b>", text: "<img src=x onerror=alert(1)>", facts: [{ label: "Pages", value: "3" }] });
    await openShelf();
    expect(shown()!.querySelector("img[onerror], b")).toBeNull();
    expect(shown()!.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("says so when the answer is no screen, and tries again", async () => {
    answer = () => ({ hello: 1 });
    await openShelf();
    expect(shown()!.querySelector('[role="alert"]')!.textContent).toContain("Search my shelf: Its answer could not be shown");
    answer = () => books(1);
    await act(async () => { shown()!.querySelector<HTMLElement>(".lp-problem button")!.click(); }); await flush();
    expect(titles(shown()!)).toEqual(["Book 0"]);
    expect(shown()!.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("the Actions menu", () => {
  it("opens on ⌘K for the selected row, finds an action, and Escape closes it alone", async () => {
    await type("shelf"); await modK();
    const menu = root.querySelector<HTMLElement>(".lp-actions")!;
    expect(menu.getAttribute("aria-label")).toBe("Actions for Search my shelf");
    expect(titles(menu)).toContain("Give it your own word…");
    await type("hide");
    expect(titles(menu)).toEqual(["Hide from the command bar"]);
    await type("zzzz"); // a search that finds nothing is read out, not only shown
    await vi.waitFor(() => expect(menu.querySelector('[role="status"]')?.textContent).toBe("No action matches."), 2000);
    await key("Escape");
    expect(root.querySelector(".lp-actions")).toBeNull();
    expect(paletteOpen.value).toBe(true);
    expect(active()).toBe(main());
  });

  it("gives a row an alias that then beats every other match", async () => {
    await type("search my shelf"); await modK(); await type("alias"); await key("Enter");
    await type("Bk"); await key("Enter"); await flush();
    expect(saved.at(-1)).toMatchObject({ launcher: { aliases: { "launch:dev.t.books/find": "bk" } } });
    expect(shown()).toBeNull();
    await type("bk");
    expect(titles()[0]).toBe("Search my shelf");
    expect(options()[0].querySelector(".lp-alias")!.textContent).toBe("bk");
  });

  it("says why an alias cannot be used, and keeps the form", async () => {
    await type("search my shelf"); await modK(); await type("alias"); await key("Enter");
    await type("two words"); await key("Enter"); await flush();
    expect(shown()!.querySelector('[role="alert"]')!.textContent).toMatch(/one word/i);
    const said = shown()!.querySelector("[data-field] input")!.getAttribute("aria-describedby");
    expect(document.getElementById(said ?? "")?.textContent).toMatch(/one word/i); // the field says it too, when it is come back to
    expect(saved).toEqual([]);
  });

  it("hides a row, with Undo", async () => {
    await type("search my shelf"); await modK(); await type("hide"); await key("Enter"); await flush();
    await type("search my shelf", main());
    expect(titles()).not.toContain("Search my shelf");
    await act(async () => { toasts.value.at(-1)!.onAction!(); }); await flush();
    expect(titles()).toContain("Search my shelf");
  });
});

describe("the person's own commands", () => {
  it("are made on a page of their own, which the launcher opens", async () => {
    await type("new command"); await key("Enter");
    expect(paletteOpen.value).toBe(false);
    expect(layout.value.items.at(-1)).toMatchObject({ appId: "core", viewId: "commands", params: { sub: "new" } });
  });

  it("take what follows their name, and ask for what is still needed", async () => {
    const asks = [{ key: "title", title: "Which book" }, { key: "day", title: "Day", kind: "day" }];
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, aliases: { "own:shelf": "sb" }, commands: [{ id: "shelf", title: "Shelve one", asks, do: "run", action: "books.add.v1", input: { title: "{title} on {day}" } }] } };
    const { loadLauncherSettings } = await import("../../state/launcherSettings");
    await act(async () => { await loadLauncherSettings(); });
    await type("sb Dune 2027-01-02"); await key("Enter"); await flush();
    expect(calls).toEqual([{ action: "books.add.v1", input: { title: "Dune on 2027-01-02" } }]);
    await act(async () => { paletteOpen.value = true; }); await flush();
    await type("shelve one Emma"); await key("Enter"); await flush();
    expect(calls).toHaveLength(1);
    expect(shown()!.dataset.place).toBe("form");
    expect([...shown()!.querySelectorAll<HTMLInputElement>("input")].map((e) => e.value)).toEqual(["Emma", ""]);
  });

  it("made by the agent: the first press says what it does and runs nothing until the person agrees", async () => {
    stored = { launcher: { ...NO_LAUNCHER_SETTINGS, commands: [{ id: "tidy", title: "Tidy my shelf", do: "run", action: "books.add.v1", input: { title: "Dune" }, madeBy: { kind: "agent", name: "Agent" } }] } };
    const { loadLauncherSettings } = await import("../../state/launcherSettings");
    await act(async () => { await loadLauncherSettings(); });
    await type("tidy my shelf"); await key("Enter");
    expect(shown()!.dataset.place).toBe("ask");
    expect(shown()!.textContent).toContain('An agent named “Agent” made this command. It runs “Add to books” in Books with {"title":"Dune"}.');
    expect(calls).toEqual([]);
    await act(async () => { shown()!.querySelector<HTMLElement>(".lp-yes")!.click(); }); await flush(); await flush();
    expect(calls).toEqual([{ action: "books.add.v1", input: { title: "Dune" } }]);
    expect((saved.at(-1) as any).launcher.commands[0]).not.toHaveProperty("madeBy");
  });
});

describe("shown by an app or the agent", () => {
  it("opens at the row it names and runs nothing", async () => {
    await act(async () => { paletteRow.value = "launch:dev.t.books/find"; }); await flush();
    expect(titles()[0]).toBe("Search my shelf");
    expect(options()[0].getAttribute("aria-selected")).toBe("true");
    expect(calls).toEqual([]);
  });
});

describe("a key bound to a row", () => {
  const press = async (row: string) => { await act(async () => { runBinding(`row:${row}`); }); await flush(); await flush(); };
  afterEach(() => { protection.value = null; rowWantsKey.value = null; shortcutPrefs.value = EMPTY_PREFS; });

  it("opens the launcher and shows the boxes of a command that takes something", async () => {
    await act(async () => { paletteOpen.value = false; render(null, root); });
    runBinding("row:launch:dev.t.books/add");
    expect(paletteOpen.value).toBe(true);
    act(() => render(h(Palette, {}), root)); await flush(); await flush();
    expect(shown()!.dataset.place).toBe("form");
    expect(active().placeholder).toBe("Title");
    expect(palettePress.value).toBeNull();
    expect(calls).toEqual([]);
  });

  it("opens a screen, a hidden row's too, whatever the launcher was showing, and once", async () => {
    await act(async () => { launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, hidden: ["launch:dev.t.books/find"] }; });
    await type("shelve"); await key("Enter");
    await press("launch:dev.t.books/find");
    expect(shown()!.dataset.place).toBe("screen");
    expect(calls).toEqual([{ action: "books.find.v1", input: {} }]);
    await key("Escape"); await flush();
    expect(shown()).toBeNull();
    expect(calls).toHaveLength(1);
    await press("launch:dev.t.books/find");
    expect(calls).toHaveLength(2);
  });

  it("still asks before a row that deletes", async () => {
    await press("action:books.burn.v1");
    expect(calls).toEqual([]);
    expect(paletteOpen.value).toBe(true);
    expect(document.activeElement!.textContent).toBe("Back");
    const go = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Run Burn a book")!;
    await act(async () => { go.click(); }); await flush();
    expect(calls.map((c) => c.action)).toEqual(["books.burn.v1"]);
  });

  it("asks for a command somebody else made, as its row does", async () => {
    await act(async () => { launcherSettings.value = { ...NO_LAUNCHER_SETTINGS, commands: [{ id: "tidy", title: "Tidy", do: "run", action: "books.burn.v1", madeBy: { kind: "agent", name: "Agent" } }] }; });
    await press("own:tidy");
    expect(shown()!.dataset.place).toBe("ask");
    expect(calls).toEqual([]);
  });

  it("runs nothing while Mini is locked", async () => {
    await act(async () => { paletteOpen.value = false; });
    protection.value = { state: "locked" } as never;
    runBinding("row:launch:dev.t.books/find");
    expect([paletteOpen.value, palettePress.value]).toEqual([false, null]);
    // Locked between the key and the launcher coming up.
    await act(async () => { paletteOpen.value = true; palettePress.value = "launch:dev.t.books/find"; }); await flush(); await flush();
    expect(palettePress.value).toBeNull();
    expect(shown()).toBeNull();
    expect(calls).toEqual([]);
  });

  it("says so when the row is not there, and runs nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => { runBinding("row:launch:dev.t.gone/x"); });
      await act(async () => { vi.advanceTimersByTime(3100); });
    } finally { vi.useRealTimers(); }
    expect(toasts.value.at(-1)!.text).toBe("That row is not in the command bar right now.");
    expect([palettePress.value, paletteOpen.value, calls.length]).toEqual([null, true, 0]);
  });

  it("is shown on the row, and is set from its Actions menu", async () => {
    await act(async () => { shortcutPrefs.value = { overrides: { "row:launch:dev.t.books/add": { key: "Mod+Shift+J" } }, capsHyper: false }; });
    await type("shel"); await key("ArrowDown");
    const row = options().find((o) => o.textContent.includes("Shelve a book") && o.getAttribute("aria-selected") !== "true") ?? options()[0];
    await act(async () => { options().find((o) => o !== row)!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    expect(options().find((o) => o.textContent.includes("Shelve a book"))!.textContent).toContain(formatChord("Mod+Shift+J", shortcutOs));
    await type("search my shelf", main()); main().focus(); await modK(); await type("keyboard"); await key("Enter"); await flush();
    expect(rowWantsKey.value).toBe("launch:dev.t.books/find");
    expect(paletteOpen.value).toBe(false);
  });
});

// @vitest-environment happy-dom
// What an app's screen may add to its rows (CONTRACT § 5 "Launcher screens"): formatted text, pictures, a filter, staying
// current and a full empty state, through the palette as a person uses it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { apps, paletteOpen, paletteSeed, toasts } from "../../state/store";
import { launcherSettings } from "../../state/launcherSettings";
import { paletteSession } from "../../state/desktopBridge";
import { protection } from "../../state/lock";
import { must } from "../../testSupport";
import { Palette } from "../Palette";

const M = {
  id: "dev.t.books", name: "Books", version: "1.0.0", views: [{ id: "main", title: "Books", slots: ["pane"] }], capabilities: [],
  actions: [
    { id: "books.find.v1", title: "Find books", sideEffect: "none", handler: "worker" },
    { id: "books.add.v1", title: "Add to books", sideEffect: "local", handler: "worker" },
  ],
  launcher: { commands: [{ id: "find", title: "Search my shelf", mode: "screen", action: "books.find.v1" }] },
};
type Input = { query?: string; filter?: string; cursor?: string };
const ACTIONS = M.actions.map((a) => ({ ...a, appId: M.id, appName: M.name, input: { type: "object", properties: a.id === "books.add.v1" ? { title: { type: "string" } } : {}, required: a.id === "books.add.v1" ? ["title"] : [] } }));
let answer: (input: Input) => unknown;
const calls: { action: string; input: Input }[] = [];
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: {
    ...m.api, actions: async () => ACTIONS, iconUrl: () => "", coreSettings: async () => ({}), saveCoreSettings: async () => {},
    invoke: async (r: { action: string; input: Input }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: r.action === "books.find.v1" ? await answer(r.input) : {} }; },
  } };
});

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const active = () => document.activeElement as HTMLInputElement;
const place = () => must([...root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden), "a place");
const one = (selector: string) => must(place().querySelector<HTMLElement>(selector), selector);
const rows = () => [...place().querySelectorAll<HTMLElement>('.pal-list [role="option"]')];
const titles = () => rows().map((o) => o.querySelector(".a")?.textContent);
const on = () => place().querySelector('.pal-list [aria-selected="true"] .a')?.textContent;
async function type(text: string, el = active()) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function key(k: string, o: KeyboardEventInit = {}) {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  await act(async () => { active().dispatchEvent(e); }); await flush();
  return e;
}
const modP = () => key("p", { ctrlKey: true });
const PIC = (() => { const b = Buffer.alloc(40); b.write("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1"); b.writeUInt32BE(8, 16); b.writeUInt32BE(8, 20); return `data:image/png;base64,${b.toString("base64")}`; })();
const row = (id: string, more: object = {}) => ({ id, title: `Book ${id}`, ...more });
const asked = () => calls.filter((c) => c.action === "books.find.v1").map((c) => c.input);

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); calls.length = 0; toasts.value = [];
  launcherSettings.value = NO_LAUNCHER_SETTINGS;
  apps.value = [{ id: M.id, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, manifest: M }] as never;
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root)); await flush();
});
afterEach(() => { vi.useRealTimers(); act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; protection.value = null; paletteSession.value = { shown: true, locked: false, seq: 0 }; vi.unstubAllGlobals(); });
const openShelf = async () => { await type("search my shelf"); await key("Enter"); await flush(); };

describe("formatted text", () => {
  const markdown = "# Dune\n\nBy **Frank**, see [the page](https://x.test/dune) <img src=x onerror=alert(1)>\n\n- [x] read\n- lend\n\n> Sand\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n![cover](https://x.test/c.png)";
  it("is drawn beside the selected row, as words with nothing to press or fetch", async () => {
    answer = () => ({ screen: "list", items: [row("1", { detail: { text: "Plain *as is*", markdown } })] });
    await openShelf();
    const d = one(".pal-detail");
    expect([...d.querySelectorAll("h3, strong, li, blockquote, th, td")].map((e) => e.textContent)).toEqual(["Dune", "Frank", "Done: read", "•lend", "Sand", "A", "B", "1", "2"]);
    expect(d.querySelector(".lp-text")?.textContent).toBe("Plain *as is*");
    expect(d.textContent).toContain("see the page (https://x.test/dune) <img src=x onerror=alert(1)>");
    expect(d.textContent).toContain("Picture: cover");
    expect(d.querySelector("a, img, button")).toBeNull();
  });

  it("spells out a hidden character in an address", async () => {
    answer = () => ({ screen: "detail", heading: "One", markdown: "[Go](https://x.test/\u202egnp.exe)" });
    await openShelf();
    expect(one(".lp-md").textContent).toBe("Go (https://x.test/⟨U+202E⟩gnp.exe)");
  });

  it("scrolls from the field: with the arrows on a detail, with Alt and Page beside a list", async () => {
    answer = () => ({ screen: "detail", markdown });
    await openShelf();
    await key("ArrowDown");
    expect(one(".lp-detail").scrollTop).toBe(40);
    await key("Escape");
    answer = () => ({ screen: "list", items: [row("1", { detail: { markdown } }), row("2")] });
    await openShelf();
    expect((await key("PageDown", { altKey: true })).defaultPrevented).toBe(true);
    expect(one(".lp-detail").scrollTop).toBe(40);
    expect(on()).toBe("Book 1");
  });
});

describe("pictures", () => {
  it("stand in for a row's icon and lead its detail; one that cannot be drawn leaves the icon", async () => {
    answer = () => ({ screen: "list", items: [row("1", { image: PIC, icon: "book", detail: { image: PIC, alt: "A red cover" } }), row("2", { image: "https://x.test/a.png" })] });
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    await openShelf();
    expect(warned).toHaveBeenCalledWith(expect.stringContaining("items[1].image must be"));
    expect([...place().querySelectorAll("img")].filter((i) => i.getAttribute("src")).map((i) => [i.getAttribute("src"), i.alt])).toEqual([[PIC, ""], [PIC, "A red cover"]]);
    await act(async () => { rows()[0]?.querySelector("img")?.dispatchEvent(new Event("error")); one(".lp-picture").dispatchEvent(new Event("error")); });
    expect(place().querySelector(".lp-thumb, .lp-picture")).toBeNull();
    expect(rows()[0]?.querySelector("svg")).not.toBeNull();
    warned.mockRestore();
  });
});

describe("a filter", () => {
  const FILTER = { title: "Shelf", options: [{ value: "all", title: "All shelves" }, { value: "read", title: "Read" }, { value: "lent", title: "Lent out" }], value: "all" };
  const button = () => one(".lp-filter") as HTMLButtonElement;
  const menu = () => root.querySelector<HTMLElement>(".lp-actions");
  const choices = () => [...(menu()?.querySelectorAll('[role="option"] .t') ?? [])].map((e) => e.textContent);
  beforeEach(() => { answer = (i) => ({ screen: "list", search: "app", filter: { ...FILTER, value: i.filter ?? "all" }, items: [row(`${i.filter ?? "all"}/${i.query ?? ""}/1`), row(`${i.filter ?? "all"}/${i.query ?? ""}/2`)] }); });

  it("opens with ⌘P, says what is in use, and asks the app again with the choice", async () => {
    await openShelf();
    expect(button().getAttribute("aria-label")).toBe("Shelf: All shelves");
    await modP();
    expect(menu()?.getAttribute("aria-label")).toBe("Shelf");
    expect(choices()).toEqual(["All shelves, in use now", "Read", "Lent out"]);
    await key("ArrowDown"); await key("Enter"); await flush(5);
    expect(asked()).toEqual([{}, { filter: "read" }]);
    expect(button().getAttribute("aria-label")).toBe("Shelf: Read");
    expect(titles()).toEqual(["Book read//1", "Book read//2"]);
    expect(menu()).toBeNull();
    expect(active().getAttribute("role")).toBe("combobox");
  });

  it("Escape closes only its menu, and the choice in use asks nothing", async () => {
    await openShelf(); await modP(); await key("Escape");
    expect(menu()).toBeNull();
    expect(place().dataset.place).toBe("screen");
    await act(async () => { button().click(); }); await key("Enter"); await flush(5);
    expect(asked()).toEqual([{}]);
  });

  it("stays while typing, for the next page and after an action", async () => {
    answer = (i) => ({ screen: "list", search: "app", ...(i.cursor ? {} : { filter: FILTER, next: "p2" }), items: [row(`${i.query ?? ""}${i.cursor ?? ""}.`, { actions: [{ do: "run", title: "Add", action: "books.add.v1", input: { title: "x" }, after: "refresh" }] })] });
    await openShelf(); await modP(); await type("lent"); await key("Enter"); await flush(5);
    await type("du"); await flush(200);
    await key("ArrowDown"); await flush();
    expect(asked()).toEqual([{}, { filter: "lent" }, { query: "du", filter: "lent" }, { query: "du", filter: "lent", cursor: "p2" }]);
    // The next page only adds rows: the filter and who searches stay.
    expect(button().getAttribute("aria-label")).toBe("Shelf: Lent out");
    await key("Enter"); await flush();
    expect(asked().slice(4)).toEqual([{ query: "du", filter: "lent" }, { query: "du", filter: "lent", cursor: "p2" }]);
  });

  it("can still be changed when the answer has none, and is given up when the app no longer offers it", async () => {
    answer = (i) => ({ screen: "list", items: i.filter ? [] : [row("1")], ...(i.filter ? {} : { filter: FILTER }) });
    await openShelf(); await modP(); await type("read"); await key("Enter"); await flush(5);
    expect(place().textContent).toContain("Nothing here yet.");
    expect(button().getAttribute("aria-label")).toBe("Shelf: Read");
    answer = () => ({ screen: "list", items: [row("1")], filter: { title: "Shelf", options: [{ value: "all", title: "All shelves" }], value: "all" } });
    await modP(); await type("lent"); await key("Enter"); await flush(5);
    expect(button().getAttribute("aria-label")).toBe("Shelf: All shelves");
    expect(asked()).toEqual([{}, { filter: "read" }, { filter: "lent" }]);
  });

  it("does nothing on Return until the choice is answered, and tries the choice again after a failure", async () => {
    await openShelf();
    answer = () => { throw new Error("no"); };
    await modP(); await type("read"); await key("Enter"); await flush(5);
    await key("Enter");
    expect(paletteOpen.value).toBe(true);
    answer = () => ({ screen: "list", filter: FILTER, items: [row("9")] });
    await act(async () => { one(".lp-problem button").click(); }); await flush();
    expect(asked()).toEqual([{}, { filter: "read" }, { filter: "read" }]);
    expect(titles()).toEqual(["Book 9"]);
  });

  it("is not there without one, and ⌘P never prints", async () => {
    answer = () => ({ screen: "list", items: [row("1")] });
    await openShelf();
    expect(place().querySelector(".lp-filter")).toBeNull();
    expect((await modP()).defaultPrevented).toBe(true);
    expect(menu()).toBeNull();
  });
});

describe("a screen that stays current", () => {
  const wait = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const press = async (k: string) => { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await wait(0); await wait(0); };
  /** The wait starts with the answer, so the screen is opened with the clock already ours. */
  const open = async () => { vi.useFakeTimers(); await type("search my shelf"); await press("Enter"); };
  let late: string[] = [];
  beforeEach(() => { late = ["1", "2", "3"]; answer = (i) => ({ screen: "list", refreshEvery: 5, ...(i.cursor ? {} : { next: "p2" }), items: i.cursor ? [row("9")] : late.map((id) => row(id, { actions: [{ do: "run", title: "Add", action: "books.add.v1", input: { title: id }, after: "stay" }, { do: "form", title: "Shelve another", action: "books.add.v1" }] })) }); });

  it("is asked again quietly, with its pages, and keeps the row that is selected", async () => {
    await open(); await press("ArrowDown");
    expect([titles(), on()]).toEqual([["Book 1", "Book 2", "Book 3", "Book 9"], "Book 2"]);
    late = ["0", "3", "2"];
    await wait(4_900);
    expect(asked()).toHaveLength(2);
    await wait(200);
    expect(asked().slice(2)).toEqual([{}, { cursor: "p2" }]);
    expect([titles(), on()]).toEqual([["Book 0", "Book 3", "Book 2", "Book 9"], "Book 2"]);
    expect(place().querySelector(".pal-reel-spin")).toBeNull();
  });

  it("keeps what is shown when that fails, says nothing, and goes on asking", async () => {
    await open();
    const good = answer;
    answer = () => { throw new Error("no"); };
    await wait(5_100);
    expect(asked()).toHaveLength(2);
    expect(titles()).toEqual(["Book 1", "Book 2", "Book 3"]);
    expect(place().querySelector('[role="alert"]')).toBeNull();
    answer = good; late = ["7"];
    await wait(5_100);
    expect(titles()).toEqual(["Book 7"]);
  });

  it("does not run what slid under Return just then", async () => {
    await open();
    late = ["8"];
    await wait(5_010);
    expect(on()).toBe("Book 8");
    await press("Enter");
    expect(calls.some((c) => c.action === "books.add.v1")).toBe(false);
    await wait(500); await press("Enter");
    expect(calls.at(-1)).toEqual({ action: "books.add.v1", input: { title: "8" } });
  });

  it("rests while it is covered, hidden or locked, and catches up when it is seen again", async () => {
    await open();
    let vis: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis });
    const turn = async (v: DocumentVisibilityState) => { vis = v; document.dispatchEvent(new Event("visibilitychange")); await wait(10); };
    try {
      await turn("hidden"); await wait(20_000);
      expect(asked()).toHaveLength(1);
      await turn("visible");
      expect(asked()).toHaveLength(2);
    } finally { delete (document as { visibilityState?: unknown }).visibilityState; }
    await act(async () => { paletteSession.value = { shown: false, locked: false, seq: 0 }; }); await wait(20_000);
    expect(asked()).toHaveLength(2);
    await act(async () => { paletteSession.value = { shown: true, locked: false, seq: 0 }; protection.value = { state: "locked" } as never; }); await wait(20_000);
    expect(asked()).toHaveLength(2);
    await act(async () => { protection.value = null; }); await wait(10);
    expect(asked()).toHaveLength(3);
    // Under a step it waits; back on top it is due at once.
    await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true })); }); await wait(0);
    await type("Shelve"); await press("Enter"); await wait(20_000);
    expect(place().dataset.place).toBe("form");
    expect(asked()).toHaveLength(3);
    await press("Escape"); await wait(10);
    expect(asked()).toHaveLength(4);
    await press("Escape"); await wait(20_000);
    expect(root.querySelector('[data-place="screen"]')).toBeNull();
    expect(asked()).toHaveLength(4);
  });

  it("is asked once when the screen does not say how often", async () => {
    answer = () => ({ screen: "detail", heading: "One" });
    await open(); await wait(400_000);
    expect(asked()).toHaveLength(1);
  });
});

describe("nothing to show", () => {
  it("has an icon and one thing to do, which Return does too", async () => {
    answer = () => ({ screen: "list", items: [], empty: { title: "No books yet", text: "Your shelf is empty.", icon: "book", action: { do: "form", title: "Add your first book", action: "books.add.v1" } } });
    await openShelf();
    const said = one(".lp-empty");
    expect([said.querySelector("b")?.textContent, said.querySelector("button")?.textContent, !!said.querySelector("svg")]).toEqual(["No books yet", "Add your first book", true]);
    expect(one(".pal-foot-main").textContent).toContain("Add your first book");
    await key("Enter");
    expect(place().dataset.place).toBe("form");
    await key("Escape");
    await act(async () => { (one(".lp-empty button") as HTMLButtonElement).click(); }); await flush();
    expect(place().dataset.place).toBe("form");
  });

  it("offers only the app's own actions there", async () => {
    answer = () => ({ screen: "list", items: [], empty: { title: "None", action: { do: "run", title: "Reach out", action: "notes.delete.v1" } } });
    await openShelf(); await key("Enter");
    expect(asked()).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(one('[role="alert"]').textContent).toContain("is not something this app may do");
  });

  it("is not said when it is only the words typed that match no row", async () => {
    answer = () => ({ screen: "list", items: [row("1")], empty: { title: "No books yet", action: { do: "form", title: "Add your first book", action: "books.add.v1" } } });
    await openShelf(); await type("zzz");
    expect(one(".pal-empty").textContent).toBe("Nothing matches “zzz”.");
    await key("Enter");
    expect(place().dataset.place).toBe("screen");
  });

  it("shows rows to come until the first answer, and none after it", async () => {
    let done: (v: unknown) => void = () => {};
    answer = () => new Promise((r) => { done = r; });
    await openShelf();
    expect(one(".lp-wait").getAttribute("aria-hidden")).toBe("true");
    expect(place().textContent).not.toContain("Nothing here yet");
    await act(async () => { done({ screen: "list", items: [] }); }); await flush();
    expect(place().querySelector(".lp-wait")).toBeNull();
    expect(place().textContent).toContain("Nothing here yet.");
  });
});

describe("the styles they stand on", () => {
  it("hide a slow start only for a moment, also where motion is off", () => {
    const css = readFileSync(`${process.cwd()}/src/frame/picker/picker.css`, "utf8");
    expect(css).toMatch(/\.lp-wait \{ animation: lp-late var\(--dur-enter\) step-end; \}/);
  });
});

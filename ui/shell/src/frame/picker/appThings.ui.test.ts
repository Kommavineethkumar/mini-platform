// @vitest-environment happy-dom
// What an app finds among its own things in the launcher's list, who is asked while the person types, and rows that take what
// was typed, through the palette as a person uses it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, paletteOpen, paletteScoped, paletteSeed, toasts } from "../../state/store";
import { protection } from "../../state/lock";
import { launcherChanges } from "../../state/launcherUndo";
import { launcherSettings, loadLauncherSettings } from "../../state/launcherSettings";
import { paletteSession } from "../../state/desktopBridge";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { Palette } from "../Palette";
import { fewChanges, thingRows } from "./appThings";

const ROW = "launch:dev.t.books/*";
const M = {
  id: "dev.t.books", name: "Books", version: "1.0.0", views: [{ id: "main", title: "Books", slots: ["pane"] }], capabilities: [],
  actions: [
    { id: "books.find.v1", title: "Find books", sideEffect: "none", handler: "worker" },
    { id: "books.add.v1", title: "Add to books", sideEffect: "local", handler: "worker" },
    { id: "books.burn.v1", title: "Burn a book", sideEffect: "destructive", handler: "worker" },
  ],
  launcher: { search: { action: "books.find.v1" }, commands: [
    { id: "add", title: "Shelve a book", mode: "run", action: "books.add.v1", arguments: [{ name: "title", title: "Title", required: true }], fallback: true },
    { id: "burn", title: "Torch it", mode: "run", action: "books.burn.v1", arguments: [{ name: "id", title: "Book", required: true }], fallback: true },
  ] },
};
const ACTIONS = M.actions.map((a) => ({ ...a, appId: M.id, appName: M.name, input: { type: "object", properties: { title: { type: "string" }, id: { type: "string" } } } }));
let answer: (input: any) => unknown;
const calls: { action: string; input: any }[] = [];
/** The questions that still hold a connection to Mini. */
const out = new Set<string>();
let stored: Record<string, unknown> = {}, cantSave = false;
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: {
    ...m.api, actions: async () => ACTIONS, iconUrl: () => "",
    coreSettings: async () => stored,
    saveCoreSettings: async (s: Record<string, unknown>) => { if (cantSave) throw new Error("The disk is full."); stored = { ...stored, ...s }; },
    invoke: async (r: { action: string; input: any }, init?: { signal: AbortSignal }) => { calls.push({ action: r.action, input: r.input }); if (r.input?.query) { out.add(r.input.query); init?.signal.addEventListener("abort", () => out.delete(r.input.query)); } return { status: "ok", invocation: "i", output: r.action === "books.find.v1" ? await answer(r.input) : {} }; },
  } };
});

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const active = () => document.activeElement as HTMLInputElement;
const shown = () => [...root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
const options = (el: Element = root) => [...el.querySelectorAll<HTMLElement>('[role="option"]')];
const titles = (el?: Element) => options(el).map((o) => (o.querySelector(".a, .t") as HTMLElement).textContent);
const group = (key: string) => root.querySelector<HTMLElement>(`[data-group="${key}"]`);
const selected = () => root.querySelector('.pal-list [role="option"][aria-selected="true"] .a')?.textContent;
async function type(text: string, el = active()) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
const typed = async (text: string) => { await type(text); await flush(230); };
async function key(k: string, o: KeyboardEventInit = {}) { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); }
const press = async (title: string) => { const o = options().find((x) => x.querySelector(".a, .t")?.textContent === title); if (!o) throw new Error(`no row ${title} in ${titles().join(", ")}`); await act(async () => { o.click(); }); await flush(); };
const tab = async (name: string) => { await act(async () => { [...root.querySelectorAll<HTMLElement>('.scopes button')].find((b) => b.textContent === name)!.click(); }); };
const point = async (title: string) => { const o = options().find((x) => x.querySelector(".a")?.textContent === title)!; await act(async () => { o.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: Math.random() * 99 })); }); };
const install = (firstParty?: boolean) => act(() => { apps.value = [{ id: M.id, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, firstParty, manifest: M }] as never; });
const custom = async (s: object) => { stored = { launcher: { ...NO_LAUNCHER_SETTINGS, ...s } }; await act(async () => { await loadLauncherSettings(); }); };
const finds = () => calls.filter((c) => c.action === "books.find.v1").map((c) => c.input);
const dune = () => ({ screen: "list", search: "app", items: [
  { id: "1", title: "Dune", subtitle: "Frank Herbert", detail: { text: "Sand <b>everywhere</b>" }, actions: [{ do: "run", title: "Shelve it again", action: "books.add.v1", input: { title: "Dune" }, after: "stay" }, { do: "run", title: "Burn it", action: "books.burn.v1", input: { id: "1" }, key: "Mod+Shift+B" }, { do: "run", title: "Reach out", action: "notes.delete.v1" }] },
  { id: "2", title: "Desert notes" },
] });

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); calls.length = 0; out.clear(); stored = {}; toasts.value = [];
  launcherSettings.value = NO_LAUNCHER_SETTINGS;
  paletteSession.value = { shown: false, locked: false, seq: 0 };
  answer = dune;
  install(true);
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root)); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; paletteScoped.value = false; apps.value = []; vi.unstubAllGlobals(); });

describe("an app that came with Mini", () => {
  it("is asked once the typing stops, and what it finds stands under its name, the named row up", async () => {
    await type("d"); await type("du"); await typed("dune");
    expect(finds()).toEqual([{ query: "dune" }]);
    expect(titles(group("thing:dev.t.books:named")!)).toEqual(["Dune"]);
    expect(titles(group("thing:dev.t.books")!)).toEqual(["Desert notes"]);
    expect(group("thing:dev.t.books")!.getAttribute("aria-label")).toBe("Books");
    expect(titles()).not.toContain("Look in Books for “dune”");
  });

  it("finds a thing but for a slip, only when nothing has the words, and says for which words", async () => {
    answer = ({ query }) => (query ? { screen: "list", search: "app", items: [] } : { ...dune(), items: [...dune().items, { id: "3", title: "Passport", actions: [{ do: "open", title: "Open", view: "main" }] }] });
    await typed("pasport"); await flush(60);
    expect(finds()).toEqual([{ query: "pasport" }, { query: "" }]);
    expect(titles()).toContain("Passport"); expect(titles()).not.toContain("Dune");
    expect(root.textContent).toContain("Showing results for passport");
    // An app that sends all it has is asked once; words that are there find nothing beside them.
    answer = () => ({ screen: "list", items: [{ id: "3", title: "Passport" }, { id: "4", title: "Passage" }] });
    calls.length = 0;
    await typed("passage"); expect(titles()).toContain("Passage"); expect(titles()).not.toContain("Passport");
    expect(finds()).toEqual([{ query: "passage" }]);
  });

  it("does the first action on a press, by the paths its own screen has, and stays when it says so", async () => {
    await typed("dune"); await press("Dune");
    expect(calls.at(-1)).toEqual({ action: "books.add.v1", input: { title: "Dune" } });
    expect(paletteOpen.value).toBe(true);
    // Something that deletes asks first; another app's action is refused.
    await point("Dune"); await key("b", { ctrlKey: true, shiftKey: true });
    expect(shown()!.dataset.place).toBe("ask");
    await key("Escape");
    await key("k", { ctrlKey: true });
    expect(titles(root.querySelector(".lp-actions")!)).toEqual(["Shelve it again", "Burn it", "Reach out", "Don't show things from Books here"]);
    const before = calls.length;
    await press("Reach out");
    expect(calls).toHaveLength(before);
    expect(toasts.value.at(-1)!.text).toContain("is not something this app may do");
  });

  it("shows its detail as text beside the list", async () => {
    await typed("dune"); await point("Dune");
    expect(root.querySelector(".pal-detail .lp-text")!.textContent).toBe("Sand <b>everywhere</b>");
    expect(root.querySelector(".pal-detail b")).toBeNull();
  });

  it("is asked nothing for one letter, in another tab, or in the search of one workspace", async () => {
    await typed("d");
    await tab("Actions"); await typed("dune");
    expect(finds()).toEqual([]);
    await tab("All"); await act(async () => { paletteScoped.value = true; }); await flush(230);
    expect(finds()).toEqual([]);
  });

  it("is asked nothing while Mini is locked", async () => {
    act(() => render(null, root));
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    act(() => render(h(Palette, { standalone: true }), root)); await flush();
    await typed("dune");
    expect(finds()).toEqual([]);
    expect(titles().join()).not.toMatch(/Dune|Shelve|Look in/);
  });

  it("is asked nothing once Mini itself locks with the launcher open", async () => {
    const was = protection.value;
    await act(async () => { protection.value = { ...was, state: "locked" } as never; });
    await typed("dune");
    expect(finds()).toEqual([]);
    protection.value = was;
  });

  it("never moves the selected row with a late answer", async () => {
    let go = () => {};
    answer = () => new Promise((r) => { go = () => r({ screen: "list", search: "app", items: [{ id: "1", title: "Shelve" }] }); });
    await typed("shelve"); await key("ArrowDown");
    const was = selected();
    await act(async () => { go(); }); await flush();
    expect(titles()).toContain("Shelve");
    expect(selected()).toBe(was);
  });

  it("says when it could not be searched", async () => {
    answer = () => ({ hello: 1 });
    await typed("dune");
    expect(root.querySelector(".pal-notice")!.textContent).toContain("Couldn't search Books just now");
  });

  it("is not asked any more once its things are hidden, and Undo brings them back", async () => {
    await typed("dune"); await point("Dune"); await key("k", { ctrlKey: true }); await press("Don't show things from Books here"); await flush(230);
    expect(launcherSettings.value.hidden).toEqual([ROW]);
    expect(group("thing:dev.t.books")).toBeNull();
    const n = finds().length;
    await typed("dunes");
    expect(finds()).toHaveLength(n);
    await act(async () => { toasts.value.at(-1)!.onAction!(); }); await flush(10);
    expect(launcherSettings.value).toMatchObject({ hidden: [], shown: [] });
  });
  it("keeps an Undo that did not work, so it can be tried again", async () => {
    launcherChanges.value = [];
    await typed("dune"); await point("Dune"); await key("k", { ctrlKey: true }); await press("Don't show things from Books here"); await flush(230);
    expect(launcherChanges.value).toHaveLength(1);
    cantSave = true;
    await act(async () => { toasts.value.at(-1)!.onAction!(); }); await flush(10);
    cantSave = false;
    expect([launcherSettings.value.hidden, launcherChanges.value.length]).toEqual([[ROW], 1]);
    await act(async () => { await launcherChanges.value[0].back!(); });
    expect([launcherSettings.value.hidden, launcherChanges.value]).toEqual([[], []]);
  });
});

describe("any other app", () => {
  beforeEach(() => install(undefined));

  it("gets nothing of what is typed until its row is pressed, which steps into its search with the words", async () => {
    await typed("dune");
    expect(finds()).toEqual([]);
    await press("Look in Books for “dune”"); await flush();
    expect(finds()).toEqual([{ query: "dune" }]);
    expect(shown()!.dataset.place).toBe("screen");
    expect(active().value).toBe("dune");
    expect(titles(shown()!)).toEqual(["Dune", "Desert notes"]);
    await type("dunes"); await flush(200);
    expect(finds()).toEqual([{ query: "dune" }, { query: "dunes" }]);
    await key("Escape");
    expect(shown()).toBeNull();
  });

  it("is filtered by Mini in there when it does not search by itself, and still asked again", async () => {
    answer = () => ({ screen: "list", items: [{ id: "1", title: "Dune" }, { id: "2", title: "Emma" }] });
    await typed("dune"); await press("Look in Books for “dune”"); await flush();
    expect(titles(shown()!)).toEqual(["Dune"]);
    await type("emma"); await flush(200);
    expect(titles(shown()!)).toEqual(["Emma"]);
    expect(finds()).toHaveLength(2);
  });

  it("is asked as the person types once they say so, and no longer after Undo", async () => {
    await typed("dune"); await point("Look in Books for “dune”"); await key("k", { ctrlKey: true });
    await press("Always look in Books as I type"); await flush(230);
    expect(launcherSettings.value.shown).toEqual([ROW]);
    expect(finds()).toEqual([{ query: "dune" }]);
    expect(titles()).not.toContain("Look in Books for “dune”");
    expect(titles()).toContain("Dune");
    await act(async () => { toasts.value.at(-1)!.onAction!(); }); await flush(230);
    expect(launcherSettings.value.shown).toEqual([]);
    expect(finds()).toHaveLength(1);
  });

  it("is not offered when the person hid it", async () => {
    await custom({ hidden: [ROW] }); await typed("dune");
    expect(titles()).not.toContain("Look in Books for “dune”");
    expect(finds()).toEqual([]);
  });
});

describe("a row that adds what was typed", () => {
  const add = (name: string) => ({ id: "quick:x", title: `Add to Books: ${name}`, subtitle: `Pages ${name}`, icon: "plus", actions: [{ do: "run", title: "Add a book", action: "books.add.v1", input: { title: name } }] });
  beforeEach(async () => { install(undefined); await custom({ shown: [ROW] }); });

  it("adds exactly what the row says, on a press, and never the words from before the last key", async () => {
    answer = ({ query }) => ({ screen: "list", search: "app", items: [add(query)] });
    await typed("Emma, 100");
    expect(titles(group("thing:dev.t.books")!)).toEqual(["Add to Books: Emma, 100"]);
    // One key back: the words of the old row still hold what is typed, and it is gone all the same until the app has answered.
    await type("Emma, 10");
    expect(titles().join()).not.toContain("Add to Books");
    await flush(230);
    await press("Add to Books: Emma, 10");
    expect(calls.filter((c) => c.action === "books.add.v1")).toEqual([{ action: "books.add.v1", input: { title: "Emma, 10" } }]);
    expect(paletteOpen.value).toBe(false);
  });

  it("stands under what was found, also when it holds every word that was typed", async () => {
    answer = ({ query }) => ({ screen: "list", search: "app", items: [add(query), { id: "1", title: "Emma by Jane", actions: [{ do: "open", title: "Open", view: "main" }] }] });
    await typed("Emma");
    expect(titles().filter((t) => /Emma/.test(t ?? "")).slice(0, 2)).toEqual(["Emma by Jane", "Add to Books: Emma"]);
    expect(selected()).toBe("Emma by Jane");
  });

  it("is one for an app and of two apps at most, the one that was named among them", () => {
    const of = (appId: string, appName: string, ours = false) => thingRows({ appId, appName, label: appName, action: "a", asked: true, ours }, { screen: "list", search: "app", items: [{ id: "1", title: "Found", actions: [{ do: "open", title: "Open", view: "main" }] }, { ...add("a"), id: "2" }, { ...add("b"), id: "3" }] }, "x");
    const rows = [...of("a", "Films"), ...of("b", "Plants"), ...of("c", "Books"), ...of("d", "Notes", true)];
    expect(fewChanges(rows, "add Emma to books").map((r) => r.id)).toEqual(["thing:a:1", "thing:a:2", "thing:b:1", "thing:c:1", "thing:c:2", "thing:d:1", "thing:d:2", "thing:d:3"]);
  });
});

describe("a command that takes what was typed", () => {
  it("runs with it, and one that deletes asks first", async () => {
    await typed("buy milk"); await press("Torch it: “buy milk”");
    expect(shown()!.dataset.place).toBe("ask");
    expect(calls.filter((c) => c.action !== "books.find.v1")).toEqual([]);
    await key("Escape");
    await press("Shelve a book: “buy milk”");
    expect(calls.at(-1)).toEqual({ action: "books.add.v1", input: { title: "buy milk" } });
    expect(paletteOpen.value).toBe(false);
  });

  it("stands at the end, and not twice when its name was typed", async () => {
    answer = () => ({ screen: "list", items: [] });
    await typed("shelve");
    expect(titles()[0]).toBe("Shelve a book");
    expect(titles()).not.toContain("Shelve a book: “shelve”");
    expect(titles().at(-1)).toBe("Torch it: “shelve”");
  });

  it("is a command of the person's own too, and one made for them still asks first", async () => {
    await custom({ commands: [{ id: "find", title: "Look up", do: "link", url: "https://example.com/?q={input}", madeBy: { kind: "agent", name: "Helper" } }] });
    await typed("buy milk"); await press("Look up: “buy milk”");
    expect(shown()!.dataset.place).toBe("ask");
    expect(shown()!.textContent).toContain("Helper");
  });
});

describe("an app that does not answer", () => {
  it("holds one connection to Mini at a time, not one for each pause in the typing, and none once nobody waits", async () => {
    answer = () => new Promise(() => {});
    for (const text of ["de", "des", "dese", "deser"]) { await typed(text); expect([...out]).toEqual([text]); }
    expect(finds()).toHaveLength(4);
    act(() => render(null, root));
    expect([...out]).toEqual([]);
  });
});

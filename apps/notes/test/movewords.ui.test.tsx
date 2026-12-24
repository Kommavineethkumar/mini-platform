// @vitest-environment happy-dom
// "Move words to another note" (labs) in the Notes view: off and on, the sheet by keys, the two writes and what happens when
// one of them cannot be made, one Undo for both notes, places kept, and a library larger than its list.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(), kv: new Map<string, unknown>(), store: new Map<string, { id: string; text: string; updatedAt: number }>(), hidden: new Set<string>(), n: 0,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { get params() { return mocks.params; }, slot: "pane" },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    kv: { get: vi.fn(async (k: string) => mocks.kv.get(k) ?? null), set: vi.fn(async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }) },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { CHANGED_SINCE } from "../src/core";
import { mini } from "@mini/sdk";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const DAY = "Everything\n\n- [x] Sand doors\n- [ ] Order paint\n\nCall Rosa.\n", KITCHEN = "# Kitchen\n\n## Paint\n* Green\n\n## Later\n", TRIP = "# Trip\n\nFerry at nine.\n";
const row = (id: string) => { const n = mocks.store.get(id); if (!n) throw new Error(`No note with id ${id}`); return { ...n, title: n.text.split("\n")[0]?.replace(/^#\s+/, "") ?? "", kind: "note", pinned: false, createdAt: 1 }; };
const text = (id: string) => mocks.store.get(id)?.text;
const tick = async (n = 30) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const start = async (on = true, more: Record<string, string> = {}) => {
  mocks.settings = on ? { labsMoveWords: true } : {}; mocks.params = { noteId: "n_1", mode: "write" };
  mocks.store.clear(); mocks.hidden.clear();
  for (const [id, t, at] of [["n_1", DAY, 30], ["n_k", KITCHEN, 20], ["n_t", TRIP, 10]] as const) mocks.store.set(id, { id, text: more[id] ?? t, updatedAt: at });
  await act(async () => { render(<App />, host); }); await tick();
};
const box = () => host.querySelector<HTMLTextAreaElement>("textarea.body") as HTMLTextAreaElement;
const find = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.closest("[data-exit]")).find((x) => (x.getAttribute("aria-label") ?? x.querySelector(".t")?.textContent ?? x.textContent)?.startsWith(name));
const press = async (name: string) => { const b = find(name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await tick(); };
const field = () => document.querySelector<HTMLInputElement>(".mw-field input");
const sheet = () => document.querySelector(".mw");
const caret = (words: string, to?: string) => { const i = box().value.indexOf(words); box().focus(); box().setSelectionRange(i, to ? box().value.indexOf(to) + to.length : i); };
const chord = async (el: Element = box()) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await tick(); };
const open = async (words = "Order", to?: string) => { caret(words, to); await chord(); for (let i = 0; i < 100 && !sheet(); i++) await wait(); await wait(); };
const key = async (k: string, el: Element | null = field()) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(); };
const type = async (v: string) => { await act(async () => { const f = field(); if (f) { f.value = v; f.dispatchEvent(new InputEvent("input", { bubbles: true })); } }); await tick(); };
const rows = () => [...document.querySelectorAll(".mw-row")].map((r) => [...r.querySelectorAll(":scope > span")].map((s) => s.textContent).join(" | "));
const chosen = () => document.querySelector('.mw-row[aria-selected="true"] .mw-name')?.textContent;
const place = () => document.querySelector('.mw-place[aria-selected="true"]')?.textContent;
const strip = () => host.querySelector(".parts-done")?.textContent ?? "";
const go = async (name = "Move") => { await press(name); await wait(); };

beforeEach(() => {
  vi.clearAllMocks(); mocks.kv.clear(); mocks.n = 1;
  mocks.api.list.mockImplementation(async () => [...mocks.store.keys()].filter((id) => !mocks.hidden.has(id)).map(row));
  mocks.api.get.mockImplementation(async (id: string) => row(id));
  mocks.api.search.mockImplementation(async (q: string) => [...mocks.store.keys()].map(row).filter((n) => n.text.toLowerCase().includes(q)));
  mocks.api.update.mockImplementation(async (id: string, p: { text?: string }, _ws?: string, at?: number) => {
    const was = row(id);
    if (at !== undefined && was.updatedAt !== at) throw new Error(CHANGED_SINCE);
    mocks.store.set(id, { id, text: p.text ?? was.text, updatedAt: 100 + mocks.n++ }); return row(id);
  });
  mocks.api.create.mockImplementation(async (t: string) => { const id = `n_${++mocks.n}`; mocks.store.set(id, { id, text: t, updatedAt: 200 }); return { id, note: row(id) }; });
  mocks.api.remove.mockImplementation(async (id: string) => mocks.store.delete(id));
});
// What a test typed is saved 700 ms later, also by an App that is gone: that save belongs to the test that typed.
let typed = false;
document.addEventListener("input", (e) => { typed ||= (e.target as Element).tagName === "TEXTAREA"; });
afterEach(async () => { render(null, host); if (typed) await new Promise((r) => setTimeout(r, 750)); typed = false; });

describe("the switch and the way in", () => {
  it("off: no row, the key is left alone and nothing kept is read; on: both lead to the sheet", async () => {
    await start(false);
    caret("Order"); await chord(); await wait();
    expect(sheet()).toBeNull(); expect(vi.mocked(mini.kv.get).mock.calls.filter(([key]) => key.startsWith("movewords"))).toEqual([]);
    await press("More"); expect(find("Move to another note…")).toBeUndefined();
    mocks.settings = { labsMoveWords: true };
    await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await tick();
    expect(find("Move to another note…")).toBeDefined();
    expect(vi.mocked(mini.kv.get).mock.calls.filter(([key]) => key.startsWith("movewords"))).toEqual([]);
    await press("More"); await open();
    expect(document.activeElement).toBe(field());
    expect(document.querySelector(".mini-sheet .st")?.textContent).toBe("1 to-do: Order paint");
    expect(rows()).toEqual(["Kitchen | 1970", "Trip | 1970", "New note, “Order paint”"].map((r) => (r.startsWith("New") ? r : expect.stringContaining(r.split(" |")[0] ?? ""))));
    expect(document.querySelector(".mw-mark")).not.toBeNull();
    expect(document.querySelector(".mw-look")?.textContent).toContain("Order paint");
  });
  it("the title stays with its note, and an empty note has nothing to move: a word about it, no sheet", async () => {
    await start(); caret("Everything"); await chord(); await wait();
    expect(sheet()).toBeNull();
    expect(mini.ui.toast).toHaveBeenCalledWith("The title stays with its note. Choose the lines to move, or put the caret in them.");
    expect(document.activeElement).toBe(box());
  });
});

describe("moving", () => {
  it("finds a heading, shows the place, writes the other note first and then takes the words out here", async () => {
    await start(); await open("Sand", "Order");
    await type("paint");
    expect([chosen(), place()]).toEqual(["Kitchen", "Paint"]);
    await key("Enter"); await wait();
    expect(sheet()).toBeNull();
    expect(text("n_k")).toBe("# Kitchen\n\n## Paint\n* Green\n* [x] Sand doors\n* [ ] Order paint\n\n## Later\n");
    expect(text("n_1")).toBe("Everything\n\nCall Rosa.\n");
    expect(mocks.api.update.mock.calls.map((c) => c[0])).toEqual(["n_k", "n_1"]);
    expect(mocks.api.update.mock.calls[0]?.[3]).toBe(20);
    expect(strip()).toContain("Moved 2 to-dos to “Kitchen”, under “Paint”.");
    expect([document.activeElement, box().value.slice(box().selectionStart)]).toEqual([box(), "Call Rosa.\n"]);
    await press("Undo"); await wait();
    expect([text("n_1"), text("n_k")]).toEqual([DAY, KITCHEN]);
    expect(strip()).toContain("The words are back here. They are out of “Kitchen” again.");
  });
  it("the next one goes to the place used last with the key and Enter; the places are kept", async () => {
    await start(); await open("Call"); await type("later"); await key("Enter"); await wait();
    expect(mocks.kv.get("movewords")).toEqual({ v: 1, places: [{ id: "n_k", at: { title: "Later", line: 5 } }], link: false });
    caret("Order"); await chord();
    expect(rows()[0]).toBe("Kitchen | under “Later”");
    await key("Enter"); await wait();
    expect(text("n_k")).toBe(`${KITCHEN}\nCall Rosa.\n\n- [ ] Order paint\n`);
  });
  it("Tab leads to the places; the arrows choose one, and a link stays here", async () => {
    await start(); await open("Call"); await type("trip");
    const places = document.querySelector(".mw-places");
    expect(place()).toBe("At the end");
    await key("Home", places); expect(place()).toBe("At the start");
    await act(async () => { document.querySelector<HTMLInputElement>(".mw-link input")?.click(); }); await tick();
    await key("Enter", places); await wait();
    expect(text("n_t")).toBe("# Trip\n\nCall Rosa.\n\nFerry at nine.\n");
    expect(text("n_1")).toBe("Everything\n\n- [x] Sand doors\n- [ ] Order paint\n\n[[Trip]]\n");
  });
  it("a new note by the name typed, or by the first line; Undo puts it in Trash", async () => {
    await start(); await open("Sand"); await type("Doors");
    expect(rows()).toEqual(["New note, “Doors”"]);
    await go("Move to new note");
    expect(text("n_2")).toBe("# Doors\n\n- [x] Sand doors");
    expect(strip()).toContain("Moved 1 to-do to a new note, “Doors”.");
    await press("Undo"); await wait();
    expect([text("n_2"), text("n_1")]).toEqual([undefined, DAY]);
    expect(strip()).toContain("The words are back here. The new note is in Trash.");
  });
  it("Copy leaves this note as it is, and its Undo only touches the other", async () => {
    await start(); await open("Call"); await type("trip"); await go("Copy");
    expect([text("n_t"), text("n_1")]).toEqual(["# Trip\n\nFerry at nine.\n\nCall Rosa.\n", DAY]);
    expect(strip()).toContain("Copied 1 line to “Trip”, at the end.");
    await press("Undo"); await wait();
    expect([text("n_t"), text("n_1")]).toEqual([TRIP, DAY]);
  });
  it("Windows line ends stay in both notes", async () => {
    const crlf = (s: string) => s.replace(/\n/g, "\r\n");
    await start(true, { n_1: crlf(DAY), n_t: crlf(TRIP) }); await open("Call"); await type("trip"); await key("Enter"); await wait();
    expect(text("n_t")).toBe(crlf("# Trip\n\nFerry at nine.\n\nCall Rosa.\n"));
    expect(text("n_1")).toBe(crlf("Everything\n\n- [x] Sand doors\n- [ ] Order paint\n"));
  });
});

describe("when something is in the way", () => {
  it("the other note cannot be written: nothing leaves here, and it says why", async () => {
    await start(); await open("Call"); await type("trip");
    mocks.api.update.mockRejectedValueOnce(new Error("The disk is full."));
    await go();
    expect(document.querySelector(".mw")?.textContent).toContain("The disk is full.");
    expect([text("n_1"), text("n_t"), box().value]).toEqual([DAY, TRIP, DAY]);
    await go(); expect(text("n_t")).toContain("Call Rosa.");
  });
  it("this note cannot be saved: the words are taken out there again and stay here", async () => {
    await start(); await open("Call"); await type("trip");
    const update = mocks.api.update.getMockImplementation() as (...a: unknown[]) => Promise<unknown>;
    mocks.api.update.mockImplementationOnce(update as never).mockRejectedValueOnce(new Error("The disk is full."));
    await go(); await wait(50);
    expect([text("n_1"), text("n_t"), box().value]).toEqual([DAY, TRIP, DAY]);
    expect(mini.ui.toastError).toHaveBeenCalledWith("This note could not be saved, so nothing was moved.");
    expect(strip()).toBe("");
  });
  it("the other note was written in meanwhile: the words go on top of the newer text", async () => {
    await start(); await open("Call"); await type("trip");
    mocks.store.set("n_t", { id: "n_t", text: `${TRIP}\nTheo's line.\n`, updatedAt: 55 });
    await go();
    expect(text("n_t")).toBe(`${TRIP}\nTheo's line.\n\nCall Rosa.\n`);
  });
  it("its heading is gone meanwhile: it is left alone", async () => {
    await start(); await open("Call"); await type("later");
    mocks.store.set("n_k", { id: "n_k", text: "# Kitchen\n", updatedAt: 55 });
    await go();
    expect(document.querySelector(".mw")?.textContent).toContain("“Kitchen” is different now, so it was left as it is.");
    expect([text("n_1"), text("n_k")]).toEqual([DAY, "# Kitchen\n"]);
  });
  it("a newer version of this note is not written over, and can be shown", async () => {
    await start(); await open("Call"); await type("trip");
    mocks.store.set("n_1", { id: "n_1", text: `${DAY}\nInes was here.\n`, updatedAt: 60 });
    await go();
    expect(text("n_t")).toBe(TRIP);
    await press("Show the newer version"); await wait();
    expect(box().value).toContain("Ines was here.");
    await go(); expect(text("n_1")).toBe("Everything\n\n- [x] Sand doors\n- [ ] Order paint\n\nInes was here.\n");
  });
  it("Undo does nothing to either once the other note changed, and says so", async () => {
    await start(); await open("Call"); await type("trip"); await go();
    mocks.store.set("n_t", { id: "n_t", text: `${text("n_t")}More\n`, updatedAt: 70 });
    await press("Undo"); await wait();
    expect(strip()).toContain("“Trip” changed since, so nothing was put back.");
    expect(text("n_t")).toContain("Call Rosa.\nMore"); expect(text("n_1")).not.toContain("Call Rosa.");
  });
  it("taken back in the text box alone, the words are in both, and can be taken out there", async () => {
    await start(); await open("Call"); await type("trip"); await go();
    await act(async () => { box().value = DAY; box().dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick();
    expect(strip()).toContain("The words are back here, and are still in “Trip” too.");
    await press("Take them out there"); await wait();
    expect([text("n_t"), box().value]).toEqual([TRIP, DAY]);
  });
  it("a note that would grow too long is not offered as a place", async () => {
    await start(true, { n_t: `# Trip\n\n${"x".repeat(199_990)}` }); await open("Call"); await type("trip");
    expect(find("Move")?.disabled).toBe(true);
    expect(document.querySelector(".mw-long")?.textContent).toContain("too long");
  });
  it("two notes with one title: no link, since it could open the other", async () => {
    await start(true, { n_k: "# trip\n" }); await open("Call"); await type("trip");
    expect(document.querySelector<HTMLInputElement>(".mw-link input")?.disabled).toBe(true);
  });
});

describe("which notes", () => {
  it("a library larger than its list is searched whole", async () => {
    await start();
    for (let i = 0; i < 200; i++) mocks.store.set(`n_x${i}`, { id: `n_x${i}`, text: `# Other ${i}`, updatedAt: 1 });
    mocks.store.set("n_old", { id: "n_old", text: "# Cellar shelves\n", updatedAt: 0 }); mocks.hidden.add("n_old");
    render(null, host); await act(async () => { render(<App />, host); }); await tick();
    await open("Call"); await type("cellar");
    expect(document.querySelector(".mw-none")?.textContent).toBe("Looking through all your notes…");
    await wait(200);
    expect(chosen()).toBe("Cellar shelves");
    await key("Enter"); await wait();
    expect(text("n_old")).toBe("# Cellar shelves\n\nCall Rosa.\n");
  });
  it("Escape closes it with nothing changed; the keyboard is back in the text", async () => {
    await start(); await open("Call"); await type("trip");
    await key("Escape"); await wait(400);
    expect(sheet()).toBeNull(); expect(mocks.api.update).not.toHaveBeenCalled(); expect(document.activeElement).toBe(box());
  });
});

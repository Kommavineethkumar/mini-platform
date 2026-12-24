// @vitest-environment happy-dom
// "Move and split parts of a note" (labs) in the Notes view: off and on, the sheet by keys and buttons, the one change to the
// note, new notes and what happens when one cannot be made or the note changes meanwhile, and folding in Preview.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(), kv: new Map<string, unknown>(), store: new Map<string, { id: string; text: string; updatedAt: number }>(), n: 0,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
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
import { mini } from "@mini/sdk";
import { showSpot } from "../src/placeView";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "# Open studio\n\nWelcome.\n\n## Plan\nSome words.\n\n### Rooms\n- [ ] Chairs\n\n## Costs\nBread 140.\n\n## Thanks\nEveryone.\n";
const row = (id: string) => { const n = mocks.store.get(id); if (!n) throw new Error(`No note with id ${id}`); return { ...n, title: n.text.split("\n")[0]?.replace(/^#\s+/, "") ?? "", pinned: false, createdAt: 1 }; };
const tick = async (n = 30) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const start = async (on = true, text = NOTE, mode = "write") => {
  mocks.settings = on ? { labsNoteParts: true } : {}; mocks.params = { noteId: "n_1", mode };
  mocks.store.clear(); mocks.store.set("n_1", { id: "n_1", text, updatedAt: 5 });
  await act(async () => { render(<App />, host); }); await tick();
};
const flip = async (on: boolean) => { mocks.settings = { labsNoteParts: on }; await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await tick(); };
const box = () => host.querySelector<HTMLTextAreaElement>("textarea.body") as HTMLTextAreaElement;
const find = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.closest("[data-exit]")).find((x) => (x.getAttribute("aria-label") ?? x.querySelector(".t")?.textContent ?? x.textContent) === name);
const press = async (name: string) => { const b = find(name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await tick(); };
const open = async () => { await press("More"); await press("Arrange the parts…"); for (let i = 0; i < 100 && !tree(); i++) await wait(); await wait(); };
const tree = () => document.querySelector<HTMLElement>("[role=tree]");
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { tree()?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await tick(4); };
const rows = () => [...document.querySelectorAll(".arr-row:not([data-exit])")].map((r) => `${"  ".repeat(Number(r.getAttribute("aria-level")) - 1)}${r.querySelector(".arr-title")?.textContent}`);
const said = () => document.querySelector(".arr-say [role=status]")?.textContent;
const strip = () => host.querySelector(".parts-done")?.textContent ?? "";
const update = async () => { await press("Update note"); await wait(); };
const titles = () => [...mocks.store.keys()].map((id) => row(id).title);

beforeEach(() => {
  vi.clearAllMocks(); mocks.kv.clear(); mocks.n = 1;
  mocks.api.list.mockImplementation(async () => [...mocks.store.keys()].map(row));
  mocks.api.get.mockImplementation(async (id: string) => row(id));
  mocks.api.update.mockImplementation(async (id: string, p: { text?: string }) => { const n = { ...row(id), ...p, updatedAt: 100 + mocks.n++ }; mocks.store.set(id, { id, text: n.text, updatedAt: n.updatedAt }); return row(id); });
  mocks.api.create.mockImplementation(async (text: string) => { const id = `n_${++mocks.n}`; mocks.store.set(id, { id, text, updatedAt: 200 }); return { id, note: row(id) }; });
  mocks.api.remove.mockImplementation(async (id: string) => mocks.store.delete(id));
});
// What a test typed is saved 700 ms later, also by an App that is gone: that save belongs to the test that typed.
let typed = false;
document.addEventListener("input", () => { typed = true; });
afterEach(async () => { render(null, host); if (typed) await new Promise((r) => setTimeout(r, 750)); typed = false; });

describe("the switch and the way in", () => {
  it("off: no row in More, nothing kept is read; on: with two headings; a flip shows at once", async () => {
    await start(false);
    await press("More"); expect(find("Arrange the parts…")).toBeUndefined();
    // The way back of a sent note (wayBack.ts) is the one thing an open note asks for by itself.
    expect(vi.mocked(mini.kv.get).mock.calls.filter(([k]).mock.calls.map((c) => c[0]).filter((k) => !k.startsWith("way:"))).toEqual([]);
    await flip(true);
    expect(find("Arrange the parts…")).toBeDefined();
    render(null, host);
    await start(true, "# Only one\n\nWords");
    await press("More"); expect(find("Arrange the parts…")).toBeUndefined();
  });
  it("lists the parts with their level, first words, words and open to-dos, and starts in the list", async () => {
    await start(); await open();
    expect(rows()).toEqual(["Plan", "  Rooms", "Costs", "Thanks"]);
    expect(document.activeElement).toBe(tree());
    expect(document.querySelector(".arr-row")?.textContent).toBe("PlanSome words.8 words1 open to-do");
    expect(find("Update note")?.disabled).toBe(true);
    expect(tree()?.getAttribute("aria-activedescendant")).toBe(document.querySelector('.arr-row[aria-selected="true"]')?.id);
  });
});

describe("arranging", () => {
  it("by keys and buttons, each step said and undone; the note changes once, on Update note", async () => {
    await start(); await open();
    await key("ArrowDown", { altKey: true });
    expect(rows()).toEqual(["Costs", "Plan", "  Rooms", "Thanks"]);
    expect(said()).toBe("“Plan” is now after “Costs”.");
    await key("ArrowRight", { altKey: true });
    expect(rows()).toEqual(["Costs", "  Plan", "    Rooms", "Thanks"]);
    await key("z", { ctrlKey: true });
    expect(rows()).toEqual(["Costs", "Plan", "  Rooms", "Thanks"]);
    await press("Up"); await press("Down");
    expect(box().value).toBe(NOTE); expect(mocks.api.update).not.toHaveBeenCalled();
    await update();
    const now = "# Open studio\n\nWelcome.\n\n## Costs\nBread 140.\n\n## Plan\nSome words.\n\n### Rooms\n- [ ] Chairs\n\n## Thanks\nEveryone.\n";
    expect(tree()).toBeNull();
    expect(box().value).toBe(now); expect(mocks.store.get("n_1")?.text).toBe(now);
    expect(mocks.api.update).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(box());
    expect(strip()).toContain("Arranged the parts of this note.");
    await press("Undo"); await wait();
    expect(box().value).toBe(NOTE); expect(mocks.store.get("n_1")?.text).toBe(NOTE);
  });
  it("the arrows go through the list, close a part and open it", async () => {
    await start(); await open();
    await key("ArrowLeft"); expect(rows()).toEqual(["Plan", "Costs", "Thanks"]);
    await key("ArrowRight"); await key("ArrowRight");
    expect(document.querySelector('.arr-row[aria-selected="true"] .arr-title')?.textContent).toBe("Rooms");
    await key("ArrowLeft"); await key("End"); await key("ArrowDown");
    expect(document.querySelector('.arr-row[aria-selected="true"] .arr-title')?.textContent).toBe("Thanks");
  });
  it("deleting every part is not offered as an update when nothing would be left", async () => {
    await start(true, "# A\nx\n\n# B\ny"); await open();
    await key("Delete"); await key("Delete");
    expect(find("Update note")?.disabled).toBe(true);
    expect(document.body.textContent).toContain("Nothing would be left in this note");
    await press("Undo");
    expect(document.body.textContent).toContain("The note will be called B");
  });
  it("closed and opened again, the arrangement is still there", async () => {
    await start(); await open(); await key("ArrowDown", { altKey: true });
    await press("Cancel"); await wait(400); expect(tree()).toBeNull();
    await open();
    expect(rows()[0]).toBe("Costs");
  });
  it("a note with Windows line ends keeps them", async () => {
    const crlf = NOTE.replace(/\n/g, "\r\n");
    await start(true, crlf); await open(); await key("ArrowDown", { altKey: true }); await update();
    expect(mocks.store.get("n_1")?.text).toContain("Bread 140.\r\n\r\n## Plan\r\n");
    expect(/[^\r]\n/.test(mocks.store.get("n_1")?.text ?? "")).toBe(false);
    await press("Undo"); await wait();
    expect(mocks.store.get("n_1")?.text).toBe(crlf);
  });
});

describe("new notes", () => {
  it("a part becomes its own note with a link in its place; Undo puts the text back and the new note away", async () => {
    await start(); await open();
    await press("Make its own note");
    expect(rows()).toEqual(["Plan", "Costs", "Thanks"]);
    await press("Keep it in this note"); expect(rows()).toHaveLength(4);
    await press("Make its own note"); await update();
    expect(box().value).toBe("# Open studio\n\nWelcome.\n\n[[Plan]]\n\n## Costs\nBread 140.\n\n## Thanks\nEveryone.\n");
    expect([...mocks.store.values()].at(-1)?.text).toBe("# Plan\nSome words.\n\n## Rooms\n- [ ] Chairs");
    expect(strip()).toContain("Made “Plan” its own note, with a link here.");
    await press("Undo"); await wait();
    expect(titles()).toEqual(["Open studio"]);
    expect(strip()).toContain("The new note is in Trash.");
  });
  it("a new note written in since stays when the step is taken back", async () => {
    await start(); await open(); await press("Make its own note"); await update();
    const made = [...mocks.store.values()].at(-1); if (made) mocks.store.set(made.id, { ...made, text: `${made.text}\nMore` });
    await press("Undo"); await wait();
    expect(titles()).toEqual(["Open studio", "Plan"]);
    expect(strip()).toContain("was changed since, so it stays");
  });
  it("taken back in the text box instead, the new note is still there and can be put away", async () => {
    await start(); await open(); await press("Make its own note"); await update();
    await act(async () => { box().value = NOTE; box().dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick();
    expect(strip()).toContain("“Plan” is still in your notes.");
    await press("Remove the new note"); await wait();
    expect(titles()).toEqual(["Open studio"]);
  });
  it("the new note is not put away while the text it came from is not saved back", async () => {
    await start(); await open(); await press("Make its own note"); await update();
    const save = mocks.api.update.getMockImplementation();
    mocks.api.update.mockRejectedValue(new Error("The disk is full."));
    await press("Undo"); await wait();
    expect(box().value).toBe(NOTE);
    await press("Remove the new note"); await wait();
    expect(mocks.store.get("n_1")?.text).not.toContain("Some words.");
    expect([...mocks.store.values()].some((n) => n.text.includes("Some words."))).toBe(true);
    mocks.api.update.mockImplementation(save as never);
    await press("Remove the new note"); await wait();
    expect(mocks.store.get("n_1")?.text).toBe(NOTE); expect(titles()).toEqual(["Open studio"]);
  });
  it("Split into notes shows them first, then makes them all; a taken title gets a number", async () => {
    await start();
    mocks.store.set("n_c", { id: "n_c", text: "# costs", updatedAt: 1 });
    render(null, host); await act(async () => { render(<App />, host); }); await tick();
    await open(); await press("Split into notes…");
    expect([...document.querySelectorAll(".split-list .arr-title")].map((x) => x.textContent)).toEqual(["Plan", "Costs (2)", "Thanks"]);
    expect(document.querySelector(".split-stays")?.textContent).toContain("Welcome.");
    expect(mocks.api.create).not.toHaveBeenCalled();
    await press("Make 3 notes"); await wait();
    expect(box().value).toBe("# Open studio\n\nWelcome.\n\n- [[Plan]]\n- [[Costs (2)]]\n- [[Thanks]]\n");
    expect(titles()).toEqual(["Open studio", "costs", "Plan", "Costs (2)", "Thanks"]);
  });
  it("one that cannot be made takes back the ones before it, and the note is as it was", async () => {
    await start(); await open(); await press("Split into notes…");
    const make = mocks.api.create.getMockImplementation();
    mocks.api.create.mockImplementationOnce(make as never).mockRejectedValueOnce(new Error("The disk is full."));
    await press("Make 3 notes"); await wait();
    expect(document.body.textContent).toContain("Nothing was updated. The disk is full.");
    expect(titles()).toEqual(["Open studio"]); expect(box().value).toBe(NOTE);
    expect(mocks.api.update).not.toHaveBeenCalled();
    await press("Make 3 notes"); await wait();
    expect(titles()).toHaveLength(4);
  });
  it("Stop half way leaves everything as it was", async () => {
    await start(); await open(); await press("Split into notes…");
    const make = mocks.api.create.getMockImplementation() as (t: string) => Promise<unknown>;
    let go = () => {};
    mocks.api.create.mockImplementationOnce(async (t: string) => { await new Promise<void>((r) => { go = r; }); return make(t); });
    await press("Make 3 notes");
    expect(document.body.textContent).toContain("Making note 1 of 3…");
    await press("Stop"); go(); await wait();
    expect(titles()).toEqual(["Open studio"]); expect(document.body.textContent).toContain("Stopped. Nothing was updated.");
  });
});

describe("a text that changed meanwhile", () => {
  it("a newer saved version is not written over, and can be shown", async () => {
    await start(); await open(); await press("Make its own note");
    mocks.store.set("n_1", { id: "n_1", text: `${NOTE}\nTheo's line`, updatedAt: 50 });
    await press("Update note"); await wait();
    expect(mocks.api.create).not.toHaveBeenCalled(); expect(mocks.api.update).not.toHaveBeenCalled();
    await press("Show the newer version"); await wait();
    expect(box().value).toContain("Theo's line");
    expect(find("Update note")?.disabled).toBe(true);
    await press("Start again");
    expect(rows()).toHaveLength(4); await key("ArrowDown", { altKey: true }); await update();
    expect(mocks.store.get("n_1")?.text).toContain("Theo's line");
  });
  it("saved anew from somewhere else while the new notes were being made: those words are not written over", async () => {
    await start(); await open(); await press("Make its own note");
    const make = mocks.api.create.getMockImplementation() as (t: string) => Promise<unknown>;
    mocks.api.create.mockImplementationOnce(async (t: string) => { mocks.store.set("n_1", { id: "n_1", text: `${NOTE}\nTheo's line`, updatedAt: 50 }); return make(t); });
    await update();
    expect(mocks.store.get("n_1")?.text).toBe(`${NOTE}\nTheo's line`);
    expect(titles()).toEqual(["Open studio"]);
    // The open note follows what was saved elsewhere, and the sheet asks to begin anew.
    await vi.waitFor(() => { expect(box().value).toContain("Theo's line"); expect(document.body.textContent).toContain("This note changed while you were arranging it"); });
  });
  it("changed while the new notes were being made: they go again", async () => {
    await start(); await open(); await press("Make its own note");
    const make = mocks.api.create.getMockImplementation() as (t: string) => Promise<unknown>;
    mocks.api.create.mockImplementationOnce(async (t: string) => { box().value = `${NOTE}x`; box().dispatchEvent(new InputEvent("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 5)); return make(t); });
    await update();
    // The new note is made and then taken back; on a busy machine that outlasts one wait.
    await vi.waitFor(async () => { await wait(); expect(mocks.api.create).toHaveBeenCalled(); expect(titles()).toEqual(["Open studio"]); }, 3000);
    expect(box().value).toBe(`${NOTE}x`);
  });
});

describe("folding in Preview", () => {
  const marks = () => [...host.querySelectorAll(".fold-mark")].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-expanded")]);
  const text = () => host.querySelector(".preview")?.textContent ?? "";
  it("a heading hides what is under it, is kept for the note, and opens again; Write and the switch off have none", async () => {
    await start(true, NOTE, "preview");
    expect(marks()).toEqual([["What is under Plan", "true"], ["What is under Rooms", "true"], ["What is under Costs", "true"], ["What is under Thanks", "true"]]);
    expect(host.querySelector(".preview h2")?.getAttribute("aria-labelledby")).toBe(host.querySelector(".preview h2 span")?.id);
    await press("What is under Plan");
    expect(text()).not.toContain("Chairs"); expect(text()).toContain("Bread 140.");
    expect(host.querySelector(".fold-holds")?.textContent).toMatch(/words, 1 open to-do$/);
    expect(mocks.kv.get("folds")).toMatchObject({ n_1: { keys: ["Plan"] } });
    render(null, host); await start(true, NOTE, "preview"); await wait();
    expect(text()).not.toContain("Chairs");
    await press("1 folded part: unfold all"); await wait();
    expect(text()).toContain("Chairs"); expect(mocks.kv.get("folds")).toEqual({});
    await flip(false);
    expect(marks()).toEqual([]);
  });
  it("going to a line (from the outline, a to-do or a kept place) opens every part that hides it, and no other", async () => {
    await start(true, NOTE, "preview");
    await press("What is under Rooms"); await press("What is under Plan"); await press("What is under Costs");
    const at = NOTE.indexOf("Chairs");
    await act(async () => { showSpot(NOTE, at, at, null, host.querySelector(".preview")); }); await tick();
    expect(text()).toContain("Chairs"); expect(text()).not.toContain("Bread 140.");
    expect(mocks.kv.get("folds")).toMatchObject({ n_1: { keys: ["Costs"] } });
  });
  it("ticking a to-do after a folded part changes the right line", async () => {
    await start(true, `${NOTE}\n- [ ] Write`, "preview");
    await press("What is under Plan");
    await act(async () => { host.querySelector<HTMLInputElement>(".preview input[type=checkbox]")?.click(); }); await tick();
    expect(mocks.store.get("n_1")?.text).toBe(`${NOTE}\n- [x] Write`);
  });
});

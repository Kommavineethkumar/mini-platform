// "Take notes beside this", the reading app's side: which note a place has, the add with its Undo, and what is never asked.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addToWords, readingNotes, type ReadingNotesHost } from "../src/readingNote";

const PAGE = { url: "https://example.org/tides?token=SECRET#x", title: "Tides" };
let press: (action: string) => void, now = 1000;
let answer: Record<string, (input: { key?: string }) => unknown>;
const call = vi.fn(async (action: string, input: unknown) => answer[action]?.(input as { key?: string }));
const ui = { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() };
const host = (): ReadingNotesHost => ({ call, ui, on: (_t, fn) => { press = (action) => fn({ name: "toast.action", args: { action } }); return () => { press = () => {}; }; } });
const tick = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => {
  vi.clearAllMocks(); now = 1000;
  answer = {
    "notes.beside.find.v1": (i) => ({ keys: ["page:example.org/tides"], ...(i.key === "page:example.org/tides" ? { note: { id: "n1", title: "Harbour" } } : {}) }),
    "notes.beside.add.v1": () => ({ status: "added", note: { id: "n1", title: "Harbour" }, undo: "u1" }),
    "notes.beside.undo.v1": () => ({ removed: true }),
  };
});

describe("the note of a place", () => {
  it("is asked for by key only where a note is chosen, so Notes hears of no other page", async () => {
    const changed = vi.fn(), n = readingNotes(host(), changed, () => now);
    expect(n.at(PAGE)).toBeNull();
    await tick();
    expect(n.at(PAGE)).toEqual({ id: "n1", title: "Harbour" });
    expect(changed).toHaveBeenCalledOnce();
    call.mockClear();
    expect(await n.look({ url: "https://other.org/private-thing" })).toBeNull();
    expect(call.mock.calls).toEqual([["notes.beside.find.v1", {}]]);
  });
  it("is asked again when it is old, not for every report of a selection, and forgotten with the workspace", async () => {
    const n = readingNotes(host(), undefined, () => now);
    n.at(PAGE); n.at(PAGE); await tick(); n.at(PAGE);
    expect(call).toHaveBeenCalledTimes(2);
    now += 5000; answer["notes.beside.find.v1"] = () => ({ keys: [] });
    n.at(PAGE); await tick();
    expect(n.at(PAGE)).toBeNull();
    n.forget();
    expect(n.at(null)).toBeNull();
  });
  it("has none when Notes is off, and none for what is no place", async () => {
    const n = readingNotes(host(), undefined, () => now);
    call.mockRejectedValueOnce(new Error("no such action"));
    expect(await n.look(PAGE)).toBeNull();
    call.mockClear();
    for (const bad of [null, { url: "about:blank" }, { path: "../x.pdf" }]) expect(await n.look(bad)).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});

describe("a press", () => {
  it("opens Notes beside with the place alone, without what an address can carry", () => {
    readingNotes(host(), undefined, () => now).open(PAGE);
    expect(ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "beside", slot: "pane", params: { url: "https://example.org/tides", title: "Tides", at: 1000 } });
    readingNotes(host(), undefined, () => now).open({ path: "a/b.pdf", page: 3, title: "B" });
    expect(ui.openView.mock.calls[1]?.[0].params).toEqual({ path: "a/b.pdf", page: 3, title: "B", at: 1000 });
  });
  it("adds, says where the words went, and takes them back once", async () => {
    const n = readingNotes(host(), undefined, () => now);
    expect(await n.add(PAGE, "high water")).toBe(true);
    expect(ui.toast).toHaveBeenLastCalledWith("Added to “Harbour”", "Undo add", "Open note");
    press("Undo"); expect(call).toHaveBeenCalledOnce();
    press("Undo add"); await tick(); press("Undo add"); await tick();
    expect(call.mock.calls.slice(1)).toEqual([["notes.beside.undo.v1", { id: "u1" }]]);
    expect(ui.toast).toHaveBeenLastCalledWith("Taken back out of “Harbour”");
    answer["notes.beside.undo.v1"] = () => ({ removed: false });
    await n.add(PAGE, "low water"); press("Undo add"); await tick();
    expect(ui.toast).toHaveBeenLastCalledWith("“Harbour” was changed since, so the words stay in it");
    // A press long after belongs to another toast.
    await n.add(PAGE, "x"); now += 60_000; call.mockClear(); press("Undo add");
    expect(call).not.toHaveBeenCalled();
  });
  it("hands the words to Notes' own view for a team's note, or when a note must be chosen again", async () => {
    const n = readingNotes(host(), undefined, () => now);
    for (const status of ["view", "none"]) {
      ui.openView.mockClear(); answer["notes.beside.add.v1"] = () => ({ status });
      await n.add(PAGE, "high water");
      expect(ui.openView.mock.calls[0]?.[0].params).toMatchObject({ url: "https://example.org/tides", add: "high water" });
    }
    expect(ui.toast).not.toHaveBeenCalled();
  });
  it("says why not, in words", async () => {
    const n = readingNotes(host(), undefined, () => now);
    answer["notes.beside.add.v1"] = () => ({ status: "closed", note: { id: "n1", title: "Harbour" } });
    expect(await n.add(PAGE, "x")).toBe(false);
    expect(ui.toastError).toHaveBeenLastCalledWith("“Harbour” is marked so that other apps only read it. Choose another note, or change that in Notes.");
    answer["notes.beside.add.v1"] = () => { throw new Error("That note has no room for these words. Choose another note."); };
    expect(await n.add(PAGE, "x")).toBe(false);
    expect(ui.toastError).toHaveBeenLastCalledWith("That note has no room for these words. Choose another note.");
  });
  it("names the note on the row, short, and says it is shared", () => {
    expect(addToWords({ title: "Harbour" })).toBe("Add to “Harbour”");
    expect(addToWords({ title: "", team: "Design" })).toBe("Add to “Untitled” (shared)");
    expect(addToWords({ title: "x".repeat(90) }).length).toBeLessThan(52);
  });
});

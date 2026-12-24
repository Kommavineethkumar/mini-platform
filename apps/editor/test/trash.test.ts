// Move to Trash and back (src/trash/trash.ts), without a view: what is refused, what closes, and what comes back.
import { expect, it, vi } from "vitest";
import type { ClosedFile } from "../src/closed";
import { inside, moveToTrash, putBack, RESTORE, rowBeside, TRASH, type TrashView } from "../src/trash/trash";

const file = (path: string, index: number): ClosedFile => ({ id: index, path, name: path.split("/").at(-1) ?? "", lang: null, index, line: 3 });
function view(open: string[], over: Partial<TrashView> = {}) {
  const log: string[] = [], tabs = [...open], unsaved = new Set<string>();
  const v: TrashView = {
    call: vi.fn(async (action: string) => (action === TRASH ? { item: { id: "t1" } } : { path: "docs" })),
    open: (at) => tabs.filter((t) => inside(t, at)), unsaved: (p) => unsaved.has(p), busy: () => false,
    close: (p) => { const i = tabs.indexOf(p); tabs.splice(i, 1); return file(p, i); },
    reopen: async (f) => { tabs.splice(f.index, 0, f.path); }, front: () => open[0] ?? null, show: (p) => { log.push(`show ${p}`); },
    changed: (p, gone) => { log.push(`${gone ? "gone" : "back"} ${p}`); }, live: () => true,
    say: (text, action) => { log.push(action ? `${text} [${action}]` : text); }, problem: (text) => { log.push(`! ${text}`); }, explain: (e) => (e as Error).message, ...over,
  };
  return { v, log, tabs, unsaved };
}

it("closes a folder's files with it, and puts them back in their places, the one in front in front", async () => {
  const { v, log, tabs } = view(["docs/b.md", "a.txt", "docs/c.md"]);
  const t = await moveToTrash("docs", v);
  expect(tabs).toEqual(["a.txt"]);
  if (!t) throw new Error("not moved");
  await putBack(t, v);
  expect(v.call).toHaveBeenLastCalledWith(RESTORE, { id: "t1" });
  expect(tabs).toEqual(["docs/b.md", "a.txt", "docs/c.md"]);
  expect(log).toEqual(["gone docs", "Moved docs to Trash [Put back]", "back docs", "docs is back", "show docs/b.md"]);
});

it("goes nowhere while a file in it has edits not saved, or while something is being saved", async () => {
  const { v, log, tabs, unsaved } = view(["docs/b.md"]);
  unsaved.add("docs/b.md");
  expect(await moveToTrash("docs", v)).toBeNull();
  expect(await moveToTrash("docs", { ...v, unsaved: () => false, busy: () => true })).toBeNull();
  expect(v.call).not.toHaveBeenCalled();
  expect(tabs).toEqual(["docs/b.md"]);
  expect(log).toEqual(["b.md has edits you haven’t saved. Save or close it first.", "The Editor is still saving. Try again in a moment."]);
});

it("keeps a file typed in while it was on its way open, so nothing typed is lost", async () => {
  const s = view(["docs/b.md", "docs/c.md"]);
  await moveToTrash("docs", { ...s.v, call: async () => { s.unsaved.add("docs/c.md"); return { item: { id: "t1" } }; } });
  expect(s.tabs).toEqual(["docs/c.md"]);
});

it("says why it could not, leaves the files open, and changes nothing in a workspace that was left meanwhile", async () => {
  const no = async () => { throw new Error("Files is off."); };
  const { v, log, tabs } = view(["a.txt"], { call: no });
  expect(await moveToTrash("a.txt", v)).toBeNull();
  await putBack({ id: "t1", from: "a.txt", name: "a.txt", files: [], front: null }, v);
  expect(log).toEqual(["! Could not move a.txt to Trash: Files is off.", "! Could not put a.txt back: Files is off."]);
  const left = view(["a.txt"], { live: () => false });
  expect(await moveToTrash("a.txt", left.v)).toBeNull();
  expect([left.log, left.tabs, tabs]).toEqual([[], ["a.txt"], ["a.txt"]]);
});

it("follows a file that comes back under another name", async () => {
  const { v, log, tabs } = view(["a.txt"], { call: async (action) => (action === TRASH ? { item: { id: "t1" } } : { path: "a 2.txt" }) });
  const t = await moveToTrash("a.txt", v);
  if (!t) throw new Error("not moved");
  await putBack(t, v);
  expect(tabs).toEqual(["a 2.txt"]);
  expect(log).toContain("a.txt is back as a 2.txt");
});

it("sends the keyboard to the next row, the one before, or the folder", () => {
  expect(rowBeside("docs/b.md", ["a.md", "b.md", "c.md"])).toBe("docs/c.md");
  expect(rowBeside("docs/c.md", ["b.md", "c.md"])).toBe("docs/b.md");
  expect(rowBeside("docs/c.md", ["c.md"])).toBe("docs");
  expect(rowBeside("only.md", ["only.md"])).toBeNull();
  expect(rowBeside("docs/x.md", ["b.md"])).toBe("docs");
});

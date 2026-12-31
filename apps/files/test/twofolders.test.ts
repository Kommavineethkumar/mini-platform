// Two folders side by side: what differs, what a plan does, and the worker's actions and jobs on a fake disk.
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { TRASH_DIR } from "../src/core";
import { HISTORY_KEY } from "../src/history/model";
import type { JobWatch } from "../src/pick/job";
import { carry, match, takeBack, type TwoSteps } from "../src/twofolders/jobs";
import { heldPart, readKept, toKeep } from "../src/twofolders/keep";
import { cannotCompare, choicesFor, comparedWords, countStates, filterItems, planOf, stepsOf, sumOf, sumWords, goWords, type DiffItem } from "../src/twofolders/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type Fake = ReturnType<typeof fakeCtx>;
const setup = () => {
  const f = fakeCtx({ "A/same.md": "one", "A/new.md": "newer text", "A/In/only.txt": "left", "A/size.txt": "aaa", "B/same.md": "one", "B/new.md": "older", "B/size.txt": "bbb", "B/Deep/right.txt": "right", "B/.env": "S=1" });
  const at = (path: string, mtime: number) => { const file = f.files.get(path); if (file) file.mtime = mtime; };
  at("A/new.md", 500); at("B/new.md", 100); at("A/same.md", 300); at("B/same.md", 900); at("A/size.txt", 100); at("B/size.txt", 700);
  return f;
};
const compare = (f: Fake, left = "A", right = "B") => worker["files.folders.compare.v1"]({ left, right }, f.ctx);
const seen = (f: Fake) => Object.fromEntries([...f.files].filter(([p]) => !p.startsWith(".mini-")).map(([p, file]) => [p, file.content]).sort());
const apiOf = (f: Fake): TwoSteps => ({
  listAll: async (path) => worker["files.folders.list.v1"]({ path }, f.ctx), list: async (path) => worker["files.list.v1"]({ path, includeHidden: true }, f.ctx), createFolder: async (path) => worker["files.folder.create.v1"]({ path }, f.ctx),
  put: async (ask) => worker["files.folders.put.v1"](ask, f.ctx), unput: async (ask) => worker["files.folders.put.undo.v1"](ask, f.ctx), move: async (path, to) => worker["files.move.v1"]({ path, to }, f.ctx), rename: async (path, name) => worker["files.rename.v1"]({ path, name }, f.ctx),
  trashItem: async (path, expectedState) => worker["files.trash.v1"]({ path, ...(expectedState === undefined ? {} : { expectedState }) }, f.ctx), restoreTrash: async (id) => worker["files.trash.restore.v1"]({ id }, f.ctx),
});
const watching = (go = () => true): JobWatch => ({ go, progress: () => {}, moved: () => {}, words: (e) => String((e as Error).message) });
const file = (path: string) => ({ path, kind: "file", size: 3 });

describe("what differs", () => {
  it("tells every way two files can stand to each other, subfolders included, and reads files of one size", async () => {
    const f = setup(), out = await compare(f);
    expect(Object.fromEntries(out.items.map((i) => [i.path, i.state]))).toEqual({ "Deep/right.txt": "onlyRight", "In/only.txt": "onlyLeft", "new.md": "newerLeft", "same.md": "same", "size.txt": "newerRight" });
    expect(out.leftOut).toBe(1);
    expect(out.text).toBe("1 only left, 1 only right, 1 newer left, 1 newer right and 1 the same. 1 not compared.");
    expect(countStates(out.items)).toMatchObject({ all: 4, same: 1 });
    expect(filterItems(out.items, "all").some((i) => i.state === "same")).toBe(false);
  });
  it("does not read a pair again that was found the same", async () => {
    const f = setup(); await compare(f);
    f.calls.length = 0; await compare(f);
    expect(f.calls.filter((c) => c.op === "read" && String(c.args.path).includes("same.md"))).toEqual([]);
  });
  it("names an empty folder that one side has not got, and a file across from a folder", async () => {
    const f = fakeCtx({ "A/x": "file", "B/x/y.txt": "1" }); f.dirs.add("A"); f.dirs.add("A/Empty");
    const { items } = await compare(f);
    expect(items).toEqual([{ path: "Empty", kind: "dir", state: "onlyLeft" }, expect.objectContaining({ path: "x", state: "differs", why: "kind" })]);
    expect(choicesFor(items[1] as DiffItem)).toEqual(["leave"]);
  });
  it("takes names that differ only in capitals or in how an accent is written as one file, as a Mac does", async () => {
    const f = fakeCtx({ "A/Trip/Photo.JPG": "new", "A/Trip/Cafe\u0301.md": "one", "A/Trip/more.txt": "m", "B/trip/photo.jpg": "older", "B/trip/Caf\u00e9.md": "one", "B/trip/extra.txt": "x" });
    const set = (path: string, mtime: number) => { const at = f.files.get(path); if (at) at.mtime = mtime; };
    set("A/Trip/Photo.JPG", 900); set("A/Trip/Cafe\u0301.md", 500);
    const { items } = await compare(f);
    expect(items.map((i) => [i.path, i.rightPath, i.state])).toEqual([["Trip/Cafe\u0301.md", "trip/Caf\u00e9.md", "same"], ["Trip/extra.txt", "trip/extra.txt", "onlyRight"], ["Trip/more.txt", "trip/more.txt", "onlyLeft"], ["Trip/Photo.JPG", "trip/photo.jpg", "newerLeft"]]);
    const { result } = await match(stepsOf(items, planOf(items, "toRight", true, new Map()), "A", "B"), apiOf(f), watching());
    expect(result.failed).toEqual([]);
    expect(Object.fromEntries(Object.entries(seen(f)).filter(([path]) => path.startsWith("B/")))).toEqual({ "B/trip/photo.jpg": "new", "B/trip/Caf\u00e9.md": "one", "B/trip/more.txt": "m" });
    expect((await compare(f)).items.every((i) => i.state === "same")).toBe(true);
  });
  it("two files on one side whose names differ only in capitals stay two files", async () => {
    const f = fakeCtx({ "A/a.txt": "1", "A/A.txt": "22", "B/a.txt": "1", "B/B.txt": "3", "A/b.txt": "3", "A/c": "4", "A/C": "55", "B/ĉ": "6" });
    expect(Object.fromEntries((await compare(f)).items.map((i) => [i.rightPath ? `${i.path} ${i.rightPath}` : i.path, i.state]))).toEqual({ "a.txt": "same", "A.txt": "onlyLeft", "b.txt B.txt": "same", c: "onlyLeft", C: "onlyLeft", "ĉ": "onlyRight" });
  });
  it("refuses folders that can't be compared", async () => {
    const f = setup();
    expect(cannotCompare("A", "A")).toContain("same folder"); expect(cannotCompare("", "A")).toContain("inside"); expect(cannotCompare("A", "AB")).toBeUndefined();
    await expect(compare(f, "A", "A/In")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(compare(f, "A", "Gone")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a plan", () => {
  it("copies what is missing and the newer one, and sends nothing to Trash unless asked", async () => {
    const { items } = await compare(setup());
    const both = planOf(items, "both", false, new Map());
    expect(Object.fromEntries(both)).toEqual({ "Deep/right.txt": "toLeft", "In/only.txt": "toRight", "new.md": "toRight", "size.txt": "toLeft" });
    const sum = sumOf(stepsOf(items, both, "A", "B"));
    expect(sum).toMatchObject({ copies: 4, toLeft: 2, toRight: 2, replaced: 2, trashed: 0 });
    expect(sumWords(sum)).toContain("2 are replaced; the old ones go to Trash."); expect(goWords(sum)).toBe("Copy 4 items");
    expect(planOf(items, "toRight", false, new Map()).get("Deep/right.txt")).toBe("leave");
    expect(planOf(items, "toRight", true, new Map()).get("Deep/right.txt")).toBe("trash");
    expect(planOf(items, "both", false, new Map([["new.md", "leave"], ["In/only.txt", "toLeft"]])).get("new.md")).toBe("leave");
  });
  it("makes the two match, and one Undo brings both back", async () => {
    const f = setup(), before = seen(f), { items } = await compare(f), api = apiOf(f);
    const out = await match(stepsOf(items, planOf(items, "both", false, new Map()), "A", "B"), api, watching());
    expect(out.result).toMatchObject({ failed: [], said: "Copied 4 items. 2 were replaced; the old ones are in Trash." });
    expect((await compare(f)).items.every((i) => i.state === "same")).toBe(true);
    expect(await takeBack(out.result, out.trail, watching())).toMatchObject({ failed: [], undo: true });
    expect(seen(f)).toEqual(before);
    expect([...f.dirs].filter((d) => /^(A|B)\/(Deep|In)$/.test(d))).toEqual([]);
  });
  it("moves extras to Trash only as they were compared", async () => {
    const f = setup(), { items } = await compare(f), steps = stepsOf(items, planOf(items, "toRight", true, new Map()), "A", "B");
    f.files.set("B/Deep/right.txt", { content: "written since", kind: "file", mtime: 999 });
    const out = await match(steps, apiOf(f), watching());
    expect(out.result.failed).toEqual([{ path: "B/Deep/right.txt", why: expect.stringContaining("changed since") }]);
    expect(f.files.get("B/Deep/right.txt")?.content).toBe("written since");
  });
  it("leaves a file that changed since on either side", async () => {
    const f = setup(), { items } = await compare(f), steps = stepsOf(items, planOf(items, "both", false, new Map()), "A", "B");
    f.files.set("B/new.md", { content: "edited meanwhile", kind: "file", mtime: 2000 });
    f.files.set("A/In/only.txt", { content: "edited too", kind: "file", mtime: 2000 });
    const out = await match(steps, apiOf(f), watching());
    expect(out.result.failed.map((x) => x.path).sort()).toEqual(["A/In/only.txt", "A/new.md"]);
    expect(f.files.get("B/new.md")?.content).toBe("edited meanwhile");
  });
});

describe("a file to an exact place", () => {
  it("stops, takes a number or replaces, and never loses what was there", async () => {
    const f = setup(), put = (ifTaken?: "stop" | "number" | "replace") => worker["files.folders.put.v1"]({ path: "A/new.md", to: "B/new.md", ...(ifTaken ? { ifTaken } : {}) }, f.ctx);
    await expect(put()).rejects.toMatchObject({ code: "conflict" });
    expect((await put("number")).path).toBe("B/new 2.md");
    const out = await put("replace");
    expect(f.files.get("B/new.md")?.content).toBe("newer text");
    expect(f.files.get(`${TRASH_DIR}/${out.trashId}/new.md`)?.content).toBe("older");
    expect([...f.files.keys(), ...f.dirs].filter((p) => p.includes("/put_"))).toEqual([]);
    await worker["files.folders.put.undo.v1"](out.undo.input as never, f.ctx);
    expect(f.files.get("B/new.md")?.content).toBe("older");
  });
  it("is in the history, and can be taken back from there", async () => {
    const f = setup(); Object.assign(f.ctx, { settings: { ...f.ctx.settings, [HISTORY_KEY]: true } });
    await worker["files.folders.put.v1"]({ path: "A/new.md", to: "B/copy.md" }, f.ctx);
    const { entries } = await worker["files.history.list.v1"]({}, f.ctx);
    expect(entries).toHaveLength(1);
    await worker["files.history.back.v1"]({ id: (entries[0] as { id: string }).id }, f.ctx);
    expect(f.files.has("B/copy.md")).toBe(false); expect(f.files.has("A/new.md")).toBe(true);
  });
  it("an Undo leaves a copy that was written in since", async () => {
    const f = setup(), out = await worker["files.folders.put.v1"]({ path: "A/new.md", to: "B/More/new.md" }, f.ctx);
    f.files.set("B/More/new.md", { content: "mine now", kind: "file", mtime: 5000 });
    await expect(worker["files.folders.put.undo.v1"](out.undo.input as never, f.ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(f.files.get("B/More/new.md")?.content).toBe("mine now");
  });
  it("refuses protected files, Trash and a folder with something in it", async () => {
    const f = setup();
    for (const ask of [{ path: "B/.env", to: "A/.env" }, { path: "A/new.md", to: `${TRASH_DIR}/x` }, { path: "A/In", to: "B/In" }, { path: "A/new.md", to: "../x" }]) await expect(worker["files.folders.put.v1"](ask, f.ctx)).rejects.toBeTruthy();
  });
});

describe("a job", () => {
  it("copies files and a whole folder by each one's choice, and one Undo takes all of it back", async () => {
    const f = setup(); f.files.set("B/In/old.txt", { content: "old", kind: "file", mtime: 100 });
    const before = seen(f), out = await carry("copy", [{ path: "A/In", kind: "dir", size: 0, taken: "replace" }, { ...file("A/new.md"), taken: "both" }, { ...file("A/same.md"), taken: "skip" }, { ...file("A/size.txt"), taken: "replace" }], "B", apiOf(f), watching());
    expect(out.result).toMatchObject({ failed: [], total: 3, said: "Copied 3 items to “B”. 2 were replaced; the old ones are in Trash. 1 has a number in its name. 1 skipped." });
    expect(seen(f)).toMatchObject({ "B/In/only.txt": "left", "B/new 2.md": "newer text", "B/new.md": "older", "B/size.txt": "aaa" });
    expect(f.files.has("B/In/old.txt")).toBe(false);
    expect((await takeBack(out.result, out.trail, watching())).failed).toEqual([]);
    expect(seen(f)).toEqual(before);
  });
  it("replaces what is there also when its name differs in capitals, and Undo gives it its own name back", async () => {
    for (const verb of ["copy", "move"] as const) {
      const f = fakeCtx({ "A/Trip/new.txt": "new", "A/Photo.JPG": "newer", "B/trip/old.txt": "old", "B/photo.jpg": "older" }), before = seen(f);
      f.dirs.add("A"); // On a disk a folder stays when its last file leaves.
      const out = await carry(verb, [{ path: "A/Trip", kind: "dir", size: 0, taken: "replace" }, { ...file("A/Photo.JPG"), taken: "replace" }], "B", apiOf(f), watching());
      expect(out.result).toMatchObject({ failed: [], said: `${verb === "copy" ? "Copied" : "Moved"} 2 items to “B”. 2 were replaced; the old ones are in Trash.` });
      expect(Object.keys(seen(f)).filter((path) => path.startsWith("B/")).map((path) => path.toLowerCase()).sort()).toEqual(["b/photo.jpg", "b/trip/new.txt"]);
      expect((await takeBack(out.result, out.trail, watching())).failed).toEqual([]);
      expect(seen(f)).toEqual(before);
    }
  });
  it("never replaces a folder with something from inside it", async () => {
    const f = setup(); f.files.set("A/In/In", { content: "x", kind: "file", mtime: 100 });
    const before = seen(f);
    for (const kind of ["copy", "move"] as const) expect((await carry(kind, [{ ...file("A/In/In"), taken: "replace" }], "A", apiOf(f), watching())).result.failed).toHaveLength(1);
    expect(seen(f)).toEqual(before);
  });
  it("moves, replaces, and puts both back in their places", async () => {
    const f = setup(), before = seen(f), out = await carry("move", [{ ...file("A/new.md"), taken: "replace" }, { path: "A/In", kind: "dir", size: 0 }], "B", apiOf(f), watching());
    expect(seen(f)).toMatchObject({ "B/new.md": "newer text", "B/In/only.txt": "left" }); expect(f.files.has("A/new.md")).toBe(false);
    await takeBack(out.result, out.trail, watching());
    expect(seen(f)).toEqual(before);
  });
  it("an Undo that was stopped goes on where it was", async () => {
    const f = setup(), before = seen(f), out = await carry("copy", [{ ...file("A/new.md"), taken: "replace" }, { ...file("A/size.txt"), taken: "replace" }, { path: "A/In", kind: "dir", size: 0 }], "B", apiOf(f), watching());
    let left = 1;
    const first = await takeBack(out.result, out.trail, watching(() => left-- > 0));
    expect(first).toMatchObject({ stopped: true, failed: [], rest: [{ from: "A/new.md", to: "B/new.md" }, { from: "A/size.txt", to: "B/size.txt" }] });
    const second = await takeBack({ ...out.result, done: first.rest ?? [] }, out.trail, watching());
    expect(second).toMatchObject({ failed: [], total: 2 }); expect(second.rest).toBeUndefined();
    expect(seen(f)).toEqual(before);
  });
  it("a stop in the middle of a folder leaves nothing half copied and gives back what it replaced", async () => {
    const f = setup(); f.files.set("A/In/two.txt", { content: "2", kind: "file", mtime: 1 }); f.files.set("B/In/old.txt", { content: "old", kind: "file", mtime: 100 });
    const before = seen(f); let asked = 0;
    const out = await carry("copy", [{ path: "A/In", kind: "dir", size: 0, taken: "replace" }], "B", apiOf(f), watching(() => ++asked < 4));
    expect(out.result).toMatchObject({ stopped: true, done: [], said: "Nothing was copied. Stopped before the rest." });
    expect(seen(f)).toEqual(before);
  });
  it("gives back what a failed move was to replace", async () => {
    const f = setup(), before = seen(f), api = { ...apiOf(f), move: vi.fn(async () => { throw new Error("This file is in use."); }) };
    const out = await carry("move", [{ ...file("A/new.md"), taken: "replace" }], "B", api, watching());
    expect(out.result.failed).toEqual([{ path: "A/new.md", why: "This file is in use." }]); expect(seen(f)).toEqual(before);
  });
});

it("remembers the two sides, and reads anything odd as a fresh start", () => {
  const kept = { on: true, left: { path: "A", order: { by: "date" as const, back: true } }, right: { path: "B/C", order: { by: "name" as const, back: false } }, part: 0.3, side: "right" as const };
  expect(readKept(JSON.parse(JSON.stringify(toKeep(kept))))).toEqual(kept);
  expect(readKept("x")).toBeUndefined();
  expect(readKept({ on: 1, left: { path: "../up" }, part: 9 })).toMatchObject({ on: false, left: { path: "" }, part: 0.8, side: "left" });
  expect(heldPart(0.1, 1000)).toBe(0.24); expect(heldPart(Number.NaN)).toBe(0.5);
});
it("words", () => { expect(comparedWords([], 0)).toBe("Both folders are empty."); });
it("every action is in the manifest, and says what it changes", () => {
  const actions = new Map(manifest.actions.map((a) => [a.id, a.sideEffect]));
  expect([actions.get("files.folders.compare.v1"), actions.get("files.folders.list.v1"), actions.get("files.folders.put.v1"), actions.get("files.folders.put.undo.v1")]).toEqual(["none", "none", "local", "local"]);
});

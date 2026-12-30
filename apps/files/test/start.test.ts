// The start page (Labs, `labsStart`): what it works out, without a window. The page itself is checked against the real host in
// tools/e2e/labs-filestart.e2e.mjs.
import { describe, expect, it } from "vitest";
import { tellOwn } from "../src/newhere/own";
import { Count, holdsFor, OLD_MS, FRESH_MS, type CountIo } from "../src/start/count";
import { byDay, countedOf, findFolders, firstCells, firstLines, headline, joinPins, moveTo, NO_TRAIL, readCounted, readPins, readPrefs, stopName, sumKinds, togglePart, topOf, totalWords, visit, widths, withTop, without, type Fact, type Stop } from "../src/start/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOW = new Date(2026, 11, 26, 15, 0).getTime(), DAY = 86_400_000, clock = { now: NOW, firstDay: 1, locale: "en-GB" };
const fact = (path: string, size = 1, ago = 0): Fact => ({ path, size, mtime: NOW - ago * DAY });

describe("bookmarks", () => {
  it("keep the order that was made, take in new folders last and let go of the ones that were removed", () => {
    const kept = readPins({ v: 1, items: [{ path: "b", kind: "dir" }, { path: "n.md", kind: "file" }, { path: "gone", kind: "dir" }, { path: "n.md", kind: "file" }, { path: 3 }] });
    expect(kept.map((p) => p.path)).toEqual(["b", "n.md", "gone"]);
    expect(joinPins(kept, ["a", "b", ""])).toEqual([{ path: "b", kind: "dir" }, { path: "n.md", kind: "file" }, { path: "a", kind: "dir" }, { path: "", kind: "dir" }]);
    expect(moveTo(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveTo(["a", "b", "c"], 0, 9)).toEqual(["b", "c", "a"]);
  });
  it("follow a file, and what is in a folder, when it is renamed in Files", async () => {
    const fake = fakeCtx({ "Home/plan.md": "x", "Home/In/a.md": "y" });
    fake.store.set("files:start:pins", { v: 1, items: [{ path: "Home/plan.md", kind: "file" }, { path: "Home/In", kind: "dir" }] });
    await worker["files.rename.v1"]({ path: "Home", name: "House" }, fake.ctx);
    expect(fake.store.get("files:start:pins")).toEqual({ v: 1, items: [{ path: "House/plan.md", kind: "file" }, { path: "House/In", kind: "dir" }] });
  });
});

describe("back and forward", () => {
  const start: Stop = { t: "start" }, a: Stop = { t: "folder", folder: "a" }, b: Stop = { t: "folder", folder: "a/b" };
  it("notes each place once, and drops what lay ahead when the person goes another way", () => {
    let trail = [start, start, a, b].reduce((t, s) => visit(t, s), NO_TRAIL);
    expect(trail.stops).toHaveLength(3);
    trail = visit(trail, a, 1);
    expect(trail).toMatchObject({ at: 1 });
    expect(trail.stops).toHaveLength(3);
    trail = visit(trail, { t: "start", of: "picture" });
    expect(trail.stops.map(stopName)).toEqual(["Start page", "a", "Pictures"]);
  });
  it("leaves out a folder that is gone, and stays where it was", () => {
    const trail = visit(visit(visit(NO_TRAIL, start), a), b), less = without(trail, 1);
    expect(less.stops[less.at]).toBe(b);
    expect(less.stops).toHaveLength(2);
  });
});

describe("go to folder", () => {
  const folders = ["Studio", "Studio/Contracts", "Studio/Contracts/Old", "Home/Contacts", "Archive/Studio contracts 2019", "Übungen/März"];
  const names = (typed: string, lately: string[] = []) => findFolders(folders, typed, lately).map((f) => f.path);
  it("finds a folder by parts of its path, its own name before what lies in it", () => {
    expect(names("stu con")).toEqual(["Studio/Contracts", "Archive/Studio contracts 2019", "Studio/Contracts/Old"]);
    expect(names("studio")[0]).toBe("Studio");
    expect(names("con")[0]).toBe("Home/Contacts");
    expect(names("con", ["Studio/Contracts"])[0]).toBe("Studio/Contracts");
    expect(names("ubu/mar")).toEqual(["Übungen/März"]);
    expect(names("nothing")).toEqual([]);
  });
  it("shows what was visited lately before anything is typed, and says where the letters stand", () => {
    expect(names("", ["Home/Contacts"])).toEqual(["Home/Contacts"]);
    expect(findFolders(folders, "stu con")[0]?.marks).toEqual([[0, 3], [7, 10]]);
  });
  it("leads to the top of the workspace: under what was visited, and by its name", () => {
    const paths = (typed: string) => withTop(findFolders(folders, typed, ["Studio"]), typed).map((f) => f.path);
    expect(paths("")).toEqual(["Studio", ""]);
    expect(paths("Work")).toEqual([""]);
    expect(paths("stu con")).not.toContain("");
  });
});

describe("what is in here", () => {
  const files = [fact("a.mp4", 600), fact("b.png", 300), fact("c.png", 95), fact("d.md", 5), fact("e", 0)];
  it("adds up each kind, and draws none too thin to press", () => {
    const sums = sumKinds(files), wide = widths(sums);
    expect(sums.map((s) => [s.kind, s.files, s.size])).toEqual([["video", 1, 600], ["picture", 2, 395], ["document", 1, 5], ["other", 1, 0]]);
    expect(Math.min(...wide)).toBe(1.5);
    expect(wide.reduce((n, w) => n + w, 0)).toBeCloseTo(100);
  });
  it("is kept and read back, and nothing is made of what cannot be read", () => {
    const counted = countedOf(files, ["x", "y"], false, NOW, 40, "t");
    expect(readCounted(JSON.parse(JSON.stringify({ v: 1, ...counted })))).toEqual(counted);
    expect(readCounted({ v: 2 })).toBeUndefined();
    expect(totalWords(counted)).toBe("5 files in 2 folders, 1000 B in all");
  });
  it("puts the newest under their days and says how things stand", () => {
    const days = byDay([fact("a", 1, -1), fact("b", 1, 0.1), fact("c", 1, 1), fact("d", 1, 3), fact("e", 1, 40)], clock);
    expect(days.map((d) => [d.label, d.files.length])).toEqual([["Today", 2], ["Yesterday", 1], ["Wednesday", 1], ["16 Nov", 1]]);
    expect(headline(countedOf([fact("a"), fact("b", 1, 2)], [], false, NOW), clock)).toBe("1 file changed today");
    expect(headline(countedOf([fact("b", 1, 2)], [], false, NOW), clock)).toBe("1 file changed in the last 7 days");
    expect(headline(countedOf([fact("b", 1, 30)], [], false, NOW), clock)).toBe("Nothing changed in the last 7 days");
  });
});

describe("the count", () => {
  const disk: Record<string, { name: string; kind: string; size: number; hidden?: boolean }[]> = {
    "": [{ name: "a.md", kind: "file", size: 10 }, { name: ".x", kind: "file", size: 9, hidden: true }, { name: "Pics", kind: "dir", size: 0 }, { name: "node_modules", kind: "dir", size: 0 }],
    Pics: [{ name: "b.png", kind: "file", size: 90 }], node_modules: [{ name: "z.js", kind: "file", size: 1 }],
  };
  const make = (more: Partial<CountIo> = {}) => {
    const saved: unknown[] = [], state = { now: NOW };
    const count = new Count({
      list: async (folder) => ({ entries: (disk[folder] ?? []).map((e) => ({ hidden: false, blocked: false, mtime: NOW, ...e, path: folder ? `${folder}/${e.name}` : e.name })) }),
      rest: async () => {}, load: async () => saved.at(-1), save: async (v) => { saved.push(v); }, now: () => state.now, ...more,
    });
    return { count, saved, state };
  };
  it("walks everything but hidden files and program folders, and keeps the result with its time", async () => {
    const { count, saved } = make();
    await count.look();
    expect(count.state).toMatchObject({ counting: false, whole: true, counted: { at: NOW, files: 2, size: 100, folders: ["Pics"], partly: false } });
    expect(saved).toHaveLength(1);
  });
  it("holds for a while, and not after something changed", async () => {
    const { count, saved, state } = make();
    await count.look();
    state.now += FRESH_MS - 1; await count.look();
    expect(saved).toHaveLength(1);
    tellOwn({ did: "wrote", path: "a.md" }); await count.look();
    expect(saved).toHaveLength(2);
    state.now += OLD_MS + 1; await count.look();
    expect(saved).toHaveLength(3);
    expect(holdsFor(20_000)).toBe(OLD_MS);
  });
  it("does not trust a kept result when the top folder is another", async () => {
    const { count, saved } = make(), top = [{ name: "a.md", kind: "file", size: 10, mtime: NOW }];
    await count.look();
    await count.top([...top, { name: "Pics", kind: "dir", size: 0, mtime: 5 }, { name: "node_modules", kind: "dir", size: 0, mtime: NOW }]);
    expect(saved).toHaveLength(2);
    expect(topOf(top)).toBe(topOf([...top, { name: ".y", kind: "file", size: 1, hidden: true }]));
  });
  it("says so when the workspace cannot be read, and counts again when asked", async () => {
    let broken = true;
    const { count } = make({ list: async () => { if (broken) throw new Error("no"); return { entries: [] }; } });
    await count.look();
    expect(count.state).toMatchObject({ counting: false, failed: expect.any(Error) });
    broken = false; await count.run();
    expect(count.state).toMatchObject({ failed: undefined, counted: { files: 0 } });
  });
});

it("reads the choices, and hides and shows a part", () => {
  expect(readPrefs(undefined)).toEqual({ opens: "start", hidden: ["checkpoints"] });
  expect(readPrefs({ opens: "last", hidden: ["space", "nonsense"] })).toEqual({ opens: "last", hidden: ["space"] });
  expect(togglePart(readPrefs(undefined), "checkpoints", true).hidden).toEqual([]);
});

it("takes the first lines of a page and the first cells of a table for a small preview", () => {
  expect(firstLines("---\ntitle: x\n---\n# A **plan**\n\n- [ ] See [Omar](x.md)\n\n```\n", true)).toEqual([{ text: "A plan", as: "h" }, { text: "See Omar", as: "li" }]);
  expect(firstLines("\n\tif (a) {\n\n", false)).toEqual([{ text: "  if (a) {" }]);
  expect(firstCells('Item,"A, b",c,d,e\n\n1,2,3', false)).toEqual([["Item", "A, b", "c", "d"], ["1", "2", "3"]]);
});

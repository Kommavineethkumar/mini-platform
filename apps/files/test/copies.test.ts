// Clear out copies (Labs): which file stays and why, what links to what, what is called the same or alike, and that one file of every
// set always stays.
import { describe, expect, it } from "vitest";
import { undoJob, type JobSteps, type JobWatch } from "../src/pick/job";
import { ALIKE, alike, alikePictures, closeAlike, closeSize, DRAWN, likeness, PICTURE_LIMITS, printOf, shrinkTo, type PictureIo } from "../src/copies/alike";
import { linksOf, namesOf, pointsTo, relativeFrom } from "../src/copies/links";
import { choiceOf, clearSets, clearWords, freedBy, goingOf, keepInstead, planAlike, planSame, saidOf, seenAs, setGoes, skipSet, tickSet, type Choice, type CopySet } from "../src/copies/plan";
import { runClear, type Look } from "../src/copies/run";
import { sameFiles, SAME_LIMITS, type SameIo } from "../src/copies/same";
import { scan, type ScanIo } from "../src/copies/scan";
import { copySign, markedAsCopy, plainName, rank, saysSomething, whyKeep, type CopyFile } from "../src/copies/which";

const DAY = 86_400_000;
const file = (path: string, day = 1, size = 5000): CopyFile => ({ path, size, mtime: day * DAY });
const set = (...files: CopyFile[]): CopySet => ({ id: files[0]?.path ?? "", kind: "same", files });
const nobody = { linkedFrom: () => [] };
const best = (...files: CopyFile[]) => { const keep = rank(files, nobody)[0] as CopyFile; return [keep.path, whyKeep(keep, files, nobody)]; };

describe("which one to keep", () => {
  it("reads the signs of a copy, and leaves ordinary names alone", () => {
    expect(["Plan copy", "Plan copy 2", "Copy of Plan", "Plan (1)", "Plan - Copy", "logo_old", "backup 2026-10-03", "Price list (copy)", "Old versions"].map(copySign))
      .toEqual(["copy", "copy", "copy", "(1)", "copy", "old", "backup", "copy", "old"]);
    expect(["Copywriting", "Old Town walk", "Threshold", "Plan 2", "Copy deck for the site", "Goldmine", "Invoice (2026)"].map(copySign)).toEqual(Array(7).fill(undefined));
    expect(markedAsCopy("a/Plan 2.md")).toBeUndefined();
    expect(markedAsCopy("a/Plan 2.md", "", ["Plan.md"])).toEqual({ sign: "2" });
    expect(markedAsCopy("Downloads/x.pdf")).toEqual({ sign: "Downloads", folder: "Downloads" });
    // The folder that is looked through says nothing about the files in it.
    expect(markedAsCopy("Downloads/x.pdf", "Downloads")).toBeUndefined();
    expect(["Plan (1).md", "Plan copy.md", "Copy of Plan.md", "plan.md"].map(plainName)).toEqual(Array(4).fill("plan.md"));
    expect(["Stall front.jpg", "Café menu.pdf"].every(saysSomething)).toBe(true);
    expect(["IMG_2041.jpg", "DSC0012.JPG", "Screenshot 2026-10-01 at 9.12.png", "8f3a90c2-11aa.pdf", "20261003.jpg", "untitled.txt"].some(saysSomething)).toBe(false);
  });
  it("goes by copy names, then a clear name, then age, then depth", () => {
    expect(best(file("Old/Plan.md", 1), file("Plan.md", 9))).toEqual(["Plan.md", "The other is in “Old”"]);
    expect(best(file("Plan (1).md", 1), file("Plan.md", 9))).toEqual(["Plan.md", "The other has “(1)” in its name"]);
    expect(best(file("Plan (1).md", 1), file("Downloads/Plan.md"), file("Plan.md", 9))).toEqual(["Plan.md", "The others look like copies"]);
    expect(best(file("a/IMG_2041.jpg", 1), file("b/Stall front.jpg", 9))).toEqual(["b/Stall front.jpg", "The clearer name"]);
    expect(best(file("a/b/Menu.pdf", 2), file("a/Autumn menu.pdf", 9))).toEqual(["a/b/Menu.pdf", "The older one"]);
    expect(best(file("a/b/Menu.pdf"), file("a/Menu.pdf"))).toEqual(["a/Menu.pdf", "Nearest the top folder"]);
    expect(best(file("a/Menu.pdf"), file("b/Menu.pdf"))).toEqual(["a/Menu.pdf", "No clear difference"]);
  });
  it("does not go by a time it does not know", () => {
    expect(best({ path: "deep/er/Menu.pdf", size: 9, mtime: 5 * DAY }, { path: "Menu.pdf", size: 9 })).toEqual(["Menu.pdf", "Nearest the top folder"]);
  });
});

describe("what links to what", () => {
  const all = ["Plan.md", "My plan.md", "Trip/Plan.md", "Trip/photos/stall front.jpg", "Old/stall front.jpg", "Menu & drinks.pdf", "Trip/map.png", "Other/map.png", "Trip/list.csv"];
  const to = (text: string, doc = "Trip/Plan.md") => pointsTo(text, doc, namesOf(all));
  it("follows a written path from the note's own folder, spaces and all", () => {
    expect(relativeFrom("Trip", "Old/stall front.jpg")).toBe("../Old/stall front.jpg");
    expect(to("![](photos/stall%20front.jpg)")).toEqual([["Trip/photos/stall front.jpg"]]);
    expect(to("see [it](<../Old/stall front.jpg>)")).toEqual([["Old/stall front.jpg"]]);
    expect(to('<img src="./map.png">')).toEqual([["Trip/map.png"]]);
    expect(to('<a href="../Menu%20&amp;%20drinks.pdf">')).toEqual([["Menu & drinks.pdf"]]);
    expect(to("Trip/photos/stall front.jpg", "Plan.md")).toEqual([["Trip/photos/stall front.jpg"]]);
    expect(to("a web page: https://example.com/map.png")).toEqual([]);
  });
  it("takes a bare name to mean the file beside the note, or says that several fit", () => {
    expect(to("the map is map.png.")).toEqual([["Trip/map.png"]]);
    expect(to("name,file\nfront,stall front.jpg\n", "Trip/list.csv")).toEqual([["Trip/photos/stall front.jpg", "Old/stall front.jpg"]]);
    expect(to("old-map.png and map.png.zip")).toEqual([]);
  });
  it("reads the longest name, titles in double brackets, and never the note itself", () => {
    expect(to("read My plan.md first", "Trip/list.csv")).toEqual([["My plan.md"]]);
    expect(to("[[My plan|the plan]] and [[Trip/Plan#Day one]]", "Plan.md")).toEqual([["My plan.md"], ["Trip/Plan.md"]]);
    expect(to("this is Plan.md")).toEqual([]);
  });
  it("lets a bare name that fits only copies of one set be met by either", () => {
    const said = [{ doc: "n.md", to: [["a/x.pdf", "b/x.pdf"]] }];
    expect([...linksOf(said, () => "one")]).toEqual([]);
    expect([...linksOf(said, (path) => path)]).toEqual([["a/x.pdf", ["n.md"]], ["b/x.pdf", ["n.md"]]]);
  });
});

describe("the plan", () => {
  const plan = (sets: CopySet[], links: Record<string, string[]>) => planSame(sets, new Map(Object.entries(links)), "");
  it("keeps the linked copy although everything else speaks for the other, and both when both are linked", () => {
    const menu = set(file("Menu.pdf", 1), file("Old/Menu copy.pdf", 9));
    expect(plan([menu], { "Old/Menu copy.pdf": ["Plan.md"] }).get("Menu.pdf")).toEqual({ keep: "Old/Menu copy.pdf", go: new Set(["Menu.pdf"]) });
    const both = new Map([["Menu.pdf", ["A.md"]], ["Old/Menu copy.pdf", ["B.md"]]]), choice = planSame([menu], both, "").get("Menu.pdf") as Choice;
    expect(choice).toEqual({ keep: "Menu.pdf", go: new Set() });
    expect(saidOf(menu, menu.files[1] as CopyFile, choice, choice, both, new Set(), "")).toEqual({ text: "Linked from B.md, so it stays too" });
  });
  it("clears a whole copied folder: a link in a note that goes too holds nothing back", () => {
    const sets = [set(file("Trip/Plan.md"), file("Trip copy/Plan.md")), set(file("Trip/map.png"), file("Trip copy/map.png"))];
    const made = plan(sets, { "Trip/map.png": ["Trip/Plan.md"], "Trip copy/map.png": ["Trip copy/Plan.md"] });
    expect([...goingOf(sets, made)]).toEqual(["Trip copy/Plan.md", "Trip copy/map.png"]);
    // With one more line in the copied note it is a note of its own, and its map stays with it.
    expect([...goingOf([sets[1] as CopySet], plan([sets[1] as CopySet], { "Trip/map.png": ["Trip/Plan.md"], "Trip copy/map.png": ["Trip copy/Plan.md"] }))]).toEqual([]);
  });
  it("never leaves a staying note with a link to a file that goes, also when notes link to each other", () => {
    // Every way four files can point to each other, in two sets.
    const sets = [set(file("a/one.md", 3), file("b/one.md", 1)), set(file("a/two.md", 1), file("b/two.md", 3))], paths = sets.flatMap((s) => s.files.map((f) => f.path));
    for (let mask = 0; mask < 1 << 12; mask++) {
      const links = new Map<string, string[]>();
      let bit = 0;
      for (const from of paths) for (const at of paths) if (from !== at && mask & (1 << bit++)) links.set(at, [...(links.get(at) ?? []), from]);
      const choices = planSame(sets, links, ""), going = goingOf(sets, choices);
      for (const path of going) expect((links.get(path) ?? []).filter((doc) => !going.has(doc))).toEqual([]);
      for (const one of sets) expect(one.files.some((f) => !going.has(f.path))).toBe(true);
    }
  });
  it("always keeps one of every set, whatever is pressed", () => {
    const three = set(file("a"), file("b"), file("c"));
    let choice: Choice = { keep: "a", go: new Set(["b", "c"]) }, seed = 7;
    for (let i = 0; i < 2000; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const path = ["a", "b", "c", "elsewhere"][seed % 4] ?? "", way = (seed >> 8) % 5;
      choice = way === 0 ? keepInstead(three, choice, path) : way === 1 ? setGoes(three, choice, path, true) : way === 2 ? setGoes(three, choice, path, false) : way === 3 ? tickSet(three, choice, () => false) : skipSet(choice);
      const [clear] = clearSets([three], [], new Map([["a", choice]]));
      expect(choice.go.has(choice.keep)).toBe(false);
      if (clear) expect(clear.files.filter((f) => !f.goes).length).toBeGreaterThan(0);
    }
    // A choice that asks for the kept one to go, or keeps a file that is not there, is put right.
    expect(choiceOf(three, new Map([["a", { keep: "b", go: new Set(["a", "b", "c"]) }]])).go).toEqual(new Set(["a", "c"]));
    expect(choiceOf(three, new Map([["a", { keep: "gone", go: new Set(["a", "b", "c"]) }]]))).toEqual({ keep: "a", go: new Set(["b", "c"]) });
  });
  it("another choice trades places, and ticks nothing in a set that was left alone", () => {
    const two = set(file("a"), file("b"));
    expect(keepInstead(two, { keep: "a", go: new Set(["b"]) }, "b")).toEqual({ keep: "b", go: new Set(["a"]) });
    expect(keepInstead(two, { keep: "a", go: new Set() }, "b")).toEqual({ keep: "b", go: new Set() });
  });
  it("ticks no look-alike, keeps the largest, and holds a picture that has exact copies of its own", () => {
    const same = set(file("a/big.jpg"), file("b/big.jpg")), like: CopySet = { id: "like", kind: "alike", files: [{ ...file("small.jpg", 1, 900), w: 800, h: 600 }, { ...file("a/big.jpg"), w: 4000, h: 3000 }] };
    const first = planAlike(like, new Map(), "");
    expect(first).toEqual({ keep: "a/big.jpg", go: new Set() });
    // The person keeps the other exact copy and the small picture, and ticks the big one: its last copy still stays.
    const choices = new Map<string, Choice>([[same.id, { keep: "b/big.jpg", go: new Set(["a/big.jpg"]) }], ["like", { keep: "small.jpg", go: new Set(["a/big.jpg"]) }]]);
    expect(seenAs(like, [same], choices).map((one) => [one.file.path, one.held])).toEqual([["small.jpg", false], ["b/big.jpg", true]]);
    expect(clearSets([same], [like], choices).flatMap((s) => s.files.filter((f) => f.goes).map((f) => f.path))).toEqual(["a/big.jpg"]);
  });
  it("says exactly what the button will do", () => {
    expect([clearWords(1, 0), clearWords(23, 0), clearWords(2, 2), clearWords(5, 2), clearWords(0, 0)]).toEqual(["Move 1 copy to Trash", "Move 23 copies to Trash", "Move 2 pictures to Trash", "Move 5 files to Trash", "Move copies to Trash"]);
    expect(freedBy(clearSets([set(file("a"), file("b"), file("c"))], [], new Map([["a", { keep: "a", go: new Set(["b", "c"]) }]])))).toEqual({ count: 2, bytes: 10_000 });
  });
});

describe("the job", () => {
  const disk = () => {
    const files = new Map<string, { size: number; mtime?: number }>(), trash = new Map<string, { path: string; was: { size: number; mtime?: number } }>();
    const no = async () => { throw new Error("not used"); };
    const steps: JobSteps = {
      move: no, copy: no, rename: no,
      trash: async (path) => { const was = files.get(path); if (!was) throw new Error("gone"); files.delete(path); const id = `t${trash.size}`; trash.set(id, { path, was }); return { item: { id, from: path } }; },
      restore: async (id) => { const item = trash.get(id); if (!item) throw new Error("gone"); files.set(item.path, item.was); return { from: item.path, path: item.path }; },
    };
    const look: Look = async (path) => { const at = files.get(path); return at ? { exists: true, ...at } : { exists: false, size: 0 }; };
    return { files, steps, look };
  };
  const watch = (go = () => true): JobWatch => ({ go, progress: () => {}, moved: () => {}, words: (e) => (e as Error).message });
  const sets = () => clearSets([set(file("a1"), file("a2"), file("a3")), set(file("b1"), file("b2"))], [], new Map([["a1", { keep: "a1", go: new Set(["a2", "a3"]) }], ["b1", { keep: "b1", go: new Set(["b2"]) }]]));
  const filled = () => { const d = disk(); for (const path of ["a1", "a2", "a3", "b1", "b2"]) d.files.set(path, { size: 5000, mtime: DAY }); return d; };

  it("moves the copies, and one Undo puts every one back", async () => {
    const d = filled(), out = await runClear(sets(), d.steps, d.look, watch());
    expect([...d.files.keys()]).toEqual(["a1", "b1"]);
    expect(out).toMatchObject({ kind: "trash", total: 3, failed: [], stopped: false });
    await undoJob(out, d.steps, watch());
    expect([...d.files.keys()].sort()).toEqual(["a1", "a2", "a3", "b1", "b2"]);
  });
  it.each([
    ["the kept file is gone", (f: Map<string, { size: number; mtime?: number }>) => { f.delete("a1"); }, "This set was left alone. The one to keep, a1, is no longer there."],
    ["the kept file changed", (f: Map<string, { size: number; mtime?: number }>) => { f.set("a1", { size: 5001, mtime: DAY }); }, "This set was left alone. The one to keep, a1, changed since Files looked."],
    ["a copy was written to, at the same size", (f: Map<string, { size: number; mtime?: number }>) => { f.set("a2", { size: 5000, mtime: 2 * DAY }); }, "This set was left alone. It changed since Files looked, so it may not be a copy any more."],
  ])("leaves a set alone when %s, and still does the others", async (_name, change, why) => {
    const d = filled();
    change(d.files);
    const before = [...d.files.keys()].filter((path) => path.startsWith("a"));
    const out = await runClear(sets(), d.steps, d.look, watch());
    expect([...d.files.keys()].filter((path) => path.startsWith("a"))).toEqual(before);
    expect(d.files.has("b2")).toBe(false);
    expect(out.failed).toEqual([{ path: "a2", why }, { path: "a3", why }]);
  });
  it("looks again before each file, so a kept file that goes away halfway saves the rest", async () => {
    const d = filled(), out = await runClear(sets(), { ...d.steps, trash: async (path) => { const done = await d.steps.trash(path); d.files.delete("a1"); return done; } }, d.look, watch());
    expect(out.done.map((one) => one.from)).toEqual(["a2", "b2"]);
    expect(d.files.has("a3")).toBe(true);
  });
  it("refuses a set handed in with nothing that stays, or whose kept file goes in another set", async () => {
    const d = filled(), all = (paths: string[], go: string[]) => ({ files: paths.map((path) => ({ ...file(path), goes: go.includes(path) })) });
    const out = await runClear([all(["a1", "a2"], ["a1", "a2"]), all(["a3", "b1"], ["b1"]), all(["a3", "b2"], ["a3"])], d.steps, d.look, watch());
    expect([...d.files.keys()]).toEqual(["a1", "a2", "b1", "b2"]);
    expect(out.failed.map((one) => one.path)).toEqual(["a1", "a2", "b1"]);
  });
  it("stops between files", async () => {
    const d = filled();
    let n = 0;
    expect(await runClear(sets(), d.steps, d.look, watch(() => n++ < 1))).toMatchObject({ stopped: true, done: [{ from: "a2" }] });
  });
});

describe("exactly the same", () => {
  const io = (contents: Record<string, string>, read: string[] = []): SameIo => ({ stopped: () => false, piece: async (path, offset, length) => { read.push(`${path}@${offset}`); const all = contents[path] ?? ""; return { data: all.slice(offset, offset + length), size: all.length }; } });
  const files = (contents: Record<string, string>) => Object.entries(contents).map(([path, text]) => ({ path, size: text.length }));
  const small = { ...SAME_LIMITS, first: 4, piece: 8, least: 10 };
  it("reads a piece at a time and leaves a file as soon as nothing is like it", async () => {
    const contents = { a: "aaaabbbbccccddddeeee", b: "aaaabbbbccccddddeeee", c: "aaaabbbbccccddddeeeX", d: "Xaaabbbbccccddddeeee" }, read: string[] = [];
    const out = await sameFiles(files(contents), io(contents, read), small);
    expect(out.sets.map((copies) => copies.map((one) => one.path))).toEqual([["a", "b"]]);
    expect(read.filter((at) => at.startsWith("d"))).toEqual(["d@0"]);
    expect(read.filter((at) => at.startsWith("a"))).toEqual(["a@0", "a@4", "a@12"]);
  });
  it("compares tiny files only when their names say they are one, and empty ones never", async () => {
    const contents = { "Monday.md": "# Notes", "Tuesday.md": "# Notes", "Plan.md": "# Plan!", "x/Plan (1).md": "# Plan!", "e1": "", "e2": "" };
    expect((await sameFiles(files(contents), io(contents), small)).sets.map((copies) => copies.map((one) => one.path))).toEqual([["Plan.md", "x/Plan (1).md"]]);
  });
  it("counts what is too big, not reached, or another size by now", async () => {
    const contents = { a: "a".repeat(50), b: "a".repeat(50), c: "c".repeat(20), d: "c".repeat(20), e: "e".repeat(12), f: "e".repeat(12) };
    expect(await sameFiles(files(contents), io(contents), { ...small, file: 40, total: 20 })).toMatchObject({ sets: [], big: 2, left: 4 });
    expect(await sameFiles(files(contents), { ...io(contents), stopped: () => true }, small)).toMatchObject({ sets: [], left: 6 });
    // Shrunk since the listing: both would read as nothing at the end, which is not the same as equal.
    expect(await sameFiles([{ path: "a", size: 60 }, { path: "b", size: 60 }], io(contents), small)).toMatchObject({ sets: [], unread: 2 });
    expect(await sameFiles(files(contents), io(contents), { ...small, sets: 1 })).toMatchObject({ more: 2, sets: [[{ path: "a" }, { path: "b" }]] });
  });
});

// Made-up photos: a scene is a colour for every point, so the same scene can be taken again from a little further along, at any size.
type Scene = (x: number, y: number) => [number, number, number];
const scene = (seed: number, shift = 0, person = 0.42): Scene => (px, y) => {
  const x = px + shift, wave = (a: number, b: number) => Math.sin(x * a + seed) * Math.cos(y * b + seed * 2);
  let [r, g, b] = y < 0.45 ? [120 + 90 * y, 160 + 60 * y, 215] : [150 + 40 * wave(30, 41), 130 + 35 * wave(23, 37), 105];
  const house = Math.floor(x * 9), top = 0.18 + 0.2 * Math.abs(Math.sin(house * 7.3 + seed));
  if (y > top && y < 0.6) { [r, g, b] = [170 + 50 * Math.sin(house + seed), 130 + 40 * Math.cos(house * 3), 110]; if ((x * 9) % 1 > 0.3 && (x * 9) % 1 < 0.55 && (y * 14) % 1 > 0.4) [r, g, b] = [60, 70, 90]; }
  if (Math.abs(px - person) < 0.03 && y > 0.5 && y < 0.92) [r, g, b] = [40, 55, 110];
  return [r, g, b];
};
const taken = (of: Scene, w: number, h: number, noise = 0) => {
  const out = new Float32Array(w * h * 4);
  let seed = 11;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const jolt = noise * ((seed / 2147483648) * 2 - 1), at = (y * w + x) * 4, [r, g, b] = of((x + 0.5) / w, (y + 0.5) / h);
    out[at] = r + jolt; out[at + 1] = g + jolt; out[at + 2] = b + jolt;
  }
  return out;
};

/** An export: the photo made smaller, every pixel counted, then squeezed. */
const exported = (of: Scene, w: number, h: number, noise = 0) => shrinkTo(taken(of, 480, 320, 6), 480, 320, w, h).map((v, i) => v + noise * Math.sin(i * 12.9898) );

describe("pictures that look alike", () => {
  const print = (of: Scene, w: number, h: number, noise = 0) => printOf(shrinkTo(taken(of, w, h, noise), w, h, DRAWN, DRAWN), w, h);
  const photo = print(scene(1), 480, 320, 6);
  it("makes a picture smaller with every pixel counted once", () => {
    const flat = shrinkTo(new Float32Array(7 * 5 * 4).fill(90), 7, 5, 3, 2);
    for (let i = 0; i < flat.length; i++) if (i % 4 < 3) expect(flat[i]).toBeCloseTo(90, 3);
    const row = new Float32Array(3 * 4); row[0] = 30; row[4] = 60; row[8] = 90;
    const half = shrinkTo(row, 3, 1, 2, 1);
    expect(half[0]).toBeCloseTo(40, 3); // all of the first and half of the second
    expect(half[4]).toBeCloseTo(80, 3);
  });
  it("puts a photo and its smaller, noisier saves together", () => {
    for (const [w, h] of [[360, 240], [240, 160], [150, 100]] as const) expect(alike(photo, printOf(shrinkTo(exported(scene(1), w, h, 12), w, h, DRAWN, DRAWN), w, h))).toBe(true);
  });
  it("keeps other photos of the same scene apart: a step to the side, or someone who moved", () => {
    for (const shift of [0.01, 0.02, 0.05, 0.2]) expect(alike(photo, print(scene(1, shift), 480, 320, 6))).toBe(false);
    for (const person of [0.45, 0.5, 0.8]) expect(alike(photo, print(scene(1, 0, person), 480, 320, 6))).toBe(false);
    expect(alike(photo, print(scene(4), 480, 320, 6))).toBe(false);
  });
  it("keeps another shape, a grey version, an empty page and an icon apart", () => {
    const grey: Scene = (x, y) => { const [r, g, b] = scene(1)(x, y), l = 0.299 * r + 0.587 * g + 0.114 * b; return [l, l, l]; };
    expect(likeness(photo, print(scene(1), 480, 300)).shape).toBe(false);
    expect(alike(photo, print(grey, 480, 320))).toBe(false);
    const page = print(() => [250, 250, 250], 400, 300, 1);
    expect(alike(page, page)).toBe(false);
    expect(alike(print(scene(1), 60, 40), print(scene(1), 60, 40))).toBe(false);
    expect(ALIKE.follow).toBeGreaterThan(0.97);
  });
  it("looks again, larger, at what passed: one other mark on a page tells two bills apart", () => {
    const bill = (mark: number): Scene => (x, y) => ((y * 26) % 1 > 0.6 && x > 0.1 && x < 0.9 && (x * 60) % 1 > 0.5) || (Math.abs(x - mark) < 0.004 && Math.abs(y - 0.88) < 0.004) ? [20, 20, 20] : [255, 255, 255];
    const a = bill(0.7), b = bill(0.73), size = closeSize({ w: 1200, h: 900 }, { w: 1000, h: 750 });
    expect(size).toEqual({ w: 512, h: 384 });
    expect(alike(print(a, 600, 450), print(b, 600, 450))).toBe(true);
    expect(closeAlike(taken(a, 512, 384), taken(b, 512, 384), 512, 384)).toBe(false);
    expect(closeAlike(taken(a, 512, 384), taken(a, 512, 384, 12).map((v) => v * 0.96), 512, 384)).toBe(true);
  });
  const io = (pictures: Record<string, [Scene, number, number]>, asked: string[] = []): PictureIo => ({ stopped: () => false, draw: async (path, w, h) => {
    const found = pictures[path]; asked.push(path);
    if (!found) throw new Error("no picture");
    return { rgba: shrinkTo(exported(found[0], found[1], found[2]), found[1], found[2], w, h), w: found[1], h: found[2] };
  } });
  const pictures: Record<string, [Scene, number, number]> = { "small.jpg": [scene(1), 240, 160], "big.jpg": [scene(1), 480, 320], "step.jpg": [scene(1, 0.03), 480, 320], "other.jpg": [scene(4), 480, 320] };
  const listed = [...Object.keys(pictures), "broken.jpg"].map((path) => ({ path, size: 1000 }));
  it("makes sets around the largest picture, and counts what it could not look at", async () => {
    const out = await alikePictures(listed, io(pictures));
    expect(out.sets.map((one) => one.map((p) => `${p.path} ${p.w}`))).toEqual([["big.jpg 480", "small.jpg 240"]]);
    expect(out).toMatchObject({ looked: 5, left: 1, stopped: false });
  });
  it("keeps to its limits and stops when told", async () => {
    const asked: string[] = [];
    expect(await alikePictures([{ path: "big.jpg", size: PICTURE_LIMITS.file + 1 }, ...listed], io(pictures, asked), { ...PICTURE_LIMITS, count: 1 })).toMatchObject({ sets: [], looked: 1, left: 5 });
    expect(asked).toEqual(["small.jpg"]);
    let n = 0;
    expect(await alikePictures(listed, { ...io(pictures), stopped: () => n++ > 1 })).toMatchObject({ sets: [], stopped: true });
  });
});

describe("the whole look", () => {
  const io = (contents: Record<string, string>, over: Partial<ScanIo> = {}): ScanIo => ({
    stopped: () => false, step: () => {}, text: async (path) => contents[path] ?? "",
    piece: async (path, offset, length) => ({ data: (contents[path] ?? "").slice(offset, offset + length), size: (contents[path] ?? "").length }),
    list: async (folder) => {
      const lead = folder ? `${folder}/` : "", names = new Set(Object.keys(contents).filter((path) => path.startsWith(lead)).map((path) => path.slice(lead.length).split("/")[0] ?? ""));
      return { entries: [...names].map((name) => { const path = lead + name, text = contents[path]; return { path, name, kind: text === undefined ? "dir" : "file", size: text?.length ?? 0, mtime: DAY, hidden: false, blocked: false }; }) };
    }, ...over,
  });
  const BIG = "x".repeat(3000);
  it("leaves out a program's folder and a photo library, and is careful when the folder itself is one", async () => {
    const contents = { "a.pdf": BIG, "app/package.json": "{}", "app/a.js": BIG, "app/b.js": BIG, "Pictures.photoslibrary/x/1.jpg": BIG };
    const out = await scan("", io(contents));
    expect(out).toMatchObject({ whole: 2, careful: false, sets: [] });
    expect(out.files.map((one) => one.path)).toEqual(["a.pdf"]);
    expect(await scan("app", io(contents))).toMatchObject({ careful: true, sets: [{ files: [{ path: "app/a.js", mtime: DAY }, { path: "app/b.js" }] }] });
  });
  it("finds what the notes link to, and says so when it had to stop before that", async () => {
    const contents = { "a.pdf": BIG, "old/a.pdf": BIG, "Plan.md": "see [it](old/a.pdf)" };
    expect([...(await scan("", io(contents))).links]).toEqual([["old/a.pdf", ["Plan.md"]]]);
    let clock = 0;
    expect(await scan("", io(contents, { now: () => clock, step: (at) => { if (at === "links") clock += 60_000; } }))).toMatchObject({ blind: false });
    clock = 0;
    const many = { ...contents, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`n${i}.md`, "hello"])) };
    expect(await scan("", io(many, { now: () => clock, step: (at) => { if (at === "links") clock += 60_000; } }))).toMatchObject({ blind: true, sets: [{}] });
  });
});

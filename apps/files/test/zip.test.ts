// Look inside a zip (Labs): reading, naming, comparing, unpacking and making, against zips built to do harm.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contents, crc32, dosTime, PROBLEMS, readAhead, readZip, wholeOf, ZIP_LIMITS } from "../src/zip/format";
import { whatIsHere, type HereSteps } from "../src/zip/here";
import { dosStamp, MAKE_LIMITS, pack, planPack, zipName, type PackSteps } from "../src/zip/make";
import { layOut, safePath, type Layout } from "../src/zip/paths";
import { rowsOf, treeOf } from "../src/zip/rows";
import { unpack, WRITE_PIECE, type Goal } from "../src/zip/unpack";
import { addLabel, hereLines, insideLine, madeWords, unpackedWords } from "../src/zip/words";
import { build, sourceOf, type Part } from "./zip-build";

/** What a test is sure is there. */
function need<T>(value: T | undefined | null): T { if (value === undefined || value === null) throw new Error("not there"); return value; }
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const enc = (value: string) => new TextEncoder().encode(value);
const listOf = async (parts: readonly Part[], options?: Parameters<typeof build>[1]) => (await readZip(sourceOf(build(parts, options)))).entries;
const layoutOf = async (parts: readonly Part[], platform = "linux") => layOut(await listOf(parts), platform);
const openOf = async (parts: readonly Part[], options?: Parameters<typeof build>[1]) => { const src = sourceOf(build(parts, options)), zip = await readZip(src); return { src, zip, read: (i = 0) => wholeOf(src, zip, need(zip.entries[i]), 1e9) }; };

/** A disk in memory that takes names as macOS and Windows do: capitals make no difference. */
function disk(files: Record<string, string | Uint8Array> = {}) {
  const all = new Map<string, Uint8Array>(Object.entries(files).map(([path, data]) => [path, typeof data === "string" ? enc(data) : data])), dirs = new Set<string>(), log: string[] = [];
  const parents = (path: string) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  const folders = () => new Set([...dirs, ...[...all.keys(), ...dirs].flatMap(parents)]);
  const inside = (folder: string) => { const names = new Map<string, { name: string; kind: string; size: number; mtime: number }>(); for (const path of [...folders(), ...all.keys()]) if (path.slice(0, Math.max(0, path.lastIndexOf("/"))) === folder && path) names.set(path, { name: path.slice(path.lastIndexOf("/") + 1), kind: all.has(path) ? "file" : "dir", size: all.get(path)?.length ?? 0, mtime: 1_760_000_000_000 }); return [...names.values()]; };
  const taken = (path: string) => [...all.keys(), ...folders()].some((one) => one.toLowerCase() === path.toLowerCase());
  const steps: PackSteps & HereSteps = {
    list: async (folder) => inside(folder), names: async (folder) => inside(folder).map((row) => row.name),
    folder: async (path) => { if (taken(path)) return false; if (path.includes("/") && !folders().has(path.slice(0, path.lastIndexOf("/")))) throw new Error("no folder"); dirs.add(path); return true; },
    create: async (path, data) => { if (taken(path)) throw new Error("something already exists at that path"); if (data.length > 10 * 1024 * 1024) throw new Error("content is larger than 10 MB"); if (path.includes("/") && !folders().has(path.slice(0, path.lastIndexOf("/")))) throw new Error("no folder"); all.set(path, data); log.push(path); },
    append: async (path, data) => { all.set(path, new Uint8Array(Buffer.concat([need(all.get(path)), data]))); },
    rename: async (from, to) => { if (taken(to)) throw new Error("something already exists at the destination"); all.set(to, need(all.get(from))); all.delete(from); },
    drop: async (path) => { if (all.delete(path)) return; if (inside(path).length) throw new Error("the folder is not empty"); dirs.delete(path); },
    read: async (path, offset, length) => { const data = all.get(path); if (!data) throw new Error("not found"); return data.slice(offset, offset + length); },
    crc: async (path) => crc32(need(all.get(path))), go: () => true, words: (error) => (error as Error).message,
  };
  return { steps, all, dirs, log, paths: () => [...all.keys()].sort() };
}
const run = async (parts: readonly Part[], on = disk(), goal: Goal = { kind: "folder", beside: "", name: "Out" }, watch = { go: () => true, progress: (_: number, __: number) => {} }) => {
  const src = sourceOf(build(parts)), zip = await readZip(src), layout = layOut(zip.entries, "linux");
  return { out: await unpack(src, zip, layout, layout.items.filter((item) => !item.why), goal, true, on.steps, watch), on, layout };
};
const never = async (parts: readonly Part[]) => { const src = sourceOf(build(parts)), zip = await readZip(src); const got: number[] = []; const work = (async () => { for await (const piece of contents(src, zip, need(zip.entries[0]))) got.push(piece.length); })(); return { error: await work.then(() => "", (e: Error) => e.message), bytes: got.reduce((a, b) => a + b, 0) }; };

describe("reading the list", () => {
  it("reads names, sizes and folders from the end of the file alone, and a file when it is wanted", async () => {
    const big = new Uint8Array(3_000_000).map((_, i) => (i * 7919) >> 3), src = sourceOf(build([{ name: "big.bin", data: big, store: true }, { name: "a/", mode: 0o40755 }, { name: "a/hello.txt", data: "hello there, hello there" }]));
    const zip = await readZip(src);
    expect(src.asked).toBeLessThan(80_000);
    expect(zip.entries.map((e) => [e.raw, e.folder, e.size])).toEqual([["big.bin", false, 3_000_000], ["a/", true, 0], ["a/hello.txt", false, 24]]);
    expect(text(await wholeOf(src, zip, need(zip.entries[2]), 100))).toBe("hello there, hello there");
    expect(crc32(await wholeOf(src, zip, need(zip.entries[0]), 1e9))).toBe(crc32(big));
  });
  it("reads on when a source gives less than asked, and through a reader that holds a stretch", async () => {
    const data = build([{ name: "a.txt", data: "one ".repeat(5000) }, { name: "b.txt", data: "two", store: true }]);
    for (const src of [sourceOf(data, 700), readAhead(sourceOf(data)), readAhead(sourceOf(data), 64, 2)]) {
      const zip = await readZip(src);
      expect((await Promise.all(zip.entries.map((e) => wholeOf(src, zip, e, 1e6)))).map((b) => text(b).length)).toEqual([20_000, 3]);
    }
  });
  it("reads zip64, sizes written after the bytes, bytes in front of the zip and a comment that looks like an end", async () => {
    for (const [parts, options] of [
      [[{ name: "x.txt", data: "wide", wide: true }], { wide: true }], [[{ name: "x.txt", data: "late late late", late: true }], {}],
      [[{ name: "x.txt", data: "moved" }], { before: "#!/bin/sh\nexit\n" }], [[{ name: "x.txt", data: "wide and moved", wide: true }], { wide: true, before: "junk" }],
      [[{ name: "x.txt", data: "said" }], { comment: "PK\u0005\u0006 not the end, only words that go on for a while" }], [[{ name: "x.txt", data: "after" }], { after: "\0\0\0 bytes from a careless download" }],
    ] as [Part[], object][]) expect(text(await (await openOf(parts, options)).read())).toBe(need(parts[0]).data);
  });
  it("reads names in UTF-8, marked or not, in the old letters, and from the part that says them again", async () => {
    const old = Uint8Array.from([0x52, 0x82, 0x73, 0x75, 0x6d, 0x82, 0x2e, 0x74, 0x78, 0x74]), said = enc("Ação.txt");
    const crc = crc32(enc("A__o.txt")), extra = Uint8Array.from([0x75, 0x70, 5 + said.length, 0, 1, crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, crc >>> 24, ...said]);
    const names = (await listOf([{ name: "Größe.txt" }, { name: "Größe 2.txt", flags: 0 }, { name: old, flags: 0 }, { name: "A__o.txt", extra }, { name: "other.txt", extra }])).map((e) => e.raw);
    expect(names).toEqual(["Größe.txt", "Größe 2.txt", "Résumé.txt", "Ação.txt", "other.txt"]);
  });
  it("reads dates: the exact moment when the zip has it, else local time, else none", async () => {
    const at = Date.UTC(2026, 9, 9, 12, 30, 5), n = at / 1000, [date, time] = dosStamp(at);
    const extra = Uint8Array.from([0x55, 0x54, 5, 0, 1, n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24]);
    const [exact, local, none] = await listOf([{ name: "a", extra }, { name: "b", date, time }, { name: "c", date: 0 }]);
    expect([need(exact).mtime, need(local).mtime, need(none).mtime]).toEqual([at, at - 1000, undefined]);
    expect(dosTime(...dosStamp(new Date(1970, 0, 1).getTime()))).toBeUndefined();
  });
  it("says in words why a zip cannot be opened", async () => {
    const good = build([{ name: "a.txt", data: "hello" }]);
    const why = (data: Uint8Array) => readZip(sourceOf(data)).then(() => "", (e: Error) => e.message);
    expect(await why(new Uint8Array())).toBe(PROBLEMS.empty);
    expect(await why(enc("PK"))).toBe(PROBLEMS.cut);
    for (let end = 22; end < good.length; end++) expect([PROBLEMS.cut, PROBLEMS.damaged], `cut at ${end}`).toContain(await why(good.slice(0, end)));
    expect(await why(build([{ name: "a.txt", data: "hello" }], { count: 3 }))).toBe(PROBLEMS.damaged);
    const split = good.slice(); split[split.length - 18] = 2;
    expect(await why(split)).toBe(PROBLEMS.split);
    expect(await why(build([], {}))).toBe("");
  });
  it("never throws anything but its own words, whatever byte is wrong", async () => {
    const good = build([{ name: "a/b.txt", data: "hello hello hello" }, { name: "c.txt", data: "x", store: true, wide: true }], { wide: true });
    const known = new Set<string>(Object.values(PROBLEMS));
    for (let i = 0; i < good.length; i++) for (const value of [0, 255, (good[i] as number) ^ 1]) {
      const bad = good.slice(); bad[i] = value;
      const src = sourceOf(bad);
      try { const zip = await readZip(src); for (const entry of zip.entries) if (entry.size < 1e6) await wholeOf(src, zip, entry, 1e6); }
      catch (error) { expect(known.has((error as Error).message) || /1 GB/.test((error as Error).message), `${i}=${value}: ${error}`).toBe(true); }
    }
  }, 20_000);
  it("lists thousands of files, and refuses more than it can show", async () => {
    const entries = await listOf(Array.from({ length: 6000 }, (_, i) => ({ name: `f/${i}.txt`, data: "x", store: true })));
    expect(entries).toHaveLength(6000);
    await expect(readZip(sourceOf(build([{ name: "a" }], { count: 60_000 })))).rejects.toThrow("50,000");
  });
});

describe("bytes that lie", () => {
  it("stops a file at the size the zip says, long before a bomb is unpacked", async () => {
    const zeros = new Uint8Array(20_000_000);
    const small = await never([{ name: "a.txt", data: zeros, size: 100 }]);
    expect(small).toEqual({ error: PROBLEMS.lying, bytes: 0 });
    // Honest limits in the list do not help one that holds more: it still ends at the size it claimed.
    expect((await never([{ name: "a.txt", data: zeros, size: 19_000_000 }])).bytes).toBeLessThanOrEqual(19_000_000);
    const long = await never([{ name: "a.txt", data: "short", size: 5000 }]);
    expect(long.error).toBe(PROBLEMS.broken);
  });
  it("leaves a file that swells past reason packed", async () => {
    const zeros = new Uint8Array(ZIP_LIMITS.floor + 30_000_000), { items } = await layoutOf([{ name: "bomb.bin", data: zeros }]);
    expect(need(items[0]).why).toBe(PROBLEMS.swells);
    expect((await never([{ name: "bomb.bin", data: zeros }])).bytes).toBe(0);
    expect(need(items[0]).entry.packed * ZIP_LIMITS.ratio).toBeLessThan(need(items[0]).entry.size);
  });
  it("refuses parts that share their bytes, which is how a small zip fills a disk", async () => {
    await expect(readZip(sourceOf(build([{ name: "a.txt", data: "same bytes" }, { name: "b.txt", data: "same bytes", offsetOf: 0 }])))).rejects.toThrow(PROBLEMS.overlap);
  });
  it("notices a wrong checksum, stored or packed", async () => {
    for (const store of [true, false]) expect((await never([{ name: "a.txt", data: "hello hello", store, crc: 5 }])).error).toBe(PROBLEMS.broken);
    expect((await never([{ name: "a.txt", data: "hello", packed: Uint8Array.from([255, 255, 255]) }])).error).toBe(PROBLEMS.broken);
  });
  it("says which files need a password or are packed another way, and lists them all the same", async () => {
    const { items } = await layoutOf([{ name: "secret.pdf", data: "x", flags: 1 }, { name: "strong.pdf", data: "x", method: 99 }, { name: "odd.bin", data: "x", method: 14 }, { name: "fine.txt", data: "x" }]);
    expect(items.map((item) => item.why)).toEqual([PROBLEMS.locked, PROBLEMS.locked, PROBLEMS.method, undefined]);
  });
});

describe("names", () => {
  it("leaves out every name that points outside the folder", async () => {
    const bad = ["../evil.txt", "a/../../evil.txt", "/etc/passwd", "\\windows\\evil.dll", "C:\\evil.dll", "c:evil.txt", "..\\..\\evil.txt", "a/..", "a/.\u200b./b.txt", ".\u0000./b.txt", " ../b.txt", "a/ .. /b.txt", "a/\u202e../b.txt"];
    const { items, left } = await layoutOf([...bad.map((name) => ({ name, data: "x" })), { name: "ok/./fine.txt", data: "x" }]);
    expect(items.map((item) => item.path)).toEqual(["ok/fine.txt"]);
    expect(left).toHaveLength(bad.length);
    expect(new Set(left.map((one) => one.why))).toEqual(new Set(["Its name points to a place outside the folder."]));
    for (const unseen of ["\u0000", "\u200b", "\u202e"]) expect(left.map((one) => one.name).join("")).not.toContain(unseen);
  });
  it("leaves out links and devices, credentials, and what a system keeps for itself", async () => {
    const { items, left, junk } = await layoutOf([{ name: "link", data: "/etc/passwd", mode: 0o120777 }, { name: "tty", mode: 0o020666 }, { name: "app/.env", data: "KEY=1" }, { name: ".ssh/id", data: "x" }, { name: "__MACOSX/._a.txt", data: "x" }, { name: "a/.DS_Store", data: "x" }, { name: "a/a.txt", data: "x", mode: 0o100644 }]);
    expect(items.map((item) => item.path)).toEqual(["a/a.txt"]);
    expect(left.map((one) => one.name)).toEqual(["link", "tty", "app/.env", ".ssh/id"]);
    expect(junk).toBe(2);
  });
  it("takes out what cannot be seen and keeps names Windows would refuse apart from it", () => {
    expect(safePath("inv\u202eoice\u0007.txt", "linux")).toEqual({ path: "invoice.txt" });
    expect(safePath("plan 10:30?.txt", "linux")).toEqual({ path: "plan 10:30?.txt" });
    expect(safePath("a/con.txt", "linux")).toEqual({ path: "a/con.txt" });
    expect([safePath("notes/at 10:30?.txt", "windows"), safePath("con.txt", "windows"), safePath("a/LPT1", "windows"), safePath("trail. . /x. ", "windows")]).toEqual([{ path: "notes/at 10_30_.txt" }, { path: "con_.txt" }, { path: "a/LPT1_" }, { path: "trail/x" }]);
    expect(safePath("e\u0301.txt", "linux")).toEqual({ path: "é.txt" });
    expect(safePath(`${"x".repeat(300)}.txt`, "linux")).toHaveProperty("why");
    expect(safePath("a/".repeat(60), "linux")).toHaveProperty("why");
  });
  it("gives every file a path of its own on a disk that ignores capitals", async () => {
    const { items, folders } = await layoutOf([{ name: "Docs/a.txt", data: "1" }, { name: "docs/A.TXT", data: "2" }, { name: "docs/a.txt", data: "3" }, { name: "Docs/a 2.txt", data: "4" }, { name: "DOCS", data: "a file with the folder's name" }]);
    expect(items.map((item) => item.path)).toEqual(["Docs/a.txt", "Docs/A 2.TXT", "Docs/a 3.txt", "Docs/a 2 2.txt", "DOCS 2"]);
    expect(folders).toEqual(["Docs"]);
    expect(new Set(items.map((item) => item.path.toLowerCase())).size).toBe(5);
  });
  it("finds the one folder everything is in, whatever a Mac added beside it", async () => {
    expect((await layoutOf([{ name: "Trip/a.txt", data: "1" }, { name: "Trip/b/c.txt", data: "1" }, { name: "__MACOSX/Trip/._a.txt", data: "1" }])).top).toBe("Trip");
    expect((await layoutOf([{ name: "Trip/a.txt", data: "1" }, { name: "b.txt", data: "1" }])).top).toBeUndefined();
    expect((await layoutOf([{ name: "Trip", data: "1" }])).top).toBeUndefined();
  });
  it("marks programs by their last ending", async () => {
    const { items } = await layoutOf(["Invoice.pdf.exe", "run.sh", "exe.pdf", "Setup.MSI", "page.js", "Pour.app/Contents/MacOS/Pour", "Pour.app/Contents/Info.plist"].map((name) => ({ name, data: "x" })));
    expect(items.map((item) => item.program)).toEqual([true, true, false, true, false, true, false]);
  });
});

describe("unpacking", () => {
  const TRIP: Part[] = [{ name: "Trip/plan.md", data: "# Plan" }, { name: "Trip/maps/old town.txt", data: "map" }, { name: "Trip/empty/", mode: 0o40755 }, { name: "Trip/zero.txt", data: "" }];
  it("makes one folder, not two, never one that is taken, and keeps empty folders", async () => {
    const on = disk({ "trip/mine.txt": "mine" }), { out } = await run(TRIP, on, { kind: "folder", beside: "", name: "Trip" });
    expect(on.paths()).toEqual(["Trip 2/maps/old town.txt", "Trip 2/plan.md", "Trip 2/zero.txt", "trip/mine.txt"]);
    expect(on.dirs.has("Trip 2/empty")).toBe(true);
    expect(out).toMatchObject({ files: 3, failed: [], stopped: false, at: "Trip 2", done: [{ to: "Trip 2" }] });
  });
  it("puts one file beside the zip with a free name", async () => {
    const on = disk({ "In/report.csv": "old" }), { out } = await run([{ name: "deep/down/Report.csv", data: "new" }], on, { kind: "file", beside: "In" });
    expect(on.paths()).toEqual(["In/Report 2.csv", "In/report.csv"]);
    expect(out).toMatchObject({ at: "In/Report 2.csv", done: [{ to: "In/Report 2.csv" }] });
  });
  it("adds only beside what is there, and Undo is handed the outermost new things", async () => {
    const on = disk({ "Trip/plan.md": "# My plan", "Trip/Maps/x.txt": "x" }), { out } = await run([{ name: "Trip/plan.md", data: "# Plan" }, { name: "Trip/maps/a.txt", data: "a" }, { name: "Trip/new/deep/b.txt", data: "b" }, { name: "Trip/new/c.txt", data: "c" }], on, { kind: "add", base: "Trip" });
    expect(on.paths()).toEqual(["Trip/Maps/a.txt", "Trip/Maps/x.txt", "Trip/new/c.txt", "Trip/new/deep/b.txt", "Trip/plan 2.md", "Trip/plan.md"]);
    expect(text(need(on.all.get("Trip/plan.md")))).toBe("# My plan");
    expect(out.done.map((one) => one.to).sort()).toEqual(["Trip/Maps/a.txt", "Trip/new", "Trip/plan 2.md"]);
    expect(out.numbered).toBe(1);
  });
  it("goes on past a damaged file, tells which, and leaves nothing half written", async () => {
    const big = new Uint8Array(WRITE_PIECE * 2 + 5).map((_, i) => (i * 2654435761) >>> 13);
    const { out, on } = await run([{ name: "a.txt", data: "fine" }, { name: "big.bin", data: big, store: true, crc: 1 }, { name: "b.txt", data: "fine too", crc: 9 }, { name: "good.bin", data: big, store: true }]);
    expect(on.paths()).toEqual(["Out/a.txt", "Out/good.bin"]);
    expect(crc32(need(on.all.get("Out/good.bin")))).toBe(crc32(big));
    expect(out.failed.map((one) => [one.path, one.why]).sort()).toEqual([["b.txt", PROBLEMS.broken], ["big.bin", PROBLEMS.broken]]);
    expect(unpackedWords(out, 4, { kind: "folder", beside: "", name: "Out" })).toEqual({ said: "Unpacked 2 of 4 files into “Out”.", missed: "2 files were not unpacked" });
  });
  it("stops where it is, keeps whole files only, and takes an empty folder away again", async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `d/${i}.txt`, data: "x".repeat(i + 1) })), on = disk();
    let calls = 0;
    const { out } = await run(many, on, undefined, { go: () => ++calls < 30, progress: () => {} });
    expect(out.stopped).toBe(true);
    expect(out.files).toBe(on.paths().length);
    expect(out.files).toBeGreaterThan(0);
    expect(out.files).toBeLessThan(40);
    expect(on.paths().some((path) => path.includes(".mini-making"))).toBe(false);
    const none = disk(), stopped = await run(many, none, undefined, { go: () => false, progress: () => {} });
    expect([none.paths(), [...none.dirs], stopped.out.done]).toEqual([[], [], []]);
  });
  it("never writes where credentials live, even when the place comes from the zip and the folder together", async () => {
    const on = disk({ "home/.config/x": "x" }), { out } = await run([{ name: "a/gcloud/key.txt", data: "k" }, { name: "a/b.txt", data: "b" }], on, { kind: "add", base: "home/.config" });
    expect(on.paths()).toEqual(["home/.config/b.txt", "home/.config/x"]);
    expect(out.failed[0]?.why).toMatch(/blocked/);
  });
  it("refuses more than it unpacks at once before a byte is written", async () => {
    const src = sourceOf(build([{ name: "a.txt", data: "a" }])), zip = await readZip(src), layout = layOut(zip.entries, "linux"), item = { ...need(layout.items[0]), entry: { ...need(layout.items[0]).entry, size: ZIP_LIMITS.total + 1 } }, on = disk();
    await expect(unpack(src, zip, layout, [item], { kind: "folder", beside: "", name: "Out" }, true, on.steps, { go: () => true, progress: () => {} })).rejects.toThrow("2 GB");
    expect(on.dirs.size).toBe(0);
  });
});

describe("what is here already", () => {
  const PARTS: Part[] = [{ name: "Trip/plan.md", data: "# Plan" }, { name: "Trip/maps/a.txt", data: "aaa" }, { name: "Trip/new.txt", data: "n" }];
  const here = async (files: Record<string, string>, zip = "Trip (1).zip", parts = PARTS) => whatIsHere(zip, await layoutOf(parts), disk(files).steps);
  it("compares by path, size and checksum with the folder an earlier zip made", async () => {
    const found = await here({ "trip/Plan.md": "# Plan", "trip/maps/a.txt": "bbb", "plan.md": "# Plan" });
    expect(found).toMatchObject({ base: "trip", states: ["same", "changed", "new"], same: 1, changed: 1, fresh: 1 });
    expect(hereLines(need(found), "")).toEqual({ title: "1 of these 3 files is already in “trip”, unchanged", sub: "1 is new and 1 is changed. A changed file goes beside yours, with a number." });
    expect(addLabel(need(found))).toBe("Unpack 2 new or changed");
  });
  it("finds loose files in the folder itself only when one is the same", async () => {
    expect(await here({ "In/plan.md": "# Plan" }, "In/x.zip")).toMatchObject({ base: "In", same: 1, fresh: 2 });
    expect(await here({ "In/plan.md": "# Other plan" }, "In/x.zip")).toBeUndefined();
    expect(await here({ "Other/plan.md": "# Plan" })).toBeUndefined();
  });
  it("knows a changed file that was already put beside with a number, so nothing is added twice", async () => {
    const found = await here({ "Trip/plan.md": "# My plan", "Trip/plan 2.md": "# Plan", "Trip/maps/a.txt": "aaa", "Trip/new.txt": "n" });
    expect(found).toMatchObject({ same: 3, changed: 0, fresh: 0 });
    expect(hereLines(need(found), "Trip").title).toBe("Nothing new in this zip");
  });
  it("picks the copy that has most of it", async () => {
    expect(await here({ "Trip/plan.md": "# Old", "Trip 2/plan.md": "# Plan", "Trip 2/new.txt": "n" })).toMatchObject({ base: "Trip 2", same: 2 });
  });
});

describe("rows", () => {
  const layout = async (): Promise<Layout> => layoutOf([{ name: "T/b/2.txt", data: "22" }, { name: "T/b/10.txt", data: "1" }, { name: "T/a.txt", data: "a" }, { name: "T/z/", mode: 0o40755 }]);
  it("opens folders in place, leaves out the one everything is in, and counts what is under", async () => {
    const all = await layout(), tree = treeOf(all), short = (open: string[], words = "") => rowsOf(tree, new Set(open), words, all).map((row) => `${"·".repeat(row.depth)}${row.name}${row.sub ? ` in ${row.sub}` : ""}`);
    expect(short([])).toEqual(["b", "z", "a.txt"]);
    expect(short(["T/b"])).toEqual(["b", "·2.txt", "·10.txt", "z", "a.txt"]);
    expect(short([], "b txt")).toEqual(["2.txt in b", "10.txt in b"]);
    expect(rowsOf(tree, new Set(), "", all)[0]).toMatchObject({ under: [0, 1], size: 3, at: 1, of: 3 });
    expect(insideLine(all)).toBe("3 files in 2 folders · 4 B unpacked");
  });
});

describe("making a zip", () => {
  const go = { go: () => true, progress: () => {} };
  it("packs a folder so that what comes out is what went in, dates and names too", async () => {
    const on = disk({ "Menus/Été.txt": "Espresso 2.20\n".repeat(500), "Menus/a/photo.jpg": "already packed", "Menus/empty.txt": "", "Menus/.DS_Store": "x", "Menus/node_modules/x/y.js": "y", "Menus/.env": "KEY=1" });
    const made = await pack([{ path: "Menus", kind: "dir" }], "", zipName([{ path: "Menus", kind: "dir" }]), on.steps, go);
    expect(made).toMatchObject({ path: "Menus.zip", files: 3, failed: [] });
    expect([...need(made).out].sort()).toEqual([[".DS_Store", 1], ["node_modules", 1], ["protected files", 1]]);
    expect(madeWords(need(made)).said).toMatch(/^Made “Menus.zip” from 3 files: .* instead of 6.\d KB\. Left out: (\.DS_Store|node_modules), (\.DS_Store|node_modules) and 1 protected file\.$/);
    const src = sourceOf(need(on.all.get("Menus.zip"))), zip = await readZip(src);
    expect(zip.entries.map((e) => [e.raw, e.method, e.mtime])).toEqual([["Menus/", 0, 1_760_000_000_000], ["Menus/a/", 0, 1_760_000_000_000], ["Menus/a/photo.jpg", 0, 1_760_000_000_000], ["Menus/Été.txt", 8, 1_760_000_000_000], ["Menus/empty.txt", 0, 1_760_000_000_000]].sort((a, b) => zip.entries.findIndex((e) => e.raw === a[0]) - zip.entries.findIndex((e) => e.raw === b[0])));
    for (const entry of zip.entries.filter((e) => !e.folder)) expect(text(await wholeOf(src, zip, entry, 1e6))).toBe(text(need(on.all.get(entry.raw))));
  });
  it("is a zip other programs open", async () => {
    const on = disk({ "Größe/a b.txt": "hello ".repeat(100), "Größe/c.bin": "x" }), dir = mkdtempSync(join(tmpdir(), "mini-zip-"));
    const made = await pack([{ path: "Größe", kind: "dir" }], "", "Größe.zip", on.steps, go);
    writeFileSync(join(dir, "t.zip"), need(on.all.get(need(made).path)));
    try {
      const said = execFileSync("python3", ["-I", "-c", "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1]); print(z.testzip(), sorted(z.namelist()))", join(dir, "t.zip")], { encoding: "utf8" });
      expect(said.trim()).toBe("None ['Größe/', 'Größe/a b.txt', 'Größe/c.bin']");
    } catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("never replaces a zip, keeps two picks of one name apart, and writes long ones in pieces", async () => {
    const big = new Uint8Array(WRITE_PIECE * 2 + 100).map((_, i) => (i * 2654435761) >>> 11), on = disk({ "a/x.bin": big, "b/x.bin": "other", "x.zip": "mine" });
    const made = await pack([{ path: "a/x.bin", kind: "file" }, { path: "b/x.bin", kind: "file" }], "", "x.zip", on.steps, go);
    expect(made?.path).toBe("x 2.zip");
    expect(text(need(on.all.get("x.zip")))).toBe("mine");
    const src = sourceOf(need(on.all.get("x 2.zip"))), zip = await readZip(src);
    expect(zip.entries.map((e) => e.raw)).toEqual(["x.bin", "x 2.bin"]);
    expect(crc32(await wholeOf(src, zip, need(zip.entries[0]), 1e9))).toBe(crc32(big));
  });
  it("leaves nothing behind when it is stopped, and says what it could not read", async () => {
    const on = disk({ "a/1.txt": "1".repeat(100), "a/2.txt": "2".repeat(100) });
    let calls = 0;
    expect(await pack([{ path: "a", kind: "dir" }], "", "a.zip", on.steps, { go: () => ++calls < 6, progress: () => {} })).toBeUndefined();
    expect(on.paths()).toEqual(["a/1.txt", "a/2.txt"]);
    const steps = { ...on.steps, read: async (path: string, at: number, n: number) => { if (path === "a/1.txt") throw new Error("It is locked."); return on.steps.read(path, at, n); } };
    const made = await pack([{ path: "a", kind: "dir" }], "", "a.zip", steps, go);
    expect(made).toMatchObject({ files: 1, failed: [{ path: "a/1.txt", why: "It is locked." }] });
    expect(madeWords(need(made)).missed).toBe("1 file could not be read and is not in the zip");
  });
  it("takes a file as it is now, whole, when it was saved again while the zip was made", async () => {
    const on = disk({ "a/0.txt": "first", "a/plan.docx": "old and short", "a/run.log": "x".repeat(100) });
    const steps = { ...on.steps, read: async (path: string, at: number, n: number) => {
      // Saved again, longer and shorter, after the folder was listed.
      if (path === "a/0.txt") { on.all.set("a/plan.docx", enc("new and quite a bit longer")); on.all.set("a/run.log", enc("begun anew")); }
      return on.steps.read(path, at, n);
    } };
    const made = await pack([{ path: "a", kind: "dir" }], "", "a.zip", steps, go);
    expect(made).toMatchObject({ files: 3, failed: [] });
    const src = sourceOf(need(on.all.get("a.zip"))), back = disk(), zip = await readZip(src), layout = layOut(zip.entries, "linux");
    await unpack(src, zip, layout, layout.items, { kind: "folder", beside: "", name: "Out" }, true, back.steps, { go: () => true, progress: () => {} });
    expect(back.paths().map((path) => text(need(back.all.get(path))))).toEqual(["first", "new and quite a bit longer", "begun anew"]);
  });
  it("refuses too much before it starts, and a folder where all stays out", async () => {
    const list = async () => [{ name: "movie.mov", kind: "file", size: MAKE_LIMITS.bytes + 1 }];
    await expect(planPack([{ path: "movie.mov", kind: "file" }], { list }, () => true)).rejects.toThrow("500 MB");
    await expect(pack([{ path: "a", kind: "dir" }], "", "a.zip", disk({ "a/.DS_Store": "x" }).steps, go)).rejects.toThrow("nothing was made");
    expect([zipName([{ path: "In/IMG 1.jpg", kind: "file" }, { path: "In/b", kind: "dir" }]), zipName([{ path: "v1.2", kind: "dir" }]), zipName([{ path: ".notes", kind: "file" }])]).toEqual(["IMG 1.zip", "v1.2.zip", "notes.zip"]);
  });
});

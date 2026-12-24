// Open and make zip files (Labs): what is listed, what is taken out, what is packed, and what happens when a job goes wrong. The zips
// made here are opened by Python and by unzip, and the ones they make are opened here.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { canTake, contentsOf, everyNode, filterRows, isTicked, openAtFirst, partly, rowsOf, sizeWords, toggled, topTicked, totalWords, troubleLine } from "../src/zip/contents";
import { PART, PartFile, PIECE, rangeOf, taken, type Disk } from "../src/zip/disk";
import { dosStamp, isPacked, leftWords, madeWords, makeZip, planZip, zipNameFor } from "../src/zip/make";
import { crc32, listZip, readEntry, type ZipEntry } from "../src/zip/read";
import { folderNameOf, outWords, planAll, planSome, takeOut, tooMuch, unpack, type OutPlan } from "../src/zip/takeout";
import { makeZip as rawZip } from "./zip.read.test";

vi.mock("@mini/sdk", () => ({ mini: { context: {}, settings: {}, typed: () => ({ call: async () => ({}) }), on: () => () => {} } }));

const te = new TextEncoder(), td = new TextDecoder();
const tmp = mkdtempSync(join(tmpdir(), "zip-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const has = (tool: string) => spawnSync(tool, tool === "python3" ? ["-c", "1"] : ["-v"]).status === 0;

/** A folder in memory that refuses what Mini's host refuses: a name that is taken, a folder that is not there, more than 10 MB. */
function memory(initial: Record<string, string | Uint8Array> = {}) {
  const files = new Map(Object.entries(initial).map(([k, v]) => [k, { bytes: typeof v === "string" ? te.encode(v) : v, mtime: Date.UTC(2026, 4, 4, 9, 30, 10) }]));
  const dirs = new Set<string>(), parts = new Set<string>(), log: string[] = [];
  const up = (path: string) => { for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) dirs.add(path.slice(0, i)); };
  for (const path of files.keys()) up(path);
  const conflict = () => Object.assign(new Error("file: already exists"), { code: "conflict" });
  const there = (path: string) => [...files.keys(), ...dirs].some((k) => k.toLowerCase() === path.toLowerCase());
  const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
  const small = (n: number) => { if (n > 10 * 1024 * 1024) throw new Error("larger than 10 MB"); };
  const fail = { write: undefined as undefined | ((path: string) => void) };
  const disk: Disk = {
    async read(path, offset, length) { small(length); const f = files.get(path); if (!f) throw new Error("file not found"); return { bytes: f.bytes.slice(offset, offset + length), size: f.bytes.length }; },
    async create(path, bytes) { small(bytes.length); if (there(path)) throw conflict(); if (parent(path) && !dirs.has(parent(path))) throw new Error("the folder does not exist"); fail.write?.(path); log.push(`create ${path}`); files.set(path, { bytes: bytes.slice(), mtime: Date.now() }); },
    async append(path, bytes) { small(bytes.length); fail.write?.(path); const f = files.get(path); if (!f) throw new Error("file not found"); log.push(`append ${path}`); f.bytes = new Uint8Array(Buffer.concat([f.bytes, bytes])); },
    async rename(from, to) { if (there(to)) throw conflict(); const f = files.get(from); if (!f) throw new Error("nothing there"); files.delete(from); files.set(to, f); },
    async mkdir(path) { if (files.has(path)) throw conflict(); if (there(path)) return false; dirs.add(path); up(path); return true; },
    async remove(path) { if (files.delete(path)) return; if ([...files.keys(), ...dirs].some((k) => k.startsWith(`${path}/`))) throw new Error("the folder is not empty"); if (!dirs.delete(path)) throw new Error("nothing to remove"); },
    async names(folder) { const at = folder ? `${folder}/` : ""; return [...new Set([...files.keys(), ...dirs].filter((k) => k.startsWith(at)).map((k) => k.slice(at.length).split("/")[0] ?? ""))].filter(Boolean); },
    async stat(path) { const f = files.get(path); return f ? { size: f.bytes.length, mtime: f.mtime, dir: false } : dirs.has(path) ? { size: 0, mtime: 1_700_000_000_000, dir: true } : undefined; },
    async list(folder) {
      return (await disk.names(folder)).map((name) => { const path = folder ? `${folder}/${name}` : name, f = files.get(path); return { name, path, kind: f ? "file" : "dir", size: f?.bytes.length ?? 0, mtime: f?.mtime ?? 1_700_000_000_000, blocked: /^\.env/.test(name) }; });
    },
    async part(path, on) { if (on) parts.add(path); else parts.delete(path); },
  };
  return { disk, files, dirs, parts, log, fail, text: (path: string) => { const f = files.get(path); return f && td.decode(f.bytes); } };
}
const watch = (go: () => boolean = () => true) => ({ go, progress: vi.fn(), words: (e: unknown) => (e as Error).message });
const inside = (names: readonly (string | Partial<ZipEntry>)[]) => contentsOf(names.map((n, i): ZipEntry => ({ name: typeof n === "string" ? n : n.name ?? "", dir: (typeof n === "string" ? n : n.name ?? "").endsWith("/"), size: 10, packed: 5, crc: 0, method: 8, encrypted: false, at: i, ...(typeof n === "string" ? {} : n) })));
async function openIn(m: ReturnType<typeof memory>, zip: string) {
  const size = m.files.get(zip)?.bytes.length ?? 0, read = rangeOf(m.disk, zip, size, () => new Error("The zip changed."));
  return { read, contents: contentsOf(await listZip(size, read)) };
}
const takeAll = async (m: ReturnType<typeof memory>, zip: string, w = watch()) => { const { read, contents } = await openIn(m, zip); return takeOut(planAll(contents, zip, await m.disk.names("")), zip.slice(0, Math.max(0, zip.lastIndexOf("/"))), true, read, m.disk, w); };

describe("what is inside", () => {
  it("shows folders first, in natural order, also those the zip only implies", () => {
    const c = inside(["Trip/photo 10.jpg", "Trip/photo 2.jpg", "Trip/Maps/lisbon.pdf", "read me.txt"]);
    expect(totalWords(c)).toBe("4 files, 40 B unpacked");
    expect(rowsOf(c, new Set()).map((r) => r.node.name)).toEqual(["Trip", "read me.txt"]);
    expect(rowsOf(c, new Set(["Trip", "Trip/Maps"])).map((r) => [r.node.name, r.depth])).toEqual([["Trip", 0], ["Maps", 1], ["lisbon.pdf", 2], ["photo 2.jpg", 1], ["photo 10.jpg", 1], ["read me.txt", 0]]);
    expect(filterRows(c, "trip lisb").map((r) => r.node.path)).toEqual(["Trip/Maps/lisbon.pdf"]);
    expect([...openAtFirst(inside(["a/b/one.txt", "a/b/two.txt"]))]).toEqual(["a", "a/b"]);
  });
  it("keeps a row for what can't come out, with the reason, and never makes a path of it", () => {
    const c = inside(["ok.txt", "../../etc/passwd", "/abs.txt", "C:\\x.txt", "a/\u202egnp.exe", { name: "secret.txt", encrypted: true }, { name: "odd.bin", method: 14 }, "app/.env", "repo/.git/config", ".mini-trash/x"]);
    expect(Object.fromEntries(c.troubles)).toEqual({ name: 4, password: 1, packing: 1, closed: 3 });
    expect(troubleLine(c)).toBe("9 files can't be taken out: 4 have unsafe names, 1 needs a password, 1 is packed in a way Files can't read, 3 are of a kind Files keeps closed.");
    const plan = planAll(c, "x.zip", []);
    expect(plan.files.map((f) => f.to)).toEqual(["x/ok.txt"]);
    expect(plan.stay).toBe(9);
    for (const n of everyNode(c.root)) expect(n.name).not.toContain("\u202e");
    expect(troubleLine(inside([{ name: "a", encrypted: true }]))).toBe("This file can't be taken out: it needs a password.");
  });
  it("leaves out what a Mac keeps for itself, and stands a zip with folders thousands deep", () => {
    const c = inside(["a.txt", "__MACOSX/._a.txt", ".DS_Store", `${"d/".repeat(30_000)}x.txt`]);
    expect([c.files, c.clutter, c.troubles.get("name")]).toEqual([2, 2, 1]);
  });
  it("ticks: a folder stands for all in it, and letting go of one keeps the rest", () => {
    const c = inside(["T/a", "T/b", "T/U/c", "T/U/d", "e"]);
    let t: ReadonlySet<string> = toggled(c, new Set(), "T");
    expect(isTicked(t, "T/U/c")).toBe(true);
    t = toggled(c, t, "T/U/c");
    expect([...t].sort()).toEqual(["T/U/d", "T/a", "T/b"]);
    expect([...partly(t)].sort()).toEqual(["T", "T/U"]);
    expect([...toggled(c, t, "T/U/c")]).toEqual(["T"]);
    expect(topTicked(c, new Set(["T", "e"])).map((n) => n.name)).toEqual(["T", "e"]);
    expect(canTake(inside([{ name: "S/x", encrypted: true }]).root)).toBe(false);
  });
});

describe("the plan", () => {
  it("names one new folder after the zip and does not double a lone top folder", () => {
    expect(planAll(inside(["Trip/a.txt", "Trip/b/c.txt"]), "Mail/Trip.zip", ["trip"])).toMatchObject({ tops: [{ name: "Trip 2", dir: true }], folders: ["Trip 2", "Trip 2/b"], files: [{ to: "Trip 2/b/c.txt" }, { to: "Trip 2/a.txt" }] });
    expect(planAll(inside(["a.txt", "Trip/b.txt"]), "x.zip", []).files.map((f) => f.to)).toEqual(["x/Trip/b.txt", "x/a.txt"]);
    expect([folderNameOf("a/.zip"), folderNameOf("Q3. .ZIP")]).toEqual(["Zip files", "Q3"]);
  });
  it("gives a number to names a disk would take for one", () => {
    expect(planAll(inside(["A.txt", "a.txt", "Docs/x", "docs/X", "docs/y"]), "n.zip", []).files.map((f) => f.to).sort()).toEqual(["n/A.txt", "n/Docs/X 2", "n/Docs/x", "n/Docs/y", "n/a 2.txt"].sort());
    expect(planSome(inside(["T/a.txt", "b.txt"]), new Set(["T", "b.txt"]), ["b.txt"])).toMatchObject({ tops: [{ name: "T", dir: true }, { name: "b 2.txt", dir: false }] });
  });
  it("stays quick with 10,000 files in one folder, and says no to too much", () => {
    const c = inside(Array.from({ length: 10_001 }, (_, i) => `f${i}.txt`)), at = Date.now(), plan = planAll(c, "x.zip", []);
    expect(Date.now() - at).toBeLessThan(2000);
    expect(tooMuch(plan)).toBe("That is 10,001 files. Files takes out up to 10,000 at a time.");
    expect(tooMuch(planAll(inside([{ name: "bomb", size: 4_000_000_000 }]), "x.zip", []))).toBe("That is 3.7 GB once unpacked. Files takes out up to 2 GB at a time.");
  });
});

describe("taking out", () => {
  const FILES = [{ name: "Trip/", text: "", method: 0 as const }, { name: "Trip/plan.md", text: "# Plan\n" }, { name: "Trip/Maps/lisbon.txt", text: "Alfama\n".repeat(50) }, { name: "Trip/Empty/", text: "", method: 0 as const }];
  it("makes the folder, the files and the empty folder, and writes over nothing", async () => {
    const m = memory({ "Mail/Trip.zip": rawZip(FILES), "Mail/Trip/mine.txt": "mine" }), out = await takeAll(m, "Mail/Trip.zip");
    expect(out).toMatchObject({ files: 2, total: 2, failed: [], stopped: false, folder: "Mail/Trip 2", made: ["Mail/Trip 2"] });
    expect(m.text("Mail/Trip 2/Maps/lisbon.txt")).toBe("Alfama\n".repeat(50));
    expect(m.dirs.has("Mail/Trip 2/Empty")).toBe(true);
    expect(m.text("Mail/Trip/mine.txt")).toBe("mine");
    expect(outWords(out, "Mail/Trip.zip")).toBe("Took out 2 files into “Trip 2”.");
  });
  it("takes out only what is ticked, beside the zip", async () => {
    const m = memory({ "Trip.zip": rawZip(FILES), "plan.md": "mine" }), { read, contents } = await openIn(m, "Trip.zip");
    const out = await takeOut(planSome(contents, new Set(["Trip/plan.md", "Trip/Maps"]), await m.disk.names("")), "", false, read, m.disk, watch());
    expect(out.made.sort()).toEqual(["Maps", "plan 2.md"]);
    expect([m.text("plan.md"), m.text("plan 2.md")]).toEqual(["mine", "# Plan\n"]);
    expect(outWords({ ...out, files: 1, total: 1, made: ["plan 2.md"] }, "Trip.zip")).toBe("Took out “plan 2.md”.");
  });
  it("goes on past a damaged file and names it, and takes the folder away when nothing came out", async () => {
    const m = memory({ "x.zip": rawZip([{ name: "good.txt", text: "ok" }, { name: "bad.txt", text: "no", crc: 7 }]), "y.zip": rawZip([{ name: "bad.txt", text: "no", crc: 7 }]) });
    const out = await takeAll(m, "x.zip");
    expect(out).toMatchObject({ files: 1, failed: [{ name: "bad.txt", why: "It is damaged inside the zip." }] });
    expect(outWords(out, "x.zip")).toBe("Took out 1 of 2 files into “x”.");
    const none = await takeAll(m, "y.zip");
    expect([none.made, m.dirs.has("y"), outWords(none, "y.zip")]).toEqual([[], false, "Nothing was taken out of “y.zip”."]);
  });
  it("stops between files, says so and keeps what is whole", async () => {
    const m = memory({ "x.zip": rawZip(["a", "b", "c", "d"].map((name) => ({ name, text: name }))) });
    const out = await takeAll(m, "x.zip", watch(() => m.files.size < 3));
    expect(out).toMatchObject({ files: 2, stopped: true });
    expect(outWords(out, "x.zip")).toBe("Took out 2 of 4 files into “x”. Stopped before the rest.");
  });
  it("ends early when the disk is full, and leaves no half file", async () => {
    const m = memory({ "x.zip": rawZip(Array.from({ length: 20 }, (_, i) => ({ name: `f${i}`, text: "hello" }))) });
    m.fail.write = (path) => { m.files.set(path, { bytes: te.encode("he"), mtime: 1 }); throw new Error("file: No space left on device"); };
    const out = await takeAll(m, "x.zip");
    expect(out.failed).toHaveLength(5);
    expect(out.broke).toContain("Several files in a row");
    expect([...m.files.keys()]).toEqual(["x.zip"]);
  });
  it("a file larger than one read goes through a hidden file, in pieces, and a stop or a wrong checksum takes that away", async () => {
    const big = new Uint8Array(Buffer.concat([randomBytes(9_000_000), Buffer.alloc(4_000_000, "calm ")]));
    const m = memory({ "in/big.dat": big, "in/film.mp4": big }), w = watch();
    const plan = await planZip([{ path: "in", dir: true, size: 0, mtime: null }], m.disk, () => true, () => {});
    expect(await makeZip(plan, "", "in.zip", m.disk, w)).toMatchObject({ path: "in.zip", files: 2 });
    const { read, contents } = await openIn(m, "in.zip"), all = planAll(contents, "in.zip", await m.disk.names(""));
    expect(contents.root.children[0]?.children.map((c) => c.entry?.method)).toEqual([8, 0]);
    const out = await takeOut(all, "", true, read, m.disk, w);
    expect(out).toMatchObject({ files: 2, folder: "in 2" });
    expect(Buffer.compare(m.files.get("in 2/big.dat")?.bytes ?? new Uint8Array(), big)).toBe(0);
    expect(Buffer.compare(m.files.get("in 2/film.mp4")?.bytes ?? new Uint8Array(), big)).toBe(0);
    expect(m.parts.size).toBe(0);
    let asked = 0;
    const stopped = await takeOut({ ...all, tops: [{ name: "again", dir: true }], folders: ["again"], files: all.files.map((f) => ({ ...f, to: f.to.replace("in 2", "again") })) } as OutPlan, "", true, read, m.disk, watch(() => ++asked < 4));
    expect(stopped).toMatchObject({ files: 0, stopped: true, made: [] });
    const entry = contents.root.children[0]?.children[0]?.entry as ZipEntry;
    await expect((async () => { for await (const _ of unpack({ ...entry, crc: 1 }, read)) { /* read on */ } })()).rejects.toThrow("damaged");
    await expect((async () => { for await (const _ of unpack({ ...entry, size: 500 }, read)) { /* read on */ } })()).rejects.toThrow("damaged");
    expect([...m.files.keys()].filter((k) => k.includes(PART) || k.startsWith("again"))).toEqual([]);
  }, 30_000);
  it("notices that the zip changed while it was open", async () => {
    const m = memory({ "x.zip": rawZip([{ name: "a", text: "a" }]) }), { read, contents } = await openIn(m, "x.zip");
    m.files.set("x.zip", { bytes: new Uint8Array(3_000_000), mtime: 2 });
    const far = { ...contents.root.children[0]?.entry as ZipEntry, at: 2_000_000 };
    await expect(readEntry(far, rangeOf(m.disk, "x.zip", 2_999_999, () => new Error("The zip changed.")), 10)).rejects.toThrow("The zip changed.");
    expect(td.decode(await readEntry(contents.root.children[0]?.entry as ZipEntry, read, 10))).toBe("a");
  });
});

describe("making a zip", () => {
  const HOME = { "Studio/plan.md": "# Plan\n".repeat(200), "Studio/Façade café/日本 مرحبا.txt": "hello", "Studio/logo.png": randomBytes(3000), "Studio/.DS_Store": "x", "Studio/Thumbs.db": "x", "Studio/.env": "SECRET", "Studio/.git/config": "x", "Studio/.mini-trash/t_1/old.txt": "x", "Studio/empty.txt": "" };
  const plan = (m: ReturnType<typeof memory>, path = "Studio") => planZip([{ path, dir: true, size: 0, mtime: null }], m.disk, () => true, () => {});
  it("counts what goes in and says what stays out before anything is written", async () => {
    const m = memory(HOME), p = await plan(m);
    expect([p.files, p.refused]).toEqual([4, undefined]);
    expect(leftWords(p)).toBe("Left out: 2 system files, the Trash of Files, code history (.git) and 1 protected item.");
    expect(m.log).toEqual([]);
    const few = { bytes: 1000, files: 3, depth: 40 };
    expect((await planZip([{ path: "Studio", dir: true, size: 0 }], m.disk, () => true, () => {}, { ...few, bytes: 1e9 })).refused).toBe("This is more than 3 files and folders, the most Files puts in one zip.");
    expect((await planZip([{ path: "Studio", dir: true, size: 0 }], m.disk, () => true, () => {}, { ...few, files: 100 })).refused).toBe("This is more than 1000 B, the most Files puts in one zip.");
    expect((await planZip([{ path: "x.pem", dir: false, size: 3 }], m.disk, () => true, () => {})).refused).toBe("There is nothing here that can go into a zip.");
  });
  it("names it after the item, or the folder for several", () => {
    const f = (path: string, dir = false) => ({ path, dir, size: 1 });
    expect([zipNameFor([f("a/report.pdf")], "a"), zipNameFor([f("a/v1.2", true)], "a"), zipNameFor([f("a"), f("b")], "Clients/Lima"), zipNameFor([f("a"), f("b")], ""), zipNameFor([f(".gitignore")], "")]).toEqual(["report.zip", "v1.2.zip", "Lima.zip", "Picked files.zip", ".gitignore.zip"]);
    expect([isPacked("a.JPG"), isPacked("a.md"), isPacked("jpg")]).toEqual([true, false, false]);
  });
  it("round trips here: names, sizes, dates, and packed kinds stored", async () => {
    const m = memory(HOME), out = await makeZip(await plan(m), "", "Studio.zip", m.disk, watch());
    expect(out).toMatchObject({ path: "Studio.zip", files: 4, failed: [] });
    expect(madeWords(out)).toMatch(/^Made “Studio.zip”: 4 files, .* KB\. Left out: /);
    const { contents, read } = await openIn(m, "Studio.zip"), all = [...everyNode(contents.root)];
    expect(all.filter((n) => !n.dir).map((n) => [n.path, n.entry?.method]).sort()).toEqual([["Studio/Façade café/日本 مرحبا.txt", 0], ["Studio/empty.txt", 0], ["Studio/logo.png", 0], ["Studio/plan.md", 8]].sort());
    const md = all.find((n) => n.name === "plan.md");
    expect(md?.mtime).toBe(Date.UTC(2026, 4, 4, 9, 30, 10));
    expect(td.decode(await readEntry(md?.entry as ZipEntry, read, 10_000))).toBe("# Plan\n".repeat(200));
    expect((await makeZip(await plan(m), "", "Studio.zip", m.disk, watch())).path).toBe("Studio 2.zip");
  });
  it("leaves nothing behind when it is stopped or the disk fails, and leaves out a file that can't be read", async () => {
    const m = memory(HOME), before = [...m.files.keys()];
    let n = 0;
    expect(madeWords(await makeZip(await plan(m), "", "a.zip", m.disk, watch(() => ++n < 6)))).toBe("Stopped. No zip was made.");
    m.fail.write = () => { throw new Error("No space left."); };
    expect(madeWords(await makeZip(await plan(m), "", "a.zip", m.disk, watch()))).toBe("No zip was made. No space left.");
    m.fail.write = undefined;
    expect([...m.files.keys()]).toEqual(before);
    const p = await plan(m);
    m.files.delete("Studio/plan.md");
    const out = await makeZip(p, "", "a.zip", m.disk, watch());
    expect(out.failed).toEqual([{ name: "Studio/plan.md", why: "file not found" }]);
    expect(madeWords(out)).toContain("1 file could not be read and is not in it.");
  });
  it("gives up when a large file changes while it is packed", async () => {
    const m = memory({ "in/big.log": new Uint8Array(PIECE * 3).fill(65) }), p = await plan(m, "in"), read = m.disk.read;
    m.disk.read = async (path, at, length) => { if (at > 0) m.files.set(path, { bytes: new Uint8Array(PIECE * 3 + 5), mtime: 3 }); return read(path, at, length); };
    expect(await makeZip(p, "", "in.zip", m.disk, watch())).toMatchObject({ files: 0, broke: expect.stringContaining("changed while it was being packed") });
    expect([...m.files.keys()]).toEqual(["in/big.log"]);
  });
  it("keeps dates a zip can hold", () => {
    expect(dosStamp(null)).toEqual({ date: 33, time: 0 });
    expect(dosStamp(new Date(2026, 11, 24, 18, 5, 8).getTime())).toEqual({ date: (46 << 9) | (12 << 5) | 24, time: (18 << 11) | (5 << 5) | 4 });
    expect(dosStamp(new Date(2300, 1, 1).getTime()).date).toBe((127 << 9) | (12 << 5) | 31);
    expect([sizeWords(900), sizeWords(2 * 1024 ** 3), sizeWords(1.5 * 1024 ** 3)]).toEqual(["900 B", "2 GB", "1.5 GB"]);
  });
  it("tries the next name when one is taken at the last moment", async () => {
    const m = memory(), part = new PartFile(m.disk, "");
    await part.push(te.encode("hi"));
    await m.disk.create("a.zip", te.encode("other"));
    expect(await part.finish(async (turn) => turn ? "a 2.zip" : "a.zip")).toBe("a 2.zip");
    expect([m.text("a.zip"), m.text("a 2.zip"), taken(Object.assign(new Error("x"), { code: "conflict" }))]).toEqual(["other", "hi", true]);
  });
});

describe("with other programs", () => {
  it.skipIf(!has("python3"))("Python and unzip open a zip made here", async () => {
    const big = new Uint8Array(Buffer.concat([randomBytes(5_000_000), Buffer.alloc(8_000_000, "words ")]));
    const m = memory({ "Studio/plan.md": "# Plan\n".repeat(200), "Studio/日本 café.txt": "hello", "Studio/logo.png": randomBytes(3000), "Studio/raw.log": big, "Studio/film.mp4": big });
    m.dirs.add("Studio/Empty");
    const out = await makeZip(await planZip([{ path: "Studio", dir: true, size: 0, mtime: 1_700_000_000_000 }], m.disk, () => true, () => {}), "", "Studio.zip", m.disk, watch());
    const file = join(tmp, "ours.zip");
    writeFileSync(file, m.files.get(out.path ?? "")?.bytes ?? "");
    const said = JSON.parse(execFileSync("python3", ["-I", "-c", "import zipfile,sys,json\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({'bad':z.testzip(),'names':sorted(z.namelist()),'plan':z.read('Studio/plan.md').decode()[:6],'date':list(z.getinfo('Studio/plan.md').date_time)}))", file], { encoding: "utf8" }));
    expect(said).toMatchObject({ bad: null, names: ["Studio/", "Studio/Empty/", "Studio/film.mp4", "Studio/logo.png", "Studio/plan.md", "Studio/raw.log", "Studio/日本 café.txt"].sort(), plan: "# Plan" });
    const at = new Date(Date.UTC(2026, 4, 4, 9, 30, 10));
    expect(said.date).toEqual([at.getFullYear(), at.getMonth() + 1, at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()]);
    if (has("unzip")) expect(execFileSync("unzip", ["-t", file], { encoding: "utf8" })).toContain("No errors detected");
  }, 30_000);
  it.skipIf(!has("python3"))("a zip made by Python opens here, streamed ones too", async () => {
    const file = join(tmp, "py.zip");
    execFileSync("python3", ["-I", "-c", "import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\nz.writestr('Trip/plan.md','# Plan\\n'*500)\nz.writestr('Trip/café.txt','olá')\nz.writestr(zipfile.ZipInfo('Trip/raw.bin',(2024,2,29,10,20,30)),b'x'*9)\nz.writestr('old.bz','a'*999,zipfile.ZIP_BZIP2)\nz.close()", file]);
    const m = memory({ "py.zip": new Uint8Array(readFileSync(file)) }), { contents } = await openIn(m, "py.zip"), out = await takeAll(m, "py.zip");
    expect(out).toMatchObject({ files: 3, stay: 1, folder: "py" });
    expect(m.text("py/Trip/café.txt")).toBe("olá");
    expect(new Date([...everyNode(contents.root)].find((n) => n.name === "raw.bin")?.mtime ?? 0).toString()).toBe(new Date(2024, 1, 29, 10, 20, 30).toString());
  });
  it.skipIf(!has("zip"))("a zip made by zip opens here, also one it wrote to a pipe and one with a password", async () => {
    const dir = join(tmp, "src");
    mkdirSync(join(dir, "Notes"), { recursive: true });
    writeFileSync(join(dir, "Notes/a.txt"), "words ".repeat(300)); writeFileSync(join(dir, "ünï.txt"), "u");
    execFileSync("zip", ["-qr", join(tmp, "zip.zip"), "."], { cwd: dir });
    execFileSync("zip", ["-qr", "-P", "pw", join(tmp, "pw.zip"), "."], { cwd: dir });
    const m = memory({ "zip.zip": new Uint8Array(readFileSync(join(tmp, "zip.zip"))), "pw.zip": new Uint8Array(readFileSync(join(tmp, "pw.zip"))), "pipe.zip": new Uint8Array(execFileSync("sh", ["-c", "zip -qr - . | cat"], { cwd: dir })) });
    for (const name of ["zip", "pipe"]) { expect(await takeAll(m, `${name}.zip`)).toMatchObject({ files: 2, failed: [] }); expect(m.text(`${name}/Notes/a.txt`)).toBe("words ".repeat(300)); expect(m.text(`${name}/ünï.txt`)).toBe("u"); }
    expect(troubleLine((await openIn(m, "pw.zip")).contents)).toBe("None of these files can be taken out: they need a password.");
    expect(crc32(te.encode("123456789"))).toBe(0xcbf43926);
  });
});

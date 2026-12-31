// The tidy actions, against the real worker on a fake disk.
import { expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { MAX_TIDY_FILES, tidyPlan } from "../src/tidy";
import { TIDY_KEPT, TIDY_KEPT_MS, TIDY_PREFIX } from "../src/tidyActions";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const DAY = 86_400_000;
const FILES = { "D/a.png": "aa", "D/b.md": "b", "D/c.csv": "c", "D/noidea": "x", "D/.hidden.md": "h", "D/deploy.key": "k", "D/film.mp4.part": "f", "D/Old/deep.md": "o", "other.md": "z" };
const plan = (f: ReturnType<typeof fakeCtx>, input: object = {}) => worker["files.tidy.plan.v1"]({ path: "D", by: "kind", ...input } as never, f.ctx);
const apply = (f: ReturnType<typeof fakeCtx>, input: object = {}) => worker["files.tidy.apply.v1"]({ path: "D", by: "kind", ...input } as never, f.ctx);
const undo = (f: ReturnType<typeof fakeCtx>, out: { undo?: { input: Record<string, unknown> } }) => worker["files.tidy.undo.v1"](out.undo?.input as { id: string }, f.ctx);
const paths = (f: ReturnType<typeof fakeCtx>) => [...f.files.keys()].sort();
const kept = (f: ReturnType<typeof fakeCtx>) => [...f.store.keys()].filter((key) => key.startsWith(TIDY_PREFIX));

it("plans the loose files only, says what stays and why, and changes nothing", async () => {
  const f = fakeCtx(FILES);
  const out = await plan(f);
  expect(out).toMatchObject({ path: "D", by: "kind", count: 3, bytes: 4 });
  expect(out.groups).toEqual([
    { folder: "Documents", count: 1, bytes: 1, examples: ["b.md"] }, { folder: "Pictures", count: 1, bytes: 2, examples: ["a.png"] }, { folder: "Spreadsheets", count: 1, bytes: 1, examples: ["c.csv"] },
  ]);
  expect(out.left).toEqual([{ reason: "Files keeps these closed", count: 1 }, { reason: "Still in use by another app", count: 1 }, { reason: "Not a kind Files sorts", count: 1 }]);
  expect(out.text).toBe("3 files in “D” can go into 3 folders (4 B).\n- Documents: 1 file\n- Pictures: 1 file\n- Spreadsheets: 1 file\n3 files stay where they are:\n- Files keeps these closed: 1\n- Still in use by another app: 1\n- Not a kind Files sorts: 1");
  expect(f.calls.every((call) => call.op === "stat" || call.op === "list")).toBe(true);
  expect((await plan(f)).digest).toBe(out.digest);
});

it("groups by month and by both, and leaves what changed lately", async () => {
  const f = fakeCtx(FILES);
  for (const file of f.files.values()) file.mtime = new Date(2026, 2, 5, 12).getTime();
  const fresh = f.files.get("D/b.md");
  if (fresh) fresh.mtime = Date.now() - DAY;
  expect((await plan(f, { by: "kindAndMonth", olderThanDays: 30 })).groups.map((g) => g.folder)).toEqual(["Pictures/2026-03 March", "Spreadsheets/2026-03 March"]);
  const month = await plan(f, { by: "month", olderThanDays: 30 });
  expect(month.groups).toEqual([{ folder: "2026-03 March", count: 3, bytes: 4, examples: ["a.png", "c.csv", "noidea"] }]);
  expect(month.left).toContainEqual({ reason: "Changed in the last 30 days", count: 1 });
  const out = await apply(f, { by: "kindAndMonth", olderThanDays: 30 });
  expect(f.files.has("D/Pictures/2026-03 March/a.png")).toBe(true);
  expect(out.folders).toEqual([{ folder: "Pictures/2026-03 March", count: 1, made: true }, { folder: "Spreadsheets/2026-03 March", count: 1, made: true }]);
  const back = await undo(f, out);
  expect(back).toMatchObject({ putBack: 2, leftCount: 0, foldersRemoved: 4, foldersLeft: [] });
  expect(paths(f)).toEqual(Object.keys(FILES).sort());
  expect(f.dirs.size).toBe(0);
});

it("moves the files, keeps both when a name is taken, and one Undo puts every file back under its own name", async () => {
  const start = { ...FILES, "D/pictures/a.png": "older" };
  const f = fakeCtx(start);
  f.store.set("files:bookmarks", ["D/b.md"]);
  const out = await apply(f);
  expect(out).toMatchObject({ moved: 3, skipped: [], skippedCount: 0 });
  expect(f.files.get("D/pictures/a.png")?.content).toBe("older");
  expect(f.files.get("D/pictures/a 2.png")?.content).toBe("aa");
  expect(f.files.has("D/Documents/b.md") && f.files.has("D/noidea") && f.files.has("D/Old/deep.md") && f.files.has("D/film.mp4.part")).toBe(true);
  expect(f.store.get("files:bookmarks")).toEqual(["D/Documents/b.md"]);
  expect(out.text).toContain("Moved 3 files in “D” into 3 folders (4 B).");
  expect(out.text).toContain("1 file has a number in its name now, because the name was taken.");
  expect(out.undo).toMatchObject({ action: "files.tidy.undo.v1", title: "Put 3 files back in “D”" });
  expect(manifest.actions.find((a) => a.id === out.undo?.action)?.sideEffect).toBe("local");
  const back = await undo(f, out);
  expect(back).toEqual({ path: "D", putBack: 3, left: [], leftCount: 0, foldersRemoved: 2, foldersLeft: [], text: "Put 3 files back in “D”.\nTook away 2 empty folders." });
  expect(paths(f)).toEqual(Object.keys(start).sort());
  expect(f.files.get("D/a.png")?.content).toBe("aa");
  expect(f.store.get("files:bookmarks")).toEqual(["D/b.md"]);
  await expect(undo(f, out)).rejects.toMatchObject({ code: "not_found" });
});

it("never puts a file over another, says what stayed, and can finish the rest later", async () => {
  const f = fakeCtx(FILES);
  const out = await apply(f);
  f.files.set("D/a.png", { content: "new", kind: "file", mtime: 1 });
  f.files.delete("D/Documents/b.md");
  f.files.set("D/Documents/mine.md", { content: "m", kind: "file", mtime: 1 });
  const back = await undo(f, out);
  expect(back).toMatchObject({ putBack: 1, leftCount: 2, foldersRemoved: 1, foldersLeft: ["Documents", "Pictures"] });
  expect(back.left).toEqual([{ name: "b.md", reason: "It is no longer where the tidy put it" }, { name: "a.png", reason: "Another file has its old name now" }]);
  expect(back.text).toContain("2 folders stay, because they are not empty: Documents; Pictures.");
  expect(f.files.get("D/a.png")?.content).toBe("new");
  expect(f.files.get("D/Pictures/a.png")?.content).toBe("aa");
  f.files.delete("D/a.png");
  expect(await undo(f, out)).toMatchObject({ putBack: 1, leftCount: 0 });
  expect(f.files.get("D/a.png")?.content).toBe("aa");
  expect(f.files.has("D/Documents/mine.md")).toBe(true);
});

it("refuses a code project, a folder inside one, Trash, a file and a changed folder, and moves nothing", async () => {
  for (const mark of ["D/.git/HEAD", "D/package.json", "D/Cargo.toml"]) {
    const f = fakeCtx({ ...FILES, [mark]: "x" });
    await expect(plan(f)).rejects.toMatchObject({ code: "invalid_input", message: "“D” looks like the folder of a code project. Moving its files can stop it from working, so nothing was moved." });
    await expect(apply(f)).rejects.toThrow("code project");
  }
  await expect(plan(fakeCtx({ ...FILES, "package.json": "{}" }))).rejects.toThrow("“D” is part of the code project in the workspace folder.");
  // Notes kept in git are not a code project.
  await expect(plan(fakeCtx({ ...FILES, ".git/HEAD": "ref" }))).resolves.toMatchObject({ count: 3 });
  const f = fakeCtx({ ...FILES, ".mini-trash/x/a.md": "t" });
  await expect(plan(f, { path: ".mini-trash" })).rejects.toThrow("Trash is managed by Files");
  await expect(plan(f, { path: "../up" })).rejects.toThrow("leaves the active workspace");
  await expect(plan(f, { path: "other.md" })).rejects.toThrow("not a folder");
  await expect(plan(f, { by: "size" })).rejects.toThrow('"by" must be');
  await expect(plan(f, { olderThanDays: -1 })).rejects.toThrow("0 or more");
  const { digest } = await plan(f);
  f.files.set("D/new.png", { content: "n", kind: "file", mtime: 1 });
  await expect(apply(f, { expectedDigest: digest })).rejects.toMatchObject({ code: "conflict" });
  expect(f.files.has("D/a.png")).toBe(true);
  expect(kept(f)).toEqual([]);
});

it("refuses the inside of what belongs to an app, and never makes a folder in the folder of the same name", async () => {
  const f = fakeCtx({ "Holiday.photoslibrary/originals/1.jpeg": "1", "Notes.rtfd/a.png": "a", "Pictures/a.png": "a", "Pictures/b.md": "b", "Shop/Shop.xcodeproj/x": "x", "Shop/Art/a.png": "a" });
  await expect(plan(f, { path: "Holiday.photoslibrary/originals" })).rejects.toThrow("“originals” is inside “Holiday.photoslibrary”, which belongs to an app. Moving its files can stop it from working, so nothing was moved.");
  await expect(apply(f, { path: "Notes.rtfd" })).rejects.toThrow("“Notes.rtfd” belongs to an app.");
  await expect(plan(f, { path: "Shop/Art" })).rejects.toThrow("part of the code project in “Shop”");
  const out = await plan(f, { path: "Pictures", by: "kindAndMonth" });
  expect(out.groups.map((g) => g.folder.split("/")[0])).toEqual(["Documents"]);
  expect(out.left).toEqual([{ reason: "“Pictures” is its folder already", count: 1 }]);
});

const move = (f: ReturnType<typeof fakeCtx>, moves: [string, string][], input: object = {}) => worker["files.tidy.move.v1"]({ path: "D", moves: moves.map(([name, folder]) => ({ name, folder })), ...input }, f.ctx);

it("moves exactly the files it is given, adds later ones to the same tidy, and one Undo puts all back", async () => {
  const f = fakeCtx({ ...FILES, "D/pictures/x.png": "x" });
  f.store.set("files:bookmarks", ["D/b.md"]);
  const one = await move(f, [["a.png", "Pictures"], ["b.md", "Reading"]]);
  expect(one).toMatchObject({ moved: ["a.png", "b.md"], skipped: [], made: ["Reading"] });
  expect(f.files.has("D/pictures/a.png")).toBe(true);
  expect(f.store.get("files:bookmarks")).toEqual(["D/Reading/b.md"]);
  const more = await move(f, [["c.csv", "reading"]], { id: one.id });
  expect(more).toMatchObject({ id: one.id, moved: ["c.csv"], made: [] });
  expect(more.undo).toEqual({ action: "files.tidy.undo.v1", input: { id: one.id }, title: "Put 3 files back in “D”" });
  expect(kept(f)).toHaveLength(1);
  expect(await worker["files.tidy.undo.v1"](more.undo!.input as { id: string }, f.ctx)).toMatchObject({ putBack: 3, foldersRemoved: 1, leftCount: 0 });
  expect(paths(f)).toEqual([...Object.keys(FILES), "D/pictures/x.png"].sort());
  expect(manifest.actions.find((a) => a.id === "files.tidy.move.v1")?.sideEffect).toBe("local");
});

it("leaves what may not be moved, with the reason, and keeps no list when nothing went", async () => {
  const f = fakeCtx({ ...FILES, "D/Pictures": "a file" });
  f.files.set("D/link.md", { content: "", kind: "symlink", mtime: 1 });
  const out = await move(f, [[".hidden.md", "A"], ["deploy.key", "A"], ["film.mp4.part", "A"], ["link.md", "A"], ["Old", "A"], ["../other.md", "A"], ["a.png", "Pictures"], ["b.md", "../up"], ["c.csv", ".secret"]]);
  expect(out.moved).toEqual([]);
  expect(out).not.toHaveProperty("undo");
  expect(out.skipped.map((file) => file.reason)).toEqual(["Only loose files are moved", "Files keeps this closed", "Still in use by another app", "Only loose files are moved", "Only loose files are moved", "It is no longer in this folder", "Something else here is called “Pictures”", expect.stringContaining("cannot contain"), "A name that starts with a dot is hidden."]);
  expect(kept(f)).toEqual([]);
  expect(f.dirs.size).toBe(0);
  for (const moves of [[], undefined, [{ name: 1 }], Array.from({ length: 101 }, () => ({ name: "a", folder: "b" }))]) await expect(worker["files.tidy.move.v1"]({ path: "D", moves } as never, f.ctx)).rejects.toThrow("1 to 100 files");
  await expect(move(f, [["b.md", "A"]], { id: "x" })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(move(fakeCtx({ ...FILES, "D/package.json": "{}" }), [["b.md", "A"]])).rejects.toThrow("code project");
  const other = await move(f, [["b.md", "A"]]);
  await expect(worker["files.tidy.move.v1"]({ moves: [{ name: "other.md", folder: "A" }], id: other.id }, f.ctx)).rejects.toMatchObject({ code: "conflict" });
});

it("takes a folder away again that no file reached, and says a locked one plainly", async () => {
  const f = fakeCtx({ "D/a.md": "a", "D/b.md": "b" });
  const cap = f.ctx.cap.bind(f.ctx);
  f.ctx.cap = ((capability: string, op: string, args: { path?: string }) => op === "rename" && args.path?.endsWith("/a.md") ? Promise.reject(new Error("path: permission denied by the operating system")) : cap(capability, op, args)) as typeof f.ctx.cap;
  expect(await move(f, [["a.md", "One"], ["b.md", "Two"]])).toMatchObject({ moved: ["b.md"], made: ["Two"], skipped: [{ name: "a.md", reason: "This computer does not let Files change what is in this folder." }] });
  expect([...f.dirs]).toEqual(["D/Two"]);
});

it("moves no more than one Undo can hold", async () => {
  const f = fakeCtx({ "D/a.md": "a", "D/b.md": "b" });
  const { id } = await move(f, [["a.md", "One"]]);
  const row = f.store.get(TIDY_PREFIX + id) as { moves: unknown[] };
  row.moves = Array.from({ length: 9000 }, (_, i) => [`${i} ${"long ".repeat(20)}.md`, "One"]);
  expect(await move(f, [["b.md", "One"]], { id })).toMatchObject({ moved: [], skipped: [{ name: "b.md", reason: "One Undo holds no more files than this. Tidy again for the rest" }] });
  expect(f.files.has("D/b.md")).toBe(true);
});

it("leaves files whose folder name is taken by a file, and says one that could not move", async () => {
  const f = fakeCtx({ "D/Pictures": "a file", "D/a.png": "a", "D/b.md": "b", "D/c.md": "c" });
  expect((await plan(f)).left).toEqual([{ reason: "Something else here is called “Pictures”", count: 1 }, { reason: "Not a kind Files sorts", count: 1 }]);
  const cap = f.ctx.cap.bind(f.ctx);
  f.ctx.cap = ((capability: string, op: string, args: { path?: string }) => op === "rename" && args.path?.endsWith("/b.md") ? Promise.reject(new Error("It is open in another app.")) : cap(capability, op, args)) as typeof f.ctx.cap;
  const out = await apply(f);
  expect(out).toMatchObject({ moved: 1, skippedCount: 1, skipped: [{ name: "b.md", reason: "It is open in another app." }] });
  expect(out.text).toContain("1 file could not be moved:\n- b.md: It is open in another app.");
});

it("answers calmly when there is nothing to tidy, and takes at most 500 at a time", async () => {
  const f = fakeCtx({ "D/Old/x.md": "x" });
  expect(await apply(f)).toEqual({ path: "D", moved: 0, bytes: 0, folders: [], skipped: [], skippedCount: 0, text: "Nothing to tidy in “D”." });
  const many = fakeCtx(Object.fromEntries(Array.from({ length: MAX_TIDY_FILES + 2 }, (_, i) => [`D/${String(i).padStart(4, "0")}.md`, ""])));
  const out = await apply(many);
  expect(out.moved).toBe(MAX_TIDY_FILES);
  expect(out.text).toContain("Over the 500 files one tidy moves, so tidy again for these: 2");
  expect(await apply(many)).toMatchObject({ moved: 2 });
});

it("can undo a tidy that Mini did not live to finish", async () => {
  const f = fakeCtx(FILES);
  const cap = f.ctx.cap.bind(f.ctx);
  let renames = 0;
  f.ctx.cap = ((capability: string, op: string, args: { path?: string }) => op === "rename" && ++renames > 1 ? new Promise(() => {}) : cap(capability, op, args)) as typeof f.ctx.cap;
  void apply(f);
  await vi.waitFor(() => expect(renames).toBe(2));
  const again = { ...f, ctx: { ...f.ctx, cap } as typeof f.ctx };
  const [key] = kept(f);
  expect(await worker["files.tidy.undo.v1"]({ id: key?.slice(TIDY_PREFIX.length) ?? "" }, again.ctx)).toMatchObject({ putBack: 1, leftCount: 0, foldersLeft: [] });
  expect(paths(f)).toEqual(Object.keys(FILES).sort());
});

it("keeps the newest 10 tidies for 30 days", async () => {
  const f = fakeCtx({});
  const outs = [];
  for (let i = 0; i < TIDY_KEPT + 1; i++) {
    f.files.set(`D/${i}.md`, { content: "", kind: "file", mtime: 1 });
    outs.push(await apply(f));
    // Two tidies in one millisecond have no order; a person's have.
    const row = f.store.get(TIDY_PREFIX + outs[i]?.undo?.input.id) as { at: number } | undefined;
    if (row) row.at = Date.now() - (TIDY_KEPT + 1 - i) * 1000;
  }
  expect(kept(f)).toHaveLength(TIDY_KEPT);
  await expect(undo(f, outs[0] ?? {})).rejects.toThrow("can no longer be undone");
  const row = f.store.get(TIDY_PREFIX + outs[5]?.undo?.input.id) as { at: number };
  row.at -= TIDY_KEPT_MS;
  await expect(undo(f, outs[5] ?? {})).rejects.toThrow("can no longer be undone");
  await expect(worker["files.tidy.undo.v1"]({ id: "../x" }, f.ctx)).rejects.toMatchObject({ code: "not_found" });
});

it("finds the biggest files, or the longest untouched, outside installed and hidden folders", async () => {
  const big = "x".repeat(2 * 1024 * 1024);
  const f = fakeCtx({ "D/a.mov": big + big, "D/in/b.zip": big, "D/c.md": "c", "D/node_modules/m.js": big + big + big, "D/.cache/z": big, "e.mov": big });
  const at = new Date(2026, 2, 5, 12).getTime();
  for (const file of f.files.values()) file.mtime = at;
  const old = f.files.get("D/c.md");
  if (old) old.mtime = new Date(2020, 0, 2, 12).getTime();
  const large = (input: object) => worker["files.large.v1"]({ path: "D", ...input }, f.ctx);
  const out = await large({ minMb: 1, limit: 1 });
  expect(out).toMatchObject({ files: [{ path: "D/a.mov", name: "a.mov", bytes: 4 * 1024 * 1024, modifiedAt: at }], count: 2, bytes: 6 * 1024 * 1024, complete: true });
  expect(out.text).toBe("2 files of 1 MB or more in “D”, 6.0 MB in all. The biggest:\n- a.mov, 4.0 MB, last changed 5 March 2026");
  expect((await large({ olderThanDays: 1000 })).files.map((file) => file.name)).toEqual(["c.md"]);
  expect((await large({ minMb: 100 })).text).toBe("No files of 100 MB or more in “D”.");
  expect((await large({ path: "" })).files.map((file) => file.path)).toEqual(["D/a.mov", "D/in/b.zip", "e.mov", "D/c.md"]);
  await expect(large({ limit: "x" })).rejects.toThrow('"limit" must be');
});

it("looks a folder up once, however many files go into it", () => {
  let looked = 0;
  const entries = Array.from({ length: 2000 }, (_, i) => ({ path: `D/${i}.png`, get name() { looked++; return `${i}.png`; }, kind: "file", size: 1, mtime: 1 }));
  const { plan: all } = tidyPlan({ path: "D", by: "kind" }, entries, Date.now(), (text) => text);
  expect(all).toMatchObject({ count: MAX_TIDY_FILES });
  // A folder of 50,000 files took minutes when each file went through all the names.
  expect(looked / entries.length).toBeLessThan(100);
});

it("can still be undone after its folder, or one above it, was renamed", async () => {
  const f = fakeCtx({ "Up/D/a.png": "aa", "Up/D/b.md": "b" }), out = await apply(f, { path: "Up/D" });
  await worker["files.rename.v1"]({ path: "Up/D", name: "Sorted" }, f.ctx);
  await worker["files.rename.v1"]({ path: "Up", name: "Down" }, f.ctx);
  expect(paths(f)).toEqual(["Down/Sorted/Documents/b.md", "Down/Sorted/Pictures/a.png"]);
  expect(await undo(f, out)).toMatchObject({ path: "Down/Sorted", putBack: 2, leftCount: 0, foldersRemoved: 2 });
  expect(paths(f)).toEqual(["Down/Sorted/a.png", "Down/Sorted/b.md"]);
});

it("can still be undone after a folder it made was given another name", async () => {
  const f = fakeCtx({ "D/a.png": "aa", "D/b.png": "bb", "D/c.md": "c" });
  for (const file of f.files.values()) file.mtime = new Date(2026, 11, 31, 23, 30).getTime();
  const out = await apply(f, { by: "kindAndMonth" });
  await worker["files.rename.v1"]({ path: "D/Pictures", name: "Photos" }, f.ctx);
  await worker["files.rename.v1"]({ path: "D/Photos/2026-12 December", name: "Holidays" }, f.ctx);
  // One that left the tidied folder is the person's own doing: its files stay there.
  await worker["files.move.v1"]({ path: "D/Documents", to: "", name: "Papers" }, f.ctx);
  expect(await undo(f, out)).toMatchObject({ putBack: 2, left: [{ name: "c.md", reason: "It is no longer where the tidy put it" }], foldersRemoved: 2 });
  expect(paths(f)).toEqual(["D/a.png", "D/b.png", "Papers/2026-12 December/c.md"]);
});

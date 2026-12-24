import { expect, it } from "vitest";
import { existingFolders, groupFiles, kindOf, looksLikeCode, looseFiles, monthOf, movesOf, moveWords, packageOf, planTidy, worthTidying, type Entry } from "../src/tidy/plan";
import { MOVE_PART } from "../src/tidy/move";
import { lastTidy, runTidy, undoTidy, type TidyDisk } from "../src/tidy/run";
import { TIDY_KEPT_MS } from "../src/tidyActions";
import { resultWords, type JobWatch } from "../src/pick/job";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const at = (y: number, m: number) => new Date(y, m - 1, 12, 10).getTime();
const file = (name: string, mtime: number | null = at(2026, 1), extra: Partial<Entry> = {}): Entry => ({ path: `Desk/${name}`, name, kind: "file", size: 1, mtime, ...extra });
const dir = (name: string, extra: Partial<Entry> = {}): Entry => ({ path: `Desk/${name}`, name, kind: "dir", size: 0, ...extra });
const names = (files: readonly { name: string }[]) => files.map((f) => f.name);
const none = { names: new Map<string, string>(), out: new Set<string>() };

it("takes only loose files: no folders, links, hidden or blocked items", () => {
  expect(names(looseFiles([dir("Old"), file("a.md"), file(".notes", null, { hidden: true }), file("server.key", null, { blocked: true }), file("link", null, { kind: "symlink" }), file("film.mp4.crdownload"), file("~$plan.docx"), file("desktop.ini")]))).toEqual(["a.md"]);
});

it("groups by kind in one fixed order", () => {
  const groups = groupFiles(["b.zip", "Plan.docx", "photo.JPG", "sales.xlsx", "talk.pptx", "call.m4a", "trip.mp4", "run.py", "README", "x.weird"].map((n) => file(n)), "kind");
  expect(groups.map((g) => [g.name, ...names(g.files)])).toEqual([
    ["Pictures", "photo.JPG"], ["Documents", "Plan.docx"], ["Spreadsheets", "sales.xlsx"], ["Presentations", "talk.pptx"], ["Videos", "trip.mp4"], ["Music", "call.m4a"], ["Archives", "b.zip"], ["Code", "run.py"],
  ]);
  // What says too little stays where it is.
  expect(kindOf(".gitignore")).toBe("");
});

it("groups by month, newest first, and leaves a file with no changed time", () => {
  const groups = groupFiles([file("a", at(2025, 12)), file("b", at(2026, 1)), file("c", null)], "month");
  expect(groups.map((g) => [g.name, ...names(g.files)])).toEqual([["2026-01 January", "b"], ["2025-12 December", "a"]]);
  expect(monthOf(0)).toBe("");
});

it("groups by name only where three or more clearly start alike", () => {
  const by = (list: string[]) => groupFiles(list.map((n) => file(n)), "name").map((g) => [g.name, g.files.length]);
  expect(by(["Harbour launch plan.md", "Harbour launch budget.csv", "harbour_launch_photo.png", "Rota.csv", "Rota old.csv"])).toEqual([["Harbour launch", 3]]);
  expect(by(["NW-104 brief.md", "nw_104 costs.csv", "NW104.png", "NW-205 brief.md", "NW-205 costs.csv"])).toEqual([["NW-104", 3]]);
  // A camera counter is not a project; the year in a name is not a code.
  expect(by(["IMG_0412.jpg", "IMG_0413.jpg", "IMG_0999.jpg"])).toEqual([["IMG", 3]]);
  expect(by(["Rota 2024.csv", "Rota 2025.csv", "Rota 2026.csv"])).toEqual([["Rota", 3]]);
  expect(by(["Team notes a.md", "Team notes b.md", "Team notes c.md", "Team budget 1.csv", "Team budget 2.csv", "Team budget 3.csv"])).toEqual([["Team budget", 3], ["Team notes", 3]]);
  // Vague starts, dates and single letters say nothing.
  expect(by(["The menu.md", "The rota.md", "The plan.md", "2026-01-02 a.md", "2026-01-03 b.md", "2026-01-04 c.md", "A.md", "A 1.md", "A 2.md"])).toEqual([]);
  expect(by(["Notes.md", "Notes.txt", "Notes.pdf"])).toEqual([["Notes", 3]]);
});

it("uses a folder that is there, shows a clash, and leaves out what was unticked", () => {
  const entries = [dir("pictures"), file("a.png"), file("B.png"), file("c.png"), file("notes.md")];
  const groups = groupFiles(looseFiles(entries), "kind");
  expect(existingFolders(groups, entries, new Map())).toEqual(["Desk/pictures"]);
  const plan = planTidy(groups, "Desk", entries, new Map([["Desk/pictures", ["b.PNG"]]]), { ...none, out: new Set(["Desk/c.png"]) });
  expect(plan[0]).toMatchObject({ to: "Desk/pictures", exists: true, moving: 1 });
  expect(plan[0]?.files.find((f) => f.name === "B.png")?.clash).toBe("Already in “pictures”");
  expect(movesOf(plan)).toEqual([{ path: "Desk/a.png", to: "Desk/pictures" }, { path: "Desk/notes.md", to: "Desk/Documents" }]);
  expect(moveWords(movesOf(plan))).toBe("Move 2 files into 2 folders");
});

it("says what is wrong with a name, and lets two groups share a folder but not a file name", () => {
  const entries = [file("Documents"), file("a.png"), file("A.PNG"), file("x.md")];
  const groups = groupFiles(looseFiles(entries), "kind");
  const plan = (renamed: [string, string][]) => planTidy(groups, "Desk", entries, new Map(), { names: new Map(renamed), out: new Set() });
  expect(plan([]).find((g) => g.name === "Documents")?.problem).toContain("Something else here is called “Documents”");
  expect(plan([["kind:Documents", " "]])[1]?.problem).toBe("Give this folder a name.");
  expect(plan([["kind:Documents", "a/b"]])[1]?.problem).toContain("cannot contain");
  expect(plan([["kind:Documents", ".x"]])[1]?.problem).toContain("hidden");
  expect(plan([["kind:Documents", "tokens"]])[1]?.problem).toContain("blocked");
  const shared = plan([["kind:Documents", "pictures"]]);
  expect(shared[0]?.files.map((f) => f.clash)).toEqual([undefined, "“a.png” goes there too"]);
  expect(shared[1]?.to).toBe("Desk/Pictures");
  expect(moveWords(movesOf(shared))).toBe("Move 2 files into 1 folder");
  expect(looksLikeCode([file("Package.json")])).toBe(true);
});

const ID = "tidy_00000000-0000-4000-8000-000000000001";
/** The sheet's moves and their Undo against the real worker on a fake disk. */
function fake(files: Record<string, string>) {
  const f = fakeCtx(files), moved: [string, string | null][] = [];
  let left = Number.POSITIVE_INFINITY;
  const disk: TidyDisk = {
    move: async (ask) => worker["files.tidy.move.v1"](ask, f.ctx), back: async (id, most) => worker["files.tidy.undo.v1"]({ id, most }, f.ctx),
    names: async (folder) => (await worker["files.list.v1"]({ path: folder, includeHidden: true }, f.ctx)).entries.map((e) => e.name),
  };
  const watch: JobWatch = { go: () => left-- > 0, progress: () => {}, moved: (from, to) => { moved.push([from, to]); }, words: (e) => (e as Error).message };
  const kv = { list: async (prefix: string) => [...f.store.keys()].filter((key) => key.startsWith(prefix)), get: async (key: string) => f.store.get(key) };
  return { ...f, moved, disk, watch, kv, paths: () => [...f.files.keys()].sort(), stopAfter: (parts: number) => { left = parts; } };
}
const to = (names: string[], folder: string) => names.map((name) => ({ path: `D/${name}`, to: `D/${folder}` }));

it("moves the files, and one Undo takes files and empty folders back", async () => {
  const start = { "D/Old/x": "x", "D/a.md": "a", "D/b.md": "b", "D/c.md": "c" }, f = fake(start);
  const done = await runTidy("D", [...to(["a.md", "b.md"], "New"), ...to(["c.md"], "Old")], f.disk, f.watch, ID);
  expect(done).toMatchObject({ made: ["D/New"], failed: [], stopped: false, tidy: ID });
  expect(resultWords(done)).toBe("Moved 3 items into 2 folders.");
  expect(f.moved).toContainEqual(["D/a.md", "D/New/a.md"]);
  const back = await undoTidy(ID, 3, f.disk, f.watch);
  expect(f.paths()).toEqual(Object.keys(start).sort());
  expect(resultWords(back)).toBe("Put back 3 items. The empty folder made for them is gone.");
  expect([...f.store.keys()]).toEqual([]);
});

it("moves nothing that was not in the plan: a place taken meanwhile, a file that went, a folder that cannot be made", async () => {
  const f = fake({ "D/a.md": "a", "D/b.md": "b", "D/c.md": "c", "D/New/A.md": "someone else's", "D/Shut": "a file" });
  const done = await runTidy("D", [...to(["a.md", "gone.md", "b.md"], "New"), ...to(["c.md"], "Shut")], f.disk, f.watch, ID);
  expect(done.failed).toEqual([{ path: "D/a.md", why: "Already in “New”" }, { path: "D/gone.md", why: "It is no longer in this folder" }, { path: "D/c.md", why: "Something else here is called “Shut”" }]);
  expect(f.paths()).toEqual(["D/New/A.md", "D/New/b.md", "D/Shut", "D/a.md", "D/c.md"]);
  expect(f.files.get("D/New/A.md")?.content).toBe("someone else's");
});

it("says exactly what an Undo left and why, and can finish it later", async () => {
  const f = fake({ "D/a.md": "a", "D/b.md": "b", "D/c.md": "c", "D/e.md": "e" });
  await runTidy("D", to(["a.md", "b.md", "c.md", "e.md"], "New"), f.disk, f.watch, ID);
  const put = (path: string, content: string) => f.files.set(path, { content, kind: "file", mtime: 1 });
  f.files.delete("D/New/a.md"); put("Mine/a.md", "a");
  put("D/b.md", "another b"); put("D/New/c.md", "c, edited");
  f.files.delete("D/New/e.md"); put("D/e.md", "e");
  const back = await undoTidy(ID, 4, f.disk, f.watch);
  expect(resultWords(back)).toBe("Put back 1 of 3 items. 1 folder stays, because it is not empty.");
  expect(back.failed).toEqual([{ path: "D/b.md", why: "Another file has its old name now" }, { path: "D/a.md", why: "It is no longer where the tidy put it" }]);
  expect([f.files.get("D/b.md")?.content, f.files.get("D/New/b.md")?.content, f.files.get("D/c.md")?.content]).toEqual(["another b", "b", "c, edited"]);
  f.files.delete("D/b.md");
  expect(await lastTidy("D", f.kv)).toMatchObject({ id: ID, count: 1 });
  expect(resultWords(await undoTidy(ID, 1, f.disk, f.watch))).toBe("Put back 1 item. The empty folder made for them is gone.");
  expect(await lastTidy("D", f.kv)).toBeUndefined();
});

it("goes a part at a time: it can be stopped, both ways, and one Undo still takes back every part", async () => {
  const names = Array.from({ length: MOVE_PART * 2 + 30 }, (_, i) => `${i}.md`), start = Object.fromEntries(names.map((name) => [`D/${name}`, name]));
  const f = fake({ ...start, "D/New/7.md": "older" });
  f.stopAfter(2);
  const some = await runTidy("D", to(names, "New"), f.disk, f.watch, ID);
  expect(resultWords(some)).toBe(`Moved ${MOVE_PART * 2 - 1} of ${names.length} items into 1 folder. Stopped before the rest.`);
  f.stopAfter(1);
  expect(await undoTidy(ID, MOVE_PART * 2 - 1, f.disk, f.watch)).toMatchObject({ stopped: true });
  expect(await lastTidy("D", f.kv)).toMatchObject({ count: MOVE_PART - 1 });
  f.stopAfter(99);
  // One that stays in the first part is not looked at again in the next, and is kept for later.
  f.files.set("D/99.md", { content: "new", kind: "file", mtime: 1 });
  const left = await undoTidy(ID, MOVE_PART - 1, f.disk, f.watch);
  expect(left.failed).toEqual([{ path: "D/99.md", why: "Another file has its old name now" }]);
  f.files.delete("D/99.md");
  await undoTidy(ID, 1, f.disk, f.watch);
  expect(f.paths()).toEqual([...Object.keys(start), "D/New/7.md"].sort());
});

it("asks the disk what went when an answer never comes, and nothing more is started", async () => {
  const names = Array.from({ length: MOVE_PART + 5 }, (_, i) => `${i}.md`), f = fake(Object.fromEntries(names.map((name) => [`D/${name}`, name])));
  const cap = f.ctx.cap.bind(f.ctx);
  let renames = 0;
  f.ctx.cap = ((capability: string, op: string, args: object) => op === "rename" && ++renames > 3 ? new Promise(() => {}) : cap(capability, op, args)) as typeof f.ctx.cap;
  const slow: TidyDisk = { ...f.disk, move: (ask) => { void f.disk.move(ask).catch(() => {}); return new Promise((_, no) => { const wait = () => renames > 3 ? no(new Error("This took too long.")) : setTimeout(wait, 1); wait(); }); } };
  const done = await runTidy("D", to(names, "New"), slow, f.watch, ID);
  expect(done).toMatchObject({ stopped: true, done: [{ from: "D/0.md" }, { from: "D/1.md" }, { from: "D/2.md" }] });
  expect(done.failed[0]).toEqual({ path: "D/3.md", why: "This took too long." });
  f.ctx.cap = cap;
  // Mini was closed there and then: the list kept first still knows them.
  expect(resultWords(await undoTidy(ID, 3, f.disk, f.watch))).toBe("Put back 3 items. The empty folder made for them is gone.");
  expect(f.paths()).toHaveLength(names.length);
});

it("leaves a file being saved, and finds the newest tidy of this folder only", async () => {
  const f = fake({ "D/a.md": "a", "D/b.md": "b" });
  const held = { ...f.watch, hold: (path: string) => path.endsWith("/a.md") ? "It is being saved. Try again in a moment." : undefined };
  expect((await runTidy("D", to(["a.md", "b.md"], "New"), f.disk, held, ID)).failed).toEqual([{ path: "D/a.md", why: "It is being saved. Try again in a moment." }]);
  expect(await lastTidy("E", f.kv)).toBeUndefined();
  expect(await lastTidy("D", f.kv, Date.now() + TIDY_KEPT_MS + 1000)).toBeUndefined();
  expect(await undoTidy(ID, 1, f.disk, { ...f.watch, hold: () => "It is being saved. Try again in a moment." }, ["D/New/b.md"])).toMatchObject({ stopped: true, done: [] });
  expect(f.files.has("D/New/b.md")).toBe(true);
});

it("leaves a file in the folder it is named after, and knows a folder that is one thing to its app", () => {
  const files = [file("a.png"), file("b.md")];
  expect(groupFiles(files, "kind", "pictures").map((g) => g.name)).toEqual(["Documents"]);
  expect(packageOf("Desk/Holiday.photoslibrary/originals")).toBe("Desk/Holiday.photoslibrary");
  expect(packageOf("Tool.app")).toBe("Tool.app");
  expect(packageOf("Desk/my app")).toBeUndefined();
  expect(looksLikeCode([dir("Shop.xcodeproj")])).toBe(true);
});

it("offers itself only for enough loose files of more than one kind, and never in a project", () => {
  const many = ["a.png", "b.png", "c.png", "d.md", "e.md", "f.md", "g.csv", "h.csv"].map((name) => file(name));
  expect(worthTidying(many)).toBe(8);
  expect(worthTidying(many.slice(1))).toBe(0);
  expect(worthTidying([...many, dir(".git", { hidden: true })])).toBe(0);
  expect(worthTidying(Array.from({ length: 20 }, (_, i) => file(`${i}.md`)))).toBe(0);
});

import { expect, it } from "vitest";
import { existingFolders, groupFiles, kindOf, looksLikeCode, looseFiles, monthOf, movesOf, moveWords, planTidy, worthTidying, type Entry } from "../src/tidy/plan";
import { runTidy, undoTidy } from "../src/tidy/run";
import { resultWords, type JobSteps, type JobWatch } from "../src/pick/job";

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

function fake(start: string[]) {
  const have = new Set(start), log: string[] = [];
  let go = true;
  const steps: JobSteps = {
    async move(path, to) { const next = `${to}/${path.slice(path.lastIndexOf("/") + 1)}`; if (!have.delete(path)) throw new Error("It is gone."); have.add(next); log.push(`move ${path}`); return { from: path, path: next }; },
    async trash(path) { have.delete(`${path}/`); log.push(`trash ${path}`); return { item: { id: "t_1", from: path } }; },
    copy: async () => ({}), rename: async () => ({}), restore: async () => ({}),
  };
  const disk = {
    make: async (folder: string) => { if (folder.endsWith("/Locked")) throw new Error("Not allowed."); if (have.has(`${folder}/`)) return false; have.add(`${folder}/`); return true; },
    count: async (folder: string) => [...have].filter((p) => p.startsWith(`${folder}/`) && p !== `${folder}/`).length,
  };
  const watch: JobWatch = { go: () => go, progress: () => {}, moved: () => {}, words: (e) => (e as Error).message };
  return { have, log, steps, disk, watch, halt: () => { go = false; } };
}

it("makes each folder once, just before its first file, and one Undo takes files and empty folders back", async () => {
  const f = fake(["D/Old/", "D/a", "D/b", "D/c", "D/d"]);
  const done = await runTidy([{ path: "D/a", to: "D/New" }, { path: "D/b", to: "D/New" }, { path: "D/c", to: "D/Old" }, { path: "D/d", to: "D/Locked" }], f.steps, f.disk, f.watch);
  expect(done.made).toEqual(["D/New"]);
  expect(done.failed).toEqual([{ path: "D/d", why: "The folder could not be made. Not allowed." }]);
  expect(resultWords(done)).toBe("Moved 3 of 4 items into 2 folders.");
  const back = await undoTidy(done, f.steps, f.disk, f.watch);
  expect([...f.have].sort()).toEqual(["D/Old/", "D/a", "D/b", "D/c", "D/d"]);
  expect(resultWords(back)).toBe("Put back 3 items. The folder made for them went to Trash.");
});

it("keeps a folder something else was put in, and clears one that no file reached", async () => {
  const f = fake(["D/a", "D/b"]);
  const done = await runTidy([{ path: "D/a", to: "D/New" }, { path: "D/gone", to: "D/Empty" }], f.steps, f.disk, f.watch);
  expect(done.made).toEqual(["D/New"]);
  expect(f.have.has("D/Empty/")).toBe(false);
  f.have.add("D/New/later");
  expect(resultWords(await undoTidy(done, f.steps, f.disk, f.watch))).toBe("Put back 1 item. 1 folder stays, because it is not empty.");
  f.halt();
  expect(resultWords(await runTidy([{ path: "D/b", to: "D/New" }], f.steps, f.disk, f.watch))).toBe("Nothing was moved. Stopped before the first item.");
});

it("offers itself only for enough loose files of more than one kind, and never in a project", () => {
  const many = ["a.png", "b.png", "c.png", "d.md", "e.md", "f.md", "g.csv", "h.csv"].map((name) => file(name));
  expect(worthTidying(many)).toBe(8);
  expect(worthTidying(many.slice(1))).toBe(0);
  expect(worthTidying([...many, dir(".git", { hidden: true })])).toBe(0);
  expect(worthTidying(Array.from({ length: 20 }, (_, i) => file(`${i}.md`)))).toBe(0);
});

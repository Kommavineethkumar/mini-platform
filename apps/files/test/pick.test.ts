// Pick several files (Labs): the names a rename of many gives, the order it goes in, and what a job says and takes back.
import { describe, expect, it, vi } from "vitest";
import { failedWords, progressWords, resultWords, runJob, undoJob, type JobSteps, type JobWatch } from "../src/pick/job";
import { inOrder, newNames, planNames, splitEnding, topMost, type PickedItem } from "../src/pick/names";

const file = (path: string): PickedItem => ({ path, name: path.split("/").at(-1) ?? path, kind: "file" });
const dir = (path: string): PickedItem => ({ ...file(path), kind: "dir" });

describe("new names", () => {
  it("leaves the ending of a file alone, and a folder has none", () => {
    expect(splitEnding("plan.final.md", "file")).toEqual(["plan.final", ".md"]);
    expect(splitEnding("v1.2", "dir")).toEqual(["v1.2", ""]);
    expect(splitEnding(".gitignore", "file")).toEqual([".gitignore", ""]);
  });
  it("replaces, adds and numbers", () => {
    const items = [file("a/draft md.md"), dir("a/draft x")];
    expect(newNames(items, { way: "replace", find: "draft", to: "final" })).toEqual(["final md.md", "final x"]);
    expect(newNames(items, { way: "replace", find: "md", to: "" })).toEqual(["draft .md", "draft x"]);
    expect(newNames(items, { way: "replace", find: "", to: "x" })).toEqual(["draft md.md", "draft x"]);
    expect(newNames(items, { way: "add", text: "2026 ", where: "before" })).toEqual(["2026 draft md.md", "2026 draft x"]);
    expect(newNames(items, { way: "add", text: " v2", where: "after" })).toEqual(["draft md v2.md", "draft x v2"]);
    expect(newNames(items, { way: "number", name: "Shot", from: 9 })).toEqual(["Shot 09.md", "Shot 10"]);
  });
  it("marks a clash with another new name, with a name in the folder (whatever its case), and names that are not allowed", () => {
    const items = [file("a/one.md"), file("a/two.md")];
    const here = new Map([["a", ["one.md", "two.md", "Final One.md", ".hidden"]]]);
    expect(planNames(items, { way: "add", text: "final ", where: "before" }, here).map((p) => p.problem)).toEqual(["“Final One.md” is already in this folder.", undefined]);
    expect(planNames([file("a/x1.md"), file("a/x2.md")], { way: "replace", find: "1", to: "2" }, new Map([["a", ["x1.md", "x2.md"]]]))[0]?.problem).toBe("Same new name as “x2.md”.");
    expect(planNames([file("a/x.md")], { way: "replace", find: "x", to: "" }, here)[0]?.problem).toBe("Leaves no name before the ending.");
    expect(planNames([file("a/x.md")], { way: "add", text: ".", where: "before" }, here)[0]?.problem).toContain("would hide it");
    expect(planNames([file("a/x.md")], { way: "add", text: "a/b", where: "before" }, here)[0]?.problem).toContain("cannot contain");
    expect(planNames([file("a/x")], { way: "add", text: ".pem", where: "after" }, here)[0]?.problem).toContain("blocked");
  });
  it("lets a name change only its case, and take a name another item gives up", () => {
    expect(planNames([file("a/readme.md")], { way: "replace", find: "readme", to: "README" }, new Map([["a", ["readme.md"]]]))[0]).toMatchObject({ next: "README.md", same: false });
    const plans = planNames([file("n 1.md"), file("n 2.md"), file("n 3.md")], { way: "number", name: "n", from: 2 }, new Map([["", ["n 1.md", "n 2.md", "n 3.md"]]]));
    expect(plans.map((p) => p.problem)).toEqual([undefined, undefined, undefined]);
    expect(inOrder(plans).order.map((p) => p.name)).toEqual(["n 3.md", "n 2.md", "n 1.md"]);
  });
  it("refuses names that trade places", () => {
    const plans = planNames([file("n 2.md"), file("n 1.md")], { way: "number", name: "n", from: 1 }, new Map([["", ["n 1.md", "n 2.md"]]]));
    expect(plans.every((p) => p.problem?.includes("trade places"))).toBe(true);
  });
  it("does an item inside a picked folder only once, with the folder", () => {
    expect(topMost([dir("a"), file("a/b/c.md"), file("ab.md")]).map((i) => i.path)).toEqual(["a", "ab.md"]);
  });
});

/** A tiny disk that behaves like Files' actions: nothing is replaced, a taken name gets " 2". */
function disk(...paths: string[]) {
  const held = new Set(paths), trash = new Map<string, string>();
  const fail = new Map<string, string>();
  const leaf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const free = (folder: string, name: string) => { const to = folder ? `${folder}/${name}` : name; return held.has(to) ? to.replace(/(\.\w+)?$/, " 2$1") : to; };
  const need = (p: string) => { const why = fail.get(p); if (why) throw new Error(why); if (!held.has(p)) throw new Error(`${p} no longer exists.`); };
  let n = 0;
  const steps: JobSteps = {
    move: async (from, to) => { need(from); const path = free(to, leaf(from)); held.delete(from); held.add(path); return { from, path }; },
    copy: async (from, to = "") => { need(from); const path = free(to, leaf(from)); held.add(path); return { from, path }; },
    rename: async (from, name) => { need(from); const path = [...from.split("/").slice(0, -1), name].join("/"); if (held.has(path)) throw new Error(`"${name}" already exists in this folder.`); held.delete(from); held.add(path); return { from, path }; },
    trash: async (from) => { need(from); held.delete(from); const id = `t_${n++}`; trash.set(id, from); return { item: { id, from } }; },
    restore: async (id) => { const from = trash.get(id); if (!from) throw new Error("That item is no longer in Trash."); trash.delete(id); const path = free(from.split("/").slice(0, -1).join("/"), leaf(from)); held.add(path); return { from, path }; },
  };
  return { held, trash, fail, steps, list: () => [...held].sort() };
}
const watch = (over: Partial<JobWatch> = {}): JobWatch => ({ go: () => true, progress: () => {}, moved: () => {}, words: (e) => (e as Error).message, ...over });
const paths = (...all: string[]) => all.map((path) => ({ path }));

describe("a job over several items", () => {
  it("moves what it can, keeps going past a failure, says both, and its Undo puts every moved item back", async () => {
    const d = disk("a.md", "b.md", "c.md", "Done/a.md");
    d.fail.set("b.md", "It is in use.");
    const moved = vi.fn();
    const job = await runJob("move", paths("a.md", "b.md", "c.md"), "Done", d.steps, watch({ moved }));
    expect(d.list()).toEqual(["Done/a 2.md", "Done/a.md", "Done/c.md", "b.md"]);
    expect(moved.mock.calls).toEqual([["a.md", "Done/a 2.md"], ["c.md", "Done/c.md"]]);
    expect(resultWords(job)).toBe("Moved 2 of 3 items to “Done”. 1 has a number in its name, because the name was taken.");
    expect(failedWords(job)).toBe("1 was not moved");
    expect(job.failed).toEqual([{ path: "b.md", why: "It is in use." }]);
    const back = await undoJob(job, d.steps, watch());
    expect(d.list()).toEqual(["Done/a.md", "a.md", "b.md", "c.md"]);
    expect(resultWords(back)).toBe("Put back 2 items.");
  });
  it("stops between items and says so; the Undo covers what was done", async () => {
    const d = disk("a.md", "b.md", "c.md");
    let left = 2;
    const job = await runJob("trash", paths("a.md", "b.md", "c.md"), undefined, d.steps, watch({ go: () => left-- > 0 }));
    expect(d.list()).toEqual(["c.md"]);
    expect(resultWords(job)).toBe("Moved 2 of 3 items to Trash. Stopped before the rest.");
    await undoJob(job, d.steps, watch());
    expect(d.list()).toEqual(["a.md", "b.md", "c.md"]);
  });
  it("renames in a chain and takes the chain back in reverse", async () => {
    const d = disk("n 1.md", "n 2.md");
    const job = await runJob("rename", [{ path: "n 2.md", name: "n 3.md" }, { path: "n 1.md", name: "n 2.md" }], undefined, d.steps, watch());
    expect(d.list()).toEqual(["n 2.md", "n 3.md"]);
    await undoJob(job, d.steps, watch());
    expect(d.list()).toEqual(["n 1.md", "n 2.md"]);
  });
  it("undoing a copy moves only the copies to Trash", async () => {
    const d = disk("a.md", "b.md");
    const job = await runJob("copy", paths("a.md", "b.md"), "Done", d.steps, watch());
    expect(resultWords(job)).toBe("Copied 2 items to “Done”.");
    const back = await undoJob(job, d.steps, watch());
    expect(d.list()).toEqual(["a.md", "b.md"]);
    expect([...d.trash.values()].sort()).toEqual(["Done/a.md", "Done/b.md"]);
    expect(resultWords(back)).toBe("Moved the 2 copies to Trash.");
  });
  it("an Undo that cannot finish names what stays", async () => {
    const d = disk("a.md", "b.md");
    const job = await runJob("move", paths("a.md", "b.md"), "Done", d.steps, watch());
    d.held.delete("Done/b.md");
    const back = await undoJob(job, d.steps, watch());
    expect(resultWords(back)).toBe("Put back 1 of 2 items.");
    expect(failedWords(back)).toBe("1 stays as it is");
    expect(back.failed).toEqual([{ path: "Done/b.md", why: "Done/b.md no longer exists." }]);
  });
  it("an answer that does not name the item counts as not done, and a held item is left alone", async () => {
    const d = disk("a.md", "b.md");
    const odd = await runJob("move", paths("a.md"), "Done", { ...d.steps, move: async () => ({}) }, watch());
    expect(odd.done).toEqual([]);
    expect(resultWords(odd)).toBe("Nothing was moved.");
    const held = await runJob("trash", paths("a.md", "b.md"), undefined, d.steps, watch({ hold: (p) => p === "a.md" ? "It has unsaved edits." : undefined }));
    expect(held.failed).toEqual([{ path: "a.md", why: "It has unsaved edits." }]);
    expect(d.list()).toEqual(["a.md"]);
  });
  it("counts from one while it runs", () => {
    expect(progressWords("move", false, 0, 3)).toBe("Moving 1 of 3");
    expect(progressWords("trash", true, 3, 3)).toBe("Putting back 3 of 3");
  });
});

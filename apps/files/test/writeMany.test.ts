// Several files in one call (files.write.many.v1) and its one undo, against the real worker on a fake disk.
import { expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { MANY_FILES, MANY_KEPT, MANY_KEPT_MS, MANY_PREFIX } from "../src/writeMany";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type F = ReturnType<typeof fakeCtx>;
const file = (name: string, content = name) => ({ name, content });
const write = (f: F, folder: string, files: unknown) => worker["files.write.many.v1"]({ folder, files } as never, f.ctx);
const undo = (f: F, out: { undo?: { input: Record<string, unknown> } }) => worker["files.write.many.undo.v1"](out.undo?.input as { id: string }, f.ctx);
const here = (f: F) => [...f.files.keys()].filter((k) => !k.startsWith(".mini-trash")).sort();

it("writes them all into a folder it makes, and one undo puts them in Trash and takes the folders away", async () => {
  const f = fakeCtx({ "a.md": "a" });
  const files = Array.from({ length: 300 }, (_, i) => file(`Note ${i}.md`));
  const out = await write(f, "Backups/Notes/2026-12-24", files);
  expect(out).toMatchObject({ path: "Backups/Notes/2026-12-24", written: 300, same: 0, skippedCount: 0, text: "Wrote 300 files in “2026-12-24”." });
  expect(out.undo).toMatchObject({ action: "files.write.many.undo.v1", title: "Move 300 files in “2026-12-24” to Trash" });
  expect(JSON.stringify(out.undo).length).toBeLessThan(300);
  expect(JSON.stringify([...f.store.entries()].filter(([k]) => k.startsWith(MANY_PREFIX)))).not.toContain('"content"');
  const back = await undo(f, out);
  expect(back).toMatchObject({ putAway: 300, leftCount: 0, foldersRemoved: 3, text: "Moved 300 files from “2026-12-24” to Trash." });
  expect(here(f)).toEqual(["a.md"]);
  expect([...f.dirs].filter((d) => d.startsWith("Backups"))).toEqual([]);
  // One item in Trash, and Put back brings the whole folder.
  expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toMatchObject([{ name: "2026-12-24", from: "Backups/Notes/2026-12-24", kind: "dir" }]);
  await worker["files.trash.restore.v1"](back.undo?.input as { id: string }, f.ctx);
  expect(here(f)).toHaveLength(301);
  await expect(undo(f, out)).rejects.toMatchObject({ code: "not_found" });
});

it("never replaces: the same text is left as it is, anything else keeps both, and a third time finds the second", async () => {
  const f = fakeCtx({ "D/Plan.md": "mine", "D/Same.md": "s" });
  const out = await write(f, "D", [file("Plan.md", "new"), file("Same.md", "s"), file("Twin.md", "1"), file("twin.md", "2")]);
  expect(out).toMatchObject({ written: 3, same: 1 });
  expect(out.text).toBe("Wrote 3 files in “D”.\n1 file was there already with the same text.");
  expect(here(f)).toEqual(["D/Plan 2.md", "D/Plan.md", "D/Same.md", "D/Twin.md", "D/twin 2.md"]);
  expect(f.files.get("D/Plan.md")?.content).toBe("mine");
  const again = await write(f, "D", [file("Plan.md", "new"), file("Same.md", "s")]);
  expect(again).toMatchObject({ written: 0, same: 2, text: "Nothing new to write in “D”.\n2 files were there already with the same text." });
  expect(again).not.toHaveProperty("undo");
  expect((await undo(f, out)).foldersRemoved).toBe(0);
  expect(here(f)).toEqual(["D/Plan.md", "D/Same.md"]);
});

it("leaves a file changed since, says so, and keeps the rest of the undo for it", async () => {
  const f = fakeCtx();
  const out = await write(f, "D", [file("a.md"), file("b.md")]);
  f.files.set("D/a.md", { content: "edited", kind: "file", mtime: 1 });
  expect(await undo(f, out)).toMatchObject({ putAway: 1, left: [{ name: "a.md", reason: "It was changed since" }], foldersRemoved: 0 });
  expect(here(f)).toEqual(["D/a.md"]);
  await expect(undo(f, out)).rejects.toMatchObject({ code: "conflict", message: "That file changed since, so it was left as it is." });
  f.files.set("D/a.md", { content: "a.md", kind: "file", mtime: 1 });
  expect(await undo(f, out)).toMatchObject({ putAway: 1, leftCount: 0, foldersRemoved: 1 });
});

it("one file answers with its own path, and goes to Trash as a file", async () => {
  const f = fakeCtx();
  const out = await write(f, "", [file("a.md")]);
  expect(out).toMatchObject({ path: "a.md", folder: "", text: "Wrote “a.md” in the workspace folder." });
  expect(out.undo?.title).toBe("Move “a.md” to Trash");
  expect((await undo(f, out)).undo?.title).toBe("Put “a.md” back from Trash");
  expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toMatchObject([{ name: "a.md", from: "a.md", kind: "file" }]);
});

it("skips a name Files keeps closed or can't use, and refuses what is not a list of files or leaves the workspace", async () => {
  const f = fakeCtx({ x: "x" });
  const out = await write(f, "D", [file("a.md"), file(".env"), file("b/c.md"), file("d.key")]);
  expect(out).toMatchObject({ written: 1, skippedCount: 3 });
  expect(out.text).toContain("3 files could not be written:");
  for (const files of [[], undefined, [{ name: "a" }], Array.from({ length: MANY_FILES + 1 }, () => file("a"))]) await expect(write(f, "D", files)).rejects.toMatchObject({ code: "invalid_input" });
  for (const folder of ["../up", "/etc", ".mini-trash", ".ssh", "x"]) await expect(write(f, folder, [file("a.md")]), folder).rejects.toThrow();
  await expect(write(f, "New", [file(".env")])).rejects.toThrow(/Nothing was written/);
  expect(f.dirs.has("New")).toBe(false);
});

it("keeps the newest few for 30 days", async () => {
  const f = fakeCtx();
  const first = await write(f, "D", [file("0.md")]);
  for (let i = 1; i <= MANY_KEPT; i++) { vi.setSystemTime(Date.now() + 10); await write(f, "D", [file(`${i}.md`)]); }
  expect([...f.store.keys()].filter((k) => k.startsWith(MANY_PREFIX))).toHaveLength(MANY_KEPT);
  await expect(undo(f, first)).rejects.toMatchObject({ code: "not_found" });
  const last = await write(f, "D", [file("z.md")]);
  vi.setSystemTime(Date.now() + MANY_KEPT_MS + 1000);
  await expect(undo(f, last)).rejects.toMatchObject({ code: "not_found" });
  vi.useRealTimers();
});

it("is declared as changing files, never as deleting", () => {
  for (const id of ["files.write.many.v1", "files.write.many.undo.v1"]) expect(manifest.actions.find((a) => a.id === id)?.sideEffect).toBe("local");
});

it("a disk that fills up leaves no empty files behind, and says why in plain words", async () => {
  const f = fakeCtx();
  const cap = f.ctx.cap.bind(f.ctx);
  // As the host does it: the file is made, then its text is refused.
  f.ctx.cap = (async (capability: string, op: string, args: { path: string; content?: string }) => {
    if (op !== "create" || args.path.endsWith("/a.md")) return cap(capability, op, args);
    await cap(capability, op, { ...args, content: "" });
    throw Object.assign(new Error("file: No space left on device (os error 28)"), { code: "internal" });
  }) as typeof f.ctx.cap;
  const out = await write(f, "D", [file("a.md"), file("b.md"), file("c.md")]);
  expect(out).toMatchObject({ written: 1, skippedCount: 2, skipped: [{ name: "b.md", reason: "There is no space left on the disk." }, { name: "c.md" }] });
  expect(here(f)).toEqual(["D/a.md"]);
});

it("a full disk that took none of them is told by a code, for what called it", async () => {
  const f = fakeCtx();
  const cap = f.ctx.cap.bind(f.ctx);
  f.ctx.cap = (async (capability: string, op: string, args: unknown) => { if (op === "create") throw Object.assign(new Error("file: No space left on device (os error 28)"), { code: "internal" }); return cap(capability, op, args); }) as typeof f.ctx.cap;
  await expect(write(f, "D", [file("a.md")])).rejects.toMatchObject({ code: "invalid_input", detail: { reason: "disk_full" } });
});

it("an undo that could move nothing says so, and can be tried again", async () => {
  const f = fakeCtx();
  const out = await write(f, "D", [file("a.md"), file("b.md")]);
  const cap = f.ctx.cap.bind(f.ctx);
  let shut = true;
  f.ctx.cap = (async (capability: string, op: string, args: never) => {
    if (op === "rename" && shut) throw Object.assign(new Error("file: permission denied by the operating system"), { code: "forbidden" });
    return cap(capability, op, args);
  }) as typeof f.ctx.cap;
  await expect(undo(f, out)).rejects.toMatchObject({ message: "Nothing was moved to Trash. a.md: This folder can’t be changed." });
  expect(here(f)).toEqual(["D/a.md", "D/b.md"]);
  expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toEqual([]);
  shut = false;
  expect(await undo(f, out)).toMatchObject({ putAway: 2 });
});

it("an undo finds the files after their folder was renamed", async () => {
  const f = fakeCtx({ "x.md": "x" }), out = await write(f, "Backups/Notes", [file("a.md"), file("b.md")]);
  await worker["files.rename.v1"]({ path: "Backups/Notes", name: "Old notes" }, f.ctx);
  await worker["files.rename.v1"]({ path: "Backups", name: "Kept" }, f.ctx);
  expect(await undo(f, out)).toMatchObject({ folder: "Kept/Old notes", putAway: 2, leftCount: 0, foldersRemoved: 2, text: "Moved 2 files from “Old notes” to Trash." });
  expect(here(f)).toEqual(["x.md"]);
});

it("a name that is there with its accents written the other way gets a number, or is known by its text", async () => {
  const f = fakeCtx({ "D/Cafe\u0301.md": "mine", "D/Re\u0301sume\u0301.md": "same", "D/plan.md": "p" });
  const out = await write(f, "D", [file("Caf\u00e9.md", "new"), file("R\u00e9sum\u00e9.md", "same"), file("Plan.md", "p"), file("Zo\u00eb.md", "1"), file("Zoe\u0308.md", "2")]);
  // A Mac's disk holds only one of two such names, and refused the second.
  expect(out).toMatchObject({ written: 3, same: 2, skippedCount: 0 });
  expect(here(f)).toEqual(["D/Cafe\u0301.md", "D/Caf\u00e9 2.md", "D/Re\u0301sume\u0301.md", "D/Zoe\u0308 2.md", "D/Zo\u00eb.md", "D/plan.md"].sort());
  expect(await write(f, "D", [file("PLAN.md", "p")])).toMatchObject({ path: "D/plan.md", written: 0, same: 1 });
});

// Files a person saves from a page (files.page.keep.v1), against the real worker on a fake disk.
import { expect, it } from "vitest";
import type { PageFileInput } from "../src/pageFiles";
import { MANY_PREFIX } from "../src/writeMany";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type F = ReturnType<typeof fakeCtx>;
const b64 = (text: string | Uint8Array) => Buffer.from(text as string).toString("base64");
const start = (files: Record<string, string> = {}, actor: unknown = { kind: "app", appId: "dev.mini.browser" }) => { const f = fakeCtx(files); (f.ctx as { actor: unknown }).actor = actor; return f; };
const keep = (f: F, input: PageFileInput) => worker["files.page.keep.v1"](input, f.ctx);
const undo = (f: F, id: string) => worker["files.write.many.undo.v1"]({ id }, f.ctx);
const here = (f: F) => [...f.files.keys()].filter((k) => !k.startsWith(".mini-trash")).sort();
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00]);

it("keeps the files of one save in a new folder, and one undo puts them all in Trash and takes the folder away", async () => {
  const f = start({ "a.md": "a", "Course/mine.txt": "x" });
  const one = await keep(f, { folder: "Course", fresh: true, name: "Week 1.pdf", data: b64(PDF) });
  expect(one).toMatchObject({ folder: "Course 2", path: "Course 2/Week 1.pdf", bytes: 7 });
  expect(f.files.get("Course 2/Week 1.pdf")?.raw?.equals(Buffer.from(PDF))).toBe(true);
  const two = await keep(f, { id: one.id, name: "Week 1.pdf", data: b64("%PDF other") });
  expect(two).toMatchObject({ id: one.id, name: "Week 1 2.pdf", undo: { action: "files.write.many.undo.v1", title: "Move 2 files in “Course 2” to Trash" } });
  expect(await undo(f, one.id)).toMatchObject({ putAway: 2, leftCount: 0, foldersRemoved: 1 });
  expect(here(f)).toEqual(["Course/mine.txt", "a.md"]);
  expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toMatchObject([{ name: "Course 2", kind: "dir" }]);
});

it("adds to a folder that is there, however it is spelled, and its undo leaves what was there and what changed since", async () => {
  const f = start({ "Course/mine.txt": "x" });
  const one = await keep(f, { folder: "course", name: "mine.txt", data: b64("new") });
  expect(one.path).toBe("Course/mine 2.txt");
  await keep(f, { id: one.id, name: "b.pdf", data: b64(PDF) });
  f.files.set("Course/mine 2.txt", { content: "edited by hand", kind: "file", mtime: 5 });
  expect(await undo(f, one.id)).toMatchObject({ putAway: 1, left: [{ name: "mine 2.txt" }], foldersRemoved: 0 });
  expect(here(f)).toEqual(["Course/mine 2.txt", "Course/mine.txt"]);
});

it("puts the parts of a large file together under a hidden name, and shows it only once it is whole", async () => {
  const f = start();
  const a = await keep(f, { folder: "Big", name: "film.mp4", data: b64("one "), more: true });
  expect(here(f)).toEqual([`Big/${a.part}`]);
  expect(a.part).toMatch(/^\.saving-/);
  await keep(f, { id: a.id, name: "film.mp4", data: b64("two "), part: a.part as string, more: true });
  const c = await keep(f, { id: a.id, name: "film.mp4", data: b64("three"), part: a.part as string });
  expect(here(f)).toEqual(["Big/film.mp4"]);
  expect(f.files.get("Big/film.mp4")?.raw?.toString()).toBe("one two three");
  expect(c.bytes).toBe(13);
  const d = await keep(f, { id: a.id, name: "half.mp4", data: b64("half"), more: true });
  await keep(f, { id: a.id, part: d.part as string, drop: true });
  expect(here(f)).toEqual(["Big/film.mp4"]);
});

it("refuses everyone but the Browser", async () => {
  for (const actor of [{ kind: "user" }, { kind: "agent", appId: "dev.mini.browser" }, { kind: "app", appId: "dev.mini.notes" }, {}]) {
    const f = start({}, actor);
    await expect(keep(f, { folder: "D", name: "a.pdf", data: b64(PDF) })).rejects.toMatchObject({ code: "forbidden" });
    expect(here(f)).toEqual([]);
    expect(f.dirs.size).toBe(0);
  }
});

it("keeps a file from the phone the same way, for the person only", async () => {
  const f = start({}, { kind: "user" }), send = (input: PageFileInput) => worker["files.phone.keep.v1"](input, f.ctx);
  const a = await send({ folder: "From your phone", name: "Receipt.pdf", data: b64("%PDF "), more: true });
  const b = await send({ id: a.id, name: "Receipt.pdf", data: b64("rest"), part: a.part as string });
  expect(b).toMatchObject({ path: "From your phone/Receipt.pdf", undo: { action: "files.write.many.undo.v1" } });
  expect(f.files.get("From your phone/Receipt.pdf")?.raw?.toString()).toBe("%PDF rest");
  await expect(send({ folder: "../x", name: "a.pdf", data: b64(PDF) })).rejects.toThrow();
  for (const actor of [{ kind: "agent" }, { kind: "app", appId: "dev.mini.browser" }, { kind: "app", appId: "dev.mini.remote" }]) {
    await expect(worker["files.phone.keep.v1"]({ folder: "D", name: "a.pdf", data: b64(PDF) }, start({}, actor).ctx)).rejects.toMatchObject({ code: "forbidden" });
  }
  const run = start({}, { kind: "user" }); (run.ctx as { task?: string }).task = "t1";
  await expect(worker["files.phone.keep.v1"]({ folder: "D", name: "a.pdf", data: b64(PDF) }, run.ctx)).rejects.toMatchObject({ code: "forbidden" });
});

it("refuses a name or a folder that leads elsewhere, hides something or is closed, and a damaged file", async () => {
  const f = start({ "Taken": "a file" });
  for (const name of ["../a.pdf", "a/b.pdf", "a\\b.pdf", "..", ".env", "id.key", "x\u202Efdp.exe", "con.pdf", "a?.pdf", ".hidden", "", "desktop.ini"]) await expect(keep(f, { folder: "D", name, data: b64(PDF) }), name).rejects.toThrow();
  for (const folder of ["../D", "D/E", ".mini-trash", "", "Taken"]) await expect(keep(f, { folder, name: "a.pdf", data: b64(PDF) }), folder).rejects.toThrow();
  for (const data of ["", "a", "????", undefined]) await expect(keep(f, { folder: "D", name: "a.pdf", data: data as string })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(keep(f, { id: "many_nope", name: "a.pdf", data: b64(PDF) })).rejects.toThrow();
  await expect(keep(f, { id: "many_00000000-0000-0000-0000-000000000000", name: "a.pdf", data: b64(PDF) })).rejects.toMatchObject({ code: "not_found" });
  const ok = await keep(f, { folder: "D", name: "a.pdf", data: b64(PDF) });
  await expect(keep(f, { id: ok.id, name: "b.pdf", data: b64(PDF), part: "a.pdf" })).rejects.toMatchObject({ code: "invalid_input" });
  expect(here(f)).toEqual(["D/a.pdf", "Taken"]);
  expect([...f.store.keys()].filter((k) => k.startsWith(MANY_PREFIX))).toHaveLength(1);
});

it("knows its note by the words in it, so one put back as it was goes with the rest", async () => {
  const f = start();
  const one = await keep(f, { folder: "Course", name: "README.md", data: b64("# Course\n") });
  f.files.set("Course/README.md", { content: "# Course\nmore\n", kind: "file", mtime: 9 });
  await expect(undo(f, one.id)).rejects.toMatchObject({ code: "conflict" });
  f.files.set("Course/README.md", { content: "# Course\n", kind: "file", mtime: 11 });
  expect(await undo(f, one.id)).toMatchObject({ putAway: 1, leftCount: 0, foldersRemoved: 1 });
});

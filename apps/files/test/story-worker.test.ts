// About this file (Labs): the records Files' worker keeps of where files came from, on a fake disk: written only while the switch is
// on, and going along with renames, moves, copies and Trash.
import { describe, expect, it } from "vitest";
import { originKey, readOrigin } from "../src/story/origin";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type F = ReturnType<typeof fakeCtx>;
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
const start = (files: Record<string, string> = {}, on = true) => { const f = fakeCtx(files); f.ctx.settings = on ? { labsFileStory: true } : {}; return f; };
const as = (f: F, actor: unknown) => { (f.ctx as { actor: unknown }).actor = actor; };
const of = (f: F, path: string) => readOrigin(f.store.get(originKey(path)));
const kept = (f: F) => [...f.store.keys()].filter((key) => key.startsWith("origin:")).length;
const picture = async (f: F) => { as(f, { kind: "app", appId: "dev.mini.browser" }); const { path } = await worker["files.picture.keep.v1"]({ name: "Floor plan", mediaType: "image/png", data: PNG, source: { url: "https://a.example/flat?id=4", title: "The flat\u202e" } }, f.ctx); as(f, { kind: "user" }); return path; };

describe("where a file came from", () => {
  it("keeps the page of a kept picture, and nothing while the switch is off", async () => {
    const f = start();
    expect(of(f, await picture(f))).toMatchObject({ url: "https://a.example/flat?id=4", title: "The flat", by: "dev.mini.browser", size: 16 });
    const off = start({}, false);
    await picture(off);
    expect(kept(off)).toBe(0);
  });
  it("keeps the page of files saved from it, and the PDF a copy was made from", async () => {
    const f = start({ "Trip/Lease.pdf": "%PDF" });
    as(f, { kind: "app", appId: "dev.mini.browser" });
    const one = await worker["files.page.keep.v1"]({ folder: "Course", name: "a.pdf", data: Buffer.from("%PDF one").toString("base64"), source: { url: "https://a.example/c", title: "Course" } }, f.ctx);
    expect(of(f, one.path as string)).toMatchObject({ url: "https://a.example/c", title: "Course", size: 8 });
    as(f, { kind: "app", appId: "dev.mini.reader" });
    const { path } = await worker["files.pdf.keep.v1"]({ beside: "Trip/Lease.pdf", name: "Lease filled in", data: Buffer.from("%PDF-1.7 filled").toString("base64") }, f.ctx);
    expect(of(f, path)).toMatchObject({ how: "keep", of: ["Trip/Lease.pdf"] });
  });
  it("never keeps an address that is not a web page", async () => {
    const f = start();
    const { path } = await worker["files.picture.keep.v1"]({ name: "x", mediaType: "image/png", data: PNG, source: { url: "javascript:alert(1)", title: "Press me" } }, f.ctx);
    expect(of(f, path)).toBeNull();
  });
  it("says what the Agent wrote, not what the person did", async () => {
    const f = start();
    await worker["files.create.v1"]({ path: "mine.md", content: "x" }, f.ctx);
    as(f, { kind: "agent", appId: "dev.mini.agent" });
    await worker["files.write.v1"]({ path: "theirs.md", content: "x" }, f.ctx);
    await worker["files.write.v1"]({ path: "mine.md", content: "y" }, f.ctx);
    expect(of(f, "mine.md")).toBeNull(); expect(of(f, "theirs.md")).toMatchObject({ by: "agent", size: 1 });
  });
});

describe("the record goes along with its file", () => {
  it("through a rename, a move and a renamed folder, with the names it had", async () => {
    const f = start({ "Trip/x.md": "x" });
    await picture(f);
    await worker["files.rename.v1"]({ path: "Pictures/Floor plan.png", name: "Flat.png" }, f.ctx);
    await worker["files.move.v1"]({ path: "Pictures/Flat.png", to: "Trip" }, f.ctx);
    await worker["files.rename.v1"]({ path: "Trip", name: "Lisbon" }, f.ctx);
    expect(of(f, "Lisbon/Flat.png")).toMatchObject({ url: "https://a.example/flat?id=4", was: [{ path: "Pictures/Floor plan.png" }, { path: "Pictures/Flat.png" }] });
    expect(kept(f)).toBe(1);
  });
  it("into Trash and back, and is forgotten when Trash is emptied", async () => {
    const f = start();
    const path = await picture(f);
    const { item } = await worker["files.trash.v1"]({ path }, f.ctx);
    // Another file with the same name has nothing to do with it.
    expect(of(f, path)).toBeNull();
    await worker["files.trash.restore.v1"]({ id: item.id }, f.ctx);
    expect(of(f, path)?.title).toBe("The flat");
    await worker["files.trash.v1"]({ path }, f.ctx);
    await worker["files.trash.empty.v1"](undefined, f.ctx);
    expect(kept(f)).toBe(0);
  });
  it("still follows while the switch is off, but notes nothing new", async () => {
    const f = start({ "a.txt": "a" });
    const path = await picture(f);
    f.ctx.settings = {};
    await worker["files.rename.v1"]({ path, name: "Flat.png" }, f.ctx);
    await worker["files.rename.v1"]({ path: "a.txt", name: "b.txt" }, f.ctx);
    expect(of(f, "Pictures/Flat.png")).toMatchObject({ title: "The flat" }); expect(of(f, "Pictures/Flat.png")).not.toHaveProperty("was");
    expect(kept(f)).toBe(1);
  });
  it("says what a copy was copied from, also once that has moved", async () => {
    const f = start({ "Trip/plan.md": "x", "Old/y.md": "y" });
    const { path } = await worker["files.copy.v1"]({ path: "Trip/plan.md", to: "Old" }, f.ctx);
    await worker["files.rename.v1"]({ path: "Trip/plan.md", name: "Lisbon.md" }, f.ctx);
    expect(of(f, path)).toMatchObject({ how: "copy", of: ["Trip/Lisbon.md"] });
  });
  it("a file that arrives under the name of one that is gone does not take over its record", async () => {
    const f = start({ "b.png": "other" });
    const path = await picture(f);
    f.files.delete(path);
    f.files.set("Work/Floor plan.png", { content: "other", kind: "file", mtime: 1 }); f.dirs.add("Pictures");
    await worker["files.move.v1"]({ path: "Work/Floor plan.png", to: "Pictures" }, f.ctx);
    expect(of(f, path)).not.toHaveProperty("url");
  });
  it("never stands in the way of the rename itself", async () => {
    const f = start({ "a.txt": "a" });
    f.store.set("origin:broken", { path: 4 });
    const cap = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = (async (id: string, op: string, args: { key?: string }) => { if (op === "set" && args.key?.startsWith("origin:")) throw new Error("full"); return cap(id, op, args); }) as typeof f.ctx.cap;
    await expect(worker["files.rename.v1"]({ path: "a.txt", name: "b.txt" }, f.ctx)).resolves.toMatchObject({ path: "b.txt" });
  });
});

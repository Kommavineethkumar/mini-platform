// files.made.keep.v1 and files.made.look.v1: a board kept as a picture or as slides, and brought up to date in the same place.
import { describe, expect, it } from "vitest";
import { pptx } from "../../../ui/deck/src/index";
import manifest from "../manifest.json";
import { isMadeRevision, madeName, madeRevision, MAX_MADE_BYTES, notThatKind, zipNames } from "../src/made/keep";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const png = (tail: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]), Buffer.from(tail)]);
const ONE = png("first"), TWO = png("second board");
const deck = (title: string) => Buffer.from(pptx({ title, size: { w: 1280, h: 720 }, slides: [{ title, items: [] }, { title: "Two", items: [] }] }));
type Fake = ReturnType<typeof fakeCtx>;
const keep = (f: Fake, input: Record<string, unknown> = {}) => worker["files.made.keep.v1"]({ name: "Launch plan", mediaType: "image/png", data: ONE.toString("base64"), ...input } as never, f.ctx);
const look = (f: Fake, path: unknown) => worker["files.made.look.v1"]({ path } as never, f.ctx);
const disk = (f: Fake) => [...f.files.keys()].sort();

describe("keeping a new file", () => {
  it("puts a picture in Pictures and slides in Presentations, whole, and never replaces", async () => {
    const f = fakeCtx(), slides = deck("Launch");
    const first = await keep(f);
    expect(first).toMatchObject({ path: "Pictures/Launch plan.png", name: "Launch plan.png", bytes: ONE.length, replaced: false });
    expect(isMadeRevision(first.revision)).toBe(true);
    expect(f.files.get("Pictures/Launch plan.png")?.raw?.equals(ONE)).toBe(true);
    await expect(keep(f, { data: TWO.toString("base64") })).resolves.toMatchObject({ path: "Pictures/Launch plan 2.png" });
    expect(f.files.get("Pictures/Launch plan.png")?.raw?.equals(ONE)).toBe(true);
    await expect(keep(f, { mediaType: PPTX, data: slides.toString("base64") })).resolves.toMatchObject({ path: "Presentations/Launch plan.pptx" });
    expect(disk(f)).toEqual(["Pictures/Launch plan 2.png", "Pictures/Launch plan.png", "Presentations/Launch plan.pptx"]);
  });
  it("tries the next name when another call takes one first", async () => {
    const f = fakeCtx({ "Pictures/a.txt": "" }), base = f.ctx.cap.bind(f.ctx);
    let raced = false;
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (op === "rename" && !raced) { raced = true; f.files.set("Pictures/Launch plan.png", { content: "theirs", kind: "file", mtime: 1 }); }
      return base<T>(capability, op, args);
    };
    await expect(keep(f)).resolves.toMatchObject({ path: "Pictures/Launch plan 2.png" });
    expect(f.files.get("Pictures/Launch plan.png")?.content).toBe("theirs");
    expect(disk(f).filter((p) => p.includes(".mini-made"))).toEqual([]);
  });
  it("offers to take the new file back, and only while nobody changed it", async () => {
    const f = fakeCtx(), out = await keep(f);
    expect(out.undo).toMatchObject({ action: "files.trash.v1", input: { path: "Pictures/Launch plan.png" }, title: "Move “Launch plan.png” to Trash" });
    f.files.set("Pictures/Launch plan.png", { content: "", raw: TWO, kind: "file", mtime: 5 });
    await expect(worker["files.trash.v1"](out.undo?.input as never, f.ctx)).rejects.toMatchObject({ code: "conflict" });
  });
  it("leaves no half file when the disk is full", async () => {
    const f = fakeCtx({ "Pictures/a.txt": "" }), base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (op !== "create") return base<T>(capability, op, args);
      const whole = args as { content: string };
      await base(capability, op, { ...whole, content: whole.content.slice(0, 8) });
      throw new Error("No space left on device");
    };
    await expect(keep(f)).rejects.toThrow("No space left");
    expect(disk(f)).toEqual(["Pictures/a.txt"]);
  });
  it("refuses what is not that kind, damaged, too large or in the folder's place, and writes nothing", async () => {
    const f = fakeCtx(), refused = (input: Record<string, unknown>) => expect(keep(f, input)).rejects;
    await refused({ data: Buffer.from("#!/bin/sh\necho hello there").toString("base64") }).toMatchObject({ code: "invalid_input", message: "This is not a PNG picture, so it was not kept." });
    await refused({ mediaType: PPTX }).toThrow("This is not a PowerPoint file");
    await refused({ data: deck("x").toString("base64") }).toThrow("This is not a PNG picture");
    await refused({ mediaType: "application/zip" }).toThrow("This is another kind of file.");
    await refused({ mediaType: "toString" }).toThrow("This is another kind of file.");
    await refused({ data: `data:image/png;base64,${ONE.toString("base64")}` }).toMatchObject({ code: "invalid_input" });
    await refused({ data: `${ONE.toString("base64").slice(0, 24)}%%%%` }).toThrow("arrived damaged");
    await refused({ data: "" }).toThrow("There is no file to keep.");
    await refused({ name: 4 }).toThrow("Give the file a name.");
    await refused({ replace: "Pictures/a.png" }).toThrow("{ path, revision }");
    await refused({ data: ONE.toString("base64").slice(0, 20) + "A".repeat(Math.ceil((MAX_MADE_BYTES * 4) / 3 / 4) * 4) }).toThrow("larger than 10.0 MB");
    expect(disk(f)).toEqual([]);
    const g = fakeCtx({ Pictures: "a list" });
    await expect(keep(g)).rejects.toMatchObject({ code: "conflict" });
    expect(disk(g)).toEqual(["Pictures"]);
  });
  it("cannot be talked out of the folder by a name", async () => {
    const f = fakeCtx();
    await expect(keep(f, { name: "../../.ssh/id_rsa" })).resolves.toMatchObject({ path: "Pictures/ssh id_rsa.png" });
    expect(madeName("../deck.pptx", PPTX)).toBe("deck.pptx");
    expect(madeName(" ", PPTX)).toBe("Slides.pptx");
    expect(madeName("Picture day", PPTX)).toBe("Picture day.pptx");
    expect(madeName("v1.2 plan", PPTX)).toBe("v1.2 plan.pptx");
  });
});

describe("bringing one up to date", () => {
  const kept = async () => { const f = fakeCtx(), out = await keep(f); return { f, out, replace: { path: out.path, revision: out.revision } }; };
  it("replaces the file in place, and the new revision is the one to replace next", async () => {
    const { f, replace } = await kept();
    const out = await keep(f, { data: TWO.toString("base64"), replace });
    expect(out).toMatchObject({ path: "Pictures/Launch plan.png", name: "Launch plan.png", replaced: true, bytes: TWO.length });
    expect(out.revision).not.toBe(replace.revision);
    expect(out.undo).toBeUndefined();
    expect(f.files.get("Pictures/Launch plan.png")?.raw?.equals(TWO)).toBe(true);
    await expect(look(f, out.path)).resolves.toEqual({ path: out.path, exists: true, revision: out.revision });
    await expect(keep(f, { replace })).rejects.toMatchObject({ code: "conflict" });
    expect(disk(f)).toEqual(["Pictures/Launch plan.png"]);
  });
  it("leaves one a person changed, also when its size is the same", async () => {
    const { f, replace } = await kept();
    for (const theirs of [png("drawn on by hand"), png("thirs")]) {
      f.files.set(replace.path, { content: "", raw: theirs, kind: "file", mtime: 100 });
      await expect(keep(f, { data: TWO.toString("base64"), replace })).rejects.toMatchObject({ code: "conflict", message: "“Launch plan.png” was changed since it was saved, so it was left as it is." });
      expect(f.files.get(replace.path)?.raw?.equals(theirs)).toBe(true);
    }
    expect(disk(f)).toEqual([replace.path]);
  });
  it("leaves one that changed while the new one was being written", async () => {
    const { f, replace } = await kept(), base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      const r = await base<T>(capability, op, args);
      if (op === "create") f.files.set(replace.path, { content: "", raw: png("after"), kind: "file", mtime: 999 });
      return r;
    };
    await expect(keep(f, { data: TWO.toString("base64"), replace })).rejects.toMatchObject({ code: "conflict" });
    expect(f.files.get(replace.path)?.raw?.equals(png("after"))).toBe(true);
    expect(disk(f)).toEqual([replace.path]);
  });
  it("keeps the old file when the swap fails, and takes its own away", async () => {
    const { f, replace } = await kept(), base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => { if (op === "rename") throw new Error("I/O error"); return base<T>(capability, op, args); };
    await expect(keep(f, { data: TWO.toString("base64"), replace })).rejects.toThrow("I/O error");
    expect(f.files.get(replace.path)?.raw?.equals(ONE)).toBe(true);
    expect(disk(f)).toEqual([replace.path]);
  });
  it("refuses a file that is gone, a folder, a link, another kind, and any place it may not reach", async () => {
    const { f, replace } = await kept(), data = TWO.toString("base64"), to = (path: unknown, revision: unknown = replace.revision) => expect(keep(f, { data, replace: { path, revision } })).rejects;
    await to("Pictures/Gone.png").toMatchObject({ code: "not_found" });
    f.dirs.add("Album.png");
    await to("Album.png").toMatchObject({ code: "conflict" });
    f.files.set("Link.png", { content: "", kind: "symlink", mtime: 1 });
    await to("Link.png").toMatchObject({ code: "conflict" });
    await to("notes.md").toMatchObject({ code: "invalid_input" });
    await to("Presentations/Deck.pptx").toMatchObject({ code: "invalid_input" });
    await to("../outside.png").toThrow("leaves the active workspace");
    await to("/etc/x.png").toThrow("inside the active workspace");
    await to(".ssh/x.png").toThrow("blocked");
    await to(".mini-trash/t_1/x.png").toThrow("Trash is managed by Files");
    await to(replace.path, "").toThrow("{ path, revision }");
    await to(replace.path, null).toMatchObject({ code: "invalid_input" });
    expect(f.files.get(replace.path)?.raw?.equals(ONE)).toBe(true);
  });
});

describe("looking at one", () => {
  it("says whether it is there, and nothing about any other kind of file", async () => {
    const f = fakeCtx({ "secret.txt": "words", ".env": "KEY=1" }), out = await keep(f);
    await expect(look(f, "Pictures/None.png")).resolves.toEqual({ path: "Pictures/None.png", exists: false });
    expect(Object.keys(await look(f, out.path)).sort()).toEqual(["exists", "path", "revision"]);
    await expect(look(f, "secret.txt")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(look(f, ".env")).rejects.toThrow("blocked");
    await expect(look(f, "../x.png")).rejects.toThrow("leaves the active workspace");
  });
});

describe("knowing slides by what is in them", () => {
  const b64 = (b: Buffer) => b.toString("base64");
  it("reads the names of the parts Mini's own writer makes", () => {
    const names = zipNames(b64(deck("Launch")));
    expect(names).toContain("ppt/presentation.xml");
    expect(names).toContain("ppt/slides/slide2.xml");
    expect(notThatKind(b64(deck("Launch")), PPTX)).toBeNull();
  });
  it("takes no half zip, no other zip and no macros", () => {
    const whole = deck("Launch");
    expect(zipNames(b64(whole.subarray(0, whole.length - 5)))).toBeNull();
    expect(zipNames(b64(whole.subarray(4)))).toBeNull();
    expect(zipNames("")).toBeNull();
    const renamed = Buffer.from(whole.toString("latin1").replaceAll("ppt/presentation.xml", "ppt/presentatiox.xml"), "latin1");
    const macros = Buffer.from(whole.toString("latin1").replaceAll("ppt/slides/slide2.xml", "ppt/xx/vbaProject.bin"), "latin1");
    for (const other of [renamed, macros]) {
      expect(zipNames(b64(other))).not.toBeNull();
      expect(notThatKind(b64(other), PPTX)).toContain("not a PowerPoint file");
    }
  });
  it("gives every change another revision", () => {
    expect(madeRevision(b64(ONE))).not.toBe(madeRevision(b64(TWO)));
    expect(isMadeRevision("12-zz")).toBe(false);
  });
});

it("is declared like its neighbours: one that writes, one that only looks", () => {
  const of = (id: string) => manifest.actions.find((a) => a.id === id);
  expect(of("files.made.keep.v1")).toMatchObject({ sideEffect: "local", handler: "worker" });
  expect(of("files.made.look.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
});

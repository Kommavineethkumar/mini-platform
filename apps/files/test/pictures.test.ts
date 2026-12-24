import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { MAX_PICTURE_BYTES, bytesOf, firstBytes, pictureName, pictureTypeOf } from "../src/pictures/keep";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0xff, 0xfe, 0x01]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]);
const WEBP = Buffer.from("RIFF\x10\0\0\0WEBPVP8 ", "latin1");
const GIF = Buffer.from("GIF89a\x01\0\x01\0", "latin1");
const keep = (f: ReturnType<typeof fakeCtx>, input: Record<string, unknown>) => worker["files.picture.keep.v1"]({ name: "Floor plan.png", mediaType: "image/png", data: PNG.toString("base64"), ...input } as never, f.ctx);
const pictures = (f: ReturnType<typeof fakeCtx>) => [...f.files.keys()];

describe("keeping a picture", () => {
  it("makes the Pictures folder, writes the bytes as they came, and never replaces", async () => {
    const f = fakeCtx();
    await expect(keep(f, {})).resolves.toEqual({ path: "Pictures/Floor plan.png", name: "Floor plan.png", bytes: PNG.length });
    expect(f.files.get("Pictures/Floor plan.png")?.raw?.equals(PNG)).toBe(true);
    await expect(keep(f, {})).resolves.toMatchObject({ path: "Pictures/Floor plan 2.png", name: "Floor plan 2.png" });
    expect(pictures(f)).toEqual(["Pictures/Floor plan.png", "Pictures/Floor plan 2.png"]);
    expect(f.calls.filter((c) => c.op === "mkdir")).toHaveLength(1);
  });
  it("tries the next name when another call takes one first", async () => {
    const f = fakeCtx({ "Pictures/a.txt": "" }), base = f.ctx.cap.bind(f.ctx);
    let raced = false;
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (op === "create" && !raced) { raced = true; f.files.set("Pictures/Floor plan.png", { content: "theirs", kind: "file", mtime: 1 }); }
      return base<T>(capability, op, args);
    };
    await expect(keep(f, {})).resolves.toMatchObject({ path: "Pictures/Floor plan 2.png" });
    expect(f.files.get("Pictures/Floor plan.png")?.content).toBe("theirs");
  });
  it("takes all four kinds, by their bytes and not their name", async () => {
    const f = fakeCtx();
    for (const [mediaType, bytes, name] of [["image/jpeg", JPEG, "Shop front.jpg"], ["image/webp", WEBP, "Shop front.webp"], ["image/gif", GIF, "Shop front.gif"]] as const) {
      await expect(keep(f, { name: "Shop front.png", mediaType, data: bytes.toString("base64") })).resolves.toMatchObject({ name });
    }
  });
  it("refuses what is not that picture, and writes nothing", async () => {
    const f = fakeCtx(), refused = (input: Record<string, unknown>) => expect(keep(f, input)).rejects;
    await refused({ data: JPEG.toString("base64") }).toMatchObject({ code: "invalid_input", message: "This is not a PNG picture, so it was not kept." });
    await refused({ data: Buffer.from("#!/bin/sh\nrm -rf ~").toString("base64") }).toThrow("This is not a PNG picture");
    await refused({ mediaType: "image/svg+xml" }).toThrow("Files keeps PNG, JPEG, WebP and GIF pictures.");
    await refused({ mediaType: "toString" }).toThrow("Files keeps PNG, JPEG, WebP and GIF pictures.");
    await refused({ data: `data:image/png;base64,${PNG.toString("base64")}` }).toThrow("arrived damaged");
    await refused({ data: `${PNG.toString("base64").slice(0, 24)}%%%%` }).toThrow("This picture arrived damaged, so it was not kept.");
    await refused({ data: "" }).toThrow("There is no picture to keep.");
    await refused({ name: 4 }).toThrow("Give the picture a name.");
    await refused({ source: "https://example.com" }).toThrow("where the picture came from");
    await refused({ source: { url: 4 } }).toThrow("where the picture came from");
    expect(pictures(f)).toEqual([]);
    // Only the one whose damage is past its first bytes reaches the host, which decodes it before it makes a file.
    expect(f.calls.filter((c) => c.op === "create").map((c) => c.args.content.slice(-4))).toEqual(["%%%%"]);
  });
  it("refuses one that is too large before it looks at the disk", async () => {
    const f = fakeCtx(), data = PNG.toString("base64").slice(0, 24) + "A".repeat(Math.ceil((MAX_PICTURE_BYTES * 4) / 3 / 4) * 4);
    await expect(keep(f, { data })).rejects.toMatchObject({ code: "invalid_input", message: "This picture is larger than 10.0 MB, the most Files can keep." });
    expect(f.calls).toEqual([]);
  });
  it("says so when a file is in the folder's place", async () => {
    const f = fakeCtx({ Pictures: "a list" });
    await expect(keep(f, {})).rejects.toMatchObject({ code: "conflict" });
    expect(f.files.get("Pictures")?.content).toBe("a list");
  });
  it("cannot be talked out of the folder by a name", async () => {
    const f = fakeCtx();
    await expect(keep(f, { name: "../../.ssh/id_rsa" })).resolves.toMatchObject({ path: "Pictures/ssh id_rsa.png" });
    await expect(keep(f, { name: "/etc/passwd" })).resolves.toMatchObject({ path: "Pictures/etc passwd.png" });
    await expect(keep(f, { name: ".env" })).resolves.toMatchObject({ path: "Pictures/env.png" });
  });
});

describe("a picture's name", () => {
  it("keeps the words and gives the ending its kind has", () => {
    expect(pictureName("Kitchen: before / after.PNG", "image/png")).toBe("Kitchen before after.png");
    expect(pictureName("IMG_2041.JPEG", "image/jpeg")).toBe("IMG_2041.jpg");
    expect(pictureName("chart.png", "image/jpeg")).toBe("chart.jpg");
    expect(pictureName("v1.2 notes", "image/webp")).toBe("v1.2 notes.webp");
    expect(pictureName("Café 屋台 🍜.gif", "image/gif")).toBe("Café 屋台 🍜.gif");
  });
  it("takes out what a file name cannot hold, and what hides its real ending", () => {
    expect(pictureName("invoice\u202egnp.exe", "image/png")).toBe("invoice gnp.exe.png");
    expect(pictureName("a\u0000b\nc", "image/png")).toBe("a b c.png");
    expect(pictureName("CON", "image/png")).toBe("CON picture.png");
    expect(pictureName(`${"n".repeat(400)}.png`, "image/png")).toBe(`${"n".repeat(100)}.png`);
  });
  it("falls back to where it came from, then to a plain word", () => {
    expect(pictureName("  ", "image/png", "Price list | Oak & Son")).toBe("Price list Oak & Son.png");
    expect(pictureName("...", "image/png")).toBe("Picture.png");
  });
});

describe("reading a picture back", () => {
  it("gives the same bytes and what kind they are", async () => {
    const f = fakeCtx();
    const { path } = await keep(f, { name: "photo", mediaType: "image/jpeg", data: JPEG.toString("base64") });
    await expect(worker["files.picture.read.v1"]({ path }, f.ctx)).resolves.toEqual({ path, mediaType: "image/jpeg", data: JPEG.toString("base64"), bytes: JPEG.length });
  });
  it("refuses anything outside the workspace, blocked, in Trash, gone, or not a picture", async () => {
    const f = fakeCtx({ "notes.txt": "hello there, this is text", "Pictures/fake.png": "<svg onload=alert(1)>", "Pictures/tiny.png": "" });
    const refused = (path: unknown) => expect(worker["files.picture.read.v1"]({ path } as never, f.ctx)).rejects;
    await refused("../other/photo.png").toThrow("This path leaves the active workspace and is blocked.");
    await refused("/etc/passwd").toThrow("Choose a path inside the active workspace.");
    await refused(".ssh/photo.png").toThrow("Credential and token folders are blocked.");
    await refused("certs/site.key").toThrow("Secret or private-key files are blocked.");
    await refused(".mini-trash/t_1/photo.png").toThrow("Trash is managed by Files.");
    await refused("").toThrow("Name the picture to read.");
    await refused(undefined).toThrow('"path" must be a string');
    await refused("Pictures/gone.png").toMatchObject({ code: "not_found" });
    await refused("Pictures").toThrow("Pictures is not a picture.");
    for (const path of ["notes.txt", "Pictures/fake.png", "Pictures/tiny.png"]) await refused(path).toMatchObject({ code: "invalid_input", message: `${path} is not a PNG, JPEG, WebP or GIF picture.` });
    // Nothing of a file that is not a picture was read past its first bytes.
    expect(f.calls.filter((c) => c.op === "read").every((c) => c.args.length === 16)).toBe(true);
  });
  it("refuses one that is too large without reading it", async () => {
    const f = fakeCtx({ "big.png": "" }), base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => op === "stat" ? { exists: true, kind: "file", size: MAX_PICTURE_BYTES + 1 } as T : base<T>(capability, op, args);
    await expect(worker["files.picture.read.v1"]({ path: "big.png" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input" });
    expect(f.calls).toEqual([]);
  });
});

describe("the small parts", () => {
  it("reads base64 as Node does, and counts its bytes", () => {
    for (const n of [1, 2, 3, 15, 16, 17]) {
      const bytes = Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + 200) % 256)), data = bytes.toString("base64");
      expect(firstBytes(data, 16)).toEqual([...bytes.subarray(0, 16)]);
      expect(bytesOf(data)).toBe(n);
    }
    expect(firstBytes("not base64!!", 4)).toBeNull();
    expect(pictureTypeOf([])).toBeNull();
  });
  it("the manifest says what each does", () => {
    const action = (id: string) => manifest.actions.find((a) => a.id === id);
    expect(action("files.picture.keep.v1")).toMatchObject({ sideEffect: "local", handler: "worker", preview: { template: "Keeps the picture “{name}” in the Pictures folder" } });
    expect(action("files.picture.read.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
});

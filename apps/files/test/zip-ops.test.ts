// Compress and extract as the worker does them, on a fake disk that keeps exact bytes.
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { TRASH_DIR } from "../src/core";
import { WORKSPACE } from "../src/policy";
import worker from "../src/worker";
import { MAX_ZIP_ITEMS, readZip, unzipItem } from "../src/zip";
import { fakeCtx } from "./fake-ctx";
import { buildZip } from "./zip-fixtures";

type Fake = ReturnType<typeof fakeCtx>;
const text = (s: string) => new TextEncoder().encode(s);
const TRASH_MANAGED = "Trash is managed by Files. Open Trash to put items back or empty it.";
function noise(length: number, seed = 7) {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; out[i] = x >>> 24; }
  return out;
}
/** Put a file of exact bytes on the fake disk. */
const put = (f: Fake, path: string, bytes: Uint8Array) => { f.files.set(path, { content: "", kind: "file", mtime: 100, bytes }); };
/** Turn a file on the fake disk into a symbolic link, as the host lists one. */
const link = (f: Fake, path: string) => { const file = f.files.get(path); if (file) file.kind = "symlink"; };
const bytesOf = (f: Fake, path: string) => { const file = f.files.get(path); if (!file) throw new Error(`no file at ${path}`); return file.bytes ?? text(file.content); };
/** Everything on the fake disk, to show that a refused call changed nothing. */
const snapshot = (f: Fake) => JSON.stringify([[...f.files.keys()].sort(), [...f.dirs].sort()]);
const ops = (f: Fake, ...names: string[]) => f.calls.filter((c) => c.capability === "host.fs" && names.includes(c.op));
/** Make some host.fs calls fail, as a read-only folder or a full disk would. */
function failing(f: Fake, when: (op: string, args: { path?: string }) => boolean, error: Error = Object.assign(new Error("this folder is read-only"), { code: "forbidden" })) {
  const base = f.ctx.cap.bind(f.ctx);
  f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
    if (capability === "host.fs" && when(op, (args ?? {}) as { path?: string })) throw error;
    return base<T>(capability, op, args);
  };
}
const zip = (f: Fake, path: string) => worker["files.zip.v1"]({ path }, f.ctx);
const unzip = (f: Fake, path: string) => worker["files.unzip.v1"]({ path }, f.ctx);

describe("the manifest", () => {
  it.each(["files.zip.v1", "files.unzip.v1"])("declares %s as a local change with time to finish", (id) => {
    const action = manifest.actions.find((a) => a.id === id) as { sideEffect: string; handler: string; timeoutMs?: number } | undefined;
    expect(action).toMatchObject({ sideEffect: "local", handler: "worker", timeoutMs: 300_000 });
  });
});

describe("compresses a file or folder to a .zip", () => {
  it("compresses a folder to a .zip beside it, with everything in it", async () => {
    const f = fakeCtx({ "work/docs/a.txt": "alpha ".repeat(500), "work/docs/sub/b.md": "# b", "work/other.txt": "x" });
    put(f, "work/docs/photo.png", noise(4000));
    f.dirs.add("work/docs/empty");
    const out = await zip(f, "work/docs");
    expect(out).toMatchObject({ path: "work/docs.zip", from: "work/docs", files: 3, skipped: 0 });
    const bytes = bytesOf(f, "work/docs.zip");
    expect(out.bytes).toBe(bytes.length);
    const items = readZip(bytes);
    expect(items.map((i) => `${i.path}${i.dir ? "/" : ""}`).sort()).toEqual(["docs/", "docs/a.txt", "docs/empty/", "docs/photo.png", "docs/sub/", "docs/sub/b.md"]);
    const item = (path: string) => { const found = items.find((i) => i.path === path); if (!found) throw new Error(`no ${path} in the zip`); return found; };
    expect(new TextDecoder().decode(unzipItem(bytes, item("docs/a.txt")))).toBe("alpha ".repeat(500));
    expect(unzipItem(bytes, item("docs/photo.png"))).toEqual(noise(4000));
    // Text that repeats is stored smaller; the zip is smaller than what went in.
    expect(item("docs/a.txt").method).toBe(8);
    expect(bytes.length).toBeLessThan(3000 + 4000);
    // The originals are only read.
    expect(f.files.get("work/docs/a.txt")?.content).toBe("alpha ".repeat(500));
    expect(ops(f, "write", "rename", "remove")).toEqual([]);
  });

  it("stamps each item with the time its file or folder was last changed, not the time of the zip", async () => {
    const at = (iso: string) => Date.parse(iso);
    const f = fakeCtx({ "work/docs/a.txt": "alpha", "work/docs/sub/b.md": "# b", "work/solo.txt": "one" });
    const set = (path: string, mtime: number) => { const rec = f.files.get(path); if (!rec) throw new Error(`no ${path}`); rec.mtime = mtime; };
    set("work/docs/a.txt", at("2021-03-04T05:06:08Z"));
    set("work/docs/sub/b.md", at("2019-12-31T23:59:58Z"));
    set("work/solo.txt", at("2015-07-01T12:00:00Z"));
    /** Each item's DOS stamp as the zip's directory holds it, said as UTC. */
    const stamps = (bytes: Uint8Array) => {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out: Record<string, string> = {};
      for (let i = 0; i + 46 <= bytes.length; i++) {
        if (v.getUint32(i, true) !== 0x02014b50) continue;
        const [time, date, n] = [v.getUint16(i + 12, true), v.getUint16(i + 14, true), v.getUint16(i + 28, true)];
        const name = new TextDecoder().decode(bytes.subarray(i + 46, i + 46 + n));
        out[name] = new Date(Date.UTC(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2)).toISOString().slice(0, 19);
      }
      return out;
    };
    await zip(f, "work/docs");
    const folder = stamps(bytesOf(f, "work/docs.zip"));
    expect(folder["docs/a.txt"]).toBe("2021-03-04T05:06:08");
    expect(folder["docs/sub/b.md"]).toBe("2019-12-31T23:59:58");
    // the fake's folders were all changed at 100 ms after 1970, before a zip can say: the zip's earliest day, not today
    expect(folder["docs/sub/"]).toBe("1980-01-01T00:00:00");
    await zip(f, "work/solo.txt");
    expect(stamps(bytesOf(f, "work/solo.zip"))["solo.txt"]).toBe("2015-07-01T12:00:00");
  });

  it("compresses one file, named after it without its extension", async () => {
    const f = fakeCtx({ "notes/report.final.txt": "hello hello hello hello hello hello" });
    await expect(zip(f, "notes/report.final.txt")).resolves.toMatchObject({ path: "notes/report.final.zip", files: 1 });
    const bytes = bytesOf(f, "notes/report.final.zip");
    expect(readZip(bytes).map((i) => i.path)).toEqual(["report.final.txt"]);
  });

  it("never replaces a zip that is already there: the new one gets a number", async () => {
    const f = fakeCtx({ "docs/a.txt": "new", "docs.zip": "mine, not a zip at all", "docs 2.zip": "also mine" });
    await expect(zip(f, "docs")).resolves.toMatchObject({ path: "docs 3.zip" });
    expect(f.files.get("docs.zip")?.content).toBe("mine, not a zip at all");
    expect(f.files.get("docs 2.zip")?.content).toBe("also mine");
    expect(ops(f, "write")).toEqual([]);
  });

  it("leaves out what Files never opens and links, and says how many", async () => {
    const f = fakeCtx({ "app/main.ts": "code", "app/.env": "SECRET=1", "app/.ssh/id": "key", "app/link": "elsewhere" });
    link(f, "app/link");
    const out = await zip(f, "app");
    expect(out).toMatchObject({ files: 1, skipped: 3 });
    expect(readZip(bytesOf(f, "app.zip")).map((i) => i.path)).toEqual(["app", "app/main.ts"]);
    expect(ops(f, "read").map((c) => c.args.path)).toEqual([`${WORKSPACE}/app/main.ts`]);
  });

  it("refuses Trash, the workspace folder, a missing item and a link", async () => {
    const f = fakeCtx({ [`${TRASH_DIR}/t_1/old.txt`]: "old", "a.txt": "a", "link": "x" });
    link(f, "link");
    const before = snapshot(f);
    await expect(zip(f, TRASH_DIR)).rejects.toThrow(TRASH_MANAGED);
    await expect(zip(f, `${TRASH_DIR}/t_1/old.txt`)).rejects.toThrow(TRASH_MANAGED);
    await expect(zip(f, "")).rejects.toThrow("The workspace folder itself cannot be compressed. Open it and compress a folder inside.");
    await expect(zip(f, "gone.txt")).rejects.toMatchObject({ code: "not_found", message: "gone.txt no longer exists." });
    await expect(zip(f, "link")).rejects.toThrow("link is a link, which Files does not compress.");
    await expect(zip(f, "../a.txt")).rejects.toThrow("This path leaves the active workspace and is blocked.");
    expect(snapshot(f)).toBe(before);
  });

  it("stops at 2000 items and says so, also for a folder that lists 200,000 files", async () => {
    const f = fakeCtx({ "huge/keep.txt": "x" });
    const base = f.ctx.cap.bind(f.ctx);
    const listing = Array.from({ length: 200_000 }, (_, i) => ({ name: `f${i}.txt`, kind: "file", size: 1, mtime: 1 }));
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) =>
      capability === "host.fs" && op === "list" && (args as { path: string }).path === `${WORKSPACE}/huge` ? { entries: listing } as T : base<T>(capability, op, args);
    const before = snapshot(f), started = performance.now();
    await expect(zip(f, "huge")).rejects.toMatchObject({ code: "invalid_input", message: `This folder holds more than ${MAX_ZIP_ITEMS} items, the most Files can compress at once. Nothing was compressed.` });
    expect(performance.now() - started).toBeLessThan(2000);
    // Bounded work: nothing was read, and nothing was written.
    expect(ops(f, "read", "create", "mkdir", "write")).toEqual([]);
    expect(snapshot(f)).toBe(before);
  });

  it("refuses a file or a folder that is too large before reading any of it", async () => {
    const f = fakeCtx({});
    put(f, "big/one.bin", new Uint8Array(9 * 1024 * 1024));
    put(f, "big/two.bin", new Uint8Array(9 * 1024 * 1024));
    put(f, "big/three.bin", new Uint8Array(9 * 1024 * 1024));
    put(f, "video.mov", new Uint8Array(10 * 1024 * 1024 + 1));
    await expect(zip(f, "big")).rejects.toThrow("This folder is larger than 20.0 MB, the most Files can compress at once. Nothing was compressed.");
    await expect(zip(f, "video.mov")).rejects.toThrow("“video.mov” is larger than 10.0 MB, the most Files can compress. Nothing was compressed.");
    expect(ops(f, "read", "create")).toEqual([]);
  });

  it("refuses when the zip itself would pass 10 MB, and writes nothing", async () => {
    const f = fakeCtx({});
    put(f, "raw/a.bin", noise(6 * 1024 * 1024, 1));
    put(f, "raw/b.bin", noise(6 * 1024 * 1024, 2));
    await expect(zip(f, "raw")).rejects.toThrow("The zip of “raw” would be larger than 10.0 MB, the most Files can write. Nothing was compressed.");
    expect(ops(f, "create")).toEqual([]);
    expect(f.files.has("raw.zip")).toBe(false);
  });

  it("writes nothing in a folder Files may only read", async () => {
    const f = fakeCtx({ "docs/a.txt": "a" });
    failing(f, (op) => ["create", "write", "mkdir"].includes(op));
    const before = snapshot(f);
    await expect(zip(f, "docs")).rejects.toThrow("this folder is read-only");
    expect(snapshot(f)).toBe(before);
  });
});

describe("extracts a .zip into a new folder beside it", () => {
  const sample = () => buildZip([
    { name: "readme.txt", data: text("hello") },
    { name: "img/" },
    { name: "img/photo.png", data: noise(5000), deflate: true },
    { name: "deep/er/notes.md", data: text("# notes ".repeat(200)), deflate: true },
    { name: "empty/" },
  ]);

  it("extracts into a new folder named after the zip, byte for byte", async () => {
    const f = fakeCtx({ "inbox/other.txt": "x" });
    put(f, "inbox/photos.zip", sample());
    const out = await unzip(f, "inbox/photos.zip");
    expect(out).toMatchObject({ path: "inbox/photos", from: "inbox/photos.zip", files: 3, skipped: 0, bytes: 5 + 5000 + 1600 });
    expect(f.files.get("inbox/photos/readme.txt")?.content).toBe("hello");
    expect(bytesOf(f, "inbox/photos/img/photo.png")).toEqual(noise(5000));
    expect(f.files.get("inbox/photos/deep/er/notes.md")?.content).toBe("# notes ".repeat(200));
    expect(f.dirs.has("inbox/photos/empty")).toBe(true);
    // The zip stays, and nothing else in the folder is touched.
    expect(bytesOf(f, "inbox/photos.zip")).toEqual(sample());
    expect(f.files.get("inbox/other.txt")?.content).toBe("x");
    expect(ops(f, "write", "rename", "remove")).toEqual([]);
  });

  it("never writes into a folder that is already there: the new one gets a number", async () => {
    const f = fakeCtx({ "photos/readme.txt": "mine", "photos 2": "a file with that name" });
    put(f, "photos.zip", sample());
    await expect(unzip(f, "photos.zip")).resolves.toMatchObject({ path: "photos 3" });
    expect(f.files.get("photos/readme.txt")?.content).toBe("mine");
    expect(f.files.get("photos 2")?.content).toBe("a file with that name");
    expect(f.files.get("photos 3/readme.txt")?.content).toBe("hello");
    expect([...f.files.keys()].filter((k) => k.startsWith("photos/"))).toEqual(["photos/readme.txt"]);
  });

  it("opens a zip Files made back into the same tree", async () => {
    const f = fakeCtx({ "docs/a.txt": "alpha ".repeat(300), "docs/sub/b.md": "# b" });
    put(f, "docs/pic.gif", noise(2000));
    f.dirs.add("docs/empty");
    await zip(f, "docs");
    const out = await unzip(f, "docs.zip");
    expect(out).toMatchObject({ path: "docs 2", files: 3 });
    // One folder at the top of the zip becomes the new folder itself, not a folder inside it.
    expect([...f.files.keys()].filter((k) => k.startsWith("docs 2/")).sort()).toEqual(["docs 2/a.txt", "docs 2/pic.gif", "docs 2/sub/b.md"]);
    expect(f.files.get("docs 2/a.txt")?.content).toBe("alpha ".repeat(300));
    expect(bytesOf(f, "docs 2/pic.gif")).toEqual(noise(2000));
    expect(f.dirs.has("docs 2/empty")).toBe(true);
  });

  it.each([
    ["a path that climbs out", [{ name: "ok.txt", data: text("ok") }, { name: "../../escape.txt", data: text("out") }], "which would be written outside the new folder. Nothing was extracted."],
    ["an absolute path", [{ name: "/tmp/escape.txt", data: text("out") }], "which would be written outside the new folder. Nothing was extracted."],
    ["a Windows path", [{ name: "..\\escape.txt", data: text("out") }], "which would be written outside the new folder. Nothing was extracted."],
    ["a link", [{ name: "ok.txt", data: text("ok") }, { name: "evil", data: text("../../outside"), unixMode: 0o120777 }], "This zip holds a link (“evil”), which Files does not extract. Nothing was extracted."],
  ] as const)("refuses a zip with %s and writes nothing at all", async (_what, items, message) => {
    const f = fakeCtx({ "keep.txt": "k" });
    put(f, "in/bad.zip", buildZip([...items]));
    const before = snapshot(f);
    await expect(unzip(f, "in/bad.zip")).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining(message) });
    expect(snapshot(f)).toBe(before);
    expect(ops(f, "mkdir", "create", "write", "rename")).toEqual([]);
  });

  it("refuses a zip bomb from its list of items, before writing anything", async () => {
    const each = 9 * 1024 * 1024;
    const packed = new Uint8Array(deflateRawSync(new Uint8Array(each), { level: 9 }));
    const f = fakeCtx({});
    put(f, "bomb.zip", buildZip(Array.from({ length: 7 }, (_, i) => ({ name: `layer-${i}.bin`, packed, claimSize: each, shareFirst: true }))));
    expect(bytesOf(f, "bomb.zip").length).toBeLessThan(20_000);
    await expect(unzip(f, "bomb.zip")).rejects.toThrow("This zip unpacks to more than 50.0 MB, the most Files can extract at once. Nothing was extracted.");
    expect(ops(f, "mkdir", "create")).toEqual([]);
  });

  it("stops a zip that unpacks to more than it promised, and removes what it had started", async () => {
    const f = fakeCtx({ "keep.txt": "k" });
    put(f, "liar.zip", buildZip([
      { name: "first.txt", data: text("fine") },
      { name: "grows.bin", packed: new Uint8Array(deflateRawSync(new Uint8Array(30 * 1024 * 1024), { level: 9 })), claimSize: 2000 },
    ]));
    const before = snapshot(f);
    await expect(unzip(f, "liar.zip")).rejects.toThrow("Files could not finish extracting “liar.zip”, so the partial folder was removed. This zip holds more than it says it does, so it was not unpacked.");
    expect(snapshot(f)).toBe(before);
  });

  it("removes the partial folder when an item is damaged", async () => {
    const f = fakeCtx({});
    put(f, "bad.zip", buildZip([{ name: "a.txt", data: text("fine") }, { name: "b.txt", data: text("changed since"), crc: 5 }]));
    await expect(unzip(f, "bad.zip")).rejects.toThrow("Files could not finish extracting “bad.zip”, so the partial folder was removed. This zip is damaged or incomplete.");
    expect([...f.files.keys()]).toEqual(["bad.zip"]);
    expect([...f.dirs]).toEqual([]);
  });

  it("refuses a 2 GB zip from its size alone", async () => {
    const f = fakeCtx({ "backup.zip": "x" });
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) =>
      capability === "host.fs" && op === "stat" && (args as { path: string }).path.endsWith("backup.zip") ? { exists: true, kind: "file", size: 2 * 1024 ** 3, mtime: 1 } as T : base<T>(capability, op, args);
    await expect(unzip(f, "backup.zip")).rejects.toMatchObject({ code: "invalid_input", message: "“backup.zip” is larger than 10.0 MB, the most Files can extract. Nothing was extracted." });
    expect(ops(f, "read", "mkdir", "create")).toEqual([]);
  });

  it("refuses more than 2000 items before writing anything", async () => {
    const f = fakeCtx({});
    put(f, "many.zip", buildZip(Array.from({ length: MAX_ZIP_ITEMS + 1 }, (_, i) => ({ name: `f${i}.txt`, data: text("x") }))));
    await expect(unzip(f, "many.zip")).rejects.toThrow("This zip holds more than 2000 items, the most Files can extract at once. Nothing was extracted.");
    expect(ops(f, "mkdir", "create")).toEqual([]);
  });

  it("refuses what is not a zip, Trash, a missing file and a folder", async () => {
    const f = fakeCtx({ "notes.txt": "text", "fake.zip": "this is text with a .zip name", "dir.zip/inner.txt": "x", [`${TRASH_DIR}/t_1/old.zip`]: "z" });
    const before = snapshot(f);
    await expect(unzip(f, "notes.txt")).rejects.toThrow("notes.txt is not a .zip file.");
    await expect(unzip(f, "fake.zip")).rejects.toThrow("This is not a zip file Files can read. Nothing was extracted.");
    await expect(unzip(f, "dir.zip")).rejects.toThrow("dir.zip is not a .zip file.");
    await expect(unzip(f, "gone.zip")).rejects.toMatchObject({ code: "not_found" });
    await expect(unzip(f, `${TRASH_DIR}/t_1/old.zip`)).rejects.toThrow(TRASH_MANAGED);
    expect(snapshot(f)).toBe(before);
  });

  it("never makes or fills Trash, or a folder Files blocks, whatever the zip is called", async () => {
    const f = fakeCtx({});
    put(f, `${TRASH_DIR}.zip`, sample());
    put(f, "credentials.zip", sample());
    put(f, "inner.zip", buildZip([{ name: `${TRASH_DIR}/t_9/x.txt`, data: text("x") }, { name: "ok.txt", data: text("ok") }]));
    await expect(unzip(f, `${TRASH_DIR}.zip`)).rejects.toThrow(TRASH_MANAGED);
    await expect(unzip(f, "credentials.zip")).rejects.toThrow("Credential and token folders are blocked.");
    expect(ops(f, "mkdir", "create")).toEqual([]);
    // Inside the new folder a name like Trash's is only a name: Trash itself (at the top of the workspace) is not touched.
    await expect(unzip(f, "inner.zip")).resolves.toMatchObject({ path: "inner", files: 2 });
    expect([...f.files.keys()].some((k) => k === TRASH_DIR || k.startsWith(`${TRASH_DIR}/`))).toBe(false);
    expect(f.files.has(`inner/${TRASH_DIR}/t_9/x.txt`)).toBe(true);
  });

  it("leaves out items Files never opens, and says how many", async () => {
    const f = fakeCtx({});
    put(f, "site.zip", buildZip([{ name: "index.html", data: text("<p>") }, { name: ".env", data: text("SECRET=1") }, { name: "keys/server.pem", data: text("---") }]));
    await expect(unzip(f, "site.zip")).resolves.toMatchObject({ path: "site", files: 1, skipped: 2 });
    expect([...f.files.keys()].sort()).toEqual(["site.zip", "site/index.html"]);
  });

  it("writes nothing in a folder Files may only read", async () => {
    const f = fakeCtx({});
    put(f, "photos.zip", sample());
    failing(f, (op) => ["create", "write", "mkdir"].includes(op));
    const before = snapshot(f);
    await expect(unzip(f, "photos.zip")).rejects.toThrow("this folder is read-only");
    expect(snapshot(f)).toBe(before);
  });
});

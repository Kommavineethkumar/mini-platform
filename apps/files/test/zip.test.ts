// The zip code on its own: bytes in, bytes out. Node's zlib is the second opinion in both directions.
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { MAX_UNZIP_TOTAL_BYTES, MAX_ZIP_FILE_BYTES, MAX_ZIP_ITEMS, ZipWriter, base64ToBytes, bytesToBase64, crc32, deflate, inflate, readZip, unzipItem, zipItemPath } from "../src/zip";
import { buildZip } from "./zip-fixtures";

const text = (s: string) => new TextEncoder().encode(s);
const must = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a value"); return value; };
/** Bytes that look like nothing: a fixed pseudo-random run, the same every time. */
function noise(length: number, seed = 7) {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; out[i] = x >>> 24; }
  return out;
}
const prose = text(Array.from({ length: 400 }, (_, i) => `Line ${i}: the quick brown fox jumps over the lazy dog.\n`).join(""));

describe("base64 and checksums", () => {
  it.each([0, 1, 2, 3, 4, 255, 256, 1000])("carries %s bytes both ways, as Node does", (length) => {
    const bytes = noise(length);
    const encoded = bytesToBase64(bytes);
    expect(encoded).toBe(Buffer.from(bytes).toString("base64"));
    expect(base64ToBytes(encoded)).toEqual(bytes);
  });
  it("refuses text that is not base64", () => {
    expect(() => base64ToBytes("not base64!")).toThrow("Files could not read this file's bytes.");
  });
  it("computes the standard CRC-32", () => {
    expect(crc32(text("123456789"))).toBe(0xcbf43926);
  });
});

describe("unpacking DEFLATE", () => {
  it.each([[0, "stored"], [1, "fast"], [6, "default"], [9, "best"]] as const)("reads what zlib packs at level %s (%s)", (level, _name) => {
    for (const data of [prose, noise(70_000), new Uint8Array(300_000), text("a"), new Uint8Array(0)]) {
      const packed = new Uint8Array(deflateRawSync(data, { level }));
      expect(Buffer.from(inflate(packed, 0, packed.length, data.length)).equals(Buffer.from(data))).toBe(true);
    }
  });
  it("reads fixed-code blocks", () => {
    const packed = new Uint8Array(deflateRawSync(prose, { strategy: 4 }));
    expect(Buffer.from(inflate(packed, 0, packed.length, prose.length)).equals(Buffer.from(prose))).toBe(true);
  });
  it("stops at the promised size instead of unpacking a bomb", () => {
    const bomb = new Uint8Array(deflateRawSync(new Uint8Array(20 * 1024 * 1024), { level: 9 }));
    expect(bomb.length).toBeLessThan(30_000);
    expect(() => inflate(bomb, 0, bomb.length, 1000)).toThrow("This zip holds more than it says it does, so it was not unpacked. Nothing was extracted.");
  });
  it("refuses data that is cut short, too short for its size, or nonsense", () => {
    const packed = new Uint8Array(deflateRawSync(prose));
    expect(() => inflate(packed, 0, packed.length - 5, prose.length)).toThrow("This zip is damaged or incomplete.");
    expect(() => inflate(packed, 0, packed.length, prose.length + 1)).toThrow("This zip is damaged or incomplete.");
    for (let seed = 1; seed <= 40; seed++) {
      const junk = noise(200, seed);
      try { inflate(junk, 0, junk.length, 500); } catch (error) { expect((error as Error).message).toMatch(/^This zip (is damaged|holds more)/); }
    }
  });
});

describe("packing DEFLATE", () => {
  it.each([["prose", prose], ["zeros", new Uint8Array(100_000)], ["a long repeat", text("abcabcabc".repeat(5000))], ["far matches", new Uint8Array([...noise(30_000), ...noise(30_000)])]] as const)("packs %s so zlib and Files both read it back", (_name, data) => {
    const packed = must(deflate(data));
    expect(packed.length).toBeLessThan(data.length);
    expect(inflateRawSync(packed).equals(Buffer.from(data))).toBe(true);
    expect(Buffer.from(inflate(packed, 0, packed.length, data.length)).equals(Buffer.from(data))).toBe(true);
  });
  it("makes prose much smaller", () => {
    expect(must(deflate(prose)).length).toBeLessThan(prose.length / 4);
  });
  it("says so when packing would not help", () => {
    expect(deflate(noise(5000))).toBeNull();
    expect(deflate(text("tiny"))).toBeNull();
  });
});

describe("writing a zip", () => {
  it("writes files and folders that Files reads back byte for byte", () => {
    const zip = new ZipWriter();
    zip.add("docs", null);
    zip.add("docs/read me.txt", prose, Date.UTC(2026, 11, 16, 9, 30, 10));
    zip.add("docs/photo.bin", noise(3000));
    zip.add("docs/é empty", new Uint8Array(0));
    const size = zip.size, bytes = zip.finish();
    expect(bytes.length).toBe(size);
    const items = readZip(bytes);
    expect(items.map((i) => [i.path, i.dir, i.size, i.method])).toEqual([["docs", true, 0, 0], ["docs/read me.txt", false, prose.length, 8], ["docs/photo.bin", false, 3000, 0], ["docs/é empty", false, 0, 0]]);
    expect(unzipItem(bytes, must(items[1]))).toEqual(prose);
    expect(unzipItem(bytes, must(items[2]))).toEqual(noise(3000));
    // 2026-12-16 09:30:10 UTC as a DOS stamp, in the local header of the second item.
    const view = new DataView(bytes.buffer), at = must(items[1]).local;
    expect([view.getUint16(at + 10, true), view.getUint16(at + 12, true)]).toEqual([(9 << 11) | (30 << 5) | 5, (46 << 9) | (12 << 5) | 16]);
  });
});

describe("reading a zip somebody else made", () => {
  const file = (name: string, data = text("x")) => ({ name, data });
  it("reads stored and deflated items", () => {
    const bytes = buildZip([{ name: "a/" }, { name: "a/one.txt", data: prose, deflate: true }, { name: "two.txt", data: text("two") }]);
    const items = readZip(bytes);
    expect(items.map((i) => i.path)).toEqual(["a", "a/one.txt", "two.txt"]);
    expect(unzipItem(bytes, must(items[1]))).toEqual(prose);
    expect(new TextDecoder().decode(unzipItem(bytes, must(items[2])))).toBe("two");
  });

  it.each(["../evil.txt", "a/../../evil.txt", "a/..", "/etc/passwd", "C:/Windows/x.dll", "c:evil", "..\\evil.txt", "a\\b.txt", "//server/share/x"])("refuses the whole zip for the path %s", (name) => {
    expect(() => readZip(buildZip([file("fine.txt"), file(name)]))).toThrow("which would be written outside the new folder. Nothing was extracted.");
    expect(() => zipItemPath(name)).toThrow("outside the new folder");
  });
  it("keeps ordinary relative names, dropping empty and “.” steps", () => {
    expect(zipItemPath("a/./b//c.txt")).toEqual({ path: "a/b/c.txt", dir: false });
    expect(zipItemPath("a/b/")).toEqual({ path: "a/b", dir: true });
    expect(zipItemPath("..hidden/a..b")).toEqual({ path: "..hidden/a..b", dir: false });
  });
  it("refuses a symbolic link and anything else that is not a file or folder", () => {
    expect(() => readZip(buildZip([{ name: "link", data: text("/etc/passwd"), unixMode: 0o120777 }]))).toThrow("This zip holds a link (“link”), which Files does not extract. Nothing was extracted.");
    expect(() => readZip(buildZip([{ name: "pipe", data: text(""), unixMode: 0o010644 }]))).toThrow("This zip holds “pipe”, which is not a file or a folder. Nothing was extracted.");
    expect(readZip(buildZip([{ name: "run.sh", data: text("#!"), unixMode: 0o100755 }, { name: "bin", unixMode: 0o040755 }])).map((i) => [i.path, i.dir])).toEqual([["run.sh", false], ["bin", true]]);
  });
  it("refuses a file larger than the cap from the list alone", () => {
    const bytes = buildZip([{ name: "big.bin", data: text("x"), claimSize: MAX_ZIP_FILE_BYTES + 1, deflate: true }]);
    expect(() => readZip(bytes)).toThrow("“big.bin” in this zip is larger than 10.0 MB, the most Files can extract. Nothing was extracted.");
  });
  it("refuses a zip that would unpack past the total cap, even when every item points at the same few bytes", () => {
    const each = 9 * 1024 * 1024, copies = Math.ceil(MAX_UNZIP_TOTAL_BYTES / each) + 1;
    const packed = new Uint8Array(deflateRawSync(new Uint8Array(each), { level: 9 }));
    const bytes = buildZip(Array.from({ length: copies }, (_, i) => ({ name: `zeros-${i}.bin`, packed, claimSize: each, shareFirst: true })));
    expect(bytes.length).toBeLessThan(20_000);
    expect(() => readZip(bytes)).toThrow("This zip unpacks to more than 50.0 MB, the most Files can extract at once. Nothing was extracted.");
  });
  it("refuses more items than the cap without reading their names", () => {
    const names = Array.from({ length: MAX_ZIP_ITEMS + 1 }, (_, i) => ({ name: i ? `f${i}` : "../first-would-be-refused" }));
    expect(() => readZip(buildZip(names))).toThrow("This zip holds more than 2000 items, the most Files can extract at once. Nothing was extracted.");
  });
  it("refuses a zip that says it holds 200,000 items (Zip64) at once", () => {
    const started = performance.now();
    expect(() => readZip(buildZip([file("a.txt")], { claimCount: 0xffff }))).toThrow("more than 2000 items");
    expect(() => readZip(buildZip([file("a.txt")], { zip64Count: 200_000 }))).toThrow("more than 2000 items");
    expect(performance.now() - started).toBeLessThan(500);
  });
  it("refuses password-protected items, unknown compression, split archives and names that are not text", () => {
    expect(() => readZip(buildZip([{ ...file("a.txt"), flags: 1 }]))).toThrow("This zip is protected with a password, which Files cannot open. Nothing was extracted.");
    expect(() => readZip(buildZip([{ ...file("a.txt"), method: 12 }]))).toThrow("This zip uses a kind of compression Files cannot read. Nothing was extracted.");
    expect(() => readZip(buildZip([file("a.txt")], { disk: 1 }))).toThrow("one part of a split archive");
    expect(() => readZip(buildZip([{ rawName: new Uint8Array([0x66, 0xff, 0xfe]), data: text("x") }]))).toThrow("This zip holds a name Files cannot read as text. Nothing was extracted.");
  });
  it("refuses two items that would be one file, also when only case differs or one is a folder", () => {
    expect(() => readZip(buildZip([file("a.txt"), file("a.txt")]))).toThrow("This zip holds two items named “a.txt”. Nothing was extracted.");
    expect(() => readZip(buildZip([file("Notes/A.txt"), file("notes/a.TXT")]))).toThrow("two items named");
    expect(() => readZip(buildZip([file("a"), file("a/b.txt")]))).toThrow("This zip holds two items named “a”. Nothing was extracted.");
    expect(() => readZip(buildZip([{ name: "a/" }, file("a")]))).toThrow("two items named");
    expect(readZip(buildZip([{ name: "a/" }, { name: "a/" }, file("a/b")])).map((i) => i.path)).toEqual(["a", "a/b"]);
  });
  it("refuses bytes that are not a zip, and a zip cut short", () => {
    expect(() => readZip(text("just some text, long enough to hold a zip's ending record"))).toThrow("This is not a zip file Files can read. Nothing was extracted.");
    expect(() => readZip(new Uint8Array(3))).toThrow("This is not a zip file Files can read.");
    const whole = buildZip([file("a.txt", prose)]);
    expect(() => readZip(whole.subarray(0, whole.length - 30))).toThrow(/not a zip file|damaged/);
  });
  it("refuses an item whose bytes do not match the zip's checksum, or that lies about its size", () => {
    const bad = buildZip([{ name: "a.txt", data: prose, deflate: true, crc: 1 }]);
    expect(() => unzipItem(bad, must(readZip(bad)[0]))).toThrow("This zip is damaged or incomplete. Nothing was extracted.");
    const liar = buildZip([{ name: "a.bin", packed: new Uint8Array(deflateRawSync(new Uint8Array(5_000_000))), claimSize: 1000 }]);
    expect(() => unzipItem(liar, must(readZip(liar)[0]))).toThrow("This zip holds more than it says it does");
  });
});

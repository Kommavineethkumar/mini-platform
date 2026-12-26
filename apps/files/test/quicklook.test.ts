// Quick look and details (Labs): the parts that need no window.
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { cameraFacts, exifIn, shutter, svgSize, webpSize } from "../src/look/camera";
import { countUp, type CountIo } from "../src/look/count";
import { textCounter } from "../src/look/facts";
import { groupOf, kindWords, sortOf } from "../src/look/item";
import { mediaOf } from "../src/look/length";
import { readSum, startSum } from "../src/look/sums";
import { paperWords, sizeFact } from "../src/look/words";
import { closer, fitScale, moved, placed, WHOLE, zoomed } from "../src/look/zoom";
import { bytes, exifSeg, HOME, jpeg, PHONE, riff, tiff, VP8X } from "./build-picture";

it("works out the same checksums as everyone else, however the file is cut up", () => {
  const data = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31 + (i >> 3)) & 255);
  for (const [kind, name] of [["sha256", "sha256"], ["sha1", "sha1"], ["md5", "md5"]] as const) for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 5000]) for (const step of [1, 7, 64, 4096]) {
    if (step === 1 && size > 200) continue;
    const sum = startSum(kind);
    for (let at = 0; at < size; at += step) sum.add(data.subarray(at, Math.min(size, at + step)));
    expect(sum.done(), `${kind} ${size} ${step}`).toBe(createHash(name).update(data.subarray(0, size)).digest("hex"));
  }
});

it("finds the checksum in what was pasted, and says which kind it is", () => {
  const sha = "a".repeat(64), md5 = "0123456789abcdef".repeat(2);
  expect(readSum(`SHA256:${sha.toUpperCase()}`)).toEqual({ kind: "sha256", hex: sha });
  expect(readSum(`${md5}  mini.dmg\n`)).toEqual({ kind: "md5", hex: md5 });
  expect(readSum(`SHA256 (mini.dmg) = ${sha}`)).toEqual({ kind: "sha256", hex: sha });
  expect(readSum(md5.match(/../g)?.join(":") ?? "")).toEqual({ kind: "md5", hex: md5 });
  expect(readSum("  ")).toBeUndefined();
  expect(readSum("abc123")).toEqual({ wrong: "That checksum is not whole. Paste all of it." });
  expect(readSum("hello there")).toHaveProperty("wrong");
});

it("reads what the camera wrote, and never trips over bytes that are not a photo", () => {
  const block = tiff({ main: PHONE, exif: { 0x9003: "2026:05:03 17:42:10", 0x829a: [[1, 250]], 0x829d: [[17, 10]], 0x920a: [[69, 10]] }, gps: HOME }), exif = exifIn(jpeg([exifSeg(block)]));
  if (!exif) throw new Error("no notes");
  const facts = Object.fromEntries(cameraFacts(exif).map((fact) => [fact.key, fact]));
  expect(facts.camera?.value).toBe("Google Pixel 8");
  expect(facts.exposure?.value).toBe("1/250 s, f/1.7");
  expect(facts.focal?.value).toBe("6.9 mm");
  expect(facts.spot?.value).toBe("38.7141° N, 9.1332° W");
  expect(facts.spot?.copy).toBe("38.71412, -9.13321");
  expect(exifIn(bytes("Exif", "Exif\0\0nothing here at all"))).toBeUndefined();
  expect([shutter(1 / 250), shutter(0.5), shutter(30)]).toEqual(["1/250 s", "0.5 s", "30 s"]);
  expect(webpSize(riff(VP8X(0)))).toEqual({ w: 40, h: 30 });
  expect(svgSize('<svg viewBox="0 0 24 12">')).toEqual({ w: 24, h: 12 });
});

const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255], box = (type: string, ...inner: Uint8Array[]) => { const body = bytes(...inner); return bytes(u32(body.length + 8), type, body); };
const readOf = (all: Uint8Array) => { let asked = 0; return { read: async (at: number, n: number) => { asked += n; return all.subarray(at, at + n); }, asked: () => asked }; };
it("tells how long a sound or a video is from the few places that say so", async () => {
  const mvhd = box("mvhd", bytes(new Array(12).fill(0), u32(600), u32(600 * 75), new Array(80).fill(0)));
  const tkhd = box("tkhd", bytes(new Array(40).fill(0), u32(0), u32(65536), new Array(28).fill(0), u32(1920 << 16), u32(1080 << 16)));
  const film = bytes(box("ftyp", bytes("isom")), box("mdat", new Uint8Array(900_000)), box("moov", mvhd, box("trak", tkhd))), from = readOf(film);
  // Held upright: the picture is turned as it is shown.
  expect(await mediaOf(from.read, film.length)).toEqual({ seconds: 75, w: 1080, h: 1920 });
  expect(from.asked()).toBeLessThan(80_000);
  const le = (n: number) => u32(n).reverse(), wav = bytes("RIFF", le(36), "WAVE", "fmt ", le(16), [1, 0, 2, 0], le(44100), le(176400), [4, 0, 16, 0], "data", le(176400 * 3), new Uint8Array(176400 * 3));
  expect(await mediaOf(readOf(wav).read, wav.length)).toEqual({ channels: 2, rate: 44100, seconds: 3 });
  for (const junk of [new Uint8Array(20), bytes("ID3", new Array(40).fill(255)), film.subarray(0, 40), bytes("OggS", new Uint8Array(60)), bytes([0x1a, 0x45, 0xdf, 0xa3], new Array(40).fill(1))]) expect(await mediaOf(readOf(junk).read, junk.length)).not.toHaveProperty("seconds");
});

it("counts words and lines in pieces, in any script", () => {
  const count = (...parts: string[]) => { const c = textCounter(); for (const part of parts) c.add(part); return c.done(); };
  expect(count("One two\r", "\nthr", "ee\n")).toEqual({ lines: 2, words: 3, letters: 15 });
  expect(count("今日は good")).toMatchObject({ words: 4 });
  expect(count("")).toEqual({ lines: 0, words: 0, letters: 0 });
  expect(count("no break at the end")).toMatchObject({ lines: 1, words: 5 });
});

it("calls things what a person would", () => {
  const word = (path: string) => kindWords({ path, kind: "file" });
  expect(["a/b.JPG", "x.pdf", "x.docx", "x.csv", "x.ts", "x.mp3", "x.zip", "x.heic", "Makefile", "x.weirdlylong"].map(word)).toEqual(["Picture (JPEG)", "PDF document", "Word document", "Table (CSV)", "TypeScript code", "Sound (MP3)", "Zip", "Picture (HEIC)", "File", "File"]);
  expect(kindWords({ path: "a.b", kind: "dir" })).toBe("Folder");
  expect(["x.md", "x.json", "x.heic", "x.mkv", "x.7z", "x.ods", "x"].map(groupOf)).toEqual(["documents", "code", "pictures", "video", "packed", "tables", "other"]);
  expect(sortOf({ path: "notes.txt", kind: "file" })).toBe("text");
  expect(paperWords(595, 842)).toBe("A4, 210 × 297 mm");
  expect(paperWords(792, 612)).toBe("Letter on its side, 279 × 216 mm");
  expect(sizeFact(1).value).toBe("1 B");
  expect(sizeFact(2048)).toMatchObject({ value: "2.0 KB", sub: "2,048 bytes" });
});

it("looks closer at the point under the pointer, never past an edge, and back to the whole", () => {
  const pic = { w: 4000, h: 3000 }, box = { w: 800, h: 600 };
  expect(fitScale(pic, box)).toBe(0.2);
  expect(fitScale({ w: 40, h: 40 }, box)).toBe(1);
  const at = { x: 200, y: 150 }, near = zoomed(WHOLE, closer(0.2) / 0.2, pic, box, at), now = placed(near, pic, box);
  expect(now.w).toBe(4000);
  expect([(at.x - now.left) / now.w, (at.y - now.top) / now.h].map((n) => Math.round(n * 1000) / 1000)).toEqual([0.25, 0.25]);
  const far = placed(moved(near, 99_999, 99_999, pic, box), pic, box);
  expect([far.left, far.top]).toEqual([0, 0]);
  expect(zoomed(near, 0.01, pic, box)).toEqual(WHOLE);
});

const day = 86_400_000, row = (path: string, kind: string, size = 0, mtime = 1000 * day, more = {}) => ({ path, name: path.split("/").at(-1) ?? path, kind, size, mtime, hidden: false, blocked: false, ...more });
const disk: Record<string, ReturnType<typeof row>[]> = {
  Trip: [row("Trip/Day 1", "dir"), row("Trip/plan.md", "file", 10, 5 * day), row("Trip/.env", "file", 9, 9999 * day, { hidden: true, blocked: true }), row("Trip/here", "symlink")],
  "Trip/Day 1": [row("Trip/Day 1/a.jpg", "file", 500, 7 * day), row("Trip/Day 1/b.png", "file", 300, 20 * day)],
};
it("adds up a folder, by kind, with its newest file and what was left out", async () => {
  const io: CountIo = { list: async (folder) => ({ entries: disk[folder] ?? [] }), stopped: () => false }, now = await countUp([{ path: "Trip", kind: "dir", size: 0 }], io);
  expect(now).toMatchObject({ files: 3, folders: 1, bytes: 810, newest: { path: "Trip/Day 1/b.png", at: 20 * day }, biggest: { path: "Trip/Day 1/a.jpg", bytes: 500 }, ended: "" });
  expect(now.parts.map((p) => [p.group, p.files, p.bytes])).toEqual([["pictures", 2, 800], ["documents", 1, 10]]);
  expect(now.leftOut).toBe("Not counted: 1 blocked item and 1 link.");
  const some = await countUp([{ path: "Trip", kind: "dir", size: 0 }, { path: "x.csv", kind: "file", size: 5, mtime: 2 * day }], io);
  expect(some).toMatchObject({ files: 4, folders: 2, bytes: 815, oldest: { path: "x.csv", at: 2 * day } });
});
it("stops when it is told to, and says that this is not everything", async () => {
  let asked = 0, stop = false;
  const now = await countUp([{ path: "Trip", kind: "dir", size: 0 }], { list: async (folder) => { asked++; stop = true; return { entries: disk[folder] ?? [] }; }, stopped: () => stop });
  expect(asked).toBe(1);
  expect(now.files).toBe(1);
  expect(now.ended).toMatch(/^You stopped after/);
});

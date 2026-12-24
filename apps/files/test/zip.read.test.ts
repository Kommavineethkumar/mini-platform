import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { crc32, listZip, readEntry, safeName, ZipError, type ReadRange } from "../src/zip/read";

const te = new TextEncoder();
type Made = { name: string; text: string; method?: 0 | 8; flags?: number; crc?: number; size?: number };
/** A small zip made by hand, so a test can also make a wrong one. */
export function makeZip(files: Made[], comment = ""): Uint8Array {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), raw = Buffer.from(f.text), method = f.method ?? 8, data = method === 8 ? deflateRawSync(raw) : raw;
    const crc = f.crc ?? crc32(raw), size = f.size ?? raw.length;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(f.flags ?? 0x800, 6); l.writeUInt16LE(method, 8); l.writeUInt32LE(crc, 14); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(size, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(f.flags ?? 0x800, 8); c.writeUInt16LE(method, 10); c.writeUInt16LE((12 << 11) | (30 << 5), 12); c.writeUInt16LE((46 << 9) | (12 << 5) | 24, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    parts.push(l, name, data); central.push(c, name); at += 30 + name.length + data.length;
  }
  const list = Buffer.concat(central), e = Buffer.alloc(22), note = Buffer.from(comment);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(list.length, 12); e.writeUInt32LE(at, 16); e.writeUInt16LE(note.length, 20);
  return new Uint8Array(Buffer.concat([...parts, list, e, note]));
}
const from = (b: Uint8Array): ReadRange => async (o, n) => b.slice(o, o + n);
const problem = (p: Promise<unknown>) => p.then(() => "none", (e) => (e instanceof ZipError ? e.problem : String(e)));

describe("reading a zip", () => {
  it("lists what is inside and gives back each file", async () => {
    const zip = makeZip([{ name: "plan/", text: "", method: 0 }, { name: "plan/café.md", text: "# Plan\n".repeat(400) }, { name: "a.txt", text: "stored", method: 0 }], "a note at the end");
    const list = await listZip(zip.length, from(zip));
    expect(list.map((e) => [e.name, e.dir, e.size])).toEqual([["plan/", true, 0], ["plan/café.md", false, 2800], ["a.txt", false, 6]]);
    expect(new Date(list[1]!.mtime!).getFullYear()).toBe(2026);
    expect(await readEntry(list[1]!, from(zip), 5000)).toEqual(te.encode("# Plan\n".repeat(400)));
    expect(new TextDecoder().decode(await readEntry(list[2]!, from(zip), 10))).toBe("stored");
  });

  it("reads only the end and the file asked for", async () => {
    const zip = makeZip([{ name: "big.txt", text: Array.from({ length: 60_000 }, (_, i) => String(i * 7919)).join(" ") }, { name: "small.txt", text: "hi" }]);
    let bytes = 0;
    const read: ReadRange = async (o, n) => { bytes += n; return zip.slice(o, o + n); };
    const list = await listZip(zip.length, read);
    await readEntry(list[1]!, read, 100);
    expect(zip.length).toBeGreaterThan(100_000);
    expect(bytes).toBeLessThan(66_000);
  });

  it("says what is wrong instead of guessing", async () => {
    expect(await problem(listZip(5, from(te.encode("hello"))))).toBe("notZip");
    expect(await problem(listZip(400, from(new Uint8Array(400))))).toBe("notZip");
    const cut = makeZip([{ name: "a", text: "one" }]).slice(4);
    expect(await problem(listZip(cut.length, from(cut)))).toBe("damaged");
    const secret = makeZip([{ name: "a", text: "one", flags: 0x801 }]);
    expect(await problem(readEntry((await listZip(secret.length, from(secret)))[0]!, from(secret), 100))).toBe("password");
    const wrong = makeZip([{ name: "a", text: "one", crc: 1 }]);
    expect(await problem(readEntry((await listZip(wrong.length, from(wrong)))[0]!, from(wrong), 100))).toBe("damaged");
  });

  it("stops a file that unpacks to more than it says, or than is allowed", async () => {
    const bomb = makeZip([{ name: "a", text: "0".repeat(1_000_000), size: 10 }]);
    expect(await problem(readEntry((await listZip(bomb.length, from(bomb)))[0]!, from(bomb), 100))).toBe("damaged");
    const large = makeZip([{ name: "a", text: "0".repeat(2000) }]);
    expect(await problem(readEntry((await listZip(large.length, from(large)))[0]!, from(large), 1000))).toBe("tooBig");
  });

  it("lets no name leave the folder", () => {
    expect(safeName("a/b.txt")).toBe("a/b.txt");
    expect(safeName("a/b/")).toBe("a/b");
    for (const bad of ["", "/etc/x", "../x", "a/../../x", "C:/x", "a//b", "a/./b", "a\u0000b", "a\u202Eb"]) expect(safeName(bad)).toBeUndefined();
  });
});

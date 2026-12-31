import { deflateRawSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parseCsv, readTable, toCsv, unguard } from "./csv";
import { icsFile } from "./ics";
import { decodeText, FileRefusal, fileTitle, readBytes, uniqueNames } from "./text";
import { gunzip, openZip, safePath } from "./unzip";
import { crc32, zipFile } from "./zip";

const enc = new TextEncoder();

/** A ZIP as other tools write one: packed entries, or whatever a case needs. */
function foreignZip(items: { name: string; body: Uint8Array; packed?: Uint8Array; method?: number; flags?: number }[]): Uint8Array {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const i of items) {
    const name = Buffer.from(i.name), data = Buffer.from(i.packed ?? deflateRawSync(i.body)), method = i.method ?? 8;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(i.flags ?? 0, 6); h.writeUInt16LE(method, 8);
    h.writeUInt32LE(crc32(i.body), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(i.body.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(i.flags ?? 0, 8); c.writeUInt16LE(method, 10); c.writeUInt32LE(crc32(i.body), 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(i.body.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    locals.push(h, name, data);
    central.push(c, name);
    at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(items.length, 8); end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...locals, dir, end]));
}

describe("zip", () => {
  it("reads back what it wrote, letters and bytes", async () => {
    const z = openZip(zipFile([["Notes/Día uno.md", "# Hola\n"], ["pic.bin", new Uint8Array([0, 1, 255])]]));
    expect(z.entries.map((e) => [e.path, e.name])).toEqual([["Notes/Día uno.md", "Día uno.md"], ["pic.bin", "pic.bin"]]);
    expect(await z.entries[0]?.text()).toBe("# Hola\n");
    expect([...(await z.entries[1]?.bytes() ?? [])]).toEqual([0, 1, 255]);
  });
  it("reads packed entries and leaves out folders, unsafe paths and what macOS adds", async () => {
    const body = enc.encode("hello ".repeat(200));
    const z = openZip(foreignZip([
      { name: "a/", body: new Uint8Array(), packed: new Uint8Array(), method: 0 }, { name: "a/b.txt", body },
      { name: "../../etc/passwd", body }, { name: "C:\\x.txt", body }, { name: "/abs", body }, { name: "__MACOSX/a/._b.txt", body },
    ]));
    expect(z.entries.map((e) => e.path)).toEqual(["a/b.txt"]);
    expect(z.unsafe).toBe(3);
    expect((await z.entries[0]?.text())?.length).toBe(1200);
  });
  it("stops an entry that unpacks past the limit, whatever size it claims", async () => {
    const big = new Uint8Array(3 * 1024 * 1024);
    const z = openZip(foreignZip([{ name: "bomb", body: new Uint8Array(1), packed: deflateRawSync(big) }]), { each: 1024 * 1024 });
    await expect(z.entries[0]?.bytes()).rejects.toMatchObject({ reason: "too-big" });
  });
  it("counts everything read against the whole file's limit", async () => {
    const body = new Uint8Array(600);
    const z = openZip(foreignZip([{ name: "1", body }, { name: "2", body }]), { total: 1000 });
    await z.entries[0]?.bytes();
    await expect(z.entries[1]?.bytes()).rejects.toMatchObject({ reason: "too-big" });
  });
  it("refuses a password, too many entries, a cut file and something that is no ZIP", async () => {
    const body = enc.encode("x");
    await expect(openZip(foreignZip([{ name: "p", body, flags: 1 }])).entries[0]?.bytes()).rejects.toMatchObject({ reason: "locked" });
    expect(() => openZip(foreignZip([{ name: "1", body }, { name: "2", body }]), { entries: 1 })).toThrow(FileRefusal);
    expect(() => openZip(foreignZip([{ name: "1", body }]).slice(0, 40))).toThrow(FileRefusal);
    expect(() => openZip(enc.encode("not a zip at all, only words"))).toThrow(FileRefusal);
  });
  it("unpacks a gzip file inside its limit", async () => {
    expect(decodeText(await gunzip(new Uint8Array(gzipSync("ok"))))).toBe("ok");
    await expect(gunzip(new Uint8Array(gzipSync(Buffer.alloc(5000))), 1000)).rejects.toMatchObject({ reason: "too-big" });
  });
  it("keeps only safe paths", () => {
    expect(safePath("a//./b.md")).toBe("a/b.md");
    expect(safePath("a\\b.md")).toBe("a/b.md");
    for (const bad of ["", "..", "a/../b", "/a", "c:/a", "a\u0000b"]) expect(safePath(bad)).toBeNull();
  });
});

describe("csv", () => {
  it("reads back what it wrote, with commas, quotes, line breaks and formulas kept as words", () => {
    const rows = [["Task", "Note"], ["Call, then \"write\"", "two\nlines"], ["=1+1", " edge "], ["-5", "'=x"]];
    const back = parseCsv(toCsv(rows)).rows.map((r) => r.map(unguard));
    expect(back).toEqual(rows);
    expect(toCsv([["=1+1", -5]])).toBe("\ufeff'=1+1,-5\r\n");
  });
  it("goes by Excel's own first line that names the separator, and does not take it for the names of the columns", () => {
    const t = readTable('\ufeffsep=;\r\nDate;Amount\r\n24/12/2026;"1.250,40"\r\n');
    expect(t.columns).toEqual(["Date", "Amount"]);
    expect(t.rows).toEqual([{ line: 3, cells: ["24/12/2026", "1.250,40"] }]);
    expect(readTable('"sep=,"\nItem,Price; net\nTea,3\n').columns).toEqual(["Item", "Price; net"]);
    expect(parseCsv("sep=;").rows).toEqual([["sep=", ""]]);
  });
  it("finds the semicolons of a bank's file under its title, and takes none in a list of one column for one", () => {
    expect(parseCsv("Umsätze Girokonto\r\n\r\nBuchungstag;Zweck;Betrag\r\n24.12.2026;Bäckerei, Mitte;-12,50\r\n").rows).toEqual([["Umsätze Girokonto"], ["Buchungstag", "Zweck", "Betrag"], ["24.12.2026", "Bäckerei, Mitte", "-12,50"]]);
    expect(parseCsv("Chore\nClean; wipe; dry\nSweep\n").rows).toEqual([["Chore"], ["Clean; wipe; dry"], ["Sweep"]]);
    expect(parseCsv("Chore\nClean; wipe\nSweep; mop\n").rows).toEqual([["Chore"], ["Clean; wipe"], ["Sweep; mop"]]);
  });
  it("reads a quoted cell that stands a space after the separator, as many tools write them", () => {
    expect(parseCsv('Name, Note, Amount\nFlat, "Pay, 12, now", "1,200.00" \n, "", "5"\n').rows).toEqual([["Name", " Note", " Amount"], ["Flat", "Pay, 12, now", "1,200.00 "], ["", "", "5"]]);
    // A quote that does not close its cell is a mark like any other: 5" is a length.
    expect(parseCsv('a, "b" c, 5"\nx, "y\nz,1,2\n').rows).toEqual([["a", ' "b" c', ' 5"'], ["x", ' "y'], ["z", "1", "2"]]);
  });
  it("finds columns whatever their case and marks", () => {
    const t = readTable("Due Date;Name\n2026-01-02;Post\n");
    expect(t.find("title", "due_date")).toBe(0);
    expect(t.find("none")).toBe(-1);
    expect(t.rows).toEqual([{ line: 2, cells: ["2026-01-02", "Post"] }]);
  });
});

describe("text", () => {
  it("reads UTF-8, UTF-16 and the old Windows encoding, and refuses bytes that are not text", () => {
    expect(decodeText(enc.encode("é"))).toBe("é");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0xe9, 0]))).toBe("é");
    expect(decodeText(new Uint8Array([0xe9]))).toBe("é");
    expect(() => decodeText(new Uint8Array([1, 0, 2]))).toThrow(FileRefusal);
  });
  it("refuses a file over the limit without reading it", async () => {
    const file = { size: 3 * 1024 * 1024, arrayBuffer: () => Promise.reject(new Error("read")) };
    await expect(readBytes(file, 2 * 1024 * 1024)).rejects.toThrow("This file is larger than 2 MB.");
  });
  it("makes names any system can hold, each once", () => {
    expect(fileTitle("../a/b: c?", "Note")).toBe("a b c");
    expect(fileTitle("CON", "Note")).toBe("CON file");
    expect(fileTitle(" .. ", "Note")).toBe("Note");
    const name = uniqueNames();
    expect([name("Plan"), name("plan"), name("Plan")]).toEqual(["Plan", "plan 2", "Plan 3"]);
  });
});

describe("ics", () => {
  it("writes whole days, timed events and repeats, with long lines folded", () => {
    const out = icsFile([
      { uid: "bill-1", title: "Rent, flat; 2", start: "2026-01-31", repeat: "FREQ=MONTHLY" },
      { uid: "t-2", title: "ü".repeat(80), start: "2026-02-01T23:30", note: "one\ntwo" },
      { uid: "bad", title: "No date", start: "soon" },
    ], new Date("2026-01-01T00:00:00Z"));
    expect(out).toContain("DTSTART;VALUE=DATE:20260131\r\nDTEND;VALUE=DATE:20260201\r\nRRULE:FREQ=MONTHLY\r\nSUMMARY:Rent\\, flat\\; 2\r\n");
    expect(out).toContain("DTSTART:20260201T233000\r\nDTEND:20260202T003000");
    expect(out).toContain("DESCRIPTION:one\\ntwo");
    expect(out).not.toContain("No date");
    for (const line of out.split("\r\n")) expect(enc.encode(line).length).toBeLessThanOrEqual(75);
  });
});

// Files read where the window's own tools are missing, as in Mini's worker: the same table must come out, and the same refusals.
import { constants, deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openTable } from "../src/file";
import { decoding, plainDecoding, unpacked } from "../src/file/plain";
import { book, bytesOf, fixture, rowsXml, zip } from "./fileKit";

const all = (src: Uint8Array): Buffer => Buffer.concat([...unpacked(src)]);
/** The engine a worker runs in: UTF-8 only, never refuses, and nothing that streams (crates/mini-runtime/src/prelude.js). */
function asWorker(): void {
  const Real = TextDecoder;
  vi.stubGlobal("TextDecoder", class { constructor(l = "utf-8") { if (!/^utf-?8$/i.test(l)) throw new RangeError("TextDecoder supports utf-8 only"); } decode(b?: Uint8Array): string { return b ? new Real("utf-8", { ignoreBOM: true }).decode(b) : ""; } });
  for (const name of ["DecompressionStream", "CompressionStream", "ReadableStream", "MessageChannel", "performance"]) vi.stubGlobal(name, undefined);
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("unpacking without streams", () => {
  const noise = Uint8Array.from({ length: 300_000 }, (_, i) => (Math.imul(i, 2654435761) >>> 13) & 255);
  const words = Buffer.from(Array.from({ length: 40_000 }, (_, i) => `row ${i % 977},${(i * 7919) % 10_007},Café\n`).join(""));
  it.each([
    ["text", words, {}], ["nothing at all", Buffer.alloc(0), {}], ["one letter", Buffer.from("a"), {}], ["bytes that do not pack", Buffer.from(noise), {}],
    ["fixed codes", words, { strategy: constants.Z_FIXED }], ["parts that are only stored", words, { level: 0 }], ["one byte a million times", Buffer.alloc(1_000_000, 65), {}], ["no matches", words, { strategy: constants.Z_HUFFMAN_ONLY }],
  ])("gives %s back as it was", (_what, raw, how) => {
    expect(all(new Uint8Array(deflateRawSync(raw, how))).equals(raw)).toBe(true);
  });

  it("hands a small part that grows without end over in pieces, so it can be stopped", () => {
    const bomb = new Uint8Array(deflateRawSync(Buffer.alloc(200_000_000)));
    let size = 0, pieces = 0;
    for (const p of unpacked(bomb)) { size += p.length; pieces++; expect(p.length).toBeLessThan(200_000); if (size > 1_000_000) break; }
    expect(pieces).toBeLessThan(12);
  });

  it("refuses a part that is cut, turned over or made up", () => {
    const whole = new Uint8Array(deflateRawSync(words));
    expect(() => all(whole.subarray(0, whole.length >> 1))).toThrow(/damaged/);
    for (let seed = 1; seed <= 60; seed++) {
      const spoilt = whole.slice(0, 4000);
      for (let k = 0; k < 6; k++) spoilt[Math.imul(seed * 31 + k, 2654435761) >>> 20] ^= 1 << (k % 8);
      // Whatever it says, it ends: with other bytes, or with this one sentence.
      try { all(spoilt); } catch (e) { expect((e as Error).message).toMatch(/damaged/); }
    }
    expect(() => all(Uint8Array.of(7))).toThrow(/damaged/);
  });
});

describe("text without the window's decoder", () => {
  const text = "\ufeffCafé ☕ 😀 naïve – “ok” \ufffd";
  it("reads UTF-8 cut anywhere, and keeps the mark in front", () => {
    const bytes = bytesOf(text);
    for (let cut = 0; cut <= bytes.length; cut++) {
      const d = plainDecoding("utf-8");
      expect(d.decode(bytes.subarray(0, cut), { stream: true }) + d.decode(bytes.subarray(cut), { stream: true }) + d.decode()).toBe(text);
    }
  });
  it.each([["a lone byte", [0x41, 0xe9, 0x42]], ["a cut end", [0xe2, 0x82]], ["half a pair", [0xed, 0xa0, 0x80]], ["a long way to write /", [0xc0, 0xaf]], ["past the last character", [0xf5, 0x80, 0x80, 0x80]]])("refuses %s as UTF-8", (_what, bytes) => {
    expect(() => { const d = plainDecoding("utf-8"); d.decode(Uint8Array.from(bytes), { stream: true }); d.decode(); }).toThrow();
  });
  it("reads the older formats as the window does", () => {
    const every = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(plainDecoding("windows-1252").decode(every)).toBe(new TextDecoder("windows-1252").decode(every));
    for (const e of ["utf-16le", "utf-16be"] as const) { const b = new Uint8Array(text.length * 2), v = new DataView(b.buffer); for (let i = 0; i < text.length; i++) v.setUint16(i * 2, text.charCodeAt(i), e === "utf-16le"); expect(plainDecoding(e).decode(b)).toBe(text); }
  });
  it("is left alone where the window has its own", () => { expect(decoding("utf-8")).toBeInstanceOf(TextDecoder); });
});

describe("a table opened in a worker", () => {
  const read = async (bytes: Uint8Array, name: string): Promise<unknown> => {
    const t = await openTable(bytes, name, { dayFirst: true }), out: unknown[] = [];
    for (let i = 0; i < t.sheets.length; i++) { const s = await t.sheet(i); out.push([s.name, s.columns, Array.from({ length: s.rows }, (_, r) => s.columns.map((_c, c) => [s.text(r, c), s.key(r, c)])), s.notes]); }
    return out;
  };
  const western = Uint8Array.from(Buffer.from("Name;Amount\nJos\xe9;1,50\nZo\xeb;2,25\n", "latin1"));
  const files: [string, () => Uint8Array][] = [
    ["a.csv", () => bytesOf(`Name,Amount,When\n${Array.from({ length: 30_000 }, (_, i) => `Café ${i},${i}.5,0${(i % 9) + 1}/04/2026\n`).join("")}`)],
    ["western.csv", () => western],
    ["one.xlsx", () => zip(book(rowsXml([["Name", "Amount"], ["Café", 12.5], ["Zoë", 3]])))],
    ["orders.xlsx", () => fixture("orders.xlsx")], ["stock.xlsx", () => fixture("stock.xlsx")],
  ];
  it.each(files)("%s reads the same", async (name, make) => {
    const bytes = make(), here = await read(bytes, name);
    asWorker();
    expect(await read(bytes, name)).toEqual(here);
  });
  it("refuses a workbook whose part is not what its list says", async () => {
    const bytes = zip(book("<row r=\"1\"/>"), false, 5);
    asWorker();
    await expect(openTable(bytes, "x.xlsx").then((t) => t.sheet(0))).rejects.toThrow(/damaged/);
  });
});

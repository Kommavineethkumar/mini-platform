import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { openBigZip, type BigZipLimits } from "./bigZip";
import { jsonItems, type JsonItem } from "./jsonItems";
import { zipFile } from "./zip";

const caps: BigZipLimits = { file: 10_000_000, packed: 5_000_000, total: 5_000_000, entries: 100 };
const utf8 = new TextEncoder();
const streamOf = (text: string, piece = 7): ReadableStream<Uint8Array> => {
  const bytes = utf8.encode(text);
  let at = 0;
  return new ReadableStream({ pull(c) { if (at >= bytes.length) c.close(); else { c.enqueue(bytes.slice(at, at + piece)); at += piece; } } });
};
const all = async (text: string, each = 1000, piece = 7): Promise<JsonItem[]> => {
  const out: JsonItem[] = [];
  for await (const i of jsonItems(streamOf(text, piece), each)) out.push(i);
  return out;
};
/** A ZIP with one packed entry, as other tools write it. */
function packedZip(name: string, body: string): Uint8Array<ArrayBuffer> {
  const plain = zipFile([[name, deflateRawSync(utf8.encode(body))]]), v = new DataView(plain.buffer);
  v.setUint16(8, 8, true);
  const at = v.getUint32(plain.length - 22 + 16, true);
  v.setUint16(at + 10, 8, true);
  v.setUint32(at + 24, 1, true); // It lies about how much it unpacks to.
  return plain;
}

describe("a big ZIP", () => {
  it("lists what is inside and streams one file", async () => {
    const zip = new Blob([zipFile([["a/conversations.json", "[1]"], ["../up.json", "x"], ["pic.png", "p"]])]);
    const entries = await openBigZip(zip, caps);
    expect(entries.map((e) => e.path)).toEqual(["a/conversations.json", "pic.png"]);
    expect(await new Response(entries[0]?.stream()).text()).toBe("[1]");
  });
  it("counts what really unpacks, whatever the file says", async () => {
    const body = "word ".repeat(100_000);
    const [ok] = await openBigZip(new Blob([packedZip("a.txt", body)]), caps);
    expect(await new Response(ok?.stream()).text()).toBe(body);
    const [bomb] = await openBigZip(new Blob([packedZip("a.txt", body)]), { ...caps, total: 1000 });
    await expect(new Response(bomb?.stream()).text()).rejects.toThrow("once unpacked");
  });
  it("refuses a file over the limit, a damaged one, too many entries and one with a password", async () => {
    await expect(openBigZip(new Blob(["x".repeat(50)]), { ...caps, file: 10 })).rejects.toThrow("larger than");
    await expect(openBigZip(new Blob(["not a zip at all, not even close"]), caps)).rejects.toThrow("damaged");
    await expect(openBigZip(new Blob([zipFile([["a", ""], ["b", ""]])]), { ...caps, entries: 1 })).rejects.toThrow("more than 1");
    const locked = zipFile([["a", "x"]]), at = new DataView(locked.buffer).getUint32(locked.length - 6, true);
    locked[at + 8] = 1;
    const [e] = await openBigZip(new Blob([locked]), caps);
    await expect(new Response(e?.stream()).text()).rejects.toThrow("password");
  });
});

describe("a long JSON list", () => {
  it("gives each thing whole, however the bytes arrive", async () => {
    const things = [{ a: "]}{[\"\\" }, { b: { c: [1, 2, { d: "é 日本 🙂" }] } }, [3], {}];
    for (const piece of [1, 2, 3, 1000]) expect(await all(JSON.stringify(things, null, 1), 1000, piece)).toEqual(things.map((value) => ({ value })));
    expect(await all("[]")).toEqual([]);
    expect(await all('[1, "two", null]')).toEqual([]);
  });
  it("passes over what is too long or broken and goes on", async () => {
    expect(await all(`[{"a":"${"x".repeat(200)}"},{"b":1},{oops:1},{"c":2}]`, 50)).toEqual([{ skipped: "too-big" }, { value: { b: 1 } }, { skipped: "damaged" }, { value: { c: 2 } }]);
  });
  it("refuses what is no list and what is cut short", async () => {
    await expect(all('{"a":1}')).rejects.toThrow("does not hold a list");
    await expect(all("hello")).rejects.toThrow("damaged");
    await expect(all('[{"a":1},{"b":')).rejects.toThrow("damaged");
  });
  it("gives a __proto__ key as plain data", async () => {
    const [first] = await all('[{"__proto__":{"polluted":true}}]');
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(first && "value" in first).toBe(true);
  });
});

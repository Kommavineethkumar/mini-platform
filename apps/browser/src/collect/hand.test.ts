import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dropScript, firstOf, getScript, handScript, lookScript, offScript, PART, readPiece, readScript, readTaken, sentName, startSays, takeScript } from "./hand";

const run = (script: string): unknown => new Function(`return ${script}`)();
const ID = "c1", wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = (n: number) => readPiece(run(readScript(ID, n)));
/** Everything of one file, part by part. */
async function all(n: number) {
  const parts: string[] = [];
  for (let i = 0; i < 400; i++) { const p = read(n); if (!p) throw new Error("no answer"); if (p.data) parts.push(p.data); if (p.state !== "wait" && p.state !== "go" && !p.left) return { state: p.state, head: p.head, parts }; await wait(2); }
  throw new Error("never ended");
}
beforeEach(() => { run(handScript(ID)); });
afterEach(() => { run(offScript(ID)); vi.unstubAllGlobals(); });

it("brings a file over in parts that join, each small enough for one answer", async () => {
  const bytes = new Uint8Array(PART * 2 + 1001).map((_, i) => (i * 7) % 251);
  const asked: unknown[] = [];
  vi.stubGlobal("fetch", async (u: string, o: RequestInit) => { asked.push([u, o.credentials]); return new Response(bytes, { headers: { "content-type": "application/pdf", "last-modified": "Sat, 12 Dec 2026 10:00:00 GMT" } }); });
  run(getScript(ID, 1, "https://a.example/w1.pdf"));
  const got = await all(1);
  expect(got.state).toBe("end");
  expect(got.parts).toHaveLength(3);
  for (const p of got.parts) expect(p.length).toBeLessThan(1_000_000);
  expect(Buffer.from(got.parts.join(""), "base64").equals(Buffer.from(bytes))).toBe(true);
  expect(got.head).toMatchObject({ status: 200, type: "application/pdf", at: Date.UTC(2026, 11, 12, 10) });
  // The page's own sign-in goes to its own site only.
  expect(asked).toEqual([["https://a.example/w1.pdf", "same-origin"]]);
});
it("says how it ended: not there, not allowed, or too large to begin", async () => {
  vi.stubGlobal("fetch", async (u: string) => { if (u.endsWith("no")) throw new TypeError("CORS"); return u.endsWith("big") ? new Response("x", { headers: { "content-length": "999999999" } }) : new Response("<h1>no</h1>", { status: 404 }); });
  for (const [n, u] of [[1, "404"], [2, "no"], [3, "big"]] as const) run(getScript(ID, n, `https://a.example/${u}`));
  await wait(20);
  expect([1, 2, 3].map((n) => read(n)?.state)).toEqual(["bad", "no", "big"]);
  expect(read(1)?.data).toBe("");
  run(dropScript(ID, 1));
  expect(read(1)).toBeNull();
});
it("asks a site about files without loading them", async () => {
  vi.stubGlobal("fetch", async (u: string, o: RequestInit) => { if (o.method !== "HEAD") throw new Error("loaded"); if (u.endsWith("x")) throw new TypeError("no"); return new Response(null, { headers: { "content-length": "42", "content-type": "text/csv", "content-disposition": "attachment; filename*=UTF-8''Preisliste%202026.csv" } }); });
  run(lookScript(ID, [[0, "https://a.example/a"], [4, "https://a.example/x"]]));
  await wait(20);
  expect(readTaken(run(takeScript(ID)))).toEqual({ facts: [[0, { status: 200, ok: true, type: "text/csv", size: 42, at: 0, name: "Preisliste 2026.csv" }], [4, null]], thumbs: [], left: 0 });
});
it("is gone from the page once it is taken out", () => {
  expect(Object.keys(window).some((k) => k.startsWith("__mini"))).toBe(false);
  run(offScript(ID));
  expect(read(1)).toBeNull();
});
it("believes only what is shaped like an answer", () => {
  expect(readPiece(JSON.stringify({ s: "end", b: "<script>" }))).toBeNull();
  expect(readPiece(JSON.stringify({ s: "end", b: "A".repeat(2_000_000) }))).toBeNull();
  expect(readPiece(JSON.stringify({ s: "done", b: "" }))).toBeNull();
  expect(readTaken(JSON.stringify({ f: [["x", {}], [1, { st: 200, n: -5, m: "x" }]], t: [[0, "https://t.example/p.gif", 5, 5], [1, "data:image/svg+xml;base64,AAAA", 5, 5], [2, "data:image/jpeg;base64,AAAA", 5, 5]], left: "many" }))).toEqual({
    facts: [[1, { status: 200, ok: false, type: "", size: 0, at: 0, name: "" }]], thumbs: [[0, null], [1, null], [2, { src: "data:image/jpeg;base64,AAAA", w: 5, h: 5 }]], left: 0,
  });
  expect(sentName('attachment; filename="a \\"b\\".pdf"')).toBe('a "b".pdf');
});
it("tells a page and a program from a document by how they start", () => {
  const says = (s: string) => startSays(firstOf(Buffer.from(s, "latin1").toString("base64"), 64));
  expect([says("%PDF-1.7"), says("PK\x03\x04"), says("\n<!DOCTYPE HTML><html>"), says("<html lang=en>"), says("MZ\x90\x00"), says("#!/bin/sh"), says("\x7fELF")]).toEqual(["", "", "page", "page", "program", "program", "program"]);
});

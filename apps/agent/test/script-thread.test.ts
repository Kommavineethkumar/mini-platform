// The script in a thread of its own (core/script-thread.ts, core/script-worker.ts), over a real thread of Node's.
import { Worker as NodeWorker } from "node:worker_threads";
import { build } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import { STOPPED, TOO_LONG } from "../src/core/script-engine";
import { threadEngine, type Thread } from "../src/core/script-thread";

let code = "", ended = 0;
beforeAll(async () => {
  const r = await build({ configFile: false, logLevel: "silent", build: { write: false, minify: false, lib: { entry: new URL("../src/core/script-worker.ts", import.meta.url).pathname, formats: ["iife"], name: "s" } } });
  const [first] = r as { output: { code: string }[] }[];
  // What a browser's worker has and Node's lacks: `postMessage`, `onmessage`, `importScripts`.
  code = `const { parentPort } = require("node:worker_threads"); globalThis.importScripts = () => {}; globalThis.postMessage = (m) => parentPort.postMessage(m); parentPort.on("message", (data) => globalThis.onmessage({ data }));\n${first!.output[0]!.code}`;
});
const start = (): Thread => {
  const w = new NodeWorker(code, { eval: true });
  const t: Thread = { postMessage: (m) => w.postMessage(m), terminate: () => { ended++; void w.terminate(); }, onmessage: null, onerror: null };
  w.on("message", (data) => t.onmessage?.({ data }));
  w.on("error", (e) => t.onerror?.(e));
  return t;
};
const engine = threadEngine(start);

describe("a script in a thread of its own", () => {
  it("reads through the window, lists its changes and ends the thread", async () => {
    ended = 0;
    const r = await engine(`const a = await Promise.all([1, 2].map(async (n) => await read("t", { n }))); for (const x of a) change("c", { x }); return a.length;`, async (_t, i) => (i as { n: number }).n * 10);
    expect(r).toEqual({ ok: true, value: 2, changes: [{ tool: "c", input: { x: 10 } }, { tool: "c", input: { x: 20 } }] });
    expect(ended).toBe(1);
  });
  it("hands a refused read to the script as an error", async () => {
    expect(await engine(`try { await read("t", {}); } catch (e) { return e.message; }`, async () => { throw new Error("Not allowed"); })).toMatchObject({ ok: true, value: "Not allowed" });
  });
  it("ends a pattern that searches for ever, while the window stays free", async () => {
    let ticks = 0;
    const tick = setInterval(() => ticks++, 20);
    const r = await engine(`change("c", {}); return /^(a+)+$/.test("${"a".repeat(60)}!");`, async () => 1, { thinkMs: 100 });
    clearInterval(tick);
    expect(r).toEqual({ ok: false, error: TOO_LONG });
    expect(ticks).toBeGreaterThan(10);
  });
  it("ends with the task", async () => {
    const c = new AbortController();
    setTimeout(() => c.abort(), 50);
    expect(await engine(`await read("t", {}); return 1;`, () => new Promise(() => {}), { signal: c.signal })).toEqual({ ok: false, error: STOPPED });
  });
  it("runs in the window where no thread can be started, or it never came up", async () => {
    expect(await threadEngine(() => { throw new Error("refused"); })(`return 3;`, async () => 1)).toMatchObject({ ok: true, value: 3 });
    const dead = (): Thread => { const t: Thread = { postMessage: () => setTimeout(() => t.onerror?.(new Error("x")), 5), terminate: () => undefined, onmessage: null, onerror: null }; return t; };
    expect(await threadEngine(dead)(`return 4;`, async () => 1)).toMatchObject({ ok: true, value: 4 });
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { MAX_BYTES, readAll, READ_PART, refusalOf, replaceFile, TooBig, writeNew, WRITE_PART, type Disk } from "../src/disk";

const fail = (code: string, message = code) => Object.assign(new Error(message), { code });
/** A folder of bytes, with a place to break any call. */
let files: Map<string, { bytes: Uint8Array; mtime: number; kind?: "symlink"; readonly?: boolean }>, calls: string[], fault: (op: string, path: string, n: number) => void, after: typeof fault;
let clock = 0;
const run = <T>(op: string, path: string, fn: () => T): Promise<T> => Promise.resolve().then(() => {
  calls.push(op);
  const n = calls.filter((c) => c === op).length;
  fault(op, path, n);
  const out = fn();
  after(op, path, n);
  return out;
});
const must = (path: string) => { const f = files.get(path); if (!f) throw fail("not_found"); return f; };
const disk: Disk = {
  stat: (p) => run("stat", p, () => { const f = files.get(p); return { exists: !!f, kind: f?.kind ?? "file", size: f?.bytes.length ?? 0, mtime: f?.mtime ?? 0, readonly: !!f?.readonly }; }),
  read: (p, at, n) => run("read", p, () => { const { bytes } = must(p); return { bytes: bytes.slice(at, at + n), size: bytes.length }; }),
  list: async () => [],
  create: (p, b) => run("create", p, () => { if (files.has(p)) throw fail("conflict"); files.set(p, { bytes: b.slice(), mtime: ++clock }); }),
  append: (p, b) => run("append", p, () => { const f = must(p), out = new Uint8Array(f.bytes.length + b.length); out.set(f.bytes); out.set(b, f.bytes.length); f.bytes = out; f.mtime = ++clock; }),
  rename: (a, b, over, was) => run("rename", a, () => { const f = must(a), at = files.get(b); if (at && !over) throw fail("conflict"); if (was && (at?.bytes.length !== was.size || at?.mtime !== was.mtime)) throw Object.assign(fail("conflict"), { detail: { reason: "changed" } }); files.delete(a); files.set(b, f); }),
  remove: (p) => run("remove", p, () => { must(p); files.delete(p); }),
};
const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * seed) & 255);
const eq = (a: Uint8Array | undefined, b: Uint8Array) => !!a && Buffer.compare(a, b) === 0;
const WAS = bytes(100), NEXT = bytes(120, 7);
beforeEach(() => { files = new Map([["in/a.csv", { bytes: WAS, mtime: ++clock }]]); calls = []; fault = () => {}; after = () => {}; });
const save = (next = NEXT) => replaceFile(disk, "in/a.csv", WAS, next);
/** Whatever went wrong, the file is whole and nothing else is left in the folder. */
const asItWas = () => { expect([...files.keys()]).toEqual(["in/a.csv"]); expect(eq(files.get("in/a.csv")?.bytes, WAS)).toBe(true); };

describe("saving over a file", () => {
  it("writes beside it in a hidden file, then puts that in its place in one step", async () => {
    const seen: string[] = [];
    fault = (op, p) => { if (op === "create") seen.push(p); if (op === "rename") expect(eq(files.get("in/a.csv")?.bytes, WAS)).toBe(true); };
    const r = await save();
    expect(r).toEqual({ ok: true, stamp: { size: 120, mtime: files.get("in/a.csv")?.mtime } });
    expect(seen).toEqual([expect.stringMatching(/^in\/\.mini-tables-[a-z0-9]+\.tmp$/)]);
    expect([...files.keys()]).toEqual(["in/a.csv"]);
    expect(eq(files.get("in/a.csv")?.bytes, NEXT)).toBe(true);
  });

  it("writes a big file in parts that fit in one call", async () => {
    const big = bytes(WRITE_PART * 2 + 5, 3);
    expect((await save(big)).ok).toBe(true);
    expect(calls.filter((c) => c === "append")).toHaveLength(2);
    expect(eq(files.get("in/a.csv")?.bytes, big)).toBe(true);
  });

  it("never writes over a file that is not the one that was opened, even with the same size", async () => {
    files.set("in/a.csv", { bytes: bytes(100, 9), mtime: 1 });
    expect(await save()).toMatchObject({ ok: false, why: "changed", untouched: true });
    expect(calls).not.toContain("create");
  });

  it("looks again right before the last step, and lets a save by another app win", async () => {
    fault = (op) => { if (op === "create") files.set("in/a.csv", { bytes: bytes(100, 5), mtime: ++clock }); };
    expect(await save()).toMatchObject({ ok: false, why: "changed" });
    expect([...files.keys()]).toEqual(["in/a.csv"]);
    expect(eq(files.get("in/a.csv")?.bytes, bytes(100, 5))).toBe(true);
  });

  it("lets a save win that comes between its last look and the last step: the host looks once more", async () => {
    fault = (op) => { if (op === "rename") files.set("in/a.csv", { bytes: bytes(100, 5), mtime: ++clock }); };
    expect(await save()).toMatchObject({ ok: false, why: "changed", untouched: true });
    expect([...files.keys()]).toEqual(["in/a.csv"]);
    expect(eq(files.get("in/a.csv")?.bytes, bytes(100, 5))).toBe(true);
  });

  it.each([["gone", () => files.clear()], ["link", () => { must("in/a.csv").kind = "symlink"; }], ["locked", () => { must("in/a.csv").readonly = true; }]] as const)("refuses a file that is %s before anything is written", async (why, set) => {
    set();
    expect(await save()).toMatchObject({ ok: false, why, untouched: true });
    expect(calls).toEqual(["stat"]);
  });

  it.each([
    ["the disk is full on the way", "append", fail("internal", "No space left on device (os error 28)"), "full"],
    ["the folder cannot be written to", "create", fail("forbidden", "file: permission denied"), "readOnly"],
    ["the app may only read", "create", fail("forbidden", "this app only has read access to these folders"), "notAllowed"],
    ["access was taken away", "create", fail("capability_not_granted"), "taken"],
    ["the rename is refused", "rename", fail("internal", "Read-only file system (os error 30)"), "readOnly"],
  ])("leaves the file as it was and nothing behind when %s", async (_, op, error, why) => {
    fault = (o) => { if (o === op) throw error; };
    expect(await save(bytes(WRITE_PART + 1))).toMatchObject({ ok: false, why, untouched: true });
    asItWas();
  });

  it("does not trust a file that came out shorter than what was sent", async () => {
    after = (op, p) => { if (op === "create") must(p).bytes = bytes(3); };
    expect((await save()).ok).toBe(false);
    asItWas();
  });

  it("looks at the file when the answer to the last step is lost", async () => {
    after = (op) => { if (op === "rename") throw fail("network_error"); };
    expect((await save()).ok).toBe(true);
    files.set("in/a.csv", { bytes: WAS, mtime: ++clock });
    fault = (op) => { if (op === "rename") throw fail("network_error"); };
    expect(await save()).toMatchObject({ ok: false, why: "host", untouched: true });
    asItWas();
    // Not even that can be asked: then it says it does not know.
    let down = false;
    fault = (op) => { if (op === "rename") down = true; if (down) throw fail("network_error"); };
    expect(await save()).toMatchObject({ ok: false, why: "host", untouched: false });
  });
});

describe("a new file", () => {
  it("never takes the place of one that is there, not even one that came meanwhile", async () => {
    expect(await writeNew(disk, "in/a.csv", NEXT)).toMatchObject({ ok: false, why: "exists" });
    fault = (op) => { if (op === "rename") files.set("in/b.csv", { bytes: bytes(4), mtime: 1 }); };
    expect(await writeNew(disk, "in/b.csv", NEXT)).toMatchObject({ ok: false, why: "exists" });
    expect([[...files.keys()].sort(), files.get("in/b.csv")?.bytes.length]).toEqual([["in/a.csv", "in/b.csv"], 4]);
    fault = () => {};
    expect((await writeNew(disk, "in/c.csv", NEXT)).ok).toBe(true);
  });
});

describe("reading", () => {
  it("takes a big file in parts, says how far it is, and stops when asked", async () => {
    const big = bytes(READ_PART + 10, 3), done: number[] = [];
    files.set("big.csv", { bytes: big, mtime: 1 });
    expect(eq(await readAll(disk, "big.csv", { onProgress: (n) => done.push(n) }), big)).toBe(true);
    expect([done.length, done.at(-1)]).toEqual([2, 1]);
    const stop = new AbortController();
    await expect(readAll(disk, "big.csv", { signal: stop.signal, onProgress: () => stop.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("refuses a file too big to hold after one part, and one that changes while it is read", async () => {
    await expect(readAll({ ...disk, read: async () => ({ bytes: bytes(10), size: MAX_BYTES + 1 }) }, "x.csv")).rejects.toBeInstanceOf(TooBig);
    files.set("big.csv", { bytes: bytes(READ_PART + 10), mtime: 1 });
    fault = (op, _p, n) => { if (op === "read" && n === 2) must("big.csv").bytes = bytes(READ_PART + 20); };
    await expect(readAll(disk, "big.csv")).rejects.toThrow(/was changing/);
  });
});

it("tells the host's refusals apart", () => {
  expect([fail("denied_by_rule"), fail("not_found"), fail("timeout"), fail("internal", "odd")].map(refusalOf)).toEqual(["notAllowed", "gone", "host", "other"]);
});

// Kin `made` on the Editor's own row: a file an Agent run creates through editor.write.v1 names the run's chat. The worker
// keeps the maker only for a call the host marked as an agent run (with that caller's app id) and only for a file that was
// not there before; the pinned file's row publishes it (place.ts `sidebarEntries`) after a `forked` link, before `opened`.
import { describe, expect, it } from "vitest";
import { checkEntryKin } from "@mini/types";
import type { WorkerCtx } from "@mini/sdk/worker";
import { MAX_MADE, madeKey, readMade, sidebarEntries, withFork, withMade, withPin, withoutMade, type Places } from "../src/place";
import worker, { makerOf } from "../src/worker";

const AGENT = "dev.mini.agent";

interface CapArgs { path?: unknown; content?: unknown; key: string; expected?: unknown; replacement?: { present: boolean; value?: unknown } }

/** A worker ctx over `files` and a kv with get and compareExchange as the host answers them. */
function ctxFor(files: Record<string, string>, actor: unknown, opts: { workspace?: string; kv?: Map<string, unknown>; statFails?: boolean } = {}) {
  const kv = opts.kv ?? new Map<string, unknown>();
  const calls: string[] = [];
  const ctx = {
    actor, context: { workspace: opts.workspace ?? "ws-a" }, settings: {}, log: () => {},
    invoke: async () => { throw new Error("no"); },
    cap: async (cap: string, op: string, args: CapArgs) => {
      calls.push(`${cap}.${op}`);
      if (cap === "host.fs") {
        const rel = String(args.path).replace(/^\$\{workspace\}\//, "");
        if (op === "stat") {
          if (opts.statFails) throw Object.assign(new Error("denied"), { code: "forbidden" });
          if (rel in files) return { kind: "file", size: (files[rel] ?? "").length };
          throw Object.assign(new Error("not found"), { code: "not_found" });
        }
        if (op === "write") { files[rel] = String(args.content); return {}; }
      }
      if (cap === "storage.kv" && op === "get") return { value: kv.get(args.key) ?? null };
      if (cap === "storage.kv" && op === "compareExchange") {
        const have = kv.has(args.key) ? { present: true, value: kv.get(args.key) } : { present: false };
        if (JSON.stringify(have) !== JSON.stringify(args.expected)) return { swapped: false };
        if (args.replacement?.present) kv.set(args.key, structuredClone(args.replacement.value)); else kv.delete(args.key);
        return { swapped: true };
      }
      throw new Error(`unexpected ${cap}.${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, kv, calls, files };
}

const madeIn = (kv: Map<string, unknown>, ws = "ws-a") => readMade(kv.get(madeKey(ws))).map(({ path, appId, id }) => ({ path, appId, id }));

describe("makerOf: only an agent run the host stamped names a maker", () => {
  it("takes the chat from kinFrom and the app from the host's stamp", () => {
    expect(makerOf("c1", { kind: "agent", appId: AGENT })).toEqual({ appId: AGENT, id: "c1" });
  });

  it("names none for a person, another app, the Editor itself, or a bad id", () => {
    expect(makerOf("c1", { kind: "user" })).toBeUndefined();
    expect(makerOf("c1", { kind: "app", appId: "dev.mini.notes" })).toBeUndefined();
    expect(makerOf("c1", { kind: "agent", appId: "dev.mini.editor" })).toBeUndefined();
    expect(makerOf("c1", { kind: "agent" })).toBeUndefined();
    expect(makerOf(undefined, { kind: "agent", appId: AGENT })).toBeUndefined();
    expect(makerOf("", { kind: "agent", appId: AGENT })).toBeUndefined();
    expect(makerOf("x".repeat(201), { kind: "agent", appId: AGENT })).toBeUndefined();
    expect(makerOf("c\u00011", { kind: "agent", appId: AGENT })).toBeUndefined();
    expect(makerOf({ id: "c1", appId: AGENT }, { kind: "agent", appId: AGENT })).toBeUndefined();
  });
});

describe("editor.write.v1 keeps the maker of a file an agent run creates", () => {
  it("keeps the run's chat for a new file, in the workspace's own key", async () => {
    const { ctx, kv, files } = ctxFor({}, { kind: "agent", appId: AGENT });
    expect(await worker["editor.write.v1"]({ path: "src/queue.ts", content: "x", createDirs: true, kinFrom: "c1" }, ctx)).toEqual({ path: "src/queue.ts", bytes: 1 });
    expect(files["src/queue.ts"]).toBe("x");
    expect(madeIn(kv)).toEqual([{ path: "src/queue.ts", appId: AGENT, id: "c1" }]);
    expect([...kv.keys()]).toEqual([madeKey("ws-a")]);
  });

  it("two files a run creates both keep theirs, and a newer create of the same path replaces the maker", async () => {
    const kv = new Map<string, unknown>();
    const agent = { kind: "agent", appId: AGENT };
    await Promise.all([
      worker["editor.write.v1"]({ path: "a.ts", content: "a", kinFrom: "c1" }, ctxFor({}, agent, { kv }).ctx),
      worker["editor.write.v1"]({ path: "b.ts", content: "b", kinFrom: "c1" }, ctxFor({}, agent, { kv }).ctx),
    ]);
    expect(madeIn(kv).map((m) => m.path).sort()).toEqual(["a.ts", "b.ts"]);
    await worker["editor.write.v1"]({ path: "a.ts", content: "a", kinFrom: "c2" }, ctxFor({}, agent, { kv }).ctx);
    expect(madeIn(kv)).toEqual([{ path: "b.ts", appId: AGENT, id: "c1" }, { path: "a.ts", appId: AGENT, id: "c2" }]);
  });

  it("never for a file that was already there: writing over it keeps whatever it had", async () => {
    const { ctx, kv, files } = ctxFor({ "a.ts": "old" }, { kind: "agent", appId: AGENT });
    await worker["editor.write.v1"]({ path: "a.ts", content: "new", kinFrom: "c1" }, ctx);
    expect(files["a.ts"]).toBe("new");
    expect(kv.size).toBe(0);
    const kept = new Map<string, unknown>([[madeKey("ws-a"), { v: 1, made: [{ path: "a.ts", appId: AGENT, id: "c0", at: 1 }] }]]);
    await worker["editor.write.v1"]({ path: "a.ts", content: "newer", kinFrom: "c1" }, ctxFor({ "a.ts": "new" }, { kind: "agent", appId: AGENT }, { kv: kept }).ctx);
    expect(madeIn(kept)).toEqual([{ path: "a.ts", appId: AGENT, id: "c0" }]);
  });

  it("never for a person, another app, or a call with no or a bad kinFrom, and those writes look nothing up", async () => {
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "agent", appId: "dev.mini.editor" }]) {
      const { ctx, kv, calls } = ctxFor({}, actor);
      await worker["editor.write.v1"]({ path: "a.ts", content: "x", kinFrom: "c1" }, ctx);
      expect(kv.size).toBe(0);
      // A person's write looks only at whether there was a file to keep for the bar's undo (undo.test.ts).
      expect(calls).toEqual(actor.kind === "user" ? ["host.fs.stat", "host.fs.write"] : ["host.fs.write"]);
    }
    for (const kinFrom of [undefined, "", " ", "x".repeat(201)]) {
      const { ctx, kv } = ctxFor({}, { kind: "agent", appId: AGENT });
      await worker["editor.write.v1"]({ path: "a.ts", content: "x", ...(kinFrom === undefined ? {} : { kinFrom }) }, ctx);
      expect(kv.size).toBe(0);
    }
  });

  it("keeps nothing when it could not tell whether the file was there, and a kv failure never fails the write", async () => {
    const unsure = ctxFor({}, { kind: "agent", appId: AGENT }, { statFails: true });
    await worker["editor.write.v1"]({ path: "a.ts", content: "x", kinFrom: "c1" }, unsure.ctx);
    expect(unsure.files["a.ts"]).toBe("x");
    expect(unsure.kv.size).toBe(0);
    const { ctx, files } = ctxFor({}, { kind: "agent", appId: AGENT });
    const broken = { ...ctx, cap: async (cap: string, op: string, args: unknown) => (cap === "storage.kv" ? Promise.reject(new Error("kv down")) : ctx.cap(cap, op, args)) } as WorkerCtx;
    expect(await worker["editor.write.v1"]({ path: "a.ts", content: "x", kinFrom: "c1" }, broken)).toEqual({ path: "a.ts", bytes: 1 });
    expect(files["a.ts"]).toBe("x");
  });
});

describe("the made link on a pinned file's row", () => {
  const places: Places = withPin(withPin({ v: 1, pins: [] }, "src/queue.ts", null, 1), "src/other.ts", null, 2);
  const made = withMade([], "src/queue.ts", { appId: AGENT, id: "c1" }, 3);
  const madeOf = (path: string) => made.find((m) => m.path === path);

  it("is published on the file the run created, and the host's check keeps it", () => {
    const rows = sidebarEntries(places, () => null, () => undefined, undefined, madeOf);
    const row = rows.find((r) => r.id === "src/queue.ts");
    expect(row?.from).toEqual([{ rel: "made", id: "c1", appId: AGENT }]);
    expect(checkEntryKin(row)).toEqual({ ok: true, from: [{ rel: "made", id: "c1", appId: AGENT }] });
    expect(rows.find((r) => r.id === "src/other.ts")).not.toHaveProperty("from");
  });

  it("comes after forked and before opened, counted in the cut to three", () => {
    const forked = withFork(withPin(places, "src/orig.ts", null, 0), "src/queue.ts", "src/orig.ts", 4);
    const opened = () => [{ rel: "opened" as const, id: "c7", appId: AGENT }, { rel: "opened" as const, id: "c8", appId: AGENT }];
    const row = sidebarEntries(forked, () => null, opened, undefined, madeOf).find((r) => r.id === "src/queue.ts");
    expect(row?.from).toEqual([{ rel: "forked", id: "src/orig.ts" }, { rel: "made", id: "c1", appId: AGENT }, { rel: "opened", id: "c7", appId: AGENT }]);
    expect(checkEntryKin(row)).toEqual({ ok: true, from: row?.from });
  });

  it("goes while the file is not in the folder", () => {
    const row = sidebarEntries(places, (p) => (p.path === "src/queue.ts" ? "missing" : null), () => undefined, undefined, madeOf).find((r) => r.id === "src/queue.ts");
    expect(row).not.toHaveProperty("from");
  });
});

describe("kept makers read back defensively", () => {
  it("drops what a row could not carry, keeps the newest per file, at most MAX_MADE", () => {
    expect(readMade(null)).toEqual([]);
    expect(readMade({ v: 2, made: [] })).toEqual([]);
    expect(readMade({ v: 1, made: [
      { path: "a.ts", appId: AGENT, id: "c1", at: 1 },
      { path: "draft:x", appId: AGENT, id: "c1", at: 1 },
      { path: "b.ts", appId: "", id: "c1", at: 1 },
      { path: "b.ts", appId: AGENT, id: " c1", at: 1 },
      { path: "b.ts", appId: AGENT, id: "c1" },
      { path: "a.ts", appId: AGENT, id: "c2", at: 2 },
    ] })).toEqual([{ path: "a.ts", appId: AGENT, id: "c2", at: 2 }]);
    let many: ReturnType<typeof readMade> = [];
    for (let i = 0; i < MAX_MADE + 5; i++) many = withMade(many, `f${i}.ts`, { appId: AGENT, id: "c1" }, i);
    expect(many).toHaveLength(MAX_MADE);
    expect(many[0]?.path).toBe("f5.ts");
    expect(withoutMade(many, new Set(["f5.ts", "nope.ts"]))).toHaveLength(MAX_MADE - 1);
  });
});

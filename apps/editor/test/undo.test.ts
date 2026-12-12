// The bar knows the pane, one undo in the Editor (CONTRACT "Undo from the bar"): the person's write over a file keeps what
// the file held, for 10 minutes, and answers with an undo hint that names the Editor's own action and carries no text. The
// undo puts the file back only for the person, in time, and only while the file holds what was written; its answer offers
// the write again. An agent run, another app, a new file, a write that changed nothing and a large file keep nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { editorDryRun, type EditorDryContext } from "../src/barPreview";
import {
  keepable, readKept, sweepKept, textHash, undoHint, undoKey, withKept, UNDO_ACTION, UNDO_CHANGED, UNDO_GONE, UNDO_KEEP_MAX, UNDO_MISSING,
  UNDO_NOT_YOU, UNDO_TEXT_MAX, UNDO_TOTAL_MAX, UNDO_TTL_MS, type KeptWrite,
} from "../src/undo";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const USER = { kind: "user" };
const AGENT = { kind: "agent", appId: "dev.mini.agent", runId: "r1" };

interface CapArgs { path?: unknown; content?: unknown; key: string; expected?: { present: boolean; value?: unknown }; replacement?: { present: boolean; value?: unknown } }

/** A worker ctx over `files` and a kv with get and compareExchange as the host answers them. */
function ctxFor(files: Record<string, string>, actor: unknown, opts: { workspace?: string; kv?: Map<string, unknown> } = {}) {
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
          if (rel in files) return { kind: "file", size: (files[rel] ?? "").length };
          throw Object.assign(new Error("not found"), { code: "not_found" });
        }
        if (op === "read") { if (rel in files) return { content: files[rel] }; throw Object.assign(new Error("not found"), { code: "not_found" }); }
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

type Hint = { action: string; input: { id: string; path: string; writtenHash: string }; title: string };
const write = (ctx: WorkerCtx, path: string, content: string) => worker["editor.write.v1"]({ path, content }, ctx) as Promise<{ path: string; bytes: number; undo?: Hint }>;
const undo = (ctx: WorkerCtx, hint: Hint) => worker["editor.write.undo.v1"](hint.input, ctx) as Promise<{ path: string; bytes: number; restored: true; undo?: Hint }>;

let now = 1_800_000_000_000;
beforeEach(() => { vi.spyOn(Date, "now").mockImplementation(() => now); });
afterEach(() => { vi.restoreAllMocks(); now = 1_800_000_000_000; });

describe("the manifest", () => {
  it("lists the undo as the Editor's own local worker action, with the inputs the hint carries and a preview", () => {
    const a = manifest.actions.find((x) => x.id === UNDO_ACTION);
    expect(a).toMatchObject({ sideEffect: "local", handler: "worker" });
    expect(((a?.input ?? {}) as { required?: string[] }).required).toEqual(["id", "path", "writtenHash"]);
    // The bar's Undo row draws what it would put back (barPreview.ts `undoRun`), so the undo declares a preview.
    expect(a?.preview).toMatchObject({ kind: "text" });
  });
});

describe("a person's write over a file answers with one undo", () => {
  it("keeps the old text on this device, names only an id, the path and a hash, and puts it back on the undo", async () => {
    const { ctx, kv, files } = ctxFor({ "src/a.ts": "old\n" }, USER);
    const r = await write(ctx, "src/a.ts", "new\n");
    expect(files["src/a.ts"]).toBe("new\n");
    const hint = must(r.undo);
    expect(hint).toEqual({ action: UNDO_ACTION, input: { id: expect.stringMatching(/^uw_/), path: "src/a.ts", writtenHash: textHash("new\n") }, title: "Put “a.ts” back as it was before the write" });
    expect(JSON.stringify(hint)).not.toContain("old");
    expect(readKept(kv.get(undoKey("ws-a")), now).map((k) => [k.path, k.before, k.again])).toEqual([["src/a.ts", "old\n", undefined]]);

    now += 60_000;
    const back = await undo(ctx, hint);
    expect(files["src/a.ts"]).toBe("old\n");
    expect(back).toMatchObject({ path: "src/a.ts", bytes: 4, restored: true });
    // The used copy is gone; what the write left is kept in its place, and the answer offers the write again.
    expect(back.undo?.title).toBe("Write “a.ts” again as the write left it");
    expect(readKept(kv.get(undoKey("ws-a")), now).map((k) => [k.path, k.before, k.again])).toEqual([["src/a.ts", "new\n", true]]);
    await expect(undo(ctx, hint)).rejects.toThrow(UNDO_CHANGED); // used up: the file no longer holds what that write left
    await undo(ctx, must(back.undo));
    expect(files["src/a.ts"]).toBe("new\n");
  });

  it("refuses once the file changed since, and leaves it as it is", async () => {
    const { ctx, files } = ctxFor({ "a.md": "one" }, USER);
    const hint = must((await write(ctx, "a.md", "two")).undo);
    files["a.md"] = "two, edited";
    await expect(undo(ctx, hint)).rejects.toThrow(UNDO_CHANGED);
    expect(files["a.md"]).toBe("two, edited");
  });

  it("refuses after 10 minutes, for a file that is gone, and for a made-up or altered hint", async () => {
    const { ctx, files } = ctxFor({ "a.md": "one", "b.md": "x" }, USER);
    const hint = must((await write(ctx, "a.md", "two")).undo);
    await expect(undo(ctx, { ...hint, input: { ...hint.input, id: "uw_made-up" } })).rejects.toThrow(UNDO_GONE);
    await expect(undo(ctx, { ...hint, input: { ...hint.input, path: "b.md" } })).rejects.toThrow(UNDO_CHANGED);
    await expect(undo(ctx, { ...hint, input: { ...hint.input, path: "b.md", writtenHash: textHash("x") } })).rejects.toThrow(UNDO_GONE);
    await expect(undo(ctx, { ...hint, input: { ...hint.input, path: "nope.md" } })).rejects.toThrow(UNDO_MISSING);
    expect(files["b.md"]).toBe("x");
    delete files["a.md"];
    await expect(undo(ctx, hint)).rejects.toThrow(UNDO_MISSING);
    files["a.md"] = "two";
    now += UNDO_TTL_MS;
    await expect(undo(ctx, hint)).rejects.toThrow(UNDO_GONE);
    expect(files["a.md"]).toBe("two");
  });

  it("is kept per workspace", async () => {
    const kv = new Map<string, unknown>();
    const files = { "a.md": "one" };
    const hint = must((await write(ctxFor(files, USER, { kv }).ctx, "a.md", "two")).undo);
    await expect(undo(ctxFor(files, USER, { kv, workspace: "ws-b" }).ctx, hint)).rejects.toThrow(UNDO_GONE);
    expect(files["a.md"]).toBe("two");
  });

  it("offers none for a new file, a write that changed nothing, a large file or one that is not plain text", async () => {
    const big = "x".repeat(UNDO_TEXT_MAX + 1);
    const { ctx, kv } = ctxFor({ "same.md": "s", "big.txt": big, "bin.dat": "a�b" }, USER);
    expect((await write(ctx, "fresh.md", "hi")).undo).toBeUndefined();
    expect((await write(ctx, "same.md", "s")).undo).toBeUndefined();
    expect((await write(ctx, "big.txt", "small")).undo).toBeUndefined();
    expect((await write(ctx, "bin.dat", "text")).undo).toBeUndefined();
    expect(kv.size).toBe(0);
  });

  it("never for an agent run or another app, and only the person can put a file back", async () => {
    for (const actor of [AGENT, { kind: "app", appId: "dev.mini.notes" }]) {
      const { ctx, kv, calls } = ctxFor({ "a.md": "one" }, actor);
      expect((await write(ctx, "a.md", "two")).undo).toBeUndefined();
      expect(kv.size).toBe(0);
      expect(calls).not.toContain("host.fs.read");
    }
    const kv = new Map<string, unknown>();
    const files = { "a.md": "one" };
    const hint = must((await write(ctxFor(files, USER, { kv }).ctx, "a.md", "two")).undo);
    await expect(undo(ctxFor(files, AGENT, { kv }).ctx, hint)).rejects.toThrow(UNDO_NOT_YOU);
    expect(files["a.md"]).toBe("two");
  });

  it("a second write to the same file replaces its copy, so the first hint is used up", async () => {
    const { ctx, files } = ctxFor({ "a.md": "one" }, USER);
    const first = must((await write(ctx, "a.md", "two")).undo);
    const second = must((await write(ctx, "a.md", "three")).undo);
    await expect(undo(ctx, first)).rejects.toThrow(UNDO_CHANGED);
    await undo(ctx, second);
    expect(files["a.md"]).toBe("two");
  });
});

describe("the kept copies", () => {
  const k = (id: string, path: string, at: number, before = "b"): KeptWrite => ({ id, path, before, writtenHash: "h0", at });

  it("keeps at most five, 1 MB in all, the newest first", () => {
    let list: KeptWrite[] = [];
    for (let i = 0; i < UNDO_KEEP_MAX + 2; i++) list = withKept(list, k(`u${i}`, `f${i}`, i));
    expect(list.map((x) => x.id)).toEqual(["u6", "u5", "u4", "u3", "u2"]);
    const half = "x".repeat(UNDO_TOTAL_MAX / 2);
    expect(withKept([k("a", "a", 1, half), k("b", "b", 0, half)], k("c", "c", 2, "y")).map((x) => x.id)).toEqual(["c", "a"]);
  });

  it("reads only well-formed copies still in time", () => {
    const v = { v: 1, kept: [k("a", "a", now - UNDO_TTL_MS), k("b", "b", now - 1), { id: "c" }, k("d", "d", now + 5)] };
    expect(readKept(v, now).map((x) => x.id)).toEqual(["b"]);
    expect(readKept({ v: 2, kept: [k("b", "b", now)] }, now)).toEqual([]);
    expect(readKept(null, now)).toEqual([]);
  });

  it("a hint's line names the file, cut in the middle, and the hash never reads as a number", () => {
    const long = `${"n".repeat(60)}.ts`;
    expect(undoHint(k("a", `dir/${long}`, 0)).title.length).toBeLessThanOrEqual(80);
    expect(textHash("x")).toMatch(/^h[0-9a-f]{16}$/);
    expect(keepable("a�")).toBe(false);
    expect(keepable(5)).toBe(false);
  });

  it("the view's sweep drops copies past their time and leaves the rest", async () => {
    const store = new Map<string, unknown>([[undoKey("ws-a"), { v: 1, kept: [k("a", "a", now - UNDO_TTL_MS - 1), k("b", "b", now - 1)] }]]);
    const kv = {
      get: async (key: string) => store.get(key),
      delete: async (key: string) => { store.delete(key); },
      compareExchange: async (key: string, expected: unknown, value: unknown) => {
        if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
        if (value === undefined) store.delete(key); else store.set(key, value);
        return true;
      },
    };
    await sweepKept(kv, "ws-a", now);
    expect(readKept(store.get(undoKey("ws-a")), now).map((x) => x.id)).toEqual(["b"]);
    await sweepKept(kv, "ws-a", now + UNDO_TTL_MS);
    expect(store.has(undoKey("ws-a"))).toBe(false);
    await sweepKept({ get: async () => { throw new Error("down"); }, delete: async () => {} }, "ws-a", now);
  });
});

describe("the write's dry run says whether Undo can take it back", () => {
  const ctxOf = (saved: string | undefined): EditorDryContext => ({
    tabs: saved === undefined ? [] : [{ path: "a.md", kind: "text", dirty: false }], active: saved === undefined ? null : "a.md",
    saved: () => saved, buffer: () => saved, dirs: { "": { entries: [{ name: "a.md", kind: "file" }] } },
  });
  const undoOf = (saved: string | undefined, path = "a.md", content = "new") => {
    const r = editorDryRun({ action: "editor.write.v1", input: { path, content } }, ctxOf(saved))?.run;
    return r?.kind === "write" ? r.undo : "not a write";
  };

  it("yes for an open file it would keep, large past the limit, maybe for one it can't see, new for a new file, none when nothing changes", () => {
    expect(undoOf("old")).toBe("yes");
    expect(undoOf("x".repeat(UNDO_TEXT_MAX + 1))).toBe("large");
    expect(undoOf(undefined)).toBe("maybe");
    expect(undoOf(undefined, "b.md")).toBe("new");
    expect(undoOf("new")).toBeNull();
  });
});

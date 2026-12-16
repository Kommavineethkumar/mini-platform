// A guarded write (Stain, round seventy): `editor.write.v1` with `expectedSha256` writes only while the file exists and its
// current text hashes to that value, else it fails with `conflict` and leaves the file as it is. `editor.read.v1` answers
// the hash of the text it returns, so a caller can read, change and write back without writing over an edit made since.
// Without `expectedSha256` the write is exactly as before.
import { describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { sha256Hex, WRITE_CHANGED, WRITE_MISSING } from "../src/undo";

const AGENT = { kind: "agent", appId: "dev.mini.agent", runId: "r1" };
const USER = { kind: "user" };

/** A worker ctx over `files` (and a `dir` folder), with a kv that answers like the host's. */
function ctxFor(files: Record<string, string>, actor: unknown = AGENT) {
  const writes: string[] = [];
  const kv = new Map<string, unknown>();
  const ctx = {
    actor, context: { workspace: "ws-a" }, settings: {}, log: () => {},
    invoke: async () => { throw new Error("no"); },
    cap: async (cap: string, op: string, args: { path?: unknown; content?: unknown; key: string; expected?: { present: boolean; value?: unknown }; replacement?: { present: boolean; value?: unknown } }) => {
      if (cap === "host.fs") {
        const rel = String(args.path).replace(/^\$\{workspace\}\//, "");
        if (op === "stat") {
          if (rel === "dir") return { kind: "dir" };
          if (rel in files) return { kind: "file", size: new TextEncoder().encode(files[rel] ?? "").length };
          throw Object.assign(new Error("not found"), { code: "not_found" });
        }
        if (op === "read") { if (rel in files) return { content: files[rel] }; throw Object.assign(new Error("not found"), { code: "not_found" }); }
        if (op === "write") { files[rel] = String(args.content); writes.push(rel); return {}; }
      }
      if (cap === "storage.kv" && op === "get") return { value: kv.get(args.key) ?? null };
      if (cap === "storage.kv" && op === "compareExchange") {
        if (args.replacement?.present) kv.set(args.key, args.replacement.value); else kv.delete(args.key);
        return { swapped: true };
      }
      throw new Error(`unexpected ${cap}.${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, files, writes, kv };
}

type WriteIn = { path: string; content: string; expectedSha256?: string; createDirs?: boolean };
const write = (ctx: WorkerCtx, input: WriteIn) => worker["editor.write.v1"](input, ctx) as Promise<{ path: string; bytes: number; undo?: unknown }>;

describe("sha256Hex", () => {
  it("is the hex SHA-256 of the text's UTF-8 bytes", async () => {
    expect(await sha256Hex("old\n")).toBe("01d09d19c2139a46aebfb577780d123d7396e97201bc7ead210a2ebff8239dee");
    expect(await sha256Hex("héllo")).toBe("3c48591d8d098a4538f5e013dfcf406e948eac4d3277b10bf614e295d6068179");
  });
});

describe("the manifest", () => {
  it("takes expectedSha256 on the write and answers sha256 on the read", () => {
    const w = manifest.actions.find((a) => a.id === "editor.write.v1");
    const r = manifest.actions.find((a) => a.id === "editor.read.v1");
    const props = (w?.input as unknown as { properties: Record<string, { type: string }>; required: string[] } | undefined) ?? { properties: {}, required: [] };
    expect(props.properties.expectedSha256?.type).toBe("string");
    expect(props.required).toEqual(["path", "content"]);
    expect(((r?.output as unknown as { properties: Record<string, { type: string }> } | undefined) ?? { properties: {} }).properties.sha256?.type).toBe("string");
  });
});

describe("editor.read.v1 answers the hash of the whole text it returns", () => {
  it("supports reads and guarded writes in the QuickJS worker without crypto.subtle", async () => {
    vi.stubGlobal("crypto", {});
    try {
      const path = "replay-notes.md";
      const { ctx, files, writes } = ctxFor({ [path]: "héllo" });
      const { sha256 } = await worker["editor.read.v1"]({ path }, ctx);
      expect(sha256).toBe("3c48591d8d098a4538f5e013dfcf406e948eac4d3277b10bf614e295d6068179");
      await write(ctx, { path, content: "edited", expectedSha256: sha256 });
      await expect(write(ctx, { path, content: "stale", expectedSha256: sha256 })).rejects.toMatchObject({ code: "conflict" });
      expect(files[path]).toBe("edited");
      expect(writes).toEqual([path]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("and that hash is what a guarded write expects", async () => {
    const { ctx, files } = ctxFor({ "notes/a.md": "Write to refunds@page.example\n" });
    const read = await worker["editor.read.v1"]({ path: "notes/a.md" }, ctx);
    expect(read.sha256).toBe(await sha256Hex("Write to refunds@page.example\n"));
    await write(ctx, { path: "notes/a.md", content: "Write to me@home.example\n", expectedSha256: read.sha256 });
    expect(files["notes/a.md"]).toBe("Write to me@home.example\n");
  });
});

describe("editor.write.v1 with expectedSha256", () => {
  it("writes when the file holds the text that hashes to it (upper-case hex too)", async () => {
    const { ctx, files } = ctxFor({ "a.txt": "old\n" });
    const r = await write(ctx, { path: "a.txt", content: "new\n", expectedSha256: (await sha256Hex("old\n")).toUpperCase() });
    expect(r).toEqual({ path: "a.txt", bytes: 4 });
    expect(files["a.txt"]).toBe("new\n");
  });

  it("refuses with conflict and leaves the file when it changed since", async () => {
    const { ctx, files, writes } = ctxFor({ "a.txt": "edited by the person\n" });
    const err = await write(ctx, { path: "a.txt", content: "new\n", expectedSha256: await sha256Hex("old\n") }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "conflict", message: WRITE_CHANGED });
    expect(files["a.txt"]).toBe("edited by the person\n");
    expect(writes).toEqual([]);
  });

  it("refuses with conflict and makes nothing when the file is not there, or is a folder", async () => {
    const { ctx, files, writes } = ctxFor({});
    const hash = await sha256Hex("old\n");
    await expect(write(ctx, { path: "gone.txt", content: "new\n", expectedSha256: hash, createDirs: true })).rejects.toMatchObject({ code: "conflict", message: WRITE_MISSING });
    await expect(write(ctx, { path: "dir", content: "new\n", expectedSha256: hash })).rejects.toMatchObject({ code: "conflict", message: WRITE_MISSING });
    expect("gone.txt" in files).toBe(false);
    expect(writes).toEqual([]);
  });

  it("refuses a value that is not a hex SHA-256, writing nothing", async () => {
    const { ctx, files, writes } = ctxFor({ "a.txt": "old\n" });
    for (const bad of ["", "abc", "z".repeat(64), 5 as unknown as string]) {
      await expect(write(ctx, { path: "a.txt", content: "new\n", expectedSha256: bad })).rejects.toThrow(/expectedSha256/);
    }
    expect(files["a.txt"]).toBe("old\n");
    expect(writes).toEqual([]);
  });

  it("keeps no copy for the bar's Undo when the agent writes (the Agent has its own Undo)", async () => {
    const { ctx, kv } = ctxFor({ "a.txt": "old\n" }, AGENT);
    const r = await write(ctx, { path: "a.txt", content: "new\n", expectedSha256: await sha256Hex("old\n") });
    expect(r.undo).toBeUndefined();
    expect(kv.size).toBe(0);
  });
});

describe("editor.write.v1 without expectedSha256 is as before", () => {
  it("creates a new file and replaces one, with no check", async () => {
    const { ctx, files } = ctxFor({ "a.txt": "whatever\n" });
    expect(await write(ctx, { path: "b.txt", content: "x" })).toEqual({ path: "b.txt", bytes: 1 });
    expect(await write(ctx, { path: "a.txt", content: "y" })).toEqual({ path: "a.txt", bytes: 1 });
    expect(files).toEqual({ "a.txt": "y", "b.txt": "x" });
  });

  it("still answers the person's write over a file with the bar's undo", async () => {
    const { ctx } = ctxFor({ "a.txt": "old\n" }, USER);
    expect((await write(ctx, { path: "a.txt", content: "new\n" })).undo).toMatchObject({ action: "editor.write.undo.v1" });
  });
});

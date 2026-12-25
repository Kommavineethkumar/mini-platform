// `editor.code.look.v1` (src/codenotes/look.ts): who may ask, which files it opens, and what it answers for each piece of code.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { ONLY_YOU } from "../src/codenotes/look";
import { WORKSPACE } from "../src/paths";
import worker from "../src/worker";

const NOTES = { kind: "app", appId: "dev.mini.notes" };
const FILES: Record<string, string> = { "src/a.ts": "// top\nfunction a() {\n  return 1;\n}\n", ".env": "KEY=1\n", "keys/site.key": "k", "bin.dat": "a\0b" };

function ctxFor(actor: unknown = NOTES, more: object = {}) {
  const reads: string[] = [], other: string[] = [];
  const gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  const ctx = {
    actor, context: { workspace: "ws-a" }, settings: {}, log: () => {}, invoke: async () => { throw new Error("no"); }, ...more,
    cap: async (cap: string, op: string, args: { path?: unknown }) => {
      const path = String(args.path), rel = path.replace(/^\$\{workspace\}\/?/, "");
      if (cap !== "host.fs" || (op !== "stat" && op !== "read")) { other.push(`${cap}.${op}`); throw new Error("unexpected"); }
      if (rel === "" || rel === "src") return { exists: true, kind: "dir", name: "mini" };
      if (rel === "locked.ts") throw Object.assign(new Error("not allowed"), { code: "forbidden" });
      if (rel === "huge.ts") return { exists: true, kind: "file", size: 50_000_000 };
      const content = FILES[rel];
      if (content === undefined) throw gone();
      if (op === "read") { reads.push(rel); return { content }; }
      return { exists: true, kind: "file", size: content.length, mtime: 1 };
    },
  } as unknown as WorkerCtx;
  return { ctx, reads, other };
}
const item = (path: string, text = "function a() {\n  return 1;\n}", line = 2, to = 4) => ({ path, line, to, text });
const look = async (ctx: WorkerCtx, items: unknown) => (await worker["editor.code.look.v1"]({ items } as never, ctx)) as { items: { state: string }[] };

describe("who is answered", () => {
  it("the person and Mini's own apps", async () => {
    for (const actor of [{ kind: "user" }, NOTES]) expect(await look(ctxFor(actor).ctx, [item("src/a.ts")])).toEqual({ items: [{ state: "same" }] });
  });
  it("never an agent run, a guest, another maker's app or an app in the middle of a run, and nothing is read for them", async () => {
    for (const [actor, more] of [[{ kind: "agent", appId: "dev.mini.agent", runId: "r1" }], [{ kind: "external", agentId: "ag_1", name: "Guest" }], [{ kind: "app", appId: "com.other.notes" }], [{ kind: "system" }], [null], [NOTES, { task: "run_1" }]] as const) {
      const { ctx, reads, other } = ctxFor(actor, more ?? {});
      await expect(look(ctx, [item("src/a.ts")])).rejects.toMatchObject({ code: "forbidden", message: ONLY_YOU });
      expect([reads, other]).toEqual([[], []]);
    }
  });
});

describe("which files", () => {
  it("one that may hold passwords, one outside the workspace folder, a folder and one that is not there are no file, and are not opened", async () => {
    const { ctx, reads, other } = ctxFor(), paths = [".env", "keys/site.key", ".ssh/config", "../up.ts", "src/../../up.ts", "C:\\x.ts", "/etc/passwd", "src", "src/gone.ts", ""];
    expect(await look(ctx, paths.map((p) => item(p)))).toEqual({ items: paths.map(() => ({ state: "nofile" })) });
    expect([reads, other]).toEqual([[], []]);
  });
  it("one that can't be read as text is told from one that is gone", async () => {
    expect(await look(ctxFor().ctx, [item("locked.ts"), item("huge.ts"), item("bin.dat")])).toEqual({ items: [{ state: "unread" }, { state: "unread" }, { state: "unread" }] });
  });
  it("each is read once, whatever is kept from it, and the answers come in the order asked", async () => {
    const { ctx, reads, other } = ctxFor();
    expect(await look(ctx, [item("src/a.ts", "// top", 1, 1), item("src/gone.ts"), item("src/a.ts", undefined, 9, 11), item(`${WORKSPACE}/src/a.ts`), item("src/a.ts", "function a() {\n  return 2;\n}")])).toEqual({ items: [
      { state: "same" }, { state: "nofile" }, { state: "moved", line: 2, to: 4 }, { state: "same" }, { state: "changed", line: 2, to: 4, text: "function a() {\n  return 1;\n}" },
    ] });
    expect([reads, other]).toEqual([["src/a.ts", "src/a.ts"], []]);
  });
});

it("refuses what is not a short list of pieces, by name", async () => {
  const a = item("src/a.ts");
  for (const bad of [undefined, "x", Array(21).fill(a), [null], [{ ...a, path: 1 }], [{ ...a, text: undefined }], [{ ...a, text: "x".repeat(200_001) }], [{ ...a, line: 0 }], [{ ...a, to: 1 }], [{ ...a, to: 2.5 }], [{ ...a, to: 2_003 }]]) await expect(look(ctxFor().ctx, bad)).rejects.toMatchObject({ code: "invalid_input" });
  expect(await look(ctxFor().ctx, [])).toEqual({ items: [] });
});

it("is declared as reading only, with every state it answers", () => {
  const action = manifest.actions.find((a) => a.id === "editor.code.look.v1");
  expect(action).toMatchObject({ sideEffect: "none", handler: "worker" });
  expect(JSON.stringify(action?.output)).toContain('["same","moved","changed","gone","nofile","unread"]');
});

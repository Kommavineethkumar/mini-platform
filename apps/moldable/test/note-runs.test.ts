// A notebook note (Notes kind `notebook`) run by Moldable: the note's text is a page in Moldable's Markdown, run as Run page
// runs one, only for the person (Notes' view or Moldable's own, never an agent run), stoppable between cells, its runs kept
// under the note and nothing else kept. Moldable as a kept.items provider, every reply passing Notes' parser. And the
// shared note form finds the same cells as Moldable's own reader.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { parseKeptList } from "@mini/sdk/kept";
import { NOTEBOOK_STARTER, RUN_ACTIONS, parseNotebookNote, parseNotebookRun } from "@mini/sdk/runs";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fromMarkdown, toMarkdown } from "../src/core/notebook";
import { SAMPLE_PAGES } from "../src/core/samples";
import { NOT_YOURS } from "../src/noteRuns";

const NOTES = { kind: "app", appId: "dev.mini.notes" };

function fakeCtx(actor: unknown = NOTES, task?: string, onGet?: (key: string) => void) {
  const kv = new Map<string, unknown>();
  const ctx = {
    log: () => {}, settings: {}, actor, ...(task ? { task } : {}), context: { workspace: "local:test" },
    async cap(c: string, op: string, a: { key: string; value?: unknown; prefix?: string }) {
      if (c === "storage.kv") {
        if (op === "get") { onGet?.(a.key); return { value: kv.get(a.key) ?? null }; }
        if (op === "set") { kv.set(a.key, a.value); return {}; }
        if (op === "delete") { kv.delete(a.key); return {}; }
        return { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")) };
      }
      if (c === "host.fs" && op === "list") return { entries: [{ name: "a.ts", kind: "file", size: 3 }] };
      throw new Error(`unexpected ${c}.${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, kv };
}

const NOTE = [
  "# Sizes", "", "Prose is the note's own.", "",
  "```moldscript", "print('adding'); const sizes = [3, 5, 8];", "sizes.reduce((a, b) => a + b, 0)", "```", "",
  "```moldscript example", 'example("adds up", () => { assertEq([3, 5, 8].reduce((a, b) => a + b, 0), 16); });', 'example("wrong", () => { assertEq(1, 2); });', "```", "",
  "```moldscript", "throw new Error('boom')", "```",
].join("\n");

const run = (input: Record<string, unknown>, ctx: WorkerCtx) => worker["moldable.notebook.run.v1"]({ noteId: "n_1", ...input } as Parameters<(typeof worker)["moldable.notebook.run.v1"]>[0], ctx);

describe("moldable.notebook.run.v1", () => {
  it("runs each cell in order, then the examples, and answers what Notes can draw", async () => {
    const { ctx, kv } = fakeCtx();
    const out = await run({ text: NOTE }, ctx);
    expect(parseNotebookRun(JSON.parse(JSON.stringify(out)))).toEqual(out);
    expect(out.status).toBe("failed");
    expect(out.cells.map((c) => [c.kind, c.status])).toEqual([["script", "ok"], ["example", "error"], ["script", "error"]]);
    expect(out.cells[0]).toMatchObject({ type: "number", value: "16", printed: ["adding"] });
    expect(out.cells[1]?.examples).toEqual([{ name: "adds up", status: "pass" }, { name: "wrong", status: "fail", error: "AssertionError: Expected 2 but got 1" }]);
    expect(out.cells[2]).toMatchObject({ error: "Error: boom", line: 1 });
    expect([out.pass, out.fail]).toEqual([1, 1]);
    // only the run is kept: no page, no tool
    expect([...kv.keys()]).toEqual(["note-runs:n_1"]);
    expect((await worker["moldable.notebook.runs.v1"]({ noteId: "n_1" }, ctx)).runs).toHaveLength(1);
  });

  it("runs the starter clean", async () => {
    const out = await run({ text: NOTEBOOK_STARTER }, fakeCtx().ctx);
    expect(out.status).toBe("ok");
    expect([out.pass, out.fail]).toEqual([1, 0]);
  });

  it("does not save a view a note's script defines as a tool", async () => {
    const { ctx, kv } = fakeCtx();
    await run({ text: "# V\n```moldscript\ndefineView({ title: 'N', build: (v) => text('x') })\n```" }, ctx);
    expect([...kv.keys()].filter((k) => k.startsWith("tool:"))).toEqual([]);
  });

  it("refuses an agent run, another app, a call with a run behind it and an external agent", async () => {
    for (const [actor, task] of [[{ kind: "agent", appId: "dev.mini.agent" }, "r1"], [{ kind: "app", appId: "dev.mini.browser" }, undefined], [NOTES, "r1"], [{ kind: "external" }, undefined]] as const) {
      const { ctx, kv } = fakeCtx(actor, task);
      await expect(run({ text: NOTE }, ctx)).rejects.toThrow(NOT_YOURS);
      await expect(worker["moldable.notebook.runs.v1"]({ noteId: "n_1" }, ctx)).rejects.toThrow(NOT_YOURS);
      await expect(worker["moldable.notebook.stop.v1"]({ runKey: "key_12345" }, ctx)).rejects.toThrow(NOT_YOURS);
      expect(kv.size).toBe(0);
    }
    expect((await run({ text: NOTEBOOK_STARTER }, fakeCtx({ kind: "user" }).ctx)).status).toBe("ok");
    expect((await run({ text: NOTEBOOK_STARTER }, fakeCtx({ kind: "app", appId: "dev.mini.moldable" }).ctx)).status).toBe("ok");
  });

  it("refuses text with nothing to run, a bad note id or run key", async () => {
    const { ctx } = fakeCtx();
    await expect(run({ text: "# Only prose" }, ctx)).rejects.toThrow(/nothing to run/);
    await expect(run({ text: 7 }, ctx)).rejects.toThrow(/text/);
    await expect(run({ text: "x".repeat(70_000) }, ctx)).rejects.toThrow(/too long/);
    await expect(run({ text: NOTE, noteId: "a/b c" }, ctx)).rejects.toThrow(/noteId/);
    await expect(run({ text: NOTE, runKey: "x" }, ctx)).rejects.toThrow(/runKey/);
  });

  it("stops before the next cell when the person presses Stop, and leaves no stop behind", async () => {
    let stop: (() => unknown) | null = null;
    let reads = 0;
    // the first stop check happens before cell 1; press Stop on the second check (before cell 2)
    const { ctx, kv } = fakeCtx(NOTES, undefined, (key) => { if (key.startsWith("note-stop:") && ++reads === 2) void stop?.(); });
    stop = () => kv.set("note-stop:key_12345", 1);
    const out = await run({ text: NOTE, runKey: "key_12345" }, ctx);
    expect(out.status).toBe("stopped");
    expect(out.cells.map((c) => c.status)).toEqual(["ok", "stopped", "stopped"]);
    expect([...kv.keys()].filter((k) => !k.startsWith("note-runs:"))).toEqual([]);
    expect(await worker["moldable.notebook.stop.v1"]({ runKey: "key_12345" }, ctx)).toEqual({ stopping: false });
  });

  it("marks a run as stoppable while it goes", async () => {
    const { ctx, kv } = fakeCtx(NOTES, undefined, (key) => {
      if (key === "note-stop:key_abcdefg" && kv.has("note-running:key_abcdefg")) kv.set("seen-running", true);
    });
    await run({ text: NOTEBOOK_STARTER, runKey: "key_abcdefg" }, ctx);
    expect(kv.get("seen-running")).toBe(true);
  });
});

describe("the shared note form reads the cells Moldable reads", () => {
  it("on the sample pages, the starter and tricky fences", () => {
    const texts = [
      ...SAMPLE_PAGES.map(toMarkdown), NOTEBOOK_STARTER, NOTE,
      "no title\n```js\n```moldscript\n```\n```moldscript\n1\n```",
      "# T\n```moldscript\nunclosed",
      "# T\n```moldscript  \n1\n```\n```moldscript example\n2\n```",
    ];
    for (const t of texts) {
      const mine = fromMarkdown(t).snippets.filter((s) => s.kind !== "text").map((s) => ({ kind: s.kind, source: s.source }));
      expect(parseNotebookNote(t).cells.map(({ kind, source }) => ({ kind, source })), t.slice(0, 40)).toEqual(mine);
    }
  });
});

describe("moldable.kept.list.v1", () => {
  const meetsContract = <T,>(raw: T): T => {
    const json = JSON.parse(JSON.stringify(raw));
    expect(parseKeptList(json), "list reply against @mini/sdk/kept").toEqual(json);
    return raw;
  };
  const list = async (input: unknown, ctx: WorkerCtx) => meetsContract(await worker["moldable.kept.list.v1"](input as Parameters<(typeof worker)["moldable.kept.list.v1"]>[0], ctx));

  it("lists pages edited last first, never a script, opening each in Moldable", async () => {
    const { ctx, kv } = fakeCtx();
    kv.set("page:p_a", { id: "p_a", title: "Older\u202e", updated: 1, snippets: [{ id: "s", kind: "script", source: "secret()" }] });
    kv.set("page:p_b", { id: "p_b", title: "Newer", updated: 5, snippets: [{ id: "s", kind: "example", source: "x" }, { id: "t", kind: "text", source: "words" }] });
    const out = await list({}, ctx);
    expect(out.sources).toEqual([{ id: "pages", label: "Notebook pages", icon: "book", count: 2 }]);
    expect(out.items).toEqual([
      { id: "p_b", source: "pages", title: "Newer", snippet: "1 example", updatedAt: 5, open: { view: "main", params: { page: "p_b" } } },
      { id: "p_a", source: "pages", title: "Older", snippet: "1 script", updatedAt: 1, open: { view: "main", params: { page: "p_a" } } },
    ]);
    expect(JSON.stringify(out)).not.toContain("secret");
    expect((await list({ query: "new" }, ctx)).items.map((i) => i.id)).toEqual(["p_b"]);
    expect((await list({ limit: 1 }, ctx)).nextCursor).toBe("1");
    expect((await list({ limit: 1, cursor: "1" }, ctx)).items.map((i) => i.id)).toEqual(["p_a"]);
    expect((await list({ source: "memory" }, ctx)).items).toEqual([]);
  });

  it("is declared as Notes finds it", () => {
    expect(manifest.actions.find((a) => a.id === "moldable.kept.list.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect((manifest as { provides?: unknown }).provides).toEqual([{ id: "kept.items", version: "1.0.0", features: ["list"] }]);
    for (const id of [RUN_ACTIONS.notebook.run, RUN_ACTIONS.notebook.stop, RUN_ACTIONS.notebook.runs]) expect(manifest.actions.some((a) => a.id === id), id).toBe(true);
    expect(manifest.actions.find((a) => a.id === RUN_ACTIONS.notebook.run)?.sideEffect).toBe(manifest.actions.find((a) => a.id === "moldable.examples.run.v1")?.sideEffect);
  });
});

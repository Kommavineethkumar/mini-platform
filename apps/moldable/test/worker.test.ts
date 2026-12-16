import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";

/** A fake ctx with an in-memory storage.kv and a two-file workspace. */
function fakeCtx(files: Record<string, string> = { "a.ts": "export const a = 1;" }) {
  const kv = new Map<string, unknown>();
  const ctx = {
    log: () => {}, settings: {}, actor: { kind: "user" }, context: { workspace: "local:test" },
    async cap(c: string, op: string, a: any) {
      if (c === "storage.kv") {
        if (op === "get") return { value: kv.get(a.key) ?? null };
        if (op === "set") { kv.set(a.key, a.value); return {}; }
        if (op === "delete") { kv.delete(a.key); return {}; }
        return { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")) };
      }
      if (c === "host.fs" && op === "list") return { entries: Object.entries(files).map(([name, s]) => ({ name, kind: "file", size: s.length })) };
      if (c === "host.fs" && op === "read") return { content: files[String(a.path).replace("${workspace}/", "")] };
      throw new Error(`unexpected ${c}.${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, kv };
}

describe("moldable.eval.v1", () => {
  it("runs a script and describes the result with its views", async () => {
    const { ctx } = fakeCtx();
    const r = await worker["moldable.eval.v1"]({ source: "print('hi'); [{ n: 'x', q: 1 }, { n: 'y', q: 2 }]" }, ctx);
    expect(r).toMatchObject({ ok: true, type: "Array", value: "Array(2)", printed: ["hi"], views: ["Table", "Items", "Raw", "Meta"] });
    expect(r.view?.title).toBe("Raw");
    expect(r.view?.text).toContain('0: { n, q }\n  n: "x"');
    expect((await worker["moldable.eval.v1"]({ source: "[{ n: 'x', q: 1 }]", view: "Table" }, ctx)).view?.text).toBe("n | q\nx | 1");
  });
  it("reaches the workspace through fs, and returns errors with frames and locals", async () => {
    const { ctx } = fakeCtx();
    expect((await worker["moldable.eval.v1"]({ source: "(await fs.files()).map((f) => f.path)" }, ctx)).value).toBe("Array(1)");
    const bad = await worker["moldable.eval.v1"]({ source: "function f(n) { const k = n + 1; throw new Error('no ' + k); }\nf(1)" }, ctx);
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatchObject({ message: "no 2", line: 1 });
    expect(bad.error!.frames[0]).toMatchObject({ name: "f", locals: { n: "1", k: "2" } });
  });
  it("saves a view defined by the script as a tool, and uses it first next time", async () => {
    const { ctx, kv } = fakeCtx();
    const src = "defineView({ title: 'Count', build: (v) => text('n=' + v.length), when: (v) => Array.isArray(v) })";
    await worker["moldable.eval.v1"]({ source: src }, ctx);
    expect([...kv.keys()].filter((k) => k.startsWith("tool:"))).toEqual(["tool:count"]);
    const r = await worker["moldable.eval.v1"]({ source: "[1, 2, 3]" }, ctx);
    expect(r.view).toEqual({ title: "Count", text: "n=3" });
  });
});

describe("pages", () => {
  const md = "# Orders\n\nSee [[Welcome]].\n\n```moldscript\nconst xs = [1, 2]\n```\n\n```moldscript example\nexample(\"two\", () => assertEq(xs.length, 2))\n```\n";
  it("writes, reads, searches and runs a page", async () => {
    const { ctx } = fakeCtx();
    const w = await worker["moldable.page.write.v1"]({ title: "Orders", markdown: md }, ctx);
    expect(w.created).toBe(true);
    expect((await worker["moldable.page.write.v1"]({ title: "orders", markdown: md }, ctx))).toMatchObject({ id: w.id, created: false });
    expect((await worker["moldable.pages.list.v1"]({}, ctx)).pages.map((p) => p.title)).toEqual(["Orders"]);
    expect((await worker["moldable.page.read.v1"]({ title: "ORDERS" }, ctx)).markdown).toContain("```moldscript example");
    expect((await worker["moldable.search.v1"]({ query: "welcome" }, ctx)).results[0].page).toBe("Orders");
    expect(await worker["moldable.examples.run.v1"]({ page: "Orders" }, ctx)).toMatchObject({ pass: 1, fail: 0 });
    await expect(worker["moldable.examples.run.v1"]({ page: "Nope" }, ctx)).rejects.toThrow(/No page/);
  });
  it("is found by Mini's search: each hit carries the page id the view opens, and the manifest declares the provider", async () => {
    const { ctx } = fakeCtx();
    const w = await worker["moldable.page.write.v1"]({ title: "Orders", markdown: md }, ctx);
    const { results } = await worker["moldable.search.v1"]({ query: "orders" }, ctx);
    expect(results[0]).toEqual({ id: w.id, page: "Orders", excerpt: "Orders" });
    // The id is what the view takes as `{ page }` (main.tsx).
    expect(w.id).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    expect((manifest as { search?: unknown }).search).toEqual({ action: "moldable.search.v1", label: "Notebook pages", fields: { id: "id", title: "page", snippet: "excerpt" }, open: { view: "main", param: "page" } });
    expect(manifest.actions.find((a) => a.id === "moldable.search.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
  it("answers a search with a bounded list, however many pages match", async () => {
    const { ctx } = fakeCtx();
    for (let i = 0; i < 30; i++) await worker["moldable.page.write.v1"]({ title: `Plan ${i}`, markdown: "# x\n" }, ctx);
    expect((await worker["moldable.search.v1"]({ query: "plan" }, ctx)).results).toHaveLength(20);
    expect((await worker["moldable.search.v1"]({ query: "  " }, ctx)).results).toEqual([]);
  });
  it("reports a failing example and a broken script", async () => {
    const { ctx } = fakeCtx();
    await worker["moldable.page.write.v1"]({ title: "Bad", markdown: "```moldscript\nboom(\n```\n\n```moldscript example\nexample(\"x\", () => assert(false, \"nope\"))\n```\n" }, ctx);
    const r = await worker["moldable.examples.run.v1"]({}, ctx);
    expect(r.fail).toBe(2);
    expect(r.results.map((x) => x.error)).toEqual([expect.stringMatching(/SyntaxError/), "AssertionError: nope"]);
  });
});

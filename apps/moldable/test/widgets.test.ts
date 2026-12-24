import { describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { MAX_ROWS, READ_CAP, asPage, describePage, recentPagesWidget } from "../src/widgets";
import { openRequest } from "../src/openPages";
import type { Page } from "../src/core/notebook";

const page = (id: string, title: string, updated: number, kinds: string[] = ["text"]): Page => ({ id, title, updated, snippets: kinds.map((kind, i) => ({ id: `s${i}`, kind: kind as never, source: "x" })) });

/** storage.kv as the host serves it (keys in order; `getPrefix` caps at `limit`). `noGetPrefix`: an older host without it. */
function fakeCtx(initial: Record<string, unknown> = {}, o: { noGetPrefix?: boolean } = {}) {
  const kv = new Map(Object.entries(initial));
  const calls: string[] = [];
  const keys = (prefix = "") => [...kv.keys()].filter((k) => k.startsWith(prefix)).sort();
  const ctx = {
    log: () => {}, settings: {}, actor: { kind: "user" }, context: { workspace: "local:test" },
    async cap(c: string, op: string, a: any) {
      calls.push(`${c}.${op}`);
      if (c !== "storage.kv") throw new Error(`unexpected ${c}.${op}`);
      if (op === "get") return { value: kv.get(a.key) ?? null };
      if (op === "list") return { keys: keys(a.prefix) };
      if (op === "getPrefix" && !o.noGetPrefix) return { entries: keys(a.prefix).slice(0, a.limit ?? 500).map((key) => ({ key, value: kv.get(key) ?? null })) };
      throw new Error(`the widget may not ${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}

describe("Moldable widget manifest", () => {
  it("is valid, none-effect, a subset of the app's capabilities, and its preview draws", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const caps = new Set(manifest.capabilities.map((c) => c.id));
    const actions = new Map(manifest.actions.map((a) => [a.id, a]));
    expect(manifest.widgets.map((w) => w.id)).toEqual(["recent"]);
    for (const w of manifest.widgets) {
      expect(w.refreshSec).toBeGreaterThanOrEqual(30);
      expect(actions.get(w.action)!.sideEffect).toBe("none");
      for (const n of w.needs) expect(caps.has(n)).toBe(true);
      expect(checkWidgetData(w.preview)).toBeNull();
      expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
      expect(w.privacy).toBe("private");
    }
  });
});

describe("Recent pages shaping", () => {
  it("describes a page by its scripts and examples", () => {
    expect(describePage(page("a", "A", 1, ["text", "script", "script", "example"]))).toBe("2 scripts · 1 example");
    expect(describePage(page("a", "A", 1))).toBe("text only");
  });
  it("accepts only usable pages", () => {
    expect(asPage(null)).toBeNull();
    expect(asPage("x")).toBeNull();
    expect(asPage({ id: "p", title: 3 })).toBeNull();
    expect(asPage({ id: "p", title: "T", snippets: [null, 4, { kind: "script" }], updated: "x" })).toEqual({ id: "p", title: "T", snippets: [{ kind: "script" }], updated: 0 });
  });
  it("is empty with the right sentence: no pages, or only untouched samples", () => {
    const none = recentPagesWidget([]);
    expect(none.empty!.text).toMatch(/notebook is empty/);
    const samples = recentPagesWidget([page("a", "Sample", 0)]);
    expect(samples.kind).toBe("empty");
    expect(samples.empty!.text).toMatch(/No pages edited yet/);
    expect(samples.glance.text).toBe("1 page");
    expect([none.footer?.text, samples.footer?.text]).toEqual(["New page", "New page"]);
    expect(checkWidgetData(none)).toBeNull();
    expect(checkWidgetData(samples)).toBeNull();
  });
  it("newest first, one page, many truncated, long and odd titles", () => {
    const one = recentPagesWidget([page("a", "Solo", 5, ["script"])], 1, 10);
    expect(one.items).toHaveLength(1);
    expect(one.items![0]).toMatchObject({ title: "Solo", subtitle: "1 script", time: 5, private: true });
    // A row opens its own page, and there is always a way to start one.
    expect(one.items?.[0]?.open.params).toEqual({ page: "a" });
    expect(one.footer?.text).toBe("New page");
    expect(openRequest(one.footer?.open.params)).toEqual({ page: "p_a", fresh: true });
    expect(one.glance.text).toBe("1 page");
    const pages = Array.from({ length: 9 }, (_, i) => page(`p${i}`, i === 0 ? "t".repeat(300) : i === 1 ? "  " : `<img onerror=x> ${i}`, i + 1));
    const many = recentPagesWidget(pages, 20);
    expect(many.items).toHaveLength(MAX_ROWS);
    expect(many.items![0]!.time).toBe(9);
    expect(many.items!.map((i) => i.time)).toEqual([9, 8, 7, 6, 5]);
    expect([many.value, many.subtitle]).toEqual([20, "pages"]);
    expect(many.glance.text).toBe("20 pages");
    const odd = recentPagesWidget([pages[0]!, pages[1]!], 2);
    expect(odd.items![0]!.title.length).toBeLessThanOrEqual(60);
    expect(odd.items!.some((i) => i.title === "Untitled page")).toBe(true);
    expect(checkWidgetData(many)).toBeNull();
    expect(many.glance.text.length).toBeLessThanOrEqual(24);
  });
});

describe("moldable.widget.recent.v1", () => {
  it("reads the pages the notebook saved and answers valid WidgetData, reading only", async () => {
    const { ctx, calls } = fakeCtx({ "page:p1": page("p1", "Old", 100, ["script"]), "page:p2": page("p2", "New", 200, ["example", "script"]), "page:p3": page("p3", "Sample", 0), "page:bad": "junk", "tool:t": { x: 1 } });
    const w = await worker["moldable.widget.recent.v1"](undefined, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items!.map((i) => i.title)).toEqual(["New", "Old"]);
    expect(w.items![0]!.subtitle).toBe("1 script · 1 example");
    expect(w.glance.text).toBe("4 pages");
    expect(calls).toEqual(["storage.kv.list", "storage.kv.getPrefix"]);
  });
  it("is empty on a fresh install and bounds its reads", async () => {
    expect((await worker["moldable.widget.recent.v1"](undefined, fakeCtx().ctx)).kind).toBe("empty");
    const many: Record<string, unknown> = {};
    for (let i = 0; i < READ_CAP + 30; i++) many[`page:p${i}`] = page(`p${i}`, `P${i}`, i + 1);
    const { ctx, calls } = fakeCtx(many);
    const now = Date.now();
    const spyNow = vi.spyOn(Date, "now").mockReturnValue(now);
    let w: Awaited<ReturnType<(typeof worker)["moldable.widget.recent.v1"]>>;
    try { w = await worker["moldable.widget.recent.v1"](undefined, ctx); } finally { spyNow.mockRestore(); }
    expect(calls).toEqual(["storage.kv.list", "storage.kv.getPrefix"]);
    expect(w.glance.text).toBe(`${READ_CAP + 30} pages`);
    expect(JSON.stringify(w).length).toBeLessThan(50 * 1024);
    // A host without getPrefix: list + one get per page up to READ_CAP, and the same widget.
    // Relative times read the clock, so both renders see the same instant.
    const old = fakeCtx(many, { noGetPrefix: true });
    const spy = vi.spyOn(Date, "now").mockReturnValue(now);
    try { expect(await worker["moldable.widget.recent.v1"](undefined, old.ctx)).toEqual(w); } finally { spy.mockRestore(); }
    expect(old.calls.filter((c) => c === "storage.kv.get")).toHaveLength(READ_CAP);
    console.info(`recent widget, ${READ_CAP + 30} pages: ${calls.length} kv calls; a host without getPrefix ${old.calls.length} (its refusal, list, ${READ_CAP} gets)`);
  });
  it("tolerates a page that fails to read on a host without getPrefix", async () => {
    const { ctx } = fakeCtx({ "page:a": page("a", "A", 5), "page:b": page("b", "B", 6) }, { noGetPrefix: true });
    const cap = ctx.cap.bind(ctx);
    (ctx as { cap: unknown }).cap = async (c: string, op: string, a: { key?: string }) => { if (op === "get" && a.key === "page:b") throw new Error("gone"); return cap(c, op, a); };
    const w = await worker["moldable.widget.recent.v1"](undefined, ctx);
    expect(w.items?.map((i) => i.title)).toEqual(["A"]);
    expect(w.glance.text).toBe("2 pages");
  });
});

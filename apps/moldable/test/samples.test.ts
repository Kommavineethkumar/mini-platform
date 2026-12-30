import { describe, expect, it } from "vitest";
import { pageLinks, backlinks } from "../src/core/notebook";
import { EXAMPLE_TITLE, EXAMPLE_VIEW, FIRST_SCRIPT, SAMPLE_PAGES, TOOL_TEMPLATES } from "../src/core/samples";
import { Session } from "../src/core/session";
import { coachStep } from "../src/ui/Coach";

const run = async (s: Session, src: string, origin?: string) => {
  const o = await s.run(src, { origin });
  if (!o.result.ok) throw new Error(`${o.result.error.message} (line ${o.result.error.line})\n${src}`);
  return o.result.value;
};

describe("first run", () => {
  it("FIRST_SCRIPT is short and ends with eight orders", async () => {
    expect(FIRST_SCRIPT.split("\n").length).toBeLessThanOrEqual(15);
    const orders = (await run(new Session(), FIRST_SCRIPT)) as { id: number; customer: string; status: string; total: number }[];
    expect(orders).toHaveLength(8);
    expect(new Set(orders.map((o) => o.status))).toEqual(new Set(["open", "shipped", "late"]));
    expect(orders.every((o) => o.customer && typeof o.total === "number")).toBe(true);
  });
  it("the tabs that the scripts name are there to press", async () => {
    const s = new Session(), named = /tabs above it \(([^)]+)\)/.exec(FIRST_SCRIPT)?.[1]?.split(", ");
    // A pane shows four tabs and keeps the rest under More.
    expect(s.views.viewsFor(await run(s, FIRST_SCRIPT)).slice(0, 4).map((v) => v.title)).toEqual(expect.arrayContaining(named ?? [""]));
    // Under a snippet there are no tabs: they come with Inspect.
    const hello = SAMPLE_PAGES.flatMap((p) => p.snippets).find((x) => x.id === "s_welcome_2")!.source;
    expect(hello.split("\n")[0]).toMatch(/Inspect.*Raw.*Meta/);
    expect(s.views.viewsFor(await run(s, hello)).slice(0, 5).map((v) => v.title)).toEqual(expect.arrayContaining(["Raw", "Meta"]));
  });
  it("the example view shows the orders as a chart, and one changed word shows them another way", async () => {
    const s = new Session();
    const chart = async (script: string) => {
      const orders = await run(s, script);
      const view = s.views.viewsFor(orders)[0];
      expect(view?.title).toBe(EXAMPLE_TITLE);
      return await view?.build(orders);
    };
    expect(await chart(EXAMPLE_VIEW)).toMatchObject({ kind: "bars", items: [{ label: "open", n: 330 }, { label: "shipped", n: 600 }, { label: "late", n: 140 }] });
    expect(coachStep(s.listTools())).toBe("change");
    expect(await chart(EXAMPLE_VIEW.replace('by = "status"', 'by = "customer"'))).toMatchObject({ kind: "bars", items: [{ label: "Ada", n: 430 }, { label: "Grace", n: 175 }, { label: "Linus", n: 195 }, { label: "Margaret", n: 270 }] });
    expect(s.listTools()).toHaveLength(1);
    expect(coachStep(s.listTools())).toBe("own");
  });
});

describe("templates", () => {
  it("has the seven kinds, each with a hint", () => {
    expect(TOOL_TEMPLATES.map((t) => t.id)).toEqual(["list", "table", "bars", "line", "tree", "graph", "treemap"]);
    expect(TOOL_TEMPLATES.every((t) => t.title && t.hint)).toBe(true);
  });
  const data = {
    list: [{ name: "a" }, { name: "b" }],
    table: [{ name: "a", x: 1 }],
    bars: [{ name: "a", total: 3 }, { name: "b", total: 5 }],
    line: [{ date: "2026-01-01", total: 3 }, { date: "2026-01-02", total: 5 }, { date: "2026-01-03", total: 4 }],
    tree: { name: "root", children: [{ name: "kid", children: [] }] },
    graph: (() => { const a = { name: "a", links: [] as unknown[] }; const b = { name: "b", links: [a] }; a.links.push(b); return [a, b]; })(),
    treemap: [{ name: "a", size: 3 }, { name: "b", size: 9 }],
  } as const;
  for (const t of TOOL_TEMPLATES) {
    it(`${t.id} runs and builds a ${t.id} view`, async () => {
      const s = new Session();
      await run(s, t.source);
      const [tool] = s.listTools();
      expect(tool.enabled).toBe(true);
      const sample = data[t.id as keyof typeof data];
      const def = s.views.viewsFor(sample).find((d) => d.id === `tool:${tool.id}`);
      expect(def, "the template fits its sample").toBeDefined();
      const spec = await def!.build(sample);
      expect(spec.kind).toBe(t.id);
      // and survives being saved and restored, which is how tools persist
      const b = new Session();
      await b.loadTools(s.listTools());
      expect(b.listTools()[0].enabled).toBe(true);
    });
  }
});

describe("sample pages", () => {
  const snippets = SAMPLE_PAGES.flatMap((p) => p.snippets);
  it("have stable ids, link each other and teach with scripts and examples", () => {
    expect(SAMPLE_PAGES.map((p) => p.title)).toEqual(["Welcome", "Orders", "Writing a view"]);
    expect(new Set(snippets.map((s) => s.id)).size).toBe(snippets.length);
    expect(SAMPLE_PAGES.every((p) => p.updated === 0)).toBe(true);
    for (const p of SAMPLE_PAGES) {
      expect(pageLinks(p).every((l) => SAMPLE_PAGES.some((q) => q.title === l)), p.title).toBe(true);
      expect(backlinks(SAMPLE_PAGES, p.title).length, p.title).toBeGreaterThan(0);
    }
    expect(snippets.filter((s) => s.kind === "script").length).toBeGreaterThanOrEqual(3);
    expect(snippets.filter((s) => s.kind === "example").length).toBeGreaterThanOrEqual(2);
    expect(snippets.some((s) => s.kind === "example" && /after:/.test(s.source))).toBe(true);
  });
  it("run in order in one session and every example passes", async () => {
    const s = new Session();
    for (const p of SAMPLE_PAGES) for (const sn of p.snippets) if (sn.kind !== "text") await run(s, sn.source, p.id);
    expect(s.examples.list().map((e) => e.name).sort()).toEqual(["late orders", "orders have totals", "revenue by customer"]);
    expect(await s.examples.runAll()).toEqual({ pass: 3, fail: 0 });
    expect(s.listTools().map((t) => t.title)).toEqual(["Revenue by customer"]);
  });
  it("re-running a page replaces its examples instead of duplicating them", async () => {
    const s = new Session();
    const orders = SAMPLE_PAGES[1];
    for (let i = 0; i < 2; i++) for (const sn of orders.snippets) if (sn.kind !== "text") await run(s, sn.source, orders.id);
    expect(s.examples.list()).toHaveLength(2);
  });
});

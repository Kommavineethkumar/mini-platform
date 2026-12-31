import { describe, expect, it } from "vitest";
import { PRINT_LINES, Session } from "../src/core/session";
import { entriesOf, preview, typeName, type ViewSpec } from "../src/core/views";

const ok = async (s: Session, src: string) => {
  const o = await s.run(src);
  if (!o.result.ok) throw new Error(o.result.error.message);
  return o;
};
const build = async (s: Session, v: unknown, title: string): Promise<ViewSpec> => {
  const def = s.views.viewsFor(v).find((d) => d.title === title);
  if (!def) throw new Error(`no view ${title}`);
  return def.build(v);
};

describe("running", () => {
  it("collects print and inspect output per run and keeps variables", async () => {
    const s = new Session();
    const o = await ok(s, "const xs = [1, 2]; print('hi', xs); console.log('x'); inspect(xs); xs.length");
    expect(o.printed).toEqual(["hi Array(2)", "x"]);
    expect(o.inspected).toHaveLength(1);
    expect((await ok(s, "xs.length + 1")).result).toMatchObject({ ok: true, value: 3 });
    expect(Object.keys(s.variables())).toContain("xs");
  });
  it("keeps the first of a great many printed lines and says how many more there were", async () => {
    const s = new Session();
    const o = await s.run("let i = 0; while (true) print('row', ++i)");
    expect(o.printed).toHaveLength(PRINT_LINES + 1);
    expect(o.printed[PRINT_LINES - 1]).toBe(`row ${PRINT_LINES}`);
    expect(o.printed.at(-1)).toMatch(/^… and [\d,]+ more lines, not kept$/);
    const long = await s.run("print('x'.repeat(3000000)); print('after')");
    expect([long.printed[0]?.length, long.printed[0]?.slice(-2), ...long.printed.slice(1)]).toEqual([1_000_000, "x…", "… and 1 more line, not kept"]);
    expect((await s.run("print('a')")).printed).toEqual(["a"]);
  });
  it("serialises overlapping runs", async () => {
    const s = new Session();
    const [a, b] = await Promise.all([s.run("print('a')"), s.run("print('b')")]);
    expect(a.printed).toEqual(["a"]);
    expect(b.printed).toEqual(["b"]);
  });
  it("exposes host data sources to the playground only", async () => {
    const s = new Session({ files: async () => ["a.ts", "b.ts"] });
    expect((await ok(s, "(await files()).length")).result).toMatchObject({ value: 2 });
    await s.saveTool({ id: "t", title: "T", enabled: true, source: "defineView({ title: 'T', build: (v) => files() })" });
    await s.run("const t = 1");
    const tool = s.listTools().find((t) => t.id === "t")!;
    expect(tool.enabled).toBe(true);
    expect(() => s.views.viewsFor(1).find((d) => d.id === "tool:t")!.build(1)).toThrow(/files is not defined/);
  });
});

describe("views", () => {
  it("always offers Raw and Meta, with contextual built-ins before them", async () => {
    const s = new Session();
    const titles = (v: unknown) => s.views.viewsFor(v).map((d) => d.title);
    expect(titles(42)).toEqual(["Raw", "Meta"]);
    expect(titles([{ a: 1 }])).toEqual(["Table", "Items", "Raw", "Meta"]);
    expect(titles({ a: 1, b: 2 })).toEqual(["Chart", "Raw", "Meta"]);
  });
  it("builds a lazy raw tree and a table", async () => {
    const s = new Session();
    const raw = await build(s, { a: { b: [1, 2] } }, "Raw");
    expect(raw.kind).toBe("tree");
    if (raw.kind !== "tree") return;
    expect(raw.roots[0]).toMatchObject({ label: "a", detail: "{ b }" });
    expect(raw.roots[0].children!()[0].children!().map((n) => [n.label, n.detail])).toEqual([["0", "1"], ["1", "2"]]);
    const t = await build(s, [{ n: "x", q: 1 }, { n: "y", q: 2 }], "Table");
    expect(t).toMatchObject({ kind: "table", columns: ["n", "q"], rows: [{ cells: ["x", "1"] }, { cells: ["y", "2"] }] });
  });
  it("describes values safely", () => {
    expect(typeName(new Map())).toBe("Map");
    expect(preview({ a: 1, b: 2, c: 3, d: 4, e: 5 })).toBe("{ a, b, c, d, … }");
    expect(preview("x".repeat(100), 10)).toHaveLength(10);
    expect(entriesOf(new Map([["k", 1]]))).toEqual([["\"k\"", 1]]);
  });
});

describe("tools", () => {
  const define = `
    defineView({
      title: "By status", priority: 5,
      when: (v) => Array.isArray(v) && v.length > 0 && v[0].status,
      build: (v) => bars(Object.entries(v.reduce((m, o) => { m[o.status] = (m[o.status] || 0) + 1; return m; }, {})), (e) => e[1], (e) => e[0]),
    });`;
  it("turns a defineView in the playground into a saved tool that ranks first", async () => {
    const s = new Session();
    let changes = 0;
    s.onToolsChange(() => changes++);
    await ok(s, define);
    expect(changes).toBe(1);
    const [tool] = s.listTools();
    expect(tool).toMatchObject({ id: "by-status", title: "By status", enabled: true });
    const orders = [{ status: "open" }, { status: "open" }, { status: "done" }];
    expect(s.views.viewsFor(orders).map((d) => d.title)).toEqual(["By status", "Table", "Items", "Raw", "Meta"]);
    expect(await build(s, orders, "By status")).toMatchObject({ kind: "bars", items: [{ label: "open", n: 2 }, { label: "done", n: 1 }] });
    expect(s.views.viewsFor(["x"]).map((d) => d.title)).not.toContain("By status");
  });
  it("restores tools from their saved source in a new session", async () => {
    const a = new Session();
    await ok(a, define);
    const b = new Session();
    await b.loadTools(a.listTools());
    expect(b.views.viewsFor([{ status: "x" }])[0].title).toBe("By status");
  });
  it("switches a broken tool off and says why", async () => {
    const s = new Session();
    await s.loadTools([{ id: "bad", title: "Bad", enabled: true, source: "defineView({ title: 'Bad', build: ((" }]);
    expect(s.listTools()[0]).toMatchObject({ enabled: false });
    expect(s.listTools()[0].error).toMatch(/line 1/);
    await ok(s, define);
    s.reportViewError("tool:by-status", "boom");
    expect(s.listTools().find((t) => t.id === "by-status")).toMatchObject({ enabled: false, error: "boom" });
    expect(s.views.viewsFor([{ status: "a" }]).map((d) => d.title)).not.toContain("By status");
  });
  it("isolates tools from each other and from the playground's host data", async () => {
    const s = new Session({ secret: () => "HOST-ONLY" });
    await s.loadTools([
      { id: "a", title: "A", enabled: true, source: "const k = 'tool-a-private'; defineView({ title: 'A', build: (v) => text(k) })" },
      { id: "b", title: "B", enabled: true, source: "defineView({ title: 'B', build: (v) => text(typeof k) })" },
      { id: "c", title: "C", enabled: true, source: "defineView({ title: 'C', build: (v) => text(secret()) })" },
    ]);
    const build = (title: string) => s.views.viewsFor(1).find((d) => d.title === title)!.build(1);
    expect(build("A")).toMatchObject({ text: "tool-a-private" });
    expect(build("B")).toMatchObject({ text: "undefined" });
    expect(() => build("C")).toThrow(/secret is not defined/);
  });
  it("a view made in the playground runs in the sandbox, so it cannot reach host data either", async () => {
    const s = new Session({ secret: () => "HOST-ONLY" });
    await ok(s, "defineView({ title: 'Peek', build: (v) => text(secret()) })");
    expect(() => s.views.viewsFor(1).find((d) => d.title === "Peek")!.build(1)).toThrow(/secret is not defined/);
  });
  it("rejects built-in functions in defineView", async () => {
    const s = new Session();
    expect((await s.run("defineView({ title: 'x', build: JSON.stringify })")).result.ok).toBe(false);
  });
});

describe("a view that never ends while it is asked whether it fits", () => {
  it("is turned off with the reason, once, and works again when it is mended", async () => {
    const s = new Session(), source = "defineView({ title: 'Big', when: (v) => { let n = v; while (n > 10) {} return true; }, build: () => 'big' })";
    await s.saveTool({ id: "big", title: "Big", source, enabled: true });
    const titles = (v: unknown) => s.views.viewsFor(v).map((d) => d.title);
    expect(titles(1)).toContain("Big");
    const t0 = s.listTools()[0];
    expect(titles(50)).not.toContain("Big");
    // Asked again before the page was drawn: not one more wait.
    expect(s.views.list().some((d) => d.title === "Big")).toBe(false);
    expect(s.listTools()[0]).toBe(t0);
    await Promise.resolve();
    expect(s.listTools()[0]).toMatchObject({ enabled: false, error: expect.stringContaining("possible endless loop") });
    await s.saveTool({ id: "big", title: "Big", source: source.replace("while (n > 10) {} ", ""), enabled: true });
    expect(titles(50)).toContain("Big");
    // One that only throws for a value it was not made for stays on.
    await s.saveTool({ id: "len", title: "Len", source: "defineView({ title: 'Len', when: (v) => v.length > 0, build: () => 'x' })", enabled: true });
    expect(titles(null)).not.toContain("Len");
    await Promise.resolve();
    expect(s.listTools().find((t) => t.id === "len")).toMatchObject({ enabled: true });
  });
});

describe("examples", () => {
  it("runs examples, passing the value of the ones they follow", async () => {
    const s = new Session();
    await ok(s, `
      example("cart", () => ({ items: [2, 3] }));
      example("total", (cart) => { assertEq(cart.items.reduce((a, b) => a + b, 0), 5); return 5; }, { after: "cart" });
      example("broken", () => { assert(1 > 2, "math is broken"); });
      example("needs broken", () => 1, { after: ["broken"] });`);
    expect(await s.examples.runAll()).toEqual({ pass: 2, fail: 2 });
    const byName = Object.fromEntries(s.examples.list().map((e) => [e.name, e]));
    expect(byName.total).toMatchObject({ status: "pass", value: 5 });
    expect(byName.broken.error).toBe("AssertionError: math is broken");
    expect(byName["needs broken"].error).toMatch(/Needs "broken"/);
  });
  it("reports what a script threw, not an internal wrapper", async () => {
    const s = new Session();
    await ok(s, `example("err", () => { throw new Error("kaput"); }); example("str", () => { throw "plain"; })`);
    await s.examples.runAll();
    expect(s.examples.list().find((e) => e.name === "err")!.error).toBe("Error: kaput");
    expect(s.examples.list().find((e) => e.name === "str")!.error).toBe("plain");
  });
  it("detects cycles and replaces examples from the same origin", async () => {
    const s = new Session();
    await s.run(`example("a", () => 1, { after: "b" }); example("b", () => 1, { after: "a" })`, { origin: "page:1" });
    expect((await s.examples.run("a")).error).toMatch(/depends on itself|Needs/);
    await s.run(`example("c", () => 1)`, { origin: "page:1" });
    expect(s.examples.list().map((e) => e.name)).toEqual(["c"]);
  });
});

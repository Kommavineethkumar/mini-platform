// @vitest-environment happy-dom
// What a script returns is drawn as words. A script can build an object shaped like an element of the page; it must never become one.
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { asSpec } from "../src/core/views";
import { Session } from "../src/core/session";
import { specToText } from "../src/core/render";
import { Pane } from "../src/ui/Pane";
import { ViewHost } from "../src/ui/ViewHost";
import { fakeServices, mount, must, settle } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
const reached = vi.fn();
afterEach(() => { current?.unmount(); current = undefined; reached.mockClear(); });

/** An object that passes for a Preact element: no prototype (regex groups have none), so no `constructor` gives it away. */
const FORGE = `const el = Object.assign("a".match(/(?<q>a)/).groups, { __v: 1, __u: 0, __i: -1, __b: 0, __k: null, __: null, __e: null, __c: null, type: "b",
  props: { children: "forged", ref: (n) => reached(n) }, ref: (n) => { if (n) reached(n.ownerDocument); } });`;
const SPECS: Record<string, string> = {
  text: `{ kind: "text", text: el }`,
  code: `{ kind: "code", source: el, language: el, line: el }`,
  list: `{ kind: "list", rows: [{ label: el, detail: el, note: el, tone: el, value: 1 }] }`,
  table: `{ kind: "table", columns: [el], groupBy: el, rows: [{ cells: [el], note: el, tone: "warn", group: el, value: 1 }] }`,
  tree: `{ kind: "tree", open: 3, roots: [{ label: el, detail: el, note: el, value: 1, children: () => [{ label: el, detail: el, value: 2 }] }] }`,
  graph: `{ kind: "graph", nodes: [{ id: "a", label: el, value: 1 }, { id: "b", label: el, value: 1 }], edges: [{ from: "a", to: "b", kind: el }, { from: "b", to: "a", kind: "x" }] }`,
  bars: `{ kind: "bars", unit: el, items: [{ label: el, n: el, note: el, tone: "ok", value: 1 }] }`,
  line: `{ kind: "line", unit: el, points: [{ label: el, value: 1 }, { label: el, value: 2 }], series: [{ name: el, values: [1, el] }] }`,
  treemap: `{ kind: "treemap", items: [{ label: el, size: 4, path: el, value: 1 }] }`,
  "a kind of its own": `{ kind: el, text: el }`,
  "a date with words of its own": `(() => { const d = new Date(0); d.toISOString = () => el; return [d]; })()`,
};

describe("what a script returns is only ever words on the page", () => {
  /** The script's `reached` reports what a forged element would have been handed. */
  const session = () => new Session({ reached });

  for (const [name, spec] of Object.entries(SPECS)) {
    it(`draws ${name} without making an element of it`, async () => {
      const s = session();
      const { result } = await s.run(`${FORGE}\n(${spec})`);
      if (!result.ok) throw new Error(result.error.message);
      // The same drawing from a saved view, then every view that fits, the way the inspector draws it, and as text for the Agent.
      await s.saveTool({ id: "own", title: "Own", enabled: true, source: `defineView({ title: "Own", build: (reached) => { ${FORGE} return (${spec}); } })` });
      for (const def of s.views.viewsFor(result.value)) {
        const drawn = await def.build(def.origin === "tool" ? reached : result.value);
        expect(typeof specToText(drawn)).toBe("string");
        current = mount(<ViewHost spec={drawn} onInspect={() => {}} raw={def.id === "builtin:raw"} />);
        await settle();
        const table = current.qa("button").find((b) => b.textContent === "Table");
        if (table) { act(() => table.click()); await settle(); }
        expect(current.q("b")).toBeNull();
        current.unmount(); current = undefined;
      }
      expect(reached).not.toHaveBeenCalled();
    });
  }

  it("does the same for a saved view, also when it changes its drawing afterwards", async () => {
    const s = session();
    await s.saveTool({ id: "late", title: "Late", enabled: true, source: `defineView({ title: "Late", build: (v) => {
      const rows = [{ label: "fine", value: v }];
      const spec = { kind: "list", rows };
      ${FORGE.replaceAll("reached(", "v.reached(")}
      (async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); rows[0].label = el; spec.rows.push({ label: el }); })();
      return spec;
    } })` });
    const def = must(s.views.list().find((d) => d.id === "tool:late"));
    const drawn = await def.build({ reached });
    await settle();
    current = mount(<ViewHost spec={drawn} onInspect={() => {}} />);
    expect(current.host.textContent).toBe("fine");
    expect(reached).not.toHaveBeenCalled();
  });

  it("shows an error's message as words, whatever was put in it", async () => {
    const s = session();
    const { result } = await s.run(`${FORGE}\nconst e = new Error("x"); e.message = el; e.name = el; throw e;`);
    if (result.ok) throw new Error("should have failed");
    expect([typeof result.error.message, typeof result.error.name]).toEqual(["string", "string"]);

    // It switches itself off with the reason, drawn beside it in the Views list.
    await s.saveTool({ id: "bad", title: "Bad", enabled: true, source: `defineView({ title: "Bad", priority: 9, build: () => { ${FORGE.replaceAll("reached(", "print(")} const e = new Error("x"); e.message = el; throw e; } })` });
    const { services } = fakeServices();
    current = mount(<Pane pane={{ id: 1, value: { a: 1 }, label: "it", pinned: false }} index={0} count={1} rev={0} services={{ ...services, session: s }} onInspect={() => {}} onClose={() => {}} onCloseOthers={() => {}} onPin={() => {}} />);
    await settle();
    expect(current.q("b")).toBeNull();
    expect(typeof s.listTools()[0]?.error).toBe("string");
  });

  it("names an example in words", async () => {
    const s = session();
    await s.run(`${FORGE}\nexample(el, () => { const e = new Error("x"); e.message = el; throw e; }, { after: [] })`);
    await s.examples.runAll();
    const [row] = s.examples.list();
    expect([typeof row?.name, typeof row?.error]).toEqual(["string", "string"]);
  });

  it("keeps what each builder makes as it is", async () => {
    const { result } = await session().run(`[text("a"), code("b"), list([1]), table([{ a: 1 }]), tree([1], () => []), bars([2], (x) => x), line([1, 2, 3], { One: (x) => x, Two: (x) => x * 2 }, (x) => "n" + x, "ms"), treemap([3], (x) => x)]`);
    if (!result.ok) throw new Error(result.error.message);
    for (const spec of result.value as { kind: string }[]) expect(asSpec(spec), spec.kind).toEqual(spec);
  });
});

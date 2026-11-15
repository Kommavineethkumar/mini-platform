// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { bars, code, graph, list, table, tree, treemap } from "../src/core/views";
import { LIMIT as PAGE } from "../src/ui/lists";
import { toTable } from "../src/ui/ChartViews";
import { ViewHost } from "../src/ui/ViewHost";
import { click, key, mount } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());
const show = (spec: Parameters<typeof ViewHost>[0]["spec"], onInspect = vi.fn()) => { current = mount(<ViewHost spec={spec} onInspect={onInspect} />); return onInspect; };

describe("list", () => {
  it("shows 200 rows, then more on request, and activating a row inspects its value", () => {
    const items = Array.from({ length: PAGE + 50 }, (_, i) => ({ i }));
    const onInspect = show(list(items, (x: { i: number }) => `item ${x.i}`));
    expect(current!.qa('[role="option"]')).toHaveLength(PAGE);
    click(current!.byText("button", "Show more"));
    expect(current!.qa('[role="option"]')).toHaveLength(PAGE + 50);
    expect(current!.byText("button", "Show more")).toBeUndefined();
    click(current!.qa('[role="option"]')[3]);
    expect(onInspect).toHaveBeenCalledWith(items[3], "item 3");
  });

  it("is one tab stop; arrows move focus; Enter inspects", () => {
    const onInspect = show(list(["a", "b", "c"]));
    const options = current!.qa('[role="option"]');
    expect(options.map((o) => o.tabIndex)).toEqual([0, -1, -1]);
    options[0]!.focus();
    key(options[0]!, "ArrowDown");
    expect(document.activeElement).toBe(options[1]);
    key(options[1]!, "End");
    expect(document.activeElement).toBe(options[2]);
    key(options[2]!, "Enter");
    expect(onInspect).toHaveBeenCalledWith("c", "c");
  });
});

describe("table", () => {
  it("sorts from a header button and says so with aria-sort", () => {
    show(table([{ n: "b" }, { n: "a" }, { n: "c" }]));
    const cells = () => current!.qa("tbody tr").map((r) => r.textContent);
    expect(cells()).toEqual(["b", "a", "c"]);
    click(current!.q("th button")!);
    expect(cells()).toEqual(["a", "b", "c"]);
    expect(current!.q("th")!.getAttribute("aria-sort")).toBe("ascending");
    click(current!.q("th button")!);
    expect(cells()).toEqual(["c", "b", "a"]);
  });
});

describe("tree", () => {
  it("expands with the keyboard and builds children only when opened", () => {
    const children = vi.fn(() => [{ label: "leaf", value: 2 }]);
    const onInspect = show({ kind: "tree", roots: [{ label: "root", value: 1, children }] });
    const item = () => current!.q('[role="treeitem"]')!;
    expect(item().getAttribute("aria-expanded")).toBe("false");
    expect(children).not.toHaveBeenCalled();
    key(item(), "ArrowRight");
    expect(children).toHaveBeenCalledOnce();
    expect(current!.qa('[role="treeitem"]').map((e) => e.getAttribute("aria-level"))).toEqual(["1", "2"]);
    key(current!.qa('[role="treeitem"]')[1]!, "Enter");
    expect(onInspect).toHaveBeenCalledWith(2, "leaf");
    key(item(), "ArrowLeft");
    expect(current!.qa('[role="treeitem"]')).toHaveLength(1);
  });

  it("builds tree views from the core helper too", () => {
    show(tree([{ n: 1 }], () => undefined, (x: { n: number }) => `n=${x.n}`));
    expect(current!.q('[role="treeitem"]')!.textContent).toContain("n=1");
  });
});

describe("code", () => {
  it("marks the given line", () => {
    show(code("a\nb\nc", "text", 2));
    const lines = current!.qa(".mo-line");
    expect(lines.map((l) => l.hasAttribute("aria-current"))).toEqual([false, true, false]);
  });
});

describe("bars, treemap and graph", () => {
  it("bars: a labelled image, and a Table with the same data that can be inspected", () => {
    const rows = [{ k: "open", n: 3 }, { k: "late", n: 1 }];
    const onInspect = show(bars(rows, (r: { n: number }) => r.n, (r: { k: string }) => r.k, "orders"));
    expect(current!.q('svg[role="img"]')!.getAttribute("aria-label")).toContain("largest open at 3 orders");
    click(current!.byText('[role="tab"]', "Table"));
    expect(current!.q('svg[role="img"]')).toBeNull();
    expect(current!.qa("tbody tr").map((r) => r.textContent)).toEqual(["open3 orders", "late1 orders"]);
    click(current!.qa("tbody tr")[1]);
    expect(onInspect).toHaveBeenCalledWith(rows[1], "late");
    click(current!.byText('[role="tab"]', "Chart"));
    expect(current!.q('svg[role="img"]')).not.toBeNull();
  });

  it("treemap: path and size columns", () => {
    const spec = treemap([{ p: "src/a", s: 30 }, { p: "src/b", s: 10 }], (x: { s: number }) => x.s, (x: { p: string }) => x.p);
    show(spec);
    expect(current!.q("svg")!.getAttribute("aria-label")).toContain("2 items");
    expect(toTable(spec as Parameters<typeof toTable>[0]).columns).toEqual(["Path", "Size"]);
  });

  it("graph: draws labelled nodes, lists edges as from/to/kind, and says when it caps the nodes", () => {
    const small = graph(["a", "b"], [["a", "b"]]);
    show(small);
    expect(current!.qa("svg text").map((t) => t.textContent)).toEqual(["a", "b"]);
    click(current!.byText('[role="tab"]', "Table"));
    expect(current!.qa("thead th").map((t) => t.textContent)).toEqual(["From", "To", "Kind"]);
    expect(current!.qa("tbody tr")[0]!.textContent).toBe("ab");
    current!.unmount();

    const many = Array.from({ length: 320 }, (_, i) => i);
    show(graph(many, (n: number) => [n + 1]));
    expect(current!.qa("svg text")).toHaveLength(300);
    expect(current!.host.textContent).toContain("Showing the first 300 of 320 nodes");
  });
});

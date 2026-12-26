// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bars, code, graph, list, table, tree, treemap } from "../src/core/views";
import { LIMIT as PAGE } from "../src/ui/lists";
import { toTable } from "../src/ui/ChartViews";
import { ViewHost } from "../src/ui/ViewHost";
import { click, key, mount } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());
/** The mounted view, or a failed test. */
const ui = () => {
  if (!current) throw new Error("nothing mounted");
  return current;
};
const opt = (el: HTMLElement | undefined): HTMLElement => {
  if (!el) throw new Error("missing option");
  return el;
};
const need = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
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
    options[0].focus();
    key(options[0], "ArrowDown");
    expect(document.activeElement).toBe(options[1]);
    key(options[1], "End");
    expect(document.activeElement).toBe(options[2]);
    key(options[2], "Enter");
    expect(onInspect).toHaveBeenCalledWith("c", "c");
  });
});

describe("table", () => {
  it("sums up the column of numbers it is sorted by, for the rows found", () => {
    show(table(["Oslo", "Rome", "Bonn", "Oslo", "Rome", "Bonn", "Oslo", "Rome"].map((city, i) => ({ city, sold: i + 1 }))));
    const foot = () => ui().q(".mo-foot")?.textContent;
    const head = (name: string) => click(ui().qa("th button").find((b) => b.textContent === name));
    expect(foot()).toBeUndefined();
    head("city");
    expect(foot()).toBeUndefined();
    head("sold");
    expect(foot()).toBe("sold: sum 36 · average 4.5 · smallest 1 · largest 8");
    act(() => { const i = ui().q('input[placeholder="Search rows"]') as HTMLInputElement; i.value = "oslo"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(foot()).toBe("sold: sum 12 · average 4 · smallest 1 · largest 7");
    head("sold"); head("sold"); // largest first, then not sorted
    expect(foot()).toBeUndefined();
  });

  it("finds rows by words once it is long, in any column, and keeps the sort", () => {
    const people = [["Ana", "Oslo"], ["Bo", "Rome"], ["Cy", "Oslo"], ["Di", "Bonn"], ["Ed", "Rome"], ["Flo", "Oslo"], ["Gus", "Bonn"], ["Hal", "Rome"]].map(([name, city]) => ({ name, city }));
    show(table(people.slice(0, 7)));
    expect(ui().q('input[placeholder="Search rows"]')).toBeNull();
    current!.unmount();
    show(table(people));
    const said = () => ui().q('[role="status"]')!.textContent;
    expect(said()).toBe("8 rows");
    const find = (v: string) => act(() => { const i = ui().q('input[placeholder="Search rows"]') as HTMLInputElement; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
    find("oslo a");
    expect(ui().qa("tbody tr").map((r) => r.textContent)).toEqual(["AnaOslo"]);
    expect(said()).toBe("1 of 8 rows");
    find("zz");
    expect(said()).toBe("No matches");
  });

  it("keeps the column names in sight in a pane: with the pane when the table fits, in a box of its own when it is wider", () => {
    let wide = 300;
    let again = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(told: () => void) { again = told; } observe() {} disconnect() {} });
    const sizes = [vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => wide), vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400), vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700)];
    try {
      const spec = table(Array.from({ length: 1234 }, (_, n) => ({ n, half: n / 2 })));
      current = mount(<div class="mo-pane"><ViewHost spec={spec} onInspect={() => {}} /></div>);
      const box = need(ui().q(".mo-scroll"));
      expect([box.dataset.table, box.style.getPropertyValue("--mo-sees")]).toEqual(["fits", "700px"]);
      wide = 900; again();
      expect(box.dataset.table).toBe("wide");
      // A sort from the names, far down, shows its first row.
      box.scrollTop = 500;
      click(ui().byText("th button", "half"));
      expect(box.scrollTop).toBe(0);
      // The next rows come at the end of what scrolls, and a long count can be read.
      expect(box.textContent).toContain("Show more");
      expect(ui().q('[role="status"]')?.textContent).toBe("1,234 rows");
      current.unmount();
      // On a notebook page there is no pane to stay in.
      current = mount(<ViewHost spec={spec} onInspect={() => {}} />);
      expect(need(ui().q(".mo-scroll")).dataset.table).toBeUndefined();
    } finally { for (const s of sizes) s.mockRestore(); vi.unstubAllGlobals(); }
  });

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

describe("grouped table", () => {
  it("draws a header with a count over each group, sorts within groups from a header button, and keeps one tab stop", () => {
    const spec = {
      kind: "table" as const, columns: ["name", "n"], groupBy: "team", groups: [{ key: "a", size: 2 }, { key: "", size: 1 }],
      rows: [
        { cells: ["x", "2"], value: 1, group: "a" }, { cells: ["y", "1"], value: 2, group: "a", tone: "warn" as const, note: "Low" },
        { cells: ["z", "0"], value: 3, group: "" },
      ],
    };
    const onInspect = show(spec);
    expect(ui().qa('th[scope="rowgroup"]').map((th) => th.textContent)).toEqual(["team: a2 rows", "team: (empty)1 row"]);
    const names = () => ui().qa("tbody tr.mo-item").map((r) => r.querySelector("td")?.textContent);
    expect(names()).toEqual(["x", "Lowy", "z"]);
    click(ui().qa("th button")[1]);
    expect(names()).toEqual(["Lowy", "x", "z"]);
    expect(ui().qa("tbody tr.mo-item").map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    click(ui().qa("tbody tr.mo-item")[2]);
    expect(onInspect).toHaveBeenCalledWith(3, "z");
  });
});

describe("marks and open depth", () => {
  it("shows a marked list item's word with its colour", () => {
    show({ kind: "list", rows: [{ label: "a", value: 1 }, { label: "b", value: 2, tone: "danger", note: "Late" }] });
    const options = ui().qa('[role="option"]');
    expect(opt(options[1]).className).toContain("mo-tone-danger");
    expect(opt(options[1]).textContent).toBe("Lateb");
  });

  it("opens a tree to its depth when shown, and opens again when the depth changes", () => {
    const t = (open: number) => ({ kind: "tree" as const, open, roots: [{ label: "r", value: 0, children: () => [{ label: "c", value: 1, note: "Here", tone: "ok" as const, children: () => [{ label: "g", value: 2 }] }] }] });
    const onInspect = vi.fn();
    show(t(2), onInspect);
    expect(ui().qa('[role="treeitem"]').map((i) => i.textContent)).toEqual(["r", "Herec", "g"]);
    const host = ui().host;
    act(() => { render(<ViewHost spec={t(1)} onInspect={onInspect} />, host); });
    expect(ui().qa('[role="treeitem"]').map((i) => i.textContent)).toEqual(["r", "Herec"]);
    act(() => { render(<ViewHost spec={t(0)} onInspect={onInspect} />, host); });
    expect(ui().qa('[role="treeitem"]').map((i) => i.textContent)).toEqual(["r"]);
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
    key(current!.qa('[role="treeitem"]')[1], "Enter");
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
    click(current!.byText('[role="radio"]', "Table"));
    expect(current!.q('svg[role="img"]')).toBeNull();
    expect(current!.qa("tbody tr").map((r) => r.textContent)).toEqual(["open3 orders", "late1 orders"]);
    click(current!.qa("tbody tr")[1]);
    expect(onInspect).toHaveBeenCalledWith(rows[1], "late");
    click(current!.byText('[role="radio"]', "Chart"));
    expect(current!.q('svg[role="img"]')).not.toBeNull();
  });

  it("bars: sums read as a person writes them, and a long one has its room", () => {
    show(bars([{ k: "Oslo", n: 120.1 + 80.2 + 45.3 }, { k: "Rome", n: 1234567.5 }], (r: { n: number }) => r.n, (r: { k: string }) => r.k, "kroner"));
    const svg = current!.q('svg[role="img"]')!, words = [...svg.querySelectorAll(".mo-num")];
    expect(words.map((t) => t.textContent)).toEqual(["245.6 kroner", "1,234,567.5 kroner"]);
    expect(svg.getAttribute("aria-label")).toContain("largest Rome at 1,234,567.5 kroner");
    const longest = words[1], width = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
    expect(Number(longest.getAttribute("x")) + longest.textContent.length * 7).toBeLessThanOrEqual(width);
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
    click(current!.byText('[role="radio"]', "Table"));
    expect(current!.qa("thead th").map((t) => t.textContent)).toEqual(["From", "To", "Kind"]);
    expect(current!.qa("tbody tr")[0].textContent).toBe("ab");
    current!.unmount();

    const many = Array.from({ length: 320 }, (_, i) => i);
    show(graph(many, (n: number) => [n + 1]));
    expect(current!.qa("svg text")).toHaveLength(300);
    expect(current!.host.textContent).toContain("Showing the first 300 of 320 nodes");
  });
});

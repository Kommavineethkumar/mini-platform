// @vitest-environment happy-dom
// The table, number tiles, meter, tag field and waiting rows in a real DOM: what each says, its keys, and its other states.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DataColumn, DataTable, type DataTableProps, sortedRows } from "./dataTable";
import { Meter } from "./meter";
import { sparkLine, StatTiles } from "./statTiles";
import { TagField, type TagFieldProps, withTags } from "./tagField";
import { WaitingRows } from "./waitingRows";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });
const mount = (node: preact.ComponentChild) => act(() => { render(node, root); });
const $ = <E extends Element = HTMLElement>(s: string) => root.querySelector<E>(s)!;
const $$ = (s: string) => [...root.querySelectorAll<HTMLElement>(s)];
const click = (el: Element, init: MouseEventInit = {}) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
const key = (k: string, el: Element) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(e); }); return e; };

interface Row { id: string; name: string; sum?: number }
const ROWS: Row[] = [{ id: "a", name: "Item 10", sum: 5 }, { id: "b", name: "item 9" }, { id: "c", name: "Item 2", sum: 40 }, { id: "d", name: "Zoo", sum: 5 }];
const COLS: DataColumn<Row>[] = [{ key: "name", title: "Name", value: (r) => r.name }, { key: "sum", title: "Amount", align: "right", value: (r) => r.sum }, { key: "act", title: "Actions", hideTitle: true, render: () => <button type="button">Open</button> }];
const names = () => $$("tbody tr").map((r) => r.dataset.flipKey).join("");

describe("DataTable", () => {
  const table = (p: Partial<DataTableProps<Row>> = {}) => <DataTable label="Things" columns={COLS} rows={ROWS} rowKey={(r) => r.id} {...p} />;

  it("sorts by a heading, numbers from the most, with empty cells last either way", () => {
    mount(table());
    const head = (i: number) => $$("th")[i];
    expect($$("th").map((h) => h.getAttribute("aria-sort"))).toEqual(["none", "none", null]);
    click(head(0).querySelector("button")!);
    expect(names()).toBe("cbad");
    click(head(1).querySelector("button")!);
    expect([names(), head(1).getAttribute("aria-sort"), head(0).getAttribute("aria-sort")]).toEqual(["cadb", "descending", "none"]);
    click(head(1).querySelector("button")!);
    expect([names(), head(1).getAttribute("aria-sort")]).toEqual(["adcb", "ascending"]);
    expect(sortedRows(ROWS, COLS, null)).toEqual(ROWS);
  });

  it("chooses one row, a range with Shift, and all; the press never opens the row", () => {
    const open = vi.fn();
    const Host = () => { const [keys, set] = useState<Set<string>>(new Set()); return table({ onRowClick: open, selection: { keys, onChange: set, name: (r) => r.name, actions: <button type="button" id="del">Delete</button> } }); };
    mount(<Host />);
    const box = (n: string) => $<HTMLInputElement>(`input[aria-label="${n}"]`);
    expect($("#del")).toBeNull();
    click(box("Select Item 10"));
    expect($(".mini-dt-chosen [role=status]").textContent).toBe("1 selected");
    expect(box("Select every row").indeterminate).toBe(true);
    click(box("Select Item 2"), { shiftKey: true });
    expect($$("tr[data-picked]").map((r) => r.dataset.flipKey)).toEqual(["a", "b", "c"]);
    click(box("Select every row"));
    expect($(".mini-dt-chosen [role=status]").textContent).toBe("4 selected");
    click($$("button").find((b) => b.textContent === "Clear")!);
    expect($$("tr[data-picked]")).toHaveLength(0);
    expect(open).not.toHaveBeenCalled();
  });

  it("pages, and shows the last page there is when rows go", () => {
    mount(table({ pageSize: 2 }));
    const words = () => $(".mini-dt-pages [role=status]")?.textContent;
    expect([names(), words()]).toEqual(["ab", "1 to 2 of 4"]);
    click($('[aria-label="Next rows"]'));
    expect([names(), words(), $<HTMLButtonElement>('[aria-label="Next rows"]').disabled]).toEqual(["cd", "3 to 4 of 4", true]);
    mount(table({ pageSize: 2, rows: ROWS.slice(0, 3) }));
    expect(names()).toBe("c");
    mount(table({ pageSize: 2, rows: ROWS.slice(0, 1) }));
    expect([names(), words()]).toEqual(["a", undefined]);
  });

  it("says when it loads, fails or is empty, and keeps rows it has", async () => {
    const again = vi.fn();
    mount(table({ rows: [], loading: true }));
    expect($("[role=status]").getAttribute("aria-label")).toBe("Loading Things");
    mount(table({ rows: [], error: "Could not read them", onRetry: again }));
    click($$("button").find((b) => b.textContent === "Try again")!);
    expect(again).toHaveBeenCalledOnce();
    mount(table({ rows: [], empty: "No things" }));
    expect(root.textContent).toContain("No things");
    mount(table({ error: "Could not read them", loading: true }));
    expect($("[role=alert]").textContent).toContain("Could not read them");
    expect(names()).toBe("abcd");
  });
});

describe("StatTiles", () => {
  it("is a list of names and numbers, with words for no value and for a trend", () => {
    mount(<StatTiles label="This week" tiles={[{ key: "a", label: "Hours", value: 6, of: "of 9", note: "2 more", trend: "up", good: true, points: [1, 2, 6] }, { key: "b", label: "Average", value: null, of: "of 5" }]} />);
    expect($("dl").getAttribute("aria-label")).toBe("This week");
    expect($$(".mini-stat").map((t) => t.textContent)).toEqual(["Hours6 of 9Up: 2 more", "Average–No value yet"]);
    expect($(".mini-stat-line").getAttribute("aria-hidden")).toBe("true");
    mount(<StatTiles label="This week" tiles={[]} loading={4} />);
    expect([$$(".mini-stat").length, $("[role=status]").getAttribute("aria-label")]).toEqual([4, "Loading This week"]);
  });
  it("draws a flat line in the middle and none for one value", () => {
    expect(sparkLine([3, 3])?.d).toBe("M3.0 12.0L93.0 12.0");
    expect(sparkLine([3, Number.NaN])).toBeNull();
  });
});

describe("Meter", () => {
  it("says a limit in words, and warns near its end", () => {
    mount(<Meter kind="limit" label="Spent" value={45} max={50} words="$45 of $50" />);
    const bar = $("[role=meter]");
    expect([bar.getAttribute("aria-valuenow"), bar.getAttribute("aria-valuetext"), $(".mini-meter").dataset.level]).toEqual(["90", "$45 of $50, nearly used up", "warn"]);
    expect(document.getElementById(bar.getAttribute("aria-labelledby")!)?.textContent).toBe("Spent");
    mount(<Meter kind="limit" label="Spent" value={80} max={50} />);
    expect([$("[role=meter]").getAttribute("aria-valuenow"), $(".mini-meter").dataset.level]).toEqual(["100", "danger"]);
  });
  it("runs without a value, and is silent as decoration", () => {
    mount(<Meter label="Getting it" value={undefined} />);
    expect($("[role=progressbar]").hasAttribute("aria-valuenow")).toBe(false);
    mount(<Meter label="x" value={0.5} decorative />);
    expect([$("[role]"), $(".mini-meter-track").getAttribute("aria-hidden")]).toEqual([null, "true"]);
  });
});

describe("TagField", () => {
  const typed = (v: string) => act(() => { const i = $<HTMLInputElement>("input"); i.value = v; i.dispatchEvent(new InputEvent("input", { bubbles: true })); });
  const Host = (p: Partial<TagFieldProps>) => { const [v, set] = useState<string[]>(["Home"]); return <TagField label="Tags" {...p} value={v} onChange={set} />; };
  const tags = () => $$(".mini-chip-t").map((t) => t.textContent);

  it("adds with Enter, a comma and on leaving, and takes the last away with Backspace", () => {
    mount(<Host />);
    typed("work"); expect(key("Enter", $("input")).defaultPrevented).toBe(true);
    typed("a, b,");
    typed("late"); act(() => { $("input").dispatchEvent(new FocusEvent("blur")); });
    expect(tags()).toEqual(["Home", "work", "a", "b", "late"]);
    key("Backspace", $("input"));
    expect(tags()).toEqual(["Home", "work", "a", "b"]);
    expect($("[role=status]").textContent).toBe("Removed late.");
  });
  it("does not add a word twice, and says so where it can be seen", () => {
    mount(<Host />);
    typed("home"); key("Enter", $("input"));
    expect([tags(), $("[role=status]").textContent, $("[role=status]").className]).toEqual([["Home"], "Home is there already.", "hint"]);
    expect(withTags(["a"], "b,c", { max: 2 })).toMatchObject({ tags: ["a", "b"], full: true });
  });
  it("offers the words in use to the arrow keys, and Escape closes only the list", () => {
    mount(<Host suggest={["Home", "Garden", "Car", "Oscar"]} />);
    act(() => { $("input").focus(); });
    typed("car"); expect($$("[role=option]").map((o) => o.textContent)).toEqual(["Oscar"]);
    typed("ca"); expect($$("[role=option]").map((o) => o.textContent)).toEqual(["Car", "Oscar"]);
    key("ArrowDown", $("input"));
    expect(document.getElementById($("input").getAttribute("aria-activedescendant")!)?.textContent).toBe("Car");
    key("Enter", $("input"));
    expect(tags()).toEqual(["Home", "Car"]);
    expect(key("Escape", $("input")).defaultPrevented).toBe(true);
    expect([$("[role=listbox]"), key("Escape", $("input")).defaultPrevented]).toEqual([null, false]);
  });
  it("only shows the words when it is disabled", () => {
    mount(<Host disabled />);
    expect([$("input"), $("button")]).toEqual([null, null]);
  });
});

it("WaitingRows says what is read and hides its grey from a screen reader", () => {
  mount(<WaitingRows label="Reading your bills" shape="cards" rows={2} head />);
  expect($("[role=status]").textContent).toBe("Reading your bills");
  expect([$$(".mini-skel").length, $(".mini-wait-in").getAttribute("aria-hidden")]).toEqual([3, "true"]);
});

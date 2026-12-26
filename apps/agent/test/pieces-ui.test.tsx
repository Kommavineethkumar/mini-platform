// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preloadLazyModules } from "../src/ui/lazy";
import { Markdown } from "../src/ui/markdown";
import { pressed } from "../src/ui/pieces/ChartPiece";
import { chartOf } from "../src/core/pieces/chart";
import { installPieces } from "../src/ui/pieces/host";
import { readWords } from "../src/ui/marks/read";

let el: HTMLElement;
beforeEach(() => { el = document.createElement("div"); document.body.append(el); });
afterEach(() => { act(() => render(null, el)); el.remove(); });
const draw = (text: string, o: { caret?: boolean; inert?: boolean } = {}) => act(() => render(<Markdown text={text} {...o} />, el));
const press = async (b: Element | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { (b as HTMLElement).click(); await Promise.resolve(); }); };
const named = (label: string, root: ParentNode = document) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
const column = (c: number) => [...el.querySelectorAll("tbody tr")].map((r) => r.children[c]?.textContent);

const TABLE = "| City | Price | Note |\n| --- | --- | --- |\n| Porto | $90 | sea |\n| Lyon | $1,100 | food |\n| Bern | - | lake |";
const CHART = "```chart\ntitle: Rain\ntype: bar\n| Month | 2025 | 2026 |\n| --- | --- | --- |\n| Jan | 48 mm | 61 mm |\n| Feb | 39 mm | 44 mm |\n```";

describe("a table in an answer", () => {
  it("is put in order by its headings, and back", async () => {
    draw(TABLE);
    await press(named("Sort by Price"));
    expect(column(0)).toEqual(["Porto", "Lyon", "Bern"]);
    await press(named("Sort by Price, the other way round"));
    expect(column(0)).toEqual(["Lyon", "Porto", "Bern"]);
    expect(el.querySelector("th[aria-sort]")?.getAttribute("aria-sort")).toBe("descending");
    await press(named("Back to the order of the answer"));
    expect(column(0)).toEqual(["Porto", "Lyon", "Bern"]);
    await press(el.querySelectorAll("th")[0]);
    expect(column(0)).toEqual(["Bern", "Lyon", "Porto"]);
    // An answer that scrolled away and came back is as it was left.
    act(() => render(null, el));
    draw(TABLE);
    expect(column(0)).toEqual(["Bern", "Lyon", "Porto"]);
  });
  it("becomes a chart and a table again", async () => {
    draw("| Kind | Cost |\n| --- | --- |\n| Rent | $900 |\n| Food | $600 |");
    await press(named("Show as a chart"));
    expect(el.querySelector("table")).toBeNull();
    expect(el.querySelector(".pc-draw")?.getAttribute("aria-label")).toContain("highest $900 at Rent");
    await press(named("Show the table"));
    expect(el.querySelector("table")).toBeTruthy();
  });
  it("keeps its words for a highlight and none of its buttons", () => {
    draw(TABLE.replace("sea", "sun"));
    expect(readWords([el]).text.replaceAll("\ufffc", "|")).toContain("City|Price|Note|Porto|$90|sun");
  });
  it("reads the same words for a highlight in any order", async () => {
    draw(TABLE.replace("sea", "sky"));
    const before = readWords([el]).text;
    await press(named("Sort by City"));
    expect(column(0)).toEqual(["Bern", "Lyon", "Porto"]);
    const now = readWords([el]), at = before.indexOf("sky");
    expect(now.text).toBe(before);
    const range = now.rangeOf({ from: at, to: at + 3 });
    expect(range?.toString()).toBe("sky");
    expect(range?.startContainer.parentElement?.closest("tr")?.textContent).toContain("Porto");
    if (range) expect(now.placeOf(range.startContainer, 0)).toBe(at);
  });
  it("opens full size, finds rows and hands them to Tables", async () => {
    await preloadLazyModules();
    const cap = vi.fn(async () => ({ status: "ok", output: { path: "Trips.csv", undo: { action: "files.trash.v1", input: { path: "Trips.csv" } } } })), openView = vi.fn(), set = vi.fn();
    const off = installPieces({ mini: { cap, ui: { openView, toast: vi.fn(), toastError: vi.fn() } }, state: { actions: [{ id: "tables.open.v1" }, { id: "files.create.v1" }] }, subscribe: () => () => {}, set } as never);
    draw(`### Trips\n\n${TABLE}`);
    await press(named("Open full size"));
    const dialog = document.querySelector(".pc-dialog");
    expect(dialog?.textContent).toContain("Trips");
    expect(dialog?.textContent).toContain("3 rows");
    const find = dialog?.querySelector("input");
    await act(async () => { if (find) { find.value = "lake"; find.dispatchEvent(new Event("input", { bubbles: true })); } });
    expect(dialog?.textContent).toContain("1 of 3 rows");
    await press(named("Open in Tables"));
    expect(cap).toHaveBeenCalledWith("actions.invoke", "invoke", expect.objectContaining({ action: "files.create.v1", input: { path: "Trips.csv", content: "City,Price,Note\r\nBern,-,lake" } }));
    expect(document.querySelector(".pc-dialog")).toBeNull();
    await vi.waitFor(() => expect(openView).toHaveBeenCalled());
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.tables", view: "main", params: { path: "Trips.csv" } });
    expect(set).toHaveBeenCalledWith({ undoNote: expect.objectContaining({ text: "Saved in Files as Trips.csv" }) });
    off();
  });
});

describe("a chart in an answer", () => {
  it("is drawn, reads each point with the arrow keys, and hides a series", async () => {
    draw(CHART);
    const plot = el.querySelector<HTMLElement>(".pc-draw");
    expect(plot?.getAttribute("role")).toBe("img");
    await act(async () => { plot?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    await act(async () => { plot?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(el.querySelector(".pc-plot [role=status]")?.textContent).toBe("Feb: 2025 39 mm, 2026 44 mm");
    await press([...el.querySelectorAll(".pc-names button")][0]);
    expect(el.querySelectorAll("path.pc-s0")).toHaveLength(0);
    expect(el.querySelectorAll("path.pc-s1")).toHaveLength(2);
  });
  it("changes its kind and shows its numbers from its menu", async () => {
    draw(CHART);
    await press(named("Chart options", el));
    await press([...document.querySelectorAll("[role=menuitem]")].find((m) => m.textContent?.startsWith("Lines")));
    expect(el.querySelectorAll("path.line").length).toBeGreaterThan(0);
    await press(named("Chart options", el));
    await press([...document.querySelectorAll("[role=menuitem]")].find((m) => m.textContent === "Show the numbers"));
    expect(el.querySelector(".pc-numbers")?.textContent).toContain("61 mm");
  });
  it("comes in row by row while the answer is written", () => {
    const at = (words: string) => draw(CHART.slice(0, CHART.indexOf(words)), { caret: true });
    at("| Month");
    expect(el.querySelector(".pc-coming")).toBeTruthy();
    expect(el.textContent).toContain("Rain");
    at("| Feb");
    expect(el.querySelectorAll("path[data-i]")).toHaveLength(2);
    draw(CHART);
    expect(el.querySelectorAll("path[data-i]")).toHaveLength(4);
    expect(el.querySelector(".pc-plot")?.hasAttribute("data-live")).toBe(false);
  });
  it("falls back to its table, or to its text", () => {
    draw("```chart\ntitle: Who\n| Name | Job |\n| --- | --- |\n| Ann | Baker |\n```");
    expect(el.querySelector("table")?.textContent).toContain("Baker");
    draw("```chart\nnothing here\n```");
    expect(el.querySelector("pre")?.textContent).toBe("nothing here");
  });
  it("never draws two units over each other", () => {
    const c = chartOf({ head: ["k", "Cost", "Share", "Tax"], rows: [["a", "$5", "50%", "$1"], ["b", "$5", "50%", "$1"]] });
    if (!c) throw new Error("no chart");
    expect([...pressed(c, "bars", new Set(), 1)]).toEqual([0, 2]);
    expect([...pressed(c, "bars", new Set([0, 2]), 0)]).toEqual([1]);
    expect([...pressed(c, "bars", new Set(), 0)]).toEqual([0]);
  });
});

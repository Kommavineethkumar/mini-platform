// @vitest-environment happy-dom
// Backlog search: a pill field reached with "/", cleared with Escape, and a quiet "3 of 8" count.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" } } }));
import { BacklogView } from "../src/BacklogView";
import { isNew, matchesQuery, sortBacklog, totalTime } from "../src/backlogFind";
import { categories, categoryName, type Row } from "../src/core";

const host = document.body.appendChild(document.createElement("div"));
const noop = () => {};
const rows: Row[] = [
  { id: "b1", title: "Ship the deck", minutes: 30, energy: "Low", category: categories[0], status: "open", createdAt: "2026-01-01T00:00:00Z" },
  { id: "b2", title: "Read paper", minutes: 15, energy: "High", category: categories[1], status: "open", expectedOutput: "Deck notes", createdAt: "2026-01-02T00:00:00Z" },
  { id: "b3", title: "Write tests", minutes: 60, energy: "Medium", category: categories[1], status: "open", createdAt: "2026-01-03T00:00:00Z" },
];
const view = () => <BacklogView backlog={rows} act={async () => true} category={categories[0]} setCategory={noop}
  energy="Medium" setEnergy={noop} expectedOutput="" setExpected={noop} setIntention={noop} setTab={noop} setPromotion={noop} />;
const field = () => host.querySelector<HTMLInputElement>('input[type="search"]');
const titles = () => [...host.querySelectorAll("article strong")].map(s => s.textContent);
const count = () => host.querySelector(".backlog-count")?.textContent;

afterEach(() => { render(null, host); });

describe("Capital Backlog search", () => {
  it("matches title or expected output, every word, any case", () => {
    expect(matchesQuery(rows[0], "deck")).toBe(true);
    expect(matchesQuery(rows[1], "DECK notes")).toBe(true);
    expect(matchesQuery(rows[2], "deck")).toBe(false);
    expect(matchesQuery(rows[2], "  ")).toBe(true);
  });

  it("sums the time in plain words", () => {
    const of = (...minutes: number[]) => minutes.map((m, i) => ({ id: `t${i}`, minutes: m }) as Row);
    expect(totalTime(of(45))).toBe("45 min");
    expect(totalTime(of(60, 60))).toBe("2 h");
    expect(totalTime(of(120, 15))).toBe("2 h 15 min");
    expect(totalTime(of(300, 30))).toBe("5 h 30 min");
  });

  it("filters rows and counts what is shown", async () => {
    await act(() => render(view(), host));
    expect(field()?.closest("label")?.textContent).toContain("Search backlog");
    expect(count()).toBe("3 open");
    expect(host.querySelector(".backlog-time")?.textContent).toBe("· 1 h 45 min");
    const input = field();
    if (!input) throw new Error("Expected the search field");
    await act(() => { input.value = "deck"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(titles()).toEqual(["Read paper", "Ship the deck"]);
    expect(count()).toBe("2 of 3 items shown");
    expect(host.querySelector(".backlog-time")?.textContent).toBe("· 45 min");
    await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(input.value).toBe("");
    expect(titles()).toHaveLength(3);
  });

  it("focuses the field with / unless typing elsewhere", async () => {
    await act(() => render(view(), host));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(field());
    field()?.blur();
    const title = [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith("Title"))?.querySelector("input");
    title?.focus();
    title?.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(title);
  });
});

describe("Capital Backlog chip filters", () => {
  const chip = (group: string, name: string) => [...host.querySelectorAll<HTMLButtonElement>(`fieldset[aria-label="${group}"] button`)].find(b => b.textContent?.startsWith(name));
  it("counts each chip, toggles with aria-pressed and narrows the list", async () => {
    await act(() => render(view(), host));
    expect(chip("Category filter", categoryName(categories[1]))?.textContent).toBe(`${categoryName(categories[1])}2`);
    expect(chip("Category filter", categoryName(categories[2]))).toBeUndefined();
    const high = chip("Energy filter", "High");
    if (!high) throw new Error("Expected the High chip");
    expect(high.getAttribute("aria-pressed")).toBe("false");
    await act(() => { high.click(); });
    expect(chip("Energy filter", "High")?.getAttribute("aria-pressed")).toBe("true");
    expect(titles()).toEqual(["Read paper"]);
    expect(count()).toBe("1 of 3 items shown");
    expect(chip("Category filter", categoryName(categories[1]))?.textContent).toBe(`${categoryName(categories[1])}1`);
    await act(() => { chip("Energy filter", "High")?.click(); });
    expect(titles()).toHaveLength(3);
  });
});

describe("Capital Backlog rows", () => {
  it("says how long, how much energy and which category in words", async () => {
    await act(() => render(view(), host));
    const said = [...host.querySelectorAll("article .row-main p")].map(p => p.textContent);
    expect(said).toHaveLength(3);
    for (const line of said) expect(line).toMatch(/^(\d+ h ?)?(\d+ min)? · (Low|Medium|High) energy · \S/);
    expect(host.querySelector('fieldset[aria-label="Energy filter"]')?.textContent).toMatch(/^Energy/);
  });
});

describe("Capital Backlog New badge", () => {
  it("marks only rows added in the last day", async () => {
    const now = Date.parse("2026-01-03T12:00:00Z");
    expect(isNew(rows[2], now)).toBe(true);
    expect(isNew(rows[1], now)).toBe(false);
    expect(isNew({ id: "x" }, now)).toBe(false);
    const fresh: Row = { ...rows[0], id: "b9", title: "Fresh", createdAt: new Date().toISOString() };
    await act(() => render(<BacklogView backlog={[...rows, fresh]} act={async () => true} category={categories[0]} setCategory={noop}
      energy="Medium" setEnergy={noop} expectedOutput="" setExpected={noop} setIntention={noop} setTab={noop} setPromotion={noop} />, host));
    expect([...host.querySelectorAll(".backlog-new")].map(n => n.closest("article")?.querySelector("strong")?.textContent)).toEqual(["Fresh"]);
  });
});

describe("Capital Backlog sort", () => {
  it("orders newest first by default, and by minutes or energy on request", async () => {
    expect(sortBacklog(rows, "Shortest").map(r => r.id)).toEqual(["b2", "b1", "b3"]);
    expect(sortBacklog(rows, "Lowest energy").map(r => r.id)).toEqual(["b1", "b3", "b2"]);
    await act(() => render(view(), host));
    expect(titles()).toEqual(["Write tests", "Read paper", "Ship the deck"]);
    const sort = [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith("Sort"))?.querySelector("select");
    if (!sort) throw new Error("Expected the Sort control");
    await act(() => { sort.value = "Shortest"; sort.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(titles()).toEqual(["Read paper", "Ship the deck", "Write tests"]);
  });
});

describe("Capital Backlog empty search", () => {
  it("says nothing matches and clears search and filters in one press", async () => {
    await act(() => render(view(), host));
    const input = field();
    if (!input) throw new Error("Expected the search field");
    await act(() => { input.value = "zebra"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(host.textContent).toContain("Nothing matches your search.");
    const clear = [...host.querySelectorAll("button")].find(b => b.textContent === "Clear filters");
    await act(() => { clear?.click(); });
    expect(field()?.value).toBe("");
    expect(titles()).toHaveLength(3);
  });

  it("draws the first rows of a long backlog, and still finds and counts them all", () => {
    const many: Row[] = Array.from({ length: 520 }, (_, i) => ({ id: `m${i}`, title: `Item ${i}`, minutes: 30, energy: "Low", category: categories[0], status: "open", createdAt: new Date(1.7e12 + i * 1000).toISOString() }));
    act(() => { render(<BacklogView backlog={many} act={async () => true} category={categories[0]} setCategory={noop} energy="Medium" setEnergy={noop} expectedOutput="" setExpected={noop} setIntention={noop} setTab={noop} setPromotion={noop} />, host); });
    expect(count()).toBe("520 open");
    expect(titles().length).toBeLessThanOrEqual(60);
    expect(titles()[0]).toBe("Item 519");
    const find = (text: string) => act(() => { const f = field(); if (!f) throw new Error("no search"); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
    find("item 519");
    expect(titles()).toEqual(["Item 519"]);
    find("item 3 ");
    expect(count()).toContain("178 of 520");
  });

  const press = async (b: Element | null | undefined) => { if (!(b instanceof HTMLElement)) throw new Error("Expected a button"); await act(async () => { b.click(); }); };
  const type = (el: HTMLInputElement, value: string) => act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const formField = (kind: string) => host.querySelector(`.plan-form ${kind}`) as HTMLInputElement;
  const viewOf = (backlog: Row[], ask: (action: string, input: unknown, note?: string) => Promise<boolean>) => <BacklogView {...view().props} backlog={backlog} act={ask as never} />;

  it("goes from the search to the first row with Down, and stays when nothing is found", async () => {
    await act(() => render(view(), host));
    const input = field() as HTMLInputElement, down = () => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    await type(input, "nothing like it");
    input.focus(); await down();
    expect(document.activeElement).toBe(input);
    await type(input, "paper"); await down();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Plan this hour: Read paper");
  });

  it("takes the length from the end of the title, unless one was put in by hand", async () => {
    const ask = vi.fn(async () => true);
    await act(() => render(viewOf(rows, ask), host));
    const minutes = () => formField('[type="number"]');
    await type(formField("input"), "Call the bank 15 min");
    expect(minutes().value).toBe("15");
    await act(async () => { formField("input").form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(ask).toHaveBeenLastCalledWith("backlog.add", expect.objectContaining({ title: "Call the bank", minutes: 15 }), undefined);
    expect(minutes().value).toBe("60");
    await type(minutes(), "20"); await type(formField("input"), "Hear the talk 15 min");
    expect(minutes().value).toBe("20");
    await act(async () => { formField("input").form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(ask).toHaveBeenLastCalledWith("backlog.add", expect.objectContaining({ title: "Hear the talk 15 min", minutes: 20 }), undefined);
  });

  it("keeps what was completed under the list, the last one first, to open again", async () => {
    const ask = vi.fn(async () => true);
    const done = (id: string, title: string, updatedAt?: string): Row => ({ id, title, minutes: 30, energy: "Low", category: categories[0], status: "completed", createdAt: "2026-01-01T00:00:00Z", ...(updatedAt ? { updatedAt } : {}) });
    const all = [...rows, done("d1", "Sort the mail", "2026-01-05T00:00:00Z"), done("d2", "Pay the deposit", "2026-01-06T00:00:00Z"), done("d3", "From an old copy")];
    await act(() => render(viewOf(all, ask), host));
    const fold = () => host.querySelector(".backlog-done button");
    expect(fold()?.textContent).toBe("Completed (3)");
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    await press(fold());
    expect([...host.querySelectorAll(".backlog-done-title")].map(t => t.textContent)).toEqual(["Pay the deposit", "Sort the mail", "From an old copy"]);
    expect([...host.querySelectorAll(".backlog-done li button")].map(b => b.getAttribute("aria-label"))).toEqual(["Open again: Pay the deposit", "Open again: Sort the mail"]);
    await press(host.querySelector(".backlog-done li button"));
    expect(ask).toHaveBeenLastCalledWith("backlog.restore", { item: { ...all[4], status: "open" }, expectedUpdatedAt: "2026-01-06T00:00:00Z" }, "“Pay the deposit” is open again");
    // The search looks among these too.
    await type(field() as HTMLInputElement, "sort");
    expect(fold()?.textContent).toBe("Completed (1)");
    await press(host.querySelector(".backlog-done li button"));
    expect(ask).toHaveBeenLastCalledWith("backlog.restore", expect.anything(), "“Sort the mail” is open again");
    await act(() => render(viewOf(rows, ask), host));
    expect(host.querySelector(".backlog-done")).toBeNull();
  });
});
